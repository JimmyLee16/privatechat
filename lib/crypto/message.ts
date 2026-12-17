// Message envelope: iv 12B random + AES-GCM(senderKey, JSON payload).
// Row messages: ciphertext bytea + iv bytea + key_version int.
// Payload: {text?, attachments?[{path,fileKey,iv,name,size,mime}], reply_to?,
//           reactions?} — non-text payload (file/system/call) đi cùng envelope.
//
// Contract freeze (work-plan §Contracts):
//   encryptMessage(senderKey, payload, context?) → {ciphertext, iv}
//     — strings = base64url; context C8 tạo envelope v2 + AAD, omit = legacy v1.
//   decryptMessage(senderKey, ciphertext, iv, context?) → payload;
//     chấp nhận base64/base64url/bytea-string/bytes (chat.ts dùng string,
//     use-monitor.ts dùng Uint8Array).
//   getSenderKey(convId, ownerId) → re-export từ sender-key.ts
//     (use-monitor import từ module này — giữ đúng contract).
// (docs/crypto.md §Message encryption)

import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  canonicalJson,
  randomBytes,
  toBytes,
  utf8ToBytes,
} from "./encoding";

// Contract: monitor/data layer import getSenderKey từ "@/lib/crypto/message".
export { getSenderKey } from "./sender-key";

/** Attachment descriptor nằm TRONG ciphertext message — fileKey không lưu riêng. */
export interface MessageAttachment {
  /** Storage path: {conv_id}/{msg_id}/{rand} trong bucket "attachments". */
  path: string;
  /** AES-256 fileKey, base64url — chỉ ai unwrap được sender key mới có. */
  fileKey: string;
  /** IV của file ciphertext, base64url. */
  iv: string;
  name: string;
  size: number;
  mime: string;
  /** Voice message: duration ms — render player thay file card. */
  duration_ms?: number;
  /** Ảnh: JPEG ~32px base64url — preview mờ tức thì trước khi decrypt xong
   *  (nhúng trong ciphertext → vẫn E2E). */
  thumb?: string;
}

export interface MessagePayload {
  text?: string;
  attachments?: MessageAttachment[];
  /** message id được reply. */
  reply_to?: string | null;
  /** {messageId: emoji} — strict mode: reactions đi trong ciphertext. */
  reactions?: Record<string, string>;
  /** Tin được forward — UI hiện "↪ Đã chuyển tiếp" (không lộ nguồn). */
  fwd?: boolean;
  /** System event (message_type='system') — member add/remove/leave,
   *  nickname, rename. ids render thành tên ở client (profiles cache). */
  sys?: { event: string; target?: string; value?: string };
  /** Sticker từ pack bundle sẵn — render <img /stickers/{pack}/{id}.png>. */
  sticker?: { pack: string; id: string };
  /** Game envelope (message_type='game') — lời mời chơi / kết quả / share
   *  điểm solo. Shape đầy đủ: lib/games/types.ts GameRef. Game state KHÔNG
   *  nằm ở đây — nước đi đi qua bảng game_moves (plaintext, RLS 0023). */
  game?: {
    event: string; // 'invite' | 'result' | 'score'
    type: string; // game_type — 'caro3'|'gomoku'|…
    name: string; // tên hiển thị nhúng sẵn cho preview/bubble
    emoji: string;
    session_id?: string;
    winner_id?: string | null;
    result?: string; // 'win'|'draw'|'resign'|'cancel'
    score?: number;
    detail?: string;
  };
}

/** Alias theo tên A4 dùng trong chat.ts — cùng shape. */
export type PlaintextPayload = MessagePayload;

/** Wire shape trả về của encryptMessage — base64url strings. */
export interface EncryptedMessage {
  ciphertext: string;
  iv: string;
}

export type MessagePayloadInput = MessagePayload | string;

/** C8: metadata được AES-GCM xác thực ở envelope v2. */
export interface AADContext {
  conv: string;
  msg: string;
  sender: string;
  key_version: number;
  type: string;
}

// Không có cột version trên server: v2 tự nhận diện bằng magic trong bytea.
// Legacy v1 là raw AES-GCM ciphertext và vẫn đi đường decrypt không-AAD.
const V2_MAGIC = utf8ToBytes("PCMSG02\0");
const AAD_DOMAIN = "privatechat/message-aad-v2";

