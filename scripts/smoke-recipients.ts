// Smoke test recipients resolution (M3-PR2).
// Golden fingerprints sinh từ SQL thật (PGlite, migration 0064) — cross-impl
// byte-exactness: client TS phải produce canonical/fingerprint giống hệt server.
// Chạy: npx tsx scripts/smoke-recipients.ts
import webcrypto from "node:crypto";
import {
  resolveRecipientsV3,
  resolveRecipientDeviceIds,
  buildAudienceCanonicalV3,
  buildDestinationCanonicalV3,
  audienceFingerprintV3,
  destinationFingerprintV3,
  RecipientsError,
  type RecipientResolutionInput,
} from "../lib/crypto/recipients";

if (!globalThis.crypto?.subtle) {
  (globalThis as { crypto?: unknown }).crypto = webcrypto;
}

let passed = 0;
let failed = 0;

function ok(cond: boolean, name: string): void {
  if (cond) {
    passed++;
    console.log(`  ok ${name}`);
  } else {
    failed++;
    console.error(`  FAIL ${name}`);
  }
}

async function throwsInputInvalid(
  fn: () => unknown,
  name: string,
): Promise<void> {
  try {
    fn();
  } catch (error) {
    const actual =
      error instanceof RecipientsError
        ? error.code
        : `other:${(error as Error).message}`;
    ok(actual === "recipients-input-invalid", `${name} (nhan ${actual})`);
    return;
  }
  failed++;
  console.error(`  FAIL ${name} (mong throw, khong throw)`);
}

// Fixture mirror QA m3 + golden generator: u1 child sender, u2 member,
// u3 dad oversight, u4 outsider. b9 revoked.
const U1 = "67000000-0000-4000-8000-000000000001";
const U2 = "67000000-0000-4000-8000-000000000002";
const U3 = "67000000-0000-4000-8000-000000000003";
const U4 = "67000000-0000-4000-8000-000000000004";
const CONV = "67200000-0000-4000-8000-000000000001";
const DEV_A1 = "67300000-0000-4000-8000-0000000000a1";
const DEV_A2 = "67300000-0000-4000-8000-0000000000a2";
const DEV_B1 = "67300000-0000-4000-8000-0000000000b1";
const DEV_B9 = "67300000-0000-4000-8000-0000000000b9";
const DEV_C1 = "67300000-0000-4000-8000-0000000000c1";
const DEV_D1 = "67300000-0000-4000-8000-0000000000d1";

const GOLDEN_AUDIENCE_CANONICAL =
  "PCAUD02\n" +
  "conv=67200000-0000-4000-8000-000000000001\n" +
  "owner=67000000-0000-4000-8000-000000000001\n" +
  "members=67000000-0000-4000-8000-000000000001,67000000-0000-4000-8000-000000000002\n" +
  "parents=67000000-0000-4000-8000-000000000003";
const GOLDEN_AUDIENCE_FP =
  "c53357d920620dc6b7daaa631c74b5119a3d09f557ef1232e5d0d910cd202ff5";
const GOLDEN_DEST_CANONICAL =
  "PCDEST01\n" +
  "conv=67200000-0000-4000-8000-000000000001\n" +
  "sender_device=67300000-0000-4000-8000-0000000000a1\n" +
  "crypto_version=3\n" +
  "recipients=67300000-0000-4000-8000-0000000000a1,67300000-0000-4000-8000-0000000000a2,67300000-0000-4000-8000-0000000000b1,67300000-0000-4000-8000-0000000000c1\n" +
  "audience_users=67000000-0000-4000-8000-000000000001,67000000-0000-4000-8000-000000000002,67000000-0000-4000-8000-000000000003";
const GOLDEN_DEST_FP =
  "9739f338a5dac596ece0d489f5b6de68d6d93699913dd6b691b38ae38f14471e";

function childGroupInput(): RecipientResolutionInput {
  return {
    conversationId: CONV,
    ownerId: U1,
    senderDeviceId: DEV_A1,
    memberUserIds: [U1, U2],
    oversightParentUserIds: [U3],
    devices: [
      { deviceId: DEV_A1, userId: U1, status: "active" },
      { deviceId: DEV_A2, userId: U1, status: "active" },
      { deviceId: DEV_B1, userId: U2, status: "active" },
      { deviceId: DEV_B9, userId: U2, status: "revoked" },
      { deviceId: DEV_C1, userId: U3, status: "active" },
      { deviceId: DEV_D1, userId: U4, status: "active" },
    ],
  };
}

