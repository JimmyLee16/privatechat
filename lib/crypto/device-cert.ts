// Device certificate v1 primitives — M1-PR3, RFC 003 §6.3.
// Pure canonical schema + ECDSA P-256 sign/verify helpers. Không tích hợp
// enrollment RPC, revocation state, transparency pinning hay runtime send path.

import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToHex,
  canonicalJson,
  utf8ToBytes,
  bytesToUtf8,
} from "./encoding";
import type { IdentityPublicJwk } from "./identity";

export const DEVICE_CERT_VERSION = 1;
export const DEVICE_CERT_PROTOCOL_SUITE = "pc-dr-p256-v1";
export const DEVICE_CERT_DOMAIN = "privatechat/device-cert/p256/v1";
export const DEVICE_CERT_MAX_PAYLOAD_BYTES = 4096;
export const ECDSA_P256_SIGNATURE_BYTES = 64;

const P256_FIELD_PRIME = BigInt(
  "0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff",
);
const P256_B = BigInt(
  "0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b",
);

export type DeviceCertErrorCode =
  | "device-cert-input-invalid"
  | "device-cert-malformed"
  | "device-cert-payload-too-large"
  | "device-cert-unsupported-version"
  | "device-cert-unknown-suite"
  | "device-cert-key-invalid"
  | "device-cert-signature-invalid"
  | "device-cert-account-mismatch"
  | "device-cert-device-mismatch"
  | "device-cert-epoch-rollback"
  | "device-cert-serial-rollback"
  | "device-cert-not-yet-valid"
  | "device-cert-expired"
  | "device-cert-lifetime-invalid";

export class DeviceCertError extends Error {
  readonly code: DeviceCertErrorCode;

  constructor(code: DeviceCertErrorCode, message: string) {
    super(message);
    this.name = "DeviceCertError";
    this.code = code;
  }
}

function fail(code: DeviceCertErrorCode, message: string): never {
  throw new DeviceCertError(code, message);
}

export interface DeviceCertPayloadV1 {
  v: 1;
  suite: typeof DEVICE_CERT_PROTOCOL_SUITE;
  /** Canonical lowercase UUID của account owner. */
  account: string;
  /** Canonical lowercase UUID của device được certify. */
  device: string;
  /** Copy của account_key_epoch tại thời điểm ký. */
  aik_epoch: number;
  /** Serial tăng đơn điệu per device. */
  cert_serial: number;
  /** Device Agreement Key public JWK, ECDH P-256 semantics. */
  dak: IdentityPublicJwk;
  /** Device Signing Key public JWK, ECDSA P-256 semantics. */
  dsk: IdentityPublicJwk;
  /** Unix seconds, integer. */
  created_at: number;
  /** Unix seconds, integer; expiry là exclusive. */
  expires_at: number;
  /** SHA-256 base64url 32 bytes nếu có; omit field khi không dùng. */
  device_label_hash?: string;
  /** Canonical capability set: sorted lexicographically, unique. */
  capabilities: string[];
}

export interface DeviceCertMaterialV1 {
  payload: DeviceCertPayloadV1;
  payloadCanonical: string;
  payloadBytes: Uint8Array;
  signingInput: Uint8Array;
}

export interface SignedDeviceCertV1 extends DeviceCertMaterialV1 {
  /** ECDSA P-256/SHA-256 signature, IEEE-P1363 r||s 64 bytes, native WebCrypto r||s. */
  signature: Uint8Array;
}

export interface VerifiedDeviceCertV1 extends SignedDeviceCertV1 {
  signatureBase64Url: string;
}

export interface VerifyDeviceCertOptions {
  aikPublicKey: CryptoKey | IdentityPublicJwk;
  expectedAccount?: string;
  expectedDevice?: string;
  minimumAikEpoch?: number;
  minimumCertSerial?: number;
  /** Unix seconds. Nếu truyền, enforce created_at <= now < expires_at. */
  now?: number;
  /** Optional policy cap; server/RPC layer sau này có thể enforce giá trị cụ thể. */
  maxLifetimeSeconds?: number;
}

