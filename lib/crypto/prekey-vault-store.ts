// Prekey vault persistence + runtime access (M3-PR4). Vault crypto primitives
// thuộc prekeys.ts — module này lo IDB persistence + memory cache lifecycle:
// unwrap một lần lúc unlock (cùng event với device-runtime), mutate → rewrap
// + persist ngay, wipe khi lock.
//
// Threat model giống device-identity: IDB chỉ chứa ciphertext, KEK derive từ
// unlock secret memory-only, không bao giờ persist key material plaintext.

import {
  wrapPrekeyVault,
  unwrapPrekeyVault,
  derivePrekeyVaultKek,
  emptyPrekeyVault,
  importOpkPrivateKey,
  type PrekeyVaultPlaintext,
} from "./prekeys";
import { randomBytes } from "./encoding";
import type { IdentityPublicJwk } from "./identity";

const DB_NAME = "privatechat-prekey-vault";
const DB_VERSION = 1;
const STORE = "vaults";

interface VaultRow {
  userId: string;
  ciphertext: ArrayBuffer;
  iv: ArrayBuffer;
  /** Salt cho KEK derivation — random per user, không secret. */
  kekSalt: ArrayBuffer;
  updatedAt: number;
}

const hasIDB = () => typeof indexedDB !== "undefined";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "userId" });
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

// ---------- memory cache ----------

interface VaultRuntime {
  vault: PrekeyVaultPlaintext;
  kek: CryptoKey;
  kekSalt: Uint8Array;
}

const cache = new Map<string, VaultRuntime>();

async function persistLocked(userId: string, rt: VaultRuntime): Promise<void> {
  if (!hasIDB()) return;
  const wrapped = await wrapPrekeyVault(rt.vault, rt.kek);
  const db = await openDb();
  try {
    const tx = db.transaction([STORE], "readwrite");
    tx.objectStore(STORE).put({
      userId,
      ciphertext: wrapped.ciphertext,
      iv: wrapped.iv,
      kekSalt: rt.kekSalt.buffer as ArrayBuffer,
      updatedAt: Date.now(),
    } satisfies VaultRow);
    await txDone(tx);
  } finally {
    db.close();
  }
}

/**
 * Unlock-time init: unwrap vault vào memory. Chưa có row (device chưa publish
 * prekey lần nào) → khởi tạo vault rỗng + persist, coi như sẵn sàng cho
 * publish flow. Throw nếu row có nhưng unwrap fail (tamper/sai secret).
 */
export async function initPrekeyVault(
  userId: string,
  secret:
    | { kind: "prf"; output: Uint8Array }
    | { kind: "passphrase"; passphrase: string },
): Promise<"ready" | "no-idb"> {
  if (!hasIDB()) return "no-idb";
  const db = await openDb();
  let row: VaultRow | undefined;
  try {
    const tx = db.transaction([STORE], "readonly");
    const req = tx.objectStore(STORE).get(userId);
    row = await new Promise<VaultRow | undefined>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result as VaultRow | undefined);
      req.onerror = () => reject(req.error);
    });
    await txDone(tx);
  } finally {
    db.close();
  }

  if (row) {
    const kekSalt = new Uint8Array(row.kekSalt);
    const kek = await derivePrekeyVaultKek(secret, kekSalt);
    const vault = await unwrapPrekeyVault(row.ciphertext, row.iv, kek);
    cache.set(userId, { vault, kek, kekSalt });
    return "ready";
  }

  // First init — vault rỗng, salt mới. PHẢI 32 bytes:
  // deriveBackupV3KekFromPrf/Passphrase hard-assert BACKUP_V3_KDF_SALT_BYTES.
  const kekSalt = randomBytes(32);
  const kek = await derivePrekeyVaultKek(secret, kekSalt);
  const rt: VaultRuntime = { vault: emptyPrekeyVault(), kek, kekSalt };
  cache.set(userId, rt);
  await persistLocked(userId, rt);
  return "ready";
}

export function getPrekeyVault(userId: string): PrekeyVaultPlaintext | null {
  return cache.get(userId)?.vault ?? null;
}

export function clearPrekeyVaults(userId?: string): void {
  if (userId) cache.delete(userId);
  else cache.clear();
}

// ---------- mutations — rewrap + persist ngay mỗi lần ----------

async function mutate(
  userId: string,
  fn: (vault: PrekeyVaultPlaintext) => void,
): Promise<boolean> {
  const rt = cache.get(userId);
  if (!rt) return false;
  fn(rt.vault);
  await persistLocked(userId, rt);
  return true;
}

export async function vaultStoreSpk(
  userId: string,
  spkId: string,
  pkcs8B64url: string,
  publicJwk: IdentityPublicJwk,
  serial: number,
): Promise<boolean> {
  return mutate(userId, (vault) => {
    vault.spk[spkId] = { priv: pkcs8B64url, pub: publicJwk };
    if (serial > vault.spkSerial) vault.spkSerial = serial;
  });
}

export async function vaultStoreOpks(
  userId: string,
  entries: Record<string, string>,
): Promise<boolean> {
  return mutate(userId, (vault) => {
    Object.assign(vault.opk, entries);
  });
}

/** OPK đã dùng trong inbound establish — xoá khỏi vault (one-time semantics).
 *  Re-delivery của first message không cần OPK nữa vì session lookup theo sid
 *  chạy TRƯỚC khi establish. */
export async function vaultConsumeOpk(
  userId: string,
  opkId: string,
): Promise<boolean> {
  return mutate(userId, (vault) => {
    delete vault.opk[opkId];
  });
}

/** Prune OPK đã hết trên server hoặc rotated out — replenish flow dùng. */
export async function vaultPruneOpks(
  userId: string,
  keepIds: Set<string>,
): Promise<boolean> {
  return mutate(userId, (vault) => {
    for (const id of Object.keys(vault.opk)) {
      if (!keepIds.has(id)) delete vault.opk[id];
    }
  });
}

// ---------- runtime key access cho inbound session establish ----------

/** Import SPK private key theo id — non-extractable, memory-only usage. */
export async function getSpkPrivateKey(
  userId: string,
  spkId: string,
): Promise<CryptoKey | null> {
  const entry = cache.get(userId)?.vault.spk[spkId];
  if (!entry) return null;
  return importOpkPrivateKey(entry.priv); // cùng ECDH P-256 pkcs8 import — tên hàm legacy
}

/** SPK public JWK — DR responder bootstrap cần nguyên keypair public half. */
export function getSpkPublicJwk(
  userId: string,
  spkId: string,
): IdentityPublicJwk | null {
  return cache.get(userId)?.vault.spk[spkId]?.pub ?? null;
}

/** Import OPK private key theo id — non-extractable. */
export async function getOpkPrivateKey(
  userId: string,
  opkId: string,
): Promise<CryptoKey | null> {
  const b64 = cache.get(userId)?.vault.opk[opkId];
  if (!b64) return null;
  return importOpkPrivateKey(b64);
}
