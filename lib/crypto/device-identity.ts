// Client device identity — M1-PR6 shadow migration substrate.
// Per-device keypair (DAK agreement ECDH + DSK signing ECDSA) + bản copy AIK
// của account, persist trong IndexedDB DƯỚI DẠNG WRAPPED (AES-GCM) — plaintext
// private key không bao giờ chạm disk, đúng E2E rule của keystore.ts.
// Không tích hợp message path; chỉ phục vụ bootstrap + shadow migration.

import {
  generateIdentityKeyPair,
  exportPrivateKeyPkcs8,
  exportPublicKeyJwk,
  type IdentityPublicJwk,
} from "./identity";
import {
  generateEcdsaP256KeyPair,
  exportEcdsaP256PublicJwk,
} from "./device-cert";
import {
  deriveBackupV3KekFromPrf,
  deriveBackupV3KekFromPassphrase,
  newBackupV3KdfSalt,
  BACKUP_V3_PBKDF2_MIN_ITERATIONS,
} from "../keys/backup-v3";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  utf8ToBytes,
  bytesToUtf8,
  randomBytes,
} from "./encoding";

// ---------- types ----------

/** Plaintext payload trong wrapped record — CHỈ tồn tại trong memory. */
export interface DeviceIdentityPlaintext {
  /** PKCS#8 AIK (ECDSA P-256) private, base64url — copy account-level trên device. */
  aikPriv: string;
  /** PKCS#8 device agreement key (ECDH P-256) private, base64url. */
  dakPriv: string;
  /** PKCS#8 device signing key (ECDSA P-256) private, base64url. */
  dskPriv: string;
}

/** Public metadata — safe để cache plaintext trong IDB. */
export interface DeviceIdentityPublicMeta {
  aikPub: IdentityPublicJwk;
  dakPub: IdentityPublicJwk;
  dskPub: IdentityPublicJwk;
}

/** Record wrapped trong IndexedDB — mirror shape keystore, zero plaintext. */
export interface StoredDeviceIdentity {
  userId: string; // primary key
  deviceId: string;
  /** AES-GCM(KEK, canonical JSON DeviceIdentityPlaintext) — ciphertext. */
  encryptedPayload: ArrayBuffer;
  iv: ArrayBuffer;
  wrapMethod: "webauthn_prf" | "passphrase";
  kdfSalt: ArrayBuffer;
  kdfIterations: number | null;
  publicMeta: DeviceIdentityPublicMeta;
  updatedAt: number;
}

// ---------- generation ----------

/**
 * Sinh bộ key đầy đủ cho genesis bootstrap: AIK (account, ECDSA) + DAK/DSK
 * (device). Tất cả extractable — caller PHẢI wrap/persist ngay rồi drop
 * reference; runtime sau đó dùng bản import non-extractable.
 */
export async function generateGenesisKeyMaterial(): Promise<{
  aik: CryptoKeyPair;
  dak: CryptoKeyPair;
  dsk: CryptoKeyPair;
  deviceId: string;
}> {
  const [aik, dak, dsk] = await Promise.all([
    generateEcdsaP256KeyPair({ extractable: true }),
    generateIdentityKeyPair(), // ECDH P-256, extractable theo contract
    generateEcdsaP256KeyPair({ extractable: true }),
  ]);
  return { aik, dak, dsk, deviceId: crypto.randomUUID() };
}

/** Export toàn bộ private material ra plaintext payload (memory only). */
export async function exportDeviceIdentityPlaintext(keys: {
  aik: CryptoKeyPair;
  dak: CryptoKeyPair;
  dsk: CryptoKeyPair;
}): Promise<DeviceIdentityPlaintext> {
  const [aikPriv, dakPriv, dskPriv] = await Promise.all([
    exportPrivateKeyPkcs8(keys.aik.privateKey),
    exportPrivateKeyPkcs8(keys.dak.privateKey),
    exportPrivateKeyPkcs8(keys.dsk.privateKey),
  ]);
  return {
    aikPriv: bytesToBase64Url(aikPriv),
    dakPriv: bytesToBase64Url(dakPriv),
    dskPriv: bytesToBase64Url(dskPriv),
  };
}

export async function exportDeviceIdentityPublicMeta(keys: {
  aik: CryptoKeyPair;
  dak: CryptoKeyPair;
  dsk: CryptoKeyPair;
}): Promise<DeviceIdentityPublicMeta> {
  const [aikPub, dakPub, dskPub] = await Promise.all([
    exportEcdsaP256PublicJwk(keys.aik.publicKey),
    exportPublicKeyJwk(keys.dak.publicKey),
    exportEcdsaP256PublicJwk(keys.dsk.publicKey),
  ]);
  return { aikPub, dakPub, dskPub };
}

// ---------- wrap/unwrap (domain-separated backup-v3 KEK) ----------

