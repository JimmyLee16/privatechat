// Envelope v3 strict framing + AEAD helpers — M0-PR4, RFC 006 §7.
//
// Scope intentionally stops at envelope encode/decode/AEAD. Key establishment,
// transcript v3, payload schema validation và production message integration
// thuộc các PR sau. Module này fail-closed theo immutable suite registry:
// PC-C2P hiện là draft nên chỉ dùng được trong test khi caller truyền explicit
// `allowDraft`/`allowDraftForTest`.

import {
  getSuiteById,
  getSuiteByNumericId,
  lifecycleAllowsRead,
  lifecycleAllowsWrite,
  type AlgorithmSuite,
} from "./suites";
import { utf8ToBytes } from "./encoding";
import { aesGcmOpen, aesGcmSeal, importAesGcmKey } from "./providers";

/** ASCII magic `PCENV03\0` (8 bytes). */
export const ENVELOPE_V3_MAGIC = "PCENV03\0";
export const ENVELOPE_V3_MAGIC_BYTES = 8;
export const ENVELOPE_V3_MAX_HEADER_BYTES = 4096;
/** Domain prefix đứng trước envelope prefix trong AAD (RFC 006 §7.3). */
export const ENVELOPE_V3_AAD_DOMAIN = "privatechat/envelope-v3\0";

export type EnvelopeV3SuiteRef = string | number;
export type EnvelopeV3Kind = "msg" | "keywrap";
export type EnvelopeV3Bytes = Uint8Array | ArrayBuffer;

export interface EnvelopeV3Options {
  /**
   * Escape hatch TEST-ONLY cho suite lifecycle "draft" (hiện gồm PC-C2P).
   * Production phải để mặc định false → draft fail-closed.
   */
  allowDraft?: boolean;
  /** Alias rõ ràng cho test fixtures/smoke tests. */
  allowDraftForTest?: boolean;
}

export type EnvelopeV3ErrorCode =
  | "envelope-input-invalid"
  | "envelope-bad-magic"
  | "envelope-truncated"
  | "envelope-header-length-invalid"
  | "envelope-header-invalid-utf8"
  | "envelope-header-invalid-json"
  | "envelope-header-noncanonical"
  | "envelope-header-unknown-field"
  | "envelope-header-wrong-type"
  | "envelope-kind-unsupported"
  | "envelope-suite-unknown"
  | "envelope-suite-unsupported"
  | "envelope-suite-mismatch"
  | "envelope-suite-unavailable"
  | "envelope-nonce-length-mismatch"
  | "envelope-external-iv-mismatch"
  | "envelope-context-invalid"
  | "envelope-key-invalid"
  | "envelope-aead-failed";

export class EnvelopeV3Error extends Error {
  readonly code: EnvelopeV3ErrorCode;

  constructor(code: EnvelopeV3ErrorCode, message: string) {
    super(message);
    this.name = "EnvelopeV3Error";
    this.code = code;
  }
}

function fail(code: EnvelopeV3ErrorCode, message: string): never {
  throw new EnvelopeV3Error(code, message);
}

export interface EnvelopeV3MsgHeader {
  dem: "AES-256-GCM";
  kind: "msg" | "control";
  suite: string;
  v: 3;
  /**
   * Ratchet group (RFC 003 \u00a78.3, flat scalar encoding) — all-or-none:
   * sid = session id b64url, rpk = b64url(canonical JSON ratchet public JWK),
   * pn/n = chain counters. Vắng mặt toàn bộ = generic msg không ratchet.
   */
  sid?: string;
  rpk?: string;
  pn?: number;
  n?: number;
  /**
   * X3DH init group — all-or-none, chỉ hợp lệ khi ratchet group hiện diện.
   * iek = b64url(canonical JSON ephemeral public JWK), ispk = signed prekey
   * id, iopk = one-time prekey id (empty string = không dùng OPK).
   */
  iek?: string;
  ispk?: string;
  iopk?: string;
  /** Sender identity group (all-or-none) — crypto-sender thật, khác biệt
   *  với application-layer authorship khi backfill re-encrypt. */
  sa?: string;
  sd?: string;
}

export interface EnvelopeV3KeywrapHeader {
  artifact: string;
  dem: "AES-256-GCM";
  kem: string;
  kind: "keywrap";
  recipient: string;
  suite: string;
  v: 3;
}

export type EnvelopeV3Header =
  | EnvelopeV3MsgHeader
  | EnvelopeV3KeywrapHeader;

export interface EnvelopeV3MsgHeaderInput {
  kind: "msg" | "control";
  suite: EnvelopeV3SuiteRef;
  /** Optional vì output fixed là AES-256-GCM/v=3; nếu truyền thì phải đúng. */
  dem?: "AES-256-GCM";
  v?: 3;
  /** Ratchet group — all-or-none (xem EnvelopeV3MsgHeader). */
  sid?: string;
  rpk?: string;
  pn?: number;
  n?: number;
  /** Init group — all-or-none, requires ratchet group. */
  iek?: string;
  ispk?: string;
  iopk?: string;
  /** Sender identity group — all-or-none, requires ratchet group. */
  sa?: string;
  sd?: string;
}

export interface EnvelopeV3KeywrapHeaderInput {
  kind: "keywrap";
  suite: EnvelopeV3SuiteRef;
  recipient: string;
  /** Default "" cho static-nike không artifact. */
  artifact?: string;
  /** Default = establishment algorithm của suite trong registry. */
  kem?: string;
  dem?: "AES-256-GCM";
  v?: 3;
}

