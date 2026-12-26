import Dexie, { type Table } from "dexie";
import type { IdentityPublicJwk } from "../crypto/identity";
import type { GameProgressRow } from "../games/levels/types";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToPgBytea,
  hexToBytes,
  pgByteaToBytes,
} from "../crypto/encoding";

// ─────────────────────────────────────────────────────────────────────────────
// Dexie / IndexedDB — local persistence (generalplan §Offline & local persistence)
//
// E2E RULE: IndexedDB chỉ chứa CIPHERTEXT (+ iv + metadata). Plaintext không bao
// giờ được ghi xuống disk — decrypt chỉ tồn tại trong memory của zustand store.
// Wire format cho ciphertext/iv trong cache = base64 (khớp contract crypto A2:
// encryptMessage() → { ciphertext: string; iv: string }). Cột `bytea` trên
// Postgres đi qua PostgREST dạng "\x<hex>" → convert ở boundary qua codec dưới.
// ─────────────────────────────────────────────────────────────────────────────

/** Message row như đã normalize sang wire format (base64) — đơn vị lưu trong Dexie. */
export interface CachedMessage {
  id: string; // server uuid (client-generated trước khi gửi → dedupe echo)
  /** Account sở hữu bản cache — KHÔNG suy ra từ sender_id (tin của peer). */
  owner_uid: string;
  conv_id: string;
  sender_id: string;
  ciphertext: string; // base64url — KHÔNG BAO GIỜ plaintext
  iv: string; // base64url
  key_version: number;
  message_type: string;
  created_at: string; // ISO — sort được bằng string compare
  edited_at: string | null;
  deleted_at: string | null;
  expires_at: string | null;
  /** v3 wire metadata (0064). Vắng mặt/1|2 = legacy sender-key rows. Dexie
   *  schemaless cho non-indexed props — additive không cần version bump. */
  envelope_version?: number;
  sender_device_id?: string | null;
}

/** Cached conversation list row — preview giữ ciphertext, UI decrypt vào memory. */
export interface CachedConversation {
  id: string;
  owner_uid: string;
  type: "dm" | "group";
  /** display name đã resolve (group: conv.name; dm: tên peer) — plaintext metadata */
  name: string | null;
  emoji: string | null; // avatar emoji (peer cho dm, conv cho group)
  bg: string | null; // avatar_bg gradient key
  avatar_url: string | null;
  theme_color: string;
  member_ids: string[]; // member user_ids — dùng notify + unread + peerId
  peer_id: string | null; // dm: member ≠ me
  last_message_at: string | null;
  last_message_id: string | null;
  // preview flags — ciphertext của tin cuối (để render preview khi offline)
  last_sender_id: string | null;
  last_ciphertext: string | null; // base64url
  last_iv: string | null;
  last_key_version: number | null;
  last_message_type: string | null;
  my_last_read_at: string | null;
  /** tôi đã mute conv này (conversation_members.muted) — non-indexed field */
  muted?: boolean;
  /** conv DM chờ ba mẹ duyệt (0022) — locked */
  approval_pending?: boolean;
  updated_at: string; // khi row này được refresh
}

/** Tin chờ gửi — ciphertext sẵn sàng insert, plaintext nằm trong ciphertext. */
export interface OutboxItem {
  local_id?: number; // auto-increment PK — thứ tự drain = local_id asc
  id: string; // uuid = server message id (client-generated)
  /** Chỉ account này mới được drain ciphertext này. */
  owner_uid: string;
  conv_id: string;
  sender_id: string;
  ciphertext: string; // base64url wire format
  iv: string;
  key_version: number;
  message_type: string;
  created_at: string;
  retries: number;
  /** epoch ms — flush() bỏ qua item chưa tới hạn (backoff). MAX_SAFE_INTEGER = parked */
  next_attempt_at: number;
  last_error: string | null;
  /** v3 fan-out payload (M3-PR3). Có mặt → flush dùng msg_insert_guarded_v3.
   *  Envelope bytes + fingerprints fix tại lúc encrypt — retry byte-identical
   *  theo exact-retry contract của RPC. Khi v3 có mặt, ciphertext/iv/key_version
   *  là sentinel ("", "", 0) vì fan-out không có single ciphertext. */
  v3?: {
    sender_device_id: string;
    envelopes: { recipient_device_id: string; envelope_hex: string }[];
    audience_fingerprint: string;
    destination_fingerprint: string;
  };
}

