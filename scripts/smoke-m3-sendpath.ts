// Integration smoke: v3 send-path crypto roundtrip (M3-PR3 acceptance).
// Simulate 2 accounts / 3 devices: Alice (A1 sending, A2 own-copy), Bob (B1).
// Chứng minh: outbound session → fanout encrypt → inbound session → decrypt
// roundtrip đúng cả recipient copy lẫn own-copy, out-of-order, wrong-recipient
// binding fail-closed. Chạy: npx tsx scripts/smoke-m3-sendpath.ts
import webcrypto from "node:crypto";
import {
  generateIdentityKeyPair,
  exportPublicKeyJwk,
  type IdentityPublicJwk,
} from "../lib/crypto/identity";
import {
  generateEcdsaP256KeyPair,
  signDeviceCertV1,
  encodeDeviceCertPayloadV1,
  type DeviceCertPayloadV1,
} from "../lib/crypto/device-cert";
import {
  establishOutboundSession,
  establishInboundSession,
} from "../lib/crypto/session-setup";
import { encryptFanout, type FanoutSessionEntry } from "../lib/crypto/fanout";
import {
  parseEnvelopeV3,
  openEnvelopeV3,
  type EnvelopeV3MsgHeader,
} from "../lib/crypto/envelope-v3";
import {
  buildMessageV3ContextLines,
  parseMessageV3Init,
  decodeRatchetPublicJwk,
} from "../lib/crypto/message-v3";
import { drDeriveRecvKey } from "../lib/crypto/double-ratchet";
import { utf8ToBytes, bytesToHex } from "../lib/crypto/encoding";
import type { ClaimedPrekeyBundle } from "../lib/crypto/x3dh";
import { signSpk } from "../lib/crypto/prekeys";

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

// ---------- simulated device/account ----------

const ALICE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const A1 = "a1111111-1111-4111-8111-111111111111";
const A2 = "a2222222-2222-4222-8222-222222222222";
const B1 = "b1111111-1111-4111-8111-111111111111";
const CONV = "c1111111-1111-4111-8111-111111111111";
const NOW = 1_760_000_000;

interface SimDevice {
  account: string;
  deviceId: string;
  dak: CryptoKeyPair;
  dakJwk: IdentityPublicJwk;
  dsk: CryptoKeyPair;
  dskJwk: IdentityPublicJwk;
  certPayload: DeviceCertPayloadV1;
  certBytes: Uint8Array;
  certSignatureHex: string;
  spk: CryptoKeyPair;
  spkJwk: IdentityPublicJwk;
  spkId: string;
  spkSerial: number;
  opk: CryptoKeyPair;
  opkJwk: IdentityPublicJwk;
  opkId: string;
}

async function makeDevice(
  account: string,
  deviceId: string,
  aikPrivate: CryptoKey,
  serialBase: number,
): Promise<SimDevice> {
  const dak = await generateIdentityKeyPair();
  const dsk = await generateEcdsaP256KeyPair({});
  const spk = await generateIdentityKeyPair();
  const opk = await generateIdentityKeyPair();
  const dakJwk = await exportPublicKeyJwk(dak.publicKey);
  const dskJwkRaw = (await crypto.subtle.exportKey("jwk", dsk.publicKey)) as JsonWebKey;
  const dskJwk = {
    kty: dskJwkRaw.kty, crv: dskJwkRaw.crv, x: dskJwkRaw.x, y: dskJwkRaw.y,
    ext: true, key_ops: [],
  } as IdentityPublicJwk;
  const certPayload: DeviceCertPayloadV1 = {
    v: 1,
    suite: "pc-dr-p256-v1",
    account,
    device: deviceId,
    aik_epoch: 1,
    cert_serial: serialBase,
    dak: dakJwk,
    dsk: { ...dskJwk, ext: true, key_ops: [] },
    created_at: NOW - 1000,
    expires_at: NOW + 30 * 24 * 3600,
    capabilities: ["env-v3", "pc-dr-p256-v1"],
  };
  const signed = await signDeviceCertV1({ payload: certPayload, aikPrivateKey: aikPrivate });
  return {
    account,
    deviceId,
    dak,
    dakJwk,
    dsk,
    dskJwk: certPayload.dsk,
    certPayload,
    certBytes: encodeDeviceCertPayloadV1(certPayload),
    certSignatureHex: bytesToHex(signed.signature),
    spk,
    spkJwk: await exportPublicKeyJwk(spk.publicKey),
    spkId: `spk-${deviceId.slice(0, 8)}`,
    spkSerial: serialBase,
    opk,
    opkJwk: await exportPublicKeyJwk(opk.publicKey),
    opkId: `opk-${deviceId.slice(0, 8)}`,
  };
}

