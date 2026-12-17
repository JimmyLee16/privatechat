import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import {
  base64UrlToBytes,
  pgByteaToBytes,
  randomBytes,
} from "../../lib/crypto/encoding";
import { unwrapKey } from "../../lib/crypto/audience";
import {
  decryptMessage,
  encryptMessage,
  validateMessagePayload,
  type AADContext,
  type MessagePayload,
} from "../../lib/crypto/message";
import {
  exportPublicKeyJwk,
  generateIdentityKeyPair,
  publicKeyFingerprint,
  type IdentityPublicJwk,
} from "../../lib/crypto/identity";
import {
  approvePeerHistoryRecord,
  canBackfillWithPeerPin,
  canSendWithPeerPin,
  peerPinStorageKey,
  reducePeerKeyPin,
  verifyPeerPinRecord,
} from "../../lib/crypto/peer-pin";
import {
  assertRotationReadBack,
  audienceBackfillFingerprint,
  audienceDriftFingerprint,
  audienceKeyDriftFingerprint,
  partitionAudienceBackfillRows,
  shouldReplaceHistoryWraps,
  wrapSenderKeyForAudience,
} from "../../lib/crypto/sender-key";
import { assertIdentityReadBack } from "../../lib/crypto/identity-publisher";
import {
  db,
  ownedMetaKey,
  type PeerKeyPinRow,
} from "../../lib/db/index";
import { newestMonitorMessagePage } from "../../lib/hooks/use-monitor";

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { value: webcrypto });
}
if (typeof globalThis.CryptoKey === "undefined") {
  Object.defineProperty(globalThis, "CryptoKey", { value: webcrypto.CryptoKey });
}

let checks = 0;
async function check(name: string, run: () => void | Promise<void>): Promise<void> {
  await run();
  checks += 1;
  console.log(`ok ${checks} — ${name}`);
}

const CONTEXT: AADContext = {
  conv: "11111111-1111-4111-8111-111111111111",
  msg: "22222222-2222-4222-8222-222222222222",
  sender: "33333333-3333-4333-8333-333333333333",
  key_version: 7,
  type: "text",
};

async function aesKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    randomBytes(32) as BufferSource,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

async function publicJwk(): Promise<IdentityPublicJwk> {
  const pair = await generateIdentityKeyPair();
  return exportPublicKeyJwk(pair.publicKey);
}

