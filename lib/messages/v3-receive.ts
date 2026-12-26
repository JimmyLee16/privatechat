// v3 receive path (M3-PR4): envelope hydration + decrypt pipeline.
// Mixed transcript: caller branch theo row.envelope_version — module này chỉ
// xử lý v3; v1/v2 flow nguyên trạng trong chat.ts.
//
// Session resolution order (duplicate/loss handling):
//   1. sid trong header → loadDrSession — covers re-delivery, out-of-order,
//      và cả first-message duplicate (session đã establish).
//   2. Không có session + init tuple → establishInboundSession từ vault
//      prekeys, persist ngay + consume OPK.
//   3. Không session + không init → locked (loss recovery thuộc M3-PR6).

import { getSupabase } from "../realtime/channels";
import { getDeviceRuntimeKeys } from "../crypto/device-runtime";
import { getV3LocalStateKey } from "./v3-send";
import {
  loadDrSession,
  persistDrSession,
  savePairIndex,
  drPairKey,
} from "../crypto/local-state";
import {
  parseEnvelopeV3,
  openEnvelopeV3,
} from "../crypto/envelope-v3";
import {
  buildMessageV3ContextLines,
  parseMessageV3Init,
  decodeRatchetPublicJwk,
} from "../crypto/message-v3";
import { drDeriveRecvKey } from "../crypto/double-ratchet";
import { establishInboundSession } from "../crypto/session-setup";
import { encodeDeviceCertPayloadV1 } from "../crypto/device-cert";
import { hexToBytes, bytesToUtf8 } from "../crypto/encoding";
import {
  readLocalContent,
  storeLocalContent,
} from "../crypto/local-content";
import {
  getSpkPrivateKey,
  getSpkPublicJwk,
  getOpkPrivateKey,
  vaultConsumeOpk,
} from "../crypto/prekey-vault-store";
import type { CachedMessage } from "../db";
import type { IdentityPublicJwk } from "../crypto/identity";

const ENVELOPE_OPTS = { allowDraft: true } as const;

export class V3ReceiveError extends Error {
  constructor(
    public code:
      | "no-device-keys"
      | "no-local-state-key"
      | "no-envelope"
      | "no-session"
      | "missing-prekey"
      | "establish-failed"
      | "gap-too-large"
      | "decrypt-failed",
    message: string,
  ) {
    super(message);
    this.name = "V3ReceiveError";
  }
}

// ---------- envelope hydration ----------

/**
 * Fetch envelope bytes của riêng device này cho các v3 rows, gán vào
 * row.ciphertext dạng hex (mutation in-place trước cacheMessages). RLS đã
 * filter envelope của mình; chọn đúng row recipient_device_id = device hiện
 * tại — envelopes cho device khác của cùng user không decrypt được ở đây.
 * Rows thiếu envelope (device enroll sau khi tin gửi — forward-only D06) giữ
 * ciphertext rỗng → render locked.
 */
export async function hydrateV3Envelopes(
  rows: CachedMessage[],
  me: string,
): Promise<void> {
  const keys = getDeviceRuntimeKeys(me);
  if (!keys) return;
  const v3Rows = rows.filter((row) => row.envelope_version === 3);
  if (v3Rows.length === 0) return;
  const ids = v3Rows.map((row) => row.id);
  // PostgREST bytea trả "\x hex" string. Untyped vì table chưa có trong
  // generated types (migration 0064 chưa apply).
  const client = getSupabase() as unknown as {
    from: (table: string) => {
      select: (cols: string) => {
        in: (
          col: string,
          vals: string[],
        ) => Promise<{
          data:
            | {
                message_id: string;
                recipient_device_id: string;
                envelope: string;
              }[]
            | null;
          error: { message?: string } | null;
        }>;
      };
    };
  };
  const { data, error } = await client
    .from("message_device_envelopes")
    .select("message_id,recipient_device_id,envelope")
    .in("message_id", ids);
  if (error || !data) return;
  const byMessage = new Map<string, string>();
  for (const row of data) {
    if (row.recipient_device_id !== keys.deviceId) continue;
    // bytea wire "\x<hex>" → hex thuần
    const hex = row.envelope.startsWith("\\x") ? row.envelope.slice(2) : row.envelope;
    byMessage.set(row.message_id, hex);
  }
  for (const row of v3Rows) {
    row.ciphertext = byMessage.get(row.id) ?? "";
    row.iv = "";
  }
}

