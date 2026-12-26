// Parent backfill smoke (M3-PR5 acceptance): pure validation + encrypted
// local-content store + full crypto roundtrip Alice(source) → Bob(target).
// Proves bounded planning, RPC upload shape/order, và proof quan trọng nhất:
// envelope do executeBackfillRequest sinh ra decrypt được bằng đúng receive
// pipeline v3 phía target. Chạy: npx tsx scripts/smoke-v3-backfill.ts
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import webcrypto from "node:crypto";

if (!globalThis.crypto?.subtle) {
  (globalThis as { crypto?: unknown }).crypto = webcrypto;
}
process.env.NEXT_PUBLIC_M3_V3_ENABLED = "1";
// getSupabase() lazy-create browser client trong Node test. RPC của client
// được patch trong-memory bên dưới — không có network Supabase thật.
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "smoke-anon-key";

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

const ALICE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const A1 = "a1111111-1111-4111-8111-111111111111";
const B1 = "b1111111-1111-4111-8111-111111111111";
const CONV = "c1111111-1111-4111-8111-111111111111";
const LOCAL_USER = "d1111111-1111-4111-8111-111111111111";
const LOCAL_NOKEY_USER = "d2222222-2222-4222-8222-222222222222";
const LOCAL_CONV = "c2222222-2222-4222-8222-222222222222";
const LOCAL_OTHER_CONV = "c3333333-3333-4333-8333-333333333333";
const REQ1 = "f1111111-1111-4111-8111-111111111111";
const REQ2 = "f2222222-2222-4222-8222-222222222222";
const REQ3 = "f3333333-3333-4333-8333-333333333333";
const REQ4 = "f4444444-4444-4444-8444-444444444444";
const REQ5 = "f5555555-5555-4555-8555-555555555555";
const REQ6 = "f6666666-6666-4666-8666-666666666666";
const BF_MSG1 = "e1111111-1111-4111-8111-111111111111";
const BF_MSG2 = "e2222222-2222-4222-8222-222222222222";
const NOW = Math.floor(Date.now() / 1000);

type BackfillRequest = import("../lib/crypto/backfill").BackfillRequest;
type CachedMessage = import("../lib/db").CachedMessage;

function bytesEq(a: Uint8Array | null, b: Uint8Array): boolean {
  return !!a && a.length === b.length && a.every((byte, i) => byte === b[i]);
}