function hasV2Magic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= V2_MAGIC.length &&
    V2_MAGIC.every((byte, index) => bytes[index] === byte)
  );
}

function assertAADContext(context: AADContext): void {
  if (
    !context ||
    typeof context.conv !== "string" ||
    !context.conv ||
    typeof context.msg !== "string" ||
    !context.msg ||
    typeof context.sender !== "string" ||
    !context.sender ||
    !Number.isSafeInteger(context.key_version) ||
    context.key_version < 1 ||
    typeof context.type !== "string" ||
    !context.type
  ) {
    throw new Error("AAD v2 context không hợp lệ");
  }
}

function aadBytes(context: AADContext): Uint8Array {
  assertAADContext(context);
  return utf8ToBytes(
    `${AAD_DOMAIN}\n${canonicalJson({
      conv: context.conv,
      msg: context.msg,
      sender: context.sender,
      key_version: context.key_version,
      type: context.type,
    })}`,
  );
}

function normalizePayload(p: MessagePayloadInput): MessagePayload {
  return typeof p === "string" ? { text: p } : p;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function optionalString(value: unknown, allowNull = false): boolean {
  return (
    value === undefined ||
    (allowNull && value === null) ||
    typeof value === "string"
  );
}

function optionalFiniteNumber(value: unknown): boolean {
  return (
    value === undefined ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

/** Fail-closed sau JSON.parse: payload lỗi shape phải thành LockedBubble,
 *  không được trả object sai kiểu cho UI gọi `.trim()`, `.startsWith()`, … */
export function validateMessagePayload(value: unknown): MessagePayload {
  if (!isRecord(value)) throw new Error("message payload malformed");
  if (!optionalString(value.text)) throw new Error("message payload malformed");
  if (!optionalString(value.reply_to, true)) {
    throw new Error("message payload malformed");
  }
  if (value.fwd !== undefined && typeof value.fwd !== "boolean") {
    throw new Error("message payload malformed");
  }
  if (value.reactions !== undefined) {
    if (
      !isRecord(value.reactions) ||
      Object.values(value.reactions).some((emoji) => typeof emoji !== "string")
    ) {
      throw new Error("message payload malformed");
    }
  }
  if (value.attachments !== undefined) {
    if (!Array.isArray(value.attachments)) {
      throw new Error("message payload malformed");
    }
    for (const attachment of value.attachments) {
      if (
        !isRecord(attachment) ||
        typeof attachment.path !== "string" ||
        typeof attachment.fileKey !== "string" ||
        typeof attachment.iv !== "string" ||
        typeof attachment.name !== "string" ||
        typeof attachment.mime !== "string" ||
        typeof attachment.size !== "number" ||
        !Number.isFinite(attachment.size) ||
        attachment.size < 0 ||
        !optionalString(attachment.thumb) ||
        !optionalFiniteNumber(attachment.duration_ms)
      ) {
        throw new Error("message payload malformed");
      }
    }
  }
  if (value.sys !== undefined) {
    const sys = value.sys;
    if (
      !isRecord(sys) ||
      typeof sys.event !== "string" ||
      !optionalString(sys.target) ||
      !optionalString(sys.value)
    ) {
      throw new Error("message payload malformed");
    }
  }
  if (value.sticker !== undefined) {
    const sticker = value.sticker;
    if (
      !isRecord(sticker) ||
      typeof sticker.pack !== "string" ||
      typeof sticker.id !== "string"
    ) {
      throw new Error("message payload malformed");
    }
  }
  if (value.game !== undefined) {
    const game = value.game;
    if (
      !isRecord(game) ||
      typeof game.event !== "string" ||
      typeof game.type !== "string" ||
      typeof game.name !== "string" ||
      typeof game.emoji !== "string" ||
      !optionalString(game.session_id) ||
      !optionalString(game.winner_id, true) ||
      !optionalString(game.result) ||
      !optionalFiniteNumber(game.score) ||
      !optionalString(game.detail)
    ) {
      throw new Error("message payload malformed");
    }
  }
  return value as MessagePayload;
}

/**
 * encryptMessage(senderKey, payload, context?) → {ciphertext, iv} base64url.
 * Không context = legacy v1; có context = v2 với đầy đủ AAD C8.
 */
export async function encryptMessage(
  senderKey: CryptoKey,
  payload: MessagePayloadInput,
  context?: AADContext,
): Promise<EncryptedMessage> {
  const iv = randomBytes(12);
  const body = utf8ToBytes(JSON.stringify(normalizePayload(payload)));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      context
        ? {
            name: "AES-GCM",
            iv: iv as BufferSource,
            additionalData: aadBytes(context) as BufferSource,
          }
        : { name: "AES-GCM", iv: iv as BufferSource },
      senderKey,
      body as BufferSource,
    ),
  );
  if (!context) {
    return {
      ciphertext: bytesToBase64Url(ct),
      iv: bytesToBase64Url(iv),
    };
  }
  const versioned = new Uint8Array(V2_MAGIC.length + ct.length);
  versioned.set(V2_MAGIC);
  versioned.set(ct, V2_MAGIC.length);
  return {
    ciphertext: bytesToBase64Url(versioned),
    iv: bytesToBase64Url(iv),
  };
}

/** Kiểu input linh hoạt cho ciphertext/iv phía decrypt. */
export type CipherInput =
  | Uint8Array
  | string // base64 | base64url | bytea "\x<hex>"
  | { ciphertext: Uint8Array | string; iv: Uint8Array | string };

/**
 * decryptMessage — 2 call shape:
 *   decryptMessage(key, ciphertext, iv)   ← contract (chat.ts, use-monitor.ts)
 *   decryptMessage(key, {ciphertext, iv}) ← envelope object
 * Trả MessagePayload; AES-GCM tamper → reject (throw).
 */
export async function decryptMessage(
  senderKey: CryptoKey,
  ciphertext: CipherInput,
  iv?: Uint8Array | string,
  context?: AADContext,
): Promise<MessagePayload> {
  let ctBytes: Uint8Array;
  let ivBytes: Uint8Array;
  if (
    typeof ciphertext === "object" &&
    !(ciphertext instanceof Uint8Array) &&
    "ciphertext" in ciphertext
  ) {
    ctBytes = toBytes(ciphertext.ciphertext);
    ivBytes = toBytes(ciphertext.iv);
  } else {
    if (iv === undefined) {
      throw new Error("decryptMessage: thiếu iv");
    }
    ctBytes = toBytes(ciphertext as Uint8Array | string);
    ivBytes = toBytes(iv);
  }
  const isV2 = hasV2Magic(ctBytes);
  if (isV2 && !context) {
    throw new Error("decryptMessage: v2 thiếu AAD context");
  }
  const encrypted = isV2 ? ctBytes.subarray(V2_MAGIC.length) : ctBytes;
  const pt = await crypto.subtle.decrypt(
    isV2
      ? {
          name: "AES-GCM",
          iv: ivBytes as BufferSource,
          additionalData: aadBytes(context!) as BufferSource,
        }
      : { name: "AES-GCM", iv: ivBytes as BufferSource },
    senderKey,
    encrypted as BufferSource,
  );
  return validateMessagePayload(JSON.parse(bytesToUtf8(pt)) as unknown);
}

// ---------- B64 aliases — chat.ts (A4) import tên này; wire = base64url ----------

export function encryptMessageB64(
  senderKey: CryptoKey,
  payload: MessagePayloadInput,
  context?: AADContext,
): Promise<EncryptedMessage> {
  return encryptMessage(senderKey, payload, context);
}

export function decryptMessageB64(
  senderKey: CryptoKey,
  ciphertext: { ciphertext: string; iv: string },
  context?: AADContext,
): Promise<MessagePayload> {
  return decryptMessage(senderKey, ciphertext, undefined, context);
}

// ---------- raw-bytes variants (khi caller tự lo encode) ----------

export async function encryptMessageRaw(
  senderKey: CryptoKey,
  payload: MessagePayloadInput,
  context?: AADContext,
): Promise<{ ciphertext: Uint8Array; iv: Uint8Array }> {
  const { ciphertext, iv } = await encryptMessage(senderKey, payload, context);
  return {
    ciphertext: base64UrlToBytes(ciphertext),
    iv: base64UrlToBytes(iv),
  };
}
