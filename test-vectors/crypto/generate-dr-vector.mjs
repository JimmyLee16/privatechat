// Independent generator cho Double Ratchet golden vector — chạy:
//   node test-vectors/crypto/generate-dr-vector.mjs
// Replicate đúng RFC 003 §8.2 KDF chain bằng WebCrypto thuần (KHÔNG import
// lib/crypto/double-ratchet.ts) để cross-check implementation. Keys/ivs được
// generate MỘT lần rồi freeze vào dr.json — regeneration chỉ khi spec đổi.
import crypto from "node:crypto";
import fs from "node:fs";

const subtle = crypto.webcrypto.subtle;

const DR_ROOT_INFO = "privatechat/dr-root/p256/v1";
const DR_MESSAGE_INFO = "privatechat/dr-message/p256/v1";
const DR_CHAIN_INFO = "privatechat/dr-chain/p256/v1";

const b64u = (buf) =>
  Buffer.from(buf).toString("base64").replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const unb64u = (s) => new Uint8Array(Buffer.from(s.replaceAll("-", "+").replaceAll("_", "/"), "base64"));
const utf8 = (s) => new TextEncoder().encode(s);

async function hkdfSha256(ikm, salt, info, len) {
  const key = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info: utf8(info) },
    key,
    len * 8,
  );
  return new Uint8Array(bits);
}

async function hmacSha256(keyBytes, data) {
  const key = await subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle.sign("HMAC", key, data));
}

async function kdfRoot(rk, dh) {
  const out = await hkdfSha256(dh, rk, DR_ROOT_INFO, 64);
  return { rk: out.slice(0, 32), ck: out.slice(32, 64) };
}

async function kdfChain(ck) {
  const mk = await hmacSha256(ck, new Uint8Array([0x01, ...utf8(DR_MESSAGE_INFO)]));
  const ckNext = await hmacSha256(ck, new Uint8Array([0x02, ...utf8(DR_CHAIN_INFO)]));
  return { mk, ckNext };
}

async function dhP256(privKey, pubJwk) {
  const pub = await subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: pubJwk.x, y: pubJwk.y, ext: true },
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  return new Uint8Array(
    await subtle.deriveBits({ name: "ECDH", public: pub }, privKey, 256),
  );
}

async function genKeypair() {
  const kp = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const pkcs8 = new Uint8Array(await subtle.exportKey("pkcs8", kp.privateKey));
  const jwk = await subtle.exportKey("jwk", kp.publicKey);
  return {
    pkcs8_b64url: b64u(pkcs8),
    pub: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, ext: true, key_ops: [] },
  };
}

async function importPriv(pkcs8B64) {
  return subtle.importKey(
    "pkcs8",
    unb64u(pkcs8B64),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
}

async function aesGcmEncrypt(mk, iv, plaintext, aad) {
  const key = await subtle.importKey("raw", mk, { name: "AES-GCM" }, false, ["encrypt"]);
  return new Uint8Array(
    await subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, plaintext),
  );
}

// ---------- deterministic scenario ----------

