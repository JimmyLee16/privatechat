// Client orchestration cho v3 fan-out send path (M3-PR3). Behind
// NEXT_PUBLIC_M3_V3_ENABLED — internal test accounts only.
//
// Flow: fetch audience → resolveRecipientsV3 → ensure per-device sessions →
// encryptFanout → persist session states TRƯỚC khi trả envelopes. Envelope
// bytes sau đó được giữ nguyên trong outbox item — retry upload byte-identical
// (RPC exact-retry contract), không bao giờ re-encrypt cùng logical message.

import {
  resolveRecipientsV3,
  audienceFingerprintV3,
  destinationFingerprintV3,
} from "../crypto/recipients";
import { establishOutboundSession } from "../crypto/session-setup";
import { encryptFanout, type FanoutSessionEntry } from "../crypto/fanout";
import {
  persistDrSession,
  loadDrSession,
  savePairIndex,
  loadPairIndex,
  drPairKey,
  reserveSendCounter,
  listUnconsumedReservations,
  gapAdvanceSendingChain,
} from "../crypto/local-state";
import { generateIdentityKeyPair, exportPublicKeyJwk } from "../crypto/identity";
import { encodeDeviceCertPayloadV1 } from "../crypto/device-cert";
import { bytesToHex, utf8ToBytes } from "../crypto/encoding";
import {
  getDeviceRuntimeKeys,
  type DeviceRuntimeKeys,
} from "../crypto/device-runtime";
import type { ClaimedPrekeyBundle } from "../crypto/x3dh";
import type { IdentityPublicJwk } from "../crypto/identity";

export function m3V3ClientEnabled(): boolean {
  return process.env.NEXT_PUBLIC_M3_V3_ENABLED === "1";
}

const ENVELOPE_SUITE = "PC-C2P";
const ENVELOPE_OPTS = { allowDraft: true } as const;

// ---------- runtime context (memory-only) ----------

let localStateKeyCache: { userId: string; key: CryptoKey } | null = null;

export function cacheV3LocalStateKey(userId: string, key: CryptoKey): void {
  localStateKeyCache = { userId, key };
}

export function clearV3Runtime(): void {
  localStateKeyCache = null;
}

function localStateKey(userId: string): CryptoKey | null {
  return localStateKeyCache?.userId === userId ? localStateKeyCache.key : null;
}

/** Receive path (v3-receive) dùng chung cached key — cùng lifetime unlock. */
export function getV3LocalStateKey(userId: string): CryptoKey | null {
  return localStateKey(userId);
}

// ---------- server data shapes ----------

export interface AudienceDeviceRow {
  id: string;
  user_id: string;
  suite: string;
  aik_epoch: number;
  cert_serial: number;
  certificate_payload: unknown;
  certificate_signature: string;
  status: string;
}

export interface AudienceResponse {
  member_user_ids: string[];
  oversight_parent_user_ids: string[];
  devices: AudienceDeviceRow[];
  aik_keys: {
    user_id: string;
    account_key_epoch: number;
    active_aik_public_key: unknown;
  }[];
}

// ---------- result types ----------

export interface V3FanoutReady {
  status: "ready";
  senderDeviceId: string;
  /** hex-encoded envelope per recipient device — byte-exact upload copies. */
  envelopes: { deviceId: string; envelopeHex: string }[];
  audienceFingerprint: string;
  destinationFingerprint: string;
}

export interface V3FanoutUnavailable {
  status: "unavailable";
  reason:
    | "disabled"
    | "no-device-keys"
    | "no-local-state-key"
    | "audience-fetch-failed"
    | "not-a-member"
    | "missing-aik"
    | "missing-own-cert"
    | "session-establish-failed"
    | "empty-recipients";
  detail?: string;
}

export type V3FanoutResult = V3FanoutReady | V3FanoutUnavailable;

export async function fetchV3Audience(convId: string): Promise<AudienceResponse | null> {
  const res = await fetch(
    `/api/messages/v3/audience-devices?conv=${convId}`,
    { cache: "no-store" },
  );
  if (res.status === 403) return null;
  if (!res.ok) throw new Error(`audience_fetch_${res.status}`);
  return (await res.json()) as AudienceResponse;
}

