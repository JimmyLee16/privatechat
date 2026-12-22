// generate-fixtures.mjs — sinh fixture legacy crypto vectors M0-PR2.
//
// CẢNH BÁO: chạy lại script này sẽ GHI ĐÈ frozen vectors → mọi ciphertext/key
// đổi. Chỉ dùng cho lần tạo đầu hoặc khi cố ý re-freeze (phải review diff
// và cập nhật README). Không chạy trong CI verify flow.
//
//   node test-vectors/crypto/generate-fixtures.mjs
//
// Mọi key/scalar/iv ở đây là TEST-ONLY, random một lần rồi freeze vào JSON.
// Không có giá trị production nào. Logic replicate đúng lib/crypto/*
// (message.ts / audience.ts / identity.ts / keystore.ts) — smoke runner
// verify lại bằng chính các function production đó.

import { writeFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const subtle = webcrypto.subtle;
const dir = dirname(fileURLToPath(import.meta.url));

const te = new TextEncoder();
const b64u = (bytes) =>
  Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const hex = (bytes) => Buffer.from(bytes).toString("hex");

function canonicalJson(v) {
  if (Array.isArray(v)) return JSON.stringify(v.map(canonicalJson));
  // chỉ cần object phẳng cho AAD context — sort keys đệ quy đơn giản
  return JSON.stringify(sortDeep(v));
}
function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v !== null && typeof v === "object") {
    return Object.keys(v)
      .sort()
      .reduce((acc, k) => {
        acc[k] = sortDeep(v[k]);
        return acc;
      }, {});
  }
  return v;
}

async function genIdentity(label) {
  const pair = await subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const pkcs8 = new Uint8Array(await subtle.exportKey("pkcs8", pair.privateKey));
  const jwk = await subtle.exportKey("jwk", pair.publicKey);
  return {
    _comment: `TEST-ONLY P-256 identity (${label}) — random một lần, frozen. Không phải key production.`,
    pkcs8_base64url: b64u(pkcs8),
    public_jwk: {
      kty: jwk.kty,
      crv: jwk.crv,
      x: jwk.x,
      y: jwk.y,
      ext: true,
      key_ops: [],
    },
  };
}

async function importPriv(pkcs8B64u) {
  const raw = Buffer.from(pkcs8B64u.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  return subtle.importKey(
    "pkcs8",
    raw,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
}
async function importPub(jwk) {
  return subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, ext: true },
    { name: "ECDH", namedCurve: "P-256" },
    true,
    [],
  );
}

