// Generate frozen golden vector TV-BACKUP-V3 (M1-PR2, RFC 005 §6/§13).
//
// IMPORTANT: this generator intentionally does NOT import lib/keys/backup-v3.ts.
// It constructs canonical payload/AAD/KDF/AES-GCM directly with WebCrypto so the
// frozen bytes are produced independently of the implementation they validate.
// Re-running this file is a RE-FREEZE decision; do not run in normal verify flow.

import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const keys = JSON.parse(readFileSync(join(here, "keys.json"), "utf8"));
const te = new TextEncoder();

function b64url(bytes) {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function hexToBytes(hex) {
  return new Uint8Array(Buffer.from(hex, "hex"));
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

const rand = (n) => crypto.getRandomValues(new Uint8Array(n));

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

function aadText(context) {
  return [
    "PCBACKUP03",
    `user=${context.userId}`,
    `backup=${context.backupId}`,
    `method=${context.method}`,
    "suite=pc-acct-v1",
    `epoch=${context.keyEpoch}`,
  ].join("\n");
}

async function derivePrfKek(prfOutput, salt) {
  const hkdfKey = await crypto.subtle.importKey("raw", prfOutput, "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: te.encode("privatechat/backup-kek/prf/v1"),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function derivePassphraseKek(passphrase, salt, iterations) {
  const base = await crypto.subtle.importKey(
    "raw",
    te.encode(passphrase.normalize("NFKC")),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function aesGcmEncrypt(key, iv, plaintext, aad) {
  return new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
      key,
      plaintext,
    ),
  );
}

const accountId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const aikPair = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"],
);
const aikPriv = new Uint8Array(await crypto.subtle.exportKey("pkcs8", aikPair.privateKey));
const aikPub = normalizePublicJwk(await crypto.subtle.exportKey("jwk", aikPair.publicKey));

const payload = {
  v: 3,
  suite: "pc-acct-v1",
  account_id: accountId,
  key_epoch: 1,
  created_at: "2026-01-02T03:04:05.000Z",
  aik: {
    priv: b64url(aikPriv),
    pub: aikPub,
  },
  legacy: {
    kind: "legacy-ecdh-p256",
    priv: keys.owner.pkcs8_base64url,
    pub: keys.owner.public_jwk,
    required_for: "pre-ratchet-history",
  },
  extensions: {
    migration_note: "TEST-ONLY extension preserved without security behavior",
  },
};

const payloadJson = canonicalJson(payload);
const payloadBytes = te.encode(payloadJson);
if (payloadBytes.length > 8192) throw new Error("payload fixture exceeds 8 KiB cap");

const prfOutput = hexToBytes(keys.backup_kek.prf_output_hex);
const passphrase = keys.backup_kek.passphrase;
const prfSalt = rand(32);
const passphraseSalt = rand(32);
const prfContext = {
  userId: accountId,
  backupId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  method: "webauthn_prf",
  keyEpoch: 1,
};
const passphraseContext = {
  userId: accountId,
  backupId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  method: "passphrase",
  keyEpoch: 1,
};

const prfAadText = aadText(prfContext);
const passphraseAadText = aadText(passphraseContext);
const prfAad = te.encode(prfAadText);
const passphraseAad = te.encode(passphraseAadText);
const prfIv = rand(12);
const passphraseIv = rand(12);
const prfKek = await derivePrfKek(prfOutput, prfSalt);
const passphraseKek = await derivePassphraseKek(passphrase, passphraseSalt, 600000);
const prfCiphertext = await aesGcmEncrypt(prfKek, prfIv, payloadBytes, prfAad);
const passphraseCiphertext = await aesGcmEncrypt(
  passphraseKek,
  passphraseIv,
  payloadBytes,
  passphraseAad,
);

const fixture = {
  vector: "TV-BACKUP-V3",
  test_only: true,
  description:
    "Backup payload/envelope v3 golden vector: canonical pc-acct-v1 payload, PRF HKDF-SHA256 wrap and passphrase PBKDF2-SHA256 wrap, AES-256-GCM with line-based PCBACKUP03 AAD.",
  generation: {
    generated_by: "test-vectors/crypto/generate-backup-v3-vector.mjs",
    independence_note:
      "Generated directly with WebCrypto/manual canonicalization; lib/keys/backup-v3.ts was not imported or trusted.",
    warning:
      "TEST-ONLY random key material frozen for regression tests. Never use in production. Re-running is a re-freeze decision.",
  },
  inputs: {
    account_id: accountId,
    key_epoch: 1,
    created_at: payload.created_at,
    aik: payload.aik,
    legacy: payload.legacy,
    extensions: payload.extensions,
    prf_output_hex: keys.backup_kek.prf_output_hex,
    passphrase,
  },
  payload_json_canonical: payloadJson,
  payload_utf8_hex: hex(payloadBytes),
  payload_len_bytes: payloadBytes.length,
  wraps: {
    webauthn_prf: {
      backup_id: prfContext.backupId,
      method: "webauthn_prf",
      kdf: {
        algorithm: "HKDF-SHA256",
        salt_base64url: b64url(prfSalt),
        info: "privatechat/backup-kek/prf/v1",
      },
      iv_base64url: b64url(prfIv),
      aad_text: prfAadText,
      aad_utf8_hex: hex(prfAad),
      ciphertext_base64url: b64url(prfCiphertext),
    },
    passphrase: {
      backup_id: passphraseContext.backupId,
      method: "passphrase",
      kdf: {
        algorithm: "PBKDF2-SHA256",
        salt_base64url: b64url(passphraseSalt),
        iterations: 600000,
        normalize: "NFKC",
      },
      iv_base64url: b64url(passphraseIv),
      aad_text: passphraseAadText,
      aad_utf8_hex: hex(passphraseAad),
      ciphertext_base64url: b64url(passphraseCiphertext),
    },
  },
  notes: [
    "payload plaintext is deterministic canonical JSON with sorted object keys",
    "AAD lines are LF-joined with no trailing LF",
    "wrong user/backup/method/suite/epoch context must fail AES-GCM authentication",
    "payload contains AIK and optional legacy ECDH material only; no ratchet/session/prekey/device/sender key material",
  ],
};

writeFileSync(
  join(here, "backup-v3.json"),
  JSON.stringify(fixture, null, 2) + "\n",
);
console.log("wrote backup-v3.json", {
  payloadBytes: payloadBytes.length,
  prfCiphertextBytes: prfCiphertext.length,
  passphraseCiphertextBytes: passphraseCiphertext.length,
});