const CANONICAL_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]*$/;
const CAPABILITY_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertCanonicalUuid(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || !CANONICAL_UUID_RE.test(value)) {
    fail(
      "device-cert-input-invalid",
      `${field} phải là canonical UUID lowercase`,
    );
  }
}

function assertPositiveInteger(value: unknown, field: string): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    fail("device-cert-input-invalid", `${field} phải là positive integer`);
  }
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
      "device-cert-malformed",
      `${path} phải có đúng fields: ${want.join(",")}`,
    );
  }
}

function strictBase64UrlToBytes(value: unknown, field: string): Uint8Array {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    !BASE64URL_RE.test(value) ||
    value.length % 4 === 1
  ) {
    fail("device-cert-malformed", `${field} phải là base64url không padding`);
  }
  const bytes = base64UrlToBytes(value as string);
  if (bytes.length === 0 || bytesToBase64Url(bytes) !== value) {
    fail("device-cert-malformed", `${field} phải là canonical base64url`);
  }
  return bytes;
}

function modP256(value: bigint): bigint {
  const out = value % P256_FIELD_PRIME;
  return out >= BigInt(0) ? out : out + P256_FIELD_PRIME;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  return BigInt(`0x${bytesToHex(bytes)}`);
}

function assertP256PublicPoint(xBytes: Uint8Array, yBytes: Uint8Array, path: string): void {
  const x = bytesToBigInt(xBytes);
  const y = bytesToBigInt(yBytes);
  if (x >= P256_FIELD_PRIME || y >= P256_FIELD_PRIME) {
    fail("device-cert-malformed", `${path} coordinate vượt field prime P-256`);
  }
  const left = modP256(y * y);
  const right = modP256(x * x * x - BigInt(3) * x + P256_B);
  if (left !== right) {
    fail("device-cert-malformed", `${path} không phải point hợp lệ trên P-256`);
  }
}

function validatePublicJwk(value: unknown, path: string): IdentityPublicJwk {
  if (!isPlainObject(value)) {
    fail("device-cert-malformed", `${path} phải là JWK object`);
  }
  assertExactKeys(value, ["kty", "crv", "x", "y", "ext", "key_ops"], path);
  const jwk = value as unknown as IdentityPublicJwk;
  if (jwk.kty !== "EC" || jwk.crv !== "P-256") {
    fail("device-cert-malformed", `${path} phải là EC P-256 public JWK`);
  }
  const coordinateBytes = { x: new Uint8Array(), y: new Uint8Array() };
  for (const coordinate of ["x", "y"] as const) {
    const decoded = strictBase64UrlToBytes(jwk[coordinate], `${path}.${coordinate}`);
    if (decoded.length !== 32) {
      fail("device-cert-malformed", `${path}.${coordinate} phải decode ra 32 bytes`);
    }
    coordinateBytes[coordinate] = new Uint8Array(decoded);
  }
  assertP256PublicPoint(coordinateBytes.x, coordinateBytes.y, path);
  if (jwk.ext !== true) {
    fail("device-cert-malformed", `${path}.ext canonical phải là true`);
  }
  if (!Array.isArray(jwk.key_ops) || jwk.key_ops.length !== 0) {
    fail("device-cert-malformed", `${path}.key_ops canonical phải là []`);
  }
  return {
    kty: "EC",
    crv: "P-256",
    x: jwk.x,
    y: jwk.y,
    ext: true,
    key_ops: [],
  };
}

function validateCapabilities(value: unknown): string[] {
  if (!Array.isArray(value)) {
    fail("device-cert-malformed", "capabilities phải là string array");
  }
  const capabilities = value.map((item, index) => {
    if (typeof item !== "string" || !CAPABILITY_RE.test(item)) {
      fail("device-cert-malformed", `capabilities[${index}] không hợp lệ`);
    }
    return item;
  });
  const sorted = [...capabilities].sort();
  if (
    capabilities.some((item, index) => item !== sorted[index]) ||
    new Set(capabilities).size !== capabilities.length
  ) {
    fail(
      "device-cert-malformed",
      "capabilities phải unique và sorted lexicographically",
    );
  }
  return capabilities;
}

