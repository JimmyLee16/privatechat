// Generate frozen golden vector TV-ENVELOPE-V3-MSG (M0-PR4, RFC 006 §7/§13).
//
// IMPORTANT: this generator intentionally does NOT import lib/crypto/envelope-v3.ts.
// It constructs the wire prefix/AAD directly and encrypts with WebCrypto so the
// frozen bytes are produced independently of the implementation they validate.
// Re-running this file is a RE-FREEZE decision; do not run in normal verify flow.

import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const keys = JSON.parse(readFileSync(join(here, "keys.json"), "utf8"));

const te = new TextEncoder();

function b64url(bytes) {
  return Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function b64urlToBytes(value) {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return new Uint8Array(Buffer.from(b64 + "=".repeat((4 - (b64.length % 4)) % 4), "base64"));
}

function hex(bytes) {
  return Buffer.from(bytes).toString("hex");
}

function concat(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const suite = "PC-C2P";
const suiteNumeric = 0x0002;
const headerCanonical = '{"dem":"AES-256-GCM","kind":"msg","suite":"PC-C2P","v":3}';
const headerBytes = te.encode(headerCanonical);
if (headerBytes.length < 1 || headerBytes.length > 4096) {
  throw new Error("fixture header length outside 1..4096");
}

// Fixed TEST-ONLY nonce bytes 00..0b. Never reuse a fixed nonce outside vectors.
const nonce = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

const context = {
  conv: "11111111-1111-4111-8111-111111111111",
  msg: "22222222-2222-4222-8222-222222222222",
  sender: "33333333-3333-4333-8333-333333333333",
  key_version: 1,
  type: "text",
};

// Exact interpretation frozen by this vector: lines joined with LF separators,
// no trailing LF after the final line.
const contextLines = [
  "privatechat/aad-context/msg/v3",
  `conv=${context.conv}`,
  `msg=${context.msg}`,
  `sender=${context.sender}`,
  `key_version=${context.key_version}`,
  `type=${context.type}`,
].join("\n");

const plaintextUtf8 = '{"text":"Xin chào — envelope v3 ❄","reply_to":null}';
const plaintext = te.encode(plaintextUtf8);

// magic "PCENV03\0" || suite u16be || header_len u16be || raw header || nonce
const fixedPrefix = new Uint8Array(12);
fixedPrefix.set(te.encode("PCENV03\0"), 0);
fixedPrefix[8] = (suiteNumeric >>> 8) & 0xff;
fixedPrefix[9] = suiteNumeric & 0xff;
fixedPrefix[10] = (headerBytes.length >>> 8) & 0xff;
fixedPrefix[11] = headerBytes.length & 0xff;
const envelopePrefix = concat(fixedPrefix, headerBytes, nonce);

// AAD = UTF8("privatechat/envelope-v3\0") || envelope_prefix || UTF8(context_lines)
const aad = concat(
  te.encode("privatechat/envelope-v3\0"),
  envelopePrefix,
  te.encode(contextLines),
);

const senderKey = b64urlToBytes(keys.sender_key_raw_base64url);
if (senderKey.length !== 32) throw new Error("sender key fixture must be 32 bytes");
const key = await crypto.subtle.importKey("raw", senderKey, "AES-GCM", false, ["encrypt"]);
const ciphertextBody = new Uint8Array(
  await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: nonce,
      additionalData: aad,
      tagLength: 128,
    },
    key,
    plaintext,
  ),
);
const envelope = concat(envelopePrefix, ciphertextBody);

const fixture = {
  vector: "TV-ENVELOPE-V3-MSG",
  test_only: true,
  description:
    "Envelope v3 msg golden vector: PCENV03\\0 + strict canonical JSON header + 12-byte nonce + AES-256-GCM ciphertext/tag. AAD binds domain, full raw envelope prefix, and msg context lines.",
  generation: {
    generated_by: "test-vectors/crypto/generate-envelope-v3-vector.mjs",
    independence_note:
      "Generated directly with WebCrypto and manual byte concatenation; lib/crypto/envelope-v3.ts was not imported or trusted.",
    warning:
      "Frozen regression bytes. Do not regenerate/edit unless a reviewed re-freeze decision is made. All key material is TEST-ONLY.",
  },
  inputs: {
    suite,
    suite_numeric_id: suiteNumeric,
    suite_numeric_hex: "0x0002",
    sender_key_ref: "keys.json:sender_key_raw_base64url",
    nonce_base64url: b64url(nonce),
    plaintext_utf8: plaintextUtf8,
    plaintext_base64url: b64url(plaintext),
    context,
  },
  header_canonical: headerCanonical,
  header_len_bytes: headerBytes.length,
  header_utf8_hex: hex(headerBytes),
  context_lines: contextLines,
  context_lines_utf8_hex: hex(te.encode(contextLines)),
  aad_base64url: b64url(aad),
  envelope_prefix_base64url: b64url(envelopePrefix),
  iv_base64url: b64url(nonce),
  ciphertext_body_base64url: b64url(ciphertextBody),
  envelope_base64url: b64url(envelope),
  envelope_len_bytes: envelope.length,
  notes: [
    "TEST-ONLY: sender key comes from keys.json frozen test material; no production secret is present.",
    "iv_base64url is the external DB iv copy and must byte-match the nonce inside the envelope.",
    "context_lines are LF-joined with no trailing LF; exact bytes are frozen in context_lines_utf8_hex.",
    "Expected negative checks: wrong external iv, wrong context, bit-flipped header/ciphertext/tag, noncanonical or duplicate-key or unknown-field header, numeric/string suite mismatch, unknown suite, truncated prefix/header/nonce/tag all reject.",
  ],
};

writeFileSync(
  join(here, "envelope-v3.json"),
  `${JSON.stringify(fixture, null, 2)}\n`,
  "utf8",
);
console.log(`wrote envelope-v3.json (${envelope.length} envelope bytes)`);