async function main() {
  // Frozen randomness — regenerate một lần duy nhất nếu file chưa tồn tại.
  // Để deterministic hoàn toàn, ta generate keys mới mỗi lần rồi freeze;
  // vector file chính là artifact frozen, generator tái tạo được cùng logic.
  const sk = crypto.getRandomValues(new Uint8Array(32));
  const spkB = await genKeypair();
  const ra0 = await genKeypair();
  const rb1 = await genKeypair();
  const a2 = await genKeypair();
  const iv1 = crypto.getRandomValues(new Uint8Array(12));
  const iv2 = crypto.getRandomValues(new Uint8Array(12));
  const iv3 = crypto.getRandomValues(new Uint8Array(12));
  const aad = utf8("privatechat/test/dr-vector-aad/v1");
  const pt1 = utf8("dr vector message one");
  const pt2 = utf8("dr vector message two");
  const pt3 = utf8("dr vector reply one");

  // Alice init: RK=SK, RA0, root ratchet với SPK_B pub.
  const aliceDh0 = await dhP256(await importPriv(ra0.pkcs8_b64url), spkB.pub);
  const aliceInit = await kdfRoot(sk, aliceDh0);
  // Alice encrypt m1 (n=0), m2 (n=1).
  const stepA0 = await kdfChain(aliceInit.ck);
  const ct1 = await aesGcmEncrypt(stepA0.mk, iv1, pt1, aad);
  const stepA1 = await kdfChain(stepA0.ckNext);
  const ct2 = await aesGcmEncrypt(stepA1.mk, iv2, pt2, aad);

  // Bob init: nửa nhận bằng (spkB priv, RA0 pub), rồi nửa gửi bằng RB1.
  const bobDhRecv = await dhP256(await importPriv(spkB.pkcs8_b64url), ra0.pub);
  const bobRecv = await kdfRoot(sk, bobDhRecv);
  const bobDhSend = await dhP256(await importPriv(rb1.pkcs8_b64url), ra0.pub);
  const bobSend = await kdfRoot(bobRecv.rk, bobDhSend);
  // Bob encrypt reply (n=0 trên chain gửi của mình).
  const stepB0 = await kdfChain(bobSend.ck);
  const ct3 = await aesGcmEncrypt(stepB0.mk, iv3, pt3, aad);

  // Alice nhận reply rpk=RB1: DH ratchet — nửa nhận DH(A0 priv, RB1 pub)
  // với RK hiện tại của Alice (= aliceInit.rk = RK1).
  const aliceDhRecv = await dhP256(await importPriv(ra0.pkcs8_b64url), rb1.pub);
  const aliceRecv2 = await kdfRoot(aliceInit.rk, aliceDhRecv);
  // Phải khớp chain gửi của Bob.
  const matchBobSendChain = b64u(aliceRecv2.ck) === b64u(bobSend.ck);
  if (!matchBobSendChain) {
    throw new Error("generator internal: alice recv chain != bob send chain");
  }
  const stepAR0 = await kdfChain(aliceRecv2.ck);
  const replyMkMatch = b64u(stepAR0.mk) === b64u(stepB0.mk);
  if (!replyMkMatch) {
    throw new Error("generator internal: reply mk mismatch");
  }
  // Nửa gửi mới của Alice với A2.
  const aliceDhSend2 = await dhP256(await importPriv(a2.pkcs8_b64url), rb1.pub);
  const aliceSend2 = await kdfRoot(aliceRecv2.rk, aliceDhSend2);

  const vector = {
    meta: {
      spec: "RFC 003 §8 — Double Ratchet golden vector",
      suite: "pc-dr-p256-v1",
      warning: "TEST-ONLY frozen keys — không phải production secret",
      generator: "generate-dr-vector.mjs",
    },
    inputs: {
      sk_b64url: b64u(sk),
      aad_utf8: "privatechat/test/dr-vector-aad/v1",
      plaintexts: ["dr vector message one", "dr vector message two", "dr vector reply one"],
      ivs_b64url: [b64u(iv1), b64u(iv2), b64u(iv3)],
    },
    keys: {
      spk_b_priv_pkcs8: spkB.pkcs8_b64url,
      spk_b_pub: spkB.pub,
      ra0_priv_pkcs8: ra0.pkcs8_b64url,
      ra0_pub: ra0.pub,
      rb1_priv_pkcs8: rb1.pkcs8_b64url,
      rb1_pub: rb1.pub,
      a2_priv_pkcs8: a2.pkcs8_b64url,
      a2_pub: a2.pub,
    },
    expected: {
      alice_init: {
        rk_b64url: b64u(aliceInit.rk),
        cks_b64url: b64u(aliceInit.ck),
        dh0_b64url: b64u(aliceDh0),
      },
      alice_chain: {
        mk0_b64url: b64u(stepA0.mk),
        ck1_b64url: b64u(stepA0.ckNext),
        mk1_b64url: b64u(stepA1.mk),
        ct1_b64url: b64u(ct1),
        ct2_b64url: b64u(ct2),
      },
      bob_init: {
        rk_after_send_half_b64url: b64u(bobSend.rk),
        ckr_b64url: b64u(bobRecv.ck),
        cks_b64url: b64u(bobSend.ck),
      },
      bob_reply: {
        mk0_b64url: b64u(stepB0.mk),
        ct3_b64url: b64u(ct3),
      },
      alice_after_ratchet: {
        ckr_b64url: b64u(aliceRecv2.ck),
        rk_final_b64url: b64u(aliceSend2.rk),
        cks_new_b64url: b64u(aliceSend2.ck),
      },
    },
  };

  fs.writeFileSync(
    new URL("./dr.json", import.meta.url),
    JSON.stringify(vector, null, 2) + "\n",
  );
  console.log("dr.json written, alice_init rk:", b64u(aliceInit.rk));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
