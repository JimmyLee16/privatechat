// Backup payload/envelope v3 primitives — M1-PR2, RFC 005 §6/§13 PR1.
//
// Scope: pure schema/parser/serializer, AAD builder, KEK derivation và
// wrap/unwrap helpers. Không tích hợp IndexedDB/API/runtime unlock path.
//
// Account backup suite `pc-acct-v1` không phải message-envelope suite trong
// registry RFC006, nên module này tự validate tham số AES-GCM/HKDF/PBKDF2
// thay vì giả vờ gắn nó vào PC-C1. Mọi private key trong payload vẫn chỉ tồn
// tại client-side; module này không log và không persist key material.

import {
  base64UrlToBytes,
  bytesToBase64Url,
  canonicalJson,
  randomBytes,
  utf8ToBytes,
  bytesToUtf8,
} from "../crypto/encoding";
import type { IdentityPublicJwk } from "../crypto/identity";

export const BACKUP_V3_VERSION = 3;
export const BACKUP_V3_SUITE = "pc-acct-v1";
export const BACKUP_V3_MAX_PLAINTEXT_BYTES = 8192;
export const BACKUP_V3_PRF_INFO = "privatechat/backup-kek/prf/v1";
export const BACKUP_V3_KDF_SALT_BYTES = 32;
export const BACKUP_V3_AES_GCM_IV_BYTES = 12;
export const BACKUP_V3_PBKDF2_MIN_ITERATIONS = 600_000;

export type BackupV3WrapMethod = "webauthn_prf" | "passphrase";

export type BackupV3ErrorCode =
  | "backup-v3-input-invalid"
  | "backup-v3-payload-too-large"
  | "backup-v3-malformed"
  | "backup-v3-unsupported-version"
  | "backup-v3-unknown-suite"
  | "backup-v3-account-mismatch"
  | "backup-v3-key-mismatch"
  | "backup-v3-forbidden-key-material"
  | "backup-v3-aad-invalid"
  | "backup-v3-kdf-invalid"
  | "backup-v3-key-invalid"
  | "backup-v3-aead-failed";

export class BackupV3Error extends Error {
  readonly code: BackupV3ErrorCode;

  constructor(code: BackupV3ErrorCode, message: string) {
    super(message);
    this.name = "BackupV3Error";
    this.code = code;
  }
}

function fail(code: BackupV3ErrorCode, message: string): never {
  throw new BackupV3Error(code, message);
}

export interface BackupV3AikMaterial {
  /** PKCS#8 ECDSA P-256 private key, base64url không padding. */
  priv: string;
  /** Public JWK P-256 tương ứng. */
  pub: IdentityPublicJwk;
}

export interface BackupV3LegacyMaterial {
  kind: "legacy-ecdh-p256";
  /** PKCS#8 ECDH P-256 private key legacy, base64url không padding. */
  priv: string;
  pub: IdentityPublicJwk;
  required_for: "pre-ratchet-history";
}

export interface BackupV3Payload {
  v: 3;
  suite: typeof BACKUP_V3_SUITE;
  /** Canonical lowercase UUID của account owner. */
  account_id: string;
  /** Monotonic account key epoch; epoch đầu tiên là 1. */
  key_epoch: number;
  /** ISO-8601 timestamp, thường UTC dạng Z. */
  created_at: string;
  aik: BackupV3AikMaterial;
  /** null hoặc legacy ECDH compartment được opt-in explicit cho migration. */
  legacy: BackupV3LegacyMaterial | null;
  /** Extension JSON-only; unknown keys được preserve nhưng không đổi security behavior. */
  extensions: Record<string, unknown>;
}

export interface BackupV3AadContext {
  /** Canonical lowercase UUID của user/account owner. */
  userId: string;
  /** Canonical lowercase UUID của backup row. */
  backupId: string;
  method: BackupV3WrapMethod;
  /** Account key epoch bind vào AAD; positive integer. */
  keyEpoch: number;
}

export interface BackupV3Pbkdf2Params {
  salt: Uint8Array | ArrayBuffer;
  iterations: number;
}

export interface WrappedBackupV3 {
  payload: BackupV3Payload;
  plaintext: Uint8Array;
  ciphertext: Uint8Array;
  iv: Uint8Array;
  aadText: string;
  aad: Uint8Array;
}

export interface UnwrappedBackupV3 {
  payload: BackupV3Payload;
  plaintext: Uint8Array;
  aadText: string;
  aad: Uint8Array;
}

