// Smoke test M2-PR3 X3DH core — frozen vector exactness, initiator/responder
// symmetry, degraded no-OPK variant, simultaneous resolution matrix.
// Chạy: npx tsx scripts/smoke-x3dh.ts
import fs from "node:fs";

import {
  dhP256,
  assembleX3dhIkm,
  deriveX3dhSk,
  x3dhInitiate,
  x3dhRespond,
  computeSessionId,
  computeAdX3dh,
  canonicalSessionContext,
  compareInitiationTuples,
  resolveSimultaneousInitiation,
  generateX3dhEphemeral,
} from "../lib/crypto/x3dh";
import {
  importPrivateKeyPkcs8,
  generateIdentityKeyPair,
  exportPublicKeyJwk,
  type IdentityPublicJwk,
} from "../lib/crypto/identity";
import { base64UrlToBytes, bytesToBase64Url, utf8ToBytes } from "../lib/crypto/encoding";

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

const vector = JSON.parse(
  fs.readFileSync("test-vectors/crypto/x3dh.json", "utf8"),
) as {
  accounts: Record<string, string>;
  keys: Record<string, string | IdentityPublicJwk>;
  ids: { spk_id: string; opk_id: string };
  certs: { initiator_canonical_utf8: string; responder_canonical_utf8: string };
  expected: Record<string, string>;
};

function priv(b64: string) {
  return importPrivateKeyPkcs8(base64UrlToBytes(b64), { extractable: false });
}

