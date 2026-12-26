// Smoke test M2-PR2 prekey crypto — sign/verify canonical input, keygen,
// vault wrap/unwrap, replenish policy. Pure crypto, không network/IDB.
// Chạy: npx tsx scripts/smoke-prekeys.ts

import {
  canonicalSpkSigningInput,
  signSpk,
  verifySpkSignature,
  generateSpk,
  generateOpkBatch,
  emptyPrekeyVault,
  wrapPrekeyVault,
  unwrapPrekeyVault,
  derivePrekeyVaultKek,
  evaluateReplenish,
  exportOpkPrivateEntries,
  SPK_SIGNATURE_DOMAIN,
  OPK_BATCH_SIZE,
  PrekeyError,
} from "../lib/crypto/prekeys";
import {
  generateEcdsaP256KeyPair,
  exportEcdsaP256PublicJwk,
} from "../lib/crypto/device-cert";
import { bytesToUtf8, randomBytes } from "../lib/crypto/encoding";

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

async function expectPrekeyError(
  name: string,
  code: string,
  fn: () => Promise<unknown>,
) {
  try {
    await fn();
    failed++;
    console.error(`FAIL  ${name} — không throw`);
  } catch (e) {
    if (e instanceof PrekeyError && e.code === code) {
      passed++;
      console.log(`  ok  ${name}`);
    } else {
      failed++;
      console.error(`FAIL  ${name} — mong ${code}, nhận`, (e as Error).message);
    }
  }
}

