// Encrypted local ratchet state — M2-PR5, RFC 003 §10.
// Lớp persistence cho Double Ratchet: LocalStateKey derivation, serialize +
// AES-GCM encrypt session state trước khi ghi IndexedDB, skipped-key store
// riêng với TTL, journal reservation pipeline cho send counter atomicity.
//
// Invariants (RFC 003 §10):
// - Raw chain keys/ratchet private keys KHÔNG BAO GIỜ nằm plaintext trong IDB.
// - LocalStateKey chỉ sống trong memory của caller (unlockStore ở M3+) —
//   module này stateless, nhận key qua tham số, không giữ reference module-level.
// - IDB constraint: không await crypto.subtle giữa một transaction — mọi
//   encrypt/decrypt xảy ra TRƯỚC khi mở tx (journal/reservation pipeline §10.4).

import {
  bytesToBase64Url,
  base64UrlToBytes,
  utf8ToBytes,
  bytesToUtf8,
} from "./encoding";
import type { IdentityPublicJwk } from "./identity";
import {
  DrError,
  kdfChainStep,
  type DrSessionState,
} from "./double-ratchet";

export const LOCAL_STATE_INFO = "privatechat/local-state/v1";
export const DR_SESSION_RECORD_AAD = "privatechat/dr-session-record/v1";
export const DR_SKIPPED_RECORD_AAD = "privatechat/dr-skipped-key/v1";
export const SKIPPED_KEY_TTL_MS = 14 * 24 * 60 * 60 * 1000; // RFC 003 §14.1

const DB_NAME = "privatechat-dr-local";
const DB_VERSION = 2;
const STORE_SESSIONS = "dr_sessions";
const STORE_SKIPPED = "dr_skipped_keys";
const STORE_COUNTERS = "dr_counters";
const STORE_JOURNAL = "dr_journal";
// v2: pairKey (device-pair canonical) → sessionId. Non-secret operational
// metadata — pairKey vốn đã lộ pairing, encrypt thêm không bảo vệ gì.
const STORE_PAIRS = "dr_pair_index";

export type LocalStateErrorCode =
  | "localstate-input-invalid"
  | "localstate-decrypt-failed"
  | "localstate-record-invalid"
  | "localstate-journal-invalid";

export class LocalStateError extends Error {
  readonly code: LocalStateErrorCode;
  constructor(code: LocalStateErrorCode, message: string) {
    super(message);
    this.name = "LocalStateError";
    this.code = code;
  }
}

function fail(code: LocalStateErrorCode, message: string): never {
  throw new LocalStateError(code, message);
}

// ---------- LocalStateKey derivation (RFC 003 §10.3) ----------

/**
 * LocalStateKey = HKDF(input=unlock_root_secret, info="privatechat/local-state/v1", len=32)
 * KHÔNG reuse backup KEK. Key trả về non-extractable — caller giữ trong
 * memory unlockStore và drop reference khi lock().
 */
export async function deriveLocalStateKey(
  unlockRootSecret: Uint8Array,
): Promise<CryptoKey> {
  if (unlockRootSecret.length < 16) {
    fail("localstate-input-invalid", "unlock root secret quá ngắn");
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
      info: utf8ToBytes(LOCAL_STATE_INFO) as BufferSource,
    },
    ikm,
    256,
  );
  const key = await crypto.subtle.importKey(
    "raw",
    bits,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
  // bits là intermediate secret — zeroize copy tạm.
  new Uint8Array(bits).fill(0);
  return key;
}

// ---------- state serialization ----------

interface SerializedDrState {
  v: 1;
  suite: string;
  rk: string;
  cks: string | null;
  ckr: string | null;
  local_priv_pkcs8: string;
  local_pub: IdentityPublicJwk;
  remote_pub: IdentityPublicJwk | null;
  ns: number;
  nr: number;
  pn: number;
  seen: string[];
}

/** Serialize state ra JSON bytes. skippedKeys KHÔNG nằm trong record —
 *  chúng có store riêng (TTL pruning + per-key consume transaction). */