/** Validate strict schema và normalize về đúng một canonical object shape. */
export function validateDeviceCertPayloadV1(value: unknown): DeviceCertPayloadV1 {
  if (!isPlainObject(value)) {
    fail("device-cert-malformed", "device certificate payload phải là object");
  }
  const required = [
    "v",
    "suite",
    "account",
    "device",
    "aik_epoch",
    "cert_serial",
    "dak",
    "dsk",
    "created_at",
    "expires_at",
    "capabilities",
  ];
  const optional = ["device_label_hash"];
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      fail("device-cert-malformed", `payload.${key} không thuộc schema v1`);
    }
  }
  for (const key of required) {
    if (!(key in value)) {
      fail("device-cert-malformed", `payload thiếu field ${key}`);
    }
  }

  const candidate = value as Record<string, unknown>;
  if (candidate.v !== DEVICE_CERT_VERSION) {
    fail("device-cert-unsupported-version", "device certificate version phải là 1");
  }
  if (candidate.suite !== DEVICE_CERT_PROTOCOL_SUITE) {
    fail("device-cert-unknown-suite", "device certificate suite không xác định");
  }
  assertCanonicalUuid(candidate.account, "account");
  assertCanonicalUuid(candidate.device, "device");
  assertPositiveInteger(candidate.aik_epoch, "aik_epoch");
  assertPositiveInteger(candidate.cert_serial, "cert_serial");
  assertPositiveInteger(candidate.created_at, "created_at");
  assertPositiveInteger(candidate.expires_at, "expires_at");
  if ((candidate.expires_at as number) <= (candidate.created_at as number)) {
    fail("device-cert-lifetime-invalid", "expires_at phải lớn hơn created_at");
  }

  let deviceLabelHash: string | undefined;
  if ("device_label_hash" in candidate) {
    const decoded = strictBase64UrlToBytes(
      candidate.device_label_hash,
      "device_label_hash",
    );
    if (decoded.length !== 32) {
      fail("device-cert-malformed", "device_label_hash phải là SHA-256 32 bytes");
    }
    deviceLabelHash = candidate.device_label_hash as string;
  }

  const normalized: DeviceCertPayloadV1 = {
    v: DEVICE_CERT_VERSION,
    suite: DEVICE_CERT_PROTOCOL_SUITE,
    account: candidate.account as string,
    device: candidate.device as string,
    aik_epoch: candidate.aik_epoch as number,
    cert_serial: candidate.cert_serial as number,
    dak: validatePublicJwk(candidate.dak, "dak"),
    dsk: validatePublicJwk(candidate.dsk, "dsk"),
    created_at: candidate.created_at as number,
    expires_at: candidate.expires_at as number,
    capabilities: validateCapabilities(candidate.capabilities),
  };
  if (deviceLabelHash !== undefined) {
    normalized.device_label_hash = deviceLabelHash;
  }
  return normalized;
}

export function canonicalDeviceCertMaterialV1(payloadInput: unknown): DeviceCertMaterialV1 {
  const payload = validateDeviceCertPayloadV1(payloadInput);
  const payloadCanonical = canonicalJson(payload);
  const payloadBytes = utf8ToBytes(payloadCanonical);
  if (payloadBytes.length > DEVICE_CERT_MAX_PAYLOAD_BYTES) {
    fail(
      "device-cert-payload-too-large",
      `device certificate payload vượt ${DEVICE_CERT_MAX_PAYLOAD_BYTES} bytes`,
    );
  }
  const domain = utf8ToBytes(`${DEVICE_CERT_DOMAIN}\n`);
  const signingInput = new Uint8Array(domain.length + payloadBytes.length);
  signingInput.set(domain, 0);
  signingInput.set(payloadBytes, domain.length);
  return { payload, payloadCanonical, payloadBytes, signingInput };
}

