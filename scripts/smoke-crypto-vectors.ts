// Smoke test frozen legacy crypto vectors — chạy: npx tsx scripts/smoke-crypto-vectors.ts
// (M0-PR2 — roadmap docs/rfc/001-implementation-roadmap.md §3)
//
// Load fixtures trong test-vectors/crypto/ và verify bằng CHÍNH production
// functions trong lib/crypto/ (Node WebCrypto). Mọi key/iv/passphrase là
// TEST-ONLY (đánh dấu trong fixture) — script không in key material.
//
// Coverage:
//   TV-LEGACY-MSG-V1   v1 raw AES-GCM roundtrip + tamper reject
//   TV-LEGACY-MSG-V2   v2 PCMSG02\0 + AAD roundtrip + wrong-context reject
//   TV-LEGACY-KEYWRAP  ECDH-P256/HKDF wrap/unwrap fixed vector + wrong conv/info
//   TV-LEGACY-BACKUP   backup blob v1/v2 parse, KeyMismatchError, wrapped roundtrip
//   TV-ENVELOPE-V3-MSG strict PCENV03 golden vector, AEAD/context binding, parser rejects
//   TV-BACKUP-V3       backup v3 payload schema/AAD/KDF/wrap roundtrip + fail-closed negatives
//   TV-DEVICE-CERT-V1  device cert canonical payload, P1363 ECDSA sign/verify + policy negatives
//
// TODO (các PR sau — xem test-vectors/crypto/README.md):
//   - Parser dispatch v1/v2/v3 thống nhất chưa tồn tại trong production code

import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  encryptMessage,
  decryptMessage,
  type AADContext,
} from "../lib/crypto/message";
import { wrapKey, unwrapKey } from "../lib/crypto/audience";
import {
  importPrivateKeyPkcs8,
  parseBackupIdentity,
  encodeBackupPlaintext,
  KeyMismatchError,
  type IdentityPublicJwk,
} from "../lib/crypto/identity";
import {
  deriveKekFromPrf,
  deriveKekFromPassphrase,
  wrapWithKek,
  unwrapWithKek,
} from "../lib/crypto/keystore";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToHex,
  bytesToUtf8,
  hexToBytes,
  utf8ToBytes,
} from "../lib/crypto/encoding";
import {
  BACKUP_V3_PBKDF2_MIN_ITERATIONS,
  buildBackupV3AadText,
  deriveBackupV3KekFromPassphrase,
  deriveBackupV3KekFromPrf,
  encodeBackupPayloadV3,
  parseBackupPayloadV3,
  unwrapBackupPayloadV3,
  wrapBackupPayloadV3,
} from "../lib/keys/backup-v3";
import {
  canonicalDeviceCertMaterialV1,
  encodeDeviceCertPayloadV1,
  importEcdsaP256PrivateKeyPkcs8,
  parseDeviceCertPayloadV1,
  signDeviceCertV1,
  verifyDeviceCertV1,
} from "../lib/crypto/device-cert";
import {
  buildCanonicalHeaderV3,
  buildEnvelopeV3Aad,
  buildMessageContextLinesV3,
  encodeEnvelopeV3,
  openEnvelopeV3,
  parseCanonicalHeaderV3,
  parseEnvelopeV3,
  sealEnvelopeV3,
} from "../lib/crypto/envelope-v3";

const VECTORS_DIR = join(__dirname, "..", "test-vectors", "crypto");

/* eslint-disable @typescript-eslint/no-explicit-any */
function loadFixture(name: string): any {
  return JSON.parse(readFileSync(join(VECTORS_DIR, name), "utf8"));
}
/* eslint-enable @typescript-eslint/no-explicit-any */

let n = 0;
let failures = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);
const bad = (name: string, err: unknown) => {
  failures++;
  console.error(
    `  ✗ ${++n}. ${name} — ${err instanceof Error ? err.message : String(err)}`,
  );
};

async function check(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    ok(name);
  } catch (err) {
    bad(name, err);
  }
}

/** Phải throw (tamper/wrong-context). Nếu không throw → fail. */
async function mustReject(fn: () => Promise<unknown>): Promise<void> {
  let threw = false;
  try {
    await fn();
  } catch {
    threw = true;
  }
  if (!threw) throw new Error("expected rejection nhưng thành công");
}

