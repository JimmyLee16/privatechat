// Control channel client orchestration (M3-PR6) — RFC 003 sec.14.3.
//
// Control messages đi trong envelope v3 kind:"control" qua bảng control_envelopes
// riêng — tách khỏi message fan-out vì chúng không phải renderable message và
// thường target một device cụ thể thay vì exact-set audience.
//
// AAD binding: conv = NIL_UUID (control không có conversation semantics),
// msg = control_id random ổn định per logical control (retry byte-identical),
// messageType = "control". control_id cũng là plaintext column server lưu để
// receiver reconstruct AAD — tamper với nó làm AEAD fail (fail-closed).
//
// Sessions: control ride cùng directional DR sessions với messages. Control
// CÓ THỂ carry init tuple khi chưa có session (vd resend requester chưa từng
// gửi gì cho author) — establish receiver-side resolve cert qua audience scan.
//
// Security rules từ RFC:
// - control channel KHÔNG auto-trust cert changes — device_notice là best-effort
//   notice, không execute trust mutations;
// - resend không gửi plaintext đã bị deletion policy xoá — không có trong
//   local content store nghĩa là không resend, im lặng;
// - unknown control type parse fail-closed (control-v3.ts), không execute.

import { getSupabase } from "../realtime/channels";
import { getDeviceRuntimeKeys } from "../crypto/device-runtime";
import {
  serializeControlV3,
  parseControlV3,
  type ControlV3Payload,
} from "../crypto/control-v3";
import {
  drPairKey,
  deleteDrSession,
  deletePairIndex,
} from "../crypto/local-state";
import {
  readLocalContentRecord,
} from "../crypto/local-content";
import {
  decryptV3EnvelopeCore,
  V3ReceiveError,
} from "./v3-receive";
import {
  encryptV3ToDeviceRows,
  fetchV3Audience,
  getV3LocalStateKey,
  m3V3ClientEnabled,
} from "./v3-send";

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const CONTROL_MESSAGE_TYPE = "control";

// Serialize control sends + processing trong cùng tab — control ride cùng DR
// chain với messages nên phải tránh concurrent processing cạnh tranh session
// state với receive chain của messages. (Journal reservation vẫn là atomicity
// boundary thật; chain này giảm contention noise.)
let controlChain: Promise<unknown> = Promise.resolve();

function enqueueControl<T>(fn: () => Promise<T>): Promise<T> {
  const run = controlChain.then(fn);
  controlChain = run.catch(() => {});
  return run;
}

// ---------- types ----------

export type V3ControlSendResult =
  | { status: "sent"; controlId: string }
  | { status: "unavailable"; reason: string };

export interface ControlEnvelopeRow {
  id: string;
  recipient_device_id: string;
  sender_device_id: string;
  control_id: string;
  envelope_hex: string;
  created_at: string;
}

// ---------- send ----------

/**
 * Gửi một control message tới một device cụ thể. Best-effort: trả unavailable
 * thay vì throw cho mọi điều kiện thiếu (control là recovery machinery, không
 * được phá main flows). convId chỉ dùng để resolve target cert qua audience
 * endpoint — không nằm trong AAD.
 */