// ---------- basic validation/helpers ----------

const CANONICAL_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]*$/;
const ISO8601_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|([+-])(\d{2}):(\d{2}))$/;

function copyBytes(
  value: Uint8Array | ArrayBuffer,
  field: string,
): Uint8Array {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  return fail("backup-v3-input-invalid", `${field} phải là bytes`);
}

function assertCanonicalUuid(value: string, field: string): void {
  if (typeof value !== "string" || !CANONICAL_UUID_RE.test(value)) {
    fail(
      "backup-v3-input-invalid",
      `${field} phải là canonical UUID lowercase`,
    );
  }
}

function assertPositiveInteger(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    fail("backup-v3-input-invalid", `${field} phải là positive integer`);
  }
}

function isValidIso8601Timestamp(value: string): boolean {
  const match = ISO8601_RE.exec(value);
  if (!match || Number.isNaN(Date.parse(value))) return false;
  const [
    ,
    yearText,
    monthText,
    dayText,
    hourText,
    minuteText,
    secondText,
    fractionText,
    zone,
    ,
    zoneHourText,
    zoneMinuteText,
  ] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return false;
  }
  if (zone !== "Z") {
    const zoneHour = Number(zoneHourText);
    const zoneMinute = Number(zoneMinuteText);
    if (
      zoneHour > 14 ||
      zoneMinute > 59 ||
      (zoneHour === 14 && zoneMinute !== 0)
    ) {
      return false;
    }
  }
  const millisecond = fractionText
    ? Number(fractionText.slice(0, 3).padEnd(3, "0"))
    : 0;
  const probe = new Date(
    Date.UTC(year, month - 1, day, hour, minute, second, millisecond),
  );
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day &&
    probe.getUTCHours() === hour &&
    probe.getUTCMinutes() === minute &&
    probe.getUTCSeconds() === second &&
    probe.getUTCMilliseconds() === millisecond
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertExactKeys(
  object: Record<string, unknown>,
  expected: readonly string[],
  path: string,
): void {
  const actual = Object.keys(object).sort();
  const want = [...expected].sort();
  if (
    actual.length !== want.length ||
    actual.some((key, index) => key !== want[index])
  ) {
    fail(
      "backup-v3-malformed",
      `${path} phải có đúng fields: ${want.join(",")}`,
    );
  }
}

function strictBase64UrlToBytes(value: string, field: string): Uint8Array {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    !BASE64URL_RE.test(value) ||
    value.length % 4 === 1
  ) {
    fail("backup-v3-malformed", `${field} phải là base64url không padding`);
  }
  const bytes = base64UrlToBytes(value);
  if (bytes.length === 0) {
    fail("backup-v3-malformed", `${field} decode ra rỗng`);
  }
  return bytes;
}

function assertJsonValue(
  value: unknown,
  path: string,
  seen = new Set<object>(),
  depth = 0,
): void {
  if (depth > 32) {
    fail("backup-v3-malformed", `${path} vượt depth tối đa của JSON schema`);
  }
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      fail("backup-v3-malformed", `${path} chứa number không JSON-serializable`);
    }
    return;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      fail("backup-v3-malformed", `${path} chứa circular structure`);
    }
    seen.add(value);
    value.forEach((item, index) =>
      assertJsonValue(item, `${path}[${index}]`, seen, depth + 1),
    );
    seen.delete(value);
    return;
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) {
      fail("backup-v3-malformed", `${path} chứa circular structure`);
    }
    seen.add(value);
    for (const [key, item] of Object.entries(value)) {
      assertJsonValue(item, `${path}.${key}`, seen, depth + 1);
    }
    seen.delete(value);
    return;
  }
  fail("backup-v3-malformed", `${path} không phải JSON value`);
}

/**
 * RFC005 yêu cầu reject root/chain/message/skipped/ratchet/session/prekey/
 * device/sender private key material. Ta normalize key name về lowercase
 * alphanumeric rồi substring-match để bắt cả camelCase/snake_case/kebab-case.
 */
const FORBIDDEN_KEY_TOKENS = Object.freeze([
  "rootkey",
  "chainkey",
  "messagekey",
  "skippedkey",
  "ratchet",
  "session",
  "prekey",
  "deviceprivate",
  "senderkey",
]);

