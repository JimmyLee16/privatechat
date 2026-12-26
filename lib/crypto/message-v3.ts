// Message v3 — parser/routing layer cho envelope ratchet (RFC 003 sec.8/9).
//
// Layering:
//   envelope-v3.ts  = transport strict (magic/suite/nonce/AEAD/closed schema)
//   message-v3.ts   = semantics: DR ratchet fields trong header, init tuple,
//                     AAD context binding recipient device (sec.9.2), routing
//                     v1 raw / v2 PCMSG02 / v3 PCENV03.
//
// Fail-closed everywhere: unknown version/suite/shape → reject, không fallback.
// Module pure — không DB/network. Send/receive wiring thuộc M3-PR3/PR4.

import {
  bytesToBase64Url,
  base64UrlToBytes,
  canonicalJson,
  utf8ToBytes,
} from "./encoding";
import type { IdentityPublicJwk } from "./identity";
import type { DrMessageKeys } from "./double-ratchet";
import {
  buildCanonicalHeaderV3,
  sealEnvelopeV3,
  openEnvelopeV3,
  parseEnvelopeV3,
  type EnvelopeV3MsgHeaderInput,
  type EnvelopeV3MsgHeader,
  type EnvelopeV3Options,
  type OpenedEnvelopeV3,
  type SealedEnvelopeV3,
} from "./envelope-v3";

// ---------- constants ----------

/** Wire magics — frozen forever, không bao giờ được đổi. */
const V3_MAGIC = "PCENV03\0";
const V2_MAGIC = "PCMSG02\0";

/** RFC 003 sec.8.3: message header cap 2048 bytes (chặt hơn transport cap 4096). */
export const MESSAGE_V3_MAX_HEADER_BYTES = 2048;

/** Domain line đầu tiên của context lines (RFC 003 sec.9.2). */
export const MESSAGE_V3_CONTEXT_DOMAIN = "privatechat/dr-message-aad-v3";

export type MessageWireVersion = 1 | 2 | 3;

export type MessageV3ErrorCode =
  | "msgv3-input-invalid"
  | "msgv3-header-too-large"
  | "msgv3-context-invalid"
  | "msgv3-init-invalid"
  | "msgv3-jwk-invalid";

export class MessageV3Error extends Error {
  readonly code: MessageV3ErrorCode;
  constructor(code: MessageV3ErrorCode, message: string) {
    super(message);
    this.name = "MessageV3Error";
    this.code = code;
  }
}

function fail(code: MessageV3ErrorCode, message: string): never {
  throw new MessageV3Error(code, message);
}

// ---------- routing ----------

/**
 * Detect wire version từ bytes. v1 = raw ciphertext không magic (legacy).
 * Không bao giờ trả về "unknown": bytes không khớp magic nào là v1 theo
 * legacy contract — nhưng caller v3-only phải explicit reject version khác.
 */
export function detectMessageWireVersion(
  bytes: Uint8Array | ArrayBuffer,
): MessageWireVersion {
  const view =
    bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes.slice(0));
  const v3Magic = utf8ToBytes(V3_MAGIC);
  const v2Magic = utf8ToBytes(V2_MAGIC);
  if (
    view.length >= v3Magic.length &&
    v3Magic.every((byte, index) => view[index] === byte)
  ) {
    return 3;
  }
  if (
    view.length >= v2Magic.length &&
    v2Magic.every((byte, index) => view[index] === byte)
  ) {
    return 2;
  }
  return 1;
}

// ---------- ratchet JWK encoding ----------

/**
 * Encode ratchet public JWK thành base64url(canonical JSON) cho header field.
 * Canonical JSON đảm bảo byte-identical encoding cho cùng một key — cần cho
 * ratchet-regression detection so sánh header giữa các implementation.
 */
export function encodeRatchetPublicJwk(jwk: IdentityPublicJwk): string {
  if (!jwk || typeof jwk !== "object" || !jwk.kty || !jwk.x || !jwk.y) {
    return fail("msgv3-jwk-invalid", "Ratchet public JWK thiếu kty/x/y");
  }
  return bytesToBase64Url(utf8ToBytes(canonicalJson(jwk)));
}

export function decodeRatchetPublicJwk(encoded: string): IdentityPublicJwk {
  let json: string;
  try {
    json = new TextDecoder().decode(base64UrlToBytes(encoded));
  } catch {
    return fail("msgv3-jwk-invalid", "Ratchet public JWK base64url malformed");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return fail("msgv3-jwk-invalid", "Ratchet public JWK JSON malformed");
  }
  const jwk = parsed as Partial<IdentityPublicJwk>;
  // Canonical shape do exportPublicKeyJwk emit: đúng 6 keys, không hơn không
  // kém — unknown/missing fields reject để decode∘encode = identity exact.
  if (
    !jwk ||
    typeof jwk !== "object" ||
    Object.keys(jwk).sort().join(",") !== "crv,ext,key_ops,kty,x,y" ||
    jwk.kty !== "EC" ||
    jwk.crv !== "P-256" ||
    jwk.ext !== true ||
    !Array.isArray(jwk.key_ops) ||
    jwk.key_ops.length !== 0 ||
    typeof jwk.x !== "string" ||
    typeof jwk.y !== "string" ||
    !/^[A-Za-z0-9_-]+$/.test(jwk.x) ||
    !/^[A-Za-z0-9_-]+$/.test(jwk.y)
  ) {
    return fail("msgv3-jwk-invalid", "Ratchet public JWK shape không hợp lệ");
  }
  return jwk as IdentityPublicJwk;
}

