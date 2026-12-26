// Device runtime keys — memory-only access layer cho v3 send/receive path
// (M3-PR3). Device identity unwrap một lần lúc unlock, giữ private keys
// non-extractable trong RAM (pattern giống unlock store), wipe khi lock.
//
// KHÔNG persist gì ở đây — storage wrapped thuộc device-identity.ts.

import {
  loadDeviceIdentity,
  unwrapDeviceIdentity,
  type DeviceIdentitySecret,
} from "./device-identity";
import { importPrivateKeyPkcs8, importPublicKeyJwk } from "./identity";
import type { IdentityPublicJwk } from "./identity";
import { base64UrlToBytes } from "./encoding";

export interface DeviceRuntimeKeys {
  userId: string;
  deviceId: string;
  /** ECDH P-256 non-extractable — X3DH DH operations. */
  dakPrivateKey: CryptoKey;
  dakPublicJwk: IdentityPublicJwk;
  /** ECDSA P-256 non-extractable — ký cert rotation/provisioning sau này. */
  dskPrivateKey: CryptoKey;
  dskPublicJwk: IdentityPublicJwk;
  /** ECDSA P-256 non-extractable — copy account-level trên device. */
  aikPrivateKey: CryptoKey;
  aikPublicJwk: IdentityPublicJwk;
}

// Memory-only cache keyed by userId. Module-level, không reactive — send path
// đọc tại thời điểm encrypt, không cần subscribe.
const cache = new Map<string, DeviceRuntimeKeys>();

async function importEcdsaPkcs8(pkcs8B64url: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "pkcs8",
    base64UrlToBytes(pkcs8B64url) as BufferSource,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
}

async function importEcdhPkcs8NonExtractable(
  pkcs8B64url: string,
): Promise<CryptoKey> {
  return importPrivateKeyPkcs8(base64UrlToBytes(pkcs8B64url), {
    extractable: false,
  });
}

/**
 * Unwrap device identity vào memory. Trả null nếu chưa có local identity
 * (device chưa migrate/enroll) — caller xử lý như v3-unavailable, không phải
 * lỗi. Throw nếu record có nhưng unwrap fail (secret sai/tamper).
 */
export async function loadDeviceRuntimeKeys(
  userId: string,
  secret: DeviceIdentitySecret,
): Promise<DeviceRuntimeKeys | null> {
  const record = await loadDeviceIdentity(userId);
  if (!record) return null;
  const plaintext = await unwrapDeviceIdentity(record, secret);
  try {
    const [dakPrivateKey, dskPrivateKey, aikPrivateKey] = await Promise.all([
      importEcdhPkcs8NonExtractable(plaintext.dakPriv),
      importEcdsaPkcs8(plaintext.dskPriv),
      importEcdsaPkcs8(plaintext.aikPriv),
    ]);
    const keys: DeviceRuntimeKeys = {
      userId,
      deviceId: record.deviceId,
      dakPrivateKey,
      dakPublicJwk: record.publicMeta.dakPub,
      dskPrivateKey,
      dskPublicJwk: record.publicMeta.dskPub,
      aikPrivateKey,
      aikPublicJwk: record.publicMeta.aikPub,
    };
    cache.set(userId, keys);
    return keys;
  } finally {
    // Zeroize pkcs8 base64url strings không thể trực tiếp (immutable) — decode
    // copies đều scoped trong import helpers. Giảm exposure window bằng cách
    // không giữ reference sau return.
    plaintext.aikPriv = "";
    plaintext.dakPriv = "";
    plaintext.dskPriv = "";
  }
}

export function getDeviceRuntimeKeys(userId: string): DeviceRuntimeKeys | null {
  return cache.get(userId) ?? null;
}

/** Wipe khi lock/sign-out. Gọi từ unlock store lock path. */
export function clearDeviceRuntimeKeys(userId?: string): void {
  if (userId) {
    cache.delete(userId);
  } else {
    cache.clear();
  }
}

/** Re-export cho caller cần import public key của peer (cert verify path). */
export { importPublicKeyJwk };