// ---------- decrypt pipeline ----------

interface AudienceCacheEntry {
  devices: {
    id: string;
    user_id: string;
    certificate_payload: unknown;
    status: string;
  }[];
  fetchedAt: number;
}

// Cert fetch cache ngắn hạn — inbound establish cần canonical cert bytes của
// cả hai phía. 60s TTL: cert rotation hiếm, và establish chỉ xảy ra một lần
// per session nên cache hầu như không ảnh hưởng freshness.
const audienceCache = new Map<string, AudienceCacheEntry>();

async function fetchCertPayloads(
  convId: string,
): Promise<AudienceCacheEntry["devices"] | null> {
  const cached = audienceCache.get(convId);
  if (cached && Date.now() - cached.fetchedAt < 60_000) return cached.devices;
  try {
    const res = await fetch(`/api/messages/v3/audience-devices?conv=${convId}`, {
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { devices?: AudienceCacheEntry["devices"] };
    const devices = data.devices ?? [];
    audienceCache.set(convId, { devices, fetchedAt: Date.now() });
    return devices;
  } catch {
    return null;
  }
}

// ── same-tab serialization ─────────────────────────────────────────────────
// decryptRows dùng Promise.all → concurrent decrypts. Hai decrypt cùng session
// load cùng persisted state rồi persist last-writer-wins → chain state regress
// (skipped keys consumed bị restore, counter lùi). Serialize toàn bộ
// load→derive→persist; crypto vài ms mỗi message không đáng kể so với render.
let recvChain: Promise<unknown> = Promise.resolve();

/**
 * Decrypt một v3 CachedMessage thành plaintext payload string (JSON serialized
 * như v2 plaintext — caller parse chung pipeline). Throw V3ReceiveError coded;
 * caller map sang LockedBubble.
 */
export function decryptV3Message(
  row: CachedMessage,
  me: string,
): Promise<string> {
  const run = recvChain.then(() => decryptV3MessageInner(row, me));
  recvChain = run.catch(() => {});
  return run;
}

export interface V3DecryptCoreResult {
  plaintext: Uint8Array;
  cryptoSenderAccount: string;
  cryptoSenderDevice: string;
  sessionId: string;
}

/**
 * Core decrypt pipeline dùng chung cho message rows và control channel
 * (M3-PR6). Caller truyền binding inputs explicitly:
 * - message rows: conv/msg/type từ row, certConvId = row.conv_id;
 * - control envelopes: conv = NIL_UUID, msg = control_id, type = "control".
 * KHÔNG đụng local content store — lifecycle đó thuộc wrapper caller.
 */
export async function decryptV3EnvelopeCore(args: {
  envelopeHex: string;
  me: string;
  convId: string;
  msgId: string;
  messageType: string;
  /** Fallback khi header thiếu sa/sd — message rows truyền row metadata. */
  fallbackSenderAccount: string;
  fallbackSenderDevice: string;
  /** Conv dùng để resolve cert payloads khi cần inbound establish. */
  certConvId: string;
  /** Cho phép establish inbound từ init tuple. Control channel truyền false
   *  (control không bao giờ carry init — không session = drop). */
  allowEstablish: boolean;
}): Promise<V3DecryptCoreResult> {
  const { me } = args;
  const keys = getDeviceRuntimeKeys(me);
  if (!keys) throw new V3ReceiveError("no-device-keys", "chưa có device keys");
  const stateKey = getV3LocalStateKey(me);
  if (!stateKey) throw new V3ReceiveError("no-local-state-key", "chưa có state key");

  const envelope = hexToBytes(args.envelopeHex);
  const parsed = parseEnvelopeV3(envelope, ENVELOPE_OPTS);
  const header = parsed.header as unknown as Record<string, unknown> & {
    rpk?: unknown;
    pn?: number;
    n?: number;
    sid?: string;
  };
  const sessionId = typeof header.sid === "string" ? header.sid : null;
  if (!sessionId) {
    throw new V3ReceiveError("decrypt-failed", "header thiếu sid");
  }
  // Crypto-sender identity: header sa/sd (M3-PR5) là nguồn truth —
  // backfill re-encrypt có author gốc trong row khác crypto-sender.
  // Envelope cũ không có group này (internal-only, sender=author) →
  // fallback row metadata tương đương semantics.
  const cryptoSenderAccount =
    typeof header.sa === "string" ? header.sa : args.fallbackSenderAccount;
  const cryptoSenderDevice =
    typeof header.sd === "string" ? header.sd : args.fallbackSenderDevice;

  // ── session resolution ──────────────────────────────────────────────────
  let loaded = await loadDrSession(stateKey, sessionId);
  if (!loaded) {
    const init = parseMessageV3Init(parsed.header as never);
    if (!init || !args.allowEstablish) {
      // Giữa chừng chain mà chưa có session — out-of-order trước first message
      // hoặc mất state. Control channel: control không carry init nên cũng
      // rơi vào nhánh này (allowEstablish=false).
      throw new V3ReceiveError("no-session", "chưa có session cho envelope này");
    }
    // Inbound establish cần cert canonical bytes cả hai phía + prekey privates.
    const devices = await fetchCertPayloads(args.certConvId);
    const initiatorRow = devices?.find((d) => d.id === cryptoSenderDevice);
    const responderRow = devices?.find((d) => d.id === keys.deviceId);
    if (!initiatorRow || !responderRow) {
      throw new V3ReceiveError("establish-failed", "thiếu cert payload cho establish");
    }
    const spkPrivate = await getSpkPrivateKey(me, init.spk);
    if (!spkPrivate) {
      throw new V3ReceiveError("missing-prekey", `thiếu SPK private ${init.spk}`);
    }
    const opkPrivate = init.opk ? await getOpkPrivateKey(me, init.opk) : null;
    if (init.opk && !opkPrivate) {
      throw new V3ReceiveError("missing-prekey", `thiếu OPK private ${init.opk}`);
    }
    const spkPublicJwk = getSpkPublicJwk(me, init.spk);
    if (!spkPublicJwk) {
      throw new V3ReceiveError("missing-prekey", `thiếu SPK public ${init.spk}`);
    }
    try {
      // initiator DAK public — cert payload của sender chứa dak JWK.
      const initiatorDak = (initiatorRow.certificate_payload as { dak?: IdentityPublicJwk })
        .dak;
      if (!initiatorDak) {
        throw new V3ReceiveError("establish-failed", "initiator cert thiếu dak");
      }
      const inbound = await establishInboundSession({
        ourDakPrivateKey: keys.dakPrivateKey,
        ourSpkPrivateKey: spkPrivate,
        ourOpkPrivateKey: opkPrivate,
        ourSpkPublicKey: await crypto.subtle.importKey(
          "jwk",
          spkPublicJwk as JsonWebKey,
          { name: "ECDH", namedCurve: "P-256" },
          false,
          [],
        ),
        initiatorDakPublicJwk: initiatorDak,
        init,
        initiatorAccount: cryptoSenderAccount,
        initiatorDevice: cryptoSenderDevice,
        responderAccount: me,
        responderDevice: keys.deviceId,
        initiatorCertCanonicalBytes: encodeDeviceCertPayloadV1(
          initiatorRow.certificate_payload,
        ),
        responderCertCanonicalBytes: encodeDeviceCertPayloadV1(
          responderRow.certificate_payload,
        ),
        initiatorRatchetPublicJwk: decodeRatchetPublicJwk(header.rpk as never),
      });
      // Session id từ x3dh phải khớp sid trong header — mismatch nghĩa là
      // envelope không thuộc session vừa establish (craft/replay) → fail-closed.
      if (inbound.sessionId !== sessionId) {
        throw new V3ReceiveError(
          "establish-failed",
          "session id mismatch sau establish",
        );
      }
      await persistDrSession(stateKey, inbound.sessionId, inbound.state);
      await savePairIndex(
        drPairKey(cryptoSenderAccount, cryptoSenderDevice, me, keys.deviceId),
        inbound.sessionId,
      );
      if (init.opk) await vaultConsumeOpk(me, init.opk);
      loaded = { state: inbound.state, skippedKeysCreatedAt: new Map() };
    } catch (e) {
      if (e instanceof V3ReceiveError) throw e;
      throw new V3ReceiveError(
        "establish-failed",
        (e as Error).message ?? "inbound establish failed",
      );
    }
  }

  // ── derive + open + commit ───────────────────────────────────────────────
  const state = loaded.state;
  const skippedBefore = new Set(state.skippedKeys.keys());
  let derived: Awaited<ReturnType<typeof drDeriveRecvKey>>;
  try {
    derived = await drDeriveRecvKey(state, {
      rpk: decodeRatchetPublicJwk(header.rpk as never),
      pn: header.pn!,
      n: header.n!,
    });
  } catch (e) {
    // dr-gap-too-large/dr-skipped-cap-exceeded là LOSS-RECOVERY signals
    // (RFC sec.14.1: gap > MAX_SKIP → LockedBubble + resend/reset) — surface
    // riêng để UX offer resend thay vì generic corrupt.
    const drCode = (e as { code?: string }).code;
    if (drCode === "dr-gap-too-large" || drCode === "dr-skipped-cap-exceeded") {
      throw new V3ReceiveError(
        "gap-too-large",
        `derive failed: ${(e as Error).message}`,
      );
    }
    // DrError raw còn lại (duplicate/counter-invalid/regression) → coded cho
    // caller map LockedBubble thống nhất. Vẫn fail-closed.
    throw new V3ReceiveError(
      "decrypt-failed",
      `derive failed: ${(e as Error).message}`,
    );
  }
  const { mk, commit } = derived;
  const contextLines = buildMessageV3ContextLines(
    {
      conv: args.convId,
      msg: args.msgId,
      senderAccount: cryptoSenderAccount,
      senderDevice: cryptoSenderDevice,
      recipientAccount: me,
      recipientDevice: keys.deviceId,
      messageType: args.messageType,
    },
    parsed.headerBytes,
  );
  let opened;
  try {
    opened = await openEnvelopeV3(
      { envelope, key: mk, contextLines },
      ENVELOPE_OPTS,
    );
  } catch (e) {
    // AEAD fail → KHÔNG commit — state không advance, skipped keys không burn.
    throw new V3ReceiveError(
      "decrypt-failed",
      `aead open failed: ${(e as Error).message}`,
    );
  }
  commit();

  // Persist state đã advance + skipped-key diff trong cùng tx.
  const skippedAfter = new Set(state.skippedKeys.keys());
  const skippedKeysToSave = [...skippedAfter]
    .filter((id) => !skippedBefore.has(id))
    .map((id) => ({ id, mk: state.skippedKeys.get(id)! }));
  const consumedSkippedKeyIds = [...skippedBefore].filter(
    (id) => !skippedAfter.has(id),
  );
  await persistDrSession(stateKey, sessionId, state, {
    skippedKeysToSave,
    consumedSkippedKeyIds,
  });

  return {
    plaintext: new Uint8Array(opened.plaintext),
    cryptoSenderAccount,
    cryptoSenderDevice,
    sessionId,
  };
}

async function decryptV3MessageInner(
  row: CachedMessage,
  me: string,
): Promise<string> {
  // ── read-through encrypted local history (§10.5) ──
  const cachedPlaintext = await readLocalContent(me, row.id).catch(() => null);
  if (cachedPlaintext) return bytesToUtf8(cachedPlaintext);

  if (!row.ciphertext) {
    throw new V3ReceiveError("no-envelope", "không có envelope cho device này");
  }
  if (!row.sender_device_id) {
    throw new V3ReceiveError("decrypt-failed", "row thiếu sender_device_id");
  }
  const result = await decryptV3EnvelopeCore({
    envelopeHex: row.ciphertext,
    me,
    convId: row.conv_id,
    msgId: row.id,
    messageType: row.message_type,
    fallbackSenderAccount: row.sender_id,
    fallbackSenderDevice: row.sender_device_id,
    certConvId: row.conv_id,
    allowEstablish: true,
  });

  // ── store plaintext vào encrypted local history (§10.5) ──
  await storeLocalContent({
    userId: me,
    convId: row.conv_id,
    messageId: row.id,
    createdAt: row.created_at,
    plaintextPayload: result.plaintext,
    messageType: row.message_type,
  }).catch(() => "no-key" as const);

  return new TextDecoder().decode(result.plaintext);
}

// re-export cho caller cần pair key khi xử lý session control (PR6)
export { drPairKey, savePairIndex };
export type { IdentityPublicJwk };
