import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import {
  publicKeyFingerprint,
  type IdentityPublicJwk,
} from "../../lib/crypto/identity";
import {
  assertPeerSendTrusted,
  reducePeerKeyPin,
} from "../../lib/crypto/peer-pin";
import {
  buildMessageAudienceCanonical,
  getMessageAudienceSnapshot,
  hashMessageAudienceCanonical,
} from "../../lib/crypto/sender-key";

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { value: webcrypto });
}
if (typeof globalThis.CryptoKey === "undefined") {
  Object.defineProperty(globalThis, "CryptoKey", { value: webcrypto.CryptoKey });
}

const CONV = "00000000-0000-4000-8000-000000000001";
const OWNER = "00000000-0000-4000-8000-000000000002";
const MEMBER = "00000000-0000-4000-8000-000000000003";
const PARENT = "00000000-0000-4000-8000-000000000004";
const OTHER = "00000000-0000-4000-8000-000000000005";
const A = "A".repeat(43);
const B = "B".repeat(43);
const C = "C".repeat(43);
const D = "D".repeat(43);
const E = "E".repeat(43);
const GOLDEN_HASH =
  "0abe613e1ec8e1ecdda68fececd2231b8f741241b850183c352bcc6b399c2ae6";

function jwk(x: string, y: string): IdentityPublicJwk {
  return { kty: "EC", crv: "P-256", x, y };
}

function goldenProfiles() {
  return [
    { id: OWNER, identity_public_key: jwk(A, A) },
    { id: MEMBER, identity_public_key: null },
    { id: PARENT, identity_public_key: jwk(B, C) },
  ];
}

const GOLDEN_CANONICAL = [
  "PCAUD01",
  `conv=${CONV}`,
  `owner=${OWNER}`,
  "sender_key_version=2",
  `members=${OWNER},${MEMBER}`,
  `parents=${PARENT}`,
  `keys=${OWNER}:P-256.${A}.${A},${MEMBER}:missing-key,${PARENT}:P-256.${B}.${C}`,
].join("\n");

const goldenArgs = {
  convId: CONV,
  ownerUid: OWNER,
  keyVersion: 2,
  memberIds: [OWNER, MEMBER],
  parentIds: [PARENT],
  profiles: goldenProfiles(),
};

let checks = 0;
async function check(
  name: string,
  run: () => void | Promise<void>,
): Promise<void> {
  await run();
  checks += 1;
  console.log(`ok ${checks} — ${name}`);
}

