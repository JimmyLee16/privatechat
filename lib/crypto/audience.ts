// Audience wrap: shared = ECDH(owner_priv, audience_pub) → KEK = HKDF-SHA256
// (salt=conv_id, info="senderkey-v1") → AES-GCM. Docs/crypto.md §Sender keys.
//
// Pairwise: owner wrap bằng private key của mình + public key của audience;
// audience unwrap bằng private key của MÌNH + public key của owner → cùng shared
// secret (ECDH đối xứng). Parent của child nằm trong audience → đọc được key của
// con, không đọc được key của peer.

import { randomBytes, utf8ToBytes } from "./encoding";
import { importPublicKeyJwk, type IdentityPublicJwk } from "./identity";

const HKDF_INFO_SENDER_KEY = "senderkey-v1";
const WRAP_IV_BYTES = 12;

export interface WrappedKeyResult {
  /** AES-GCM ciphertext của key cần wrap (bytea khi insert). */
  wrappedKey: Uint8Array;
  /** 12B random IV (bytea khi insert). */
  iv: Uint8Array;
}

async function ensurePublicKey(
  pk: CryptoKey | IdentityPublicJwk | JsonWebKey,
): Promise<CryptoKey> {
  return pk instanceof CryptoKey ? pk : importPublicKeyJwk(pk);
}

/**
 * ECDH(myPriv, peerPub) → HKDF-SHA256(salt=convId utf8, info) → AES-GCM-256 KEK.
 * `info` tách context: "senderkey-v1" (mặc định) vs "signal" (HMAC call).
 */
export async function derivePairwiseKek(
  myPrivateKey: CryptoKey,
  peerPublicKey: CryptoKey | IdentityPublicJwk | JsonWebKey,
  convId: string,
  info: string = HKDF_INFO_SENDER_KEY,
): Promise<CryptoKey> {
  const peerPub = await ensurePublicKey(peerPublicKey);
  const sharedBits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: peerPub },
    myPrivateKey,
    256,
  );
  const hkdfKey = await crypto.subtle.importKey(
    "raw",
    sharedBits,
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: utf8ToBytes(convId) as BufferSource,
      info: utf8ToBytes(info) as BufferSource,
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * wrapKey(privateKey=owner, peerPublicKey=audience, keyToWrap)
 * → {wrappedKey, iv} cho 1 row conversation_member_keys.
 */
export async function wrapKey(
  ownerPrivateKey: CryptoKey,
  audiencePublicKey: CryptoKey | IdentityPublicJwk | JsonWebKey,
  keyToWrap: Uint8Array | ArrayBuffer,
  convId: string,
  info?: string,
): Promise<WrappedKeyResult> {
  const kek = await derivePairwiseKek(
    ownerPrivateKey,
    audiencePublicKey,
    convId,
    info,
  );
  const iv = randomBytes(WRAP_IV_BYTES);
  const data =
    keyToWrap instanceof Uint8Array ? keyToWrap : new Uint8Array(keyToWrap);
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    kek,
    data as BufferSource,
  );
  return { wrappedKey: new Uint8Array(ct), iv };
}

/** Ngược của wrapKey — phía audience (my=audience, peer=owner). */
export async function unwrapKey(
  myPrivateKey: CryptoKey,
  ownerPublicKey: CryptoKey | IdentityPublicJwk | JsonWebKey,
  wrappedKey: Uint8Array | ArrayBuffer,
  iv: Uint8Array | ArrayBuffer,
  convId: string,
  info?: string,
): Promise<Uint8Array> {
  const kek = await derivePairwiseKek(
    myPrivateKey,
    ownerPublicKey,
    convId,
    info,
  );
  const ct =
    wrappedKey instanceof Uint8Array ? wrappedKey : new Uint8Array(wrappedKey);
  const ivB = iv instanceof Uint8Array ? iv : new Uint8Array(iv);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: ivB as BufferSource },
    kek,
    ct as BufferSource,
  );
  return new Uint8Array(pt);
}