async function derivePairwiseKek(privKey, pubKey, convId, info) {
  const sharedBits = await subtle.deriveBits(
    { name: "ECDH", public: pubKey },
    privKey,
    256,
  );
  const hkdfKey = await subtle.importKey("raw", sharedBits, "HKDF", false, [
    "deriveKey",
  ]);
  return subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: te.encode(convId),
      info: te.encode(info),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function aesGcmEncrypt(key, iv, plaintext, aad) {
  const params = { name: "AES-GCM", iv };
  if (aad) params.additionalData = aad;
  return new Uint8Array(await subtle.encrypt(params, key, plaintext));
}

const rand = (n) => webcrypto.getRandomValues(new Uint8Array(n));

async function main() {
  // ---- identities + sender key ----
  const owner = await genIdentity("owner");
  const audience = await genIdentity("audience");
  const senderRaw = rand(32);
  const prfOutput = rand(32);
  const pbkdf2Salt = rand(32);
  const passphrase = "test-only-passphrase-đừng-dùng-thật";

  writeFileSync(
    join(dir, "keys.json"),
    JSON.stringify(
      {
        $schema_note:
          "TEST-ONLY frozen key material cho legacy crypto vectors (M0-PR2). Mọi giá trị random một lần rồi freeze — KHÔNG phải secret production, không dùng ngoài test.",
        owner,
        audience,
        sender_key_raw_base64url: b64u(senderRaw),
        backup_kek: {
          prf_output_hex: hex(prfOutput),
          passphrase,
          pbkdf2_salt_hex: hex(pbkdf2Salt),
          pbkdf2_iterations: 600000,
        },
      },
      null,
      2,
    ) + "\n",
  );

  const senderKey = await subtle.importKey(
    "raw",
    senderRaw,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );

  // ---- message v1 (raw AES-GCM, no magic, no AAD) ----
  const v1Payload = { text: "Xin chào — vector test v1 ❄" };
  const v1Body = te.encode(JSON.stringify(v1Payload));
  const v1Iv = rand(12);
  const v1Ct = await aesGcmEncrypt(senderKey, v1Iv, v1Body);
  writeFileSync(
    join(dir, "message-v1.json"),
    JSON.stringify(
      {
        vector: "TV-LEGACY-MSG-V1",
        description:
          "v1 raw AES-GCM message: ciphertext bytea = AES-GCM(senderKey, JSON payload), không magic prefix, không AAD. Roundtrip + tamper reject.",
        plaintext_payload: v1Payload,
        plaintext_utf8_hex: hex(v1Body),
        iv_base64url: b64u(v1Iv),
        ciphertext_base64url: b64u(v1Ct),
        notes: [
          "decrypt phải trả đúng plaintext_payload",
          "flip bất kỳ byte ciphertext nào → AES-GCM reject",
          "ciphertext KHÔNG bắt đầu bằng 'PCMSG02\\0'",
        ],
      },
      null,
      2,
    ) + "\n",
  );

  // ---- message v2 (PCMSG02\0 magic + AAD) ----
  const v2Context = {
    conv: "11111111-1111-4111-8111-111111111111",
    msg: "22222222-2222-4222-8222-222222222222",
    sender: "33333333-3333-4333-8333-333333333333",
    key_version: 1,
    type: "text",
  };
  const aad = te.encode(
    "privatechat/message-aad-v2\n" + canonicalJson(v2Context),
  );
  const v2Payload = { text: "Xin chào — vector test v2 ❄", reply_to: null };
  const v2Body = te.encode(JSON.stringify(v2Payload));
  const v2Iv = rand(12);
  const v2Gcm = await aesGcmEncrypt(senderKey, v2Iv, v2Body, aad);
  const magic = te.encode("PCMSG02\0");
  const v2Ct = new Uint8Array(magic.length + v2Gcm.length);
  v2Ct.set(magic);
  v2Ct.set(v2Gcm, magic.length);
  writeFileSync(
    join(dir, "message-v2.json"),
    JSON.stringify(
      {
        vector: "TV-LEGACY-MSG-V2",
        description:
          "v2 envelope: ciphertext = 'PCMSG02\\0' || AES-GCM(senderKey, JSON payload, AAD). AAD = utf8('privatechat/message-aad-v2\\n' + canonicalJson(context)) keys sorted.",
        aad_context: v2Context,
        aad_canonical_utf8_hex: hex(aad),
        plaintext_payload: v2Payload,
        iv_base64url: b64u(v2Iv),
        ciphertext_base64url: b64u(v2Ct),
        wrong_contexts: {
          conv: { ...v2Context, conv: "99999999-9999-4999-8999-999999999999" },
          msg: { ...v2Context, msg: "99999999-9999-4999-8999-999999999999" },
          sender: {
            ...v2Context,
            sender: "99999999-9999-4999-8999-999999999999",
          },
          key_version: { ...v2Context, key_version: 2 },
          type: { ...v2Context, type: "game" },
        },
        notes: [
          "decrypt với đúng aad_context → plaintext_payload",
          "mọi wrong_contexts và thiếu context → reject",
        ],
      },
      null,
      2,
    ) + "\n",
  );

  // ---- keywrap ECDH/HKDF (audience.ts) ----
  const convId = "44444444-4444-4444-8444-444444444444";
  const ownerPriv = await importPriv(owner.pkcs8_base64url);
  const ownerPub = await importPub(owner.public_jwk);
  const audiencePub = await importPub(audience.public_jwk);
  const kek = await derivePairwiseKek(ownerPriv, audiencePub, convId, "senderkey-v1");
  const wrapIv = rand(12);
  const wrapped = await aesGcmEncrypt(kek, wrapIv, senderRaw);
  // sanity: audience side derive cùng KEK (ECDH đối xứng)
  const audiencePriv = await importPriv(audience.pkcs8_base64url);
  const kek2 = await derivePairwiseKek(audiencePriv, ownerPub, convId, "senderkey-v1");
  const check = new Uint8Array(
    await subtle.decrypt({ name: "AES-GCM", iv: wrapIv }, kek2, wrapped),
  );
  if (hex(check) !== hex(senderRaw)) throw new Error("generator self-check fail");
  writeFileSync(
    join(dir, "keywrap-ecdh-hkdf.json"),
    JSON.stringify(
      {
        vector: "TV-LEGACY-KEYWRAP",
        description:
          "P-256 ECDH(owner_priv, audience_pub) → HKDF-SHA256(salt=utf8(conv), info='senderkey-v1') → AES-GCM-256 KEK wrap sender key raw 32B. Keys nằm trong keys.json (owner/audience).",
        conv_id: convId,
        hkdf_info: "senderkey-v1",
        key_version: 1,
        plaintext_key_base64url: b64u(senderRaw),
        iv_base64url: b64u(wrapIv),
        wrapped_key_base64url: b64u(wrapped),
        notes: [
          "unwrapKey(audience_priv, owner_pub, wrapped, iv, conv) → plaintext_key",
          "sai conv_id hoặc sai info → reject (HKDF khác KEK)",
          "ECDH đối xứng: owner wrap bằng priv mình + pub audience; audience unwrap bằng priv mình + pub owner",
        ],
      },
      null,
      2,
    ) + "\n",
  );

  // ---- backup blobs ----
  const v2PlaintextObj = {
    v: 2,
    priv: owner.pkcs8_base64url,
    pub: owner.public_jwk,
  };
  const v2Plaintext = te.encode(JSON.stringify(v2PlaintextObj));
  const v2MismatchObj = {
    v: 2,
    priv: owner.pkcs8_base64url,
    pub: audience.public_jwk, // pub không khớp priv → KeyMismatchError
  };
  // PRF KEK wrap (keystore.ts: wrapWithKek với deriveKekFromPrf)
  const prfKek = await subtle.importKey(
    "raw",
    prfOutput,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
  const prfIv = rand(12);
  const prfBlob = await aesGcmEncrypt(prfKek, prfIv, v2Plaintext);
  // PBKDF2 KEK wrap
  const pbBase = await subtle.importKey(
    "raw",
    te.encode(passphrase.normalize("NFKC")),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const pbKek = await subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: pbkdf2Salt, iterations: 600000 },
    pbBase,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const pbIv = rand(12);
  const pbBlob = await aesGcmEncrypt(pbKek, pbIv, v2Plaintext);
  writeFileSync(
    join(dir, "backup-blob.json"),
    JSON.stringify(
      {
        vector: "TV-LEGACY-BACKUP",
        description:
          "Backup plaintext/blob shapes (identity.ts parseBackupIdentity + keystore.ts wrapWithKek). v1 = raw pkcs8 DER; v2 = JSON {v:2, priv, pub} utf8 bắt đầu 0x7B. Wrapped blobs dùng key material test-only trong keys.json.",
        v1: {
          description: "legacy raw pkcs8 — pub derive từ priv, legacy=true",
          plaintext_pkcs8_base64url: owner.pkcs8_base64url,
          expected_legacy: true,
          expected_pub_x: owner.public_jwk.x,
          expected_pub_y: owner.public_jwk.y,
        },
        v2: {
          description: "JSON {v:2, priv, pub} — verify priv↔pub, legacy=false",
          plaintext_json: JSON.stringify(v2PlaintextObj),
          plaintext_utf8_hex: hex(v2Plaintext),
          expected_legacy: false,
        },
        v2_mismatch: {
          description:
            "priv của owner nhưng pub của audience → parseBackupIdentity phải throw KeyMismatchError",
          plaintext_json: JSON.stringify(v2MismatchObj),
        },
        v2_malformed: {
          description: "JSON bắt đầu '{' nhưng thiếu field → throw malformed",
          plaintext_json: "{\"v\":2,\"priv\":\"\"}",
        },
        wrapped_prf: {
          description:
            "wrapWithKek(deriveKekFromPrf(prf_output), v2 plaintext) — iv + blob frozen",
          iv_base64url: b64u(prfIv),
          blob_base64url: b64u(prfBlob),
        },
        wrapped_passphrase: {
          description:
            "wrapWithKek(deriveKekFromPassphrase(passphrase, salt), v2 plaintext) — PBKDF2 600k iters SHA-256",
          iv_base64url: b64u(pbIv),
          blob_base64url: b64u(pbBlob),
        },
      },
      null,
      2,
    ) + "\n",
  );

  console.log("fixtures written: keys.json, message-v1.json, message-v2.json, keywrap-ecdh-hkdf.json, backup-blob.json");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