export type DeviceIdentitySecret =
  | { kind: "prf"; output: Uint8Array }
  | { kind: "passphrase"; passphrase: string };

async function deriveStorageKek(
  secret: DeviceIdentitySecret,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  if (secret.kind === "prf") {
    // PRF output có thể dài hơn 32 bytes trên một số authenticator — v3
    // strict 32, slice canonical như legacy keystore.
    return deriveBackupV3KekFromPrf(secret.output.subarray(0, 32), salt);
  }
  return deriveBackupV3KekFromPassphrase(secret.passphrase, {
    salt,
    iterations,
  });
}

/**
 * Wrap plaintext identity vào record persist được. KEK derive từ cùng secret
 * của session unlock nhưng domain-separated (backup-v3 HKDF info) + salt riêng
 * — không reuse trực tiếp legacy KEK.
 */
export async function wrapDeviceIdentity(args: {
  userId: string;
  deviceId: string;
  plaintext: DeviceIdentityPlaintext;
  publicMeta: DeviceIdentityPublicMeta;
  secret: DeviceIdentitySecret;
}): Promise<StoredDeviceIdentity> {
  const kdfSalt = newBackupV3KdfSalt();
  const iterations =
    args.secret.kind === "passphrase" ? BACKUP_V3_PBKDF2_MIN_ITERATIONS : null;
  const kek = await deriveStorageKek(args.secret, kdfSalt, iterations ?? 0);
  const iv = randomBytes(12);
  const payloadBytes = utf8ToBytes(JSON.stringify(args.plaintext));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      kek,
      payloadBytes as BufferSource,
    ),
  );
  payloadBytes.fill(0);
  return {
    userId: args.userId,
    deviceId: args.deviceId,
    encryptedPayload: encrypted.buffer as ArrayBuffer,
    iv: iv.buffer as ArrayBuffer,
    wrapMethod: args.secret.kind === "prf" ? "webauthn_prf" : "passphrase",
    kdfSalt: kdfSalt.buffer as ArrayBuffer,
    kdfIterations: iterations,
    publicMeta: args.publicMeta,
    updatedAt: Date.now(),
  };
}

/** Unwrap về plaintext — caller giữ trong memory, zero khi xong nếu có thể. */
export async function unwrapDeviceIdentity(
  record: StoredDeviceIdentity,
  secret: DeviceIdentitySecret,
): Promise<DeviceIdentityPlaintext> {
  const kek = await deriveStorageKek(
    secret,
    new Uint8Array(record.kdfSalt),
    record.kdfIterations ?? 0,
  );
  const plaintext = new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: new Uint8Array(record.iv) as BufferSource,
      },
      kek,
      new Uint8Array(record.encryptedPayload) as BufferSource,
    ),
  );
  const parsed = JSON.parse(bytesToUtf8(plaintext)) as DeviceIdentityPlaintext;
  plaintext.fill(0);
  return parsed;
}

// ---------- IndexedDB store ----------
// DB riêng tách khỏi privatechat-keystore: keystore.ts mở DB kia ở version 1
// cứng, nâng version ở đây sẽ làm legacy open throw VersionError.

const DB_NAME = "privatechat-device-keys";
const DB_VERSION = 1;
const DEVICE_STORE = "device_identities";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(DEVICE_STORE)) {
        req.result.createObjectStore(DEVICE_STORE, { keyPath: "userId" });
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
    const tx = db.transaction(DEVICE_STORE, mode);
    const req = fn(tx.objectStore(DEVICE_STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.onerror = () => reject(tx.error);
  });
}

const hasIDB = () => typeof indexedDB !== "undefined";

/** Lưu record ĐÃ wrap — không bao giờ nhận plaintext key material. */
export async function saveDeviceIdentity(
  record: StoredDeviceIdentity,
): Promise<void> {
  if (!hasIDB()) return;
  const db = await openDb();
  try {
    await idbTx(db, "readwrite", (s) => s.put(record));
  } finally {
    db.close();
  }
}

export async function loadDeviceIdentity(
  userId: string,
): Promise<StoredDeviceIdentity | null> {
  if (!hasIDB()) return null;
  const db = await openDb();
  try {
    const row = await idbTx(db, "readonly", (s) => s.get(userId));
    return (row as StoredDeviceIdentity | undefined) ?? null;
  } finally {
    db.close();
  }
}

export async function deleteDeviceIdentity(userId: string): Promise<void> {
  if (!hasIDB()) return;
  const db = await openDb();
  try {
    await idbTx(db, "readwrite", (s) => s.delete(userId));
  } finally {
    db.close();
  }
}

// ---------- base64 helpers cho pkcs8 material trong payload JSON ----------

export function deviceIdentityPrivFromBase64Url(b64: string): Uint8Array {
  return base64UrlToBytes(b64);
}
