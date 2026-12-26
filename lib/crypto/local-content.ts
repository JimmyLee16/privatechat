// Encrypted local content history — RFC 003 §10.5 (M3-PR5). Forward secrecy
// xoá message keys sau dùng → ciphertext trong IDB/server không bao giờ
// decrypt lại được. Render history sau reload và parent backfill ĐỀU phải
// đi qua store này: plaintext được encrypt bằng LocalContentKey riêng
// (domain-separated khỏi LocalStateKey), KHÔNG BAO GIỜ nằm raw trong IDB.
//
// Boundary nói thật (§10.5): FS của protocol bảo vệ ciphertext đã rời
// endpoint; nó không xoá plaintext khỏi endpoint khi product chọn giữ
// history. Endpoint compromise nằm ngoài threat model.
//
// Lifecycle: xoá/disappearing message phải xoá row tương ứng (delete hooks
// ở caller). Key memory-only, wipe khi lock cùng device runtime keys.

import {
  bytesToBase64Url,
  base64UrlToBytes,
  utf8ToBytes,
  bytesToUtf8,
} from "./encoding";

export const LOCAL_CONTENT_INFO = "privatechat/local-content/v1";
export const LOCAL_CONTENT_AAD_PREFIX = "privatechat/local-content-record/v1";

const DB_NAME = "privatechat-local-content";
const DB_VERSION = 1;
const STORE = "messages";

interface ContentRow {
  /** `${ownerUid}:${messageId}` — primary key. */
  key: string;
  owner_uid: string;
  conv_id: string;
  message_id: string;
  /** ISO timestamp của message gốc — sort/index cho scope iteration. */
  created_at: string;
  /** message_type gốc — AAD context của envelope phải khớp server row, nên
   *  backfill re-encrypt cần giữ đúng type này. */
  message_type: string;
  ciphertext: ArrayBuffer;
  iv: ArrayBuffer;
  updated_at: number;
}

export type LocalContentErrorCode =
  | "localcontent-input-invalid"
  | "localcontent-no-key"
  | "localcontent-crypto-failed"
  | "localcontent-no-idb";

export class LocalContentError extends Error {
  readonly code: LocalContentErrorCode;
  constructor(code: LocalContentErrorCode, message: string) {
    super(message);
    this.name = "LocalContentError";
    this.code = code;
  }
}

function fail(code: LocalContentErrorCode, message: string): never {
  throw new LocalContentError(code, message);
}

const hasIDB = () => typeof indexedDB !== "undefined";

// ---------- LocalContentKey derivation — domain tách khỏi LocalStateKey ----------

/**
 * LocalContentKey = HKDF(input=unlock_root_secret, info="privatechat/local-content/v1", len=32)
 * Cùng root với LocalStateKey nhưng info khác → key separation theo §10.5.
 */
export async function deriveLocalContentKey(
  unlockRootSecret: Uint8Array,
): Promise<CryptoKey> {
  if (unlockRootSecret.length < 16) {
    fail("localcontent-input-invalid", "unlock root secret quá ngắn");
  }
  const ikm = await crypto.subtle.importKey(
    "raw",
    unlockRootSecret as BufferSource,
    "HKDF",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(32) as BufferSource,
      info: utf8ToBytes(LOCAL_CONTENT_INFO) as BufferSource,
    },
    ikm,
    256,
  );
  return crypto.subtle.importKey(
    "raw",
    bits,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

// ---------- memory cache — mirror v3-send local state key pattern ----------

const keyCache = new Map<string, CryptoKey>();

export function cacheLocalContentKey(userId: string, key: CryptoKey): void {
  keyCache.set(userId, key);
}

export function getLocalContentKey(userId: string): CryptoKey | null {
  return keyCache.get(userId) ?? null;
}

export function clearLocalContentKeys(userId?: string): void {
  if (userId) keyCache.delete(userId);
  else keyCache.clear();
}

// ---------- IDB ----------

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "key" });
        // Scope iteration cho backfill: theo conv + window created_at.
        store.createIndex("by_conv_created", ["owner_uid", "conv_id", "created_at"], {
          unique: false,
        });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function aadFor(ownerUid: string, messageId: string): Uint8Array {
  return utf8ToBytes(`${LOCAL_CONTENT_AAD_PREFIX}:${ownerUid}:${messageId}`);
}

async function encryptPayload(
  key: CryptoKey,
  ownerUid: string,
  messageId: string,
  plaintext: Uint8Array,
): Promise<{ ciphertext: ArrayBuffer; iv: ArrayBuffer }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource, additionalData: aadFor(ownerUid, messageId) as BufferSource },
    key,
    plaintext as BufferSource,
  );
  return { ciphertext, iv: iv.buffer as ArrayBuffer };
}

async function decryptPayload(
  key: CryptoKey,
  ownerUid: string,
  messageId: string,
  ciphertext: ArrayBuffer,
  iv: ArrayBuffer,
): Promise<Uint8Array> {
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(iv) as BufferSource, additionalData: aadFor(ownerUid, messageId) as BufferSource },
      key,
      ciphertext,
    );
    return new Uint8Array(plain);
  } catch {
    fail("localcontent-crypto-failed", `không mở được content record ${messageId}`);
  }
}

// ---------- public API ----------

/**
 * Lưu plaintext payload của một message vào encrypted local history.
 * Idempotent theo message id — re-store cùng nội dung là no-op về semantics
 * (bytes ciphertext khác vì iv random nhưng plaintext giải ra giống nhau).
 */