export type EnvelopeV3HeaderInput =
  | EnvelopeV3MsgHeaderInput
  | EnvelopeV3KeywrapHeaderInput;

export type EnvelopeV3HeaderSource = EnvelopeV3HeaderInput | string;

export interface ParsedEnvelopeV3 {
  suite: AlgorithmSuite;
  header: EnvelopeV3Header;
  /** Canonical strict JSON — byte-identical với headerBytes decoded UTF-8. */
  headerCanonical: string;
  headerBytes: Uint8Array;
  nonce: Uint8Array;
  /** AEAD ciphertext||tag, chưa tách tag. */
  ciphertext: Uint8Array;
  /** magic || u16 suite || u16 header_len || raw header || nonce. */
  prefix: Uint8Array;
  /** Copy của toàn bộ envelope input. */
  envelope: Uint8Array;
}

export interface EnvelopeV3MessageContext {
  conv: string;
  msg: string;
  sender: string;
  key_version: number;
  type: string;
}

export interface EnvelopeV3KeywrapContext {
  conv: string;
  owner: string;
  audience: string;
  key_version: number;
}

export interface SealedEnvelopeV3 extends ParsedEnvelopeV3 {
  aad: Uint8Array;
}

export interface OpenedEnvelopeV3 extends ParsedEnvelopeV3 {
  plaintext: Uint8Array;
  aad: Uint8Array;
}

// ---------- byte helpers ----------

function copyBytes(value: EnvelopeV3Bytes, field: string): Uint8Array {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value.slice(0));
  }
  return fail("envelope-input-invalid", `${field} phải là bytes`);
}

function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function magicBytes(): Uint8Array {
  return utf8ToBytes(ENVELOPE_V3_MAGIC);
}

function bytesEqualConstantTime(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// ---------- suite resolution (registry là nguồn truth duy nhất) ----------

type SuiteOperation = "read" | "write";

function draftAllowed(options: EnvelopeV3Options): boolean {
  return options.allowDraft === true || options.allowDraftForTest === true;
}

function resolveSuite(
  ref: EnvelopeV3SuiteRef,
  op: SuiteOperation,
  options: EnvelopeV3Options,
): AlgorithmSuite {
  const suite =
    typeof ref === "number" ? getSuiteByNumericId(ref) : getSuiteById(ref);
  if (!suite || suite.numericId === 0 || suite.numericId > 0xffff) {
    return fail("envelope-suite-unknown", "Suite envelope v3 không xác định");
  }
  if (suite.wireEnvelope !== 3) {
    return fail(
      "envelope-suite-unsupported",
      `Suite ${suite.id} không dùng envelope v3`,
    );
  }
  if (suite.aead.algorithm !== "AES-256-GCM") {
    return fail(
      "envelope-suite-unsupported",
      `Module này chỉ hỗ trợ AES-256-GCM, không hỗ trợ ${suite.aead.algorithm}`,
    );
  }
  if (suite.lifecycle === "forbidden") {
    return fail(
      "envelope-suite-unavailable",
      `Suite ${suite.id} bị forbidden`,
    );
  }
  if (suite.lifecycle === "draft") {
    if (draftAllowed(options)) return suite;
    return fail(
      "envelope-suite-unavailable",
      `Suite ${suite.id} đang draft — cần allowDraftForTest explicit`,
    );
  }
  if (suite.lifecycle === "experimental") {
    return fail(
      "envelope-suite-unavailable",
      `Suite ${suite.id} experimental cần gate riêng ngoài module này`,
    );
  }
  if (op === "read" && !lifecycleAllowsRead(suite.lifecycle)) {
    return fail(
      "envelope-suite-unavailable",
      `Suite ${suite.id} không được phép đọc`,
    );
  }
  if (op === "write" && !lifecycleAllowsWrite(suite.lifecycle)) {
    return fail(
      "envelope-suite-unavailable",
      `Suite ${suite.id} không được phép ghi`,
    );
  }
  return suite;
}

function assertHeaderSuiteSemantics(
  header: EnvelopeV3Header,
  suite: AlgorithmSuite,
): void {
  if (header.suite !== suite.id) {
    return fail(
      "envelope-suite-mismatch",
      "String suite trong header không khớp registry/numeric suite",
    );
  }
  if (header.dem !== suite.aead.algorithm) {
    return fail(
      "envelope-suite-mismatch",
      "dem trong header không khớp AEAD của suite",
    );
  }
  if (header.kind === "keywrap") {
    if (header.kem !== suite.establishment.algorithm) {
      return fail(
        "envelope-suite-mismatch",
        "kem trong keywrap header không khớp establishment algorithm",
      );
    }
    if (suite.establishment.artifact === "none" && header.artifact !== "") {
      return fail(
        "envelope-input-invalid",
        "Suite không artifact nhưng keywrap header có artifact",
      );
    }
    if (suite.establishment.artifact !== "none" && header.artifact === "") {
      return fail(
        "envelope-input-invalid",
        "Suite yêu cầu artifact nhưng keywrap artifact rỗng",
      );
    }
  }
}

// ---------- strict flat JSON/canonical header parser ----------

type JsonScalar = string | number;

function parseJsonStringAt(
  source: string,
  start: number,
): { value: string; end: number } {
  if (source[start] !== '"') {
    return fail("envelope-header-invalid-json", "JSON string expected");
  }
  let out = "";
  let i = start + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '"') return { value: out, end: i + 1 };
    if (ch === "\\") {
      const esc = source[i + 1];
      if (esc === undefined) {
        return fail("envelope-header-invalid-json", "Escape JSON bị cắt");
      }
      switch (esc) {
        case '"':
          out += '"';
          i += 2;
          break;
        case "\\":
          out += "\\";
          i += 2;
          break;
        case "/":
          out += "/";
          i += 2;
          break;
        case "b":
          out += "\b";
          i += 2;
          break;
        case "f":
          out += "\f";
          i += 2;
          break;
        case "n":
          out += "\n";
          i += 2;
          break;
        case "r":
          out += "\r";
          i += 2;
          break;
        case "t":
          out += "\t";
          i += 2;
          break;
        case "u": {
          const hex = source.slice(i + 2, i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            return fail(
              "envelope-header-invalid-json",
              "Unicode escape JSON malformed",
            );
          }
          out += String.fromCharCode(parseInt(hex, 16));
          i += 6;
          break;
        }
        default:
          return fail(
            "envelope-header-invalid-json",
            "Escape JSON không hợp lệ",
          );
      }
      continue;
    }
    if (source.charCodeAt(i) <= 0x1f) {
      return fail(
        "envelope-header-invalid-json",
        "Control character chưa escape trong JSON string",
      );
    }
    out += ch;
    i += 1;
  }
  return fail("envelope-header-invalid-json", "JSON string không kết thúc");
}

