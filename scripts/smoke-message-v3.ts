// Smoke test message-v3 parser/routing layer (M3-PR1).
// Chạy: npx tsx scripts/smoke-message-v3.ts
import webcrypto from "node:crypto";
import {
  detectMessageWireVersion,
  buildMessageV3HeaderInput,
  buildMessageV3ContextLines,
  encodeRatchetPublicJwk,
  decodeRatchetPublicJwk,
  sealMessageV3,
  openMessageV3,
  MESSAGE_V3_CONTEXT_DOMAIN,
  MESSAGE_V3_MAX_HEADER_BYTES,
  MessageV3Error,
  type MessageV3AadBinding,
} from "../lib/crypto/message-v3";
import {
  buildCanonicalHeaderV3,
  parseEnvelopeV3,
  EnvelopeV3Error,
} from "../lib/crypto/envelope-v3";
import { generateIdentityKeyPair, exportPublicKeyJwk } from "../lib/crypto/identity";
import { utf8ToBytes, bytesToBase64Url, randomBytes, canonicalJson } from "../lib/crypto/encoding";
import type { IdentityPublicJwk } from "../lib/crypto/identity";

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

async function throwsCode(
  fn: () => unknown | Promise<unknown>,
  code: string,
  name: string,
): Promise<void> {
  try {
    await fn();
  } catch (error) {
    const actual =
      error instanceof MessageV3Error || error instanceof EnvelopeV3Error
        ? error.code
        : `other:${(error as Error).message}`;
    ok(actual === code, `${name} (mong ${code}, nhan ${actual})`);
    return;
  }
  failed++;
  console.error(`  FAIL ${name} (mong throw ${code}, nhung khong throw)`);
}

const SUITE = "PC-C2P";
const OPTS = { allowDraftForTest: true } as const;

const BINDING: MessageV3AadBinding = {
  conv: "11111111-1111-4111-8111-111111111111",
  msg: "22222222-2222-4222-8222-222222222222",
  senderAccount: "33333333-3333-4333-8333-333333333333",
  senderDevice: "44444444-4444-4444-8444-444444444444",
  recipientAccount: "55555555-5555-4555-8555-555555555555",
  recipientDevice: "66666666-6666-4666-8666-666666666666",
  messageType: "text",
};

async function makeJwk(): Promise<IdentityPublicJwk> {
  return exportPublicKeyJwk((await generateIdentityKeyPair()).publicKey);
}

