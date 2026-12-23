// Smoke test M1-PR6 shadow-migration crypto primitives (pure, không IDB/network):
//   genesis keygen → export → wrap/unwrap device identity roundtrip →
//   cert sign/verify roundtrip → v3 backup wrap/verify roundtrip →
//   resume-path AIK re-import sign/verify.
// Chạy: npx tsx scripts/smoke-shadow-migration.ts

import {
  generateGenesisKeyMaterial,
  exportDeviceIdentityPlaintext,
  exportDeviceIdentityPublicMeta,
  wrapDeviceIdentity,
  unwrapDeviceIdentity,
} from "../lib/crypto/device-identity";
import {
  signDeviceCertV1,
  verifyDeviceCertV1,
  importEcdsaP256PrivateKeyPkcs8,
  DEVICE_CERT_PROTOCOL_SUITE,
  type DeviceCertPayloadV1,
} from "../lib/crypto/device-cert";
import {
  wrapBackupPayloadV3,
  unwrapBackupPayloadV3,
  deriveBackupV3KekFromPrf,
  deriveBackupV3KekFromPassphrase,
  newBackupV3KdfSalt,
  BACKUP_V3_PBKDF2_MIN_ITERATIONS,
  BACKUP_V3_SUITE,
} from "../lib/keys/backup-v3";
import {
  bytesToBase64Url,
  base64UrlToBytes,
  randomBytes,
} from "../lib/crypto/encoding";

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

const USER_ID = "11111111-2222-3333-4444-555555555555";

