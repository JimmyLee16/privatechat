// Prekey client module — M2-PR2, RFC 003 §6-7.
// SPK/OPK generation, DSK signature, vault wrapped storage, upload/claim
// wrappers, replenish policy. KHÔNG tích hợp send path — hooks explicit cho
// M3 wiring. Private prekey material chỉ tồn plaintext trong memory hoặc
// wrapped trong IDB (vault key derive từ unlock secret, memory-only).

import {
  generateIdentityKeyPair,
  exportPrivateKeyPkcs8,
  importPrivateKeyPkcs8,
  exportPublicKeyJwk,
  type IdentityPublicJwk,
} from "./identity";
import { importEcdsaP256PublicKey } from "./device-cert";
import {
  canonicalJson,
  utf8ToBytes,
  bytesToUtf8,
  bytesToBase64Url,
  base64UrlToBytes,
  randomBytes,
} from "./encoding";
import {
  deriveBackupV3KekFromPrf,
  deriveBackupV3KekFromPassphrase,
  BACKUP_V3_PBKDF2_MIN_ITERATIONS,
} from "../keys/backup-v3";

export const SPK_SIGNATURE_DOMAIN = "privatechat/signed-prekey/p256/v1";
export const SPK_LIFETIME_SECONDS = 90 * 24 * 60 * 60; // rotation định kỳ 90d
export const OPK_BATCH_SIZE = 50;
export const OPK_REPLENISH_THRESHOLD = 10;
export const PREKEY_PROTOCOL_SUITE = "pc-dr-p256-v1";

export type PrekeyErrorCode =
  | "prekey-input-invalid"
  | "prekey-signature-invalid"
  | "prekey-key-invalid"
  | "prekey-expired"
  | "prekey-not-yet-valid"
  | "prekey-serial-rollback"
  | "prekey-vault-invalid";

export class PrekeyError extends Error {
  readonly code: PrekeyErrorCode;
  constructor(code: PrekeyErrorCode, message: string) {
    super(message);
    this.name = "PrekeyError";
    this.code = code;
  }
}

function fail(code: PrekeyErrorCode, message: string): never {
  throw new PrekeyError(code, message);
}

// ---------- SPK canonical signing material ----------

/**
 * RFC 003 §6.2: signature trên
 *   "privatechat/signed-prekey/p256/v1" || LF || canonical_utf8(...)
 * canonical object freeze tại đây — sign/verify hai phía dùng chung hàm này,
 * thay đổi shape = breaking protocol change cần suite mới.
 */
export function canonicalSpkSigningInput(args: {
  deviceId: string;
  spkId: string;
  spkPublicKey: IdentityPublicJwk;
  validFromUnix: number;
  validUntilUnix: number;
}): Uint8Array {
  const canonical = canonicalJson({
    device: args.deviceId,
    key: args.spkPublicKey,
    spk: args.spkId,
    valid_from: args.validFromUnix,
    valid_until: args.validUntilUnix,
  });
  return utf8ToBytes(`${SPK_SIGNATURE_DOMAIN}\n${canonical}`);
}

export async function signSpk(args: {
  deviceId: string;
  spkId: string;
  spkPublicKey: IdentityPublicJwk;
  validFromUnix: number;
  validUntilUnix: number;
  dskPrivateKey: CryptoKey;
}): Promise<Uint8Array> {
  const input = canonicalSpkSigningInput(args);
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      args.dskPrivateKey,
      input as BufferSource,
    ),
  );
  if (sig.length !== 64) {
    fail("prekey-signature-invalid", "ECDSA P-256 signature phải 64 bytes P1363");
  }
  return sig;
}