export async function sendV3ControlToDevice(args: {
  me: string;
  /** Conv bất kỳ mà target device nằm trong audience — dùng resolve cert. */
  convId: string;
  targetDeviceId: string;
  payload: ControlV3Payload;
}): Promise<V3ControlSendResult> {
  if (!m3V3ClientEnabled()) return { status: "unavailable", reason: "v3-disabled" };
  const keys = getDeviceRuntimeKeys(args.me);
  const stateKey = getV3LocalStateKey(args.me);
  if (!keys || !stateKey) return { status: "unavailable", reason: "locked" };

  try {
    return await enqueueControl(async () => {
      const audience = await fetchV3Audience(args.convId).catch(() => null);
      const targetRow = audience?.devices.find((d) => d.id === args.targetDeviceId);
      if (!audience || !targetRow) {
        return { status: "unavailable", reason: "target-not-in-audience" };
      }
      const aikByUser = new Map(
        audience.aik_keys.map((k) => [k.user_id, k]),
      );
      const controlId = crypto.randomUUID();
      const plaintextBytes = serializeControlV3(args.payload);

      // Own cert bytes cần cho outbound establish nếu chưa có session.
      const ownRow = audience.devices.find((d) => d.id === keys.deviceId);
      if (!ownRow) return { status: "unavailable", reason: "own-device-missing" };
      const { encodeDeviceCertPayloadV1 } = await import("../crypto/device-cert");
      const ownCertBytes = encodeDeviceCertPayloadV1(ownRow.certificate_payload);

      const encrypted = await encryptV3ToDeviceRows({
        keys,
        stateKey,
        ownCertBytes,
        deviceRows: [targetRow],
        aikByUser: aikByUser as never,
        plaintextBytes,
        convId: NIL_UUID,
        msgId: controlId,
        senderId: args.me,
        messageType: CONTROL_MESSAGE_TYPE,
        kind: "control",
      });
      if (encrypted.status !== "ready") {
        return { status: "unavailable", reason: encrypted.reason };
      }
      const row = encrypted.envelopes[0];
      const supabase = getSupabase();
      const { error } = await (supabase as never as {
        rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
      }).rpc("control_envelope_insert", {
        p_recipient_device_id: args.targetDeviceId,
        p_sender_device_id: keys.deviceId,
        p_control_id: controlId,
        p_envelope_hex: row.envelopeHex,
      });
      if (error) {
        return { status: "unavailable", reason: `rpc:${error.message}` };
      }
      return { status: "sent", controlId };
    });
  } catch (e) {
    return { status: "unavailable", reason: (e as Error).message };
  }
}

// ---------- receive + dispatch ----------

/**
 * Fetch + decrypt + dispatch + ack toàn bộ control envelopes pending cho
 * device hiện tại. Trả số envelopes xử lý thành công. Best-effort từng row:
 * một control hỏng không chặn các control sau.
 */
export async function processV3ControlEnvelopes(me: string): Promise<number> {
  if (!m3V3ClientEnabled()) return 0;
  const keys = getDeviceRuntimeKeys(me);
  const stateKey = getV3LocalStateKey(me);
  if (!keys || !stateKey) return 0;
  return enqueueControl(async () => {
    const supabase = getSupabase();
    const { data, error } = await (supabase as never as {
      rpc: (fn: string, args: Record<string, unknown>) => Promise<{
        data: ControlEnvelopeRow[] | null;
        error: { message: string } | null;
      }>;
    }).rpc("control_envelopes_fetch", {
      p_device_id: keys.deviceId,
      p_limit: 100,
    });
    if (error || !data || data.length === 0) return 0;

    const ackIds: string[] = [];
    let processed = 0;
    for (const row of data) {
      try {
        const handled = await processOneControl(row, me);
        // Ack kể cả control không xử lý được sau decrypt (unknown type,
        // resend không có plaintext) — tránh reprocess loop vô hạn. CHỈ không
        // ack khi decrypt fail (có thể out-of-order, thử lại sau).
        if (handled !== "decrypt-failed") ackIds.push(row.id);
        if (handled === "ok") processed += 1;
      } catch {
        ackIds.push(row.id);
      }
    }
    if (ackIds.length > 0) {
      await (supabase as never as {
        rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>;
      }).rpc("control_envelope_ack", {
        p_device_id: keys.deviceId,
        p_ids: ackIds,
      }).catch(() => null);
    }
    return processed;
  });
}

type ControlOutcome = "ok" | "dropped" | "decrypt-failed";