export async function storeLocalContent(args: {
  userId: string;
  convId: string;
  messageId: string;
  createdAt: string;
  plaintextPayload: Uint8Array;
  messageType?: string;
}): Promise<"stored" | "no-idb" | "no-key"> {
  if (!hasIDB()) return "no-idb";
  const key = getLocalContentKey(args.userId);
  if (!key) return "no-key";
  const { ciphertext, iv } = await encryptPayload(
    key,
    args.userId,
    args.messageId,
    args.plaintextPayload,
  );
  const db = await openDb();
  try {
    const tx = db.transaction([STORE], "readwrite");
    tx.objectStore(STORE).put({
      key: `${args.userId}:${args.messageId}`,
      owner_uid: args.userId,
      conv_id: args.convId,
      message_id: args.messageId,
      created_at: args.createdAt,
      message_type: args.messageType ?? "text",
      ciphertext,
      iv,
      updated_at: Date.now(),
    } satisfies ContentRow);
    await txDone(tx);
  } finally {
    db.close();
  }
  return "stored";
}

/** Đọc plaintext payload đã lưu — null nếu không có row hoặc không có key. */
export async function readLocalContent(
  userId: string,
  messageId: string,
): Promise<Uint8Array | null> {
  if (!hasIDB()) return null;
  const key = getLocalContentKey(userId);
  if (!key) return null;
  const db = await openDb();
  let row: ContentRow | undefined;
  try {
    const tx = db.transaction([STORE], "readonly");
    const req = tx.objectStore(STORE).get(`${userId}:${messageId}`);
    row = await new Promise<ContentRow | undefined>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as ContentRow | undefined);
      req.onerror = () => reject(req.error);
    });
    await txDone(tx);
  } finally {
    db.close();
  }
  if (!row) return null;
  return decryptPayload(key, userId, messageId, row.ciphertext, row.iv);
}

export interface LocalContentRecord {
  messageId: string;
  convId: string;
  createdAt: string;
  plaintextPayload: Uint8Array;
  messageType: string;
}

/**
 * Đọc một record đầy đủ (metadata + plaintext) theo message id. Cần cho
 * loss-recovery resend (M3-PR6): re-encrypt phải giữ đúng conv/message_type
 * gốc trong AAD, và plaintext chỉ tồn tại ở store này (FS).
 */
export async function readLocalContentRecord(
  userId: string,
  messageId: string,
): Promise<LocalContentRecord | null> {
  if (!hasIDB()) return null;
  const key = getLocalContentKey(userId);
  if (!key) return null;
  const db = await openDb();
  let row: ContentRow | undefined;
  try {
    const tx = db.transaction([STORE], "readonly");
    const req = tx.objectStore(STORE).get(`${userId}:${messageId}`);
    row = await new Promise<ContentRow | undefined>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as ContentRow | undefined);
      req.onerror = () => reject(req.error);
    });
    await txDone(tx);
  } finally {
    db.close();
  }
  if (!row) return null;
  const plaintext = await decryptPayload(key, userId, messageId, row.ciphertext, row.iv);
  if (!plaintext) return null;
  return {
    messageId: row.message_id,
    convId: row.conv_id,
    createdAt: row.created_at,
    plaintextPayload: plaintext,
    messageType: row.message_type,
  };
}

export interface LocalContentEntry {
  messageId: string;
  createdAt: string;
  plaintextPayload: Uint8Array;
  messageType: string;
}

/**
 * Iterate plaintexts trong scope backfill: một conv, window [since, until]
 * inclusive theo created_at ISO, sort ascending, cap tại limit. ISO strings
 * cùng format so sánh lexicographic được — index đã theo đúng thứ tự đó.
 */
export async function iterateLocalContentScope(args: {
  userId: string;
  convId: string;
  sinceIso: string;
  untilIso: string;
  limit: number;
}): Promise<LocalContentEntry[]> {
  if (!hasIDB()) return [];
  const key = getLocalContentKey(args.userId);
  if (!key) return [];
  const db = await openDb();
  const rows: ContentRow[] = [];
  try {
    const tx = db.transaction([STORE], "readonly");
    const index = tx.objectStore(STORE).index("by_conv_created");
    const range = IDBKeyRange.bound(
      [args.userId, args.convId, args.sinceIso],
      [args.userId, args.convId, args.untilIso + "￿"],
    );
    const req = index.openCursor(range);
    await new Promise<void>((resolve, reject) => {
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor || rows.length >= args.limit) {
          resolve();
          return;
        }
        rows.push(cursor.value as ContentRow);
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
    await txDone(tx);
  } finally {
    db.close();
  }
  const out: LocalContentEntry[] = [];
  for (const row of rows) {
    const plaintext = await decryptPayload(
      key,
      args.userId,
      row.message_id,
      row.ciphertext,
      row.iv,
    );
    out.push({
      messageId: row.message_id,
      createdAt: row.created_at,
      plaintextPayload: plaintext,
      messageType: row.message_type ?? "text",
    });
  }
  return out;
}

/** Xoá content record — lifecycle delete/disappearing của message. */
export async function deleteLocalContent(
  userId: string,
  messageId: string,
): Promise<void> {
  if (!hasIDB()) return;
  const db = await openDb();
  try {
    const tx = db.transaction([STORE], "readwrite");
    tx.objectStore(STORE).delete(`${userId}:${messageId}`);
    await txDone(tx);
  } finally {
    db.close();
  }
}

/** Test helper — serialize plaintext bytes ↔ string cho smoke assertions. */
export function contentBytesToString(bytes: Uint8Array): string {
  return bytesToUtf8(bytes);
}

export function contentStringToBytes(text: string): Uint8Array {
  return utf8ToBytes(text);
}

// base64 helpers re-export cho caller cần stable debug form
export { bytesToBase64Url, base64UrlToBytes };