function parseJsonNumberAt(
  source: string,
  start: number,
): { value: number; end: number } {
  const match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(
    source.slice(start),
  );
  if (!match) {
    return fail("envelope-header-invalid-json", "JSON number malformed");
  }
  return { value: Number(match[0]), end: start + match[0].length };
}

/**
 * Parse object JSON phẳng chỉ gồm scalar string/number, đồng thời phát hiện
 * duplicate keys. Whitespace/escape/number form non-canonical bị reject sau
 * đó bằng exact comparison với JSON.stringify(sorted object).
 */
function parseFlatJsonObjectStrict(
  source: string,
): Record<string, JsonScalar> {
  let i = 0;
  if (source[i] !== "{") {
    return fail("envelope-header-invalid-json", "Header phải là JSON object");
  }
  i += 1;
  const entries = new Map<string, JsonScalar>();
  let previousKey: string | undefined;

  if (source[i] === "}") {
    i += 1;
  } else {
    for (;;) {
      const parsedKey = parseJsonStringAt(source, i);
      const key = parsedKey.value;
      i = parsedKey.end;
      if (entries.has(key)) {
        return fail(
          "envelope-header-invalid-json",
          "Header chứa duplicate key",
        );
      }
      if (previousKey !== undefined && key <= previousKey) {
        return fail(
          "envelope-header-noncanonical",
          "Header keys không sorted lexicographically",
        );
      }
      previousKey = key;
      if (source[i] !== ":") {
        return fail(
          "envelope-header-noncanonical",
          "Header JSON có whitespace hoặc thiếu ':' canonical",
        );
      }
      i += 1;

      let value: JsonScalar;
      if (source[i] === '"') {
        const parsedValue = parseJsonStringAt(source, i);
        value = parsedValue.value;
        i = parsedValue.end;
      } else if (source[i] === "-" || (source[i] >= "0" && source[i] <= "9")) {
        const parsedValue = parseJsonNumberAt(source, i);
        value = parsedValue.value;
        i = parsedValue.end;
      } else {
        return fail(
          "envelope-header-wrong-type",
          "Header chỉ cho phép scalar string/number",
        );
      }
      entries.set(key, value);

      if (source[i] === ",") {
        i += 1;
        continue;
      }
      if (source[i] === "}") {
        i += 1;
        break;
      }
      return fail(
        "envelope-header-noncanonical",
        "Header JSON có whitespace/trailing garbage hoặc thiếu delimiter",
      );
    }
  }

  if (i !== source.length) {
    return fail(
      "envelope-header-noncanonical",
      "Header JSON có trailing whitespace/garbage",
    );
  }

  const sorted: Record<string, JsonScalar> = {};
  for (const key of [...entries.keys()].sort()) sorted[key] = entries.get(key)!;
  const canonical = JSON.stringify(sorted);
  if (canonical !== source) {
    return fail(
      "envelope-header-noncanonical",
      "Header JSON không phải canonical encoding exact",
    );
  }
  return sorted;
}

function expectKeys(
  actual: readonly string[],
  expected: readonly string[],
): void {
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  ) {
    return fail(
      "envelope-header-unknown-field",
      `Header fields phải đúng exact: ${expected.join(",")}`,
    );
  }
}

function expectStringField(
  object: Record<string, JsonScalar>,
  field: string,
): string {
  const value = object[field];
  if (typeof value !== "string") {
    return fail(
      "envelope-header-wrong-type",
      `Header field ${field} phải là string`,
    );
  }
  return value;
}

function expectV3(object: Record<string, JsonScalar>): 3 {
  if (object.v !== 3) {
    return fail(
      "envelope-header-wrong-type",
      "Header field v phải là number literal 3",
    );
  }
  return 3;
}

function validateArtifactString(artifact: string): void {
  // RFC dùng base64url cho kem ciphertext. Empty hợp lệ cho static-nike.
  if (!/^[A-Za-z0-9_-]*$/.test(artifact)) {
    return fail(
      "envelope-header-wrong-type",
      "keywrap artifact phải là base64url không padding",
    );
  }
}