async function processOneControl(
  row: ControlEnvelopeRow,
  me: string,
): Promise<ControlOutcome> {
  const keys = getDeviceRuntimeKeys(me);
  if (!keys) return "dropped";

  // Establish certs: control sender có thể chưa có session với ta theo hướng
  // họ→ta. Resolve cert qua audience scan (best-effort, convs của internal
  // test accounts ít). certConvId = bất kỳ conv nào chứa sender device.
  const certConvId = await findSharedConvWithDevice(row.sender_device_id, me);
  if (!certConvId) return "dropped";

  let result;
  try {
    result = await decryptV3EnvelopeCore({
      envelopeHex: row.envelope_hex,
      me,
      convId: NIL_UUID,
      msgId: row.control_id,
      messageType: CONTROL_MESSAGE_TYPE,
      // Control envelopes luôn có sa/sd từ send path của mình; fallback theo
      // row sender metadata cho forward-compat.
      fallbackSenderAccount: "",
      fallbackSenderDevice: row.sender_device_id,
      certConvId,
      allowEstablish: true,
    });
  } catch (e) {
    if (
      e instanceof V3ReceiveError &&
      (e.code === "no-session" || e.code === "decrypt-failed")
    ) {
      // Có thể out-of-order/loss trên control channel — giữ row để retry lần
      // sau (ack cap ở server ngăn tích luỹ vô hạn).
      return "decrypt-failed";
    }
    return "dropped";
  }

  let payload: ControlV3Payload;
  try {
    payload = parseControlV3(result.plaintext);
  } catch {
    // Unknown/malformed type — fail-closed, không execute (RFC sec.9.3).
    return "dropped";
  }

  switch (payload.type) {
    case "resend_request":
      await handleResendRequest({
        me,
        messageId: payload.messageId,
        requesterDeviceId: result.cryptoSenderDevice,
        requesterAccountId: result.cryptoSenderAccount,
      });
      return "ok";
    case "session_reset":
      await handleSessionReset({
        me,
        remoteAccountId: result.cryptoSenderAccount,
        remoteDeviceId: result.cryptoSenderDevice,
      });
      return "ok";
    case "ratchet_refresh":
      // Ping/pong không-hiển-thị ép fresh DH round — decrypt chính nó đã
      // advance chain; không cần action thêm (sec.14.3).
      return "ok";
    case "device_notice":
      // Best-effort notice — KHÔNG execute trust mutation. Revoke/new-device
      // thật đi qua server state + audience refetch ở send path.
      return "ok";
    default:
      return "dropped";
  }
}

// ---------- resend (sender side) ----------

/** In-memory resend backoff — per (messageId, requesterDevice). Persist không
 *  cần thiết cho internal milestone; restart chỉ làm mất backoff, không mất
 *  correctness vì server-side idempotent conflict guard vẫn chặn duplicate. */
const resendBackoff = new Map<string, number>();
const RESEND_MIN_INTERVAL_MS = 60_000;

async function handleResendRequest(args: {
  me: string;
  messageId: string;
  requesterDeviceId: string;
  requesterAccountId: string;
}): Promise<void> {
  const backoffKey = `${args.messageId}:${args.requesterDeviceId}`;
  const last = resendBackoff.get(backoffKey) ?? 0;
  if (Date.now() - last < RESEND_MIN_INTERVAL_MS) return;

  // Plaintext source: encrypted local history DUY NHẤT (FS — ciphertext gốc
  // không decrypt lại được). Không có nghĩa là đã xoá/disappearing policy
  // hoặc device này không phải holder — im lặng từ chối (RFC sec.14.3).
  const record = await readLocalContentRecord(args.me, args.messageId).catch(
    () => null,
  );
  if (!record) return;

  const keys = getDeviceRuntimeKeys(args.me);
  const stateKey = getV3LocalStateKey(args.me);
  if (!keys || !stateKey) return;

  const audience = await fetchV3Audience(record.convId).catch(() => null);
  const targetRow = audience?.devices.find(
    (d) => d.id === args.requesterDeviceId,
  );
  const ownRow = audience?.devices.find((d) => d.id === keys.deviceId);
  if (!audience || !targetRow || !ownRow) return;

  const aikByUser = new Map(audience.aik_keys.map((k) => [k.user_id, k]));
  const { encodeDeviceCertPayloadV1 } = await import("../crypto/device-cert");
  const ownCertBytes = encodeDeviceCertPayloadV1(ownRow.certificate_payload);

  // Re-encrypt như một copy MỚI của cùng logical message — AAD bind conv/msg
  // GỐC (khác control channel: đây là message-plane resend, envelope thay thế
  // copy bị mất cho đúng message row đó).
  const encrypted = await encryptV3ToDeviceRows({
    keys,
    stateKey,
    ownCertBytes,
    deviceRows: [targetRow],
    aikByUser: aikByUser as never,
    plaintextBytes: record.plaintextPayload,
    convId: record.convId,
    msgId: args.messageId,
    senderId: args.me,
    messageType: record.messageType,
  });
  if (encrypted.status !== "ready") return;

  const supabase = getSupabase();
  const { error } = await (supabase as never as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
  }).rpc("msg_envelope_resend_guarded", {
    p_message_id: args.messageId,
    p_envelopes: [
      {
        recipient_device_id: args.requesterDeviceId,
        envelope_hex: encrypted.envelopes[0].envelopeHex,
      },
    ],
  });
  if (!error) {
    resendBackoff.set(backoffKey, Date.now());
  }
}