export async function serializeDrState(
  state: DrSessionState,
): Promise<Uint8Array> {
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", state.localRatchetPrivateKey);
  const out: SerializedDrState = {
    v: 1,
    suite: state.suite,
    rk: bytesToBase64Url(state.rk),
    cks: state.cks ? bytesToBase64Url(state.cks) : null,
    ckr: state.ckr ? bytesToBase64Url(state.ckr) : null,
    local_priv_pkcs8: bytesToBase64Url(new Uint8Array(pkcs8)),
    local_pub: state.localRatchetPublicJwk,
    remote_pub: state.remoteRatchetPublicJwk,
    ns: state.ns,
    nr: state.nr,
    pn: state.pn,
    seen: [...state.seenRatchetPubHashes],
  };
  return utf8ToBytes(JSON.stringify(out));
}

export async function deserializeDrState(
  bytes: Uint8Array,
): Promise<DrSessionState> {
  let parsed: SerializedDrState;
  try {
    parsed = JSON.parse(bytesToUtf8(bytes)) as SerializedDrState;
  } catch {
    fail("localstate-record-invalid", "state record JSON malformed");
  }
  if (
    parsed.v !== 1 ||
    typeof parsed.rk !== "string" ||
    typeof parsed.local_priv_pkcs8 !== "string" ||
    !parsed.local_pub ||
    !Array.isArray(parsed.seen) ||
    !Number.isInteger(parsed.ns) ||
    !Number.isInteger(parsed.nr) ||
    !Number.isInteger(parsed.pn)
  ) {
    fail("localstate-record-invalid", "state record shape invalid");
  }
  const privateKey = await crypto.subtle
    .importKey(
      "pkcs8",
      base64UrlToBytes(parsed.local_priv_pkcs8) as BufferSource,
      { name: "ECDH", namedCurve: "P-256" },
      true, // cần extractable để serialize lại ở lần persist sau
      ["deriveBits"],
    )
    .catch(() => fail("localstate-record-invalid", "ratchet private key pkcs8 invalid"));
  return {
    v: 1,
    suite: parsed.suite as DrSessionState["suite"],
    rk: base64UrlToBytes(parsed.rk),
    cks: parsed.cks ? base64UrlToBytes(parsed.cks) : null,
    ckr: parsed.ckr ? base64UrlToBytes(parsed.ckr) : null,
    localRatchetPrivateKey: privateKey,
    localRatchetPublicJwk: parsed.local_pub,
    remoteRatchetPublicJwk: parsed.remote_pub,
    ns: parsed.ns,
    nr: parsed.nr,
    pn: parsed.pn,
    skippedKeys: new Map(),
    seenRatchetPubHashes: new Set(parsed.seen),
  };
}

// ---------- AES-GCM record encryption ----------

export interface EncryptedRecord {
  iv: string; // base64url, 12 bytes
  ciphertext: string; // base64url
}

function aadFor(domain: string, id: string): Uint8Array {
  return utf8ToBytes(`${domain}\n${id}`);
}

export async function encryptRecord(
  key: CryptoKey,
  plaintext: Uint8Array,
  domain: string,
  id: string,
  options: { iv?: Uint8Array } = {},
): Promise<EncryptedRecord> {
  const iv = options.iv ?? crypto.getRandomValues(new Uint8Array(12));
  if (iv.length !== 12) {
    fail("localstate-input-invalid", "iv phải 12 bytes");
  }
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as BufferSource, additionalData: aadFor(domain, id) as BufferSource },
      key,
      plaintext as BufferSource,
    ),
  );
  return { iv: bytesToBase64Url(iv), ciphertext: bytesToBase64Url(ct) };
}

export async function decryptRecord(
  key: CryptoKey,
  record: EncryptedRecord,
  domain: string,
  id: string,
): Promise<Uint8Array> {
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: base64UrlToBytes(record.iv) as BufferSource,
          additionalData: aadFor(domain, id) as BufferSource,
        },
        key,
        base64UrlToBytes(record.ciphertext) as BufferSource,
      ),
    );
  } catch {
    fail("localstate-decrypt-failed", `không mở được record ${domain}`);
  }
}

// ---------- IndexedDB layer ----------