/** Bundle shape như server claim RPC trả — SPK signature thật ký bằng DSK. */
async function bundleOf(dev: SimDevice, useOpk: boolean): Promise<ClaimedPrekeyBundle> {
  const spkSig = await signSpk({
    deviceId: dev.deviceId,
    spkId: dev.spkId,
    spkPublicKey: dev.spkJwk,
    validFromUnix: NOW - 1000,
    validUntilUnix: NOW + 30 * 24 * 3600,
    dskPrivateKey: dev.dsk.privateKey,
  });
  return {
    device: {
      id: dev.deviceId,
      account: dev.account,
      suite: "pc-dr-p256-v1",
      aik_epoch: 1,
      cert_serial: dev.certPayload.cert_serial,
      dak: dev.dakJwk,
      dsk: dev.dskJwk,
      cert_payload: dev.certPayload,
      cert_signature: dev.certSignatureHex,
    },
    spk: {
      id: dev.spkId,
      public_key: dev.spkJwk,
      signature: bytesToHex(spkSig),
      serial: dev.spkSerial,
      valid_from_unix: NOW - 1000,
      valid_until_unix: NOW + 30 * 24 * 3600,
    },
    opk: useOpk ? { id: dev.opkId, public_key: dev.opkJwk } : null,
    degraded: false,
  };
}

const OPTS = { allowDraftForTest: true } as const;
const SUITE = "PC-C2P";