async function main(): Promise<void> {
  const rpkA = await makeJwk();
  const ekA = await makeJwk();
  const key = randomBytes(32);
  const plaintext = utf8ToBytes("hello ratchet world");
  const sessionId = bytesToBase64Url(randomBytes(16));

  // ---------- 1. routing detection ----------
  console.log("routing detection:");
  ok(detectMessageWireVersion(utf8ToBytes("PCENV03\0abc")) === 3, "PCENV03 -> v3");
  ok(detectMessageWireVersion(utf8ToBytes("PCMSG02\0abc")) === 2, "PCMSG02 -> v2");
  ok(detectMessageWireVersion(utf8ToBytes("rawciphertext")) === 1, "raw -> v1");
  ok(detectMessageWireVersion(new Uint8Array(0)) === 1, "empty -> v1 legacy");
  ok(detectMessageWireVersion(utf8ToBytes("PCENV03")) === 1, "magic bi cat ngan -> khong phai v3");

  // ---------- 2. jwk roundtrip ----------
  console.log("ratchet jwk encoding:");
  const encoded = encodeRatchetPublicJwk(rpkA);
  const decoded = decodeRatchetPublicJwk(encoded);
  ok(canonicalJson(decoded) === canonicalJson(rpkA), "jwk decode(encode) = identity");
  ok(
    encodeRatchetPublicJwk(rpkA) === encodeRatchetPublicJwk(rpkA),
    "encode deterministic (canonical)",
  );
  await throwsCode(
    () => decodeRatchetPublicJwk("!!!invalid"),
    "msgv3-jwk-invalid",
    "bad base64url reject",
  );
  const notJwk = bytesToBase64Url(utf8ToBytes('{"kty":"EC","x":"a"}'));
  await throwsCode(
    () => decodeRatchetPublicJwk(notJwk),
    "msgv3-jwk-invalid",
    "jwk thieu keys reject",
  );
  const extraKeys = bytesToBase64Url(
    utf8ToBytes(
      JSON.stringify({ crv: "P-256", ext: true, key_ops: [], kty: "EC", x: "a", y: "b", evil: 1 }),
    ),
  );
  await throwsCode(
    () => decodeRatchetPublicJwk(extraKeys),
    "msgv3-jwk-invalid",
    "jwk extra field reject (injective encoding)",
  );

  // ---------- 3. header input coherence ----------
  console.log("header coherence:");
  const ratchet = { rpk: rpkA, pn: 0, n: 12 };
  const input = buildMessageV3HeaderInput(SUITE, {
    sessionId,
    ratchet,
    init: { ek: ekA, spk: "spk-1", opk: null },
  });
  ok(input.iopk === "", "opk null -> empty string wire encoding");
  await throwsCode(
    () =>
      buildMessageV3HeaderInput(SUITE, { sessionId: "x", ratchet }),
    "msgv3-input-invalid",
    "session id qua ngan reject",
  );
  await throwsCode(
    () =>
      buildMessageV3HeaderInput(SUITE, {
        sessionId,
        ratchet: { rpk: rpkA, pn: -1, n: 0 },
      }),
    "msgv3-input-invalid",
    "pn am reject",
  );
  await throwsCode(
    () =>
      buildMessageV3HeaderInput(SUITE, {
        sessionId,
        ratchet,
        init: { ek: ekA, spk: "bad spk!", opk: null },
      }),
    "msgv3-init-invalid",
    "spk charset xau reject",
  );

  // ---------- 4. seal/open roundtrip ----------
  console.log("seal/open roundtrip:");
  const sealed = await sealMessageV3(
    {
      suite: SUITE,
      key,
      nonce: randomBytes(12),
      plaintext,
      header: { sessionId, ratchet, init: { ek: ekA, spk: "spk-1", opk: "opk-9" } },
      binding: BINDING,
    },
    OPTS,
  );
  const opened = await openMessageV3(sealed.envelope, key, BINDING, OPTS);
  ok(
    new TextDecoder().decode(opened.plaintext) === "hello ratchet world",
    "plaintext roundtrip",
  );
  ok(opened.sessionId === sessionId, "session id roundtrip");
  ok(opened.ratchet.pn === 0 && opened.ratchet.n === 12, "counters roundtrip");
  ok(
    canonicalJson(opened.ratchet.rpk) === canonicalJson(rpkA),
    "rpk roundtrip canonical-exact",
  );
  ok(opened.init !== undefined, "init present trong first message");
  ok(opened.init?.spk === "spk-1" && opened.init?.opk === "opk-9", "init ids roundtrip");

  // Không init — message thường
  const sealed2 = await sealMessageV3(
    {
      suite: SUITE,
      key,
      nonce: randomBytes(12),
      plaintext,
      header: { sessionId, ratchet: { rpk: rpkA, pn: 12, n: 0 } },
      binding: BINDING,
    },
    OPTS,
  );
  const opened2 = await openMessageV3(sealed2.envelope, key, BINDING, OPTS);
  ok(opened2.init === undefined, "non-first message khong co init");

  // ---------- 5. AAD binding ----------
  console.log("aad binding:");
  await throwsCode(
    () =>
      openMessageV3(
        sealed.envelope,
        key,
        { ...BINDING, recipientDevice: "77777777-7777-4777-8777-777777777777" },
        OPTS,
      ),
    "envelope-aead-failed",
    "copy envelope sang device khac -> AEAD fail",
  );
  await throwsCode(
    () =>
      openMessageV3(
        sealed.envelope,
        key,
        { ...BINDING, conv: "88888888-8888-4888-8888-888888888888" },
        OPTS,
      ),
    "envelope-aead-failed",
    "transplant sang conv khac -> AEAD fail",
  );
  await throwsCode(
    () =>
      openMessageV3(
        sealed.envelope,
        randomBytes(32),
        BINDING,
        OPTS,
      ),
    "envelope-aead-failed",
    "sai message key -> AEAD fail",
  );

  // Context lines exact format
  const headerBytes = utf8ToBytes(
    buildCanonicalHeaderV3(
      buildMessageV3HeaderInput(SUITE, { sessionId, ratchet }),
      OPTS,
    ),
  );
  const lines = buildMessageV3ContextLines(BINDING, headerBytes);
  ok(
    lines.startsWith(MESSAGE_V3_CONTEXT_DOMAIN + "\n{"),
    "context lines = domain + LF + canonical json",
  );
  ok(
    lines.includes('"recipient_device":"66666666-6666-4666-8666-666666666666"'),
    "context bind recipient device",
  );
  ok(
    lines.indexOf('"conv"') < lines.indexOf('"header_bytes_base64url"'),
    "canonical json keys sorted",
  );

  // ---------- 6. strict coherence ở envelope layer ----------
  console.log("envelope-level ratchet validation:");
  await throwsCode(
    () =>
      buildCanonicalHeaderV3(
        {
          kind: "msg",
          suite: SUITE,
          sid: sessionId,
          rpk: encodeRatchetPublicJwk(rpkA),
          pn: 0,
          // thiếu n — partial ratchet group
        },
        OPTS,
      ),
    "envelope-input-invalid",
    "partial ratchet group reject write-side",
  );
  await throwsCode(
    () =>
      buildCanonicalHeaderV3(
        {
          kind: "msg",
          suite: SUITE,
          iek: encodeRatchetPublicJwk(ekA),
          ispk: "spk-1",
          iopk: "",
          // init group không có ratchet group
        },
        OPTS,
      ),
    "envelope-input-invalid",
    "init khong ratchet reject",
  );

  // Read-side: canonical string với partial group bị reject
  const partialHeader =
    '{"dem":"AES-256-GCM","kind":"msg","n":0,"pn":0,"sid":"' +
    sessionId +
    '","suite":"PC-C2P","v":3}';
  const fakePrefix = new Uint8Array(8 + 2 + 2 + partialHeader.length + 12 + 16);
  fakePrefix.set(utf8ToBytes("PCENV03\0"), 0);
  const dv = new DataView(fakePrefix.buffer);
  dv.setUint16(8, 2, false); // numeric suite PC-C2P — schema check phải fire trước suite resolution
  dv.setUint16(10, partialHeader.length, false);
  fakePrefix.set(utf8ToBytes(partialHeader), 12);
  await throwsCode(
    () => parseEnvelopeV3(fakePrefix, OPTS),
    "envelope-header-unknown-field",
    "partial ratchet group reject read-side",
  );

  // ---------- 7. header cap ----------
  console.log("header cap:");
  ok(MESSAGE_V3_MAX_HEADER_BYTES === 2048, "cap = 2048 theo RFC sec.8.3");
  const bigSid = bytesToBase64Url(randomBytes(1600));
  await throwsCode(
    () =>
      sealMessageV3(
        {
          suite: SUITE,
          key,
          nonce: randomBytes(12),
          plaintext,
          header: { sessionId: bigSid, ratchet },
          binding: BINDING,
        },
        OPTS,
      ),
    "msgv3-input-invalid",
    "sid qua dai reject o input layer truoc",
  );

  // ---------- 8. backward compat ----------
  console.log("backward compat:");
  const plainHeader = buildCanonicalHeaderV3({ kind: "msg", suite: SUITE }, OPTS);
  ok(
    plainHeader === '{"dem":"AES-256-GCM","kind":"msg","suite":"PC-C2P","v":3}',
    "generic msg header khong doi (M0 vector shape)",
  );
  // sanity trên parse trực tiếp
  const parsedDirect = parseEnvelopeV3(sealed.envelope, OPTS);
  ok(
    parsedDirect.header.kind === "msg" && parsedDirect.header.sid !== undefined,
    "transport layer parse ratchet fields dung",
  );

  console.log(`\n${passed}/${passed + failed} checks passed`);
  if (failed > 0) {
    console.error("FAILED");
    process.exit(1);
  }
  console.log("ALL PASSED");
}

main().catch((error) => {
  console.error("smoke-message-v3 fatal:", error);
  process.exit(1);
});
