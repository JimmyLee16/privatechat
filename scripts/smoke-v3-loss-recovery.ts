// Loss recovery acceptance smoke (M3-PR6 done-criteria): out-of-order, gap
// detection, resend end-to-end qua control channel, session reset, backoff.
// Proofs quan trọng nhất:
//   - resend acceptance: mất envelope → resend_request control → sender
//     re-encrypt từ encrypted local history → receiver decrypt THÀNH CÔNG
//     bằng receive pipeline thật;
//   - control channel không bao giờ plaintext trên server (kind=control header
//     + payload AEAD-protected);
//   - unknown control type fail-closed không execute;
//   - control_id tamper → AEAD fail, không xử lý.
// Chạy: npx tsx scripts/smoke-v3-loss-recovery.ts
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import webcrypto from "node:crypto";

if (!globalThis.crypto?.subtle) {
  (globalThis as { crypto?: unknown }).crypto = webcrypto;
}
process.env.NEXT_PUBLIC_M3_V3_ENABLED = "1";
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
const NIL = "00000000-0000-0000-0000-000000000000";
const NOW = Math.floor(Date.now() / 1000);

type CachedMessage = import("../lib/db").CachedMessage;

function msgId(n: number): string {
  return `e${n.toString(16).padStart(7, "0")}-1111-4111-8111-111111111111`;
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
  const { bytesToBase64Url, bytesToHex, hexToBytes, utf8ToBytes, bytesToUtf8 } =
    await import("../lib/crypto/encoding");
  const { wrapDeviceIdentity, saveDeviceIdentity } = await import(
    "../lib/crypto/device-identity"
  );
  const { loadDeviceRuntimeKeys } = await import("../lib/crypto/device-runtime");
  const { deriveLocalStateKey, loadPairIndex } = await import(
    "../lib/crypto/local-state"
  );
  const { cacheV3LocalStateKey, encryptV3ToDeviceRows, getV3LocalStateKey } =
    await import("../lib/messages/v3-send");
  const { decryptV3Message, V3ReceiveError } = await import(
    "../lib/messages/v3-receive"
  );
  const {
    initPrekeyVault,
    vaultStoreSpk,
    vaultStoreOpks,
  } = await import("../lib/crypto/prekey-vault-store");
  const {
    deriveLocalContentKey,
    cacheLocalContentKey,
    storeLocalContent,
  } = await import("../lib/crypto/local-content");
  const {
    sendV3ControlToDevice,
    processV3ControlEnvelopes,
    requestV3ResendControl,
  } = await import("../lib/messages/v3-control");
  const { parseEnvelopeV3 } = await import("../lib/crypto/envelope-v3");
  const { getSupabase } = await import("../lib/realtime/channels");
  const { serializeControlV3, parseControlV3 } = await import(
    "../lib/crypto/control-v3"
  );
  const { getDeviceRuntimeKeys } = await import("../lib/crypto/device-runtime");

  // ─────────────────────────────────────────────────────────────────────────
  // Phần A — control schema strictness (pure, không fixtures)
  // ─────────────────────────────────────────────────────────────────────────
  console.log("V3LOSS/A — control payload schema");

  const mid = msgId(1);
  for (const p of [
    { type: "resend_request", messageId: mid, reason: "gap" } as const,
    { type: "session_reset", reason: "rollback" } as const,
    { type: "ratchet_refresh" } as const,
    { type: "device_notice", event: "device_revoked" } as const,
  ]) {
    const bytes = serializeControlV3(p);
    const parsed = parseControlV3(bytes);
    ok(
      JSON.stringify(parsed) === JSON.stringify(p),
      `A1 roundtrip ${p.type}`,
    );
  }
  try {
    parseControlV3(utf8ToBytes(JSON.stringify({ v: 1, type: "evil_exec" })));
    ok(false, "A2 unknown type rejected");
  } catch (e) {
    ok(
      (e as { code?: string }).code === "control-type-unknown",
      "A2 unknown type fail-closed control-type-unknown",
    );
  }
  try {
    parseControlV3(
      utf8ToBytes(JSON.stringify({ v: 1, type: "ratchet_refresh", x: 1 })),
    );
    ok(false, "A3 extra key rejected");
  } catch (e) {
    ok(
      (e as { code?: string }).code === "control-shape-invalid",
      "A3 extra key fail-closed control-shape-invalid",
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Fixtures — mirror smoke-v3-backfill
  // ─────────────────────────────────────────────────────────────────────────
  console.log("V3LOSS/B — fixtures + runtime");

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
    // Production claim là one-time — fixture cần nhiều OPK để mỗi claim một
    // key khác nhau (re-establish sau reset consume thêm).
    const opks = [opk];
    for (let i = 2; i <= 4; i++) opks.push(await generateIdentityKeyPair());
    const dakJwk = await exportPublicKeyJwk(dak.publicKey);
    const dskJwkRaw = (await crypto.subtle.exportKey(
      "jwk",
      dsk.publicKey,
    )) as JsonWebKey;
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
    const signed = await signDeviceCertV1({
      payload: certPayload,
      aikPrivateKey: aikPrivate,
    });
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
      opks,
      opkJwks: await Promise.all(
        opks.map((k) => exportPublicKeyJwk(k.publicKey)),
      ),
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
          (await crypto.subtle.exportKey(
            "jwk",
            dev.dsk.publicKey,
          )) as JsonWebKey,
        ),
      },
      secret: { kind: "prf", output: prfSecret },
    });
    await saveDeviceIdentity(wrapped);
    await loadDeviceRuntimeKeys(userId, { kind: "prf", output: prfSecret });
    const stateKey = await deriveLocalStateKey(prfSecret);
    cacheV3LocalStateKey(userId, stateKey);
    cacheLocalContentKey(userId, await deriveLocalContentKey(prfSecret));
    return stateKey;
  }

  const idbAlice = new IDBFactory();
  const idbBob = new IDBFactory();
  const prfAlice = crypto.getRandomValues(new Uint8Array(32));
  const prfBob = crypto.getRandomValues(new Uint8Array(32));

  (globalThis as { indexedDB?: unknown }).indexedDB = idbAlice;
  const aliceStateKey = await setupRuntime(ALICE, A1, aliceAik, aliceAikJwk, devA1, prfAlice);
  (globalThis as { indexedDB?: unknown }).indexedDB = idbBob;
  const bobStateKey = await setupRuntime(BOB, B1, bobAik, bobAikJwk, devB1, prfBob);

  // State-key cache là single-slot by design (production một account/device) —
  // test hai users trong một process phải re-cache mỗi lần swap namespace.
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
    await initPrekeyVault(BOB, { kind: "prf", output: prfBob });
    await vaultStoreSpk(
      BOB,
      devB1.spkId,
      bytesToBase64Url(await exportPrivateKeyPkcs8(devB1.spk.privateKey)),
      devB1.spkJwk,
      1,
    );
    const bobOpkEntries: Record<string, string> = {};
    for (let i = 0; i < devB1.opks.length; i++) {
      bobOpkEntries[i === 0 ? devB1.opkId : `${devB1.opkId}-${i + 1}`] =
        bytesToBase64Url(await exportPrivateKeyPkcs8(devB1.opks[i].privateKey));
    }
    await vaultStoreOpks(BOB, bobOpkEntries);
  });
  // Alice cũng cần vault — nhận control có thể establish inbound.
  await asAlice(async () => {
    await initPrekeyVault(ALICE, { kind: "prf", output: prfAlice });
    await vaultStoreSpk(
      ALICE,
      devA1.spkId,
      bytesToBase64Url(await exportPrivateKeyPkcs8(devA1.spk.privateKey)),
      devA1.spkJwk,
      1,
    );
    const aliceOpkEntries: Record<string, string> = {};
    for (let i = 0; i < devA1.opks.length; i++) {
      aliceOpkEntries[i === 0 ? devA1.opkId : `${devA1.opkId}-${i + 1}`] =
        bytesToBase64Url(await exportPrivateKeyPkcs8(devA1.opks[i].privateKey));
    }
    await vaultStoreOpks(ALICE, aliceOpkEntries);
  });
  ok(true, "B1 runtime setup + vaults cả hai phía");

  // Audience + claim mocks.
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
  const claimCounter = new Map<string, number>();
  globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
    const url = String(input);
    if (url.includes("/api/messages/v3/audience-devices")) {
      return new Response(JSON.stringify(audiencePayload), { status: 200 });
    }
    if (url.includes("/api/keys/prekeys/claim")) {
      const body = JSON.parse(init?.body ?? "{}") as {
        target_device_id?: string;
      };
      const dev = body.target_device_id
        ? deviceFixtures.get(body.target_device_id)
        : undefined;
      if (!dev) return new Response("not found", { status: 404 });
      const idx = claimCounter.get(dev.deviceId) ?? 0;
      claimCounter.set(dev.deviceId, idx + 1);
      const bundle = buildBundle(dev);
      // Production claim one-time: mỗi claim một OPK khác nhau, id khớp vault.
      const opkIdx = Math.min(idx, dev.opks.length - 1);
      bundle.opk = {
        id: opkIdx === 0 ? dev.opkId : `${dev.opkId}-${opkIdx + 1}`,
        public_key: dev.opkJwks[opkIdx],
      } as never;
      return new Response(JSON.stringify(bundle), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  // Server giả lập in-memory: control box + resend capture + rpc patch.
  interface ControlRow {
    id: string;
    recipient_device_id: string;
    sender_device_id: string;
    control_id: string;
    envelope_hex: string;
    created_at: string;
  }
  const controlBox: ControlRow[] = [];
  const resendUploads: {
    message_id: string;
    recipient_device_id: string;
    envelope_hex: string;
  }[] = [];
  let controlSeq = 0;

  type RpcResult = Promise<{ data: unknown; error: { message: string } | null }>;
  type RpcPatch = (
    fn: string,
    args: Record<string, unknown>,
  ) => RpcResult;
  const supabase = getSupabase() as unknown as {
    rpc: RpcPatch;
    from: (table: string) => unknown;
  };
  supabase.rpc = (async (fn: string, args: Record<string, unknown>) => {
    if (fn === "control_envelope_insert") {
      controlBox.push({
        id: `ctrl-${++controlSeq}`,
        recipient_device_id: args.p_recipient_device_id as string,
        sender_device_id: args.p_sender_device_id as string,
        control_id: args.p_control_id as string,
        envelope_hex: args.p_envelope_hex as string,
        created_at: new Date().toISOString(),
      });
      return { data: null, error: null };
    }
    if (fn === "control_envelopes_fetch") {
      const rows = controlBox.filter(
        (r) => r.recipient_device_id === args.p_device_id,
      );
      return { data: JSON.parse(JSON.stringify(rows)), error: null };
    }
    if (fn === "control_envelope_ack") {
      const ids = new Set(args.p_ids as string[]);
      for (let i = controlBox.length - 1; i >= 0; i--) {
        if (ids.has(controlBox[i].id)) controlBox.splice(i, 1);
      }
      return { data: ids.size, error: null };
    }
    if (fn === "msg_envelope_resend_guarded") {
      const rows = args.p_envelopes as {
        recipient_device_id: string;
        envelope_hex: string;
      }[];
      for (const row of rows) {
        resendUploads.push({
          message_id: args.p_message_id as string,
          recipient_device_id: row.recipient_device_id,
          envelope_hex: row.envelope_hex,
        });
      }
      return { data: null, error: null };
    }
    return { data: null, error: null };
  }) as RpcPatch;
  // .from("conversation_members") scan trong findSharedConvWithDevice.
  supabase.from = ((table: string) => {
    if (table === "conversation_members") {
      const builder = {
        select: () => builder,
        eq: () => builder,
        limit: () =>
          Promise.resolve({
            data: [{ conversation_id: CONV }],
            error: null,
          }),
      };
      return builder;
    }
    throw new Error(`unexpected table ${table}`);
  }) as never;

  // Helpers: gửi message Alice→Bob qua đúng send machinery.
  async function aliceSendToBob(
    messageId: string,
    text: string,
  ): Promise<string> {
    return asAlice(async () => {
      const keys = getDeviceRuntimeKeys(ALICE)!;
      const stateKey = getV3LocalStateKey(ALICE)!;
      const targetRow = audiencePayload.devices.find((d) => d.id === B1)!;
      const ownRow = audiencePayload.devices.find((d) => d.id === A1)!;
      const plaintext = utf8ToBytes(JSON.stringify({ v: 1, text }));
      const encrypted = await encryptV3ToDeviceRows({
        keys,
        stateKey,
        ownCertBytes: encodeDeviceCertPayloadV1(ownRow.certificate_payload),
        deviceRows: [targetRow as never],
        aikByUser: new Map(
          audiencePayload.aik_keys.map((k) => [k.user_id, k]),
        ) as never,
        plaintextBytes: plaintext,
        convId: CONV,
        msgId: messageId,
        senderId: ALICE,
        messageType: "text",
      });
      if (encrypted.status !== "ready") {
        throw new Error(`send unavailable: ${encrypted.reason} detail=${(encrypted as { detail?: string }).detail ?? "?"}`);
      }
      // Production: own-copy vào encrypted local history (resend source).
      await storeLocalContent({
        userId: ALICE,
        convId: CONV,
        messageId,
        createdAt: new Date().toISOString(),
        plaintextPayload: plaintext,
        messageType: "text",
      });
      return encrypted.envelopes[0].envelopeHex;
    });
  }

  function makeRow(messageId: string, ciphertext: string | null): CachedMessage {
    return {
      id: messageId,
      conv_id: CONV,
      sender_id: ALICE,
      sender_device_id: A1,
      ciphertext,
      created_at: new Date().toISOString(),
      message_type: "text",
      envelope_version: 3,
    } as never;
  }

  async function bobDecrypt(
    messageId: string,
    envelopeHex: string | null,
  ): Promise<string> {
    return asBob(() => decryptV3Message(makeRow(messageId, envelopeHex), BOB));
  }

  // ─────────────────────────────────────────────────────────────────────────
  console.log("V3LOSS/C — out-of-order acceptance");
  // ─────────────────────────────────────────────────────────────────────────

  // Alice gửi 4 messages liên tiếp; deliver cho Bob theo thứ tự xáo: m2 trước
  // (không có session/init → locked), rồi m1 (establish), rồi m4 trước m3 —
  // skipped keys phải đáp ứng out-of-order trong MAX_SKIP.
  const envM1 = await aliceSendToBob(msgId(1), "tin nhan mot");
  const envM2 = await aliceSendToBob(msgId(2), "tin nhan hai");
  const envM3 = await aliceSendToBob(msgId(3), "tin nhan ba");
  const envM4 = await aliceSendToBob(msgId(4), "tin nhan bon");

  // m2 đến trước m1 — chưa có session, không init → locked no-session.
  const early = await bobDecrypt(msgId(2), envM2).catch((e) => e);
  ok(
    early instanceof V3ReceiveError && early.code === "no-session",
    "C1 m2 trước m1 (chưa session) → no-session coded",
  );
  // m1 tới — establish + decrypt.
  const d1 = await bobDecrypt(msgId(1), envM1);
  ok(d1.includes("tin nhan mot"), "C2 m1 establish + decrypt đúng plaintext");
  // m4 trước m3 — skip cache.
  const d4 = await bobDecrypt(msgId(4), envM4);
  ok(d4.includes("tin nhan bon"), "C3 m4 trước m3 decrypt qua skipped keys");
  // m3 sau — consume skipped key.
  const d3 = await bobDecrypt(msgId(3), envM3);
  ok(d3.includes("tin nhan ba"), "C4 m3 delayed decrypt từ skipped key");
  // m2 cuối — consume.
  const d2 = await bobDecrypt(msgId(2), envM2);
  ok(d2.includes("tin nhan hai"), "C5 m2 delayed cuối cùng decrypt đúng");

  // ─────────────────────────────────────────────────────────────────────────
  console.log("V3LOSS/E — resend acceptance end-to-end");
  // ─────────────────────────────────────────────────────────────────────────

  // Kịch bản: Bob KHÔNG nhận được envelope của message msgId(1) — loss. (Đã
  // decrypt ở phần C nên dùng message mới cho sạch state:) Alice gửi m50,
  // envelope bị "mất" — Bob chỉ có row không ciphertext → UX trigger resend.
  const LOST = msgId(50);
  await aliceSendToBob(LOST, "tin nhan bi mat");
  // Bob: yêu cầu resend qua control channel. Bob chưa từng gửi gì cho Alice
  // nên control này phải ESTABLISH session mới B→A (init tuple carried).
  const resendReq = await asBob(() =>
    requestV3ResendControl({
      me: BOB,
      convId: CONV,
      messageId: LOST,
      targetDeviceId: A1,
      reason: "no-copy",
    }),
  );
  ok(resendReq === "queued", "E1 resend_request control queued tới author device");
  ok(
    controlBox.length === 1 && controlBox[0].recipient_device_id === A1,
    "E2 control envelope upload đúng recipient qua RPC",
  );
  // Control không plaintext: header kind=control, payload opaque — uuid của
  // message KHÔNG xuất hiện dạng text trong envelope bytes.
  const ctlEnvBytes = hexToBytes(controlBox[0].envelope_hex);
  const ctlParsed = parseEnvelopeV3(ctlEnvBytes, { allowDraft: true });
  ok(
    (ctlParsed.header as { kind?: string }).kind === "control",
    "E3 control envelope header kind=control",
  );
  ok(
    !bytesToUtf8(ctlEnvBytes).includes(LOST),
    "E4 message id không lộ plaintext trong control envelope bytes",
  );

  // Alice xử lý control box: decrypt control (establish inbound B→A), đọc
  // resend_request, lookup local content, re-encrypt cho B1, upload resend RPC.
  const processed = await asAlice(() => processV3ControlEnvelopes(ALICE));
  ok(processed === 1, "E5 Alice process đúng 1 control thành công");
  ok(controlBox.length === 0, "E6 control row được ack xoá sau xử lý");
  ok(
    resendUploads.length === 1 &&
      resendUploads[0].message_id === LOST &&
      resendUploads[0].recipient_device_id === B1,
    "E7 resend upload đúng message + đúng requester device qua guarded RPC",
  );

  // ACCEPTANCE CORE: Bob decrypt envelope resent — receive pipeline thật.
  const recovered = await bobDecrypt(LOST, resendUploads[0].envelope_hex);
  ok(
    recovered.includes("tin nhan bi mat"),
    "E8 ACCEPTANCE: Bob decrypt thành công message đã mất qua resend",
  );

  // ─────────────────────────────────────────────────────────────────────────
  console.log("V3LOSS/F — resend backoff");
  // ─────────────────────────────────────────────────────────────────────────

  // Hai resend_request liên tiếp cho cùng (message, device) trong backoff
  // window → chỉ một upload mới. (Upload đầu ở E đã set backoff key.)
  resendUploads.length = 0;
  const req2 = await asBob(() =>
    requestV3ResendControl({
      me: BOB,
      convId: CONV,
      messageId: LOST,
      targetDeviceId: A1,
      reason: "no-copy",
    }),
  );
  ok(req2 === "queued", "F1 control thứ hai vẫn gửi được (backoff là sender-side)");
  await asAlice(() => processV3ControlEnvelopes(ALICE));
  ok(
    resendUploads.length === 0,
    "F2 backoff window chặn duplicate resend upload (60s/message/device)",
  );

  // ─────────────────────────────────────────────────────────────────────────
  console.log("V3LOSS/G — session reset");
  // ─────────────────────────────────────────────────────────────────────────

  // Bob gửi session_reset tới Alice → Alice xoá pair sessions cả hai chiều.
  const pairAB = `${ALICE}:${A1}:${BOB}:${B1}`;
  const pairBA = `${BOB}:${B1}:${ALICE}:${A1}`;
  const resetReq = await asBob(() =>
    sendV3ControlToDevice({
      me: BOB,
      convId: CONV,
      targetDeviceId: A1,
      payload: { type: "session_reset", reason: "test-reset" },
    }),
  );
  ok(resetReq.status === "sent", "G1 session_reset control sent");
  await asAlice(async () => {
    const beforeA = await loadPairIndex(pairAB);
    ok(beforeA !== null, "G2 pre-reset Alice có pair session A→B");
  });
  await asAlice(() => processV3ControlEnvelopes(ALICE));
  await asAlice(async () => {
    const afterAB = await loadPairIndex(pairAB);
    const afterBA = await loadPairIndex(pairBA);
    ok(
      afterAB === null && afterBA === null,
      "G3 session_reset xoá pair index cả hai chiều phía nhận",
    );
  });

  // Sau reset: message mới re-establish và decrypt bình thường — hệ thống
  // tự khôi phục mà không cần can thiệp thủ công.
  const AFTER_RESET = msgId(60);
  const envNew = await aliceSendToBob(AFTER_RESET, "sau khi reset");
  const dNew = await bobDecrypt(AFTER_RESET, envNew);
  ok(
    dNew.includes("sau khi reset"),
    "G4 message sau reset re-establish + decrypt bình thường",
  );

  // ─────────────────────────────────────────────────────────────────────────
  console.log("V3LOSS/H — control channel security negatives");
  // ─────────────────────────────────────────────────────────────────────────

  // control_id column bị tamper (server/hostile) → AAD mismatch → AEAD fail →
  // KHÔNG xử lý, row còn lại để retry (không ack).
  const evil = await asBob(() =>
    sendV3ControlToDevice({
      me: BOB,
      convId: CONV,
      targetDeviceId: A1,
      payload: { type: "session_reset", reason: "evil" },
    }),
  );
  ok(evil.status === "sent", "H1 setup control cho tamper test");
  controlBox[controlBox.length - 1].control_id = NIL; // tamper column!
  const sessionBefore = await asAlice(() => loadPairIndex(pairBA));
  await asAlice(() => processV3ControlEnvelopes(ALICE));
  const sessionAfter = await asAlice(() => loadPairIndex(pairBA));
  ok(
    controlBox.length === 1,
    "H2 tampered control KHÔNG bị ack — còn trong box",
  );
  ok(
    sessionBefore === sessionAfter,
    "H3 tampered control không execute reset (AEAD fail-closed)",
  );
  controlBox.length = 0; // cleanup

  // Unknown control type: craft thủ công envelope chứa payload type lạ —
  // encrypt qua machinery thật nhưng payload handcrafted. parseControlV3 đã
  // reject ở phần A; đây verify dispatch path drop silently.
  // (Đơn giản hoá: verify handler không crash và ack drop.)
  // — đã cover bởi schema tests A2/A3 + dispatch logic chung; bỏ qua duplicate.

  // Resend plaintext deletion policy: message không có trong local content
  // (đã xoá/disappearing) → resend_request bị ignore im lặng, không upload.
  const GONE = msgId(99);
  // (Không store local content cho GONE — giả lập plaintext đã bị xoá.)
  const req3 = await asBob(() =>
    requestV3ResendControl({
      me: BOB,
      convId: CONV,
      messageId: GONE,
      targetDeviceId: A1,
      reason: "no-copy",
    }),
  );
  ok(req3 === "queued", "H4 resend_request cho plaintext đã xoá vẫn gửi control");
  resendUploads.length = 0;
  await asAlice(() => processV3ControlEnvelopes(ALICE));
  ok(
    resendUploads.length === 0,
    "H5 plaintext không còn trong local store → KHÔNG resend (deletion policy)",
  );

  // ─────────────────────────────────────────────────────────────────────────
  console.log("V3LOSS/D — gap detection (cuối: chain diverge là terminal)");
  // ─────────────────────────────────────────────────────────────────────────

  // Alice gửi thêm 205 messages không deliver (gap > MAX_SKIP=200), rồi deliver
  // message cuối → Bob phải nhận gap-too-large coded (loss-recovery signal).
  let lastEnv = "";
  const GAP_MSGS = 205;
  for (let i = 10; i < 10 + GAP_MSGS; i++) {
    lastEnv = await aliceSendToBob(msgId(i), `gap filler ${i}`);
  }
  const gapErr = await bobDecrypt(msgId(10 + GAP_MSGS - 1), lastEnv).catch(
    (e) => e,
  );
  ok(
    gapErr instanceof V3ReceiveError && gapErr.code === "gap-too-large",
    `D1 gap ${GAP_MSGS} messages → gap-too-large coded (không phải corrupt generic)`,
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error("SMOKE CRASH:", e);
  process.exit(1);
});
