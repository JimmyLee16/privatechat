// Immutable append-only algorithm-suite registry — RFC 006 §6.
//
// QUY TẮC BẤT BIẾN:
// 1. Registry là client-shipped data, append-only. Một ID đã release không
//    bao giờ đổi primitive/encoding/transcript/security semantics.
// 2. Entries được deep-freeze. KHÔNG mutate ở runtime; thay đổi lifecycle chỉ
//    xảy ra ở release mới qua edit source + review (xem types.ts transitions).
// 3. numericId 0x0000 reserved invalid, không bao giờ gán.
// 4. Mọi lookup/validate phải fail-closed: unknown/unsupported/forbidden → throw.

import {
  SuiteError,
  isLifecycleTransitionAllowed,
  lifecycleAllowsRead,
  lifecycleAllowsWrite,
  type AlgorithmSuite,
  type SuiteLifecycle,
} from "./types";

/** 0x0000 reserved invalid (RFC 006 §6.1). */
export const SUITE_ID_RESERVED_INVALID = 0x0000;

// ---------- Initial entries (RFC 006 §6.2) ----------

/**
 * PC-C1 — legacy hiện hữu. Mô tả CHÍNH XÁC behavior production hiện tại:
 * - Key establishment: ECDH P-256 static NIKE, không artifact
 *   (lib/crypto/identity.ts, lib/crypto/audience.ts:32-43).
 * - KDF: HKDF-SHA256, salt = conv_id utf8, info legacy hard-code
 *   "senderkey-v1" (keywrap) / "signal" (call HMAC) — không transcript binding.
 * - AEAD: AES-256-GCM (WebCrypto AES-GCM length 256), nonce 12B, tag 16B.
 * - Keywrap rows: raw AES-GCM ciphertext trong bytea + iv column riêng,
 *   KHÔNG có envelope marker nào.
 * - Message ciphertext: ghi v2 (magic PCMSG02\0 + AAD v2, message.ts:97-105);
 *   đọc cả v1 (không magic, không AAD) lẫn v2 — dual-read legacy.
 * - File encryption: AES-GCM-256 file key nằm trong message ciphertext.
 * - Audience fingerprint PCAUD01 hard-code P-256 (sender-key.ts:415-463).
 *
 * Lifecycle "write-preferred" phản ánh hiện trạng (đây là write suite duy
 * nhất). Sau rollout agility (RFC 006 §9.5 stage D) nó transition → read-only
 * trong một release sau — không mutate entry này ở runtime.
 */
const PC_C1: AlgorithmSuite = {
  numericId: 0x0001,
  id: "PC-C1",
  lifecycle: "write-preferred",
  establishment: {
    kind: "static-nike",
    algorithm: "ECDH-P256",
    artifact: "none",
  },
  kdf: {
    algorithm: "HKDF-SHA256",
    // Legacy labels hard-code; KHÔNG phải transcript v3.
    transcriptVersion: "privatechat/legacy-labels/v1",
  },
  aead: {
    algorithm: "AES-256-GCM",
    nonceBytes: 12,
    tagBytes: 16,
  },
  hash: "SHA-256",
  mac: "HMAC-SHA256",
  publicKeyFormats: ["jwk"],
  wireEnvelope: 2,
  legacyReadEnvelopes: [1, 2],
  rank: 1,
  introducedIn: "legacy-pre-agility",
  notes:
    "Legacy v1/v2 hiện hữu; không envelope v3, không artifact. " +
    "Sau rollout → read-only (RFC 006 §9.5).",
};

/**
 * PC-C2P — DRAFT reserve, chưa implement. Cùng primitive P-256 như PC-C1 nhưng
 * envelope/transcript v3. Mục đích: tách migration wire/agility khỏi migration
 * key type, rollout không buộc rotate identity key ngay (RFC 006 §6.2/§9.5 A).
 * Không mạnh hơn về mặt toán học.
 */