function expectB64urlField(
  object: Record<string, JsonScalar>,
  field: string,
): string {
  const value = expectStringField(object, field);
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length > 2048) {
    return fail(
      "envelope-header-wrong-type",
      `Header field ${field} phải là base64url không padding non-empty`,
    );
  }
  return value;
}

function expectPrekeyIdField(
  object: Record<string, JsonScalar>,
  field: string,
  allowEmpty = false,
): string {
  const value = expectStringField(object, field);
  if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length > 128) {
    return fail(
      "envelope-header-wrong-type",
      `Header field ${field} phải là prekey id base64url-safe`,
    );
  }
  if (!allowEmpty && value.length === 0) {
    return fail(
      "envelope-header-wrong-type",
      `Header field ${field} không được rỗng`,
    );
  }
  return value;
}

function expectCounterField(
  object: Record<string, JsonScalar>,
  field: string,
): number {
  const value = object[field];
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    return fail(
      "envelope-header-wrong-type",
      `Header field ${field} phải là counter non-negative safe integer`,
    );
  }
  return value;
}

function validateHeaderSchema(
  object: Record<string, JsonScalar>,
): EnvelopeV3Header {
  const keys = Object.keys(object).sort();
  const kindValue = object.kind;
  if (typeof kindValue !== "string") {
    return fail(
      "envelope-header-wrong-type",
      "Header field kind là required string",
    );
  }
  if (kindValue !== "msg" && kindValue !== "keywrap" && kindValue !== "control") {
    return fail(
      "envelope-kind-unsupported",
      `Envelope kind không được hỗ trợ: ${kindValue}`,
    );
  }

  // control share CHÍNH XÁC cấu trúc header với msg (base + ratchet group +
  // optional init/sender groups) — khác biệt duy nhất là payload schema
  // application-layer (RFC 003 §9.3). Ratchet group BẮT BUỘC cho control vì
  // control messages advance cùng DR chain với msg.
  if (kindValue === "msg" || kindValue === "control") {
    const baseKeys = ["dem", "kind", "suite", "v"];
    const ratchetKeys = ["dem", "kind", "n", "pn", "rpk", "sid", "suite", "v"];
    const initKeys = [
      "dem",
      "iek",
      "iopk",
      "ispk",
      "kind",
      "n",
      "pn",
      "rpk",
      "sid",
      "suite",
      "v",
    ];
    // Sender identity group sa/sd (M3-PR5, all-or-none, chỉ hợp lệ cùng
    // ratchet group): sender account/device THẬT của crypto layer. Backfill
    // re-encrypt cần phân biệt crypto-sender khỏi original author trong
    // message row — envelope không có fields này thì receive fallback row
    // metadata (legacy internal-only, semantic tương đương khi sender=author).
    const withSender = (list: string[]): string[] =>
      [...list, "sa", "sd"].sort();
    const keySig = keys.join(",");
    const isRatchet =
      keySig === ratchetKeys.join(",") || keySig === withSender(ratchetKeys).join(",");
    const isInit =
      keySig === initKeys.join(",") || keySig === withSender(initKeys).join(",");
    const hasSenderGroup = keySig.includes("sa") || keySig.includes("sd");
    if (!isRatchet && !isInit && keySig !== baseKeys.join(",")) {
      return fail(
        "envelope-header-unknown-field",
        "msg header fields phải là base, base+ratchet group (all-or-none) hoặc base+ratchet+init group",
      );
    }
    if (kindValue === "control" && !isRatchet && !isInit) {
      return fail(
        "envelope-input-invalid",
        "control header bắt buộc ratchet group — control messages ride DR chain",
      );
    }
    const dem = expectStringField(object, "dem");
    if (dem !== "AES-256-GCM") {
      return fail(
        "envelope-suite-unsupported",
        "msg dem hiện chỉ hỗ trợ AES-256-GCM",
      );
    }
    const header: EnvelopeV3MsgHeader = {
      dem,
      kind: kindValue as "msg" | "control",
      suite: expectStringField(object, "suite"),
      v: expectV3(object),
    };
    if (isRatchet || isInit) {
      header.sid = expectB64urlField(object, "sid");
      header.rpk = expectB64urlField(object, "rpk");
      header.pn = expectCounterField(object, "pn");
      header.n = expectCounterField(object, "n");
    }
    if (isInit) {
      header.iek = expectB64urlField(object, "iek");
      header.ispk = expectPrekeyIdField(object, "ispk");
      header.iopk = expectPrekeyIdField(object, "iopk", true);
    }
    if (hasSenderGroup && (isRatchet || isInit)) {
      header.sa = expectStringField(object, "sa");
      header.sd = expectStringField(object, "sd");
    }
    return header;
  }

  expectKeys(keys, [
    "artifact",
    "dem",
    "kem",
    "kind",
    "recipient",
    "suite",
    "v",
  ]);
  const artifact = expectStringField(object, "artifact");
  validateArtifactString(artifact);
  const dem = expectStringField(object, "dem");
  if (dem !== "AES-256-GCM") {
    return fail(
      "envelope-suite-unsupported",
      "keywrap dem hiện chỉ hỗ trợ AES-256-GCM",
    );
  }
  const recipient = expectStringField(object, "recipient");
  if (recipient.length === 0 || /[\r\n\0]/.test(recipient)) {
    return fail(
      "envelope-header-wrong-type",
      "keywrap recipient phải non-empty và không chứa control line break",
    );
  }
  return {
    artifact,
    dem,
    kem: expectStringField(object, "kem"),
    kind: "keywrap",
    recipient,
    suite: expectStringField(object, "suite"),
    v: expectV3(object),
  };
}