async function main(): Promise<void> {
  await check("PCAUD01 golden canonical + SHA-256, no trailing newline", async () => {
    const canonical = buildMessageAudienceCanonical(goldenArgs);
    assert.equal(canonical, GOLDEN_CANONICAL);
    assert.equal(canonical.endsWith("\n"), false);
    const fingerprint = await hashMessageAudienceCanonical(canonical);
    assert.equal(fingerprint, GOLDEN_HASH);
    assert.match(fingerprint, /^[0-9a-f]{64}$/);
  });

  await check("UUID lowercase/sort/dedupe and JWK property order are stable", () => {
    const reordered = buildMessageAudienceCanonical({
      ...goldenArgs,
      convId: CONV.toUpperCase(),
      ownerUid: OWNER.toUpperCase(),
      memberIds: [MEMBER.toUpperCase(), OWNER, MEMBER, OWNER],
      parentIds: [PARENT.toUpperCase(), PARENT],
      profiles: [
        { id: PARENT, identity_public_key: { y: C, x: B, crv: "P-256" } },
        { id: MEMBER, identity_public_key: null },
        { id: OWNER, identity_public_key: { crv: "P-256", y: A, x: A } },
      ],
    });
    assert.equal(reordered, GOLDEN_CANONICAL);
  });

  await check("missing key/profile and member-parent overlap follow contract", () => {
    const canonical = buildMessageAudienceCanonical({
      ...goldenArgs,
      memberIds: [OWNER, MEMBER, PARENT, PARENT],
      parentIds: [PARENT, OTHER, PARENT],
      profiles: [
        { id: OWNER, identity_public_key: null },
        { id: PARENT, identity_public_key: jwk(B, C) },
        { id: OTHER, identity_public_key: jwk(D, E) },
      ],
    });
    assert.ok(canonical.includes(`${OWNER}:missing-key`));
    assert.ok(canonical.includes(`${MEMBER}:missing-profile`));
    assert.equal(canonical.split(`${PARENT}:P-256.`).length - 1, 1);
    assert.ok(canonical.includes(`members=${OWNER},${MEMBER},${PARENT}`));
    assert.ok(canonical.includes(`parents=${PARENT},${OTHER}`));
  });

  await check("sender key version is bound into canonical bytes and hash", async () => {
    const changed = buildMessageAudienceCanonical({ ...goldenArgs, keyVersion: 3 });
    assert.ok(changed.includes("sender_key_version=3"));
    assert.notEqual(changed, GOLDEN_CANONICAL);
    assert.notEqual(await hashMessageAudienceCanonical(changed), GOLDEN_HASH);
    for (const keyVersion of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() =>
        buildMessageAudienceCanonical({ ...goldenArgs, keyVersion }),
      );
    }
  });

  await check("invalid crv/base64url/padding/coordinate length throw", () => {
    const invalidKeys: JsonWebKey[] = [
      { ...jwk(A, A), crv: "P-384" },
      jwk(`${A.slice(0, 42)}=`, A),
      jwk(A.slice(0, 42), A),
      jwk(`/${A.slice(1)}`, A),
      jwk(A, `${A}A`),
      {},
    ];
    for (const identity_public_key of invalidKeys) {
      assert.throws(
        () =>
          buildMessageAudienceCanonical({
            ...goldenArgs,
            profiles: [
              { id: OWNER, identity_public_key },
              { id: MEMBER, identity_public_key: null },
              { id: PARENT, identity_public_key: jwk(B, C) },
            ],
          }),
        (error) =>
          (error as { code?: string }).code === "invalid_identity_public_key",
      );
    }
  });

  await check("published self row, not an external in-memory key, is fingerprinted", async () => {
    const changed = buildMessageAudienceCanonical({
      ...goldenArgs,
      profiles: [
        { id: OWNER, identity_public_key: jwk(D, E) },
        { id: MEMBER, identity_public_key: null },
        { id: PARENT, identity_public_key: jwk(B, C) },
      ],
    });
    assert.ok(changed.includes(`${OWNER}:P-256.${D}.${E}`));
    assert.ok(!changed.includes(`${OWNER}:P-256.${A}.${A}`));
    assert.notEqual(await hashMessageAudienceCanonical(changed), GOLDEN_HASH);
  });

  await check("late enroll keeps missing-key state and changes it after publication", async () => {
    const enrolled = buildMessageAudienceCanonical({
      ...goldenArgs,
      profiles: [
        { id: OWNER, identity_public_key: jwk(A, A) },
        { id: MEMBER, identity_public_key: jwk(D, E) },
        { id: PARENT, identity_public_key: jwk(B, C) },
      ],
    });
    assert.ok(GOLDEN_CANONICAL.includes(`${MEMBER}:missing-key`));
    assert.ok(enrolled.includes(`${MEMBER}:P-256.${D}.${E}`));
    assert.notEqual(await hashMessageAudienceCanonical(enrolled), GOLDEN_HASH);
  });

  await check("TOFU changed key remains blocked and changes expected fingerprint", async () => {
    const oldJwk = jwk(B, C);
    const newJwk = jwk(D, E);
    const firstSeen = reducePeerKeyPin({
      existing: null,
      ownerUid: OWNER,
      peerId: PARENT,
      publicKey: oldJwk,
      fingerprint: await publicKeyFingerprint(oldJwk),
      now: 100,
    });
    assertPeerSendTrusted(firstSeen);
    const changed = reducePeerKeyPin({
      existing: firstSeen,
      ownerUid: OWNER,
      peerId: PARENT,
      publicKey: newJwk,
      fingerprint: await publicKeyFingerprint(newJwk),
      now: 200,
    });
    assert.equal(changed.status, "changed");
    assert.throws(
      () => assertPeerSendTrusted(changed),
      (error) => (error as { code?: string }).code === "peer_key_changed",
    );
    const changedCanonical = buildMessageAudienceCanonical({
      ...goldenArgs,
      profiles: [
        { id: OWNER, identity_public_key: jwk(A, A) },
        { id: MEMBER, identity_public_key: null },
        { id: PARENT, identity_public_key: newJwk },
      ],
    });
    assert.notEqual(
      await hashMessageAudienceCanonical(changedCanonical),
      GOLDEN_HASH,
    );
  });

  await check("additive server snapshot API keeps the requested 3-argument signature", () => {
    assert.equal(typeof getMessageAudienceSnapshot, "function");
    assert.equal(getMessageAudienceSnapshot.length, 3);
  });

  console.log(`W5 audience fingerprint: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