interface MetaRow {
  key: string; // legacy key hoặc ownedMetaKey(owner, key)
  owner_uid: string | null;
  value: string;
}

/** Secret commit–reveal của game (nonce, layout battleship, v.v.) — plaintext
 *  local: chống ĐỐI THỦ peek (họ không đọc được IndexedDB của mình), không
 *  phải bảo mật server. Key: "rps:{sessionId}:r{n}" | "bs:{sessionId}". */
export interface GameSecretRow {
  key: string;
  /** JSON — nonce/layout tuỳ game */
  value: string;
}

export type { GameProgressRow };

export type PeerKeyPinStatus = "unverified" | "verified" | "changed";

/** TOFU identity pin — chỉ public JWK/fingerprint, không có private key hay
 *  plaintext message. `key` đã namespace theo account sở hữu pin. */
export interface PeerKeyPinRow {
  key: string;
  owner_uid: string;
  peer_id: string;
  public_key: IdentityPublicJwk;
  fingerprint: string;
  previous_fingerprint: string | null;
  status: PeerKeyPinStatus;
  first_seen_at: number;
  last_seen_at: number;
  verified_at: number | null;
  history_approved_at: number | null;
  /** Consent lịch sử theo đúng conv — duyệt một conv không mở conv khác. */
  history_approved_convs: string[];
  /** Các conv đang chờ user duyệt wrap lịch sử cho peer này (kể cả parent
   *  không là conversation member). */
  history_requested_convs: string[];
}

export class PrivateChatDB extends Dexie {
  messages!: Table<CachedMessage, string>;
  conversations!: Table<CachedConversation, string>;
  outbox!: Table<OutboxItem, number>;
  meta!: Table<MetaRow, string>;
  game_secrets!: Table<GameSecretRow, string>;
  game_progress!: Table<GameProgressRow, string>;
  peer_key_pins!: Table<PeerKeyPinRow, string>;

  constructor() {
    super("privatechat");
    this.version(1).stores({
      // PK `id` + index conv_id + compound [conv_id+created_at] cho pagination
      messages: "id, conv_id, [conv_id+created_at]",
      conversations: "id, last_message_at",
      outbox: "++local_id, conv_id, created_at",
      meta: "key",
    });
    this.version(2).stores({
      // commit–reveal secrets — lib/games/secrets.ts
      game_secrets: "key",
    });
    this.version(3)
      .stores({
        messages:
          "id, owner_uid, conv_id, expires_at, [conv_id+created_at], [owner_uid+conv_id+created_at]",
        conversations: "id, owner_uid, last_message_at",
        outbox: "++local_id, owner_uid, conv_id, created_at",
        meta: "key, owner_uid, [owner_uid+key]",
      })
      .upgrade(async (tx) => {
        // Dữ liệu v1/v2 không có owner đáng tin. Quarantine thay vì đoán account;
        // ciphertext vẫn giữ nguyên nhưng không được đọc/drain bởi session mới.
        await tx.table("messages").toCollection().modify((row) => {
          row.owner_uid = "";
          row.expires_at ??= null;
        });
        await tx.table("conversations").toCollection().modify((row) => {
          row.owner_uid = "";
          row.last_message_id ??= null;
        });
        await tx.table("outbox").toCollection().modify((row) => {
          // Outbox chỉ chứa tin do chính account ký/gửi → sender_id là owner
          // đáng tin duy nhất có thể migrate mà không làm mất pending ciphertext.
          row.owner_uid = row.sender_id;
        });
        await tx.table("meta").toCollection().modify((row) => {
          row.owner_uid = null;
        });
      });
    this.version(4).stores({
      // C8 TOFU — public keys only; account-scoped để không dùng chéo trust.
      peer_key_pins:
        "key, owner_uid, peer_id, status, [owner_uid+peer_id], [owner_uid+status]",
    });
    this.version(5).stores({ game_progress: "key" });
  }
}

export const db = new PrivateChatDB();

const hasIDB = () => typeof indexedDB !== "undefined";