function canonicalizeHeader(header: EnvelopeV3Header): string {
  const scalar: Record<string, JsonScalar> =
    header.kind === "keywrap"
      ? {
          artifact: header.artifact,
          dem: header.dem,
          kem: header.kem,
          kind: header.kind,
          recipient: header.recipient,
          suite: header.suite,
          v: header.v,
        }
      : {
          dem: header.dem,
          kind: header.kind,
          suite: header.suite,
          v: header.v,
          ...(header.sid !== undefined
            ? {
                n: header.n!,
                pn: header.pn!,
                rpk: header.rpk,
                sid: header.sid,
              }
            : {}),
          ...(header.iek !== undefined
            ? {
                iek: header.iek,
                iopk: header.iopk!,
                ispk: header.ispk!,
              }
            : {}),
          ...(header.sa !== undefined
            ? {
                sa: header.sa,
                sd: header.sd!,
              }
            : {}),
        };
  const sorted: Record<string, JsonScalar> = {};
  for (const key of Object.keys(scalar).sort()) sorted[key] = scalar[key];
  return JSON.stringify(sorted);
}

function parseCanonicalHeaderInternal(
  source: string,
  op: SuiteOperation,
  expectedSuite: AlgorithmSuite | undefined,
  options: EnvelopeV3Options,
): { header: EnvelopeV3Header; suite: AlgorithmSuite } {
  const object = parseFlatJsonObjectStrict(source);
  const header = validateHeaderSchema(object);
  const suiteByString = getSuiteById(header.suite);
  if (!suiteByString) {
    return fail("envelope-suite-unknown", "String suite trong header unknown");
  }
  if (
    expectedSuite !== undefined &&
    suiteByString.numericId !== expectedSuite.numericId
  ) {
    return fail(
      "envelope-suite-mismatch",
      "Numeric suite ngoài envelope không khớp string suite trong header",
    );
  }
  const suite = resolveSuite(header.suite, op, options);
  assertHeaderSuiteSemantics(header, suite);
  return { header, suite };
}

/**
 * Parse một canonical header string đơn lẻ theo read policy. Chủ yếu dùng cho
 * tests/tooling; parse envelope production nên dùng `parseEnvelopeV3` để có
 * numeric-dispatch và raw-prefix binding.
 */
export function parseCanonicalHeaderV3(
  source: string,
  options: EnvelopeV3Options = {},
): EnvelopeV3Header {
  if (typeof source !== "string" || source.length === 0) {
    return fail("envelope-input-invalid", "Header phải là string non-empty");
  }
  return parseCanonicalHeaderInternal(source, "read", undefined, options)
    .header;
}

function validateOptionalFixedFields(input: {
  dem?: "AES-256-GCM";
  v?: 3;
}): void {
  if (input.dem !== undefined && input.dem !== "AES-256-GCM") {
    return fail("envelope-input-invalid", "dem input phải là AES-256-GCM");
  }
  if (input.v !== undefined && input.v !== 3) {
    return fail("envelope-input-invalid", "v input phải là 3");
  }
}

/**
 * Build strict canonical header JSON cho kind đã đăng ký. Output là compact
 * JSON, keys sorted lexicographically, không whitespace.
 */
export function buildCanonicalHeaderV3(
  input: EnvelopeV3HeaderInput,
  options: EnvelopeV3Options = {},
): string {
  if (!input || typeof input !== "object") {
    return fail("envelope-input-invalid", "Header input invalid");
  }
  const suite = resolveSuite(input.suite, "write", options);
  validateOptionalFixedFields(input);

  let header: EnvelopeV3Header;
  if (input.kind === "msg" || input.kind === "control") {
    const ratchetPresent = [input.sid, input.rpk, input.pn, input.n].some(
      (value) => value !== undefined,
    );
    const ratchetComplete = [input.sid, input.rpk, input.pn, input.n].every(
      (value) => value !== undefined,
    );
    if (ratchetPresent && !ratchetComplete) {
      return fail(
        "envelope-input-invalid",
        "Ratchet group (sid/rpk/pn/n) phải all-or-none",
      );
    }
    const initPresent = [input.iek, input.ispk, input.iopk].some(
      (value) => value !== undefined,
    );
    const initComplete = [input.iek, input.ispk, input.iopk].every(
      (value) => value !== undefined,
    );
    if (initPresent && !initComplete) {
      return fail(
        "envelope-input-invalid",
        "Init group (iek/ispk/iopk) phải all-or-none",
      );
    }
    if (initPresent && !ratchetComplete) {
      return fail(
        "envelope-input-invalid",
        "Init group chỉ hợp lệ cùng ratchet group đầy đủ",
      );
    }
    const senderPresent = [input.sa, input.sd].some((value) => value !== undefined);
    const senderComplete = [input.sa, input.sd].every((value) => value !== undefined);
    if (senderPresent && !senderComplete) {
      return fail(
        "envelope-input-invalid",
        "Sender identity group (sa/sd) phải all-or-none",
      );
    }
    if (senderPresent && !ratchetComplete) {
      return fail(
        "envelope-input-invalid",
        "Sender identity group chỉ hợp lệ cùng ratchet group đầy đủ",
      );
    }
    if (input.kind === "control" && !ratchetComplete) {
      return fail(
        "envelope-input-invalid",
        "control header bắt buộc ratchet group — control messages ride DR chain",
      );
    }
    header = {
      dem: "AES-256-GCM",
      kind: input.kind,
      suite: suite.id,
      v: 3,
      ...(ratchetComplete
        ? { sid: input.sid, rpk: input.rpk, pn: input.pn, n: input.n }
        : {}),
      ...(initComplete
        ? { iek: input.iek, ispk: input.ispk, iopk: input.iopk }
        : {}),
      ...(senderComplete ? { sa: input.sa, sd: input.sd } : {}),
    };
    // Chạy qua cùng strict schema của read path để write không bao giờ emit
    // shape mà read reject (field charset/counter validation chung).
    validateHeaderSchema(
      parseFlatJsonObjectStrict(canonicalizeHeader(header)),
    );
  } else if (input.kind === "keywrap") {
    const artifact = input.artifact ?? "";
    const kem = input.kem ?? suite.establishment.algorithm;
    if (typeof input.recipient !== "string" || input.recipient.length === 0) {
      return fail("envelope-input-invalid", "keywrap recipient required");
    }
    if (!/^[A-Za-z0-9_-]*$/.test(artifact)) {
      return fail(
        "envelope-input-invalid",
        "keywrap artifact phải base64url không padding",
      );
    }
    header = {
      artifact,
      dem: "AES-256-GCM",
      kem,
      kind: "keywrap",
      recipient: input.recipient,
      suite: suite.id,
      v: 3,
    };
  } else {
    return fail("envelope-kind-unsupported", "Envelope kind unsupported");
  }

  assertHeaderSuiteSemantics(header, suite);
  const canonical = canonicalizeHeader(header);
  // Defense-in-depth: builder output phải tự pass strict parser exact.
  parseCanonicalHeaderInternal(canonical, "write", suite, options);
  return canonical;
}