export async function verifySpkSignature(args: {
  deviceId: string;
  spkId: string;
  spkPublicKey: IdentityPublicJwk;
  validFromUnix: number;
  validUntilUnix: number;
  signature: Uint8Array | ArrayBuffer;
  dskPublicKey: CryptoKey | IdentityPublicJwk;
  /** Unix seconds; truyền để enforce validity window. */
  now?: number;
  /** Chống replay serial cũ sau khi đã thấy serial mới hơn. */
  serial?: number;
  minimumSerial?: number;
}): Promise<void> {
  if (args.signature.byteLength !== 64) {
    fail("prekey-signature-invalid", "SPK signature phải đúng 64 bytes");
  }
  if (args.now !== undefined) {
    if (args.validFromUnix > args.now) {
      fail("prekey-not-yet-valid", "SPK chưa tới hiệu lực");
    }
    if (args.validUntilUnix <= args.now) {
      fail("prekey-expired", "SPK đã hết hạn");
    }
  }
  if (
    args.serial !== undefined &&
    args.minimumSerial !== undefined &&
    args.serial < args.minimumSerial
  ) {
    fail("prekey-serial-rollback", "SPK serial rollback — replay rotation cũ");
  }
  const dsk =
    args.dskPublicKey instanceof CryptoKey
      ? args.dskPublicKey
      : await importEcdsaP256PublicKey(args.dskPublicKey);
  const input = canonicalSpkSigningInput(args);
  const ok = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    dsk,
    args.signature instanceof Uint8Array
      ? (args.signature as BufferSource)
      : (new Uint8Array(args.signature) as BufferSource),
    input as BufferSource,
  );
  if (!ok) {
    fail("prekey-signature-invalid", "SPK signature không khớp DSK");
  }
}

// ---------- generation ----------

export interface GeneratedSpk {
  spkId: string;
  keyPair: CryptoKeyPair;
  publicKey: IdentityPublicJwk;
  validFromUnix: number;
  validUntilUnix: number;
}

export async function generateSpk(
  serialLifetimeSeconds = SPK_LIFETIME_SECONDS,
  nowUnix?: number,
): Promise<GeneratedSpk> {
  const keyPair = await generateIdentityKeyPair(); // ECDH P-256 extractable
  const now = nowUnix ?? Math.floor(Date.now() / 1000);
  return {
    spkId: crypto.randomUUID(),
    keyPair,
    publicKey: await exportPublicKeyJwk(keyPair.publicKey),
    validFromUnix: now - 60, // skew tolerance nhỏ cho clock lệch
    validUntilUnix: now - 60 + serialLifetimeSeconds,
  };
}

export interface GeneratedOpk {
  opkId: string;
  keyPair: CryptoKeyPair;
  publicKey: IdentityPublicJwk;
}

export async function generateOpkBatch(count = OPK_BATCH_SIZE): Promise<GeneratedOpk[]> {
  const batch: GeneratedOpk[] = [];
  for (let i = 0; i < count; i++) {
    const keyPair = await generateIdentityKeyPair();
    batch.push({
      opkId: crypto.randomUUID(),
      keyPair,
      publicKey: await exportPublicKeyJwk(keyPair.publicKey),
    });
  }
  return batch;
}

// ---------- vault: wrapped local storage cho private prekeys ----------
// Vault = một blob JSON duy nhất per user chứa toàn bộ private prekey material
// ({spk: {id: privB64}, opk: {id: privB64}, spkSerial}). Rewrap nguyên blob
// mỗi mutation — vault nhỏ (~vài KB), một KDF derivation mỗi lần thay vì
// PBKDF2 600k per key. Vault key = KEK memory-only do caller cung cấp.

export interface PrekeyVaultPlaintext {
  /** spkId → private pkcs8 base64url + public JWK. Public half cần cho DR
   *  responder bootstrap (establishInboundSession) — private import non-
   *  extractable nên không derive ngược được, phải giữ cạnh nhau. Public key
   *  không secret nên không làm tăng exposure của vault. Chỉ giữ serial mới
   *  nhất + trước đó trong grace. */
  spk: Record<string, { priv: string; pub: IdentityPublicJwk }>;
  /** opkId → pkcs8 base64url; xoá khi server báo consumed hết hoặc rotated out. */
  opk: Record<string, string>;
  /** Serial SPK hiện tại — monotonic per device, chống replay rotation. */
  spkSerial: number;
  /** Serial cao nhất đã thấy của PEER devices — replay rejection phía claim. */
  peerSerials: Record<string, number>;
}

export function emptyPrekeyVault(): PrekeyVaultPlaintext {
  return { spk: {}, opk: {}, spkSerial: 0, peerSerials: {} };
}

