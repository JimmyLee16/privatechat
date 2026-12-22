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
  bytesToUtf8,
  hexToBytes,
  utf8ToBytes,
} from "../lib/crypto/encoding";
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