/** Fail-closed cho expiry không parse được: không giữ/render dữ liệu có hạn lỗi. */
export function isMessageExpired(
  expiresAt: string | null | undefined,
  now = Date.now(),
): boolean {
  if (expiresAt == null) return false;
  const ts = Date.parse(expiresAt);
  return !Number.isFinite(ts) || ts <= now;
}

export function isOwnedBy(
  row: { owner_uid?: string | null },
  ownerUid?: string,
): boolean {
  return ownerUid ? row.owner_uid === ownerUid : !row.owner_uid;
}

/** Pure filter dùng chung cho cache read/tests — expired không lọt data path. */
export function filterLiveMessages<T extends CachedMessage>(
  rows: T[],
  ownerUid: string | undefined,
  now = Date.now(),
): T[] {
  return rows.filter(
    (row) => isOwnedBy(row, ownerUid) && !isMessageExpired(row.expires_at, now),
  );
}

/** Pure guard cho drain: owner rỗng/sai account/fake sender đều không được gửi. */
export function canDrainOutboxItem(
  item: Pick<OutboxItem, "owner_uid" | "sender_id" | "next_attempt_at">,
  ownerUid: string,
  now = Date.now(),
): boolean {
  return Boolean(
    ownerUid &&
      item.owner_uid === ownerUid &&
      item.sender_id === ownerUid &&
      item.next_attempt_at <= now,
  );
}

/** Namespace key thay vì đổi PK meta → các caller legacy vẫn giữ nguyên API. */
export function ownedMetaKey(ownerUid: string, key: string): string {
  return `${ownerUid.length}:${ownerUid}${key}`;
}

// ── bytea ⇄ wire codecs ───────────────────────────────────────────────────────
// Wire format trong Dexie/outbox = base64url — khớp output encryptMessageB64()
// của A2 (lib/crypto/message.ts). Cột `bytea` trên Postgres đi qua PostgREST
// dạng "\x<hex>" → convert ở boundary bằng codec của A2 (crypto/encoding.ts).
// Nếu schema đổi sang text/base64url, byteaToWire passthrough.

export function wireToBytea(b64url: string): string {
  return bytesToPgBytea(base64UrlToBytes(b64url));
}

export function byteaToWire(s: string): string {
  // L14: strict theo wire format thật — chỉ 3 shape được chấp nhận:
  const v: unknown = s;
  // (0) Driver trả binary thay vì text → encode thẳng, không đoán.
  if (v instanceof Uint8Array) return bytesToBase64Url(v);
  if (typeof s !== "string") return s;
  // (1) PostgREST: bytea luôn dạng "\x<hex>" — CHỈ nhánh này (và nhánh 2)
  //     được parse hex. Payload lỗi (hex lẻ/ký tự lạ) → passthrough nguyên
  //     (fail-safe: decrypt fail → LockedBubble, không silent-corrupt).
  if (s.startsWith("\\x")) {
    const hex = s.slice(2);
    if (hex.length % 2 === 0 && /^[0-9a-fA-F]*$/.test(hex)) {
      return bytesToBase64Url(pgByteaToBytes(s));
    }
    return s;
  }
  // (2) postgres_changes (public pgc:{conv} channels): bytea tới dạng bare
  //     hex KHÔNG "\x" — đã probe: insert "\\xabab" → payload "abab". Chấp
  //     nhận khi strict-hex + độ dài chẵn + ≥24 ký tự: bytea nhỏ nhất qua
  //     boundary này = AES-GCM iv 12 byte → 24 hex; chuỗi ngắn hơn không
  //     thể là bytea hợp lệ của schema hiện tại.
  //     Ambiguity còn lại (đã biết, không phân biệt được bằng nội dung):
  //     base64url chỉ chứa [0-9a-fA-F] độ dài chẵn ≥24 cũng parse được như
  //     hex — xác suất (22/64)^n trên ciphertext ngẫu nhiên ≈ 0 và wire-
  //     format input hiện không có caller nào feed vào đây; floor 24 ký tự
  //     đã loại trọn trường iv 16-char-b64url (va chạm duy nhất thực tế).
  if (
    s.length >= 24 &&
    s.length % 2 === 0 &&
    /^[0-9a-fA-F]+$/.test(s)
  ) {
    return bytesToBase64Url(hexToBytes(s));
  }
  // (3) Còn lại: coi là đã ở wire format — passthrough nguyên, KỂ CẢ input
  //     rác (không phải strict base64url [A-Za-z0-9_-], length%4≠1) →
  //     fail-safe ở tầng decrypt (LockedBubble), giữ forward-compat nếu
  //     schema sau này đổi sang cột text/base64url format khác.
  return s;
}