function canonicalHeaderFromSource(
  source: EnvelopeV3HeaderSource,
  op: SuiteOperation,
  options: EnvelopeV3Options,
): { canonical: string; header: EnvelopeV3Header; suite: AlgorithmSuite } {
  if (typeof source === "string") {
    const parsed = parseCanonicalHeaderInternal(source, op, undefined, options);
    return { canonical: source, ...parsed };
  }
  const canonical = buildCanonicalHeaderV3(source, options);
  const parsed = parseCanonicalHeaderInternal(canonical, op, undefined, options);
  return { canonical, ...parsed };
}

// ---------- wire prefix/encode/parse ----------

interface PrefixParts {
  header: EnvelopeV3Header;
  suite: AlgorithmSuite;
  canonical: string;
  headerBytes: Uint8Array;
  nonce: Uint8Array;
  prefix: Uint8Array;
}

function buildPrefixParts(
  headerSource: EnvelopeV3HeaderSource,
  nonceInput: EnvelopeV3Bytes,
  op: SuiteOperation,
  options: EnvelopeV3Options,
): PrefixParts {
  const { canonical, header, suite } = canonicalHeaderFromSource(
    headerSource,
    op,
    options,
  );
  const headerBytes = utf8ToBytes(canonical);
  if (
    headerBytes.length === 0 ||
    headerBytes.length > ENVELOPE_V3_MAX_HEADER_BYTES
  ) {
    return fail(
      "envelope-header-length-invalid",
      "header_len phải trong khoảng 1..4096",
    );
  }
  const nonce = copyBytes(nonceInput, "nonce");
  if (nonce.length !== suite.aead.nonceBytes) {
    return fail(
      "envelope-nonce-length-mismatch",
      `Nonce phải đúng ${suite.aead.nonceBytes} bytes cho ${suite.id}`,
    );
  }

  const fixed = new Uint8Array(12);
  fixed.set(magicBytes(), 0);
  fixed[8] = (suite.numericId >>> 8) & 0xff;
  fixed[9] = suite.numericId & 0xff;
  fixed[10] = (headerBytes.length >>> 8) & 0xff;
  fixed[11] = headerBytes.length & 0xff;
  return {
    header,
    suite,
    canonical,
    headerBytes,
    nonce,
    prefix: concatBytes(fixed, headerBytes, nonce),
  };
}

/**
 * Build `envelope_prefix` v3: magic || numeric suite || header_len ||
 * raw canonical header || nonce. Đây cũng là phần envelope nằm trong AAD.
 */
export function buildEnvelopeV3Prefix(
  input: {
    header: EnvelopeV3HeaderSource;
    nonce: EnvelopeV3Bytes;
  },
  options: EnvelopeV3Options = {},
): Uint8Array {
  return buildPrefixParts(input.header, input.nonce, "write", options).prefix;
}

/** Encode full envelope v3 bytes = prefix || AEAD ciphertext||tag. */
export function encodeEnvelopeV3(
  input: {
    header: EnvelopeV3HeaderSource;
    nonce: EnvelopeV3Bytes;
    ciphertext: EnvelopeV3Bytes;
  },
  options: EnvelopeV3Options = {},
): Uint8Array {
  const parts = buildPrefixParts(input.header, input.nonce, "write", options);
  const ciphertext = copyBytes(input.ciphertext, "ciphertext");
  if (ciphertext.length < parts.suite.aead.tagBytes) {
    return fail(
      "envelope-truncated",
      "Ciphertext body ngắn hơn authentication tag",
    );
  }
  return concatBytes(parts.prefix, ciphertext);
}

