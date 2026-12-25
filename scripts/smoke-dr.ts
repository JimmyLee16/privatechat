// Smoke test M2-PR4 Double Ratchet core — frozen vector exactness, ping-pong
// multi-round, out-of-order skipped keys, gap limits, tamper fail-closed.
// Chạy: npx tsx scripts/smoke-dr.ts
import fs from "node:fs";

import {
  drInitInitiator,
  drInitResponder,
  drEncrypt,
  drDecrypt,
  kdfChainStep,
  DR_MAX_SKIP,
  type DrSessionState,
} from "../lib/crypto/double-ratchet";
import { base64UrlToBytes, bytesToBase64Url, utf8ToBytes } from "../lib/crypto/encoding";
import type { IdentityPublicJwk } from "../lib/crypto/identity";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    passed++;
    console.log(`  ok  ${name}`);
  } else {
    failed++;
    console.error(`FAIL  ${name}`);
  }
}

async function expectFail(name: string, fn: () => Promise<unknown>, code?: string) {
  try {
    await fn();
    failed++;
    console.error(`FAIL  ${name} — expected throw nhưng không throw`);
  } catch (e) {
    const err = e as { code?: string };
    if (code && err.code !== code) {
      failed++;
      console.error(`FAIL  ${name} — code ${err.code} ≠ ${code}`);
    } else {
      passed++;
      console.log(`  ok  ${name}`);
    }
  }
}

const vector = JSON.parse(fs.readFileSync("test-vectors/crypto/dr.json", "utf8"));

async function importEcdhPriv(b64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "pkcs8",
    base64UrlToBytes(b64) as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
}

function pubJwkFromVector(jwk: IdentityPublicJwk): IdentityPublicJwk {
  return jwk;
}

async function keypairFromPkcs8(pkcs8: string, pub: IdentityPublicJwk): Promise<CryptoKeyPair> {
  const privateKey = await importEcdhPriv(pkcs8);
  const publicKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: pub.x, y: pub.y, ext: true },
    { name: "ECDH", namedCurve: "P-256" },
    true, // public key không secret — cần extractable để export JWK trong state
    [],
  );
  return { privateKey, publicKey };
}

