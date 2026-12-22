// WebCrypto-backed provider layer — M0-PR3, RFC 006 §8.1.
//
// Đây là NO-OP refactor: mọi primitive giữ NGUYÊN byte-exact behavior legacy
// (ECDH P-256 deriveBits 256, HKDF-SHA256 salt/info caller-controlled,
// AES-GCM-256 nonce 12B, tag 16B mặc định WebCrypto). Module này chỉ di chuyển
// `crypto.subtle` calls ra khỏi orchestration code (audience/message/
// sender-key) vào một boundary duy nhất.
//
// FAIL-CLOSED: mọi entry point validate suite/algorithm — chỉ phục vụ đúng
// primitive PC-C1 (ECDH-P256 static-nike + HKDF-SHA256 + AES-256-GCM).
// Suite draft/experimental/forbidden hoặc algorithm không khớp → throw.

import { getSuiteById, requireSuite } from "../suites/registry";
import {
  SuiteError,
  type AlgorithmSuite,
  type DemProvider,
  type KdfProvider,
  type KeyEstablishmentProvider,
} from "../suites/types";

// ---------- Fail-closed provider errors ----------

export type ProviderErrorCode =
  | "provider-suite-unsupported"
  | "provider-algorithm-unsupported"
  | "provider-input-invalid";

export class CryptoProviderError extends Error {
  readonly code: ProviderErrorCode;
  constructor(code: ProviderErrorCode, message: string) {
    super(message);
    this.name = "CryptoProviderError";
    this.code = code;
  }
}

// ---------- Suite resolution & guards ----------

/**
 * Suite legacy production duy nhất hiện tại. requireSuite(..., "write")
 * fail-closed nếu lifecycle không còn cho phép ghi — đúng tinh thần registry.
 * (Read path vẫn dùng cùng provider: PC-C1 đang write-preferred nên luôn
 * readable; khi transition read-only ở release sau cần revisite helper này.)
 */
export function pcC1Suite(): AlgorithmSuite {
  const suite = getSuiteById("PC-C1");
  if (!suite) {
    throw new SuiteError("suite-registry-corrupt", "Registry thiếu PC-C1");
  }
  // Fail-closed theo lifecycle (draft/forbidden/experimental đều throw).
  return requireSuite(suite, "read");
}

function assertEcdhP256Suite(suite: AlgorithmSuite): void {
  if (
    suite.establishment.kind !== "static-nike" ||
    suite.establishment.algorithm !== "ECDH-P256"
  ) {
    throw new CryptoProviderError(
      "provider-algorithm-unsupported",
      `Provider không hỗ trợ establishment ${suite.establishment.algorithm} (${suite.id})`,
    );
  }
}

function assertHkdfSha256Suite(suite: AlgorithmSuite): void {
  if (suite.kdf.algorithm !== "HKDF-SHA256") {
    throw new CryptoProviderError(
      "provider-algorithm-unsupported",
      `Provider không hỗ trợ KDF ${suite.kdf.algorithm} (${suite.id})`,
    );
  }
}

function assertAesGcmSuite(suite: AlgorithmSuite): void {
  if (suite.aead.algorithm !== "AES-256-GCM" || suite.aead.nonceBytes !== 12) {
    throw new CryptoProviderError(
      "provider-algorithm-unsupported",
      `Provider không hỗ trợ AEAD ${suite.aead.algorithm} (${suite.id})`,
    );
  }
}

function assertNonceLength(nonce: Uint8Array, suite: AlgorithmSuite): void {
  if (nonce.length !== suite.aead.nonceBytes) {
    throw new CryptoProviderError(
      "provider-input-invalid",
      `Nonce phải đúng ${suite.aead.nonceBytes} bytes`,
    );
  }
}

// ---------- Key establishment: ECDH P-256 static NIKE ----------

/**
 * ECDH(myPriv, peerPub) → 256 shared bits. Byte-exact legacy
 * (audience.ts derivePairwiseKek). Legacy PC-C1 KHÔNG transcript-bind —
 * shared secret raw đi thẳng vào HKDF salt=convId.
 */
export async function ecdhP256DeriveBits(
  myPrivateKey: CryptoKey,
  peerPublicKey: CryptoKey,
  suite: AlgorithmSuite = pcC1Suite(),
): Promise<Uint8Array> {
  assertEcdhP256Suite(suite);
  const bits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: peerPublicKey },
    myPrivateKey,
    256,
  );
  return new Uint8Array(bits);
}