function assertNoForbiddenKeyMaterial(
  value: unknown,
  path = "payload",
  depth = 0,
): void {
  if (depth > 32) {
    fail("backup-v3-malformed", `${path} vượt depth tối đa của JSON schema`);
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      assertNoForbiddenKeyMaterial(item, `${path}[${index}]`, depth + 1),
    );
    return;
  }
  if (!isPlainObject(value)) return;
  for (const [key, item] of Object.entries(value)) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (
      FORBIDDEN_KEY_TOKENS.some((token) => normalized.includes(token))
    ) {
      fail(
        "backup-v3-forbidden-key-material",
        `${path}.${key} giống ratchet/session/private key material — không được backup`,
      );
    }
    assertNoForbiddenKeyMaterial(item, `${path}.${key}`, depth + 1);
  }
}

function validatePublicJwk(value: unknown, path: string): IdentityPublicJwk {
  if (!isPlainObject(value)) {
    fail("backup-v3-malformed", `${path} phải là JWK object`);
  }
  for (const key of Object.keys(value)) {
    if (!["kty", "crv", "x", "y", "ext", "key_ops"].includes(key)) {
      fail("backup-v3-malformed", `${path}.${key} không thuộc JWK allowlist`);
    }
  }
  const jwk = value as IdentityPublicJwk;
  if (jwk.kty !== "EC" || jwk.crv !== "P-256") {
    fail("backup-v3-malformed", `${path} phải là EC P-256 public JWK`);
  }
  for (const coordinate of ["x", "y"] as const) {
    const encoded = jwk[coordinate];
    if (typeof encoded !== "string") {
      fail("backup-v3-malformed", `${path}.${coordinate} phải là base64url`);
    }
    const decoded = strictBase64UrlToBytes(encoded, `${path}.${coordinate}`);
    if (decoded.length !== 32) {
      fail("backup-v3-malformed", `${path}.${coordinate} phải decode ra 32 bytes`);
    }
  }
  if (jwk.ext !== undefined && typeof jwk.ext !== "boolean") {
    fail("backup-v3-malformed", `${path}.ext phải là boolean nếu có`);
  }
  if (
    jwk.key_ops !== undefined &&
    (!Array.isArray(jwk.key_ops) ||
      jwk.key_ops.some((usage) => typeof usage !== "string"))
  ) {
    fail("backup-v3-malformed", `${path}.key_ops phải là string array nếu có`);
  }
  return jwk;
}

function sameP256PublicKey(a: IdentityPublicJwk, b: IdentityPublicJwk): boolean {
  return a.crv === b.crv && a.x === b.x && a.y === b.y;
}

async function publicJwkFromPkcs8ForAlgorithm(
  pkcs8: Uint8Array,
  algorithm: "ECDSA" | "ECDH",
  usages: KeyUsage[],
): Promise<IdentityPublicJwk> {
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      "pkcs8",
      pkcs8 as BufferSource,
      { name: algorithm, namedCurve: "P-256" },
      true,
      usages,
    );
  } catch {
    fail("backup-v3-malformed", `pkcs8 không import được như ${algorithm} P-256`);
  }
  const exported = await crypto.subtle.exportKey("jwk", key);
  if (!exported.x || !exported.y || exported.crv !== "P-256") {
    fail("backup-v3-malformed", "không derive được P-256 public key từ pkcs8");
  }
  return {
    kty: "EC",
    crv: "P-256",
    x: exported.x,
    y: exported.y,
    ext: true,
    key_ops: [],
  };
}

async function validateAikMaterial(value: unknown): Promise<BackupV3AikMaterial> {
  if (!isPlainObject(value)) {
    fail("backup-v3-malformed", "aik phải là object");
  }
  assertExactKeys(value, ["priv", "pub"], "aik");
  const material = value as unknown as BackupV3AikMaterial;
  const pub = validatePublicJwk(material.pub, "aik.pub");
  const priv = strictBase64UrlToBytes(material.priv, "aik.priv");
  try {
    const derived = await publicJwkFromPkcs8ForAlgorithm(priv, "ECDSA", ["sign"]);
    if (!sameP256PublicKey(derived, pub)) {
      fail("backup-v3-key-mismatch", "aik private/public key mismatch");
    }
  } finally {
    priv.fill(0);
  }
  return { priv: material.priv, pub };
}