async function claimBundle(targetDeviceId: string): Promise<ClaimedPrekeyBundle> {
  const res = await fetch("/api/keys/prekeys/claim", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ target_device_id: targetDeviceId }),
  });
  if (!res.ok) throw new Error(`claim_${res.status}`);
  return (await res.json()) as ClaimedPrekeyBundle;
}

/**
 * Get-or-create outbound session tới một recipient device. Persist ngay sau
 * establish (trước khi encrypt bất cứ message nào) — crash sau persist chỉ
 * để lại session chưa dùng, không mất đồng bộ counter.
 */
async function ensureOutboundSession(
  keys: DeviceRuntimeKeys,
  stateKey: CryptoKey,
  ownCertBytes: Uint8Array,
  deviceRow: AudienceDeviceRow,
  aikPublicJwk: IdentityPublicJwk,
): Promise<{ entry: FanoutSessionEntry } | { error: string }> {
  const pairKey = drPairKey(keys.userId, keys.deviceId, deviceRow.user_id, deviceRow.id);
  const existingSessionId = await loadPairIndex(pairKey);
  if (existingSessionId) {
    const loaded = await loadDrSession(stateKey, existingSessionId);
    if (loaded) {
      return {
        entry: {
          deviceId: deviceRow.id,
          accountId: deviceRow.user_id,
          sessionId: existingSessionId,
          state: loaded.state,
          pendingInit: null,
        },
      };
    }
    // Pair index mồ côi (session bị xoá) — fallthrough establish mới.
  }
  try {
    const bundle = await claimBundle(deviceRow.id);
    // D11 fail-closed: degraded (OPK exhausted) cần explicit user confirmation
    // qua policy UX (lib/crypto/policy.ts) — chưa wire vào send path ở M3-PR3.
    // Refuse thay vì silently accept; fallback v2 ở caller không tệ hơn hiện
    // trạng (mọi tin hôm nay đều v2).
    if (bundle.degraded) {
      return { error: "degraded-not-accepted" };
    }
    const ek = await generateIdentityKeyPair();
    const session = await establishOutboundSession({
      ourDakPrivateKey: keys.dakPrivateKey,
      ekPrivateKey: ek.privateKey,
      ekPublicJwk: await exportPublicKeyJwk(ek.publicKey),
      initiatorAccount: keys.userId,
      initiatorDevice: keys.deviceId,
      initiatorCertCanonicalBytes: ownCertBytes,
      responderCertCanonicalBytes: encodeDeviceCertPayloadV1(
        deviceRow.certificate_payload,
      ),
      bundle,
      responderAikPublicKey: aikPublicJwk,
      nowUnix: Math.floor(Date.now() / 1000),
    });
    await persistDrSession(stateKey, session.sessionId, session.state);
    await savePairIndex(pairKey, session.sessionId);
    return {
      entry: {
        deviceId: deviceRow.id,
        accountId: deviceRow.user_id,
        sessionId: session.sessionId,
        state: session.state,
        pendingInit: session.init,
      },
    };
  } catch (e) {
    return { error: (e as Error).message ?? "session_establish_failed" };
  }
}

/**
 * Encrypt một logical message thành per-device envelopes. Side effects:
 * fetch audience + claims, establish/persist sessions. KHÔNG upload — caller
 * giữ envelope bytes trong outbox và upload byte-identical mọi retry.
 */
