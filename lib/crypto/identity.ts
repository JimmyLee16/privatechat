// Identity ECDH P-256 keypair — private key không rời device (docs/crypto.md §Key types).
// - public key  → profiles.identity_public_key (JWK, plaintext OK)
// - private key → memory only (non-extractable sau unwrap) + wrapped blob backup

import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToHex,
  bytesToUtf8,
  utf8ToBytes,
} from "./encoding";

/** Public key dạng lưu trong profiles.identity_public_key (jsonb). */
export type IdentityPublicJwk = Pick<
  JsonWebKey,
  "kty" | "crv" | "x" | "y" | "ext" | "key_ops"
>;

/**
 * Sinh identity keypair mới. `extractable: true` BẮT BUỘC —
 * private key phải export được pkcs8 để wrap backup (keystore/user_key_backups).
 * Sau khi wrap xong, runtime chỉ giữ bản non-extractable (xem unwrapPrivateKey).
 */
export async function generateIdentityKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true, // extractable — cần cho lần wrap/backup đầu tiên
    ["deriveBits"],
  );
}

/** JWK public để ghi vào profiles.identity_public_key. */
export async function exportPublicKeyJwk(
  publicKey: CryptoKey,
): Promise<IdentityPublicJwk> {
  const jwk = await crypto.subtle.exportKey("jwk", publicKey);
  return {
    kty: jwk.kty,
    crv: jwk.crv,
    x: jwk.x,
    y: jwk.y,
    ext: true,
    key_ops: [],
  };
}

/** Import public key của peer (dùng cho ECDH wrap sender key, signaling HMAC). */
export async function importPublicKeyJwk(
  jwk: IdentityPublicJwk | JsonWebKey,
): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, ext: true },
    { name: "ECDH", namedCurve: "P-256" },
    true,
    [],
  );
}

/** pkcs8 bytes — input của wrap (blob backup). Chỉ gọi khi key còn extractable. */
export async function exportPrivateKeyPkcs8(
  privateKey: CryptoKey,
): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.exportKey("pkcs8", privateKey));
}

/**
 * Import pkcs8 → CryptoKey. `extractable=false` cho runtime (memory only),
 * `true` chỉ khi cần re-wrap ngay lập tức.
 */
export async function importPrivateKeyPkcs8(
  pkcs8: Uint8Array | ArrayBuffer,
  opts: { extractable?: boolean } = {},
): Promise<CryptoKey> {
  const buf = pkcs8 instanceof Uint8Array ? pkcs8 : new Uint8Array(pkcs8);
  return crypto.subtle.importKey(
    "pkcs8",
    buf as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    opts.extractable ?? false,
    ["deriveBits"],
  );
}

/**
 * Fingerprint hiển thị (safety number dạng ngắn) — SHA-256 trên canonical JWK
 * "P-256.<x>.<y>", uppercase hex, group 4 ký tự. Dùng cho màn hình xác minh khoá
 * (roadmap) + debug. Không phải chống MITM hoàn chỉnh (chưa có safety numbers UI).
 */
export async function publicKeyFingerprint(
  publicKeyOrJwk: CryptoKey | IdentityPublicJwk,
): Promise<string> {
  const jwk =
    publicKeyOrJwk instanceof CryptoKey
      ? await exportPublicKeyJwk(publicKeyOrJwk)
      : publicKeyOrJwk;
  const canonical = `${jwk.crv}.${jwk.x}.${jwk.y}`;
  const digest = await crypto.subtle.digest("SHA-256", utf8ToBytes(canonical));
  return bytesToHex(digest)
    .toUpperCase()
    .replace(/(.{4})(?=.)/g, "$1 ")
    .trim();
}

/** So sánh hai public JWK (đổi key → re-wrap audience, detect key rotation). */
export function samePublicKey(
  a: IdentityPublicJwk | null | undefined,
  b: IdentityPublicJwk | null | undefined,
): boolean {
  return !!a && !!b && a.x === b.x && a.y === b.y && a.crv === b.crv;
}

/** Encode/decode public JWK ↔ base64url string (khi cần nhét vào payload text). */
export function publicJwkToString(jwk: IdentityPublicJwk): string {
  return bytesToBase64Url(utf8ToBytes(JSON.stringify(jwk)));
}

export function publicJwkFromString(s: string): IdentityPublicJwk {
  return JSON.parse(bytesToUtf8(base64UrlToBytes(s))) as IdentityPublicJwk;
}