async function main(): Promise<void> {
  const key = await aesKey();

  await check("legacy v1 decrypts without context", async () => {
    const encrypted = await encryptMessage(key, { text: "tin v1" });
    const plain = await decryptMessage(key, encrypted.ciphertext, encrypted.iv);
    assert.equal(plain.text, "tin v1");
  });

  await check("legacy v1 still decrypts when new callers supply AAD", async () => {
    const encrypted = await encryptMessage(key, { text: "legacy compatible" });
    const plain = await decryptMessage(
      key,
      encrypted.ciphertext,
      encrypted.iv,
      CONTEXT,
    );
    assert.equal(plain.text, "legacy compatible");
  });

  await check("v2 has an explicit wire marker and round-trips", async () => {
    const encrypted = await encryptMessage(key, { text: "tin v2" }, CONTEXT);
    const bytes = base64UrlToBytes(encrypted.ciphertext);
    assert.deepEqual([...bytes.subarray(0, 7)], [...Buffer.from("PCMSG02")]);
    const plain = await decryptMessage(
      key,
      encrypted.ciphertext,
      encrypted.iv,
      CONTEXT,
    );
    assert.equal(plain.text, "tin v2");
  });

  const v2 = await encryptMessage(key, { text: "authenticated" }, CONTEXT);

  await check("v2 without AAD is rejected, never downgraded to v1", async () => {
    await assert.rejects(
      decryptMessage(key, v2.ciphertext, v2.iv),
      /thiếu AAD context/,
    );
  });

  for (const [field, value] of [
    ["conv", "99999999-9999-4999-8999-999999999999"],
    ["msg", "99999999-9999-4999-8999-999999999998"],
    ["sender", "99999999-9999-4999-8999-999999999997"],
    ["key_version", 8],
    ["type", "system"],
  ] as const) {
    await check(`v2 rejects changed AAD metadata: ${field}`, async () => {
      await assert.rejects(
        decryptMessage(key, v2.ciphertext, v2.iv, {
          ...CONTEXT,
          [field]: value,
        }),
      );
    });
  }

  await check("replayed ciphertext under another message id is rejected", async () => {
    const first = await encryptMessage(key, { text: "original" }, CONTEXT);
    await assert.rejects(
      decryptMessage(key, first.ciphertext, first.iv, {
        ...CONTEXT,
        msg: "44444444-4444-4444-8444-444444444444",
      }),
    );
  });

  await check("invalid AAD key_version fails before encryption", async () => {
    await assert.rejects(
      encryptMessage(key, { text: "bad" }, { ...CONTEXT, key_version: 0 }),
      /AAD v2 context/,
    );
  });

  await check("payload {text:{}} fails schema after JSON.parse", async () => {
    const malformed = await encryptMessage(key, {
      text: {},
    } as unknown as MessagePayload);
    await assert.rejects(
      decryptMessage(key, malformed.ciphertext, malformed.iv),
      /message payload malformed/,
    );
  });

  await check("schema rejects non-object roots and malformed attachments", () => {
    assert.throws(() => validateMessagePayload(["not", "an", "object"]));
    assert.throws(() =>
      validateMessagePayload({ attachments: [{ path: {}, size: "large" }] }),
    );
    assert.throws(() => validateMessagePayload({ sticker: { pack: "x" } }));
  });

  await check("schema accepts normal rich payload without narrowing legacy data", () => {
    const payload = validateMessagePayload({
      text: "caption",
      reply_to: null,
      fwd: true,
      attachments: [
        {
          path: "conv/msg/file",
          fileKey: "key",
          iv: "iv",
          name: "a.jpg",
          size: 12,
          mime: "image/jpeg",
        },
      ],
      sys: { event: "rename", value: "Nhóm" },
      game: {
        event: "score",
        type: "caro3",
        name: "Caro",
        emoji: "⭕",
        score: 10,
      },
    });
    assert.equal(payload.text, "caption");
  });

  const jwkA = await publicJwk();
  const jwkB = await publicJwk();
  const jwkC = await publicJwk();
  const [fpA, fpB, fpC] = await Promise.all([
    publicKeyFingerprint(jwkA),
    publicKeyFingerprint(jwkB),
    publicKeyFingerprint(jwkC),
  ]);

  const firstSeen = reducePeerKeyPin({
    existing: null,
    ownerUid: "owner-a",
    peerId: "peer-b",
    publicKey: jwkA,
    fingerprint: fpA,
    now: 100,
  });

  await check("TOFU first-seen pins unverified and permits send, not history", () => {
    assert.equal(firstSeen.status, "unverified");
    assert.equal(canSendWithPeerPin(firstSeen), true);
    assert.equal(canBackfillWithPeerPin(firstSeen, "conv-1"), false);
    assert.throws(() => approvePeerHistoryRecord(firstSeen, "conv-1"));
  });

  const verifiedA = verifyPeerPinRecord(firstSeen, fpA, 200);
  const approvedA = approvePeerHistoryRecord(verifiedA, "conv-1", 300);

  await check("verified + explicit approval are both required for backfill", () => {
    assert.equal(canBackfillWithPeerPin(verifiedA, "conv-1"), false);
    assert.equal(canBackfillWithPeerPin(approvedA, "conv-1"), true);
    assert.equal(canBackfillWithPeerPin(approvedA, "conv-2"), false);
  });

  const changed = reducePeerKeyPin({
    existing: approvedA,
    ownerUid: "owner-a",
    peerId: "peer-b",
    publicKey: jwkB,
    fingerprint: fpB,
    now: 400,
  });

  await check("changed key blocks send/history and clears prior approval", () => {
    assert.equal(changed.status, "changed");
    assert.equal(changed.previous_fingerprint, fpA);
    assert.equal(changed.history_approved_at, null);
    assert.equal(canSendWithPeerPin(changed), false);
    assert.equal(canBackfillWithPeerPin(changed, "conv-1"), false);
  });

  await check("key churn cannot silently replace the pending changed candidate", () => {
    const churned = reducePeerKeyPin({
      existing: changed,
      ownerUid: "owner-a",
      peerId: "peer-b",
      publicKey: jwkC,
      fingerprint: fpC,
      now: 500,
    });
    assert.equal(churned.fingerprint, fpB);
    assert.equal(churned.status, "changed");
    assert.throws(() => verifyPeerPinRecord(churned, fpC));
  });

  const verifiedB = verifyPeerPinRecord(changed, fpB, 600);
  const approvedB = approvePeerHistoryRecord(verifiedB, "conv-1", 650);
  await check("explicit changed-key verification reopens send but not history", () => {
    assert.equal(canSendWithPeerPin(verifiedB), true);
    assert.equal(canBackfillWithPeerPin(verifiedB, "conv-1"), false);
    assert.equal(canBackfillWithPeerPin(approvedB, "conv-1"), true);
  });

  await check("only a re-approved key transition selects REPLACE, unchanged keys stay insert-only", () => {
    assert.equal(shouldReplaceHistoryWraps(approvedA), false);
    assert.equal(shouldReplaceHistoryWraps(verifiedB), false);
    assert.equal(shouldReplaceHistoryWraps(approvedB), true);
  });

  await check("pins are account-namespaced", () => {
    assert.notEqual(
      peerPinStorageKey("owner-a", "peer-b"),
      peerPinStorageKey("owner-b", "peer-b"),
    );
    assert.equal(db.verno, 4);
    assert.ok(db.peer_key_pins);
  });

  await check("member fingerprint is deterministic", () => {
    assert.equal(
      audienceDriftFingerprint(["b", "a"], ["p"]),
      audienceDriftFingerprint(["a", "b"], ["p"]),
    );
  });

  await check("parent add/remove changes drift even when members are identical", () => {
    const before = audienceDriftFingerprint(["a", "b"], ["dad"]);
    const added = audienceDriftFingerprint(["a", "b"], ["dad", "mom"]);
    const removed = audienceDriftFingerprint(["a", "b"], []);
    assert.notEqual(before, added);
    assert.notEqual(before, removed);
  });

  await check("verified peer-key change changes the rotation fingerprint", async () => {
    const before = await audienceKeyDriftFingerprint([
      { userId: "peer-b", publicKey: jwkA },
    ]);
    const after = await audienceKeyDriftFingerprint([
      { userId: "peer-b", publicKey: jwkB },
    ]);
    assert.notEqual(before, after);
  });

  const conflictOwner = await generateIdentityKeyPair();
  const conflictPeer = await generateIdentityKeyPair();
  const conflictOwnerJwk = await exportPublicKeyJwk(conflictOwner.publicKey);
  const conflictAudience = [
    { userId: "owner-a", publicKey: conflictOwner.publicKey },
    { userId: "peer-b", publicKey: conflictPeer.publicKey },
  ];
  const conflictRaw = randomBytes(32);
  const conflictRows = await wrapSenderKeyForAudience({
    convId: "conv-conflict",
    ownerId: "owner-a",
    ownerPrivateKey: conflictOwner.privateKey,
    senderKey: conflictRaw,
    audience: conflictAudience,
    keyVersion: 4,
  });

  await check("rotation conflict read-back verifies every required wrap plus self unwrap", async () => {
    await assertRotationReadBack({
      convId: "conv-conflict",
      ownerId: "owner-a",
      ownerPrivateKey: conflictOwner.privateKey,
      keyVersion: 4,
      audience: conflictAudience,
      rows: conflictRows,
    });
  });

  await check("rotation conflict fails closed when RLS returns only self-row", async () => {
    await assert.rejects(
      assertRotationReadBack({
        convId: "conv-conflict",
        ownerId: "owner-a",
        ownerPrivateKey: conflictOwner.privateKey,
        keyVersion: 4,
        audience: conflictAudience,
        rows: conflictRows.filter((row) => row.audience_id === "owner-a"),
      }),
      (error) =>
        (error as { code?: string }).code === "rotation_readback_unverified",
    );
  });

  await check("self-only readback rejects hidden extra audience wraps", async () => {
    await assert.rejects(
      assertRotationReadBack({
        convId: "conv-conflict",
        ownerId: "owner-a",
        ownerPrivateKey: conflictOwner.privateKey,
        keyVersion: 4,
        audience: [{ userId: "owner-a", publicKey: conflictOwner.publicKey }],
        rows: conflictRows,
      }),
      (error) =>
        (error as { code?: string }).code === "rotation_readback_unverified",
    );
  });

  await check("rotation conflict rejects a wrap under a different sender key", async () => {
    const wrongPeerRows = await wrapSenderKeyForAudience({
      convId: "conv-conflict",
      ownerId: "owner-a",
      ownerPrivateKey: conflictOwner.privateKey,
      senderKey: randomBytes(32),
      audience: [conflictAudience[1]],
      keyVersion: 4,
    });
    const mixedRows = conflictRows.map((row) =>
      row.audience_id === "peer-b" ? wrongPeerRows[0] : row,
    );
    await assert.rejects(
      assertRotationReadBack({
        convId: "conv-conflict",
        ownerId: "owner-a",
        ownerPrivateKey: conflictOwner.privateKey,
        keyVersion: 4,
        audience: conflictAudience,
        rows: mixedRows,
      }),
      (error) =>
        (error as { code?: string }).code === "rotation_readback_unverified",
    );
  });

  await check("re-approved identity change writes replacement wraps decryptable by the new key", async () => {
    const replacementRows = await wrapSenderKeyForAudience({
      convId: "conv-1",
      ownerId: "owner-a",
      ownerPrivateKey: conflictOwner.privateKey,
      senderKey: conflictRaw,
      audience: [
        { userId: "peer-b", publicKey: conflictPeer.publicKey },
        { userId: "peer-c", publicKey: jwkC },
      ],
      keyVersion: 1,
    });
    const { insertRows, replaceRows } = partitionAudienceBackfillRows(
      replacementRows,
      new Set(["peer-b"]),
    );
    assert.deepEqual(replaceRows.map((row) => row.audience_id), ["peer-b"]);
    assert.deepEqual(insertRows.map((row) => row.audience_id), ["peer-c"]);
    const recovered = await unwrapKey(
      conflictPeer.privateKey,
      conflictOwnerJwk,
      pgByteaToBytes(replaceRows[0].wrapped_key),
      pgByteaToBytes(replaceRows[0].iv),
      "conv-1",
    );
    assert.deepEqual(recovered, conflictRaw);
  });

  await check("backfill completion changes when audience key or version changes", async () => {
    const base = {
      ownerUid: "owner-a",
      convId: "conv-1",
      keyVersions: [1, 2],
    };
    const before = await audienceBackfillFingerprint({
      ...base,
      audience: [{ userId: "peer-b", publicKey: jwkA }],
    });
    const changedKey = await audienceBackfillFingerprint({
      ...base,
      audience: [{ userId: "peer-b", publicKey: jwkB }],
    });
    const changedVersion = await audienceBackfillFingerprint({
      ...base,
      audience: [{ userId: "peer-b", publicKey: jwkA }],
      keyVersions: [1, 2, 3],
    });
    assert.notEqual(before, changedKey);
    assert.notEqual(before, changedVersion);
  });

  await check("backfill completion and storage keys are owner-isolated", async () => {
    const args = {
      convId: "conv-1",
      audience: [{ userId: "peer-b", publicKey: jwkA }],
      keyVersions: [1],
    };
    const ownerA = await audienceBackfillFingerprint({
      ...args,
      ownerUid: "owner-a",
    });
    const ownerB = await audienceBackfillFingerprint({
      ...args,
      ownerUid: "owner-b",
    });
    assert.notEqual(ownerA, ownerB);
    assert.notEqual(
      ownedMetaKey("owner-a", "audience_wrap:conv-1"),
      ownedMetaKey("owner-b", "audience_wrap:conv-1"),
    );
  });

  await check("monitor keeps the newest 500 messages and returns them ASC", () => {
    const rows = Array.from({ length: 501 }, (_, index) => ({
      id: String(index),
      created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    }));
    const page = newestMonitorMessagePage(rows);
    assert.equal(page.length, 500);
    assert.equal(page[0].id, "1");
    assert.equal(page[page.length - 1].id, "500");
    assert.equal(rows[0].id, "0"); // input không bị mutate
  });

  await check("publish read-back accepts matching fingerprint only", async () => {
    await assertIdentityReadBack(jwkA, jwkA);
    await assert.rejects(assertIdentityReadBack(jwkA, jwkB), /read-back mismatch/);
    await assert.rejects(assertIdentityReadBack(jwkA, null), /read-back missing/);
  });

  await check("rotation completion never falls back to global account meta", () => {
    const source = readFileSync(
      new URL("../../lib/crypto/sender-key.ts", import.meta.url),
      "utf8",
    );
    assert.ok(!source.includes("getMeta(`audience:${convId}`)"));
    const policy = readFileSync(
      new URL("../../supabase/migrations/0053_rls_performance_indexes.sql", import.meta.url),
      "utf8",
    );
    assert.ok(policy.includes("create policy cmk_select_owner"));
    assert.ok(policy.includes("owner_id = (select auth.uid())"));
  });

  // Type-only guard: reducer output remains the exact persisted public-pin row.
  const persistedPin: PeerKeyPinRow = firstSeen;
  assert.equal(persistedPin.public_key.x, jwkA.x);

  console.log(`W2-H crypto/trust: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
