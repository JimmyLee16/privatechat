// IndexedDB keystore — lưu DUY NHẤT wrapped private key blob (+ meta public).
// Plaintext private key KHÔNG BAO GIỜ persist — chỉ sống trong unlockStore memory.
// (docs/crypto.md §Identity key — wrap & backup)

import { randomBytes } from "./encoding";

export type WrapMethod = "webauthn_prf" | "passphrase";

/** Record lưu trong IndexedDB — mirror shape của user_key_backups. */
export interface StoredKeyBlob {
  userId: string; // primary key
  /** AES-GCM(KEK, privateKeyPkcs8) — ciphertext, KHÔNG phải plaintext. */
  encryptedPrivateKey: ArrayBuffer;
  iv: ArrayBuffer;
  wrapMethod: WrapMethod;
  /**
   * webauthn_prf → salt cho PRF extension eval (không bí mật — cần gửi
   * authenticator mỗi lần unlock). passphrase → salt cho PBKDF2.
   */
  kdfSalt: ArrayBuffer;
  /** Credential đã wrap khoá (chỉ có nghĩa khi wrapMethod='webauthn_prf'). */
  credentialId?: string; // base64url
  /** JWK public — cache local để khỏi fetch profile khi unlock offline. Public, safe. */
  publicKeyJwk?: JsonWebKey;
  updatedAt: number;
}

// ---------- KEK derivation (không lưu — derive lại mỗi lần unlock) ----------

const PBKDF2_ITERATIONS = 600_000;
export const KDF_SALT_BYTES = 32; // cả PRF salt lẫn PBKDF2 salt đều 32B
export const AES_GCM_IV_BYTES = 12;

/**
 * KEK từ WebAuthn PRF output (32B). Spec: KEK = PRF_output trực tiếp
 * (PRF đã là pseudorandom 32B — không cần KDF thêm).
 */
export async function deriveKekFromPrf(
  prfOutput: ArrayBuffer | Uint8Array,
): Promise<CryptoKey> {
  const bytes =
    prfOutput instanceof Uint8Array ? prfOutput : new Uint8Array(prfOutput);
  if (bytes.length < 32) {
    throw new Error("PRF output quá ngắn — cần ≥32 bytes");
  }
  return crypto.subtle.importKey(
    "raw",
    bytes.subarray(0, 32) as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

/** KEK từ passphrase: PBKDF2(passphrase, salt, 600k iters, SHA-256) → AES-GCM-256. */
export async function deriveKekFromPassphrase(
  passphrase: string,
  salt: ArrayBuffer | Uint8Array,
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase.normalize("NFKC")),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const saltBytes = salt instanceof Uint8Array ? salt : new Uint8Array(salt);
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: saltBytes as BufferSource,
      iterations: PBKDF2_ITERATIONS,
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export function newKdfSalt(): Uint8Array {
  return randomBytes(KDF_SALT_BYTES);
}

// ---------- wrap / unwrap (AES-GCM 256, iv 12B random) ----------

export async function wrapWithKek(
  kek: CryptoKey,
  plaintext: ArrayBuffer | Uint8Array,
): Promise<{ blob: ArrayBuffer; iv: ArrayBuffer }> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const data =
    plaintext instanceof Uint8Array ? plaintext : new Uint8Array(plaintext);
  const blob = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    kek,
    data as BufferSource,
  );
  return { blob, iv: iv.buffer as ArrayBuffer };
}

export async function unwrapWithKek(
  kek: CryptoKey,
  blob: ArrayBuffer | Uint8Array,
  iv: ArrayBuffer | Uint8Array,
): Promise<ArrayBuffer> {
  const ct = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
  const ivB = iv instanceof Uint8Array ? iv : new Uint8Array(iv);
  return crypto.subtle.decrypt(
    { name: "AES-GCM", iv: ivB as BufferSource },
    kek,
    ct as BufferSource,
  );
}

// ---------- IndexedDB store ----------

const DB_NAME = "privatechat-keystore";
const DB_VERSION = 1;
const STORE = "wrapped_keys";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: "userId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbTx<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.onerror = () => reject(tx.error);
  });
}

/** Lưu wrapped blob local. Nhận record ĐÃ wrap — không bao giờ nhận plaintext key. */
export async function saveWrappedKey(record: StoredKeyBlob): Promise<void> {
  const db = await openDb();
  try {
    await idbTx(db, "readwrite", (s) => s.put(record));
  } finally {
    db.close();
  }
}

export async function loadWrappedKey(
  userId: string,
): Promise<StoredKeyBlob | null> {
  const db = await openDb();
  try {
    const row = await idbTx(db, "readonly", (s) =>
      s.get(userId),
    );
    return (row as StoredKeyBlob | undefined) ?? null;
  } finally {
    db.close();
  }
}

export async function deleteWrappedKey(userId: string): Promise<void> {
  const db = await openDb();
  try {
    await idbTx(db, "readwrite", (s) => s.delete(userId));
  } finally {
    db.close();
  }
}