async function validateLegacyMaterial(
  value: unknown,
): Promise<BackupV3LegacyMaterial | null> {
  if (value === null) return null;
  if (!isPlainObject(value)) {
    fail("backup-v3-malformed", "legacy phải là null hoặc object exact schema");
  }
  assertExactKeys(
    value,
    ["kind", "priv", "pub", "required_for"],
    "legacy",
  );
  const material = value as unknown as BackupV3LegacyMaterial;
  if (material.kind !== "legacy-ecdh-p256") {
    fail("backup-v3-malformed", "legacy.kind không được hỗ trợ");
  }
  if (material.required_for !== "pre-ratchet-history") {
    fail("backup-v3-malformed", "legacy.required_for không hợp lệ");
  }
  const pub = validatePublicJwk(material.pub, "legacy.pub");
  const priv = strictBase64UrlToBytes(material.priv, "legacy.priv");
  try {
    const derived = await publicJwkFromPkcs8ForAlgorithm(priv, "ECDH", [
      "deriveBits",
    ]);
    if (!sameP256PublicKey(derived, pub)) {
      fail("backup-v3-key-mismatch", "legacy private/public key mismatch");
    }
  } finally {
    priv.fill(0);
  }
  return {
    kind: "legacy-ecdh-p256",
    priv: material.priv,
    pub,
    required_for: "pre-ratchet-history",
  };
}

async function validatePayload(value: unknown): Promise<BackupV3Payload> {
  if (!isPlainObject(value)) {
    fail("backup-v3-malformed", "backup payload v3 phải là JSON object");
  }
  assertExactKeys(
    value,
    [
      "v",
      "suite",
      "account_id",
      "key_epoch",
      "created_at",
      "aik",
      "legacy",
      "extensions",
    ],
    "payload",
  );
  assertNoForbiddenKeyMaterial(value);
  assertJsonValue(value, "payload");

  const candidate = value as unknown as BackupV3Payload;
  if (candidate.v !== 3) {
    fail("backup-v3-unsupported-version", "backup payload version phải là 3");
  }
  if (candidate.suite !== BACKUP_V3_SUITE) {
    fail("backup-v3-unknown-suite", "backup payload suite không xác định");
  }
  assertCanonicalUuid(candidate.account_id, "account_id");
  assertPositiveInteger(candidate.key_epoch, "key_epoch");
  if (
    typeof candidate.created_at !== "string" ||
    !isValidIso8601Timestamp(candidate.created_at)
  ) {
    fail("backup-v3-malformed", "created_at phải là ISO-8601 hợp lệ");
  }
  if (!isPlainObject(candidate.extensions)) {
    fail("backup-v3-malformed", "extensions phải là object JSON");
  }

  const aik = await validateAikMaterial(candidate.aik);
  const legacy = await validateLegacyMaterial(candidate.legacy);
  return {
    v: 3,
    suite: BACKUP_V3_SUITE,
    account_id: candidate.account_id,
    key_epoch: candidate.key_epoch,
    created_at: candidate.created_at,
    aik,
    legacy,
    extensions: candidate.extensions,
  };
}

// ---------- payload encode/parse ----------

/**
 * Serialize deterministic canonical JSON (keys sorted deep) và validate đầy đủ.
 * Async vì validate keypair bằng WebCrypto.
 */
export async function encodeBackupPayloadV3(
  payload: unknown,
): Promise<Uint8Array> {
  const validated = await validatePayload(payload);
  const bytes = utf8ToBytes(canonicalJson(validated));
  if (bytes.length > BACKUP_V3_MAX_PLAINTEXT_BYTES) {
    fail(
      "backup-v3-payload-too-large",
      `backup payload v3 vượt hard cap ${BACKUP_V3_MAX_PLAINTEXT_BYTES} bytes`,
    );
  }
  return bytes;
}

/**
 * Parse plaintext payload đã authenticate/decrypt. Không gọi trực tiếp trên
 * ciphertext/unauthenticated data. `expectedAccountId` là defense-in-depth khi
 * caller đã biết account owner từ session/DB context.
 */
export async function parseBackupPayloadV3(
  plaintextInput: Uint8Array | ArrayBuffer,
  options: { expectedAccountId?: string } = {},
): Promise<BackupV3Payload> {
  const plaintext = copyBytes(plaintextInput, "plaintext");
  if (plaintext.length === 0) {
    fail("backup-v3-malformed", "backup payload plaintext rỗng");
  }
  if (plaintext.length > BACKUP_V3_MAX_PLAINTEXT_BYTES) {
    fail(
      "backup-v3-payload-too-large",
      `backup payload v3 vượt hard cap ${BACKUP_V3_MAX_PLAINTEXT_BYTES} bytes`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytesToUtf8(plaintext));
  } catch {
    fail("backup-v3-malformed", "backup payload v3 không phải JSON hợp lệ");
  }
  const payload = await validatePayload(parsed);
  if (
    options.expectedAccountId !== undefined &&
    payload.account_id !== options.expectedAccountId
  ) {
    fail("backup-v3-account-mismatch", "backup payload account_id mismatch");
  }
  return payload;
}

