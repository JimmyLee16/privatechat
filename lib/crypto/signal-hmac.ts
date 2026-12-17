// Call signaling integrity: mỗi signaling payload (call.offer/answer/ice/hangup)
// kèm mac = HMAC-SHA256(key, payload_json_canonical),
//   key = HKDF-SHA256(ECDH(my_priv, peer_pub), info="signal").
// ECDH đối xứng → 2 đầu derive cùng key; server/MITM không biết private key
// nên không forge được mac → chặn call hijack qua signaling. (docs/crypto.md)

import {
  base64UrlToBytes,
  bytesToBase64Url,
  canonicalJson,
  utf8ToBytes,
} from "./encoding";
import { importPublicKeyJwk, type IdentityPublicJwk } from "./identity";

const SIGNAL_HKDF_INFO = "signal";
// HKDF không-salt = zeros(HashLen) theo RFC 5869 — deterministic cả 2 phía.
const HKDF_NULL_SALT = new Uint8Array(32);

/**
 * Derive HMAC-SHA256 key cho signaling giữa tôi và 1 peer.
 * `salt` optional (ví dụ conv_id) — cả 2 phía phải dùng cùng giá trị.
 */
export async function deriveSignalingKey(
  myPrivateKey: CryptoKey,
  peerPublicKey: CryptoKey | IdentityPublicJwk | JsonWebKey,
  salt?: Uint8Array | string,
): Promise<CryptoKey> {
  const peerPub =
    peerPublicKey instanceof CryptoKey
      ? peerPublicKey
      : await importPublicKeyJwk(peerPublicKey);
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
  const saltBytes =
    salt === undefined
      ? HKDF_NULL_SALT
      : typeof salt === "string"
        ? utf8ToBytes(salt)
        : salt;
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: saltBytes as BufferSource,
      info: utf8ToBytes(SIGNAL_HKDF_INFO) as BufferSource,
    },
    hkdfKey,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/** mac = HMAC(key, canonical JSON payload) → base64url. */
export async function signSignal(
  key: CryptoKey,
  payload: unknown,
): Promise<string> {
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    utf8ToBytes(canonicalJson(payload)) as BufferSource,
  );
  return bytesToBase64Url(mac);
}

/** Constant-time-ish verify qua crypto.subtle.verify. */
export async function verifySignal(
  key: CryptoKey,
  payload: unknown,
  mac: string,
): Promise<boolean> {
  try {
    return await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlToBytes(mac) as BufferSource,
      utf8ToBytes(canonicalJson(payload)) as BufferSource,
    );
  } catch {
    return false;
  }
}

/**
 * Convenience cho A5: 1 lần derive → signer/verifier tái dùng trong cả call.
 *   const s = await createSignalSigner(myPriv, peerPub);
 *   channel.send({...payload, mac: await s.sign(payload)})
 *   if (await s.verify(payload, msg.mac)) applySdp(...)
 */
export async function createSignalSigner(
  myPrivateKey: CryptoKey,
  peerPublicKey: CryptoKey | IdentityPublicJwk | JsonWebKey,
  salt?: Uint8Array | string,
): Promise<{
  sign: (payload: unknown) => Promise<string>;
  verify: (payload: unknown, mac: string) => Promise<boolean>;
}> {
  const key = await deriveSignalingKey(myPrivateKey, peerPublicKey, salt);
  return {
    sign: (payload) => signSignal(key, payload),
    verify: (payload, mac) => verifySignal(key, payload, mac),
  };
}
