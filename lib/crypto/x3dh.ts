// X3DH-like session bootstrap — M2-PR3, RFC 003 §7.
// Pure crypto core: DH1..DH4, HKDF SK derivation, session id, AD, bundle
// verification glue, simultaneous-initiation canonical resolution. Không có
// network/IO; state persist thuộc M2-PR5, send integration thuộc M3.

import {
  canonicalJson,
  utf8ToBytes,
  bytesToBase64Url,
} from "./encoding";
import type { IdentityPublicJwk } from "./identity";
import {
  verifyDeviceCertV1,
  type DeviceCertPayloadV1,
} from "./device-cert";
import { verifySpkSignature } from "./prekeys";

export const X3DH_INFO = "privatechat/x3dh/p256/v1";
export const DR_SESSION_ID_DOMAIN = "privatechat/dr-session-id/p256/v1";
export const DR_SESSION_CONTEXT_DOMAIN = "privatechat/dr-session-context/p256/v1";
export const X3DH_PROTOCOL_SUITE = "pc-dr-p256-v1";
export const DH_OUTPUT_BYTES = 32;

export type X3dhErrorCode =
  | "x3dh-input-invalid"
  | "x3dh-key-invalid"
  | "x3dh-bundle-invalid"
  | "x3dh-cert-invalid"
  | "x3dh-spk-invalid"
  | "x3dh-account-mismatch";

export class X3dhError extends Error {
  readonly code: X3dhErrorCode;
  constructor(code: X3dhErrorCode, message: string) {
    super(message);
    this.name = "X3dhError";
    this.code = code;
  }
}

function fail(code: X3dhErrorCode, message: string): never {
  throw new X3dhError(code, message);
}

// ---------- ECDH primitive ----------

async function importEcdhPublicJwk(jwk: IdentityPublicJwk): Promise<CryptoKey> {
  if (
    !jwk ||
    jwk.kty !== "EC" ||
    jwk.crv !== "P-256" ||
    typeof jwk.x !== "string" ||
    typeof jwk.y !== "string"
  ) {
    fail("x3dh-key-invalid", "ECDH public JWK malformed");
  }
  return crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, ext: true },
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
}

/** Raw X25519-style ECDH x-coordinate output, 32 bytes cho P-256. */
export async function dhP256(
  privateKey: CryptoKey,
  publicKeyJwk: IdentityPublicJwk,
): Promise<Uint8Array> {
  const pub = await importEcdhPublicJwk(publicKeyJwk);
  const bits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: pub },
    privateKey,
    DH_OUTPUT_BYTES * 8,
  );
  return new Uint8Array(bits);
}

// ---------- HKDF ----------

async function hkdfSha256(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: string,
  lengthBytes: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    ikm as BufferSource,
    "HKDF",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: salt as BufferSource,
      info: utf8ToBytes(info) as BufferSource,
    },
    key,
    lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

// ---------- shared-secret assembly (RFC 003 §7) ----------

function uint32be(n: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n, false);
  return out;
}

/**
 * ikm = uint32be(len)||DH cho từng DH theo thứ tự DH1..DH4 (bỏ DH4 khi không
 * có OPK). Length-prefix chống concatenation ambiguity giữa các DH shares.
 */