export function encodeDeviceCertPayloadV1(payloadInput: unknown): Uint8Array {
  return canonicalDeviceCertMaterialV1(payloadInput).payloadBytes;
}

export function parseDeviceCertPayloadV1(input: string | Uint8Array | ArrayBuffer): DeviceCertPayloadV1 {
  const text =
    typeof input === "string"
      ? input
      : bytesToUtf8(input instanceof Uint8Array ? input : new Uint8Array(input));
  if (utf8ToBytes(text).length > DEVICE_CERT_MAX_PAYLOAD_BYTES) {
    fail(
      "device-cert-payload-too-large",
      `device certificate payload vượt ${DEVICE_CERT_MAX_PAYLOAD_BYTES} bytes`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail("device-cert-malformed", "device certificate payload không phải JSON hợp lệ");
  }
  return validateDeviceCertPayloadV1(parsed);
}

function normalizeEcdsaPublicJwk(jwk: JsonWebKey): IdentityPublicJwk {
  if (!jwk.x || !jwk.y || jwk.crv !== "P-256" || jwk.kty !== "EC") {
    fail("device-cert-key-invalid", "không export được ECDSA P-256 public JWK");
  }
  return { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, ext: true, key_ops: [] };
}

export async function generateEcdsaP256KeyPair(options: {
  extractable?: boolean;
} = {}): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    options.extractable ?? false,
    ["sign", "verify"],
  );
}

export async function exportEcdsaP256PublicJwk(
  publicKey: CryptoKey,
): Promise<IdentityPublicJwk> {
  assertEcdsaP256PublicKey(publicKey);
  return normalizeEcdsaPublicJwk(await crypto.subtle.exportKey("jwk", publicKey));
}

export async function importEcdsaP256PublicKey(
  jwkInput: IdentityPublicJwk,
): Promise<CryptoKey> {
  const jwk = validatePublicJwk(jwkInput, "aikPublicKey");
  return crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, ext: true },
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["verify"],
  );
}

export async function importEcdsaP256PrivateKeyPkcs8(
  pkcs8Input: Uint8Array | ArrayBuffer,
  options: { extractable?: boolean } = {},
): Promise<CryptoKey> {
  const pkcs8 =
    pkcs8Input instanceof Uint8Array ? pkcs8Input : new Uint8Array(pkcs8Input);
  try {
    return await crypto.subtle.importKey(
      "pkcs8",
      pkcs8 as BufferSource,
      { name: "ECDSA", namedCurve: "P-256" },
      options.extractable ?? false,
      ["sign"],
    );
  } catch {
    fail("device-cert-key-invalid", "AIK private key không import được như ECDSA P-256");
  }
}

function assertEcdsaP256PrivateKey(key: CryptoKey): void {
  const algorithm = key.algorithm as { name?: string; namedCurve?: string };
  if (
    key.type !== "private" ||
    algorithm.name !== "ECDSA" ||
    algorithm.namedCurve !== "P-256" ||
    !key.usages.includes("sign")
  ) {
    fail("device-cert-key-invalid", "AIK private key phải là ECDSA P-256 sign key");
  }
}

function assertEcdsaP256PublicKey(key: CryptoKey): void {
  const algorithm = key.algorithm as { name?: string; namedCurve?: string };
  if (
    key.type !== "public" ||
    algorithm.name !== "ECDSA" ||
    algorithm.namedCurve !== "P-256" ||
    !key.usages.includes("verify")
  ) {
    fail("device-cert-key-invalid", "AIK public key phải là ECDSA P-256 verify key");
  }
}

function assertEcdsaP256SignatureShape(signature: Uint8Array): void {
  if (signature.length !== ECDSA_P256_SIGNATURE_BYTES) {
    fail(
      "device-cert-signature-invalid",
      `ECDSA P-256 signature phải đúng ${ECDSA_P256_SIGNATURE_BYTES} bytes P1363`,
    );
  }
}

