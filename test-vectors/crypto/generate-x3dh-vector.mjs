// Generator cho TV-X3DH frozen vector — chạy một lần, commit output.
// Keys là TEST-ONLY, không phải production secret. Output phải byte-exact
// reproducible bởi smoke-x3dh.ts qua lib/crypto/x3dh.ts.
// Chạy: node test-vectors/crypto/generate-x3dh-vector.mjs

import { webcrypto } from "node:crypto";
import fs from "node:fs";

const subtle = webcrypto.subtle;
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const b64url = (bytes) =>
  Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function genEcdh() {
  return subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
}

async function exportJwk(pub) {
  const jwk = await subtle.exportKey("jwk", pub);
  return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, ext: true, key_ops: [] };
}

async function exportPkcs8(priv) {
  return b64url(await subtle.exportKey("pkcs8", priv));
}

async function dh(priv, pubJwk) {
  const pub = await subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: pubJwk.x, y: pubJwk.y, ext: true },
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  return new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: pub }, priv, 256));
}

function uint32be(n) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n, false);
  return out;
}

async function hkdf(ikm, salt, infoStr, len) {
  const key = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(
    await subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt,
        info: new TextEncoder().encode(infoStr),
      },
      key,
      len * 8,
    ),
  );
}

function canonicalJson(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (typeof v === "object") {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

async function sha256(bytes) {
  return new Uint8Array(await subtle.digest("SHA-256", bytes));
}

const enc = new TextEncoder();

async function main() {
  // Frozen test keys — generated fresh mỗi lần chạy generator, nhưng OUTPUT
  // commit lại nên smoke luôn test cùng một frozen set.
  const [dakA, dakB, spkB, opkB, ekA] = await Promise.all([
    genEcdh(), genEcdh(), genEcdh(), genEcdh(), genEcdh(),
  ]);
  const dakAPub = await exportJwk(dakA.publicKey);
  const dakBPub = await exportJwk(dakB.publicKey);
  const spkBPub = await exportJwk(spkB.publicKey);
  const opkBPub = await exportJwk(opkB.publicKey);
  const ekAPub = await exportJwk(ekA.publicKey);

  // DH computations — initiator orientation.
  const dh1 = await dh(dakA.privateKey, spkBPub);
  const dh2 = await dh(ekA.privateKey, dakBPub);
  const dh3 = await dh(ekA.privateKey, spkBPub);
  const dh4 = await dh(ekA.privateKey, opkBPub);

  const parts = [dh1, dh2, dh3, dh4];
  const total = parts.reduce((a, p) => a + 4 + p.length, 0);
  const ikm = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    ikm.set(uint32be(p.length), off);
    off += 4;
    ikm.set(p, off);
    off += p.length;
  }
  const sk = await hkdf(ikm, new Uint8Array(32), "privatechat/x3dh/p256/v1", 32);

  // Responder symmetry check — phải ra cùng DH bytes.
  const rDh1 = await dh(spkB.privateKey, dakAPub);
  if (Buffer.compare(Buffer.from(rDh1), Buffer.from(dh1)) !== 0) {
    throw new Error("generator self-check failed: DH1 asymmetric");
  }

  // Session context + AD + session id.
  const ctx = canonicalJson({
    ia: "11111111-1111-4111-8111-111111111111",
    id: "22222222-2222-4222-8222-222222222222",
    ra: "33333333-3333-4333-8333-333333333333",
    rd: "44444444-4444-4444-8444-444444444444",
    v: "pc-dr-p256-v1",
  });
  const ctxHashInput = enc.encode(
    `privatechat/dr-session-context/p256/v1\n${b64url(enc.encode(ctx))}`,
  );
  const ctxHash = await sha256(ctxHashInput);

  const certABytes = enc.encode("test-cert-canonical-initiator-v1");
  const certBBytes = enc.encode("test-cert-canonical-responder-v1");
  const hashA = await sha256(certABytes);
  const hashB = await sha256(certBBytes);
  const ad = new Uint8Array(96);
  ad.set(hashA, 0);
  ad.set(hashB, 32);
  ad.set(ctxHash, 64);

  const suffix = canonicalJson({ ek: ekAPub, spk: "55555555-5555-4555-8555-555555555555", opk: "66666666-6666-4666-8666-666666666666" });
  const prefix = enc.encode("privatechat/dr-session-id/p256/v1\n");
  const suffixBytes = enc.encode(suffix);
  const sidInput = new Uint8Array(prefix.length + 96 + suffixBytes.length);
  sidInput.set(prefix, 0);
  sidInput.set(ad, prefix.length);
  sidInput.set(suffixBytes, prefix.length + 96);
  const sessionId = b64url(await sha256(sidInput));

  const vector = {
    description: "TV-X3DH — frozen test keys, TEST-ONLY không phải production secret",
    accounts: {
      initiator_account: "11111111-1111-4111-8111-111111111111",
      initiator_device: "22222222-2222-4222-8222-222222222222",
      responder_account: "33333333-3333-4333-8333-333333333333",
      responder_device: "44444444-4444-4444-8444-444444444444",
    },
    keys: {
      dak_a_priv_pkcs8: await exportPkcs8(dakA.privateKey),
      dak_a_pub: dakAPub,
      dak_b_priv_pkcs8: await exportPkcs8(dakB.privateKey),
      dak_b_pub: dakBPub,
      spk_b_priv_pkcs8: await exportPkcs8(spkB.privateKey),
      spk_b_pub: spkBPub,
      opk_b_priv_pkcs8: await exportPkcs8(opkB.privateKey),
      opk_b_pub: opkBPub,
      ek_a_priv_pkcs8: await exportPkcs8(ekA.privateKey),
      ek_a_pub: ekAPub,
    },
    ids: {
      spk_id: "55555555-5555-4555-8555-555555555555",
      opk_id: "66666666-6666-4666-8666-666666666666",
    },
    certs: {
      initiator_canonical_utf8: "test-cert-canonical-initiator-v1",
      responder_canonical_utf8: "test-cert-canonical-responder-v1",
    },
    expected: {
      dh1_b64url: b64url(dh1),
      dh2_b64url: b64url(dh2),
      dh3_b64url: b64url(dh3),
      dh4_b64url: b64url(dh4),
      ikm_b64url: b64url(ikm),
      sk_b64url: b64url(sk),
      ad_x3dh_b64url: b64url(ad),
      session_context_canonical: ctx,
      session_id: sessionId,
    },
  };

  fs.writeFileSync(
    new URL("./x3dh.json", import.meta.url),
    JSON.stringify(vector, null, 2) + "\n",
  );
  console.log("x3dh.json written, session_id:", sessionId);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