// ---------- AAD ----------

/**
 * RFC005 §6.2 canonical line-based AAD. Lines join bằng LF, không trailing LF.
 */
export function buildBackupV3AadText(context: BackupV3AadContext): string {
  assertCanonicalUuid(context.userId, "user");
  assertCanonicalUuid(context.backupId, "backup");
  if (
    context.method !== "webauthn_prf" &&
    context.method !== "passphrase"
  ) {
    fail("backup-v3-aad-invalid", "backup wrap method không được hỗ trợ");
  }
  assertPositiveInteger(context.keyEpoch, "epoch");
  return [
    "PCBACKUP03",
    `user=${context.userId}`,
    `backup=${context.backupId}`,
    `method=${context.method}`,
    `suite=${BACKUP_V3_SUITE}`,
    `epoch=${context.keyEpoch}`,
  ].join("\n");
}

export function buildBackupV3Aad(context: BackupV3AadContext): Uint8Array {
  return utf8ToBytes(buildBackupV3AadText(context));
}

// ---------- KEK derivation ----------

function assertExactLength(
  bytes: Uint8Array,
  length: number,
  field: string,
): void {
  if (bytes.length !== length) {
    fail(
      "backup-v3-kdf-invalid",
      `${field} phải đúng ${length} bytes, nhận ${bytes.length}`,
    );
  }
}

/** Random 32-byte salt cho một backup row mới. */
export function newBackupV3KdfSalt(): Uint8Array {
  return randomBytes(BACKUP_V3_KDF_SALT_BYTES);
}

/**
 * PRF v3 KEK: HKDF-SHA256(PRF_output, random-salt,
 * info="privatechat/backup-kek/prf/v1") → AES-GCM-256.
 */
export async function deriveBackupV3KekFromPrf(
  prfOutputInput: Uint8Array | ArrayBuffer,
  saltInput: Uint8Array | ArrayBuffer,
): Promise<CryptoKey> {
  const prfOutput = copyBytes(prfOutputInput, "PRF output");
  const salt = copyBytes(saltInput, "PRF HKDF salt");
  assertExactLength(prfOutput, 32, "PRF output");
  assertExactLength(salt, BACKUP_V3_KDF_SALT_BYTES, "PRF HKDF salt");
  const hkdfKey = await crypto.subtle.importKey(
    "raw",
    prfOutput as BufferSource,
    "HKDF",
    false,
    ["deriveKey"],
  );
  try {
    return await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: salt as BufferSource,
        info: utf8ToBytes(BACKUP_V3_PRF_INFO) as BufferSource,
      },
      hkdfKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  } finally {
    prfOutput.fill(0);
  }
}

/**
 * Recovery phrase/passphrase v3 KEK: PBKDF2-SHA256(NFKC input, salt,
 * ≥600k iterations) → AES-GCM-256. Complexity/entropy policy là UX/product
 * concern ở layer trên; primitive chỉ enforce tham số tối thiểu.
 */