async function main(): Promise<void> {
  // ---------- setup identities ----------
  const aikAlice = await generateEcdsaP256KeyPair({});
  const aikBob = await generateEcdsaP256KeyPair({});
  const canonicalize = (jwk: JsonWebKey): IdentityPublicJwk => ({
    kty: jwk.kty,
    crv: jwk.crv,
    x: jwk.x,
    y: jwk.y,
    ext: true,
    key_ops: [],
  });
  const aikAlicePubJwk = canonicalize(await crypto.subtle.exportKey("jwk", aikAlice.publicKey));
  const aikBobPubJwk = canonicalize(await crypto.subtle.exportKey("jwk", aikBob.publicKey));

  const devA1 = await makeDevice(ALICE, A1, aikAlice.privateKey, 1);
  const devA2 = await makeDevice(ALICE, A2, aikAlice.privateKey, 2);
  const devB1 = await makeDevice(BOB, B1, aikBob.privateKey, 1);

  console.log("outbound session establishment:");
  // ---------- alice establishes outbound sessions to B1, A2, A1(self) ----------
  async function outbound(
    target: SimDevice,
    targetAikJwk: IdentityPublicJwk,
    useOpk: boolean,
  ) {
    const ek = await generateIdentityKeyPair();
    return establishOutboundSession({
      ourDakPrivateKey: devA1.dak.privateKey,
      ekPrivateKey: ek.privateKey,
      ekPublicJwk: await exportPublicKeyJwk(ek.publicKey),
      initiatorAccount: ALICE,
      initiatorDevice: A1,
      initiatorCertCanonicalBytes: devA1.certBytes,
      responderCertCanonicalBytes: target.certBytes,
      bundle: await bundleOf(target, useOpk),
      responderAikPublicKey: targetAikJwk,
      nowUnix: NOW,
    });
  }
  const sessToB1 = await outbound(devB1, aikBobPubJwk, true);
  const sessToA2 = await outbound(devA2, aikAlicePubJwk, true);
  const sessToSelf = await outbound(devA1, aikAlicePubJwk, false);
  ok(sessToB1.sessionId.length > 8, "session toi B1 establish");
  ok(sessToB1.init.opk === devB1.opkId, "init tuple opk khop bundle");
  ok(sessToSelf.init.opk === null, "self-session khong OPK (degenerate)");
  ok(
    sessToB1.sessionId !== sessToA2.sessionId,
    "sessions khac device-pair khac session id",
  );

  // ---------- fanout encrypt ----------
  console.log("fanout encryption:");
  const plaintext = utf8ToBytes("xin chao tu alice");
  const msgId = "d1111111-1111-4111-8111-111111111111";
  const sessions: FanoutSessionEntry[] = [
    {
      deviceId: B1,
      accountId: BOB,
      sessionId: sessToB1.sessionId,
      state: sessToB1.state,
      pendingInit: sessToB1.init,
    },
    {
      deviceId: A2,
      accountId: ALICE,
      sessionId: sessToA2.sessionId,
      state: sessToA2.state,
      pendingInit: sessToA2.init,
    },
    {
      deviceId: A1,
      accountId: ALICE,
      sessionId: sessToSelf.sessionId,
      state: sessToSelf.state,
      pendingInit: sessToSelf.init,
    },
  ];
  const fanout = await encryptFanout(
    {
      plaintext,
      conv: CONV,
      msg: msgId,
      senderAccount: ALICE,
      senderDevice: A1,
      messageType: "text",
      sessions,
      suite: SUITE,
    },
    OPTS,
  );
  ok(fanout.envelopes.length === 3, "fanout produce 3 envelopes");
  ok(
    new Set(fanout.envelopes.map((e) => bytesToHex(e.envelope))).size === 3,
    "3 envelopes khac nhau (per-device crypto)",
  );
  ok(
    fanout.envelopes.every((e) => e.carriedInit),
    "first message cua moi session deu carry init",
  );

  // ---------- bob inbound: establish + decrypt ----------
  console.log("bob inbound roundtrip:");
  const bobEnv = fanout.envelopes.find((e) => e.deviceId === B1)!;
  const parsed = parseEnvelopeV3(bobEnv.envelope, OPTS);
  const header = parsed.header as EnvelopeV3MsgHeader;
  const init = parseMessageV3Init(header);
  ok(init !== undefined, "bob thay init tuple trong first envelope");
  const bobInbound = await establishInboundSession({
    ourDakPrivateKey: devB1.dak.privateKey,
    ourSpkPrivateKey: devB1.spk.privateKey,
    ourOpkPrivateKey: devB1.opk.privateKey,
    ourSpkPublicKey: devB1.spk.publicKey,
    initiatorDakPublicJwk: devA1.dakJwk,
    init: init!,
    initiatorAccount: ALICE,
    initiatorDevice: A1,
    responderAccount: BOB,
    responderDevice: B1,
    initiatorCertCanonicalBytes: devA1.certBytes,
    responderCertCanonicalBytes: devB1.certBytes,
    initiatorRatchetPublicJwk: decodeRatchetPublicJwk(header.rpk!),
  });
  ok(
    bobInbound.sessionId === sessToB1.sessionId,
    "session id 2 phia khop nhau (x3dh deterministic)",
  );

  const bobBinding = {
    conv: CONV,
    msg: msgId,
    senderAccount: ALICE,
    senderDevice: A1,
    recipientAccount: BOB,
    recipientDevice: B1,
    messageType: "text",
  };
  const bobCtx = buildMessageV3ContextLines(bobBinding, parsed.headerBytes);
  const { mk, commit } = await drDeriveRecvKey(bobInbound.state, {
    rpk: decodeRatchetPublicJwk(header.rpk!),
    pn: header.pn!,
    n: header.n!,
  });
  const opened = await openEnvelopeV3(
    { envelope: bobEnv.envelope, key: mk, contextLines: bobCtx },
    OPTS,
  );
  commit();
  ok(
    new TextDecoder().decode(opened.plaintext) === "xin chao tu alice",
    "BOB DECRYPT ROUNDTRIP THANH CONG",
  );

  // ---------- own-copy roundtrip tren A2 ----------
  console.log("own-copy roundtrip:");
  const a2Env = fanout.envelopes.find((e) => e.deviceId === A2)!;
  const parsedA2 = parseEnvelopeV3(a2Env.envelope, OPTS);
  const headerA2 = parsedA2.header as EnvelopeV3MsgHeader;
  const initA2 = parseMessageV3Init(headerA2);
  const a2Inbound = await establishInboundSession({
    ourDakPrivateKey: devA2.dak.privateKey,
    ourSpkPrivateKey: devA2.spk.privateKey,
    ourOpkPrivateKey: devA2.opk.privateKey,
    ourSpkPublicKey: devA2.spk.publicKey,
    initiatorDakPublicJwk: devA1.dakJwk,
    init: initA2!,
    initiatorAccount: ALICE,
    initiatorDevice: A1,
    responderAccount: ALICE,
    responderDevice: A2,
    initiatorCertCanonicalBytes: devA1.certBytes,
    responderCertCanonicalBytes: devA2.certBytes,
    initiatorRatchetPublicJwk: decodeRatchetPublicJwk(headerA2.rpk!),
  });
  const a2Ctx = buildMessageV3ContextLines(
    { ...bobBinding, recipientAccount: ALICE, recipientDevice: A2 },
    parsedA2.headerBytes,
  );
  const a2Derive = await drDeriveRecvKey(a2Inbound.state, {
    rpk: decodeRatchetPublicJwk(headerA2.rpk!),
    pn: headerA2.pn!,
    n: headerA2.n!,
  });
  const openedA2 = await openEnvelopeV3(
    { envelope: a2Env.envelope, key: a2Derive.mk, contextLines: a2Ctx },
    OPTS,
  );
  a2Derive.commit();
  ok(
    new TextDecoder().decode(openedA2.plaintext) === "xin chao tu alice",
    "A2 OWN-COPY ROUNDTRIP THANH CONG",
  );

  // ---------- wrong recipient binding fail ----------
  console.log("cross-device copy protection:");
  let crossFailed = false;
  try {
    // Thu mo envelope cua bob bang binding cua A2 — server copy attack
    const evilCtx = buildMessageV3ContextLines(
      { ...bobBinding, recipientAccount: ALICE, recipientDevice: A2 },
      parsed.headerBytes,
    );
    await openEnvelopeV3({ envelope: bobEnv.envelope, key: mk, contextLines: evilCtx }, OPTS);
  } catch {
    crossFailed = true;
  }
  // mk da dung o lan dau — dung lai lan nua chi de test binding (mk van valid bytes)
  ok(crossFailed, "copy envelope cua bob sang binding A2 -> AEAD fail");

  // ---------- out-of-order multi-message ----------
  console.log("out-of-order delivery:");
  async function sendOne(text: string, msgIdN: string) {
    const pt = utf8ToBytes(text);
    const result = await encryptFanout(
      {
        plaintext: pt,
        conv: CONV,
        msg: msgIdN,
        senderAccount: ALICE,
        senderDevice: A1,
        messageType: "text",
        sessions: [
          {
            deviceId: B1,
            accountId: BOB,
            sessionId: sessToB1.sessionId,
            state: sessToB1.state,
            pendingInit: null, // init chi first message
          },
        ],
        suite: SUITE,
      },
      OPTS,
    );
    return { env: result.envelopes[0].envelope, msgId: msgIdN };
  }
  const m1 = await sendOne("tin 1", "e1111111-1111-4111-8111-111111111111");
  const m2 = await sendOne("tin 2", "e2222222-2222-4222-8222-222222222222");
  const m3 = await sendOne("tin 3", "e3333333-3333-4333-8333-333333333333");

  async function bobDecrypt(env: Uint8Array, msgIdN: string): Promise<string> {
    const p = parseEnvelopeV3(env, OPTS);
    const h = p.header as EnvelopeV3MsgHeader;
    const ctx = buildMessageV3ContextLines(
      { ...bobBinding, msg: msgIdN },
      p.headerBytes,
    );
    const d = await drDeriveRecvKey(bobInbound.state, {
      rpk: decodeRatchetPublicJwk(h.rpk!),
      pn: h.pn!,
      n: h.n!,
    });
    const o = await openEnvelopeV3({ envelope: env, key: d.mk, contextLines: ctx }, OPTS);
    d.commit();
    return new TextDecoder().decode(o.plaintext);
  }

  // Deliver 1 → 3 → 2 (out of order)
  const t1 = await bobDecrypt(m1.env, m1.msgId);
  const t3 = await bobDecrypt(m3.env, m3.msgId);
  const t2 = await bobDecrypt(m2.env, m2.msgId);
  ok(t1 === "tin 1", "deliver tin 1 in-order");
  ok(t3 === "tin 3", "deliver tin 3 TRUOC tin 2 (skip cache)");
  ok(t2 === "tin 2", "deliver tin 2 sau — skipped key cache hit");

  // ---------- second message khong carry init ----------
  console.log("init discipline:");
  const p2 = parseEnvelopeV3(m1.env, OPTS);
  const h2 = p2.header as EnvelopeV3MsgHeader;
  ok(parseMessageV3Init(h2) === undefined, "message sau first khong carry init");

  console.log(`\n${passed}/${passed + failed} checks passed`);
  if (failed > 0) {
    console.error("FAILED");
    process.exit(1);
  }
  console.log("ALL PASSED");
}

main().catch((error) => {
  console.error("smoke-m3-sendpath fatal:", error);
  process.exit(1);
});