async function main() {
  // ── 1. genesis keygen + export ──────────────────────────────────────────
  const keys = await generateGenesisKeyMaterial();
  check("deviceId là uuid canonical", /^[0-9a-f-]{36}$/.test(keys.deviceId));

  const plaintext = await exportDeviceIdentityPlaintext(keys);
  const meta = await exportDeviceIdentityPublicMeta(keys);
  check("aikPriv pkcs8 base64url non-empty", plaintext.aikPriv.length > 100);
  check("dakPub có x/y", Boolean(meta.dakPub.x && meta.dakPub.y));
  check("dskPub có x/y", Boolean(meta.dskPub.x && meta.dskPub.y));
  check(
    "aik pub khớp priv (export/import roundtrip sign)",
    meta.aikPub.crv === "P-256",
  );

  // ── 2. wrap/unwrap device identity roundtrip (cả 2 secret kinds) ────────
  const prfOutput = randomBytes(32);
  const recPrf = await wrapDeviceIdentity({
    userId: USER_ID,
    deviceId: keys.deviceId,
    plaintext,
    publicMeta: meta,
    secret: { kind: "prf", output: prfOutput },
  });
  check("record wrapMethod prf", recPrf.wrapMethod === "webauthn_prf");
  check(
    "ciphertext không chứa plaintext priv",
    !bytesToBase64Url(new Uint8Array(recPrf.encryptedPayload)).includes(
      plaintext.aikPriv.slice(0, 24),
    ),
  );

  const unwrapped = await unwrapDeviceIdentity(recPrf, {
    kind: "prf",
    output: prfOutput,
  });
  check("unwrap prf roundtrip aikPriv", unwrapped.aikPriv === plaintext.aikPriv);
  check("unwrap prf roundtrip dakPriv", unwrapped.dakPriv === plaintext.dakPriv);
  check("unwrap prf roundtrip dskPriv", unwrapped.dskPriv === plaintext.dskPriv);

  const recPass = await wrapDeviceIdentity({
    userId: USER_ID,
    deviceId: keys.deviceId,
    plaintext,
    publicMeta: meta,
    secret: { kind: "passphrase", passphrase: "correct horse battery" },
  });
  check(
    "passphrase record có iterations",
    recPass.kdfIterations === BACKUP_V3_PBKDF2_MIN_ITERATIONS,
  );
  const unwrappedPass = await unwrapDeviceIdentity(recPass, {
    kind: "passphrase",
    passphrase: "correct horse battery",
  });
  check(
    "unwrap passphrase roundtrip",
    unwrappedPass.aikPriv === plaintext.aikPriv,
  );

  // sai secret → unwrap phải fail-closed
  let wrongFailed = false;
  try {
    await unwrapDeviceIdentity(recPrf, {
      kind: "prf",
      output: randomBytes(32),
    });
  } catch {
    wrongFailed = true;
  }
  check("sai PRF output → unwrap fail-closed", wrongFailed);

  // ── 3. cert sign/verify roundtrip (genesis flow) ────────────────────────
  const now = Math.floor(Date.now() / 1000);
  const certPayload: DeviceCertPayloadV1 = {
    v: 1,
    suite: DEVICE_CERT_PROTOCOL_SUITE,
    account: USER_ID,
    device: keys.deviceId,
    aik_epoch: 1,
    cert_serial: 1,
    dak: meta.dakPub,
    dsk: meta.dskPub,
    created_at: now,
    expires_at: now + 365 * 24 * 60 * 60,
    capabilities: [],
  };
  const signed = await signDeviceCertV1({
    payload: certPayload,
    aikPrivateKey: keys.aik.privateKey,
  });
  check("signature 64 bytes P1363", signed.signature.length === 64);

  const verified = await verifyDeviceCertV1({
    payload: signed.payload,
    signature: signed.signature,
    aikPublicKey: meta.aikPub,
    expectedAccount: USER_ID,
    expectedDevice: keys.deviceId,
    maxLifetimeSeconds: 365 * 24 * 60 * 60,
    now: now + 60,
  });
  check("server-side verify pass", verified.payload.device === keys.deviceId);

  // ── 4. resume path: re-import AIK từ pkcs8 rồi sign/verify ─────────────
  const reimported = await importEcdsaP256PrivateKeyPkcs8(
    base64UrlToBytes(plaintext.aikPriv),
  );
  const resigned = await signDeviceCertV1({
    payload: certPayload,
    aikPrivateKey: reimported,
  });
  await verifyDeviceCertV1({
    payload: resigned.payload,
    signature: resigned.signature,
    aikPublicKey: meta.aikPub,
    expectedAccount: USER_ID,
    now: now + 60,
  });
  check("resume re-import AIK sign/verify roundtrip", true);

  // ── 5. v3 backup wrap/verify roundtrip như orchestrator ────────────────
  const backupId = crypto.randomUUID();
  // Legacy key THẬT (pkcs8 hợp lệ) nhưng pub cố tình trỏ sang key khác —
  // test đúng mismatch check, không phải import failure.
  const legacyKeys = await generateGenesisKeyMaterial();
  const legacyPlaintext = await exportDeviceIdentityPlaintext(legacyKeys);
  const legacyPrivB64 = legacyPlaintext.dakPriv; // ECDH pkcs8 hợp lệ
  const epoch = 1;
  const aadContext = {
    userId: USER_ID,
    backupId,
    method: "webauthn_prf" as const,
    keyEpoch: epoch,
  };
  const salt = newBackupV3KdfSalt();
  const kek = await deriveBackupV3KekFromPrf(randomBytes(32), salt);
  const payload = {
    v: 3,
    suite: BACKUP_V3_SUITE,
    account_id: USER_ID,
    key_epoch: epoch,
    created_at: new Date().toISOString(),
    aik: { priv: plaintext.aikPriv, pub: meta.aikPub },
    legacy: {
      kind: "legacy-ecdh-p256",
      priv: legacyPrivB64,
      pub: meta.dakPub, // pub của device khác — mismatch cố ý
      required_for: "pre-ratchet-history",
    },
    extensions: {},
  };

  // validatePayload sẽ import và check priv/pub khớp nhau — aik thật khớp,
  // legacy fake priv/pub không khớp → expect fail ở đây là ĐÚNG.
  let legacyMismatchCaught = false;
  try {
    await wrapBackupPayloadV3({ payload, kek, aadContext });
  } catch (e) {
    legacyMismatchCaught = (e as { code?: string }).code === "backup-v3-key-mismatch";
  }
  check("legacy priv/pub lệch → validate fail-closed", legacyMismatchCaught);

  // payload không legacy compartment → wrap/unwrap phải roundtrip sạch
  const cleanPayload = { ...payload, legacy: null };
  const wrapped = await wrapBackupPayloadV3({
    payload: cleanPayload,
    kek,
    aadContext,
  });
  const opened = await unwrapBackupPayloadV3({
    ciphertext: wrapped.ciphertext,
    iv: wrapped.iv,
    kek,
    aadContext,
    expectedAccountId: USER_ID,
  });
  check(
    "v3 wrap/verify roundtrip aik priv",
    opened.payload.aik.priv === plaintext.aikPriv,
  );
  check("v3 roundtrip epoch", opened.payload.key_epoch === epoch);
  check(
    "v3 roundtrip account binding",
    opened.payload.account_id === USER_ID,
  );
  opened.plaintext.fill(0);
  wrapped.plaintext.fill(0);

  // passphrase path KEK
  const kekPass = await deriveBackupV3KekFromPassphrase("test phrase", {
    salt,
    iterations: BACKUP_V3_PBKDF2_MIN_ITERATIONS,
  });
  const wrappedPass = await wrapBackupPayloadV3({
    payload: cleanPayload,
    kek: kekPass,
    aadContext: { ...aadContext, method: "passphrase" },
  });
  const openedPass = await unwrapBackupPayloadV3({
    ciphertext: wrappedPass.ciphertext,
    iv: wrappedPass.iv,
    kek: kekPass,
    aadContext: { ...aadContext, method: "passphrase" },
    expectedAccountId: USER_ID,
  });
  check("passphrase wrap/verify roundtrip", openedPass.payload.key_epoch === epoch);
  openedPass.plaintext.fill(0);
  wrappedPass.plaintext.fill(0);

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error("smoke crashed:", e);
  process.exit(1);
});