// ---------- KDF: HKDF-SHA256 ----------

/**
 * HKDF-SHA256 derive thẳng ra AES-GCM CryptoKey — byte-exact legacy
 * derivePairwiseKek (importKey raw HKDF → deriveKey AES-GCM).
 */
export async function hkdfSha256DeriveAesGcmKey(args: {
  ikm: Uint8Array;
  salt: Uint8Array;
  info: Uint8Array;
  length?: 128 | 256;
  extractable: boolean;
  usages: KeyUsage[];
  suite?: AlgorithmSuite;
}): Promise<CryptoKey> {
  const suite = args.suite ?? pcC1Suite();
  assertHkdfSha256Suite(suite);
  assertAesGcmSuite(suite);
  const hkdfKey = await crypto.subtle.importKey(
    "raw",
    args.ikm as BufferSource,
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: args.salt as BufferSource,
      info: args.info as BufferSource,
    },
    hkdfKey,
    { name: "AES-GCM", length: args.length ?? 256 },
    args.extractable,
    args.usages,
  );
}

/**
 * HKDF-SHA256 derive raw bytes — shape theo KdfProvider RFC 006 §8.1.
 * Legacy PC-C1 chưa dùng deriveBits path này ở production; có sẵn cho
 * provider interface và suite v3 sau này.
 */
export async function hkdfSha256DeriveBytes(args: {
  ikm: Uint8Array;
  salt: Uint8Array;
  info: Uint8Array;
  lengthBytes: number;
  suite?: AlgorithmSuite;
}): Promise<Uint8Array> {
  const suite = args.suite ?? pcC1Suite();
  assertHkdfSha256Suite(suite);
  if (
    !Number.isSafeInteger(args.lengthBytes) ||
    args.lengthBytes <= 0 ||
    args.lengthBytes > 255 * 32
  ) {
    throw new CryptoProviderError(
      "provider-input-invalid",
      "HKDF lengthBytes không hợp lệ",
    );
  }
  const hkdfKey = await crypto.subtle.importKey(
    "raw",
    args.ikm as BufferSource,
    "HKDF",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: args.salt as BufferSource,
      info: args.info as BufferSource,
    },
    hkdfKey,
    args.lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

// ---------- DEM: AES-GCM ----------

async function ensureAesGcmKey(
  key: CryptoKey | Uint8Array,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  if (key instanceof CryptoKey) return key;
  return crypto.subtle.importKey(
    "raw",
    key as BufferSource,
    { name: "AES-GCM" },
    false,
    usages,
  );
}

/**
 * AES-GCM seal — byte-exact legacy. `aad === undefined` → algorithm object
 * KHÔNG có additionalData (legacy v1/keywrap path); có aad → truyền
 * additionalData đúng bytes (legacy v2 path).
 */
export async function aesGcmSeal(args: {
  key: CryptoKey | Uint8Array;
  nonce: Uint8Array;
  plaintext: Uint8Array;
  aad?: Uint8Array;
  suite?: AlgorithmSuite;
}): Promise<Uint8Array> {
  const suite = args.suite ?? pcC1Suite();
  assertAesGcmSuite(suite);
  assertNonceLength(args.nonce, suite);
  const key = await ensureAesGcmKey(args.key, ["encrypt"]);
  const algorithm: AesGcmParams =
    args.aad === undefined
      ? { name: "AES-GCM", iv: args.nonce as BufferSource }
      : {
          name: "AES-GCM",
          iv: args.nonce as BufferSource,
          additionalData: args.aad as BufferSource,
        };
  const ct = await crypto.subtle.encrypt(
    algorithm,
    key,
    args.plaintext as BufferSource,
  );
  return new Uint8Array(ct);
}

/** AES-GCM open — ngược của aesGcmSeal, cùng quy ước aad. */
export async function aesGcmOpen(args: {
  key: CryptoKey | Uint8Array;
  nonce: Uint8Array;
  ciphertext: Uint8Array;
  aad?: Uint8Array;
  suite?: AlgorithmSuite;
}): Promise<Uint8Array> {
  const suite = args.suite ?? pcC1Suite();
  assertAesGcmSuite(suite);
  assertNonceLength(args.nonce, suite);
  const key = await ensureAesGcmKey(args.key, ["decrypt"]);
  const algorithm: AesGcmParams =
    args.aad === undefined
      ? { name: "AES-GCM", iv: args.nonce as BufferSource }
      : {
          name: "AES-GCM",
          iv: args.nonce as BufferSource,
          additionalData: args.aad as BufferSource,
        };
  const pt = await crypto.subtle.decrypt(
    algorithm,
    key,
    args.ciphertext as BufferSource,
  );
  return new Uint8Array(pt);
}

// ---------- Sender-key key material: generate / import / export ----------

/** AES-GCM-256 generate — byte-exact legacy generateSenderKey. */
export async function generateAesGcmKey(args: {
  extractable: boolean;
  usages: KeyUsage[];
  suite?: AlgorithmSuite;
}): Promise<CryptoKey> {
  const suite = args.suite ?? pcC1Suite();
  assertAesGcmSuite(suite);
  return crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    args.extractable,
    args.usages,
  );
}