function decodeUtf8Strict(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return fail(
      "envelope-header-invalid-utf8",
      "Header không phải UTF-8 hợp lệ",
    );
  }
}

/** Strict parse envelope v3 theo numeric-suite dispatch; không decrypt. */
export function parseEnvelopeV3(
  envelopeInput: EnvelopeV3Bytes,
  options: EnvelopeV3Options = {},
): ParsedEnvelopeV3 {
  const envelope = copyBytes(envelopeInput, "envelope");
  if (envelope.length < ENVELOPE_V3_MAGIC_BYTES) {
    return fail("envelope-truncated", "Envelope quá ngắn, thiếu magic");
  }
  if (!bytesEqualConstantTime(envelope.slice(0, 8), magicBytes())) {
    return fail("envelope-bad-magic", "Envelope magic không phải PCENV03\\0");
  }
  if (envelope.length < 12) {
    return fail("envelope-truncated", "Envelope quá ngắn, thiếu fixed prefix");
  }

  const numericSuite = (envelope[8] << 8) | envelope[9];
  const suite = resolveSuite(numericSuite, "read", options);
  const headerLen = (envelope[10] << 8) | envelope[11];
  if (
    headerLen === 0 ||
    headerLen > ENVELOPE_V3_MAX_HEADER_BYTES
  ) {
    return fail(
      "envelope-header-length-invalid",
      "header_len phải trong khoảng 1..4096",
    );
  }

  const headerStart = 12;
  const headerEnd = headerStart + headerLen;
  const nonceEnd = headerEnd + suite.aead.nonceBytes;
  const minimumEnd = nonceEnd + suite.aead.tagBytes;
  if (envelope.length < headerEnd) {
    return fail("envelope-truncated", "Envelope bị cắt giữa header");
  }
  if (envelope.length < nonceEnd) {
    return fail("envelope-truncated", "Envelope bị cắt giữa nonce");
  }
  if (envelope.length < minimumEnd) {
    return fail("envelope-truncated", "Envelope thiếu/truncated AEAD tag");
  }

  const headerBytes = new Uint8Array(envelope.slice(headerStart, headerEnd));
  const headerCanonical = decodeUtf8Strict(headerBytes);
  const { header } = parseCanonicalHeaderInternal(
    headerCanonical,
    "read",
    suite,
    options,
  );
  const nonce = new Uint8Array(envelope.slice(headerEnd, nonceEnd));
  const ciphertext = new Uint8Array(envelope.slice(nonceEnd));
  const prefix = new Uint8Array(envelope.slice(0, nonceEnd));

  return {
    suite,
    header,
    headerCanonical,
    headerBytes,
    nonce,
    ciphertext,
    prefix,
    envelope,
  };
}

// ---------- external authenticated context + AAD ----------

const CANONICAL_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function validateUuid(value: string, field: string): void {
  if (typeof value !== "string" || !CANONICAL_UUID_RE.test(value)) {
    return fail(
      "envelope-context-invalid",
      `${field} phải là canonical UUID lowercase`,
    );
  }
}

function validateKeyVersion(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    return fail(
      "envelope-context-invalid",
      "key_version phải là non-negative decimal integer",
    );
  }
}

function validateType(value: string): void {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 128 ||
    /[\r\n\0]/.test(value)
  ) {
    return fail(
      "envelope-context-invalid",
      "message type phải non-empty, ≤128 chars và không chứa line break/NUL",
    );
  }
}

/**
 * Message context lines RFC 006 §7.3. Lines được join bằng `\n` giữa các
 * dòng; không thêm trailing newline sau dòng cuối.
 */
export function buildMessageContextLinesV3(
  context: EnvelopeV3MessageContext,
): string {
  validateUuid(context.conv, "conv");
  validateUuid(context.msg, "msg");
  validateUuid(context.sender, "sender");
  validateKeyVersion(context.key_version);
  validateType(context.type);
  return [
    "privatechat/aad-context/msg/v3",
    `conv=${context.conv}`,
    `msg=${context.msg}`,
    `sender=${context.sender}`,
    `key_version=${context.key_version}`,
    `type=${context.type}`,
  ].join("\n");
}

/** Keywrap context lines RFC 006 §7.3 (join `\n`, không trailing newline). */
export function buildKeywrapContextLinesV3(
  context: EnvelopeV3KeywrapContext,
): string {
  validateUuid(context.conv, "conv");
  validateUuid(context.owner, "owner");
  validateUuid(context.audience, "audience");
  validateKeyVersion(context.key_version);
  return [
    "privatechat/aad-context/keywrap/v3",
    `conv=${context.conv}`,
    `owner=${context.owner}`,
    `audience=${context.audience}`,
    `key_version=${context.key_version}`,
  ].join("\n");
}

/**
 * AAD = UTF8("privatechat/envelope-v3\0") || envelope_prefix ||
 * UTF8(context_lines).
 */
export function buildEnvelopeV3Aad(
  prefixInput: EnvelopeV3Bytes,
  contextLines: string,
): Uint8Array {
  const prefix = copyBytes(prefixInput, "envelope prefix");
  if (prefix.length < 12 + 1) {
    return fail("envelope-input-invalid", "Envelope prefix quá ngắn");
  }
  if (typeof contextLines !== "string" || contextLines.length === 0) {
    return fail(
      "envelope-context-invalid",
      "context_lines external authenticated context là bắt buộc",
    );
  }
  return concatBytes(
    utf8ToBytes(ENVELOPE_V3_AAD_DOMAIN),
    prefix,
    utf8ToBytes(contextLines),
  );
}