const PC_C2P: AlgorithmSuite = {
  numericId: 0x0002,
  id: "PC-C2P",
  lifecycle: "draft",
  establishment: {
    kind: "static-nike",
    algorithm: "ECDH-P256",
    artifact: "none",
  },
  kdf: {
    algorithm: "HKDF-SHA256",
    transcriptVersion: "privatechat/kdf-transcript/v3",
  },
  aead: {
    algorithm: "AES-256-GCM",
    nonceBytes: 12,
    tagBytes: 16,
  },
  hash: "SHA-256",
  mac: "HMAC-SHA256",
  publicKeyFormats: ["jwk"],
  wireEnvelope: 3,
  rank: 2,
  introducedIn: "rfc-006-draft",
  notes: "Transition write-preferred dự kiến; chưa implement.",
};

/**
 * PC-C2X — DRAFT reserve, chưa implement. X25519 static/ephemeral NIKE,
 * envelope/transcript v3. Baseline classical agile trước hybrid; cần thêm
 * X25519 key vào bundle (RFC 006 §9.5 B). Không phải excuse trì hoãn hybrid.
 */
const PC_C2X: AlgorithmSuite = {
  numericId: 0x0003,
  id: "PC-C2X",
  lifecycle: "draft",
  establishment: {
    kind: "static-nike",
    algorithm: "X25519",
    artifact: "none",
  },
  kdf: {
    algorithm: "HKDF-SHA256",
    transcriptVersion: "privatechat/kdf-transcript/v3",
  },
  aead: {
    algorithm: "AES-256-GCM",
    nonceBytes: 12,
    tagBytes: 16,
  },
  hash: "SHA-256",
  mac: "HMAC-SHA256",
  publicKeyFormats: ["raw-public", "jwk"],
  wireEnvelope: 3,
  rank: 3,
  introducedIn: "rfc-006-draft",
  notes: "Optional classical agile; chưa implement.",
};

/**
 * PC-H1 — DRAFT reserve, chưa implement. Hybrid KEM MLKEM768-X25519 (X-Wing),
 * envelope/transcript v3, artifact = kem-ciphertext trong keywrap header.
 * Chỉ bật sau dependency/native-support gate + construction chuẩn final
 * (RFC 006 §9.2/§9.5 C). KHÔNG tự compose combiner ad hoc; nếu spec đổi bytes/
 * semantics trước finalize → cấp suite ID mới, không sửa entry này.
 */
const PC_H1: AlgorithmSuite = {
  numericId: 0x0101,
  id: "PC-H1",
  lifecycle: "draft",
  establishment: {
    kind: "hybrid-kem",
    algorithm: "MLKEM768-X25519",
    artifact: "kem-ciphertext",
  },
  kdf: {
    // SHA-256 hoặc SHA-384 theo final X-Wing guidance — finalize khi implement.
    algorithm: "HKDF-SHA256",
    transcriptVersion: "privatechat/kdf-transcript/v3",
  },
  aead: {
    algorithm: "AES-256-GCM",
    nonceBytes: 12,
    tagBytes: 16,
  },
  hash: "SHA-256",
  mac: "HMAC-SHA256",
  publicKeyFormats: ["raw-public"],
  wireEnvelope: 3,
  rank: 4,
  introducedIn: "rfc-006-draft",
  notes:
    "experimental → write-preferred sau dependency/security gate; " +
    "không forward secrecy một mình (cần #3 ratchet).",
};