// ── messages cache ────────────────────────────────────────────────────────────

/** Cap local ~500 msgs/conv (plan §Offline — eviction). */
export const MAX_CACHED_PER_CONV = 500;

/** Lấy `limit` tin mới nhất của conv, trả asc theo created_at. */
export async function getCachedMessages(
  convId: string,
  limit = 100,
  ownerUid?: string,
): Promise<CachedMessage[]> {
  if (!hasIDB()) return [];
  const rows = ownerUid
    ? await db.messages
        .where("[owner_uid+conv_id+created_at]")
        .between(
          [ownerUid, convId, ""],
          [ownerUid, convId, Dexie.maxKey],
        )
        .reverse()
        .limit(limit)
        .toArray()
    : await db.messages
        .where("[conv_id+created_at]")
        .between([convId, ""], [convId, Dexie.maxKey])
        .reverse()
        .limit(limit)
        .toArray();
  const expired = rows.filter((row) => isMessageExpired(row.expires_at));
  for (const row of expired) await deleteCachedMessage(row.id, row.owner_uid);
  return filterLiveMessages(rows, ownerUid).reverse();
}

/** Lấy `limit` tin CŨ HƠN `before` (created_at < before), trả asc — load-older. */
export async function getCachedMessagesBefore(
  convId: string,
  before: string,
  limit = 100,
  ownerUid?: string,
): Promise<CachedMessage[]> {
  if (!hasIDB()) return [];
  const rows = ownerUid
    ? await db.messages
        .where("[owner_uid+conv_id+created_at]")
        .between([ownerUid, convId, ""], [ownerUid, convId, before])
        .reverse()
        .limit(limit)
        .toArray()
    : await db.messages
        .where("[conv_id+created_at]")
        .between([convId, ""], [convId, before])
        .reverse()
        .limit(limit)
        .toArray();
  const expired = rows.filter((row) => isMessageExpired(row.expires_at));
  for (const row of expired) await deleteCachedMessage(row.id, row.owner_uid);
  return filterLiveMessages(rows, ownerUid).reverse();
}

/** Ghi ciphertext rows vào cache + evict convs bị ảnh hưởng. */
export async function cacheMessages(rows: CachedMessage[]): Promise<void> {
  if (!hasIDB() || rows.length === 0) return;
  const now = Date.now();
  const live = rows.filter((row) => !isMessageExpired(row.expires_at, now));
  for (const row of rows) {
    if (isMessageExpired(row.expires_at, now)) {
      await deleteCachedMessage(row.id, row.owner_uid);
    }
  }
  if (live.length) await db.messages.bulkPut(live);
  const convs = new Set(live.map((r) => `${r.owner_uid}:${r.conv_id}`));
  for (const key of convs) {
    const [ownerUid, convId] = key.split(":", 2);
    await evictConvMessages(convId, MAX_CACHED_PER_CONV, ownerUid);
  }
}

/** Giữ tối đa MAX_CACHED_PER_CONV tin mới nhất của 1 conv, xoá phần cũ. */
export async function evictConvMessages(
  convId: string,
  keep = MAX_CACHED_PER_CONV,
  ownerUid?: string,
): Promise<void> {
  if (!hasIDB()) return;
  const keys = ownerUid
    ? await db.messages
        .where("[owner_uid+conv_id+created_at]")
        .between(
          [ownerUid, convId, ""],
          [ownerUid, convId, Dexie.maxKey],
        )
        .primaryKeys()
    : await db.messages
        .where("[conv_id+created_at]")
        .between([convId, ""], [convId, Dexie.maxKey])
        .primaryKeys();
  if (keys.length > keep) {
    await db.messages.bulkDelete(keys.slice(0, keys.length - keep));
  }
}

