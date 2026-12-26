// Parent backfill orchestration (M3-PR5) — behind NEXT_PUBLIC_M3_V3_ENABLED.
// Authorized source device re-encrypt bounded plaintext history từ encrypted
// local content store (§10.5) thành envelopes mới cho target user's devices.
//
// KHÔNG BAO GIỜ:
// - đưa plaintext lên server/cloud (D07) — server chỉ nhận ciphertext
//   envelopes qua guarded RPC, mọi bound/audit enforce lại phía SQL;
// - backfill cho device mới của cùng user (D06 forward-only);
// - re-encrypt ngoài window/count đã approve — plan deterministic trước khi
//   chạy, upload đúng plan đó.
//
// Envelope binding: msg id = message GỐC (AAD bind + row key), sender trong
// header = source device (session pairwise là của source↔target). Payload
// plaintext bên trong giữ nguyên JSON gốc — authorship/timestamp là
// application-layer metadata trong payload + message row server.

import {
  type BackfillRequest,
  validateBackfillScope,
  validateBackfillParties,
  assertBackfillExecutable,
  planBackfillMessages,
  BackfillError,
} from "../crypto/backfill";
import {
  iterateLocalContentScope,
  getLocalContentKey,
} from "../crypto/local-content";
import { buildDestinationCanonicalV3, destinationFingerprintV3 } from "../crypto/recipients";
import { getDeviceRuntimeKeys } from "../crypto/device-runtime";
import { encodeDeviceCertPayloadV1 } from "../crypto/device-cert";
import { getSupabase } from "../realtime/channels";
import {
  encryptV3ToDeviceRows,
  fetchV3Audience,
  getV3LocalStateKey,
  m3V3ClientEnabled,
  type AudienceDeviceRow,
} from "./v3-send";

export type BackfillOrchestrationError =
  | "disabled"
  | "no-runtime"
  | "audience-fetch-failed"
  | "target-has-no-devices"
  | "encrypt-failed"
  | "upload-failed"
  | "rpc-failed";

export class V3BackfillError extends Error {
  readonly code: BackfillOrchestrationError;
  constructor(code: BackfillOrchestrationError, message: string) {
    super(message);
    this.name = "V3BackfillError";
    this.code = code;
  }
}

// ---------- RPC wrappers — untyped cast pattern (migration chưa apply →
// generated types chưa có), mirror lib/db/outbox.ts ----------

type RpcFn = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

function untypedRpc(): RpcFn {
  return getSupabase().rpc as unknown as RpcFn;
}

async function rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await untypedRpc()(fn, args);
  if (error) throw new V3BackfillError("rpc-failed", `${fn}: ${error.message}`);
  return data;
}

// ---------- request lifecycle ----------

export async function createBackfillRequest(args: {
  conversationId: string;
  targetUserId: string;
  sourceUserId: string;
  maxCount: number;
  sinceIso: string;
  untilIso: string;
}): Promise<string> {
  validateBackfillScope({
    maxCount: args.maxCount,
    sinceIso: args.sinceIso,
    untilIso: args.untilIso,
  });
  validateBackfillParties({
    targetUserId: args.targetUserId,
    sourceUserId: args.sourceUserId,
  });
  const id = await rpc("backfill_request_create", {
    p_conversation_id: args.conversationId,
    p_target_user_id: args.targetUserId,
    p_source_user_id: args.sourceUserId,
    p_max_count: args.maxCount,
    p_since_ts: args.sinceIso,
    p_until_ts: args.untilIso,
  });
  return id as string;
}

/** Pending/approved requests mà caller là source — cần device này quyết định
 *  hoặc execute. */
export async function listSourceBackfillRequests(): Promise<BackfillRequest[]> {
  const rows = await rpc("backfill_requests_mine", {});
  return (rows as BackfillRequest[]) ?? [];
}

export async function decideBackfillRequest(args: {
  requestId: string;
  sourceDeviceId: string;
  decision: "approved" | "denied";
}): Promise<void> {
  await rpc("backfill_request_decide", {
    p_request_id: args.requestId,
    p_source_device_id: args.sourceDeviceId,
    p_decision: args.decision,
  });
}

// ---------- execute — main flow ----------

export interface BackfillExecutionResult {
  status: "completed" | "partial" | "failed";
  reencrypted: number;
  detail?: string;
}

// Same-tab serialization — encrypt path chia sẻ journal/session state với
// send path nhưng mutex của sendChain là module-private trong v3-send.
// Backfill chain riêng vẫn an toàn vì encryptV3ToDeviceRows reserve counter
// atomic trong IDB cross-tab; serialization chỉ tránh load-after-load cùng
// state trong tab. (Sends thường xen kẽ backfill vẫn đúng nhờ reservation.)
let backfillChain: Promise<unknown> = Promise.resolve();

/**
 * Execute một approved backfill request từ source device:
 *   iterate plaintexts trong scope → plan deterministic → per message:
 *   encrypt tới exact target devices → upload qua guarded RPC → complete.
 *
 * Fingerprint: exact-set của ACTIVE devices thuộc target user tại thời điểm
 * encrypt — mirror SQL guard (server recompute và reject nếu khác). Audience
 * users trong canonical = [target_user_id] — copy này dành riêng cho user đó.
 */