// ---------- init tuple (X3DH first-message binding) ----------

export interface MessageV3InitFields {
  /** Ephemeral public JWK của X3DH initiator. */
  ek: IdentityPublicJwk;
  /** Signed prekey id đã claim. */
  spk: string;
  /** One-time prekey id, null nếu session không dùng OPK. */
  opk: string | null;
}

/**
 * Header input cho một ratchet message. `init` chỉ truyền ở first message
 * của session — enforcement "first only" thuộc session layer (M3-PR3),
 * parser chỉ validate shape/coherence.
 */
export interface MessageV3HeaderParams {
  /** Session id — opaque b64url, thường derive từ session_context_hash. */
  sessionId: string;
  ratchet: DrMessageKeys;
  init?: MessageV3InitFields;
  /** Sender identity group — crypto-sender THẬT (lowercase uuid). Fanout
   *  production luôn truyền: backfill re-encrypt cần phân biệt crypto-sender
   *  khỏi application-layer author (M3-PR5). */
  sender?: { account: string; device: string };
  /** Envelope kind — default "msg". "control" cho control channel
   *  (RFC 003 sec.14.3): cùng ratchet protection, khác payload schema. */
  kind?: "msg" | "control";
}

export function buildMessageV3HeaderInput(
  suite: string,
  params: MessageV3HeaderParams,
): EnvelopeV3MsgHeaderInput {
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(params.sessionId)) {
    return fail(
      "msgv3-input-invalid",
      "Session id phải là base64url 8..128 chars",
    );
  }
  if (
    !Number.isSafeInteger(params.ratchet.pn) ||
    params.ratchet.pn < 0 ||
    !Number.isSafeInteger(params.ratchet.n) ||
    params.ratchet.n < 0
  ) {
    return fail("msgv3-input-invalid", "Ratchet counters phải non-negative");
  }
  if (params.sender !== undefined) {
    if (!UUID_RE.test(params.sender.account) || !UUID_RE.test(params.sender.device)) {
      return fail("msgv3-input-invalid", "sender account/device phải là lowercase uuid");
    }
  }
  const input: EnvelopeV3MsgHeaderInput = {
    kind: params.kind ?? "msg",
    suite,
    sid: params.sessionId,
    rpk: encodeRatchetPublicJwk(params.ratchet.rpk),
    pn: params.ratchet.pn,
    n: params.ratchet.n,
    ...(params.sender !== undefined
      ? { sa: params.sender.account, sd: params.sender.device }
      : {}),
  };
  if (params.init !== undefined) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(params.init.spk)) {
      return fail("msgv3-init-invalid", "init spk id malformed");
    }
    if (
      params.init.opk !== null &&
      !/^[A-Za-z0-9_-]{1,128}$/.test(params.init.opk)
    ) {
      return fail("msgv3-init-invalid", "init opk id malformed");
    }
    input.iek = encodeRatchetPublicJwk(params.init.ek);
    input.ispk = params.init.spk;
    input.iopk = params.init.opk ?? "";
  }
  return input;
}

/** Extract init tuple từ parsed header — undefined nếu không phải first message. */
export function parseMessageV3Init(
  header: EnvelopeV3MsgHeader,
): MessageV3InitFields | undefined {
  if (header.iek === undefined) return undefined;
  return {
    ek: decodeRatchetPublicJwk(header.iek),
    spk: header.ispk!,
    opk: header.iopk === "" ? null : header.iopk!,
  };
}

// ---------- AAD context (RFC 003 sec.9.2) ----------