async function main() {
  const deviceId = crypto.randomUUID();
  const dsk = await generateEcdsaP256KeyPair({ extractable: false });
  const dskPub = await exportEcdsaP256PublicJwk(dsk.publicKey);
  const now = Math.floor(Date.now() / 1000);

  // ── 1. canonical input deterministic + domain separation ───────────────
  const spk = await generateSpk(undefined, now);
  const input1 = canonicalSpkSigningInput({
    deviceId,
    spkId: spk.spkId,
    spkPublicKey: spk.publicKey,
    validFromUnix: spk.validFromUnix,
    validUntilUnix: spk.validUntilUnix,
  });
  const input2 = canonicalSpkSigningInput({
    deviceId,
    spkId: spk.spkId,
    spkPublicKey: spk.publicKey,
    validFromUnix: spk.validFromUnix,
    validUntilUnix: spk.validUntilUnix,
  });
  check(
    "canonical input deterministic",
    Buffer.compare(Buffer.from(input1), Buffer.from(input2)) === 0,
  );
  check(
    "canonical input bắt đầu đúng domain + LF",
    bytesToUtf8(input1).startsWith(`${SPK_SIGNATURE_DOMAIN}\n`),
  );
  const inputOther = canonicalSpkSigningInput({
    deviceId,
    spkId: crypto.randomUUID(), // khác id
    spkPublicKey: spk.publicKey,
    validFromUnix: spk.validFromUnix,
    validUntilUnix: spk.validUntilUnix,
  });
  check(
    "spk_id khác → canonical input khác",
    Buffer.compare(Buffer.from(input1), Buffer.from(inputOther)) !== 0,
  );

  // ── 2. sign/verify roundtrip ───────────────────────────────────────────
  const sig = await signSpk({
    deviceId,
    spkId: spk.spkId,
    spkPublicKey: spk.publicKey,
    validFromUnix: spk.validFromUnix,
    validUntilUnix: spk.validUntilUnix,
    dskPrivateKey: dsk.privateKey,
  });
  check("signature 64 bytes P1363", sig.length === 64);

  await verifySpkSignature({
    deviceId,
    spkId: spk.spkId,
    spkPublicKey: spk.publicKey,
    validFromUnix: spk.validFromUnix,
    validUntilUnix: spk.validUntilUnix,
    signature: sig,
    dskPublicKey: dskPub,
    now,
  });
  check("verify roundtrip pass", true);

  // ── 3. negative: sai DSK / tampered fields / window / serial ───────────
  const evilDsk = await generateEcdsaP256KeyPair();
  await expectPrekeyError(
    "sai DSK → reject",
    "prekey-signature-invalid",
    () =>
      verifySpkSignature({
        deviceId,
        spkId: spk.spkId,
        spkPublicKey: spk.publicKey,
        validFromUnix: spk.validFromUnix,
        validUntilUnix: spk.validUntilUnix,
        signature: sig,
        dskPublicKey: evilDsk.publicKey,
        now,
      }),
  );
  await expectPrekeyError(
    "tampered valid_from → reject",
    "prekey-signature-invalid",
    () =>
      verifySpkSignature({
        deviceId,
        spkId: spk.spkId,
        spkPublicKey: spk.publicKey,
        validFromUnix: spk.validFromUnix + 1,
        validUntilUnix: spk.validUntilUnix,
        signature: sig,
        dskPublicKey: dskPub,
      }),
  );
  await expectPrekeyError(
    "expired SPK → reject",
    "prekey-expired",
    () =>
      verifySpkSignature({
        deviceId,
        spkId: spk.spkId,
        spkPublicKey: spk.publicKey,
        validFromUnix: spk.validFromUnix,
        validUntilUnix: spk.validUntilUnix,
        signature: sig,
        dskPublicKey: dskPub,
        now: spk.validUntilUnix + 1,
      }),
  );
  await expectPrekeyError(
    "not-yet-valid SPK → reject",
    "prekey-not-yet-valid",
    () =>
      verifySpkSignature({
        deviceId,
        spkId: spk.spkId,
        spkPublicKey: spk.publicKey,
        validFromUnix: spk.validFromUnix,
        validUntilUnix: spk.validUntilUnix,
        signature: sig,
        dskPublicKey: dskPub,
        now: spk.validFromUnix - 100,
      }),
  );
  await expectPrekeyError(
    "serial rollback → reject",
    "prekey-serial-rollback",
    () =>
      verifySpkSignature({
        deviceId,
        spkId: spk.spkId,
        spkPublicKey: spk.publicKey,
        validFromUnix: spk.validFromUnix,
        validUntilUnix: spk.validUntilUnix,
        signature: sig,
        dskPublicKey: dskPub,
        serial: 3,
        minimumSerial: 5,
      }),
  );

  // ── 4. OPK batch generation unique ─────────────────────────────────────
  const batch = await generateOpkBatch(10);
  const ids = new Set(batch.map((o) => o.opkId));
  const keys = new Set(batch.map((o) => o.publicKey.x));
  check("batch 10 unique ids", ids.size === 10);
  check("batch 10 unique keys", keys.size === 10);

  // ── 5. vault wrap/unwrap roundtrip + tamper ────────────────────────────
  const vault = emptyPrekeyVault();
  vault.spkSerial = 1;
  vault.spk[spk.spkId] = {
    priv: bytesToUtf8(randomBytes(8)), // placeholder content
    pub: spk.publicKey,
  };
  Object.assign(vault.opk, await exportOpkPrivateEntries(batch));
  const salt = randomBytes(32);
  const kek = await derivePrekeyVaultKek(
    { kind: "prf", output: randomBytes(32) },
    salt,
  );
  const wrapped = await wrapPrekeyVault(vault, kek);
  const unwrapped = await unwrapPrekeyVault(wrapped.ciphertext, wrapped.iv, kek);
  check("vault roundtrip spkSerial", unwrapped.spkSerial === 1);
  check(
    "vault roundtrip opk count",
    Object.keys(unwrapped.opk).length === 10,
  );
  check(
    "vault roundtrip opk id match",
    Object.keys(unwrapped.opk).sort().join() ===
      batch.map((o) => o.opkId).sort().join(),
  );

  const wrongKek = await derivePrekeyVaultKek(
    { kind: "prf", output: randomBytes(32) },
    salt,
  );
  let wrongKekFailed = false;
  try {
    await unwrapPrekeyVault(wrapped.ciphertext, wrapped.iv, wrongKek);
  } catch {
    wrongKekFailed = true;
  }
  check("sai vault KEK → unwrap fail-closed", wrongKekFailed);

  // ── 6. replenish policy ────────────────────────────────────────────────
  const empty = evaluateReplenish(0);
  const low = evaluateReplenish(5);
  const healthy = evaluateReplenish(50);
  check("empty → replenish", empty.shouldReplenish && empty.reason === "empty");
  check(
    "below threshold → replenish",
    low.shouldReplenish && low.reason === "below-threshold",
  );
  check(
    "healthy → không replenish",
    !healthy.shouldReplenish && healthy.reason === "healthy",
  );
  check(
    "batch size mặc định đúng",
    empty.targetBatchSize === OPK_BATCH_SIZE,
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error("smoke crashed:", e);
  process.exit(1);
});
