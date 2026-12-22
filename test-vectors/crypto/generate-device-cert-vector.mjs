// Generate frozen golden vector TV-DEVICE-CERT-V1 (M1-PR3, RFC 003 §6.3).
//
// IMPORTANT: this generator intentionally does NOT import lib/crypto/device-cert.ts.
// It constructs the canonical payload/signing input/signature directly with
// WebCrypto. Re-running is a RE-FREEZE decision; do not run in verify flow.

import { writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const te = new TextEncoder();

function b64url(bytes) {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function hex(bytes) {
  return Buffer.from(bytes).toString("hex");
}

function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value !== null && typeof value === "object") {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        acc[key] = sortDeep(value[key]);
        return acc;
      }, {});
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(sortDeep(value));
}

function normalizePublicJwk(jwk) {
  return {
    kty: "EC",
    crv: "P-256",
    x: jwk.x,
    y: jwk.y,
    ext: true,
    key_ops: [],
  };
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(text)));
}

const aikPair = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"],
);
const dakPair = await crypto.subtle.generateKey(
  { name: "ECDH", namedCurve: "P-256" },
  true,
  ["deriveBits"],
);
const dskPair = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"],
);

const aikPrivPkcs8 = new Uint8Array(
  await crypto.subtle.exportKey("pkcs8", aikPair.privateKey),
);
const aikPub = normalizePublicJwk(await crypto.subtle.exportKey("jwk", aikPair.publicKey));
const dakPub = normalizePublicJwk(await crypto.subtle.exportKey("jwk", dakPair.publicKey));
const dskPub = normalizePublicJwk(await crypto.subtle.exportKey("jwk", dskPair.publicKey));

const deviceLabelHash = await sha256("TEST-ONLY device label");
const payload = {
  v: 1,
  suite: "pc-dr-p256-v1",
  account: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  device: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  aik_epoch: 1,
  cert_serial: 1,
  dak: dakPub,
  dsk: dskPub,
  created_at: 1730000000,
  expires_at: 1760000000,
  device_label_hash: b64url(deviceLabelHash),
  capabilities: ["env-v3", "pc-dr-p256-v1"],
};

const payloadJson = canonicalJson(payload);
const payloadBytes = te.encode(payloadJson);
const domain = te.encode("privatechat/device-cert/p256/v1\n");
const signingInput = new Uint8Array(domain.length + payloadBytes.length);
signingInput.set(domain, 0);
signingInput.set(payloadBytes, domain.length);

const signature = new Uint8Array(
  await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    aikPair.privateKey,
    signingInput,
  ),
);

const fixture = {
  vector: "TV-DEVICE-CERT-V1",
  test_only: true,
  description:
    "Device certificate v1 golden vector: canonical payload, domain-separated signing input, ECDSA P-256/SHA-256 native WebCrypto P1363 signature.",
  generation: {
    generated_by: "test-vectors/crypto/generate-device-cert-vector.mjs",
    independence_note:
      "Generated directly with WebCrypto/manual canonicalization; lib/crypto/device-cert.ts was not imported or trusted.",
    warning:
      "TEST-ONLY random key material frozen for regression tests. Never use in production. ECDSA signing is randomized; this vector verifies the frozen signature and exact signing input rather than expecting signing to reproduce the same signature.",
  },
  inputs: {
    aik: {
      priv_pkcs8_base64url: b64url(aikPrivPkcs8),
      pub: aikPub,
    },
    payload,
    valid_now: 1740000000,
    not_yet_valid_now: 1729999999,
    expired_now: 1760000000,
  },
  payload_json_canonical: payloadJson,
  payload_utf8_hex: hex(payloadBytes),
  payload_len_bytes: payloadBytes.length,
  domain: "privatechat/device-cert/p256/v1",
  signing_input_utf8_hex: hex(signingInput),
  signing_input_len_bytes: signingInput.length,
  signature_base64url: b64url(signature),
  signature_hex: hex(signature),
  notes: [
    "payload plaintext is deterministic canonical JSON with sorted object keys",
    "capabilities are unique and sorted lexicographically",
    "signing input is domain string, one LF, then canonical payload bytes with no trailing LF",
    "expires_at is exclusive: valid time requires created_at <= now < expires_at",
    "signatures use native WebCrypto P1363 r||s encoding exactly 64 bytes; no low-S canonicalization is applied in v1",
  ],
};

writeFileSync(
  join(here, "device-cert.json"),
  JSON.stringify(fixture, null, 2) + "\n",
);
console.log("wrote device-cert.json", {
  payloadBytes: payloadBytes.length,
  signingInputBytes: signingInput.length,
  signatureBytes: signature.length,
});