function freezeDeep<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) {
      freezeDeep((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

/**
 * Registry append-only. Thêm suite mới = append entry mới ở cuối list này
 * trong một release mới; KHÔNG reorder, KHÔNG sửa entry đã release.
 */
const REGISTRY_ENTRIES: readonly AlgorithmSuite[] = Object.freeze(
  [PC_C1, PC_C2P, PC_C2X, PC_H1].map((entry) => freezeDeep({ ...entry })),
);

// ---------- Lookup helpers (non-throwing) ----------

export function listSuites(): readonly AlgorithmSuite[] {
  return REGISTRY_ENTRIES;
}

export function getSuiteByNumericId(
  numericId: number,
): AlgorithmSuite | undefined {
  return REGISTRY_ENTRIES.find((entry) => entry.numericId === numericId);
}

export function getSuiteById(id: string): AlgorithmSuite | undefined {
  return REGISTRY_ENTRIES.find((entry) => entry.id === id);
}

// ---------- Fail-closed resolution ----------

function resolve(
  ref: number | string | AlgorithmSuite,
): AlgorithmSuite | undefined {
  if (typeof ref === "number") return getSuiteByNumericId(ref);
  if (typeof ref === "string") return getSuiteById(ref);
  return ref;
}

/**
 * Resolve + validate một suite cho operation "read" hoặc "write".
 * FAIL-CLOSED (RFC 006 §5 rule 7): unknown magic/suite, draft chưa release,
 * forbidden, malformed → throw SuiteError; không fallback v1.
 */
export function requireSuite(
  ref: number | string | AlgorithmSuite,
  op: "read" | "write",
): AlgorithmSuite {
  const suite = resolve(ref);
  if (!suite || suite.numericId === SUITE_ID_RESERVED_INVALID) {
    throw new SuiteError(
      "suite-unknown",
      `Suite không xác định cho op=${op}`,
    );
  }
  if (suite.lifecycle === "forbidden") {
    throw new SuiteError(
      "suite-forbidden",
      `Suite ${suite.id} bị cấm đọc/ghi`,
    );
  }
  if (suite.lifecycle === "draft") {
    throw new SuiteError(
      "suite-draft",
      `Suite ${suite.id} chưa phát hành wire format`,
    );
  }
  if (suite.lifecycle === "experimental") {
    // Experimental cần feature-flag gate ở caller — registry mặc định chặn.
    throw new SuiteError(
      "suite-experimental-gated",
      `Suite ${suite.id} cần feature flag gate`,
    );
  }
  if (op === "read" && !lifecycleAllowsRead(suite.lifecycle)) {
    throw new SuiteError(
      "suite-not-readable",
      `Suite ${suite.id} không được phép đọc`,
    );
  }
  if (op === "write" && !lifecycleAllowsWrite(suite.lifecycle)) {
    throw new SuiteError(
      "suite-not-writable",
      `Suite ${suite.id} không được phép ghi`,
    );
  }
  return suite;
}

/** Numeric ID (u16 BE trong envelope v3) → suite, fail-closed cho read. */
export function requireSuiteForEnvelopeRead(numericId: number): AlgorithmSuite {
  return requireSuite(numericId, "read");
}

/** Hiện tại chỉ một write suite — helper chọn write target mặc định. */
export function currentWriteSuite(): AlgorithmSuite {
  const preferred = REGISTRY_ENTRIES.filter((entry) =>
    lifecycleAllowsWrite(entry.lifecycle),
  );
  if (preferred.length === 0) {
    throw new SuiteError(
      "suite-registry-corrupt",
      "Registry không có write suite nào",
    );
  }
  // Rank cao nhất trong các write suites.
  return preferred.reduce((a, b) => (b.rank > a.rank ? b : a));
}

// ---------- Lifecycle transition (release-time pure copy) ----------

/**
 * Tạo bản copy frozen của entry với lifecycle mới — CHỈ dùng cho release
 * tooling/tests. KHÔNG mutate registry entry gốc; registry runtime vẫn giữ
 * lifecycle compile-time. Throw nếu transition vi phạm ma trận.
 */
export function withLifecycleTransition(
  suite: AlgorithmSuite,
  to: SuiteLifecycle,
): AlgorithmSuite {
  if (!isLifecycleTransitionAllowed(suite.lifecycle, to)) {
    throw new SuiteError(
      "suite-registry-corrupt",
      `Transition ${suite.lifecycle} → ${to} không hợp lệ`,
    );
  }
  return freezeDeep({ ...suite, lifecycle: to });
}