function sameStrings(a: unknown[], b: string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

async function main() {
  const {
    generateIdentityKeyPair,
    exportPublicKeyJwk,
    exportPrivateKeyPkcs8,
  } = await import("../lib/crypto/identity");
  const {
    generateEcdsaP256KeyPair,
    signDeviceCertV1,
    encodeDeviceCertPayloadV1,
  } = await import("../lib/crypto/device-cert");
  type DeviceCertPayloadV1 =
    import("../lib/crypto/device-cert").DeviceCertPayloadV1;
  const { signSpk } = await import("../lib/crypto/prekeys");
  const { bytesToBase64Url, bytesToHex } = await import(
    "../lib/crypto/encoding"
  );
  const { wrapDeviceIdentity, saveDeviceIdentity } = await import(
    "../lib/crypto/device-identity"
  );
  const { loadDeviceRuntimeKeys } = await import("../lib/crypto/device-runtime");
  const { deriveLocalStateKey } = await import("../lib/crypto/local-state");
  const { cacheV3LocalStateKey } = await import("../lib/messages/v3-send");
  const { decryptV3Message } = await import("../lib/messages/v3-receive");
  const { executeBackfillRequest } = await import("../lib/messages/v3-backfill");
  const {
    initPrekeyVault,
    vaultStoreSpk,
    vaultStoreOpks,
  } = await import("../lib/crypto/prekey-vault-store");
  const {
    BACKFILL_MAX_WINDOW_MS,
    BackfillError,
    validateBackfillScope,
    validateBackfillParties,
    assertBackfillExecutable,
    planBackfillMessages,
  } = await import("../lib/crypto/backfill");
  const {
    deriveLocalContentKey,
    cacheLocalContentKey,
    clearLocalContentKeys,
    storeLocalContent,
    readLocalContent,
    iterateLocalContentScope,
    deleteLocalContent,
    contentStringToBytes,
  } = await import("../lib/crypto/local-content");
  const {
    buildDestinationCanonicalV3,
    destinationFingerprintV3,
  } = await import("../lib/crypto/recipients");
  const { getSupabase } = await import("../lib/realtime/channels");

  // ─────────────────────────────────────────────────────────────────────────
  // Phần A — pure validation (không IDB/fixtures)
  // ─────────────────────────────────────────────────────────────────────────
  console.log("V3BACKFILL/A — pure validation");

  function expectValid(fn: () => void, name: string): void {
    try {
      fn();
      ok(true, name);
    } catch (e) {
      ok(false, `${name} — unexpected ${(e as Error).message}`);
    }
  }

  function expectBackfillCode(
    fn: () => void,
    code: string,
    name: string,
  ): void {
    try {
      fn();
      ok(false, `${name} — không throw (expected ${code})`);
    } catch (e) {
      const got = e instanceof BackfillError ? e.code : `non-BackfillError: ${(e as Error).message}`;
      ok(got === code, `${name} (got ${got})`);
    }
  }

  const scopeStart = Date.parse("2026-01-01T00:00:00.000Z");
  const validScope = {
    maxCount: 10,
    sinceIso: iso(scopeStart),
    untilIso: iso(scopeStart + 24 * 60 * 60 * 1000),
  };

  // A1 — accept hợp lệ: count biên 1/200 và window đúng 90 ngày.
  expectValid(
    () => validateBackfillScope({ ...validScope, maxCount: 1 }),
    "A1a validateBackfillScope accept count=1",
  );
  expectValid(
    () => validateBackfillScope({ ...validScope, maxCount: 200 }),
    "A1b validateBackfillScope accept count=200",
  );
  expectValid(
    () =>
      validateBackfillScope({
        maxCount: 10,
        sinceIso: iso(scopeStart),
        untilIso: iso(scopeStart + BACKFILL_MAX_WINDOW_MS),
      }),
    "A1c validateBackfillScope accept window đúng 90d",
  );

  // A2 — count hard bounds + integer guard.
  expectBackfillCode(
    () => validateBackfillScope({ ...validScope, maxCount: 0 }),
    "backfill-count-out-of-range",
    "A2a reject count=0",
  );
  expectBackfillCode(
    () => validateBackfillScope({ ...validScope, maxCount: 201 }),
    "backfill-count-out-of-range",
    "A2b reject count=201",
  );
  expectBackfillCode(
    () => validateBackfillScope({ ...validScope, maxCount: 1.5 }),
    "backfill-count-out-of-range",
    "A2c reject count non-integer",
  );

  // A3 — window/timestamp validation.
  expectBackfillCode(
    () =>
      validateBackfillScope({
        maxCount: 10,
        sinceIso: iso(scopeStart + 1000),
        untilIso: iso(scopeStart),
      }),
    "backfill-window-inverted",
    "A3a reject since>until",
  );
  expectBackfillCode(
    () =>
      validateBackfillScope({
        maxCount: 10,
        sinceIso: iso(scopeStart),
        untilIso: iso(scopeStart),
      }),
    "backfill-window-inverted",
    "A3b reject since=until",
  );
  expectBackfillCode(
    () =>
      validateBackfillScope({
        maxCount: 10,
        sinceIso: iso(scopeStart),
        untilIso: iso(scopeStart + BACKFILL_MAX_WINDOW_MS + 1),
      }),
    "backfill-window-too-large",
    "A3c reject window 90d+1ms",
  );
  expectBackfillCode(
    () =>
      validateBackfillScope({
        maxCount: 10,
        sinceIso: "not-a-date",
        untilIso: iso(scopeStart + 1000),
      }),
    "backfill-timestamp-invalid",
    "A3d reject timestamp rác",
  );

  // A4 — target/source parties.
  expectValid(
    () => validateBackfillParties({ targetUserId: BOB, sourceUserId: ALICE }),
    "A4a validateBackfillParties accept target khác source",
  );
  expectBackfillCode(
    () => validateBackfillParties({ targetUserId: ALICE, sourceUserId: ALICE }),
    "backfill-self-target",
    "A4b reject target==source",
  );

  // A5 — deterministic plan: window inclusive, cap budget, stable ordering.
  const planSince = "2026-02-01T00:00:00.000Z";
  const planUntil = "2026-02-10T00:00:00.000Z";
  const planScope = { maxCount: 10, sinceIso: planSince, untilIso: planUntil };
  const entry = (messageId: string, createdAt: string) => ({ messageId, createdAt });
  const inSince = entry("00000000-0000-4000-8000-000000000101", planSince);
  const inMiddle = entry("00000000-0000-4000-8000-000000000102", "2026-02-05T00:00:00.000Z");
  const inUntil = entry("00000000-0000-4000-8000-000000000103", planUntil);
  const plannedWindow = planBackfillMessages({
    entries: [
      entry("00000000-0000-4000-8000-000000000099", "2026-01-31T23:59:59.999Z"),
      inUntil,
      entry("00000000-0000-4000-8000-000000000100", "2026-02-10T00:00:00.001Z"),
      inMiddle,
      inSince,
    ],
    scope: planScope,
    alreadyReencrypted: 0,
  });
  ok(
    sameStrings(
      plannedWindow.map((row) => row.messageId),
      [inSince.messageId, inMiddle.messageId, inUntil.messageId],
    ),
    "A5a plan filter window inclusive cả since lẫn until + ascending",
  );

  const capPlan = planBackfillMessages({
    entries: [
      entry("00000000-0000-4000-8000-000000000202", "2026-02-03T00:00:00.000Z"),
      entry("00000000-0000-4000-8000-000000000201", "2026-02-02T00:00:00.000Z"),
      entry("00000000-0000-4000-8000-000000000203", "2026-02-04T00:00:00.000Z"),
    ],
    scope: { ...planScope, maxCount: 3 },
    alreadyReencrypted: 2,
  });
  ok(
    capPlan.length === 1 &&
      capPlan[0]?.messageId === "00000000-0000-4000-8000-000000000201",
    "A5b plan cap đúng remaining budget maxCount-alreadyReencrypted",
  );

  const tiePlan = planBackfillMessages({
    entries: [
      entry("00000000-0000-4000-8000-000000000303", "2026-02-02T00:00:00.000Z"),
      entry("00000000-0000-4000-8000-000000000301", "2026-02-02T00:00:00.000Z"),
      entry("00000000-0000-4000-8000-000000000302", "2026-02-02T00:00:00.000Z"),
    ],
    scope: planScope,
    alreadyReencrypted: 0,
  });
  ok(
    sameStrings(
      tiePlan.map((row) => row.messageId),
      [
        "00000000-0000-4000-8000-000000000301",
        "00000000-0000-4000-8000-000000000302",
        "00000000-0000-4000-8000-000000000303",
      ],
    ),
    "A5c plan deterministic khi input xáo trộn + tie created_at sort theo messageId",
  );

  // A6 — executable guard.
  function executableFixture(
    overrides: Partial<BackfillRequest> = {},
  ): BackfillRequest {
    const now = Date.now();
    return {
      id: REQ1,
      conversation_id: CONV,
      target_user_id: BOB,
      source_user_id: ALICE,
      status: "approved",
      max_count: 10,
      since_ts: validScope.sinceIso,
      until_ts: validScope.untilIso,
      created_at: iso(now - 60_000),
      expires_at: iso(now + 60_000),
      decided_at: iso(now - 30_000),
      decided_by_device_id: A1,
      completed_at: null,
      messages_reencrypted: 0,
      ...overrides,
    };
  }

  expectBackfillCode(
    () => assertBackfillExecutable(executableFixture(), BOB),
    "backfill-not-source",
    "A6a caller khác source reject",
  );
  for (const status of ["pending", "denied", "completed", "expired"] as const) {
    expectBackfillCode(
      () => assertBackfillExecutable(executableFixture({ status }), ALICE),
      "backfill-request-inactive",
      `A6b status ${status} reject inactive`,
    );
  }
  expectBackfillCode(
    () =>
      assertBackfillExecutable(
        executableFixture({ expires_at: iso(Date.now() - 1) }),
        ALICE,
      ),
    "backfill-request-expired",
    "A6c approved nhưng expires_at quá khứ reject expired",
  );
  expectBackfillCode(
    () =>
      assertBackfillExecutable(
        executableFixture({ max_count: 2, messages_reencrypted: 2 }),
        ALICE,
      ),
    "backfill-bound-reached",
    "A6d messages_reencrypted>=max_count reject bound",
  );
  expectValid(
    () => assertBackfillExecutable(executableFixture(), ALICE),
    "A6e approved hợp lệ executable",
  );

  // ─────────────────────────────────────────────────────────────────────────
  // Phần B — encrypted local content store (một IDB namespace đơn)
  // ─────────────────────────────────────────────────────────────────────────
  console.log("V3BACKFILL/B — encrypted local content store");
  const idbLocal = new IDBFactory();
  (globalThis as { indexedDB?: unknown }).indexedDB = idbLocal;

  const localPrf = crypto.getRandomValues(new Uint8Array(32));
  const localContentKey = await deriveLocalContentKey(localPrf);
  cacheLocalContentKey(LOCAL_USER, localContentKey);

  const lcMsg1 = "10000000-0000-4000-8000-000000000001";
  const lcMsg2 = "10000000-0000-4000-8000-000000000002";
  const lcMsg3 = "10000000-0000-4000-8000-000000000003";
  const lcBefore = "10000000-0000-4000-8000-000000000000";
  const lcAfter = "10000000-0000-4000-8000-000000000004";
  const lcOtherConv = "10000000-0000-4000-8000-000000000005";
  const lcDelete = "10000000-0000-4000-8000-000000000006";
  const lcNoKey = "10000000-0000-4000-8000-000000000007";
  const lcT1 = "2026-03-01T00:00:01.000Z";
  const lcT2 = "2026-03-01T00:00:02.000Z";
  const lcT3 = "2026-03-01T00:00:03.000Z";
  const lcPayload1 = contentStringToBytes(JSON.stringify({ t: "local-1" }));
  const lcPayload2 = contentStringToBytes(JSON.stringify({ t: "local-2" }));
  const lcPayload3 = contentStringToBytes(JSON.stringify({ t: "local-3" }));

  const storeStatuses = await Promise.all([
    // Cố tình insert không theo thứ tự thời gian — index phải là ordering source.
    storeLocalContent({
      userId: LOCAL_USER,
      convId: LOCAL_CONV,
      messageId: lcMsg2,
      createdAt: lcT2,
      plaintextPayload: lcPayload2,
    }),
    storeLocalContent({
      userId: LOCAL_USER,
      convId: LOCAL_CONV,
      messageId: lcMsg1,
      createdAt: lcT1,
      plaintextPayload: lcPayload1,
    }),
    storeLocalContent({
      userId: LOCAL_USER,
      convId: LOCAL_CONV,
      messageId: lcMsg3,
      createdAt: lcT3,
      plaintextPayload: lcPayload3,
    }),
  ]);
  ok(
    storeStatuses.every((status) => status === "stored"),
    "B7a store 3 plaintext records vào encrypted local content",
  );
  const roundtrips = await Promise.all([
    readLocalContent(LOCAL_USER, lcMsg1),
    readLocalContent(LOCAL_USER, lcMsg2),
    readLocalContent(LOCAL_USER, lcMsg3),
  ]);
  ok(
    bytesEq(roundtrips[0] ?? null, lcPayload1) &&
      bytesEq(roundtrips[1] ?? null, lcPayload2) &&
      bytesEq(roundtrips[2] ?? null, lcPayload3),
    "B7b read từng plaintext roundtrip byte-exact",
  );

  // Out-of-window + other-conv fixtures cho iteration filter.
  await storeLocalContent({
    userId: LOCAL_USER,
    convId: LOCAL_CONV,
    messageId: lcBefore,
    createdAt: "2026-03-01T00:00:00.000Z",
    plaintextPayload: contentStringToBytes(JSON.stringify({ t: "before" })),
  });
  await storeLocalContent({
    userId: LOCAL_USER,
    convId: LOCAL_CONV,
    messageId: lcAfter,
    createdAt: "2026-03-01T00:00:04.000Z",
    plaintextPayload: contentStringToBytes(JSON.stringify({ t: "after" })),
  });
  await storeLocalContent({
    userId: LOCAL_USER,
    convId: LOCAL_OTHER_CONV,
    messageId: lcOtherConv,
    createdAt: lcT2,
    plaintextPayload: contentStringToBytes(JSON.stringify({ t: "other-conv" })),
  });
  const iterated = await iterateLocalContentScope({
    userId: LOCAL_USER,
    convId: LOCAL_CONV,
    sinceIso: lcT1,
    untilIso: lcT3,
    limit: 10,
  });
  ok(
    sameStrings(
      iterated.map((row) => row.messageId),
      [lcMsg1, lcMsg2, lcMsg3],
    ) && bytesEq(iterated[1]?.plaintextPayload ?? null, lcPayload2),
    "B8a iterate ordering ascending + window/conv filter chính xác",
  );
  const limited = await iterateLocalContentScope({
    userId: LOCAL_USER,
    convId: LOCAL_CONV,
    sinceIso: lcT1,
    untilIso: lcT3,
    limit: 2,
  });
  ok(
    sameStrings(
      limited.map((row) => row.messageId),
      [lcMsg1, lcMsg2],
    ),
    "B8b iterate limit cap giữ đúng prefix ascending",
  );

  // B9 — no-key fail-soft contract: KHÔNG throw, store/read trả coded absence.
  clearLocalContentKeys(LOCAL_USER);
  const noKeyStore = await storeLocalContent({
    userId: LOCAL_USER,
    convId: LOCAL_CONV,
    messageId: lcNoKey,
    createdAt: lcT1,
    plaintextPayload: contentStringToBytes(JSON.stringify({ t: "no-key" })),
  });
  const noKeyRead = await readLocalContent(LOCAL_USER, lcMsg1);
  ok(noKeyStore === "no-key", "B9a không có key trong cache → store trả no-key");
  ok(noKeyRead === null, "B9b không có key trong cache → read trả null");
  cacheLocalContentKey(LOCAL_USER, localContentKey);
  const unrelatedNoKeyStore = await storeLocalContent({
    userId: LOCAL_NOKEY_USER,
    convId: LOCAL_CONV,
    messageId: lcNoKey,
    createdAt: lcT1,
    plaintextPayload: contentStringToBytes(JSON.stringify({ t: "never-stored" })),
  });
  ok(unrelatedNoKeyStore === "no-key", "B9c user chưa cache key cũng trả no-key");

  await storeLocalContent({
    userId: LOCAL_USER,
    convId: LOCAL_CONV,
    messageId: lcDelete,
    createdAt: lcT1,
    plaintextPayload: contentStringToBytes(JSON.stringify({ t: "delete-me" })),
  });
  await deleteLocalContent(LOCAL_USER, lcDelete);
  ok(
    (await readLocalContent(LOCAL_USER, lcDelete)) === null,
    "B10 deleteLocalContent → read null sau đó",
  );

  // B11 — tamper ciphertext trực tiếp trong IDB phải fail-closed qua AEAD.
  function txDone(tx: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  function reqDone<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  function openLocalContentDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("privatechat-local-content", 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  interface RawContentRow {
    key: string;
    ciphertext: ArrayBuffer;
    [key: string]: unknown;
  }
  async function tamperLocalContentCiphertext(
    userId: string,
    messageId: string,
  ): Promise<void> {
    const key = `${userId}:${messageId}`;
    const db = await openLocalContentDb();
    try {
      const readTx = db.transaction(["messages"], "readonly");
      const readFinished = txDone(readTx);
      const row = (await reqDone(
        readTx.objectStore("messages").get(key),
      )) as RawContentRow | undefined;
      await readFinished;
      if (!row) throw new Error("missing row to tamper");
      const mutated = new Uint8Array(row.ciphertext.slice(0));
      mutated[0] = (mutated[0] ?? 0) ^ 0xff;
      row.ciphertext = mutated.buffer as ArrayBuffer;
      const writeTx = db.transaction(["messages"], "readwrite");
      const writeFinished = txDone(writeTx);
      writeTx.objectStore("messages").put(row);
      await writeFinished;
    } finally {
      db.close();
    }
  }

  await tamperLocalContentCiphertext(LOCAL_USER, lcMsg2);
  let tamperOutcome = "no-throw";
  try {
    const plaintext = await readLocalContent(LOCAL_USER, lcMsg2);
    tamperOutcome = plaintext ? "plaintext-returned" : "null-returned";
  } catch (e) {
    tamperOutcome = (e as { code?: string }).code ?? (e as Error).message;
  }
  ok(
    tamperOutcome === "localcontent-crypto-failed",
    `B11 tamper ciphertext → read fail-closed throw, không plaintext giả (got ${tamperOutcome})`,
  );

  // ─────────────────────────────────────────────────────────────────────────
  // Phần C — full crypto roundtrip: Alice source, Bob target
  // ─────────────────────────────────────────────────────────────────────────
  console.log("V3BACKFILL/C — full crypto roundtrip qua executeBackfillRequest");

  const canonJwk = (jwk: JsonWebKey) =>
    ({
      kty: jwk.kty,
      crv: jwk.crv,
      x: jwk.x,
      y: jwk.y,
      ext: true,
      key_ops: [],
    }) as never;

  async function makeDevice(
    account: string,
    deviceId: string,
    aikPrivate: CryptoKey,
    serial: number,
  ) {
    const dak = await generateIdentityKeyPair();
    const dsk = await generateEcdsaP256KeyPair({ extractable: true });
    const spk = await generateIdentityKeyPair();
    const opk = await generateIdentityKeyPair();
    const dakJwk = await exportPublicKeyJwk(dak.publicKey);
    const dskJwkRaw = (await crypto.subtle.exportKey("jwk", dsk.publicKey)) as JsonWebKey;
    const certPayload: DeviceCertPayloadV1 = {
      v: 1,
      suite: "pc-dr-p256-v1",
      account,
      device: deviceId,
      aik_epoch: 1,
      cert_serial: serial,
      dak: dakJwk,
      dsk: canonJwk(dskJwkRaw),
      created_at: NOW - 1000,
      expires_at: NOW + 30 * 24 * 3600,
      capabilities: ["env-v3", "pc-dr-p256-v1"],
    };
    const signed = await signDeviceCertV1({ payload: certPayload, aikPrivateKey: aikPrivate });
    const spkJwk = await exportPublicKeyJwk(spk.publicKey);
    const spkId = `spk-${deviceId.slice(0, 4)}-1`;
    const opkId = `opk-${deviceId.slice(0, 4)}-1`;
    const spkSig = await signSpk({
      deviceId,
      spkId,
      spkPublicKey: spkJwk,
      validFromUnix: NOW - 1000,
      validUntilUnix: NOW + 30 * 24 * 3600,
      dskPrivateKey: dsk.privateKey,
    });
    return {
      account,
      deviceId,
      dak,
      dsk,
      spk,
      opk,
      spkId,
      opkId,
      certPayload,
      certBytes: encodeDeviceCertPayloadV1(certPayload),
      certSignatureHex: bytesToHex(signed.signature),
      spkJwk,
      spkSigHex: bytesToHex(spkSig),
      opkJwk: await exportPublicKeyJwk(opk.publicKey),
      dakJwk,
    };
  }

  const aliceAik = await generateEcdsaP256KeyPair({ extractable: true });
  const bobAik = await generateEcdsaP256KeyPair({ extractable: true });
  const aliceAikJwk = canonJwk(
    (await crypto.subtle.exportKey("jwk", aliceAik.publicKey)) as JsonWebKey,
  );
  const bobAikJwk = canonJwk(
    (await crypto.subtle.exportKey("jwk", bobAik.publicKey)) as JsonWebKey,
  );
  const devA1 = await makeDevice(ALICE, A1, aliceAik.privateKey, 1);
  const devB1 = await makeDevice(BOB, B1, bobAik.privateKey, 1);

  async function setupRuntime(
    userId: string,
    deviceId: string,
    aik: CryptoKeyPair,
    aikJwk: unknown,
    dev: Awaited<ReturnType<typeof makeDevice>>,
    prfSecret: Uint8Array,
  ) {
    const plaintext = {
      aikPriv: bytesToBase64Url(await exportPrivateKeyPkcs8(aik.privateKey)),
      dakPriv: bytesToBase64Url(await exportPrivateKeyPkcs8(dev.dak.privateKey)),
      dskPriv: bytesToBase64Url(await exportPrivateKeyPkcs8(dev.dsk.privateKey)),
    };
    const wrapped = await wrapDeviceIdentity({
      userId,
      deviceId,
      plaintext,
      publicMeta: {
        aikPub: aikJwk as never,
        dakPub: dev.dakJwk,
        dskPub: canonJwk(
          (await crypto.subtle.exportKey("jwk", dev.dsk.publicKey)) as JsonWebKey,
        ),
      },
      secret: { kind: "prf", output: prfSecret },
    });
    await saveDeviceIdentity(wrapped);
    await loadDeviceRuntimeKeys(userId, { kind: "prf", output: prfSecret });
    const stateKey = await deriveLocalStateKey(prfSecret);
    cacheV3LocalStateKey(userId, stateKey);
    // Production initV3Runtime cache cả LocalContentKey cùng root, domain-separated.
    cacheLocalContentKey(userId, await deriveLocalContentKey(prfSecret));
    return stateKey;
  }

  // Giống smoke-v3-receive: hai IndexedDB namespace riêng vì DR session rows
  // keyed bare sessionId. Mọi op awaited tuần tự nên swap global an toàn.
  const idbAlice = new IDBFactory();
  const idbBob = new IDBFactory();
  const prfAlice = crypto.getRandomValues(new Uint8Array(32));
  const prfBob = crypto.getRandomValues(new Uint8Array(32));

  (globalThis as { indexedDB?: unknown }).indexedDB = idbAlice;
  const aliceStateKey = await setupRuntime(ALICE, A1, aliceAik, aliceAikJwk, devA1, prfAlice);
  (globalThis as { indexedDB?: unknown }).indexedDB = idbBob;
  const bobStateKey = await setupRuntime(BOB, B1, bobAik, bobAikJwk, devB1, prfBob);

  function asAlice<T>(fn: () => Promise<T>): Promise<T> {
    (globalThis as { indexedDB?: unknown }).indexedDB = idbAlice;
    cacheV3LocalStateKey(ALICE, aliceStateKey);
    return fn();
  }
  function asBob<T>(fn: () => Promise<T>): Promise<T> {
    (globalThis as { indexedDB?: unknown }).indexedDB = idbBob;
    cacheV3LocalStateKey(BOB, bobStateKey);
    return fn();
  }

  await asBob(async () => {
    const initResult = await initPrekeyVault(BOB, { kind: "prf", output: prfBob });
    ok(initResult === "ready", "C12a bob vault first-init cho inbound establish");
    await vaultStoreSpk(
      BOB,
      devB1.spkId,
      bytesToBase64Url(await exportPrivateKeyPkcs8(devB1.spk.privateKey)),
      devB1.spkJwk,
      1,
    );
    await vaultStoreOpks(BOB, {
      [devB1.opkId]: bytesToBase64Url(
        await exportPrivateKeyPkcs8(devB1.opk.privateKey),
      ),
    });
  });
  ok(!!aliceStateKey && !!bobStateKey, "C12b runtime setup cả Alice source lẫn Bob target");

  // Audience mock — source device A1 cần có trong response để lấy own cert,
  // target exact set của backfill chỉ gồm active device B1 của Bob.
  const audiencePayload = {
    member_user_ids: [ALICE, BOB],
    oversight_parent_user_ids: [],
    devices: [devA1, devB1].map((d) => ({
      id: d.deviceId,
      user_id: d.account,
      suite: "pc-dr-p256-v1",
      aik_epoch: 1,
      cert_serial: d.certPayload.cert_serial,
      certificate_payload: d.certPayload,
      certificate_signature: d.certSignatureHex,
      status: "active",
    })),
    aik_keys: [
      { user_id: ALICE, account_key_epoch: 1, active_aik_public_key: aliceAikJwk },
      { user_id: BOB, account_key_epoch: 1, active_aik_public_key: bobAikJwk },
    ],
  };
  const deviceFixtures = new Map(
    [devA1, devB1].map((d) => [d.deviceId, d] as const),
  );
  function buildBundle(dev: typeof devA1) {
    return {
      device: {
        id: dev.deviceId,
        account: dev.account,
        suite: "pc-dr-p256-v1",
        aik_epoch: 1,
        cert_serial: dev.certPayload.cert_serial,
        dak: dev.dakJwk,
        dsk: dev.certPayload.dsk,
        cert_payload: dev.certPayload,
        cert_signature: dev.certSignatureHex,
      },
      spk: {
        id: dev.spkId,
        public_key: dev.spkJwk,
        signature: dev.spkSigHex,
        serial: 1,
        valid_from_unix: NOW - 1000,
        valid_until_unix: NOW + 30 * 24 * 3600,
      },
      opk: { id: dev.opkId, public_key: dev.opkJwk },
      degraded: false,
      opk_available_count: 40,
    };
  }

  const realFetch = globalThis.fetch;
  const claimCounts = new Map<string, number>();
  globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
    const url = String(input);
    if (url.includes("/api/messages/v3/audience-devices")) {
      return new Response(JSON.stringify(audiencePayload), { status: 200 });
    }
    if (url.includes("/api/keys/prekeys/claim")) {
      const body = JSON.parse(init?.body ?? "{}") as { target_device_id?: string };
      const dev = body.target_device_id
        ? deviceFixtures.get(body.target_device_id)
        : undefined;
      if (!dev) return new Response("not found", { status: 404 });
      claimCounts.set(dev.deviceId, (claimCounts.get(dev.deviceId) ?? 0) + 1);
      return new Response(JSON.stringify(buildBundle(dev)), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  // Mock tầng supabase client: patch method rpc trên singleton client mà
  // getSupabase() trả. executeBackfillRequest import cùng singleton nên mọi
  // guarded insert/complete đi vào capture array — không network, không sửa lib.
  interface RpcCapture {
    fn: string;
    args: Record<string, unknown>;
  }
  type RpcResult = Promise<{ data: unknown; error: { message: string } | null }>;
  type RpcPatch = (fn: string, args: Record<string, unknown>) => RpcResult;
  const supabase = getSupabase() as unknown as { rpc: RpcPatch };
  const realRpc = supabase.rpc;
  const rpcCalls: RpcCapture[] = [];
  supabase.rpc = (async (fn: string, args: Record<string, unknown>) => {
    rpcCalls.push({
      fn,
      args: JSON.parse(JSON.stringify(args)) as Record<string, unknown>,
    });
    return { data: null, error: null };
  }) as RpcPatch;

  function insertCalls(): RpcCapture[] {
    return rpcCalls.filter((call) => call.fn === "backfill_envelope_insert_guarded");
  }
  function completeCalls(): RpcCapture[] {
    return rpcCalls.filter((call) => call.fn === "backfill_request_complete");
  }
  function firstEnvelopeHex(call: RpcCapture | undefined): string | null {
    const rows = call?.args.p_envelopes;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const first = rows[0];
    if (typeof first !== "object" || first === null) return null;
    const hex = (first as Record<string, unknown>).envelope_hex;
    return typeof hex === "string" ? hex : null;
  }
  function validEnvelopeShape(call: RpcCapture): boolean {
    const rows = call.args.p_envelopes;
    return (
      Array.isArray(rows) &&
      rows.length === 1 &&
      rows.every((row) => {
        if (typeof row !== "object" || row === null) return false;
        const rec = row as Record<string, unknown>;
        return (
          rec.recipient_device_id === B1 &&
          typeof rec.envelope_hex === "string" &&
          rec.envelope_hex.length > 0 &&
          rec.envelope_hex.length % 2 === 0 &&
          /^[0-9a-f]+$/.test(rec.envelope_hex)
        );
      })
    );
  }

  function makeBackfillRequest(
    overrides: Partial<BackfillRequest> = {},
  ): BackfillRequest {
    const now = Date.now();
    return {
      id: REQ1,
      conversation_id: CONV,
      target_user_id: BOB,
      source_user_id: ALICE,
      status: "approved",
      max_count: 10,
      since_ts: "2026-01-01T00:00:00.000Z",
      until_ts: "2026-01-02T00:00:00.000Z",
      created_at: iso(now - 60_000),
      expires_at: iso(now + 60_000),
      decided_at: iso(now - 30_000),
      decided_by_device_id: A1,
      completed_at: null,
      messages_reencrypted: 0,
      ...overrides,
    };
  }

  function bobRow(msgId: string, envelopeHex: string, createdAt: string): CachedMessage {
    return {
      id: msgId,
      owner_uid: BOB,
      conv_id: CONV,
      sender_id: ALICE,
      ciphertext: envelopeHex,
      iv: "",
      key_version: 0,
      message_type: "text",
      created_at: createdAt,
      edited_at: null,
      deleted_at: null,
      expires_at: null,
      envelope_version: 3,
      sender_device_id: A1,
    };
  }

  const payload1 = JSON.stringify({ t: "backfill-test-1" });
  const payload2 = JSON.stringify({ t: "backfill-test-2" });
  const created1 = "2026-01-01T00:00:01.000Z";
  const created2 = "2026-01-01T00:00:02.000Z";

  try {
    // C12 — seed plaintext history vào encrypted local content của source.
    const seeded = await asAlice(async () => {
      const s1 = await storeLocalContent({
        userId: ALICE,
        convId: CONV,
        messageId: BF_MSG1,
        createdAt: created1,
        plaintextPayload: contentStringToBytes(payload1),
      });
      const s2 = await storeLocalContent({
        userId: ALICE,
        convId: CONV,
        messageId: BF_MSG2,
        createdAt: created2,
        plaintextPayload: contentStringToBytes(payload2),
      });
      return [s1, s2];
    });
    ok(
      seeded.every((status) => status === "stored"),
      "C12c Alice source store 2 plaintext history records trong window",
    );

    // C13/C14 — execute approved request, capture + validate RPC contract.
    rpcCalls.length = 0;
    const result = await asAlice(() =>
      executeBackfillRequest(makeBackfillRequest(), ALICE),
    );
    ok(
      result.status === "completed" && result.reencrypted === 2,
      `C14a execute approved request → completed reencrypted=2 (got ${result.status}/${result.reencrypted}${result.detail ? ` ${result.detail}` : ""})`,
    );
    const inserts = insertCalls();
    const completes = completeCalls();
    ok(inserts.length === 2, `C14b đúng 1 RPC insert per message (got ${inserts.length})`);
    ok(
      sameStrings(
        inserts.map((call) => call.args.p_message_id),
        [BF_MSG1, BF_MSG2],
      ),
      "C14c insert order ascending theo created_at plan",
    );
    ok(
      inserts.every(validEnvelopeShape),
      "C13a p_envelopes shape hợp lệ + recipient chỉ device active B1 của Bob target",
    );
    const expectedFingerprint = await destinationFingerprintV3(
      buildDestinationCanonicalV3(CONV, A1, [B1], [BOB]),
    );
    ok(
      /^[0-9a-f]{64}$/.test(expectedFingerprint) &&
        inserts.every(
          (call) => call.args.p_expected_target_fingerprint === expectedFingerprint,
        ),
      "C13b target fingerprint hex 64 chars + exact target-only canonical",
    );
    ok(
      completes.length === 1 &&
        completes[0]?.args.p_request_id === REQ1 &&
        completes[0]?.args.p_source_device_id === A1,
      "C14d backfill_request_complete đúng request/source device",
    );
    ok(
      rpcCalls[rpcCalls.length - 1]?.fn === "backfill_request_complete" &&
        inserts.every((call) => call.args.p_request_id === REQ1),
      "C14e complete được gọi cuối sau mọi insert",
    );
    ok(
      (claimCounts.get(B1) ?? 0) === 1 && (claimCounts.get(A1) ?? 0) === 0,
      "C13c chỉ claim prekey của target device B1 đúng 1 lần (session reuse message 2)",
    );

    // C15 — crypto proof: envelope captured từ RPC decrypt bằng receive pipeline Bob.
    const insert1 = inserts.find((call) => call.args.p_message_id === BF_MSG1);
    const insert2 = inserts.find((call) => call.args.p_message_id === BF_MSG2);
    const envHex1 = firstEnvelopeHex(insert1);
    const envHex2 = firstEnvelopeHex(insert2);
    ok(!!envHex1 && !!envHex2, "C15a capture được envelope_hex của cả 2 backfill messages");
    if (envHex1) {
      const decrypted1 = await asBob(async () => {
        try {
          return { ok: true as const, value: await decryptV3Message(bobRow(BF_MSG1, envHex1, created1), BOB) };
        } catch (e) {
          return { ok: false as const, error: (e as Error).message };
        }
      });
      ok(
        decrypted1.ok && decrypted1.value === payload1,
        `C15b CRYPTO PROOF Bob decrypt envelope backfill message 1 byte-exact${decrypted1.ok ? "" : ` (error ${decrypted1.error})`}`,
      );
    }
    if (envHex2) {
      const decrypted2 = await asBob(async () => {
        try {
          return { ok: true as const, value: await decryptV3Message(bobRow(BF_MSG2, envHex2, created2), BOB) };
        } catch (e) {
          return { ok: false as const, error: (e as Error).message };
        }
      });
      ok(
        decrypted2.ok && decrypted2.value === payload2,
        `C15c Bob decrypt message 2 — chain continuity sau backfill message 1${decrypted2.ok ? "" : ` (error ${decrypted2.error})`}`,
      );
    }

    // C16 — bound integration: max_count=1 trong khi source có 2 plaintexts.
    rpcCalls.length = 0;
    const bounded = await asAlice(() =>
      executeBackfillRequest(
        makeBackfillRequest({ id: REQ2, max_count: 1 }),
        ALICE,
      ),
    );
    const boundedInserts = insertCalls();
    ok(
      bounded.status === "completed" && bounded.reencrypted === 1,
      `C16a max_count=1 vẫn completed với reencrypted=1 (got ${bounded.status}/${bounded.reencrypted})`,
    );
    ok(
      boundedInserts.length === 1 &&
        boundedInserts[0]?.args.p_message_id === BF_MSG1 &&
        completeCalls().length === 1,
      "C16b plan cap chỉ upload message sớm nhất rồi complete",
    );

    // C17 — empty scope: complete 0, không insert.
    rpcCalls.length = 0;
    const empty = await asAlice(() =>
      executeBackfillRequest(
        makeBackfillRequest({
          id: REQ3,
          since_ts: "2025-12-01T00:00:00.000Z",
          until_ts: "2025-12-02T00:00:00.000Z",
        }),
        ALICE,
      ),
    );
    ok(
      empty.status === "completed" && empty.reencrypted === 0,
      `C17a empty scope completed reencrypted=0 (got ${empty.status}/${empty.reencrypted})`,
    );
    ok(
      insertCalls().length === 0 && completeCalls().length === 1,
      "C17b empty scope không insert nào nhưng vẫn complete",
    );

    // C18 — lifecycle fail-closed trước khi fetch/encrypt/upload.
    rpcCalls.length = 0;
    const expired = await asAlice(() =>
      executeBackfillRequest(
        makeBackfillRequest({
          id: REQ4,
          expires_at: iso(Date.now() - 1000),
        }),
        ALICE,
      ),
    );
    ok(
      expired.status === "failed" &&
        expired.detail === "backfill-request-expired" &&
        rpcCalls.length === 0,
      `C18a request expired → failed expired, không RPC (got ${expired.status}/${expired.detail ?? "no-detail"})`,
    );

    rpcCalls.length = 0;
    const pending = await asAlice(() =>
      executeBackfillRequest(
        makeBackfillRequest({ id: REQ5, status: "pending" }),
        ALICE,
      ),
    );
    ok(
      pending.status === "failed" &&
        pending.detail === "backfill-request-inactive" &&
        rpcCalls.length === 0,
      `C18b request pending → failed inactive, không RPC (got ${pending.status}/${pending.detail ?? "no-detail"})`,
    );

    // Regression cho D07/0065 fingerprint contract: approved request bind vào
    // decided_by_device_id. Device khác của source user không được execute —
    // nếu không nó có thể complete empty-scope hoặc upload fingerprint mismatch.
    rpcCalls.length = 0;
    const wrongDevice = await asAlice(() =>
      executeBackfillRequest(
        makeBackfillRequest({
          id: REQ6,
          decided_by_device_id: "a9999999-9999-4999-8999-999999999999",
        }),
        ALICE,
      ),
    );
    ok(
      wrongDevice.status === "failed" &&
        wrongDevice.detail === "backfill-not-authorized-device" &&
        rpcCalls.length === 0,
      `C18c decided_by_device khác runtime device → failed authorized-device guard, không RPC (got ${wrongDevice.status}/${wrongDevice.detail ?? "no-detail"})`,
    );
  } finally {
    globalThis.fetch = realFetch;
    supabase.rpc = realRpc;
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error("smoke crashed:", e);
  process.exit(1);
});