// ---------- session reset ----------

async function handleSessionReset(args: {
  me: string;
  remoteAccountId: string;
  remoteDeviceId: string;
}): Promise<void> {
  const keys = getDeviceRuntimeKeys(args.me);
  if (!keys) return;
  // Xoá cả hai chiều — control reset áp dụng cho pair bất kể direction.
  for (const pairKey of [
    drPairKey(args.me, keys.deviceId, args.remoteAccountId, args.remoteDeviceId),
    drPairKey(args.remoteAccountId, args.remoteDeviceId, args.me, keys.deviceId),
  ]) {
    const sessionId = await loadPairIndexSafe(pairKey);
    if (sessionId) await deleteDrSession(sessionId).catch(() => {});
    await deletePairIndex(pairKey).catch(() => {});
  }
}

async function loadPairIndexSafe(pairKey: string): Promise<string | null> {
  const { loadPairIndex } = await import("../crypto/local-state");
  return loadPairIndex(pairKey).catch(() => null);
}

// ---------- cert resolution helper ----------

/** Tìm một conv mà device target nằm trong audience — dùng cho control
 *  establish cert resolution. Scan convs của user (best-effort, internal
 *  milestone: số convs nhỏ). Cache trong memory để tránh scan lặp. */
const sharedConvCache = new Map<string, string>();

async function findSharedConvWithDevice(
  deviceId: string,
  me: string,
): Promise<string | null> {
  const cached = sharedConvCache.get(deviceId);
  if (cached) {
    // Verify cache còn đúng — audience có thể đổi.
    const aud = await fetchV3Audience(cached).catch(() => null);
    if (aud?.devices.some((d) => d.id === deviceId)) return cached;
    sharedConvCache.delete(deviceId);
  }
  const supabase = getSupabase();
  const { data: convs } = await supabase
    .from("conversation_members")
    .select("conversation_id")
    .eq("user_id", me)
    .limit(50);
  for (const row of convs ?? []) {
    const convId = (row as { conversation_id: string }).conversation_id;
    const aud = await fetchV3Audience(convId).catch(() => null);
    if (aud?.devices.some((d) => d.id === deviceId)) {
      sharedConvCache.set(deviceId, convId);
      return convId;
    }
  }
  return null;
}

// ---------- receiver-side loss recovery trigger ----------

/**
 * Người nhận yêu cầu sender gửi lại một message không decrypt được.
 * Gọi từ LockedBubble UX (v3-loss-recovery.ts wrap backoff UI-state).
 *
 * Target: author device của message row (row.sender_device_id) — họ chắc
 * chắn là plaintext holder ban đầu. Nếu device đó không còn active, audience
 * resolution fail → unavailable, UX hiển thị thử lại sau.
 */
export async function requestV3ResendControl(args: {
  me: string;
  convId: string;
  messageId: string;
  targetDeviceId: string;
  reason: string;
}): Promise<"queued" | "unavailable"> {
  const result = await sendV3ControlToDevice({
    me: args.me,
    convId: args.convId,
    targetDeviceId: args.targetDeviceId,
    payload: {
      type: "resend_request",
      messageId: args.messageId,
      reason: args.reason,
    },
  });
  return result.status === "sent" ? "queued" : "unavailable";
}

/**
 * Chủ động gửi session_reset tới remote device — dùng khi phát hiện local
 * state divergence/rollback không recover được.
 */
export async function sendV3SessionReset(args: {
  me: string;
  convId: string;
  targetDeviceId: string;
  reason: string;
}): Promise<"queued" | "unavailable"> {
  const result = await sendV3ControlToDevice({
    me: args.me,
    convId: args.convId,
    targetDeviceId: args.targetDeviceId,
    payload: { type: "session_reset", reason: args.reason },
  });
  return result.status === "sent" ? "queued" : "unavailable";
}