// ---------- Backup blob v2 (H1 — key-swap MITM fix) ----------
//
// Blob backup TRƯỚC đây chỉ chứa pkcs8 private key → mọi flow khác lấy public
// key từ server (profiles.identity_public_key — user tự update được) → cặp key
// mismatched {real_priv, fake_pub} nếu attacker đổi pub bằng stolen-session.
// v2 nhét public JWK VÀO blob (wrap cùng priv) nên unwrap là nguồn chân lý
// duy nhất cho CẢ HAI key; verify cặp key ngay tại unlock (parseBackupIdentity).

/** Plaintext blob v2 (sau AES-GCM decrypt) = JSON utf8. */
export interface BackupPlaintextV2 {
  v: 2;
  /** pkcs8 private key — base64url. */
  priv: string;
  /** Public JWK kèm theo (bọc cùng priv) — nguồn chân lý tại unlock. */
  pub: IdentityPublicJwk;
}

/**
 * Derive public JWK từ pkcs8 — JWK của EC private key chứa sẵn tọa độ x/y.
 * Key import tạm extractable chỉ để export JWK, không trả về key material.
 */
export async function publicJwkFromPkcs8(
  pkcs8: Uint8Array | ArrayBuffer,
): Promise<IdentityPublicJwk> {
  const buf = pkcs8 instanceof Uint8Array ? pkcs8 : new Uint8Array(pkcs8);
  const key = await crypto.subtle.importKey(
    "pkcs8",
    buf as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", key);
  if (!jwk.x || !jwk.y || !jwk.crv) {
    throw new Error("Không derive được public key từ pkcs8");
  }
  return {
    kty: jwk.kty ?? "EC",
    crv: jwk.crv,
    x: jwk.x,
    y: jwk.y,
    ext: true,
    key_ops: [],
  };
}

/** Wrap plaintext cho blob backup v2 — mọi wrap site PHẢI dùng helper này. */
export function encodeBackupPlaintext(
  pkcs8: Uint8Array,
  pub: IdentityPublicJwk,
): Uint8Array {
  const v2: BackupPlaintextV2 = {
    v: 2,
    priv: bytesToBase64Url(pkcs8),
    pub,
  };
  return utf8ToBytes(JSON.stringify(v2));
}

/** Kết quả parse blob — pub LUÔN là pub đã verify khớp priv. */
export interface ParsedBackupIdentity {
  priv: Uint8Array;
  pub: IdentityPublicJwk;
  /** true = blob v1 legacy (raw pkcs8, không pub kèm theo) — pub derive từ priv. */
  legacy: boolean;
}

/** Priv trong blob không khớp pub kèm theo (v2) → fail-closed, KHÔNG publish. */
export class KeyMismatchError extends Error {
  constructor() {
    super("identity key pair mismatch");
    this.name = "KeyMismatchError";
  }
}

/**
 * Parse + verify backup plaintext (đầu vào là bytes sau unwrapWithKek):
 *  - byte đầu '{' (0x7B) → v2 JSON {v:2, priv, pub} — verify priv↔pub bằng
 *    samePublicKey, mismatch → KeyMismatchError (H1 fail-closed).
 *  - ngược lại → v1 legacy: raw pkcs8 (DER luôn bắt đầu 0x30) — pub derive
 *    từ priv, coi như consistent; blob v2 sẽ được ghi ở lần backup PUT kế tiếp.
 * JSON v2 malformed → throw (GCM đã authenticate bytes → hỏng = blob lạ).
 */
export async function parseBackupIdentity(
  plaintext: Uint8Array | ArrayBuffer,
): Promise<ParsedBackupIdentity> {
  const bytes =
    plaintext instanceof Uint8Array ? plaintext : new Uint8Array(plaintext);
  if (bytes.length === 0) throw new Error("backup plaintext rỗng");
  if (bytes[0] === 0x7b) {
    let parsed: BackupPlaintextV2;
    try {
      parsed = JSON.parse(bytesToUtf8(bytes)) as BackupPlaintextV2;
    } catch {
      throw new Error("blob v2 malformed");
    }
    if (
      parsed?.v !== 2 ||
      typeof parsed.priv !== "string" ||
      !parsed.pub?.x ||
      !parsed.pub?.y
    ) {
      throw new Error("blob v2 malformed");
    }
    const priv = base64UrlToBytes(parsed.priv);
    if (priv.length === 0) throw new Error("blob v2 malformed");
    const derived = await publicJwkFromPkcs8(priv);
    if (!samePublicKey(derived, parsed.pub)) {
      throw new KeyMismatchError();
    }
    return { priv, pub: parsed.pub, legacy: false };
  }
  const pub = await publicJwkFromPkcs8(bytes);
  return { priv: bytes, pub, legacy: true };
}