async function importSenderKey(rawB64u: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    base64UrlToBytes(rawB64u) as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

function b64u(v: string): Uint8Array {
  return base64UrlToBytes(v);
}

async function main() {
  console.log("smoke-crypto-vectors — frozen legacy vectors (TEST-ONLY keys)\n");

  const keys = loadFixture("keys.json");
  const ownerPkcs8 = b64u(keys.owner.pkcs8_base64url);
  const ownerPriv = await importPrivateKeyPkcs8(ownerPkcs8);
  const audiencePriv = await importPrivateKeyPkcs8(
    b64u(keys.audience.pkcs8_base64url),
  );
  const ownerPubJwk = keys.owner.public_jwk as IdentityPublicJwk;
  const audiencePubJwk = keys.audience.public_jwk as IdentityPublicJwk;
  const senderRaw = b64u(keys.sender_key_raw_base64url);
  const senderKey = await importSenderKey(keys.sender_key_raw_base64url);

  // ── TV-LEGACY-MSG-V1 ─────────────────────────────────────────────────────
  console.log("TV-LEGACY-MSG-V1 — v1 raw AES-GCM");
  const mv1 = loadFixture("message-v1.json");
  await check("v1 ciphertext KHÔNG có magic PCMSG02", () => {
    const ct = b64u(mv1.ciphertext_base64url);
    const magic = utf8ToBytes("PCMSG02\0");
    const hasMagic =
      ct.length >= magic.length &&
      magic.every((byte, i) => ct[i] === byte);
    assert.equal(hasMagic, false);
  });
  await check("v1 frozen ciphertext decrypt đúng payload", async () => {
    const payload = await decryptMessage(
      senderKey,
      mv1.ciphertext_base64url,
      mv1.iv_base64url,
    );
    assert.deepEqual(payload, mv1.plaintext_payload);
  });
  await check("v1 fresh encrypt → decrypt roundtrip", async () => {
    const enc = await encryptMessage(senderKey, mv1.plaintext_payload);
    assert.ok(
      !b64u(enc.ciphertext)
        .subarray(0, 8)
        .every((byte, i) => byte === utf8ToBytes("PCMSG02\0")[i]),
      "v1 không được có magic",
    );
    const back = await decryptMessage(senderKey, enc.ciphertext, enc.iv);
    assert.deepEqual(back, mv1.plaintext_payload);
  });
  await check("v1 tampered ciphertext → reject", async () => {
    const tampered = b64u(mv1.ciphertext_base64url);
    tampered[tampered.length - 1] ^= 0x01; // flip tag byte cuối
    await mustReject(() =>
      decryptMessage(senderKey, bytesToBase64Url(tampered), mv1.iv_base64url),
    );
  });
  await check("v1 tampered iv → reject", async () => {
    const iv = b64u(mv1.iv_base64url);
    iv[0] ^= 0x01;
    await mustReject(() =>
      decryptMessage(senderKey, mv1.ciphertext_base64url, bytesToBase64Url(iv)),
    );
  });

  // ── TV-LEGACY-MSG-V2 ─────────────────────────────────────────────────────
  console.log("\nTV-LEGACY-MSG-V2 — v2 PCMSG02\\0 + AAD");
  const mv2 = loadFixture("message-v2.json");
  const ctx = mv2.aad_context as AADContext;
  await check("v2 ciphertext bắt đầu đúng magic PCMSG02\\0", () => {
    const ct = b64u(mv2.ciphertext_base64url);
    const magic = utf8ToBytes("PCMSG02\0");
    assert.ok(magic.every((byte, i) => ct[i] === byte));
  });
  await check("v2 frozen ciphertext + đúng context → đúng payload", async () => {
    const payload = await decryptMessage(
      senderKey,
      mv2.ciphertext_base64url,
      mv2.iv_base64url,
      ctx,
    );
    assert.deepEqual(payload, mv2.plaintext_payload);
  });
  await check("v2 fresh encrypt v2 → decrypt roundtrip", async () => {
    const enc = await encryptMessage(senderKey, mv2.plaintext_payload, ctx);
    const ct = b64u(enc.ciphertext);
    const magic = utf8ToBytes("PCMSG02\0");
    assert.ok(magic.every((byte, i) => ct[i] === byte));
    const back = await decryptMessage(senderKey, enc.ciphertext, enc.iv, ctx);
    assert.deepEqual(back, mv2.plaintext_payload);
  });
  await check("v2 thiếu AAD context → reject", async () => {
    await mustReject(() =>
      decryptMessage(senderKey, mv2.ciphertext_base64url, mv2.iv_base64url),
    );
  });
  for (const field of ["conv", "msg", "sender", "key_version", "type"] as const) {
    await check(`v2 wrong-context (${field}) → reject`, async () => {
      await mustReject(() =>
        decryptMessage(
          senderKey,
          mv2.ciphertext_base64url,
          mv2.iv_base64url,
          mv2.wrong_contexts[field] as AADContext,
        ),
      );
    });
  }
  await check("v2 tampered ciphertext → reject", async () => {
    const tampered = b64u(mv2.ciphertext_base64url);
    tampered[tampered.length - 1] ^= 0x01;
    await mustReject(() =>
      decryptMessage(
        senderKey,
        bytesToBase64Url(tampered),
        mv2.iv_base64url,
        ctx,
      ),
    );
  });
  await check("v2 strip magic → decrypt v1 path fail (ciphertext lệch)", async () => {
    // ciphertext thiếu magic không còn là v2 hợp lệ — v1 path decrypt raw
    // AES-GCM của phần sau magic làm input sai → reject.
    const raw = b64u(mv2.ciphertext_base64url).subarray(8);
    await mustReject(() =>
      decryptMessage(senderKey, bytesToBase64Url(raw), mv2.iv_base64url),
    );
  });

  // ── TV-LEGACY-KEYWRAP ────────────────────────────────────────────────────
  console.log("\nTV-LEGACY-KEYWRAP — ECDH-P256/HKDF wrap/unwrap");
  const kw = loadFixture("keywrap-ecdh-hkdf.json");
  await check("frozen wrapped row unwrap đúng sender key raw", async () => {
    const out = await unwrapKey(
      audiencePriv,
      ownerPubJwk,
      b64u(kw.wrapped_key_base64url),
      b64u(kw.iv_base64url),
      kw.conv_id,
      kw.hkdf_info,
    );
    assert.equal(bytesToBase64Url(out), kw.plaintext_key_base64url);
  });
  await check("fresh wrapKey → unwrapKey roundtrip (cả info mặc định)", async () => {
    const wrapped = await wrapKey(ownerPriv, audiencePubJwk, senderRaw, kw.conv_id);
    const out = await unwrapKey(
      audiencePriv,
      ownerPubJwk,
      wrapped.wrappedKey,
      wrapped.iv,
      kw.conv_id,
    );
    assert.deepEqual(out, senderRaw);
  });
  await check("ECDH đối xứng: audience-side derive == owner-side (self-check frozen)", async () => {
    // đã verify gián tiếp qua unwrap thành công; thêm negative: dùng SAI pub
    // (audience thay owner) → KEK khác → reject
    await mustReject(() =>
      unwrapKey(
        audiencePriv,
        audiencePubJwk, // sai peer pub
        b64u(kw.wrapped_key_base64url),
        b64u(kw.iv_base64url),
        kw.conv_id,
        kw.hkdf_info,
      ),
    );
  });
  await check("sai conv_id → HKDF salt khác → reject", async () => {
    await mustReject(() =>
      unwrapKey(
        audiencePriv,
        ownerPubJwk,
        b64u(kw.wrapped_key_base64url),
        b64u(kw.iv_base64url),
        "99999999-9999-4999-8999-999999999999",
        kw.hkdf_info,
      ),
    );
  });
  await check("sai info label ('signal') → KEK khác → reject", async () => {
    await mustReject(() =>
      unwrapKey(
        audiencePriv,
        ownerPubJwk,
        b64u(kw.wrapped_key_base64url),
        b64u(kw.iv_base64url),
        kw.conv_id,
        "signal",
      ),
    );
  });
  await check("tampered wrapped key → reject", async () => {
    const tampered = b64u(kw.wrapped_key_base64url);
    tampered[0] ^= 0x01;
    await mustReject(() =>
      unwrapKey(
        audiencePriv,
        ownerPubJwk,
        tampered,
        b64u(kw.iv_base64url),
        kw.conv_id,
        kw.hkdf_info,
      ),
    );
  });

  // ── TV-LEGACY-BACKUP ─────────────────────────────────────────────────────
  console.log("\nTV-LEGACY-BACKUP — backup blob v1/v2 parse + wrapped roundtrip");
  const bk = loadFixture("backup-blob.json");
  await check("v1 raw pkcs8 parse → legacy=true, pub derive đúng", async () => {
    const parsed = await parseBackupIdentity(
      b64u(bk.v1.plaintext_pkcs8_base64url),
    );
    assert.equal(parsed.legacy, true);
    assert.equal(parsed.pub.x, bk.v1.expected_pub_x);
    assert.equal(parsed.pub.y, bk.v1.expected_pub_y);
  });
  await check("v2 JSON parse → legacy=false, pub khớp fixture", async () => {
    const parsed = await parseBackupIdentity(
      utf8ToBytes(bk.v2.plaintext_json),
    );
    assert.equal(parsed.legacy, false);
    assert.equal(parsed.pub.x, ownerPubJwk.x);
    assert.equal(parsed.pub.y, ownerPubJwk.y);
    assert.equal(
      bytesToBase64Url(parsed.priv),
      keys.owner.pkcs8_base64url,
    );
  });
  await check("v2 plaintext hex fixture khớp JSON string", () => {
    const fromHex = hexToBytes(bk.v2.plaintext_utf8_hex);
    assert.deepEqual(fromHex, utf8ToBytes(bk.v2.plaintext_json));
    assert.equal(fromHex[0], 0x7b); // '{' — discriminator của parser
  });
  await check("v2 pub mismatch → KeyMismatchError", async () => {
    let err: unknown = null;
    try {
      await parseBackupIdentity(utf8ToBytes(bk.v2_mismatch.plaintext_json));
    } catch (e) {
      err = e;
    }
    assert.ok(err instanceof KeyMismatchError, "phải là KeyMismatchError");
  });
  await check("v2 malformed JSON shape → throw (không phải mismatch)", async () => {
    let err: unknown = null;
    try {
      await parseBackupIdentity(utf8ToBytes(bk.v2_malformed.plaintext_json));
    } catch (e) {
      err = e;
    }
    assert.ok(err instanceof Error);
    assert.ok(!(err instanceof KeyMismatchError));
  });
  await check("encodeBackupPlaintext roundtrip → parse đúng cặp key", async () => {
    const encoded = encodeBackupPlaintext(ownerPkcs8, ownerPubJwk);
    assert.equal(encoded[0], 0x7b);
    const parsed = await parseBackupIdentity(encoded);
    assert.equal(parsed.legacy, false);
    assert.deepEqual(parsed.priv, ownerPkcs8);
  });
  await check("PRF-KEK frozen blob unwrap đúng v2 plaintext", async () => {
    const kek = await deriveKekFromPrf(hexToBytes(keys.backup_kek.prf_output_hex));
    const pt = await unwrapWithKek(
      kek,
      b64u(bk.wrapped_prf.blob_base64url),
      b64u(bk.wrapped_prf.iv_base64url),
    );
    assert.deepEqual(new Uint8Array(pt), utf8ToBytes(bk.v2.plaintext_json));
    const parsed = await parseBackupIdentity(pt);
    assert.equal(parsed.legacy, false);
  });
  await check("passphrase-KEK frozen blob unwrap đúng (PBKDF2 600k)", async () => {
    const kek = await deriveKekFromPassphrase(
      keys.backup_kek.passphrase,
      hexToBytes(keys.backup_kek.pbkdf2_salt_hex),
    );
    const pt = await unwrapWithKek(
      kek,
      b64u(bk.wrapped_passphrase.blob_base64url),
      b64u(bk.wrapped_passphrase.iv_base64url),
    );
    assert.deepEqual(new Uint8Array(pt), utf8ToBytes(bk.v2.plaintext_json));
  });
  await check("wrapWithKek fresh roundtrip + sai passphrase → reject", async () => {
    const kek = await deriveKekFromPassphrase(
      keys.backup_kek.passphrase,
      hexToBytes(keys.backup_kek.pbkdf2_salt_hex),
    );
    const { blob, iv } = await wrapWithKek(kek, utf8ToBytes(bk.v2.plaintext_json));
    const pt = await unwrapWithKek(kek, blob, iv);
    assert.deepEqual(new Uint8Array(pt), utf8ToBytes(bk.v2.plaintext_json));
    const wrongKek = await deriveKekFromPassphrase(
      "sai-passphrase",
      hexToBytes(keys.backup_kek.pbkdf2_salt_hex),
    );
    await mustReject(() => unwrapWithKek(wrongKek, blob, iv));
  });

  // ── TV-BACKUP-V3 ───────────────────────────────────────────────────────
  console.log("\nTV-BACKUP-V3 — payload schema/AAD/KDF/wrap golden vectors");
  const bv3 = loadFixture("backup-v3.json");
  const bv3PayloadInput = {
    v: 3,
    suite: "pc-acct-v1",
    account_id: bv3.inputs.account_id,
    key_epoch: bv3.inputs.key_epoch,
    created_at: bv3.inputs.created_at,
    aik: bv3.inputs.aik,
    legacy: bv3.inputs.legacy,
    extensions: bv3.inputs.extensions,
  };
  const cloneBv3Payload = () =>
    JSON.parse(JSON.stringify(bv3PayloadInput)) as typeof bv3PayloadInput;
  const bv3Encoded = await encodeBackupPayloadV3(bv3PayloadInput);
  const prfWrap = bv3.wraps.webauthn_prf;
  const passWrap = bv3.wraps.passphrase;
  const prfAadContext = {
    userId: bv3.inputs.account_id,
    backupId: prfWrap.backup_id,
    method: "webauthn_prf" as const,
    keyEpoch: bv3.inputs.key_epoch,
  };
  const passAadContext = {
    userId: bv3.inputs.account_id,
    backupId: passWrap.backup_id,
    method: "passphrase" as const,
    keyEpoch: bv3.inputs.key_epoch,
  };
  const prfKek = await deriveBackupV3KekFromPrf(
    hexToBytes(bv3.inputs.prf_output_hex),
    b64u(prfWrap.kdf.salt_base64url),
  );
  const passKek = await deriveBackupV3KekFromPassphrase(
    bv3.inputs.passphrase,
    {
      salt: b64u(passWrap.kdf.salt_base64url),
      iterations: passWrap.kdf.iterations,
    },
  );
  const mutateB64Url = (value: string) =>
    `${value[0] === "A" ? "B" : "A"}${value.slice(1)}`;

  await check("backup v3 payload encode exact canonical golden bytes", () => {
    assert.equal(bytesToUtf8(bv3Encoded), bv3.payload_json_canonical);
    assert.equal(bytesToHex(bv3Encoded), bv3.payload_utf8_hex);
    assert.equal(bv3Encoded.length, bv3.payload_len_bytes);
  });
  await check("backup v3 parse exact schema/account/extensions preserved", async () => {
    const parsed = await parseBackupPayloadV3(bv3Encoded, {
      expectedAccountId: bv3.inputs.account_id,
    });
    assert.equal(parsed.suite, "pc-acct-v1");
    assert.equal(parsed.account_id, bv3.inputs.account_id);
    assert.equal(parsed.key_epoch, bv3.inputs.key_epoch);
    assert.equal(
      parsed.extensions.migration_note,
      bv3.inputs.extensions.migration_note,
    );
    assert.equal(parsed.legacy?.kind, "legacy-ecdh-p256");
  });
  await check("backup v3 legacy=null explicit roundtrip", async () => {
    const noLegacy = { ...cloneBv3Payload(), legacy: null, extensions: {} };
    const encoded = await encodeBackupPayloadV3(noLegacy);
    const parsed = await parseBackupPayloadV3(encoded);
    assert.equal(parsed.legacy, null);
    assert.deepEqual(parsed.extensions, {});
  });
  await check("backup v3 AAD exact PRF/passphrase golden text", () => {
    assert.equal(buildBackupV3AadText(prfAadContext), prfWrap.aad_text);
    assert.equal(buildBackupV3AadText(passAadContext), passWrap.aad_text);
  });
  await check("backup v3 PRF unwrap frozen ciphertext đúng payload", async () => {
    const opened = await unwrapBackupPayloadV3({
      ciphertext: b64u(prfWrap.ciphertext_base64url),
      iv: b64u(prfWrap.iv_base64url),
      kek: prfKek,
      aadContext: prfAadContext,
      expectedAccountId: bv3.inputs.account_id,
    });
    assert.equal(bytesToUtf8(opened.plaintext), bv3.payload_json_canonical);
  });
  await check("backup v3 PRF wrap fixed-iv exact golden ciphertext", async () => {
    const wrapped = await wrapBackupPayloadV3({
      payload: bv3PayloadInput,
      kek: prfKek,
      aadContext: prfAadContext,
      iv: b64u(prfWrap.iv_base64url),
    });
    assert.equal(
      bytesToBase64Url(wrapped.ciphertext),
      prfWrap.ciphertext_base64url,
    );
  });
  await check("backup v3 passphrase unwrap frozen ciphertext đúng payload", async () => {
    const opened = await unwrapBackupPayloadV3({
      ciphertext: b64u(passWrap.ciphertext_base64url),
      iv: b64u(passWrap.iv_base64url),
      kek: passKek,
      aadContext: passAadContext,
      expectedAccountId: bv3.inputs.account_id,
    });
    assert.equal(bytesToUtf8(opened.plaintext), bv3.payload_json_canonical);
  });
  await check("backup v3 passphrase wrap fixed-iv exact golden ciphertext", async () => {
    const wrapped = await wrapBackupPayloadV3({
      payload: bv3PayloadInput,
      kek: passKek,
      aadContext: passAadContext,
      iv: b64u(passWrap.iv_base64url),
    });
    assert.equal(
      bytesToBase64Url(wrapped.ciphertext),
      passWrap.ciphertext_base64url,
    );
  });
  await check("backup v3 wrong PRF/passphrase → reject", async () => {
    const wrongPrf = hexToBytes(bv3.inputs.prf_output_hex);
    wrongPrf[0] ^= 0x01;
    const wrongPrfKek = await deriveBackupV3KekFromPrf(
      wrongPrf,
      b64u(prfWrap.kdf.salt_base64url),
    );
    await mustReject(() =>
      unwrapBackupPayloadV3({
        ciphertext: b64u(prfWrap.ciphertext_base64url),
        iv: b64u(prfWrap.iv_base64url),
        kek: wrongPrfKek,
        aadContext: prfAadContext,
      }),
    );
    const wrongPassKek = await deriveBackupV3KekFromPassphrase(
      `wrong-${bv3.inputs.passphrase}`,
      {
        salt: b64u(passWrap.kdf.salt_base64url),
        iterations: passWrap.kdf.iterations,
      },
    );
    await mustReject(() =>
      unwrapBackupPayloadV3({
        ciphertext: b64u(passWrap.ciphertext_base64url),
        iv: b64u(passWrap.iv_base64url),
        kek: wrongPassKek,
        aadContext: passAadContext,
      }),
    );
  });
  await check("backup v3 tampered ciphertext/iv → AEAD reject", async () => {
    const tampered = b64u(prfWrap.ciphertext_base64url);
    tampered[tampered.length - 1] ^= 0x01;
    await mustReject(() =>
      unwrapBackupPayloadV3({
        ciphertext: tampered,
        iv: b64u(prfWrap.iv_base64url),
        kek: prfKek,
        aadContext: prfAadContext,
      }),
    );
    const wrongIv = b64u(prfWrap.iv_base64url);
    wrongIv[0] ^= 0x01;
    await mustReject(() =>
      unwrapBackupPayloadV3({
        ciphertext: b64u(prfWrap.ciphertext_base64url),
        iv: wrongIv,
        kek: prfKek,
        aadContext: prfAadContext,
      }),
    );
  });
  await check("backup v3 wrong user/backup/method/epoch AAD → reject", async () => {
    const wrongContexts = [
      {
        ...prfAadContext,
        userId: "99999999-9999-4999-8999-999999999999",
      },
      {
        ...prfAadContext,
        backupId: "99999999-9999-4999-8999-999999999999",
      },
      { ...prfAadContext, method: "passphrase" as const },
      { ...prfAadContext, keyEpoch: prfAadContext.keyEpoch + 1 },
    ];
    for (const aadContext of wrongContexts) {
      await mustReject(() =>
        unwrapBackupPayloadV3({
          ciphertext: b64u(prfWrap.ciphertext_base64url),
          iv: b64u(prfWrap.iv_base64url),
          kek: prfKek,
          aadContext,
        }),
      );
    }
  });
  await check("backup v3 expected account mismatch → reject", async () => {
    await mustReject(() =>
      parseBackupPayloadV3(bv3Encoded, {
        expectedAccountId: "99999999-9999-4999-8999-999999999999",
      }),
    );
  });
  await check("backup v3 unsupported version/unknown suite → reject", async () => {
    for (const mutate of [
      (payload: typeof bv3PayloadInput) => ({ ...payload, v: 4 }),
      (payload: typeof bv3PayloadInput) => ({ ...payload, suite: "pc-acct-v0" }),
    ]) {
      await mustReject(() => encodeBackupPayloadV3(mutate(cloneBv3Payload())));
    }
  });
  await check("backup v3 malformed/missing field JSON → reject", async () => {
    await mustReject(() =>
      parseBackupPayloadV3(utf8ToBytes('{"v":3,"suite"')),
    );
    const missing = cloneBv3Payload() as Record<string, unknown>;
    delete missing.aik;
    await mustReject(() => encodeBackupPayloadV3(missing));
  });
  await check("backup v3 AIK/legacy public-private mismatch → reject", async () => {
    const badAik = cloneBv3Payload();
    badAik.aik.pub.x = mutateB64Url(badAik.aik.pub.x ?? "");
    await mustReject(() => encodeBackupPayloadV3(badAik));

    const badLegacy = cloneBv3Payload();
    if (!badLegacy.legacy) throw new Error("fixture legacy missing");
    badLegacy.legacy.pub.x = mutateB64Url(badLegacy.legacy.pub.x ?? "");
    await mustReject(() => encodeBackupPayloadV3(badLegacy));
  });
  await check("backup v3 unexpected key type/corrupt coordinate → reject", async () => {
    const wrongCurve = cloneBv3Payload();
    wrongCurve.aik.pub.crv = "P-384";
    await mustReject(() => encodeBackupPayloadV3(wrongCurve));

    const shortX = cloneBv3Payload();
    shortX.aik.pub.x = "AA";
    await mustReject(() => encodeBackupPayloadV3(shortX));
  });
  await check("backup v3 ratchet/session/prekey/sender-key shaped fields → reject", async () => {
    for (const extension of [
      { ratchet: { root_key: "x" } },
      { session_id: "x" },
      { senderKey: "x" },
      { nested: { prekeyPrivate: "x" } },
      { device_private: "x" },
    ]) {
      const malicious = {
        ...cloneBv3Payload(),
        extensions: extension,
      };
      await mustReject(() => encodeBackupPayloadV3(malicious));
    }
  });
  await check("backup v3 uppercase/noncanonical account UUID → reject", async () => {
    const bad = cloneBv3Payload();
    bad.account_id = `a${bad.account_id.slice(1)}`.toUpperCase();
    await mustReject(() => encodeBackupPayloadV3(bad));
  });
  await check("backup v3 created_at calendar invalid/unknown fields → reject", async () => {
    const invalidDate = cloneBv3Payload();
    invalidDate.created_at = "2026-02-30T00:00:00.000Z";
    await mustReject(() => encodeBackupPayloadV3(invalidDate));

    const unknownTopLevel = {
      ...cloneBv3Payload(),
      unexpected: true,
    };
    await mustReject(() => encodeBackupPayloadV3(unknownTopLevel));

    const unknownNested = cloneBv3Payload();
    (unknownNested.aik as Record<string, unknown>).unexpected = true;
    await mustReject(() => encodeBackupPayloadV3(unknownNested));

    const unknownJwk = cloneBv3Payload();
    (unknownJwk.aik.pub as Record<string, unknown>).unexpected = true;
    await mustReject(() => encodeBackupPayloadV3(unknownJwk));
  });
  await check("backup v3 invalid KDF params → reject", async () => {
    await mustReject(() =>
      deriveBackupV3KekFromPrf(new Uint8Array(31), b64u(prfWrap.kdf.salt_base64url)),
    );
    await mustReject(() =>
      deriveBackupV3KekFromPrf(
        hexToBytes(bv3.inputs.prf_output_hex),
        new Uint8Array(31),
      ),
    );
    await mustReject(() =>
      deriveBackupV3KekFromPassphrase(bv3.inputs.passphrase, {
        salt: b64u(passWrap.kdf.salt_base64url),
        iterations: BACKUP_V3_PBKDF2_MIN_ITERATIONS - 1,
      }),
    );
  });
  await check("backup v3 invalid AAD context → reject", async () => {
    await mustReject(async () => {
      buildBackupV3AadText({
        ...prfAadContext,
        userId: `a${prfAadContext.userId.slice(1)}`.toUpperCase(),
      });
    });
    await mustReject(async () => {
      buildBackupV3AadText({ ...prfAadContext, keyEpoch: 0 });
    });
  });
  await check("backup v3 payload vượt 8KiB hard cap → reject", async () => {
    const oversized = {
      ...cloneBv3Payload(),
      extensions: { padding: "x".repeat(9000) },
    };
    await mustReject(() => encodeBackupPayloadV3(oversized));
  });

  // ── TV-ENVELOPE-V3-MSG ─────────────────────────────────────────────────
  console.log("\nTV-ENVELOPE-V3-MSG — PCENV03\\0 strict golden vector");
  const ev3 = loadFixture("envelope-v3.json");
  const ev3Bytes = b64u(ev3.envelope_base64url);
  const ev3Context = buildMessageContextLinesV3(ev3.inputs.context);
  const draft = { allowDraftForTest: true } as const;

  await check("v3 context lines khớp exact frozen bytes/text", () => {
    assert.equal(ev3Context, ev3.context_lines);
    assert.equal(
      bytesToBase64Url(utf8ToBytes(ev3Context)),
      bytesToBase64Url(hexToBytes(ev3.context_lines_utf8_hex)),
    );
  });
  await check("v3 strict parse suite/header/nonce/ciphertext đúng", () => {
    const parsed = parseEnvelopeV3(ev3Bytes, draft);
    assert.equal(parsed.suite.id, ev3.inputs.suite);
    assert.equal(parsed.headerCanonical, ev3.header_canonical);
    assert.equal(bytesToBase64Url(parsed.nonce), ev3.inputs.nonce_base64url);
    assert.equal(
      bytesToBase64Url(parsed.ciphertext),
      ev3.ciphertext_body_base64url,
    );
    assert.equal(bytesToBase64Url(parsed.prefix), ev3.envelope_prefix_base64url);
  });
  await check("v3 AAD frozen exact bytes", () => {
    const parsed = parseEnvelopeV3(ev3Bytes, draft);
    const aad = buildEnvelopeV3Aad(parsed.prefix, ev3Context);
    assert.equal(bytesToBase64Url(aad), ev3.aad_base64url);
  });
  await check("v3 seal exact golden envelope bytes", async () => {
    const sealed = await sealEnvelopeV3(
      {
        header: { kind: "msg", suite: ev3.inputs.suite },
        key: senderRaw,
        nonce: b64u(ev3.inputs.nonce_base64url),
        plaintext: utf8ToBytes(ev3.inputs.plaintext_utf8),
        contextLines: ev3Context,
      },
      draft,
    );
    assert.equal(bytesToBase64Url(sealed.envelope), ev3.envelope_base64url);
    assert.equal(sealed.headerCanonical, ev3.header_canonical);
  });
  await check("v3 open frozen envelope đúng plaintext + external iv", async () => {
    const opened = await openEnvelopeV3(
      {
        envelope: ev3Bytes,
        key: senderRaw,
        contextLines: ev3Context,
        expectedIv: b64u(ev3.iv_base64url),
      },
      draft,
    );
    assert.equal(bytesToUtf8(opened.plaintext), ev3.inputs.plaintext_utf8);
  });
  await check("v3 draft suite production default fail-closed", async () => {
    await mustReject(async () => {
      parseEnvelopeV3(ev3Bytes);
    });
  });
  await check("v3 external iv mismatch → reject", async () => {
    const wrongIv = b64u(ev3.iv_base64url);
    wrongIv[0] ^= 0x01;
    await mustReject(() =>
      openEnvelopeV3(
        {
          envelope: ev3Bytes,
          key: senderRaw,
          contextLines: ev3Context,
          expectedIv: wrongIv,
        },
        draft,
      ),
    );
  });
  await check("v3 wrong context → AEAD reject", async () => {
    const wrongContext = ev3Context.replace("type=text", "type=file");
    await mustReject(() =>
      openEnvelopeV3(
        { envelope: ev3Bytes, key: senderRaw, contextLines: wrongContext },
        draft,
      ),
    );
  });
  await check("v3 tampered ciphertext/tag → AEAD reject", async () => {
    const tampered = new Uint8Array(ev3Bytes);
    tampered[tampered.length - 1] ^= 0x01;
    await mustReject(() =>
      openEnvelopeV3(
        { envelope: tampered, key: senderRaw, contextLines: ev3Context },
        draft,
      ),
    );
  });
  await check("v3 tampered header byte → reject", async () => {
    const tampered = new Uint8Array(ev3Bytes);
    tampered[20] ^= 0x01; // nằm trong canonical header JSON
    await mustReject(() =>
      openEnvelopeV3(
        { envelope: tampered, key: senderRaw, contextLines: ev3Context },
        draft,
      ),
    );
  });
  await check("v3 bad magic/truncated tag → strict parser reject", async () => {
    const badMagic = new Uint8Array(ev3Bytes);
    badMagic[0] ^= 0x01;
    await mustReject(async () => {
      parseEnvelopeV3(badMagic, draft);
    });
    const truncatedTagLength =
      12 + ev3.header_len_bytes + 12 + Math.max(0, 16 - 1);
    await mustReject(async () => {
      parseEnvelopeV3(ev3Bytes.slice(0, truncatedTagLength), draft);
    });
  });
  await check("v3 oversized header_len → reject", async () => {
    const oversized = new Uint8Array(ev3Bytes);
    oversized[10] = 0x10;
    oversized[11] = 0x01; // 4097 > ENVELOPE_V3_MAX_HEADER_BYTES
    await mustReject(async () => {
      parseEnvelopeV3(oversized, draft);
    });
  });
  await check("v3 duplicate/noncanonical/whitespace header → reject", async () => {
    const duplicate =
      '{"dem":"AES-256-GCM","dem":"AES-256-GCM","kind":"msg","suite":"PC-C2P","v":3}';
    const wrongOrder =
      '{"kind":"msg","dem":"AES-256-GCM","suite":"PC-C2P","v":3}';
    const whitespace =
      '{ "dem":"AES-256-GCM","kind":"msg","suite":"PC-C2P","v":3}';
    for (const source of [duplicate, wrongOrder, whitespace]) {
      await mustReject(async () => {
        parseCanonicalHeaderV3(source, draft);
      });
    }
  });
  await check("v3 unknown/wrong-type header field → reject", async () => {
    const unknownField =
      '{"dem":"AES-256-GCM","kind":"msg","suite":"PC-C2P","v":3,"zzz":"x"}';
    const wrongType =
      '{"dem":"AES-256-GCM","kind":"msg","suite":"PC-C2P","v":"3"}';
    for (const source of [unknownField, wrongType]) {
      await mustReject(async () => {
        parseCanonicalHeaderV3(source, draft);
      });
    }
  });
  await check("v3 unknown numeric suite → reject", async () => {
    const unknown = new Uint8Array(ev3Bytes);
    unknown[8] = 0xff;
    unknown[9] = 0xff;
    await mustReject(async () => {
      parseEnvelopeV3(unknown, draft);
    });
  });
  await check("v3 numeric/string suite mismatch → reject", async () => {
    const mismatch = new Uint8Array(ev3Bytes);
    mismatch[8] = 0x00;
    mismatch[9] = 0x03; // PC-C2X numeric, header vẫn PC-C2P
    await mustReject(async () => {
      parseEnvelopeV3(mismatch, draft);
    });
  });
  await check("v3 nonce length mismatch khi encode → reject", async () => {
    await mustReject(async () => {
      encodeEnvelopeV3(
        {
          header: { kind: "msg", suite: ev3.inputs.suite },
          nonce: new Uint8Array(11),
          ciphertext: new Uint8Array(16),
        },
        draft,
      );
    });
  });
  await check("v3 keywrap canonical header schema roundtrip", () => {
    const canonical = buildCanonicalHeaderV3(
      { kind: "keywrap", suite: ev3.inputs.suite, recipient: "k1_test" },
      draft,
    );
    assert.equal(
      canonical,
      '{"artifact":"","dem":"AES-256-GCM","kem":"ECDH-P256","kind":"keywrap","recipient":"k1_test","suite":"PC-C2P","v":3}',
    );
    assert.equal(parseCanonicalHeaderV3(canonical, draft).kind, "keywrap");
  });
  await check("v3 uppercase/noncanonical UUID trong context → reject", async () => {
    await mustReject(async () => {
      buildMessageContextLinesV3({
        ...ev3.inputs.context,
        conv: `a${ev3.inputs.context.conv.slice(1)}`.toUpperCase(),
      });
    });
  });

  // ── TV-DEVICE-CERT-V1 ──────────────────────────────────────────────────
  console.log("\nTV-DEVICE-CERT-V1 — canonical cert payload/ECDSA sign-verify");
  const dc = loadFixture("device-cert.json");
  const dcPayloadInput = dc.inputs.payload;
  const cloneDcPayload = () =>
    JSON.parse(JSON.stringify(dcPayloadInput)) as typeof dcPayloadInput;
  const dcSignature = b64u(dc.signature_base64url);
  const dcAikPrivate = await importEcdsaP256PrivateKeyPkcs8(
    b64u(dc.inputs.aik.priv_pkcs8_base64url),
  );
  const dcVerifyBase = {
    payload: dcPayloadInput,
    signature: dcSignature,
    aikPublicKey: dc.inputs.aik.pub as IdentityPublicJwk,
    expectedAccount: dcPayloadInput.account,
    expectedDevice: dcPayloadInput.device,
    minimumAikEpoch: 1,
    minimumCertSerial: 1,
    now: dc.inputs.valid_now,
  };

  await check("device cert payload encode exact canonical golden bytes", () => {
    const encoded = encodeDeviceCertPayloadV1(dcPayloadInput);
    assert.equal(bytesToUtf8(encoded), dc.payload_json_canonical);
    assert.equal(bytesToHex(encoded), dc.payload_utf8_hex);
    assert.equal(encoded.length, dc.payload_len_bytes);
  });
  await check("device cert parse exact schema/optional hash/capabilities", () => {
    const parsed = parseDeviceCertPayloadV1(dc.payload_json_canonical);
    assert.equal(parsed.suite, "pc-dr-p256-v1");
    assert.equal(parsed.account, dcPayloadInput.account);
    assert.equal(parsed.device, dcPayloadInput.device);
    assert.equal(parsed.device_label_hash, dcPayloadInput.device_label_hash);
    assert.deepEqual(parsed.capabilities, dcPayloadInput.capabilities);
  });
  await check("device cert signing input exact domain+LF+payload", () => {
    const material = canonicalDeviceCertMaterialV1(dcPayloadInput);
    assert.equal(bytesToHex(material.signingInput), dc.signing_input_utf8_hex);
    assert.equal(material.signingInput.length, dc.signing_input_len_bytes);
  });
  await check("device cert frozen signature verify đúng AIK/context/time", async () => {
    const verified = await verifyDeviceCertV1(dcVerifyBase);
    assert.equal(verified.signatureBase64Url, dc.signature_base64url);
    assert.equal(bytesToHex(verified.payloadBytes), dc.payload_utf8_hex);
  });
  await check("device cert fresh sign native P1363 + verify roundtrip", async () => {
    const signed = await signDeviceCertV1({
      payload: dcPayloadInput,
      aikPrivateKey: dcAikPrivate,
    });
    assert.equal(signed.payloadCanonical, dc.payload_json_canonical);
    assert.equal(bytesToHex(signed.signingInput), dc.signing_input_utf8_hex);
    assert.equal(signed.signature.length, 64);
    const verified = await verifyDeviceCertV1({
      ...dcVerifyBase,
      signature: signed.signature,
    });
    assert.equal(bytesToBase64Url(verified.signature), bytesToBase64Url(signed.signature));
  });
  await check("device cert wrong AIK/tampered payload/tampered signature → reject", async () => {
    await mustReject(() =>
      verifyDeviceCertV1({
        ...dcVerifyBase,
        aikPublicKey: dcPayloadInput.dsk,
      }),
    );

    const tamperedPayload = cloneDcPayload();
    tamperedPayload.cert_serial += 1;
    await mustReject(() =>
      verifyDeviceCertV1({ ...dcVerifyBase, payload: tamperedPayload }),
    );

    const tamperedSignature = new Uint8Array(dcSignature);
    tamperedSignature[0] ^= 0x01;
    await mustReject(() =>
      verifyDeviceCertV1({ ...dcVerifyBase, signature: tamperedSignature }),
    );
  });
  await check("device cert truncated signature → reject", async () => {
    await mustReject(() =>
      verifyDeviceCertV1({
        ...dcVerifyBase,
        signature: dcSignature.subarray(0, 63),
      }),
    );
  });
  await check("device cert wrong expected account/device → reject", async () => {
    await mustReject(() =>
      verifyDeviceCertV1({
        ...dcVerifyBase,
        expectedAccount: "99999999-9999-4999-8999-999999999999",
      }),
    );
    await mustReject(() =>
      verifyDeviceCertV1({
        ...dcVerifyBase,
        expectedDevice: "99999999-9999-4999-8999-999999999999",
      }),
    );
  });
  await check("device cert aik_epoch/cert_serial rollback → reject", async () => {
    await mustReject(() =>
      verifyDeviceCertV1({ ...dcVerifyBase, minimumAikEpoch: 2 }),
    );
    await mustReject(() =>
      verifyDeviceCertV1({ ...dcVerifyBase, minimumCertSerial: 2 }),
    );
  });
  await check("device cert not-yet-valid/expired/lifetime cap → reject", async () => {
    await mustReject(() =>
      verifyDeviceCertV1({ ...dcVerifyBase, now: dc.inputs.not_yet_valid_now }),
    );
    await mustReject(() =>
      verifyDeviceCertV1({ ...dcVerifyBase, now: dc.inputs.expired_now }),
    );
    await mustReject(() =>
      verifyDeviceCertV1({ ...dcVerifyBase, maxLifetimeSeconds: 29_999_999 }),
    );
  });
  await check("device cert unsupported version/unknown suite → reject", async () => {
    for (const mutate of [
      (payload: typeof dcPayloadInput) => ({ ...payload, v: 2 }),
      (payload: typeof dcPayloadInput) => ({ ...payload, suite: "pc-dr-p256-v0" }),
    ]) {
      await mustReject(async () => {
        encodeDeviceCertPayloadV1(mutate(cloneDcPayload()));
      });
    }
  });
  await check("device cert malformed/unknown/missing schema field → reject", async () => {
    await mustReject(async () => {
      parseDeviceCertPayloadV1('{"v":1,"suite"');
    });
    await mustReject(async () => {
      encodeDeviceCertPayloadV1({ ...cloneDcPayload(), unexpected: true });
    });
    const missing = cloneDcPayload() as Record<string, unknown>;
    delete missing.capabilities;
    await mustReject(async () => {
      encodeDeviceCertPayloadV1(missing);
    });
  });
  await check("device cert uppercase/noncanonical UUID → reject", async () => {
    const bad = cloneDcPayload();
    bad.account = `a${bad.account.slice(1)}`.toUpperCase();
    await mustReject(async () => {
      encodeDeviceCertPayloadV1(bad);
    });
  });
  await check("device cert capabilities unsorted/duplicate/invalid → reject", async () => {
    for (const capabilities of [
      ["pc-dr-p256-v1", "env-v3"],
      ["env-v3", "env-v3"],
      ["Env-V3"],
    ]) {
      const bad = { ...cloneDcPayload(), capabilities };
      await mustReject(async () => {
        encodeDeviceCertPayloadV1(bad);
      });
    }
  });
  await check("device cert invalid/off-curve/noncanonical public JWK → reject", async () => {
    const zero32 = bytesToBase64Url(new Uint8Array(32));
    for (const keyName of ["dak", "dsk"] as const) {
      const offCurve = cloneDcPayload();
      offCurve[keyName].x = zero32;
      offCurve[keyName].y = zero32;
      await mustReject(async () => {
        encodeDeviceCertPayloadV1(offCurve);
      });

      const nonEmptyOps = cloneDcPayload();
      nonEmptyOps[keyName].key_ops = ["verify"];
      await mustReject(async () => {
        encodeDeviceCertPayloadV1(nonEmptyOps);
      });

      const missingOps = cloneDcPayload();
      delete missingOps[keyName].key_ops;
      await mustReject(async () => {
        encodeDeviceCertPayloadV1(missingOps);
      });
    }
  });
  await check("device cert invalid device_label_hash → reject", async () => {
    const badLength = cloneDcPayload();
    badLength.device_label_hash = bytesToBase64Url(new Uint8Array(31));
    await mustReject(async () => {
      encodeDeviceCertPayloadV1(badLength);
    });
    const badEncoding = cloneDcPayload();
    badEncoding.device_label_hash = `${badEncoding.device_label_hash}=`;
    await mustReject(async () => {
      encodeDeviceCertPayloadV1(badEncoding);
    });
  });
  await check("device cert timestamp/lifetime schema invalid → reject", async () => {
    const equalTimes = cloneDcPayload();
    equalTimes.expires_at = equalTimes.created_at;
    await mustReject(async () => {
      encodeDeviceCertPayloadV1(equalTimes);
    });
    const fractional = cloneDcPayload();
    fractional.created_at = 1730000000.5;
    await mustReject(async () => {
      encodeDeviceCertPayloadV1(fractional);
    });
  });
  await check("device cert optional label omitted canonical roundtrip", () => {
    const noLabel = cloneDcPayload() as Record<string, unknown>;
    delete noLabel.device_label_hash;
    const encoded = encodeDeviceCertPayloadV1(noLabel);
    const parsed = parseDeviceCertPayloadV1(encoded);
    assert.equal(parsed.device_label_hash, undefined);
    assert.equal(parsed.account, dcPayloadInput.account);
  });

  // ── Skeleton/TODO sections (các PR sau trong roadmap) ────────────────────
  console.log("\nSkeleton/TODO — chưa implement, không tính pass/fail:");
  console.log(
    "  … parser dispatch v1/v2/v3 thống nhất — TODO PR sau (production read path chưa wire envelope v3)",
  );
  console.log(
    "  … PC-C1 registry/vector cross-check — TODO PR sau (registry runtime đã có ở lib/crypto/suites)",
  );

  console.log(`\n${n - failures}/${n} checks passed`);
  if (failures > 0) {
    console.error(`${failures} check(s) FAILED`);
    process.exit(1);
  }
  console.log("ALL PASSED");
}

main().catch((e) => {
  console.error("smoke-crypto-vectors fatal:", e);
  process.exit(1);
});
