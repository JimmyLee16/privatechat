// Orchestration smoke: v3-send runtime wiring (M3-PR3). Test end-to-end qua
// prepareV3Fanout với mocked fetch + fake-indexeddb thật:
//   1. full fanout đúng exact recipient set (incl. own devices)
//   2. session reuse — claim endpoint chỉ hit đúng 1 lần/pair
//   3. counter positions monotonic, không reuse
//   4. crash simulation — unconsumed reservation → gap-advance ở send kế
//   5. Bob decrypt roundtrip được envelope của mình
// Chạy: npx tsx scripts/smoke-v3-send.ts
import "fake-indexeddb/auto";
import webcrypto from "node:crypto";

if (!globalThis.crypto?.subtle) {
  (globalThis as { crypto?: unknown }).crypto = webcrypto;
}
process.env.NEXT_PUBLIC_M3_V3_ENABLED = "1";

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
const A2 = "a2222222-2222-4222-8222-222222222222";
const B1 = "b1111111-1111-4111-8111-111111111111";
const CONV = "c1111111-1111-4111-8111-111111111111";
const NOW = Math.floor(Date.now() / 1000);

async function main() {
  const {
    generateIdentityKeyPair,
    exportPublicKeyJwk,
    exportPrivateKeyPkcs8,
  } = await import("../lib/crypto/identity");
  const { generateEcdsaP256KeyPair, signDeviceCertV1 } = await import(
    "../lib/crypto/device-cert"
  );
  type DeviceCertPayloadV1 =
    import("../lib/crypto/device-cert").DeviceCertPayloadV1;
  const { signSpk } = await import("../lib/crypto/prekeys");
  const { bytesToBase64Url, bytesToHex, hexToBytes } = await import(
    "../lib/crypto/encoding"
  );
  const { wrapDeviceIdentity, saveDeviceIdentity } = await import(
    "../lib/crypto/device-identity"
  );
  const { loadDeviceRuntimeKeys } = await import("../lib/crypto/device-runtime");
  const { deriveLocalStateKey, reserveSendCounter, drPairKey, loadPairIndex } =
    await import("../lib/crypto/local-state");
  const { cacheV3LocalStateKey, prepareV3Fanout } = await import(
    "../lib/messages/v3-send"
  );
  const { establishInboundSession } = await import("../lib/crypto/session-setup");
  const { parseEnvelopeV3, openEnvelopeV3 } = await import("../lib/crypto/envelope-v3");
  const {
    buildMessageV3ContextLines,
    parseMessageV3Init,
    decodeRatchetPublicJwk,
  } = await import("../lib/crypto/message-v3");
  const { drDeriveRecvKey } = await import("../lib/crypto/double-ratchet");

  // ---------- fixtures: Alice AIK + 3 devices ----------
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
    const spkSig = await signSpk({
      deviceId,
      spkId: `spk-${serial}`,
      spkPublicKey: spkJwk,
      validFromUnix: NOW - 1000,
      validUntilUnix: NOW + 30 * 24 * 3600,
      dskPrivateKey: dsk.privateKey,
    });
    const { encodeDeviceCertPayloadV1 } = await import("../lib/crypto/device-cert");
    return {
      account,
      deviceId,
      dak,
      dsk,
      spk,
      opk,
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
  const devA2 = await makeDevice(ALICE, A2, aliceAik.privateKey, 2);
  const devB1 = await makeDevice(BOB, B1, bobAik.privateKey, 1);

  // ---------- persist Alice A1 identity wrapped + load runtime ----------
  const prfSecret = webcrypto.getRandomValues(new Uint8Array(32));
  const plaintext = {
    aikPriv: bytesToBase64Url(await exportPrivateKeyPkcs8(aliceAik.privateKey)),
    dakPriv: bytesToBase64Url(await exportPrivateKeyPkcs8(devA1.dak.privateKey)),
    dskPriv: bytesToBase64Url(await exportPrivateKeyPkcs8(devA1.dsk.privateKey)),
  };
  const dskJwkA1 = canonJwk(
    (await crypto.subtle.exportKey("jwk", devA1.dsk.publicKey)) as JsonWebKey,
  );
  const wrapped = await wrapDeviceIdentity({
    userId: ALICE,
    deviceId: A1,
    plaintext,
    publicMeta: {
      aikPub: aliceAikJwk,
      dakPub: await exportPublicKeyJwk(devA1.dak.publicKey),
      dskPub: dskJwkA1,
    },
    secret: { kind: "prf", output: prfSecret },
  });
  await saveDeviceIdentity(wrapped);
  const runtimeKeys = await loadDeviceRuntimeKeys(ALICE, { kind: "prf", output: prfSecret });
  ok(!!runtimeKeys, "device runtime keys load từ wrapped storage");
  const stateKey = await deriveLocalStateKey(prfSecret);
  cacheV3LocalStateKey(ALICE, stateKey);

  // ---------- mock fetch ----------
  const claimCounts = new Map<string, number>();
  const audiencePayload = {
    member_user_ids: [ALICE, BOB],
    oversight_parent_user_ids: [],
    devices: [devA1, devA2, devB1].map((d) => ({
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
  const deviceByHex = new Map(
    [devA1, devA2, devB1].map((d) => [d.deviceId, d] as const),
  );

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
    const url = String(input);
    if (url.includes("/api/messages/v3/audience-devices")) {
      return new Response(JSON.stringify(audiencePayload), { status: 200 });
    }
    if (url.includes("/api/keys/prekeys/claim")) {
      const body = JSON.parse(init?.body ?? "{}") as { target_device_id?: string };
      const target = deviceByHex.get(body.target_device_id ?? "");
      if (!target) return new Response("not found", { status: 404 });
      claimCounts.set(target.deviceId, (claimCounts.get(target.deviceId) ?? 0) + 1);
      // Shape mirror đúng pc_claim_prekey_bundle RPC (0063).
      const bundle = {
        device: {
          id: target.deviceId,
          account: target.account,
          suite: "pc-dr-p256-v1",
          aik_epoch: 1,
          cert_serial: target.certPayload.cert_serial,
          dak: target.dakJwk,
          dsk: target.certPayload.dsk,
          cert_payload: target.certPayload,
          cert_signature: target.certSignatureHex,
        },
        spk: {
          id: `spk-${target.certPayload.cert_serial}`,
          public_key: target.spkJwk,
          signature: target.spkSigHex,
          serial: 1,
          valid_from_unix: NOW - 1000,
          valid_until_unix: NOW + 30 * 24 * 3600,
        },
        opk: { id: `opk-${target.certPayload.cert_serial}`, public_key: target.opkJwk },
        degraded: false,
        opk_available_count: 40,
      };
      return new Response(JSON.stringify(bundle), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  try {
    // ---------- test 1: full fanout ----------
    console.log("V3SEND — full fanout orchestration");
    const r1 = await prepareV3Fanout({
      convId: CONV,
      msgId: "e1111111-1111-4111-8111-111111111111",
      plaintextPayload: JSON.stringify({ text: "tin nhan dau tien" }),
      messageType: "text",
      senderId: ALICE,
    });
    ok(r1.status === "ready", `fanout ready (got: ${r1.status}${r1.status === "unavailable" ? "/" + r1.reason + " " + (r1.detail ?? "") : ""})`);
    if (r1.status !== "ready") throw new Error("cannot continue");
    const deviceSet = new Set(r1.envelopes.map((e) => e.deviceId));
    ok(
      deviceSet.size === 3 && deviceSet.has(A1) && deviceSet.has(A2) && deviceSet.has(B1),
      "exact recipient set: B1 + own devices A1,A2",
    );
    ok(
      /^[0-9a-f]{64}$/.test(r1.audienceFingerprint) &&
        /^[0-9a-f]{64}$/.test(r1.destinationFingerprint),
      "fingerprints hex 64 chars",
    );
    ok(
      (claimCounts.get(B1) ?? 0) === 1 &&
        (claimCounts.get(A2) ?? 0) === 1 &&
        (claimCounts.get(A1) ?? 0) === 1,
      "mỗi pair claim đúng 1 lần (first establish)",
    );

    // ---------- test 2: session reuse ----------
    console.log("V3SEND — session reuse + counter monotonic");
    const r2 = await prepareV3Fanout({
      convId: CONV,
      msgId: "e2222222-2222-4222-8222-222222222222",
      plaintextPayload: JSON.stringify({ text: "tin thu hai" }),
      messageType: "text",
      senderId: ALICE,
    });
    ok(r2.status === "ready", "second fanout ready");
    if (r1.status !== "ready" || r2.status !== "ready") throw new Error("cannot continue");
    ok(
      (claimCounts.get(B1) ?? 0) === 1,
      "không claim lại — session reuse qua pair index",
    );

    // counter positions không reuse: parse header n của cả 2 messages
    const env1B1 = hexToBytes(
      r1.envelopes.find((e) => e.deviceId === B1)!.envelopeHex,
    );
    const env2B1 = hexToBytes(
      r2.envelopes.find((e) => e.deviceId === B1)!.envelopeHex,
    );
    const h1 = parseEnvelopeV3(env1B1, { allowDraft: true });
    const h2 = parseEnvelopeV3(env2B1, { allowDraft: true });
    const n1 = Number((h1.header as unknown as Record<string, unknown>).n);
    const n2 = Number((h2.header as unknown as Record<string, unknown>).n);
    ok(n1 === 0 && n2 === 1, `counter positions monotonic (n=${n1} → ${n2})`);

    // init metadata chỉ message đầu
    ok(
      parseMessageV3Init(h1.header as never) !== null &&
        parseMessageV3Init(h2.header as never) === undefined,
      "init metadata chỉ message đầu",
    );

    // ---------- test 3: Bob decrypt roundtrip ----------
    console.log("V3SEND — Bob decrypt roundtrip qua orchestration output");
    const header1 = h1.header as unknown as Record<string, unknown> & {
      rpk?: unknown;
      pn?: number;
      n?: number;
    };
    const init1 = parseMessageV3Init(h1.header as never)!;
    const bobInbound = await establishInboundSession({
      ourDakPrivateKey: devB1.dak.privateKey,
      ourSpkPrivateKey: devB1.spk.privateKey,
      ourOpkPrivateKey: devB1.opk.privateKey,
      ourSpkPublicKey: devB1.spk.publicKey,
      initiatorDakPublicJwk: devA1.dakJwk,
      init: init1,
      initiatorAccount: ALICE,
      initiatorDevice: A1,
      responderAccount: BOB,
      responderDevice: B1,
      initiatorCertCanonicalBytes: devA1.certBytes,
      responderCertCanonicalBytes: devB1.certBytes,
      initiatorRatchetPublicJwk: decodeRatchetPublicJwk(header1.rpk as never),
    });
    const bobCtx = buildMessageV3ContextLines(
      {
        conv: CONV,
        msg: "e1111111-1111-4111-8111-111111111111",
        senderAccount: ALICE,
        senderDevice: A1,
        recipientAccount: BOB,
        recipientDevice: B1,
        messageType: "text",
      },
      h1.headerBytes,
    );
    const { mk, commit } = await drDeriveRecvKey(bobInbound.state, {
      rpk: decodeRatchetPublicJwk(header1.rpk as never),
      pn: header1.pn!,
      n: header1.n!,
    });
    const opened = await openEnvelopeV3(
      { envelope: env1B1, key: mk, contextLines: bobCtx },
      { allowDraft: true },
    );
    commit();
    ok(
      new TextDecoder().decode(opened.plaintext) === JSON.stringify({ text: "tin nhan dau tien" }),
      "BOB DECRYPT ROUNDTRIP qua orchestration THANH CONG",
    );

    // msg2 decrypt luôn (ratchet continuity — không init mới)
    const header2 = h2.header as unknown as Record<string, unknown> & {
      rpk?: unknown;
      pn?: number;
      n?: number;
    };
    const bobCtx2 = buildMessageV3ContextLines(
      {
        conv: CONV,
        msg: "e2222222-2222-4222-8222-222222222222",
        senderAccount: ALICE,
        senderDevice: A1,
        recipientAccount: BOB,
        recipientDevice: B1,
        messageType: "text",
      },
      h2.headerBytes,
    );
    const recv2 = await drDeriveRecvKey(bobInbound.state, {
      rpk: decodeRatchetPublicJwk(header2.rpk as never),
      pn: header2.pn!,
      n: header2.n!,
    });
    const opened2 = await openEnvelopeV3(
      { envelope: env2B1, key: recv2.mk, contextLines: bobCtx2 },
      { allowDraft: true },
    );
    recv2.commit();
    ok(
      new TextDecoder().decode(opened2.plaintext) === JSON.stringify({ text: "tin thu hai" }),
      "msg2 decrypt — chain continuity qua 2 fanout sends",
    );

    // ---------- test 4: crash simulation → gap-advance ----------
    console.log("V3SEND — crash simulation: unconsumed reservation → gap");
    // Simulate crash: reserve thủ công một position rồi KHÔNG persist/consume —
    // send kế tiếp phải gap-advance qua nó, không reuse.
    const pairKeyB1 = drPairKey(ALICE, A1, BOB, B1);
    const sessionIdB1 = await loadPairIndex(pairKeyB1);
    ok(!!sessionIdB1, "pair index tồn tại cho A1→B1");
    const crashedPos = await reserveSendCounter(sessionIdB1!);
    ok(crashedPos === 2, `reservation sau 2 sends là position 2 (got ${crashedPos})`);
    // crash: không encrypt, không persist — journal entry mồ côi.
    const r3 = await prepareV3Fanout({
      convId: CONV,
      msgId: "e3333333-3333-4333-8333-333333333333",
      plaintextPayload: JSON.stringify({ text: "tin thu ba" }),
      messageType: "text",
      senderId: ALICE,
    });
    ok(r3.status === "ready", "send sau crash vẫn ready");
    if (r3.status === "ready") {
      const r3Ready = r3;
      const env3B1 = hexToBytes(
        r3Ready.envelopes.find((e: { deviceId: string }) => e.deviceId === B1)!.envelopeHex,
      );
      const h3 = parseEnvelopeV3(env3B1, { allowDraft: true });
      const n3 = Number((h3.header as unknown as Record<string, unknown>).n);
      ok(n3 === 3, `crash position 2 bị skip — send dùng position 3 (got n=${n3})`);
    }
  } finally {
    globalThis.fetch = realFetch;
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error("smoke crashed:", e);
  process.exit(1);
});