async function main() {
  const v = vector;
  const sk = base64UrlToBytes(v.inputs.sk_b64url);
  const aad = utf8ToBytes(v.inputs.aad_utf8);
  const [iv1, iv2, iv3] = v.inputs.ivs_b64url.map((s: string) => base64UrlToBytes(s));
  const ra0 = await keypairFromPkcs8(v.keys.ra0_priv_pkcs8, v.keys.ra0_pub);
  const rb1 = await keypairFromPkcs8(v.keys.rb1_priv_pkcs8, v.keys.rb1_pub);
  const spkB = await keypairFromPkcs8(v.keys.spk_b_priv_pkcs8, v.keys.spk_b_pub);
  const a2 = await keypairFromPkcs8(v.keys.a2_priv_pkcs8, v.keys.a2_pub);
  const exp = v.expected;

  console.log("TV-DR — frozen vector exactness");

  // ── 1. Initiator init exactness ────────────────────────────────────────
  const alice = await drInitInitiator({
    sk,
    remoteSpkPublicJwk: pubJwkFromVector(v.keys.spk_b_pub),
    ratchetKeypair: ra0,
  });
  check("alice rk exact", bytesToBase64Url(alice.rk) === exp.alice_init.rk_b64url);
  check(
    "alice cks exact",
    alice.cks !== null && bytesToBase64Url(alice.cks) === exp.alice_init.cks_b64url,
  );
  check("alice ckr absent", alice.ckr === null);

  // ── 2. Encrypt m1/m2 exact bytes ──────────────────────────────────────
  const pt1 = utf8ToBytes(v.inputs.plaintexts[0]);
  const pt2 = utf8ToBytes(v.inputs.plaintexts[1]);
  const m1 = await drEncrypt(alice, pt1, aad, { iv: iv1 });
  const m2 = await drEncrypt(alice, pt2, aad, { iv: iv2 });
  check("m1 counter n=0", m1.header.n === 0 && m1.header.pn === 0);
  check("m2 counter n=1", m2.header.n === 1);
  check("m1 ciphertext exact", bytesToBase64Url(m1.ciphertext) === exp.alice_chain.ct1_b64url);
  check("m2 ciphertext exact", bytesToBase64Url(m2.ciphertext) === exp.alice_chain.ct2_b64url);
  check("m1 mk exact", bytesToBase64Url(m1.mk) === exp.alice_chain.mk0_b64url);
  check("alice ns advanced to 2", alice.ns === 2);

  // ── 3. Responder init exactness + decrypt in order ────────────────────
  const bob = await drInitResponder({
    sk,
    spkKeypair: spkB,
    initiatorRatchetPublicJwk: pubJwkFromVector(v.keys.ra0_pub),
    replyKeypair: rb1,
  });
  check("bob ckr exact", bob.ckr !== null && bytesToBase64Url(bob.ckr) === exp.bob_init.ckr_b64url);
  check("bob cks exact", bob.cks !== null && bytesToBase64Url(bob.cks) === exp.bob_init.cks_b64url);
  check(
    "bob rk exact",
    bytesToBase64Url(bob.rk) === exp.bob_init.rk_after_send_half_b64url,
  );
  const d1 = await drDecrypt(bob, m1.header, m1.iv, m1.ciphertext, aad);
  const d2 = await drDecrypt(bob, m2.header, m2.iv, m2.ciphertext, aad);
  check("bob decrypt m1 roundtrip", bytesToBase64Url(d1.plaintext) === bytesToBase64Url(pt1));
  check("bob decrypt m2 roundtrip", bytesToBase64Url(d2.plaintext) === bytesToBase64Url(pt2));
  check("bob nr=2 sau 2 messages", bob.nr === 2);

  // ── 4. Bob reply → alice ratchet step exactness ───────────────────────
  const pt3 = utf8ToBytes(v.inputs.plaintexts[2]);
  const m3 = await drEncrypt(bob, pt3, aad, { iv: iv3 });
  check("m3 ciphertext exact", bytesToBase64Url(m3.ciphertext) === exp.bob_reply.ct3_b64url);
  check("m3 header rpk = RB1", m3.header.rpk.x === v.keys.rb1_pub.x);
  const d3 = await drDecrypt(alice, m3.header, m3.iv, m3.ciphertext, aad, {
    injectedRatchetKeypair: a2,
  });
  check("alice decrypt reply roundtrip", bytesToBase64Url(d3.plaintext) === bytesToBase64Url(pt3));
  // alice.ckr đã advance 1 chain step sau khi consume reply — so với
  // kdfChainStep(vector ckr).ckNext chứ không phải raw vector ckr.
  const expectedAdvanced = await kdfChainStep(base64UrlToBytes(exp.alice_after_ratchet.ckr_b64url));
  check(
    "alice ckr sau ratchet exact (đã advance 1 step)",
    alice.ckr !== null && bytesToBase64Url(alice.ckr) === bytesToBase64Url(expectedAdvanced.ckNext),
  );
  check(
    "alice rk final exact",
    bytesToBase64Url(alice.rk) === exp.alice_after_ratchet.rk_final_b64url,
  );
  check(
    "alice cks mới exact",
    alice.cks !== null && bytesToBase64Url(alice.cks) === exp.alice_after_ratchet.cks_new_b64url,
  );
  check("alice pn sau ratchet = 2", alice.pn === 2);
  check("alice counters reset", alice.ns === 0 && alice.nr === 1);

  console.log("TV-DR — functional: ping-pong / out-of-order / fail-closed");

  // ── 5. Multi-round ping-pong với random keys mới ─────────────────────
  {
    const freshSk = crypto.getRandomValues(new Uint8Array(32));
    const spk = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const spkJwk = await crypto.subtle.exportKey("jwk", spk.publicKey);
    const spkPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: spkJwk.x!, y: spkJwk.y!, ext: true, key_ops: [] };
    // A phải biết RA0 pub trước khi B init — dùng injected keypair cả hai.
    const ra = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const raJwk = await crypto.subtle.exportKey("jwk", ra.publicKey);
    const raPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: raJwk.x!, y: raJwk.y!, ext: true, key_ops: [] };
    const a = await drInitInitiator({ sk: freshSk, remoteSpkPublicJwk: spkPub, ratchetKeypair: ra });
    const b = await drInitResponder({ sk: freshSk, spkKeypair: spk, initiatorRatchetPublicJwk: raPub });
    let ok = true;
    // 6 vòng ping-pong, mỗi vòng A gửi 2 tin, B gửi 2 tin.
    for (let round = 0; round < 6; round++) {
      for (const [sender, receiver, tag] of [
        [a, b, "a2b"],
        [b, a, "b2a"],
      ] as Array<[DrSessionState, DrSessionState, string]>) {
        for (let i = 0; i < 2; i++) {
          const msg = utf8ToBytes(`${tag}-r${round}-m${i}`);
          const enc = await drEncrypt(sender, msg, aad);
          try {
            const dec = await drDecrypt(receiver, enc.header, enc.iv, enc.ciphertext, aad);
            if (bytesToBase64Url(dec.plaintext) !== bytesToBase64Url(msg)) ok = false;
          } catch {
            ok = false;
          }
        }
      }
    }
    check("6 rounds ping-pong 24 messages roundtrip", ok);
  }

  // ── 6. Out-of-order trong cùng chain ─────────────────────────────────
  {
    const freshSk = crypto.getRandomValues(new Uint8Array(32));
    const spk = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const spkJwk = await crypto.subtle.exportKey("jwk", spk.publicKey);
    const spkPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: spkJwk.x!, y: spkJwk.y!, ext: true, key_ops: [] };
    const ra = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const raJwk = await crypto.subtle.exportKey("jwk", ra.publicKey);
    const raPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: raJwk.x!, y: raJwk.y!, ext: true, key_ops: [] };
    const a = await drInitInitiator({ sk: freshSk, remoteSpkPublicJwk: spkPub, ratchetKeypair: ra });
    const b = await drInitResponder({ sk: freshSk, spkKeypair: spk, initiatorRatchetPublicJwk: raPub });
    const msgs = [];
    for (let i = 0; i < 4; i++) {
      msgs.push(await drEncrypt(a, utf8ToBytes(`ooo-${i}`), aad));
    }
    // Deliver 3 trước, rồi 0, 2, 1 — tất cả phải decrypt được.
    const order = [3, 0, 2, 1];
    let ok = true;
    for (const idx of order) {
      try {
        const dec = await drDecrypt(b, msgs[idx].header, msgs[idx].iv, msgs[idx].ciphertext, aad);
        if (bytesToBase64Url(dec.plaintext) !== bytesToBase64Url(utf8ToBytes(`ooo-${idx}`))) {
          ok = false;
        }
      } catch (e) {
        ok = false;
        console.error("   ooo decrypt error:", (e as Error).message);
      }
    }
    check("out-of-order delivery 3,0,2,1 đều decrypt đúng", ok);
    check("skipped cache drain sau khi consume hết", b.skippedKeys.size === 0);
  }

  // ── 7a. Reorder XUYÊN ratchet hợp lệ — key nằm trong skipped cache ────
  {
    const freshSk = crypto.getRandomValues(new Uint8Array(32));
    const spk = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const spkJwk = await crypto.subtle.exportKey("jwk", spk.publicKey);
    const spkPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: spkJwk.x!, y: spkJwk.y!, ext: true, key_ops: [] };
    const ra = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const raJwk = await crypto.subtle.exportKey("jwk", ra.publicKey);
    const raPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: raJwk.x!, y: raJwk.y!, ext: true, key_ops: [] };
    const a = await drInitInitiator({ sk: freshSk, remoteSpkPublicJwk: spkPub, ratchetKeypair: ra });
    const b = await drInitResponder({ sk: freshSk, spkKeypair: spk, initiatorRatchetPublicJwk: raPub });
    // A gửi a0, a1 trên chain RA0; chỉ deliver a0.
    const a0 = await drEncrypt(a, utf8ToBytes("cross-0"), aad);
    const a1 = await drEncrypt(a, utf8ToBytes("cross-1"), aad);
    await drDecrypt(b, a0.header, a0.iv, a0.ciphertext, aad);
    // B reply → A ratchet; A gửi a2 trên chain mới với pn=2.
    const b0 = await drEncrypt(b, utf8ToBytes("cross-reply"), aad);
    await drDecrypt(a, b0.header, b0.iv, b0.ciphertext, aad);
    const a2 = await drEncrypt(a, utf8ToBytes("cross-2"), aad);
    check("a2 header pn=2 (chain RA0 có 2 tin)", a2.header.pn === 2);
    // B nhận a2 TRƯỚC a1: ratchet step phải cache key của a1.
    await drDecrypt(b, a2.header, a2.iv, a2.ciphertext, aad);
    check("skipped cache có key của a1 sau ratchet", b.skippedKeys.size === 1);
    // Giờ deliver a1 (rpk chain cũ RA0) — phải decrypt được qua skipped cache.
    const dec = await drDecrypt(b, a1.header, a1.iv, a1.ciphertext, aad);
    check(
      "reorder xuyên ratchet hợp lệ decrypt đúng",
      bytesToBase64Url(dec.plaintext) === bytesToBase64Url(utf8ToBytes("cross-1")),
    );
    check("skipped key consumed + drain", b.skippedKeys.size === 0);
  }

  // ── 7b. Replay chain cũ sau ratchet → regression fail-closed ─────────
  {
    const freshSk = crypto.getRandomValues(new Uint8Array(32));
    const spk = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const spkJwk = await crypto.subtle.exportKey("jwk", spk.publicKey);
    const spkPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: spkJwk.x!, y: spkJwk.y!, ext: true, key_ops: [] };
    const ra = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const raJwk = await crypto.subtle.exportKey("jwk", ra.publicKey);
    const raPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: raJwk.x!, y: raJwk.y!, ext: true, key_ops: [] };
    const a = await drInitInitiator({ sk: freshSk, remoteSpkPublicJwk: spkPub, ratchetKeypair: ra });
    const b = await drInitResponder({ sk: freshSk, spkKeypair: spk, initiatorRatchetPublicJwk: raPub });
    const a0 = await drEncrypt(a, utf8ToBytes("r0"), aad);
    await drDecrypt(b, a0.header, a0.iv, a0.ciphertext, aad);
    const b0 = await drEncrypt(b, utf8ToBytes("r1"), aad);
    await drDecrypt(a, b0.header, b0.iv, b0.ciphertext, aad);
    // Ping-pong thêm để A ratchet xa khỏi chain RB1.
    const a1 = await drEncrypt(a, utf8ToBytes("r2"), aad);
    await drDecrypt(b, a1.header, a1.iv, a1.ciphertext, aad);
    const b1 = await drEncrypt(b, utf8ToBytes("r3"), aad);
    await drDecrypt(a, b1.header, b1.iv, b1.ciphertext, aad);
    // Server replay b0 (rpk=RB1, đã consumed) → phải fail regression,
    // tuyệt đối không ratchet lùi.
    const rkBefore = bytesToBase64Url(a.rk);
    await expectFail(
      "replay envelope chain cũ → dr-ratchet-regression",
      () => drDecrypt(a, b0.header, b0.iv, b0.ciphertext, aad),
      "dr-ratchet-regression",
    );
    check("rk không đổi sau replay attempt", bytesToBase64Url(a.rk) === rkBefore);
    // Flow thật vẫn hoạt động sau replay attack.
    const bNext = await drEncrypt(b, utf8ToBytes("r4"), aad);
    const dec = await drDecrypt(a, bNext.header, bNext.iv, bNext.ciphertext, aad);
    check(
      "session không corrupt sau regression attempt",
      bytesToBase64Url(dec.plaintext) === bytesToBase64Url(utf8ToBytes("r4")),
    );
  }

  // ── 8. Gap quá lớn → fail-closed đúng code ────────────────────────────
  {
    const freshSk = crypto.getRandomValues(new Uint8Array(32));
    const spk = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const spkJwk = await crypto.subtle.exportKey("jwk", spk.publicKey);
    const spkPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: spkJwk.x!, y: spkJwk.y!, ext: true, key_ops: [] };
    const ra = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const raJwk = await crypto.subtle.exportKey("jwk", ra.publicKey);
    const raPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: raJwk.x!, y: raJwk.y!, ext: true, key_ops: [] };
    const a = await drInitInitiator({ sk: freshSk, remoteSpkPublicJwk: spkPub, ratchetKeypair: ra });
    const b = await drInitResponder({ sk: freshSk, spkKeypair: spk, initiatorRatchetPublicJwk: raPub });
    // Burn MAX_SKIP+2 messages một phía mà không deliver.
    let enc = null;
    for (let i = 0; i <= DR_MAX_SKIP + 1; i++) {
      enc = await drEncrypt(a, utf8ToBytes(`gap-${i}`), aad);
    }
    const last = enc!;
    await expectFail(
      `gap ${DR_MAX_SKIP + 2} > MAX_SKIP → dr-gap-too-large`,
      () => drDecrypt(b, last.header, last.iv, last.ciphertext, aad),
      "dr-gap-too-large",
    );
  }

  // ── 9. Tampered ciphertext không burn chain position ─────────────────
  {
    const freshSk = crypto.getRandomValues(new Uint8Array(32));
    const spk = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const spkJwk = await crypto.subtle.exportKey("jwk", spk.publicKey);
    const spkPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: spkJwk.x!, y: spkJwk.y!, ext: true, key_ops: [] };
    const ra = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const raJwk = await crypto.subtle.exportKey("jwk", ra.publicKey);
    const raPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: raJwk.x!, y: raJwk.y!, ext: true, key_ops: [] };
    const a = await drInitInitiator({ sk: freshSk, remoteSpkPublicJwk: spkPub, ratchetKeypair: ra });
    const b = await drInitResponder({ sk: freshSk, spkKeypair: spk, initiatorRatchetPublicJwk: raPub });
    const enc = await drEncrypt(a, utf8ToBytes("legit"), aad);
    const tampered = new Uint8Array(enc.ciphertext);
    tampered[0] ^= 0xff;
    const nrBefore = b.nr;
    await expectFail(
      "tampered ciphertext → dr-decrypt-failed",
      () => drDecrypt(b, enc.header, enc.iv, tampered, aad),
      "dr-decrypt-failed",
    );
    check("chain position KHÔNG bị burn bởi tampered", b.nr === nrBefore);
    // Tin thật vẫn decrypt được sau đó.
    const dec = await drDecrypt(b, enc.header, enc.iv, enc.ciphertext, aad);
    check("tin thật decrypt được sau tamper attempt", bytesToBase64Url(dec.plaintext) === bytesToBase64Url(utf8ToBytes("legit")));
  }

  // ── 10. Wrong AAD fail-closed ─────────────────────────────────────────
  {
    const freshSk = crypto.getRandomValues(new Uint8Array(32));
    const spk = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const spkJwk = await crypto.subtle.exportKey("jwk", spk.publicKey);
    const spkPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: spkJwk.x!, y: spkJwk.y!, ext: true, key_ops: [] };
    const ra = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const raJwk = await crypto.subtle.exportKey("jwk", ra.publicKey);
    const raPub: IdentityPublicJwk = { kty: "EC", crv: "P-256", x: raJwk.x!, y: raJwk.y!, ext: true, key_ops: [] };
    const a = await drInitInitiator({ sk: freshSk, remoteSpkPublicJwk: spkPub, ratchetKeypair: ra });
    const b = await drInitResponder({ sk: freshSk, spkKeypair: spk, initiatorRatchetPublicJwk: raPub });
    const enc = await drEncrypt(a, utf8ToBytes("aad-test"), aad);
    await expectFail(
      "wrong AAD → dr-decrypt-failed",
      () => drDecrypt(b, enc.header, enc.iv, enc.ciphertext, utf8ToBytes("wrong-aad")),
      "dr-decrypt-failed",
    );
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error("smoke crashed:", e);
  process.exit(1);
});