export interface MessageV3AadBinding {
  conv: string;
  msg: string;
  senderAccount: string;
  senderDevice: string;
  recipientAccount: string;
  recipientDevice: string;
  messageType: string;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function assertUuid(value: string, field: string): void {
  if (!UUID_RE.test(value)) {
    return fail(
      "msgv3-context-invalid",
      `${field} phải là lowercase uuid`,
    );
  }
}

/**
 * Context lines theo sec.9.2: domain line + LF + canonical JSON của binding
 * tuple (bao gồm header_bytes_base64url). Envelope layer prepend thêm domain
 * + raw prefix vào AAD — superset binding, additive strengthening.
 *
 * recipient_device trong binding ngăn server copy envelope của device A
 * sang device B (sec.9.2).
 */
export function buildMessageV3ContextLines(
  binding: MessageV3AadBinding,
  headerBytes: Uint8Array,
): string {
  assertUuid(binding.conv, "conv");
  assertUuid(binding.msg, "msg");
  assertUuid(binding.senderAccount, "sender_account");
  assertUuid(binding.senderDevice, "sender_device");
  assertUuid(binding.recipientAccount, "recipient_account");
  assertUuid(binding.recipientDevice, "recipient_device");
  if (
    typeof binding.messageType !== "string" ||
    binding.messageType.length === 0 ||
    binding.messageType.length > 64 ||
    /[\r\n\0]/.test(binding.messageType)
  ) {
    return fail("msgv3-context-invalid", "message_type malformed");
  }
  if (headerBytes.length === 0) {
    return fail("msgv3-context-invalid", "header bytes rỗng");
  }
  const tuple = {
    conv: binding.conv,
    header_bytes_base64url: bytesToBase64Url(headerBytes),
    message_type: binding.messageType,
    msg: binding.msg,
    recipient_account: binding.recipientAccount,
    recipient_device: binding.recipientDevice,
    sender_account: binding.senderAccount,
    sender_device: binding.senderDevice,
  };
  return MESSAGE_V3_CONTEXT_DOMAIN + "\n" + canonicalJson(tuple);
}

// ---------- seal/open orchestration ----------

export interface MessageV3SealParams {
  suite: string;
  key: Uint8Array | CryptoKey;
  nonce: Uint8Array | ArrayBuffer;
  plaintext: Uint8Array | ArrayBuffer;
  header: MessageV3HeaderParams;
  binding: MessageV3AadBinding;
}

function assertHeaderCap(headerBytes: Uint8Array): void {
  if (headerBytes.length > MESSAGE_V3_MAX_HEADER_BYTES) {
    return fail(
      "msgv3-header-too-large",
      `Message header ${headerBytes.length} bytes vượt cap ${MESSAGE_V3_MAX_HEADER_BYTES} (RFC 003 sec.8.3)`,
    );
  }
}

/**
 * Seal một ratchet message thành envelope v3 hoàn chỉnh. Orchestrate 2 bước
 * vì context lines cần header bytes (đã canonicalize) trước khi seal.
 */
export async function sealMessageV3(
  params: MessageV3SealParams,
  options: EnvelopeV3Options = {},
): Promise<SealedEnvelopeV3> {
  const headerInput = buildMessageV3HeaderInput(params.suite, params.header);
  const headerCanonical = buildCanonicalHeaderV3(headerInput, options);
  const headerBytes = utf8ToBytes(headerCanonical);
  assertHeaderCap(headerBytes);
  const contextLines = buildMessageV3ContextLines(params.binding, headerBytes);
  return sealEnvelopeV3(
    {
      header: headerCanonical,
      key: params.key,
      nonce: params.nonce,
      plaintext: params.plaintext,
      contextLines,
    },
    options,
  );
}

export interface OpenedMessageV3 extends OpenedEnvelopeV3 {
  /** Ratchet fields đã decode sẵn cho DR layer. */
  ratchet: DrMessageKeys;
  sessionId: string;
  init: MessageV3InitFields | undefined;
  /** "msg" | "control" — caller route payload theo kind (control parse qua
   *  control-v3.ts, strict, unknown type fail-closed). */
  kind: "msg" | "control";
}

/**
 * Parse + open một envelope v3 ratchet message. Fail-closed:
 * - envelope không phải kind msg hoặc thiếu ratchet group → reject
 * - header vượt 2048 cap → reject
 * - AAD mismatch (sai binding recipient device/conv/msg) → AEAD fail
 */
export async function openMessageV3(
  envelope: Uint8Array | ArrayBuffer,
  key: Uint8Array | CryptoKey,
  binding: MessageV3AadBinding,
  options: EnvelopeV3Options = {},
): Promise<OpenedMessageV3> {
  const parsed = parseEnvelopeV3(envelope, options);
  if (parsed.header.kind !== "msg" && parsed.header.kind !== "control") {
    return fail("msgv3-input-invalid", "Envelope không phải kind msg/control");
  }
  const header = parsed.header as EnvelopeV3MsgHeader;
  if (header.sid === undefined) {
    return fail(
      "msgv3-input-invalid",
      "Message v3 envelope thiếu ratchet group — không phải ratchet message",
    );
  }
  assertHeaderCap(parsed.headerBytes);
  const contextLines = buildMessageV3ContextLines(binding, parsed.headerBytes);
  const opened = await openEnvelopeV3(
    { envelope, key, contextLines },
    options,
  );
  return {
    ...opened,
    ratchet: {
      rpk: decodeRatchetPublicJwk(header.rpk!),
      pn: header.pn!,
      n: header.n!,
    },
    sessionId: header.sid,
    init: parseMessageV3Init(header),
    kind: header.kind,
  };
}