export async function deriveBackupV3KekFromPassphrase(
  passphrase: string,
  params: BackupV3Pbkdf2Params,
): Promise<CryptoKey> {
  if (typeof passphrase !== "string" || passphrase.length === 0) {
    fail("backup-v3-kdf-invalid", "passphrase/recovery phrase không được rỗng");
  }
  const salt = copyBytes(params.salt, "PBKDF2 salt");
  assertExactLength(salt, BACKUP_V3_KDF_SALT_BYTES, "PBKDF2 salt");
  if (
    !Number.isSafeInteger(params.iterations) ||
    params.iterations < BACKUP_V3_PBKDF2_MIN_ITERATIONS
  ) {
    fail(
      "backup-v3-kdf-invalid",
      `PBKDF2 iterations phải ≥ ${BACKUP_V3_PBKDF2_MIN_ITERATIONS}`,
    );
  }
  const base = await crypto.subtle.importKey(
    "raw",
    utf8ToBytes(passphrase.normalize("NFKC")) as BufferSource,
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: salt as BufferSource,
      iterations: params.iterations,
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

// ---------- AES-GCM envelope wrap/unwrap ----------

function assertBackupKek(key: CryptoKey): void {
  const algorithm = key.algorithm as { name?: string; length?: number };
  if (key.type !== "secret" || algorithm.name !== "AES-GCM") {
    fail("backup-v3-key-invalid", "backup KEK phải là secret AES-GCM CryptoKey");
  }
  if (algorithm.length !== undefined && algorithm.length !== 256) {
    fail("backup-v3-key-invalid", "backup v3 yêu cầu AES-GCM-256 KEK");
  }
}

function normalizeIv(ivInput: Uint8Array | ArrayBuffer | undefined): Uint8Array {
  if (ivInput === undefined) return randomBytes(BACKUP_V3_AES_GCM_IV_BYTES);
  const iv = copyBytes(ivInput, "iv");
  assertExactLength(iv, BACKUP_V3_AES_GCM_IV_BYTES, "iv");
  return iv;
}

/**
 * Validate + serialize payload, rồi AES-GCM wrap với AAD RFC005.
 * `iv` optional chỉ nên truyền trong deterministic tests; production để undefined
 * để random nonce mới cho mỗi row/factor.
 */
export async function wrapBackupPayloadV3(args: {
  payload: unknown;
  kek: CryptoKey;
  aadContext: BackupV3AadContext;
  iv?: Uint8Array | ArrayBuffer;
}): Promise<WrappedBackupV3> {
  assertBackupKek(args.kek);
  const payload = await validatePayload(args.payload);
  const plaintext = utf8ToBytes(canonicalJson(payload));
  if (plaintext.length > BACKUP_V3_MAX_PLAINTEXT_BYTES) {
    fail(
      "backup-v3-payload-too-large",
      `backup payload v3 vượt hard cap ${BACKUP_V3_MAX_PLAINTEXT_BYTES} bytes`,
    );
  }
  const aadText = buildBackupV3AadText(args.aadContext);
  const aad = utf8ToBytes(aadText);
  const iv = normalizeIv(args.iv);
  let ciphertext: Uint8Array;
  try {
    ciphertext = new Uint8Array(
      await crypto.subtle.encrypt(
        {
          name: "AES-GCM",
          iv: iv as BufferSource,
          additionalData: aad as BufferSource,
          tagLength: 128,
        },
        args.kek,
        plaintext as BufferSource,
      ),
    );
  } catch {
    fail("backup-v3-aead-failed", "AES-GCM wrap backup v3 thất bại");
  }
  return { payload, plaintext, ciphertext, iv, aadText, aad };
}

/** AES-GCM open + parse/validate payload. Mọi sai AAD/IV/ciphertext đều fail-closed. */
export async function unwrapBackupPayloadV3(args: {
  ciphertext: Uint8Array | ArrayBuffer;
  iv: Uint8Array | ArrayBuffer;
  kek: CryptoKey;
  aadContext: BackupV3AadContext;
  expectedAccountId?: string;
}): Promise<UnwrappedBackupV3> {
  assertBackupKek(args.kek);
  const ciphertext = copyBytes(args.ciphertext, "ciphertext");
  const iv = copyBytes(args.iv, "iv");
  assertExactLength(iv, BACKUP_V3_AES_GCM_IV_BYTES, "iv");
  if (ciphertext.length < 16) {
    fail("backup-v3-aead-failed", "backup ciphertext thiếu authentication tag");
  }
  const aadText = buildBackupV3AadText(args.aadContext);
  const aad = utf8ToBytes(aadText);
  let plaintext: Uint8Array;
  try {
    plaintext = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: iv as BufferSource,
          additionalData: aad as BufferSource,
          tagLength: 128,
        },
        args.kek,
        ciphertext as BufferSource,
      ),
    );
  } catch {
    fail("backup-v3-aead-failed", "backup v3 authentication/decrypt failed");
  }
  const payload = await parseBackupPayloadV3(plaintext, {
    expectedAccountId: args.expectedAccountId,
  });
  return { payload, plaintext, aadText, aad };
}

/** Utility test/tooling: encode public key material thành base64url canonical JWK JSON. */
export function backupV3PublicJwkToBase64Url(jwk: IdentityPublicJwk): string {
  return bytesToBase64Url(utf8ToBytes(canonicalJson(jwk)));
}