async function main() {
  console.log("TV-X3DH — frozen vector exactness");
  const k = vector.keys as unknown as {
    dak_a_priv_pkcs8: string;
    dak_a_pub: IdentityPublicJwk;
    dak_b_priv_pkcs8: string;
    spk_b_priv_pkcs8: string;
    spk_b_pub: IdentityPublicJwk;
    opk_b_priv_pkcs8: string;
    opk_b_pub: IdentityPublicJwk;
    ek_a_priv_pkcs8: string;
    ek_a_pub: IdentityPublicJwk;
  };
  const exp = vector.expected;

  // ── 1. DH exactness ────────────────────────────────────────────────────
  const dakA = await priv(k.dak_a_priv_pkcs8);
  const ekA = await priv(k.ek_a_priv_pkcs8);
  const dh1 = await dhP256(dakA, k.spk_b_pub);
  check("DH1 exact frozen bytes", bytesToBase64Url(dh1) === exp.dh1_b64url);
  const dh2 = await dhP256(ekA, vector.keys.dak_b_pub as IdentityPublicJwk);
  check("DH2 exact frozen bytes", bytesToBase64Url(dh2) === exp.dh2_b64url);

  // ── 2. ikm assembly + SK derivation exact ──────────────────────────────
  const dh3 = await dhP256(ekA, k.spk_b_pub);
  const dh4 = await dhP256(ekA, k.opk_b_pub as IdentityPublicJwk);
  const ikm = assembleX3dhIkm(dh1, dh2, dh3, dh4);
  check("ikm exact frozen bytes", bytesToBase64Url(ikm) === exp.ikm_b64url);
  const sk = await deriveX3dhSk(ikm);
  check("SK exact frozen bytes", bytesToBase64Url(sk) === exp.sk_b64url);

  // ── 3. AD + session id exact ───────────────────────────────────────────
  const ad = await computeAdX3dh({
    initiatorCertCanonicalBytes: utf8ToBytes(vector.certs.initiator_canonical_utf8),
    responderCertCanonicalBytes: utf8ToBytes(vector.certs.responder_canonical_utf8),
    initiatorAccount: vector.accounts.initiator_account,
    initiatorDevice: vector.accounts.initiator_device,
    responderAccount: vector.accounts.responder_account,
    responderDevice: vector.accounts.responder_device,
  });
  check("AD exact frozen bytes", bytesToBase64Url(ad) === exp.ad_x3dh_b64url);
  const sid = await computeSessionId({
    adX3dh: ad,
    ekPublicJwk: k.ek_a_pub,
    spkId: vector.ids.spk_id,
    opkId: vector.ids.opk_id,
  });
  check("session_id exact frozen", sid === exp.session_id);

  // ── 4. initiator vs responder derivation symmetry (full flow) ──────────
  const dakB = await priv(k.dak_b_priv_pkcs8);
  const spkB = await priv(k.spk_b_priv_pkcs8);
  const opkB = await priv(k.opk_b_priv_pkcs8);

  const fakeBundle = {
    device: {
      id: vector.accounts.responder_device,
      account: vector.accounts.responder_account,
      dak: vector.keys.dak_b_pub as IdentityPublicJwk,
    },
    spk: { id: vector.ids.spk_id, public_key: k.spk_b_pub },
    opk: { id: vector.ids.opk_id, public_key: vector.keys.opk_b_pub as IdentityPublicJwk },
    degraded: false,
  } as never;

  const initOut = await x3dhInitiate({
    ourDakPrivateKey: dakA,
    ekPrivateKey: ekA,
    ekPublicJwk: k.ek_a_pub,
    bundle: fakeBundle,
    initiatorAccount: vector.accounts.initiator_account,
    initiatorDevice: vector.accounts.initiator_device,
    initiatorCertCanonicalBytes: utf8ToBytes(vector.certs.initiator_canonical_utf8),
    responderCertCanonicalBytes: utf8ToBytes(vector.certs.responder_canonical_utf8),
  });
  const respOut = await x3dhRespond({
    ourDakPrivateKey: dakB,
    ourSpkPrivateKey: spkB,
    ourOpkPrivateKey: opkB,
    initiatorDakPublicJwk: k.dak_a_pub,
    ekPublicJwk: k.ek_a_pub,
    spkId: vector.ids.spk_id,
    opkId: vector.ids.opk_id,
    initiatorAccount: vector.accounts.initiator_account,
    initiatorDevice: vector.accounts.initiator_device,
    responderAccount: vector.accounts.responder_account,
    responderDevice: vector.accounts.responder_device,
    initiatorCertCanonicalBytes: utf8ToBytes(vector.certs.initiator_canonical_utf8),
    responderCertCanonicalBytes: utf8ToBytes(vector.certs.responder_canonical_utf8),
  });
  check(
    "initiator SK == responder SK",
    bytesToBase64Url(initOut.sk) === bytesToBase64Url(respOut.sk),
  );
  check(
    "initiator SK khớp frozen vector",
    bytesToBase64Url(initOut.sk) === exp.sk_b64url,
  );
  check("session id hai phía khớp", initOut.sessionId === respOut.sessionId);
  check("AD hai phía khớp", bytesToBase64Url(initOut.adX3dh) === bytesToBase64Url(respOut.adX3dh));

  // ── 5. degraded (no OPK) — SK khác, vẫn symmetric ─────────────────────
  const ekA2 = await generateX3dhEphemeral();
  const ekA2Pub = await exportPublicKeyJwk(ekA2.publicKey);
  const degInit = await x3dhInitiate({
    ourDakPrivateKey: dakA,
    ekPrivateKey: ekA2.privateKey,
    ekPublicJwk: ekA2Pub,
    bundle: { ...(fakeBundle as Record<string, unknown>), opk: null } as never,
    initiatorAccount: vector.accounts.initiator_account,
    initiatorDevice: vector.accounts.initiator_device,
    initiatorCertCanonicalBytes: utf8ToBytes(vector.certs.initiator_canonical_utf8),
    responderCertCanonicalBytes: utf8ToBytes(vector.certs.responder_canonical_utf8),
  });
  const degResp = await x3dhRespond({
    ourDakPrivateKey: dakB,
    ourSpkPrivateKey: spkB,
    ourOpkPrivateKey: null,
    initiatorDakPublicJwk: k.dak_a_pub,
    ekPublicJwk: ekA2Pub,
    spkId: vector.ids.spk_id,
    opkId: null,
    initiatorAccount: vector.accounts.initiator_account,
    initiatorDevice: vector.accounts.initiator_device,
    responderAccount: vector.accounts.responder_account,
    responderDevice: vector.accounts.responder_device,
    initiatorCertCanonicalBytes: utf8ToBytes(vector.certs.initiator_canonical_utf8),
    responderCertCanonicalBytes: utf8ToBytes(vector.certs.responder_canonical_utf8),
  });
  check(
    "degraded SK symmetric",
    bytesToBase64Url(degInit.sk) === bytesToBase64Url(degResp.sk),
  );
  check(
    "degraded SK khác full SK (DH4 ảnh hưởng)",
    bytesToBase64Url(degInit.sk) !== bytesToBase64Url(initOut.sk),
  );

  // ── 6. wrong key → SK mismatch (implicit reject) ──────────────────────
  const wrongKey = await generateIdentityKeyPair();
  const wrongResp = await x3dhRespond({
    ourDakPrivateKey: dakB,
    ourSpkPrivateKey: wrongKey.privateKey, // sai SPK private
    ourOpkPrivateKey: opkB,
    initiatorDakPublicJwk: k.dak_a_pub,
    ekPublicJwk: k.ek_a_pub,
    spkId: vector.ids.spk_id,
    opkId: vector.ids.opk_id,
    initiatorAccount: vector.accounts.initiator_account,
    initiatorDevice: vector.accounts.initiator_device,
    responderAccount: vector.accounts.responder_account,
    responderDevice: vector.accounts.responder_device,
    initiatorCertCanonicalBytes: utf8ToBytes(vector.certs.initiator_canonical_utf8),
    responderCertCanonicalBytes: utf8ToBytes(vector.certs.responder_canonical_utf8),
  });
  check(
    "wrong SPK private → SK mismatch",
    bytesToBase64Url(wrongResp.sk) !== bytesToBase64Url(initOut.sk),
  );

  // ── 7. session context role-order sensitivity ──────────────────────────
  const ctxA = canonicalSessionContext({
    initiatorAccount: "a",
    initiatorDevice: "b",
    responderAccount: "c",
    responderDevice: "d",
  });
  const ctxB = canonicalSessionContext({
    initiatorAccount: "c",
    initiatorDevice: "d",
    responderAccount: "a",
    responderDevice: "b",
  });
  check(
    "role swap → context khác (không merge được)",
    bytesToBase64Url(ctxA) !== bytesToBase64Url(ctxB),
  );

  // ── 8. simultaneous initiation resolution matrix ───────────────────────
  const t1 = {
    account: "11111111-1111-4111-8111-111111111111",
    device: "22222222-2222-4222-8222-222222222222",
    ekPublicJwk: k.ek_a_pub,
  };
  const t2 = {
    account: "33333333-3333-4333-8333-333333333333",
    device: "44444444-4444-4444-8444-444444444444",
    ekPublicJwk: vector.keys.dak_b_pub as IdentityPublicJwk,
  };
  check("tuple self-compare = 0", compareInitiationTuples(t1, t1) === 0);
  const fwd = compareInitiationTuples(t1, t2);
  const bwd = compareInitiationTuples(t2, t1);
  check("compare antisymmetric", fwd === -bwd && fwd !== 0);
  // Invariant chặt: hai phía phải converge về CÙNG một winner —
  // (A keep-outbound ∧ B adopt-incoming) hoặc ngược lại. Cả hai đều keep
  // hoặc cả hai đều adopt = permanent fork.
  const resA = resolveSimultaneousInitiation({ outbound: t1, incoming: t2 });
  const resB = resolveSimultaneousInitiation({ outbound: t2, incoming: t1 });
  const converged =
    (resA === "keep-outbound" && resB === "adopt-incoming") ||
    (resA === "adopt-incoming" && resB === "keep-outbound");
  check("resolution hai phía converge cùng winner", converged);
  check(
    "same tuple → same-session",
    resolveSimultaneousInitiation({ outbound: t1, incoming: t1 }) === "same-session",
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error("smoke crashed:", e);
  process.exit(1);
});