/** Raw export — byte-exact legacy exportSenderKey. */
export async function exportAesGcmKeyRaw(
  key: CryptoKey,
  suite: AlgorithmSuite = pcC1Suite(),
): Promise<Uint8Array> {
  assertAesGcmSuite(suite);
  return new Uint8Array(await crypto.subtle.exportKey("raw", key));
}

/** Raw import — byte-exact legacy importSenderKey. */
export async function importAesGcmKey(args: {
  raw: Uint8Array;
  extractable: boolean;
  usages: KeyUsage[];
  suite?: AlgorithmSuite;
}): Promise<CryptoKey> {
  const suite = args.suite ?? pcC1Suite();
  assertAesGcmSuite(suite);
  return crypto.subtle.importKey(
    "raw",
    args.raw as BufferSource,
    { name: "AES-GCM" },
    args.extractable,
    args.usages,
  );
}

// ---------- RFC 006 §8.1 provider objects (PC-C1) ----------

/**
 * KeyEstablishmentProvider cho PC-C1. Legacy static NIKE không artifact,
 * KHÔNG transcript binding — tham số transcript của interface bị ignore
 * (transcript v3 chỉ áp dụng cho suite envelope v3, chưa wire production).
 */
export const pcC1KeyEstablishmentProvider: KeyEstablishmentProvider = {
  suite: pcC1Suite(),
  async deriveStaticShared(args: {
    myPrivateKey: unknown;
    peerPublicKey: unknown;
    transcript: Uint8Array;
  }): Promise<Uint8Array> {
    return ecdhP256DeriveBits(
      args.myPrivateKey as CryptoKey,
      args.peerPublicKey as CryptoKey,
      pcC1Suite(),
    );
  },
};

/** KdfProvider cho PC-C1 — HKDF-SHA256 raw bytes. */
export const pcC1KdfProvider: KdfProvider = {
  async deriveKey(args: {
    suite: AlgorithmSuite;
    ikm: Uint8Array;
    salt: Uint8Array;
    info: Uint8Array;
    lengthBytes: number;
  }): Promise<Uint8Array> {
    return hkdfSha256DeriveBytes({
      ikm: args.ikm,
      salt: args.salt,
      info: args.info,
      lengthBytes: args.lengthBytes,
      suite: args.suite,
    });
  },
};

/**
 * DemProvider cho PC-C1. Interface yêu cầu aad bắt buộc — empty aad tương
 * đương no-AAD trong AES-GCM (cùng keystream/tag computation).
 */
export const pcC1DemProvider: DemProvider = {
  async seal(args: {
    suite: AlgorithmSuite;
    key: Uint8Array | CryptoKey;
    nonce: Uint8Array;
    plaintext: Uint8Array;
    aad: Uint8Array;
  }): Promise<Uint8Array> {
    return aesGcmSeal({
      key: args.key,
      nonce: args.nonce,
      plaintext: args.plaintext,
      aad: args.aad,
      suite: args.suite,
    });
  },
  async open(args: {
    suite: AlgorithmSuite;
    key: Uint8Array | CryptoKey;
    nonce: Uint8Array;
    ciphertext: Uint8Array;
    aad: Uint8Array;
  }): Promise<Uint8Array> {
    return aesGcmOpen({
      key: args.key,
      nonce: args.nonce,
      ciphertext: args.ciphertext,
      aad: args.aad,
      suite: args.suite,
    });
  },
};