export function executeBackfillRequest(
  request: BackfillRequest,
  sourceUserId: string,
): Promise<BackfillExecutionResult> {
  const run = backfillChain.then(() =>
    executeBackfillRequestInner(request, sourceUserId),
  );
  backfillChain = run.catch(() => {});
  return run;
}

async function executeBackfillRequestInner(
  request: BackfillRequest,
  sourceUserId: string,
): Promise<BackfillExecutionResult> {
  if (!m3V3ClientEnabled()) return { status: "failed", reencrypted: 0, detail: "disabled" };
  try {
    assertBackfillExecutable(request, sourceUserId);
  } catch (e) {
    return { status: "failed", reencrypted: 0, detail: (e as BackfillError).code };
  }
  const keys = getDeviceRuntimeKeys(sourceUserId);
  const stateKey = getV3LocalStateKey(sourceUserId);
  if (!keys || !stateKey || !getLocalContentKey(sourceUserId)) {
    return { status: "failed", reencrypted: 0, detail: "no-runtime" };
  }
  // D07 + 0065: chỉ device đã explicit approve request mới được re-encrypt.
  // Nếu một device khác của source user execute, nó có thể complete empty-scope
  // và vô hiệu hóa cơ hội backfill của device giữ plaintext history; hơn nữa
  // fingerprint server bind sender_device=decided_by_device_id nên upload chắc
  // chắn mismatch. Fail sớm, trước cả audience fetch/encrypt.
  const authorizedDeviceId = request.decided_by_device_id;
  if (!authorizedDeviceId || authorizedDeviceId !== keys.deviceId) {
    return {
      status: "failed",
      reencrypted: 0,
      detail: "backfill-not-authorized-device",
    };
  }

  let audience;
  try {
    audience = await fetchV3Audience(request.conversation_id);
  } catch (e) {
    return { status: "failed", reencrypted: 0, detail: (e as Error).message };
  }
  if (!audience) return { status: "failed", reencrypted: 0, detail: "audience-fetch-failed" };

  // Exact target device set: CHỈ active devices của target user.
  const targetRows: AudienceDeviceRow[] = audience.devices.filter(
    (row) => row.user_id === request.target_user_id && row.status === "active",
  );
  if (targetRows.length === 0) {
    return { status: "failed", reencrypted: 0, detail: "target-has-no-devices" };
  }
  const aikByUser = new Map(
    audience.aik_keys.map((row) => [row.user_id, row] as const),
  );
  const ownRow = audience.devices.find((row) => row.id === keys.deviceId);
  if (!ownRow) return { status: "failed", reencrypted: 0, detail: "missing-own-cert" };

  const remaining = request.max_count - request.messages_reencrypted;
  const entries = await iterateLocalContentScope({
    userId: sourceUserId,
    convId: request.conversation_id,
    sinceIso: request.since_ts,
    untilIso: request.until_ts,
    limit: remaining,
  });
  const plan = planBackfillMessages({
    entries,
    scope: {
      maxCount: request.max_count,
      sinceIso: request.since_ts,
      untilIso: request.until_ts,
    },
    alreadyReencrypted: request.messages_reencrypted,
  });
  if (plan.length === 0) {
    // Không có plaintext trong scope — hoàn thành với 0 messages, không phải
    // lỗi (source device có thể không còn history cũ).
    await rpc("backfill_request_complete", {
      p_request_id: request.id,
      p_source_device_id: keys.deviceId,
    });
    return { status: "completed", reencrypted: 0 };
  }

  // Fingerprint exact-set — server recompute trên active devices của target
  // tại thời điểm insert; nếu device set đổi giữa chừng (revoke/enroll) RPC
  // reject và execution dừng fail-closed.
  const fingerprint = await destinationFingerprintV3(
    buildDestinationCanonicalV3(
      request.conversation_id,
      authorizedDeviceId,
      targetRows.map((row) => row.id),
      [request.target_user_id],
    ),
  );

  const ownCertBytes = encodeDeviceCertPayloadV1(ownRow.certificate_payload);

  let done = 0;
  for (const item of plan) {
    const enc = await encryptV3ToDeviceRows({
      keys,
      stateKey,
      ownCertBytes,
      deviceRows: targetRows,
      aikByUser,
      plaintextBytes: item.plaintextPayload,
      convId: request.conversation_id,
      msgId: item.messageId,
      senderId: sourceUserId,
      messageType: item.messageType,
    });
    if (enc.status !== "ready") {
      return {
        status: "partial",
        reencrypted: done,
        detail: `encrypt-failed: ${enc.reason} ${enc.detail ?? ""}`,
      };
    }
    try {
      await rpc("backfill_envelope_insert_guarded", {
        p_request_id: request.id,
        p_message_id: item.messageId,
        p_envelopes: enc.envelopes.map((row) => ({
          recipient_device_id: row.deviceId,
          envelope_hex: row.envelopeHex,
        })),
        p_expected_target_fingerprint: fingerprint,
      });
    } catch (e) {
      return {
        status: done > 0 ? "partial" : "failed",
        reencrypted: done,
        detail: `upload-failed: ${(e as Error).message}`,
      };
    }
    done += 1;
  }

  await rpc("backfill_request_complete", {
    p_request_id: request.id,
    p_source_device_id: keys.deviceId,
  });
  return { status: "completed", reencrypted: done };
}