/**
 * Derive vault KEK memory-only từ unlock secret. Không persist key này —
 * derive lại mỗi unlock, giữ trong memory cùng lifetime identity key.
 * Dùng backup-v3 HKDF/PBKDF2 đã audit thay vì invent KDF mới.
 */
export async function derivePrekeyVaultKek(
  secret:
    | { kind: "prf"; output: Uint8Array }
    | { kind: "passphrase"; passphrase: string },
  salt: Uint8Array,
): Promise<CryptoKey> {
  if (secret.kind === "prf") {
    return deriveBackupV3KekFromPrf(secret.output.subarray(0, 32), salt);
  }
  return deriveBackupV3KekFromPassphrase(secret.passphrase, {
    salt,
    iterations: BACKUP_V3_PBKDF2_MIN_ITERATIONS,
  });
}

export async function wrapPrekeyVault(
  vault: PrekeyVaultPlaintext,
  kek: CryptoKey,
): Promise<{ ciphertext: ArrayBuffer; iv: ArrayBuffer }> {
  const iv = randomBytes(12);
  const plaintext = utf8ToBytes(canonicalJson(vault));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    kek,
    plaintext as BufferSource,
  );
  plaintext.fill(0);
  return { ciphertext, iv: iv.buffer as ArrayBuffer };
}

export async function unwrapPrekeyVault(
  ciphertext: ArrayBuffer | Uint8Array,
  iv: ArrayBuffer | Uint8Array,
  kek: CryptoKey,
): Promise<PrekeyVaultPlaintext> {
  const plaintext = new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: (iv instanceof Uint8Array ? iv : new Uint8Array(iv)) as BufferSource,
      },
      kek,
      (ciphertext instanceof Uint8Array
        ? ciphertext
        : new Uint8Array(ciphertext)) as BufferSource,
    ),
  );
  try {
    const parsed = JSON.parse(bytesToUtf8(plaintext)) as PrekeyVaultPlaintext;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      typeof parsed.spk !== "object" ||
      typeof parsed.opk !== "object" ||
      typeof parsed.spkSerial !== "number"
    ) {
      fail("prekey-vault-invalid", "vault plaintext malformed");
    }
    return parsed;
  } catch (e) {
    if (e instanceof PrekeyError) throw e;
    fail("prekey-vault-invalid", "vault plaintext không parse được");
  } finally {
    plaintext.fill(0);
  }
}

// ---------- key material export/import helpers ----------

export async function exportOpkPrivateEntries(
  batch: GeneratedOpk[],
): Promise<Record<string, string>> {
  const entries: Record<string, string> = {};
  for (const opk of batch) {
    entries[opk.opkId] = bytesToBase64Url(
      await exportPrivateKeyPkcs8(opk.keyPair.privateKey),
    );
  }
  return entries;
}

export async function importOpkPrivateKey(pkcs8B64: string): Promise<CryptoKey> {
  return importPrivateKeyPkcs8(base64UrlToBytes(pkcs8B64));
}

// ---------- replenish/degraded policy (explicit hooks, M2-PR6 formalizes) ----------

export interface ReplenishDecision {
  shouldReplenish: boolean;
  reason: "below-threshold" | "healthy" | "empty";
  targetBatchSize: number;
}

/**
 * Policy thuần: quyết định có replenish không dựa trên available count server
 * trả về. Không side effect — caller quyết định khi nào chạy (sau unlock,
 * sau mỗi claim observed, manual). Degraded policy cho initiator nằm ở
 * M2-PR6 (explicit confirmation model), module này chỉ expose state.
 */
export function evaluateReplenish(
  availableCount: number,
  opts: { threshold?: number; batchSize?: number } = {},
): ReplenishDecision {
  const threshold = opts.threshold ?? OPK_REPLENISH_THRESHOLD;
  const batchSize = opts.batchSize ?? OPK_BATCH_SIZE;
  if (availableCount === 0) {
    return { shouldReplenish: true, reason: "empty", targetBatchSize: batchSize };
  }
  if (availableCount < threshold) {
    return {
      shouldReplenish: true,
      reason: "below-threshold",
      targetBatchSize: batchSize,
    };
  }
  return { shouldReplenish: false, reason: "healthy", targetBatchSize: 0 };
}