const hasIDB = () => typeof indexedDB !== "undefined";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
        db.createObjectStore(STORE_SESSIONS, { keyPath: "sessionId" });
      }
      if (!db.objectStoreNames.contains(STORE_SKIPPED)) {
        const store = db.createObjectStore(STORE_SKIPPED, { keyPath: "id" });
        store.createIndex("bySession", "sessionId", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_COUNTERS)) {
        db.createObjectStore(STORE_COUNTERS, { keyPath: "sessionId" });
      }
      if (!db.objectStoreNames.contains(STORE_JOURNAL)) {
        const store = db.createObjectStore(STORE_JOURNAL, { keyPath: "id" });
        store.createIndex("bySession", "sessionId", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PAIRS)) {
        db.createObjectStore(STORE_PAIRS, { keyPath: "pairKey" });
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

// ---------- session persistence ----------

interface SessionRow {
  sessionId: string;
  iv: string;
  ciphertext: string;
  updatedAt: number;
}

/**
 * Persist session state: encrypt TRƯỚC (không await crypto trong tx), rồi
 * một tx duy nhất ghi session row + mark consumed mọi journal reservation
 * đã dùng (RFC 003 §10.4 bước 3). `consumedJournalIds` là các reservation
 * counter đã encrypt xong trong batch này.
 */
export async function persistDrSession(
  key: CryptoKey,
  sessionId: string,
  state: DrSessionState,
  options: { consumedJournalIds?: string[]; skippedKeysToSave?: Array<{ id: string; mk: Uint8Array }>; consumedSkippedKeyIds?: string[] } = {},
): Promise<void> {
  if (!hasIDB()) return;
  const serialized = await serializeDrState(state);
  const encrypted = await encryptRecord(key, serialized, DR_SESSION_RECORD_AAD, sessionId);
  // Encrypt skipped keys TRƯỚC tx — mỗi key một record riêng.
  const skippedRows = await Promise.all(
    (options.skippedKeysToSave ?? []).map(async ({ id, mk }) => {
      const enc = await encryptRecord(key, mk, DR_SKIPPED_RECORD_AAD, id);
      return { id, sessionId, iv: enc.iv, ciphertext: enc.ciphertext, createdAt: Date.now() };
    }),
  );
  const db = await openDb();
  try {
    const tx = db.transaction(
      [STORE_SESSIONS, STORE_SKIPPED, STORE_JOURNAL],
      "readwrite",
    );
    const row: SessionRow = {
      sessionId,
      iv: encrypted.iv,
      ciphertext: encrypted.ciphertext,
      updatedAt: Date.now(),
    };
    tx.objectStore(STORE_SESSIONS).put(row);
    for (const skipped of skippedRows) {
      tx.objectStore(STORE_SKIPPED).put(skipped);
    }
    for (const id of options.consumedSkippedKeyIds ?? []) {
      tx.objectStore(STORE_SKIPPED).delete(id);
    }
    for (const journalId of options.consumedJournalIds ?? []) {
      tx.objectStore(STORE_JOURNAL).delete(journalId);
    }
    await txDone(tx);
  } finally {
    db.close();
  }
}

export interface LoadedDrSession {
  state: DrSessionState;
  skippedKeysCreatedAt: Map<string, number>;
}

/** Load + decrypt session state, hydrate skipped keys vào state.skippedKeys,
 *  lazy-prune skipped keys quá TTL (RFC 003 §14.1). Null nếu chưa có. */
export async function loadDrSession(
  key: CryptoKey,
  sessionId: string,
): Promise<LoadedDrSession | null> {
  if (!hasIDB()) return null;
  const db = await openDb();
  try {
    interface SkippedRow {
      id: string;
      sessionId: string;
      iv: string;
      ciphertext: string;
      createdAt: number;
    }
    const { row, skippedRows } = await new Promise<{
      row: SessionRow | undefined;
      skippedRows: SkippedRow[];
    }>((resolve, reject) => {
      const tx = db.transaction([STORE_SESSIONS, STORE_SKIPPED], "readonly");
      const getReq = tx.objectStore(STORE_SESSIONS).get(sessionId);
      const skippedReq = tx.objectStore(STORE_SKIPPED).index("bySession").getAll(sessionId);
      tx.oncomplete = () =>
        resolve({
          row: getReq.result as SessionRow | undefined,
          skippedRows: (skippedReq.result as SkippedRow[]) ?? [],
        });
      tx.onerror = () => reject(tx.error);
    });
    if (!row) return null;
    const plaintext = await decryptRecord(
      key,
      { iv: row.iv, ciphertext: row.ciphertext },
      DR_SESSION_RECORD_AAD,
      sessionId,
    );
    const state = await deserializeDrState(plaintext);
    plaintext.fill(0);
    const createdAtMap = new Map<string, number>();
    const expiredIds: string[] = [];
    const now = Date.now();
    for (const skipped of skippedRows) {
      if (now - skipped.createdAt > SKIPPED_KEY_TTL_MS) {
        expiredIds.push(skipped.id);
        continue;
      }
      const mk = await decryptRecord(
        key,
        { iv: skipped.iv, ciphertext: skipped.ciphertext },
        DR_SKIPPED_RECORD_AAD,
        skipped.id,
      );
      // skippedKeyId trong core là `${rpkHash}.${n}` — id store chính là key đó.
      state.skippedKeys.set(skipped.id, mk);
      createdAtMap.set(skipped.id, skipped.createdAt);
    }
    // Prune expired — fire-and-forget trong tx riêng, không block load.
    if (expiredIds.length > 0) {
      const pruneTx = db.transaction(STORE_SKIPPED, "readwrite");
      for (const id of expiredIds) {
        pruneTx.objectStore(STORE_SKIPPED).delete(id);
      }
      await txDone(pruneTx);
    }
    return { state, skippedKeysCreatedAt: createdAtMap };
  } finally {
    db.close();
  }
}

export async function deleteDrSession(sessionId: string): Promise<void> {
  if (!hasIDB()) return;
  const db = await openDb();
  try {
    const tx = db.transaction(
      [STORE_SESSIONS, STORE_SKIPPED, STORE_COUNTERS, STORE_JOURNAL],
      "readwrite",
    );
    tx.objectStore(STORE_SESSIONS).delete(sessionId);
    tx.objectStore(STORE_COUNTERS).delete(sessionId);
    // Xoá skipped keys + journal rows của session qua index.
    for (const storeName of [STORE_SKIPPED, STORE_JOURNAL] as const) {
      const index = tx.objectStore(storeName).index("bySession");
      const req = index.getAllKeys(sessionId);
      await new Promise<void>((resolve, reject) => {
        req.onsuccess = () => {
          for (const key of req.result) {
            tx.objectStore(storeName).delete(key);
          }
          resolve();
        };
        req.onerror = () => reject(req.error);
      });
    }
    await txDone(tx);
  } finally {
    db.close();
  }
}

// ---------- journal / counter reservation (RFC 003 §10.4) ----------

interface CounterRow {
  sessionId: string;
  nextReserved: number;
}

interface JournalRow {
  id: string; // `${sessionId}:${counter}`
  sessionId: string;
  counter: number;
  createdAt: number;
}

/**
 * Bước 1 của send pipeline: reserve `(sessionId, counter)` trong một IDB tx
 * ngắn, KHÔNG có crypto. Counter đã reserve không bao giờ reuse kể cả crash
 * ngay sau đó. Trả về counter được reserve — caller dùng cho message này.
 */
export async function reserveSendCounter(sessionId: string): Promise<number> {
  if (!hasIDB()) {
    fail("localstate-input-invalid", "IndexedDB không khả dụng");
  }
  const db = await openDb();
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction([STORE_COUNTERS, STORE_JOURNAL], "readwrite");
      const counterStore = tx.objectStore(STORE_COUNTERS);
      const getReq = counterStore.get(sessionId);
      getReq.onsuccess = () => {
        const existing = getReq.result as CounterRow | undefined;
        const counter = existing?.nextReserved ?? 0;
        counterStore.put({ sessionId, nextReserved: counter + 1 } satisfies CounterRow);
        tx.objectStore(STORE_JOURNAL).put({
          id: `${sessionId}:${counter}`,
          sessionId,
          counter,
          createdAt: Date.now(),
        } satisfies JournalRow);
        resolve(counter);
      };
      getReq.onerror = () => reject(getReq.error);
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** Crash recovery (§10.4 bước 4): liệt kê counters đã reserve nhưng chưa
 *  consume — chain phải gap-advance qua chúng trước lần send kế tiếp. */
export async function listUnconsumedReservations(sessionId: string): Promise<number[]> {
  if (!hasIDB()) return [];
  const db = await openDb();
  try {
    return await new Promise<number[]>((resolve, reject) => {
      const tx = db.transaction(STORE_JOURNAL, "readonly");
      const req = tx.objectStore(STORE_JOURNAL).index("bySession").getAll(sessionId);
      req.onsuccess = () => {
        const rows = (req.result as JournalRow[]) ?? [];
        resolve(rows.map((r) => r.counter).sort((a, b) => a - b));
      };
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

/**
 * Gap-advance sending chain qua các counter đã reserve-nhưng-chưa-consume:
 * derive và DISCARD message keys (plaintext/outbox đã mất khi crash — đúng
 * nguyên tắc prefer-gap-over-reuse). Mutate state; caller persist sau.
 */
export async function gapAdvanceSendingChain(
  state: DrSessionState,
  fromCounter: number,
  throughCounter: number,
): Promise<void> {
  if (!state.cks) {
    throw new DrError("dr-state-invalid", "không có sending chain để gap-advance");
  }
  if (throughCounter < fromCounter) return;
  // state.ns hiện tại phải khớp fromCounter — nếu không, persistent state
  // và journal đã diverge, fail-closed thay vì đoán.
  if (state.ns !== fromCounter) {
    throw new DrError(
      "dr-counter-invalid",
      `state.ns=${state.ns} nhưng journal bắt đầu từ ${fromCounter} — diverged, cần session reset`,
    );
  }
  for (let c = fromCounter; c <= throughCounter; c++) {
    const { ckNext } = await kdfChainStep(state.cks);
    state.cks = ckNext;
    state.ns += 1;
  }
}

/** Xoá journal rows đã consume sau khi persist state thành công — nếu
 *  persist dùng persistDrSession thì đã xoá trong cùng tx, không cần hàm này. */
export function journalIdFor(sessionId: string, counter: number): string {
  return `${sessionId}:${counter}`;
}

// ---------- pair index (v2) ----------

interface PairRow {
  pairKey: string;
  sessionId: string;
  updatedAt: number;
}

/** Canonical pair key — deterministic cho một unordered device pair theo
 *  direction: initiator là local device, responder là remote. KHÔNG symmetric:
 *  (A→B) và (B→A) là hai sessions khác nhau theo thiết kế x3dh. */
export function drPairKey(
  localAccount: string,
  localDevice: string,
  remoteAccount: string,
  remoteDevice: string,
): string {
  return `${localAccount}:${localDevice}:${remoteAccount}:${remoteDevice}`;
}

export async function savePairIndex(
  pairKey: string,
  sessionId: string,
): Promise<void> {
  if (!hasIDB()) return;
  const db = await openDb();
  try {
    const tx = db.transaction([STORE_PAIRS], "readwrite");
    tx.objectStore(STORE_PAIRS).put({
      pairKey,
      sessionId,
      updatedAt: Date.now(),
    } satisfies PairRow);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function loadPairIndex(pairKey: string): Promise<string | null> {
  if (!hasIDB()) return null;
  const db = await openDb();
  try {
    const tx = db.transaction([STORE_PAIRS], "readonly");
    const req = tx.objectStore(STORE_PAIRS).get(pairKey);
    const row = await new Promise<PairRow | undefined>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as PairRow | undefined);
      req.onerror = () => reject(req.error);
    });
    await txDone(tx);
    return row?.sessionId ?? null;
  } finally {
    db.close();
  }
}

export async function deletePairIndex(pairKey: string): Promise<void> {
  if (!hasIDB()) return;
  const db = await openDb();
  try {
    const tx = db.transaction([STORE_PAIRS], "readwrite");
    tx.objectStore(STORE_PAIRS).delete(pairKey);
    await txDone(tx);
  } finally {
    db.close();
  }
}