async function prepareV3FanoutInner(args: {
  convId: string;
  msgId: string;
  plaintextPayload: string;
  messageType: string;
  senderId: string;
}): Promise<V3FanoutResult> {
  if (!m3V3ClientEnabled()) return { status: "unavailable", reason: "disabled" };
  const keys = getDeviceRuntimeKeys(args.senderId);
  if (!keys) return { status: "unavailable", reason: "no-device-keys" };
  const stateKey = localStateKey(args.senderId);
  if (!stateKey) return { status: "unavailable", reason: "no-local-state-key" };

  let audience: AudienceResponse | null;
  try {
    audience = await fetchV3Audience(args.convId);
  } catch (e) {
    return {
      status: "unavailable",
      reason: "audience-fetch-failed",
      detail: (e as Error).message,
    };
  }
  if (!audience) return { status: "unavailable", reason: "not-a-member" };

  const resolution = resolveRecipientsV3({
    conversationId: args.convId,
    ownerId: args.senderId,
    senderDeviceId: keys.deviceId,
    memberUserIds: audience.member_user_ids,
    oversightParentUserIds: audience.oversight_parent_user_ids,
    devices: audience.devices.map((row) => ({
      deviceId: row.id,
      userId: row.user_id,
      status: row.status as "active" | "suspended" | "revoked",
    })),
  });
  if (resolution.recipientDeviceIds.length === 0) {
    return { status: "unavailable", reason: "empty-recipients" };
  }

  const aikByUser = new Map(
    audience.aik_keys.map((row) => [row.user_id, row] as const),
  );
  const ownRow = audience.devices.find((row) => row.id === keys.deviceId);
  if (!ownRow) return { status: "unavailable", reason: "missing-own-cert" };
  const ownCertBytes = encodeDeviceCertPayloadV1(ownRow.certificate_payload);

  const encResult = await encryptV3ToDeviceRows({
    keys,
    stateKey,
    ownCertBytes,
    // Rows resolve trước — device vừa revoke giữa fetch và resolve bị loại
    // khỏi list (undefined bị filter), giữ nguyên semantics skip của loop cũ.
    deviceRows: resolution.recipientDeviceIds
      .map((id) => audience.devices.find((row) => row.id === id))
      .filter((row): row is AudienceDeviceRow => row !== undefined),
    aikByUser,
    plaintextBytes: utf8ToBytes(args.plaintextPayload),
    convId: args.convId,
    msgId: args.msgId,
    senderId: args.senderId,
    messageType: args.messageType,
  });
  if (encResult.status !== "ready") return encResult;

  return {
    status: "ready",
    senderDeviceId: keys.deviceId,
    envelopes: encResult.envelopes,
    audienceFingerprint: await audienceFingerprintV3(resolution.audienceCanonical),
    destinationFingerprint: await destinationFingerprintV3(
      resolution.destinationCanonical,
    ),
  };
}

/**
 * Journal-safe encrypt tới một device set explicit — extraction của fanout
 * inner loop (M3-PR5) để backfill reuse. Backfill KHÔNG đi qua recipient
 * resolution full audience mà target exact devices của một user cụ thể.
 *
 * Invariants giữ nguyên từ send path:
 * - reserve counter TRƯỚC encrypt, gap-advance crash positions, fail-closed
 *   khi journal diverged;
 * - persist session + consume journal TRƯỚC khi envelopes rời module — crash
 *   sau đó để lại counter gap (skip cache xử lý), không bao giờ key reuse;
 * - caller chịu trách nhiệm same-tab serialization (sendChain/backfillChain).
 */
export async function encryptV3ToDeviceRows(args: {
  keys: DeviceRuntimeKeys;
  stateKey: CryptoKey;
  ownCertBytes: Uint8Array;
  deviceRows: AudienceDeviceRow[];
  aikByUser: Map<
    string,
    { user_id: string; account_key_epoch: number; active_aik_public_key: unknown }
  >;
  plaintextBytes: Uint8Array;
  convId: string;
  msgId: string;
  senderId: string;
  messageType: string;
  /** Default "msg" — control channel truyền "control" (M3-PR6). */
  kind?: "msg" | "control";
}): Promise<
  | { status: "ready"; envelopes: { deviceId: string; envelopeHex: string }[] }
  | V3FanoutUnavailable