async function main(): Promise<void> {
  // ---------- 1. golden byte-exactness vs SQL thật ----------
  console.log("golden cross-impl byte-exactness:");
  const resolution = resolveRecipientsV3(childGroupInput());
  ok(
    resolution.audienceCanonical === GOLDEN_AUDIENCE_CANONICAL,
    "audience canonical byte-exact voi SQL",
  );
  ok(
    resolution.destinationCanonical === GOLDEN_DEST_CANONICAL,
    "destination canonical byte-exact voi SQL",
  );
  ok(
    (await audienceFingerprintV3(resolution.audienceCanonical)) ===
      GOLDEN_AUDIENCE_FP,
    "audience fingerprint khop SQL sha256",
  );
  ok(
    (await destinationFingerprintV3(resolution.destinationCanonical)) ===
      GOLDEN_DEST_FP,
    "destination fingerprint khop SQL sha256",
  );
  ok(
    resolution.recipientDeviceIds.join(",") ===
      [DEV_A1, DEV_A2, DEV_B1, DEV_C1].join(","),
    "recipient device set khop SQL (4 devices, sorted)",
  );
  ok(
    resolution.audienceUserIds.join(",") === [U1, U2, U3].join(","),
    "audience users = members + parent sorted",
  );

  // ---------- 2. matrix: revocation/exclusion ----------
  console.log("revocation/exclusion matrix:");
  ok(
    !resolution.recipientDeviceIds.includes(DEV_B9),
    "revoked device bi loai",
  );
  ok(
    !resolution.recipientDeviceIds.includes(DEV_D1),
    "device cua outsider (khong audience) bi loai du active",
  );
  const withSuspended = resolveRecipientDeviceIds({
    ...childGroupInput(),
    devices: [
      { deviceId: DEV_A1, userId: U1, status: "active" },
      { deviceId: DEV_B1, userId: U2, status: "suspended" },
    ],
  });
  ok(
    withSuspended.join(",") === DEV_A1,
    "suspended device bi loai (chi active)",
  );

  // ---------- 3. matrix: adult sender khong oversight ----------
  console.log("adult/parent matrix:");
  const adultInput: RecipientResolutionInput = {
    ...childGroupInput(),
    ownerId: U2,
    memberUserIds: [U1, U2],
    oversightParentUserIds: [], // U2 khong phai child
  };
  const adultResolution = resolveRecipientsV3(adultInput);
  ok(
    !adultResolution.recipientDeviceIds.includes(DEV_C1),
    "adult send: parent device KHONG trong recipient set",
  );
  ok(
    adultResolution.audienceUserIds.join(",") === [U1, U2].join(","),
    "adult send: audience chi members",
  );
  ok(
    adultResolution.parentUserIds.length === 0,
    "adult send: parents empty trong canonical",
  );

  // Parent copy khi CHILD la sender nhung parent cung la member — dedupe
  const parentMemberInput: RecipientResolutionInput = {
    ...childGroupInput(),
    memberUserIds: [U1, U2, U3], // U3 vua la member vua la parent
  };
  const parentMemberResolution = resolveRecipientsV3(parentMemberInput);
  ok(
    parentMemberResolution.audienceUserIds.filter((id) => id === U3).length ===
      1,
    "parent vua member vua oversight -> dedupe 1 lan trong audience",
  );

  // ---------- 4. own-device copies ----------
  console.log("own-device copy:");
  ok(
    resolution.recipientDeviceIds.includes(DEV_A1) &&
      resolution.recipientDeviceIds.includes(DEV_A2),
    "sender devices (ca chinh device dang gui) deu trong set — mirror SQL",
  );

  // ---------- 5. owner union ----------
  console.log("owner union:");
  const ownerMissing = resolveRecipientsV3({
    ...childGroupInput(),
    memberUserIds: [U2], // owner KHONG nam trong members rows
  });
  ok(
    ownerMissing.memberUserIds.includes(U1),
    "owner tu union vao members du khong co row",
  );
  ok(
    ownerMissing.recipientDeviceIds.includes(DEV_A1),
    "owner devices van trong recipient set",
  );

  // ---------- 6. case normalization ----------
  console.log("normalization:");
  const upperInput: RecipientResolutionInput = {
    ...childGroupInput(),
    memberUserIds: [U1.toUpperCase(), U2.toUpperCase()],
  };
  const upperResolution = resolveRecipientsV3(upperInput);
  ok(
    upperResolution.audienceCanonical === GOLDEN_AUDIENCE_CANONICAL,
    "uppercase input normalized -> canonical khong doi",
  );

  // ---------- 7. deterministic ----------
  console.log("deterministic:");
  const shuffled = resolveRecipientsV3({
    ...childGroupInput(),
    memberUserIds: [U2, U1],
    devices: [...childGroupInput().devices].reverse(),
  });
  ok(
    shuffled.destinationCanonical === resolution.destinationCanonical,
    "input order khong anh huong canonical",
  );

  // ---------- 8. invalid input ----------
  console.log("input validation:");
  await throwsInputInvalid(
    () =>
      buildAudienceCanonicalV3("not-a-uuid", U1, [U1], []),
    "conv khong uuid reject",
  );
  await throwsInputInvalid(
    () =>
      buildDestinationCanonicalV3(CONV, "bad", [DEV_A1], [U1]),
    "sender device khong uuid reject",
  );
  await throwsInputInvalid(
    () =>
      resolveRecipientsV3({ ...childGroupInput(), ownerId: "" }),
    "owner rong reject",
  );

  // ---------- 9. empty audience edge ----------
  console.log("edge cases:");
  const soloInput: RecipientResolutionInput = {
    conversationId: CONV,
    ownerId: U4,
    senderDeviceId: DEV_D1,
    memberUserIds: [],
    oversightParentUserIds: [],
    devices: [{ deviceId: DEV_D1, userId: U4, status: "active" }],
  };
  const solo = resolveRecipientsV3(soloInput);
  ok(
    solo.recipientDeviceIds.join(",") === DEV_D1,
    "solo conv: chi device cua minh",
  );
  ok(
    solo.destinationCanonical.includes("audience_users=" + U4),
    "solo conv: audience chi owner",
  );
  const noDevices = resolveRecipientsV3({
    ...soloInput,
    devices: [],
  });
  ok(
    noDevices.recipientDeviceIds.length === 0 &&
      noDevices.destinationCanonical.includes("recipients=\n"),
    "user khong device active -> recipients empty nhung canonical van valid",
  );

  console.log(`\n${passed}/${passed + failed} checks passed`);
  if (failed > 0) {
    console.error("FAILED");
    process.exit(1);
  }
  console.log("ALL PASSED");
}

main().catch((error) => {
  console.error("smoke-recipients fatal:", error);
  process.exit(1);
});