export async function signDeviceCertV1(args: {
  payload: unknown;
  aikPrivateKey: CryptoKey;
}): Promise<SignedDeviceCertV1> {
  assertEcdsaP256PrivateKey(args.aikPrivateKey);
  const material = canonicalDeviceCertMaterialV1(args.payload);
  const rawSignature = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      args.aikPrivateKey,
      material.signingInput as BufferSource,
    ),
  );
  assertEcdsaP256SignatureShape(rawSignature);
  return {
    ...material,
    signature: rawSignature,
  };
}

async function ensureAikPublicKey(
  keyOrJwk: CryptoKey | IdentityPublicJwk,
): Promise<CryptoKey> {
  if (keyOrJwk instanceof CryptoKey) {
    assertEcdsaP256PublicKey(keyOrJwk);
    return keyOrJwk;
  }
  return importEcdsaP256PublicKey(keyOrJwk);
}

/** Verify schema + native WebCrypto P1363 signature + optional monotonic/time context. */
export async function verifyDeviceCertV1(args: {
  payload: unknown;
  signature: Uint8Array | ArrayBuffer;
} & VerifyDeviceCertOptions): Promise<VerifiedDeviceCertV1> {
  const material = canonicalDeviceCertMaterialV1(args.payload);
  const signatureInput =
    args.signature instanceof Uint8Array
      ? new Uint8Array(args.signature)
      : new Uint8Array(args.signature.slice(0));
  assertEcdsaP256SignatureShape(signatureInput);

  if (args.expectedAccount !== undefined) {
    assertCanonicalUuid(args.expectedAccount, "expectedAccount");
    if (material.payload.account !== args.expectedAccount) {
      fail("device-cert-account-mismatch", "device certificate account mismatch");
    }
  }
  if (args.expectedDevice !== undefined) {
    assertCanonicalUuid(args.expectedDevice, "expectedDevice");
    if (material.payload.device !== args.expectedDevice) {
      fail("device-cert-device-mismatch", "device certificate device mismatch");
    }
  }
  if (args.minimumAikEpoch !== undefined) {
    assertPositiveInteger(args.minimumAikEpoch, "minimumAikEpoch");
    if (material.payload.aik_epoch < args.minimumAikEpoch) {
      fail("device-cert-epoch-rollback", "device certificate aik_epoch rollback");
    }
  }
  if (args.minimumCertSerial !== undefined) {
    assertPositiveInteger(args.minimumCertSerial, "minimumCertSerial");
    if (material.payload.cert_serial < args.minimumCertSerial) {
      fail("device-cert-serial-rollback", "device certificate cert_serial rollback");
    }
  }
  if (args.maxLifetimeSeconds !== undefined) {
    assertPositiveInteger(args.maxLifetimeSeconds, "maxLifetimeSeconds");
    if (
      material.payload.expires_at - material.payload.created_at >
      args.maxLifetimeSeconds
    ) {
      fail("device-cert-lifetime-invalid", "device certificate lifetime vượt policy cap");
    }
  }
  if (args.now !== undefined) {
    assertPositiveInteger(args.now, "now");
    if (args.now < material.payload.created_at) {
      fail("device-cert-not-yet-valid", "device certificate chưa tới thời điểm hiệu lực");
    }
    if (args.now >= material.payload.expires_at) {
      fail("device-cert-expired", "device certificate đã hết hạn");
    }
  }

  const aikPublicKey = await ensureAikPublicKey(args.aikPublicKey);
  const ok = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    aikPublicKey,
    signatureInput as BufferSource,
    material.signingInput as BufferSource,
  );
  if (!ok) {
    fail("device-cert-signature-invalid", "device certificate signature không hợp lệ");
  }
  return {
    ...material,
    signature: signatureInput,
    signatureBase64Url: bytesToBase64Url(signatureInput),
  };
}