export function assembleX3dhIkm(
  dh1: Uint8Array,
  dh2: Uint8Array,
  dh3: Uint8Array,
  dh4: Uint8Array | null,
): Uint8Array {
  const parts = dh4 ? [dh1, dh2, dh3, dh4] : [dh1, dh2, dh3];
  const total = parts.reduce((acc, p) => acc + 4 + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(uint32be(part.length), offset);
    offset += 4;
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export async function deriveX3dhSk(ikm: Uint8Array): Promise<Uint8Array> {
  // RFC: salt = 32 zero bytes — explicit cho vector reproducibility.
  return hkdfSha256(ikm, new Uint8Array(32), X3DH_INFO, 32);
}

// ---------- session context / AD / session id ----------

/**
 * Canonical session context: tuple theo VAI TRÒ (initiator/responder), không
 * sort — cả hai phía biết ai initiate nên encode giống nhau byte-exact.
 */
export function canonicalSessionContext(args: {
  initiatorAccount: string;
  initiatorDevice: string;
  responderAccount: string;
  responderDevice: string;
}): Uint8Array {
  return utf8ToBytes(
    canonicalJson({
      ia: args.initiatorAccount,
      id: args.initiatorDevice,
      ra: args.responderAccount,
      rd: args.responderDevice,
      v: X3DH_PROTOCOL_SUITE,
    }),
  );
}

export async function sessionContextHash(args: {
  initiatorAccount: string;
  initiatorDevice: string;
  responderAccount: string;
  responderDevice: string;
}): Promise<Uint8Array> {
  const input = utf8ToBytes(
    `${DR_SESSION_CONTEXT_DOMAIN}\n${bytesToBase64Url(canonicalSessionContext(args))}`,
  );
  // Domain separation qua prefix; base64url tránh ambiguity khi concatenate.
  return new Uint8Array(await crypto.subtle.digest("SHA-256", input as BufferSource));
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

/** AD_x3dh = SHA256(certA) || SHA256(certB) || session_context_hash (96 bytes). */
export async function computeAdX3dh(args: {
  initiatorCertCanonicalBytes: Uint8Array;
  responderCertCanonicalBytes: Uint8Array;
  initiatorAccount: string;
  initiatorDevice: string;
  responderAccount: string;
  responderDevice: string;
}): Promise<Uint8Array> {
  const [hashA, hashB, contextHash] = await Promise.all([
    sha256(args.initiatorCertCanonicalBytes),
    sha256(args.responderCertCanonicalBytes),
    sessionContextHash(args),
  ]);
  const out = new Uint8Array(96);
  out.set(hashA, 0);
  out.set(hashB, 32);
  out.set(contextHash, 64);
  return out;
}

/**
 * session_id = base64url(SHA256(domain || LF || AD || canonical_json({ek,
 * spk, opk}))). Public identifier cho lookup/dedupe — không phải secret.
 */
export async function computeSessionId(args: {
  adX3dh: Uint8Array;
  ekPublicJwk: IdentityPublicJwk;
  spkId: string;
  opkId: string | null;
}): Promise<string> {
  const suffix = canonicalJson({
    ek: args.ekPublicJwk,
    spk: args.spkId,
    opk: args.opkId,
  });
  const prefix = utf8ToBytes(`${DR_SESSION_ID_DOMAIN}\n`);
  const suffixBytes = utf8ToBytes(suffix);
  const input = new Uint8Array(
    prefix.length + args.adX3dh.length + suffixBytes.length,
  );
  input.set(prefix, 0);
  input.set(args.adX3dh, prefix.length);
  input.set(suffixBytes, prefix.length + args.adX3dh.length);
  return bytesToBase64Url(await sha256(input));
}

// ---------- bundle verification glue ----------

export interface PrekeyBundleDeviceFields {
  id: string;
  account: string;
  suite: string;
  aik_epoch: number;
  cert_serial: number;
  dak: IdentityPublicJwk;
  dsk: IdentityPublicJwk;
  cert_payload: DeviceCertPayloadV1;
  /** hex string từ RPC jsonb. */
  cert_signature: string;
}

export interface PrekeyBundleSpkFields {
  id: string;
  public_key: IdentityPublicJwk;
  /** hex string từ RPC jsonb. */
  signature: string;
  serial: number;
  valid_from_unix: number;
  valid_until_unix: number;
}

export interface PrekeyBundleOpkFields {
  id: string;
  public_key: IdentityPublicJwk;
}

export interface ClaimedPrekeyBundle {
  device: PrekeyBundleDeviceFields;
  spk: PrekeyBundleSpkFields;
  opk: PrekeyBundleOpkFields | null;
  degraded: boolean;
}

function hexToBytesUnchecked(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    fail("x3dh-bundle-invalid", "hex field malformed");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export interface VerifiedBundle {
  device: PrekeyBundleDeviceFields;
  spk: PrekeyBundleSpkFields;
  opk: PrekeyBundleOpkFields | null;
  degraded: boolean;
}

/**
 * Verify bundle fetch từ server trước khi bootstrap:
 *  - cert signature hợp lệ theo AIK public key caller cung cấp (pin/verify
 *    hook — AIK trust là M5 concern, core chỉ nhận key đã quyết định trust);
 *  - cert binding đúng account/device + monotonic epoch/serial hooks;
 *  - mirror fields dak/dsk khớp cert payload — server không transplant được;
 *  - SPK signature hợp lệ theo DSK trong cert + validity window + serial
 *    monotonic hook.
 * Malicious server có thể phát bundle sai nhưng không forge được signatures —
 * worst case là DoS, không phải MITM trong threat model đã pin.
 */
export async function verifyClaimedBundle(args: {
  bundle: ClaimedPrekeyBundle;
  aikPublicKey: CryptoKey | IdentityPublicJwk;
  expectedAccount: string;
  nowUnix: number;
  minimumAikEpoch?: number;
  minimumCertSerial?: number;
  minimumSpkSerial?: number;
}): Promise<VerifiedBundle> {
  const { bundle } = args;
  if (!bundle?.device || !bundle.spk) {
    fail("x3dh-bundle-invalid", "bundle thiếu device/spk");
  }
  const d = bundle.device;
  if (d.account !== args.expectedAccount) {
    fail("x3dh-account-mismatch", "bundle account mismatch");
  }
  if (d.suite !== X3DH_PROTOCOL_SUITE) {
    fail("x3dh-bundle-invalid", "bundle suite không xác định");
  }

  // Cert chain — cert_payload/signature verify đầy đủ.
  let certSig: Uint8Array;
  try {
    certSig = hexToBytesUnchecked(d.cert_signature);
  } catch (e) {
    if (e instanceof X3dhError) throw e;
    fail("x3dh-cert-invalid", "cert signature hex malformed");
  }
  try {
    await verifyDeviceCertV1({
      payload: d.cert_payload,
      signature: certSig,
      aikPublicKey: args.aikPublicKey,
      expectedAccount: args.expectedAccount,
      expectedDevice: d.id,
      minimumAikEpoch: args.minimumAikEpoch,
      minimumCertSerial: args.minimumCertSerial,
      now: args.nowUnix,
    });
  } catch (e) {
    fail(
      "x3dh-cert-invalid",
      `cert verify failed: ${(e as Error).message ?? "unknown"}`,
    );
  }

  // Mirror fields phải khớp cert — server không thể trả dak/dsk khác cert.
  const certPayload = d.cert_payload;
  if (
    canonicalJson(certPayload.dak) !== canonicalJson(d.dak) ||
    canonicalJson(certPayload.dsk) !== canonicalJson(d.dsk)
  ) {
    fail("x3dh-bundle-invalid", "mirror dak/dsk lệch cert payload");
  }

  // SPK signature theo DSK trong cert.
  let spkSig: Uint8Array;
  try {
    spkSig = hexToBytesUnchecked(bundle.spk.signature);
  } catch (e) {
    if (e instanceof X3dhError) throw e;
    fail("x3dh-spk-invalid", "spk signature hex malformed");
  }
  try {
    await verifySpkSignature({
      deviceId: d.id,
      spkId: bundle.spk.id,
      spkPublicKey: bundle.spk.public_key,
      validFromUnix: bundle.spk.valid_from_unix,
      validUntilUnix: bundle.spk.valid_until_unix,
      signature: spkSig,
      dskPublicKey: certPayload.dsk,
      now: args.nowUnix,
      serial: bundle.spk.serial,
      minimumSerial: args.minimumSpkSerial,
    });
  } catch (e) {
    fail(
      "x3dh-spk-invalid",
      `spk verify failed: ${(e as Error).message ?? "unknown"}`,
    );
  }

  return {
    device: d,
    spk: bundle.spk,
    opk: bundle.opk ?? null,
    degraded: bundle.degraded === true || bundle.opk == null,
  };
}

// ---------- initiator / responder bootstrap ----------

export interface X3dhSessionOutput {
  /** 32-byte shared secret — input cho Double Ratchet root step (M2-PR4). */
  sk: Uint8Array;
  adX3dh: Uint8Array;
  sessionId: string;
}

/**
 * Initiator A: sau khi verify bundle, sinh EK_A ephemeral rồi derive SK.
 * Caller giữ EK private cho initial header, zero sau khi xong.
 */
export async function x3dhInitiate(args: {
  ourDakPrivateKey: CryptoKey;
  ekPrivateKey: CryptoKey;
  ekPublicJwk: IdentityPublicJwk;
  bundle: VerifiedBundle;
  initiatorAccount: string;
  initiatorDevice: string;
  initiatorCertCanonicalBytes: Uint8Array;
  responderCertCanonicalBytes: Uint8Array;
}): Promise<X3dhSessionOutput> {
  const b = args.bundle;
  const dh1 = await dhP256(args.ourDakPrivateKey, b.spk.public_key);
  const dh2 = await dhP256(args.ekPrivateKey, b.device.dak);
  const dh3 = await dhP256(args.ekPrivateKey, b.spk.public_key);
  const dh4 = b.opk ? await dhP256(args.ekPrivateKey, b.opk.public_key) : null;

  const ikm = assembleX3dhIkm(dh1, dh2, dh3, dh4);
  const sk = await deriveX3dhSk(ikm);
  ikm.fill(0);
  dh1.fill(0);
  dh2.fill(0);
  dh3.fill(0);
  dh4?.fill(0);

  const adX3dh = await computeAdX3dh({
    initiatorCertCanonicalBytes: args.initiatorCertCanonicalBytes,
    responderCertCanonicalBytes: args.responderCertCanonicalBytes,
    initiatorAccount: args.initiatorAccount,
    initiatorDevice: args.initiatorDevice,
    responderAccount: b.device.account,
    responderDevice: b.device.id,
  });
  const sessionId = await computeSessionId({
    adX3dh,
    ekPublicJwk: args.ekPublicJwk,
    spkId: b.spk.id,
    opkId: b.opk?.id ?? null,
  });
  return { sk, adX3dh, sessionId };
}

/**
 * Responder B: derive cùng SK từ private keys của mình + public materials
 * trong initial header. ECDH đối xứng — thứ tự DH mapping:
 *   DH1 = DH(SPK_B_priv, IK_A_pub)   (= initiator DH(IK_A, SPK_B))
 *   DH2 = DH(IK_B_priv, EK_A_pub)
 *   DH3 = DH(SPK_B_priv, EK_A_pub)
 *   DH4 = DH(OPK_B_priv, EK_A_pub)   nếu có
 */
export async function x3dhRespond(args: {
  ourDakPrivateKey: CryptoKey;
  ourSpkPrivateKey: CryptoKey;
  ourOpkPrivateKey: CryptoKey | null;
  initiatorDakPublicJwk: IdentityPublicJwk;
  ekPublicJwk: IdentityPublicJwk;
  spkId: string;
  opkId: string | null;
  initiatorAccount: string;
  initiatorDevice: string;
  responderAccount: string;
  responderDevice: string;
  initiatorCertCanonicalBytes: Uint8Array;
  responderCertCanonicalBytes: Uint8Array;
}): Promise<X3dhSessionOutput> {
  const dh1 = await dhP256(args.ourSpkPrivateKey, args.initiatorDakPublicJwk);
  const dh2 = await dhP256(args.ourDakPrivateKey, args.ekPublicJwk);
  const dh3 = await dhP256(args.ourSpkPrivateKey, args.ekPublicJwk);
  const dh4 = args.ourOpkPrivateKey
    ? await dhP256(args.ourOpkPrivateKey, args.ekPublicJwk)
    : null;

  const ikm = assembleX3dhIkm(dh1, dh2, dh3, dh4);
  const sk = await deriveX3dhSk(ikm);
  ikm.fill(0);
  dh1.fill(0);
  dh2.fill(0);
  dh3.fill(0);
  dh4?.fill(0);

  const adX3dh = await computeAdX3dh({
    initiatorCertCanonicalBytes: args.initiatorCertCanonicalBytes,
    responderCertCanonicalBytes: args.responderCertCanonicalBytes,
    initiatorAccount: args.initiatorAccount,
    initiatorDevice: args.initiatorDevice,
    responderAccount: args.responderAccount,
    responderDevice: args.responderDevice,
  });
  const sessionId = await computeSessionId({
    adX3dh,
    ekPublicJwk: args.ekPublicJwk,
    spkId: args.spkId,
    opkId: args.opkId,
  });
  return { sk, adX3dh, sessionId };
}

// ---------- simultaneous initiation canonical resolution ----------

export interface InitiationTuple {
  account: string;
  device: string;
  /** EK public JWK của initial session đó — nonce unique. */
  ekPublicJwk: IdentityPublicJwk;
}

function tupleBytes(t: InitiationTuple): string {
  // Canonical serialization cho so sánh: lowercase account/device uuid đã
  // canonical sẵn, jwk canonical json deterministic.
  return `${t.account}|${t.device}|${canonicalJson(t.ekPublicJwk)}`;
}

/**
 * RFC 003 §8.4: canonical initiator tuple — so lexicographic byte-order trên
 * canonical encoding. Tuple NHỎ HƠN là canonical winner. Deterministic, cả
 * hai phía tính ra cùng kết quả mà không cần liên lạc thêm.
 */
export function compareInitiationTuples(
  a: InitiationTuple,
  b: InitiationTuple,
): -1 | 0 | 1 {
  const sa = tupleBytes(a);
  const sb = tupleBytes(b);
  if (sa === sb) return 0;
  return sa < sb ? -1 : 1;
}

/**
 * Quyết định adopt khi nhận inbound competing initial session `incoming`
 * trong lúc đang có outbound initial session `outbound`:
 *  - incoming canonical → adopt incoming, discard outbound (+resend logical);
 *  - outbound canonical → giữ outbound, peer sẽ tự converge;
 *  - trùng tuple (cùng session) → không phải competition.
 * Pure function — state merge/resend logic thuộc session layer (M2-PR5/M3).
 */
export function resolveSimultaneousInitiation(args: {
  outbound: InitiationTuple;
  incoming: InitiationTuple;
}): "adopt-incoming" | "keep-outbound" | "same-session" {
  const cmp = compareInitiationTuples(args.outbound, args.incoming);
  if (cmp === 0) return "same-session";
  // incoming canonical nghĩa là incoming < outbound
  return cmp === 1 ? "adopt-incoming" : "keep-outbound";
}

/** Ephemeral keypair cho initial bootstrap — extractable false đủ vì chỉ derive. */
export async function generateX3dhEphemeral(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
}