> {
  const { keys, stateKey, ownCertBytes } = args;
  const entries: FanoutSessionEntry[] = [];
  // journal ids cần consume khi persist — keyed theo deviceId.
  const journalConsumption = new Map<string, string[]>();
  for (const deviceRow of args.deviceRows) {
    const deviceId = deviceRow.id;
    const aikRow = args.aikByUser.get(deviceRow.user_id);
    if (!aikRow?.active_aik_public_key) {
      return { status: "unavailable", reason: "missing-aik", detail: deviceRow.user_id };
    }
    const result = await ensureOutboundSession(
      keys,
      stateKey,
      ownCertBytes,
      deviceRow,
      aikRow.active_aik_public_key as IdentityPublicJwk,
    );
    if ("error" in result) {
      return {
        status: "unavailable",
        reason: "session-establish-failed",
        detail: `${deviceId}: ${result.error}`,
      };
    }

    // ── Crash-safe counter reservation (RFC 003 §10.4) ─────────────────────
    // Reserve TRƯỚC encrypt: atomic cross-tab, monotonic. Positions đã reserve
    // mà chưa consume nhỏ hơn current = crashed sends → gap-advance qua
    // (prefer-gap-over-reuse: key reuse là catastrophic, gap thì skip cache
    // xử lý được). Positions LỚN HƠN current reservation không thể tồn tại
    // trong unconsumed của chính mình — nhưng positions của in-flight sends
    // khác (cross-tab) được bỏ qua nhờ mutex same-tab + filter p < reserved.
    const sessionId = result.entry.sessionId;
    const state = result.entry.state;
    let reserved: number;
    try {
      reserved = await reserveSendCounter(sessionId);
      const unconsumed = await listUnconsumedReservations(sessionId);
      const gaps = unconsumed.filter((pos) => pos < reserved).sort((a, b) => a - b);
      if (gaps.length > 0) {
        // Gaps phải contiguous bắt đầu đúng tại state.ns — không thì persistent
        // state và journal diverged, fail-closed (session reset thuộc PR6).
        const contiguous =
          gaps[0] === state.ns &&
          gaps.every((pos, i) => i === 0 || pos === gaps[i - 1] + 1);
        if (!contiguous) {
          return {
            status: "unavailable",
            reason: "session-establish-failed",
            detail: `${deviceId}: journal diverged`,
          };
        }
        await gapAdvanceSendingChain(state, state.ns, gaps[gaps.length - 1]);
      }
      if (state.ns !== reserved) {
        return {
          status: "unavailable",
          reason: "session-establish-failed",
          detail: `${deviceId}: counter diverged (ns=${state.ns}, reserved=${reserved})`,
        };
      }
      journalConsumption.set(
        deviceId,
        [...gaps, reserved].map((pos) => `${sessionId}:${pos}`),
      );
    } catch (e) {
      return {
        status: "unavailable",
        reason: "session-establish-failed",
        detail: `${deviceId}: reservation ${(e as Error).message}`,
      };
    }
    entries.push(result.entry);
  }

  const fanout = await encryptFanout(
    {
      plaintext: args.plaintextBytes,
      conv: args.convId,
      msg: args.msgId,
      senderAccount: args.senderId,
      senderDevice: keys.deviceId,
      messageType: args.messageType,
      sessions: entries,
      suite: ENVELOPE_SUITE,
      kind: args.kind ?? "msg",
    },
    ENVELOPE_OPTS,
  );

  // Persist mọi session state đã advance + consume journal TRONG CÙNG TX
  // (RFC 003 §10.4 bước 3) TRƯỚC khi envelopes rời module — crash sau đây để
  // lại counter gap (skip cache xử lý), KHÔNG bao giờ reuse chain position.
  for (const result of fanout.envelopes) {
    const entry = entries.find((e) => e.deviceId === result.deviceId);
    if (entry) {
      await persistDrSession(stateKey, entry.sessionId, result.newState, {
        consumedJournalIds: journalConsumption.get(result.deviceId) ?? [],
      });
    }
  }

  return {
    status: "ready",
    envelopes: fanout.envelopes.map((row) => ({
      deviceId: row.deviceId,
      envelopeHex: bytesToHex(row.envelope),
    })),
  };
}

// ── same-tab serialization ──────────────────────────────────────────────────
// Hai fanout concurrent trong cùng tab load cùng persisted state → encrypt 2
// lần từ cùng chain position = key reuse catastrophic. Serialize TOÀN BỘ
// prepare (load→reserve→encrypt→persist) trong tab; cross-tab đã có counter
// reservation atomic trong IDB. Fanout là crypto vài ms — chain không đáng
// kể latency so với network upload sau đó.
let sendChain: Promise<unknown> = Promise.resolve();

export function prepareV3Fanout(args: {
  convId: string;
  msgId: string;
  plaintextPayload: string;
  messageType: string;
  senderId: string;
}): Promise<V3FanoutResult> {
  const run = sendChain.then(() => prepareV3FanoutInner(args));
  sendChain = run.catch(() => {});
  return run;
}