// ---------- external iv/nonce copy comparison ----------

/** Byte-compare nonce trong envelope với copy ở cột `iv` ngoài DB. */
export function externalIvMatchesEnvelopeNonceV3(
  envelopeNonceInput: EnvelopeV3Bytes,
  externalIvInput: EnvelopeV3Bytes,
): boolean {
  try {
    const nonce = copyBytes(envelopeNonceInput, "envelope nonce");
    const externalIv = copyBytes(externalIvInput, "external iv");
    return bytesEqualConstantTime(nonce, externalIv);
  } catch {
    return false;
  }
}

/** Throw fail-closed nếu cột `iv` không byte-match nonce trong envelope. */
export function assertExternalIvMatchesEnvelopeNonceV3(
  envelopeNonceInput: EnvelopeV3Bytes,
  externalIvInput: EnvelopeV3Bytes,
): void {
  if (!externalIvMatchesEnvelopeNonceV3(envelopeNonceInput, externalIvInput)) {
    return fail(
      "envelope-external-iv-mismatch",
      "iv column copy không byte-match nonce trong envelope",
    );
  }
}

// ---------- AES-256-GCM seal/open ----------

function assertAes256CryptoKey(key: CryptoKey): void {
  const algorithm = key.algorithm as { name?: string; length?: number };
  if (key.type !== "secret" || algorithm.name !== "AES-GCM") {
    return fail("envelope-key-invalid", "CryptoKey phải là secret AES-GCM");
  }
  if (algorithm.length !== undefined && algorithm.length !== 256) {
    return fail("envelope-key-invalid", "Suite yêu cầu AES-256-GCM key");
  }
}

async function normalizeAes256GcmKey(
  keyInput: Uint8Array | CryptoKey,
  suite: AlgorithmSuite,
): Promise<CryptoKey> {
  if (typeof CryptoKey !== "undefined" && keyInput instanceof CryptoKey) {
    assertAes256CryptoKey(keyInput);
    return keyInput;
  }
  if (!(keyInput instanceof Uint8Array)) {
    return fail(
      "envelope-key-invalid",
      "Key phải là raw 32 bytes hoặc AES-GCM CryptoKey",
    );
  }
  const raw = copyBytes(keyInput, "key");
  if (raw.length !== 32) {
    return fail("envelope-key-invalid", "AES-256-GCM raw key phải đúng 32 bytes");
  }
  return importAesGcmKey({
    raw,
    extractable: false,
    usages: ["encrypt", "decrypt"],
    suite,
  });
}

/**
 * Seal plaintext thành envelope v3 exact wire bytes. `nonce` do caller cung
 * cấp để helper deterministic/testable; production caller phải random đúng
 * nonceBytes và không reuse cho cùng key.
 */
export async function sealEnvelopeV3(
  input: {
    header: EnvelopeV3HeaderSource;
    key: Uint8Array | CryptoKey;
    nonce: EnvelopeV3Bytes;
    plaintext: EnvelopeV3Bytes;
    contextLines: string;
  },
  options: EnvelopeV3Options = {},
): Promise<SealedEnvelopeV3> {
  const parts = buildPrefixParts(input.header, input.nonce, "write", options);
  const plaintext = copyBytes(input.plaintext, "plaintext");
  const aad = buildEnvelopeV3Aad(parts.prefix, input.contextLines);
  const key = await normalizeAes256GcmKey(input.key, parts.suite);

  let ciphertext: Uint8Array;
  try {
    ciphertext = await aesGcmSeal({
      key,
      nonce: parts.nonce,
      plaintext,
      aad,
      suite: parts.suite,
    });
  } catch {
    return fail("envelope-aead-failed", "AES-GCM seal thất bại");
  }

  const envelope = concatBytes(parts.prefix, ciphertext);
  return {
    suite: parts.suite,
    header: parts.header,
    headerCanonical: parts.canonical,
    headerBytes: parts.headerBytes,
    nonce: parts.nonce,
    ciphertext,
    prefix: parts.prefix,
    envelope,
    aad,
  };
}

/**
 * Parse strict, byte-check external iv nếu có, rồi open AEAD. Mọi sai context,
 * header/suite/nonce/ciphertext/tag tampering đều fail-closed.
 */
export async function openEnvelopeV3(
  input: {
    envelope: EnvelopeV3Bytes;
    key: Uint8Array | CryptoKey;
    contextLines: string;
    /** Copy cột `iv` ngoài DB; nếu truyền thì phải byte-match envelope nonce. */
    expectedIv?: EnvelopeV3Bytes;
  },
  options: EnvelopeV3Options = {},
): Promise<OpenedEnvelopeV3> {
  const parsed = parseEnvelopeV3(input.envelope, options);
  if (input.expectedIv !== undefined) {
    assertExternalIvMatchesEnvelopeNonceV3(parsed.nonce, input.expectedIv);
  }
  const aad = buildEnvelopeV3Aad(parsed.prefix, input.contextLines);
  const key = await normalizeAes256GcmKey(input.key, parsed.suite);

  let plaintext: Uint8Array;
  try {
    plaintext = await aesGcmOpen({
      key,
      nonce: parsed.nonce,
      ciphertext: parsed.ciphertext,
      aad,
      suite: parsed.suite,
    });
  } catch {
    return fail("envelope-aead-failed", "Envelope authentication/decrypt failed");
  }

  return { ...parsed, plaintext, aad };
}