export async function deleteCachedMessage(
  id: string,
  ownerUid?: string,
): Promise<void> {
  if (!hasIDB()) return;
  const row = await db.messages.get(id);
  if (!row || !isOwnedBy(row, ownerUid)) return;
  await db.messages.delete(id);
  // Lifecycle §17: xoá cả encrypted local history của message (v3 §10.5).
  // Fire-and-forget — content store có thể chưa init trên thiết bị này.
  if (row.owner_uid) {
    void import("../crypto/local-content")
      .then((m) => m.deleteLocalContent(row.owner_uid, id))
      .catch(() => {});
  }
  const conv = await db.conversations.get(row.conv_id);
  if (conv && conv.owner_uid === row.owner_uid && conv.last_message_id === id) {
    await db.conversations.update(row.conv_id, {
      last_message_id: null,
      last_message_at: null,
      last_sender_id: null,
      last_ciphertext: null,
      last_iv: null,
      last_key_version: null,
      last_message_type: null,
      updated_at: new Date().toISOString(),
    });
  }
}

/** Xoá expiry khỏi Dexie và trả rows để store purge memory/pins/replies. */
export async function sweepExpiredCachedMessages(
  ownerUid: string,
  now = Date.now(),
): Promise<CachedMessage[]> {
  if (!hasIDB() || !ownerUid) return [];
  const expired = await db.messages
    .filter(
      (row) => row.owner_uid === ownerUid && isMessageExpired(row.expires_at, now),
    )
    .toArray();
  for (const row of expired) await deleteCachedMessage(row.id, ownerUid);
  return expired;
}

// ── conversations cache ───────────────────────────────────────────────────────

export async function getCachedConversations(
  ownerUid?: string,
): Promise<CachedConversation[]> {
  if (!hasIDB()) return [];
  const rows = await db.conversations
    .where("owner_uid")
    .equals(ownerUid ?? "")
    .toArray();
  return rows.sort((a, b) =>
    (b.last_message_at ?? "").localeCompare(a.last_message_at ?? ""),
  );
}

export async function cacheConversations(
  rows: CachedConversation[],
  reconcileOwnerUid?: string,
): Promise<void> {
  if (!hasIDB()) return;
  if (reconcileOwnerUid) {
    const existing = await db.conversations
      .where("owner_uid")
      .equals(reconcileOwnerUid)
      .toArray();
    const keep = new Set(rows.map((row) => row.id));
    const stale = existing.filter((row) => !keep.has(row.id)).map((row) => row.id);
    if (stale.length) await db.conversations.bulkDelete(stale);
  }
  const owned = reconcileOwnerUid
    ? rows.filter((row) => row.owner_uid === reconcileOwnerUid)
    : rows;
  if (owned.length) await db.conversations.bulkPut(owned);
}

export async function touchConversation(
  convId: string,
  patch: Partial<CachedConversation>,
): Promise<void> {
  if (!hasIDB()) return;
  const existing = await db.conversations.get(convId);
  if (!existing) return;
  if (patch.owner_uid && existing.owner_uid !== patch.owner_uid) return;
  await db.conversations.update(convId, patch);
}

// ── meta kv (sync cursors, last_read…) ────────────────────────────────────────

export async function getMeta(key: string): Promise<string | null> {
  if (!hasIDB()) return null;
  const row = await db.meta.get(key);
  return row?.value ?? null;
}

export async function setMeta(key: string, value: string): Promise<void> {
  if (!hasIDB()) return;
  await db.meta.put({ key, owner_uid: null, value });
}

export async function getOwnedMeta(
  ownerUid: string,
  key: string,
): Promise<string | null> {
  if (!hasIDB() || !ownerUid) return null;
  const row = await db.meta.get(ownedMetaKey(ownerUid, key));
  return row?.owner_uid === ownerUid ? row.value : null;
}

export async function setOwnedMeta(
  ownerUid: string,
  key: string,
  value: string,
): Promise<void> {
  if (!hasIDB() || !ownerUid) return;
  const storageKey = ownedMetaKey(ownerUid, key);
  await db.meta.put({ key: storageKey, owner_uid: ownerUid, value });
}

export async function deleteOwnedMeta(
  ownerUid: string,
  key: string,
): Promise<void> {
  if (!hasIDB() || !ownerUid) return;
  await db.meta.delete(ownedMetaKey(ownerUid, key));
}
