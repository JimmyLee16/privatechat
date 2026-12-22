// Algorithm-suite types — RFC 006 §6.1/§8.1.
// Module này là pure type/data substrate: không chứa key material, không gọi
// crypto operation, không tích hợp runtime send/read path (M0-PR1).

/**
 * Lifecycle của một suite (RFC 006 §6.1):
 * - "draft": chưa phát hành wire format — KHÔNG được đọc/ghi production.
 * - "experimental": chỉ sau feature flag/test conversation.
 * - "write-preferred": rollout mặc định cho audience đủ capability.
 * - "write-required": không được ghi suite yếu hơn cho scope đã nâng floor.
 * - "read-only": chỉ decrypt/unwrap history, không ghi mới.
 * - "deprecated": vẫn đọc nếu cần, cảnh báo telemetry/devtools.
 * - "forbidden": không đọc/ghi trừ forensic migration tool riêng.
 */
export type SuiteLifecycle =
  | "draft"
  | "experimental"
  | "write-preferred"
  | "write-required"
  | "read-only"
  | "deprecated"
  | "forbidden";

/** Loại key establishment (RFC 006 §6.1). */
export type EstablishmentKind =
  | "static-nike"
  | "kem"
  | "hybrid-kem"
  | "ratchet-session";

/** Artifact đi kèm envelope keywrap. */
export type EstablishmentArtifact =
  | "none"
  | "ephemeral-public"
  | "kem-ciphertext"
  | "prekey-bundle";

/** Envelope wire version. 1/2 = legacy (không magic / PCMSG02\0), 3 = PCENV03\0. */
export type WireEnvelopeVersion = 1 | 2 | 3;

/**
 * Shape bắt buộc của một registry entry (RFC 006 §6.1). Semantics immutable:
 * một numeric/string ID đã release không bao giờ đổi primitive, encoding,
 * transcript hay security semantics — mọi thay đổi là suite ID mới.
 */
export interface AlgorithmSuite {
  /** u16 trong envelope v3; 0x0000 reserved invalid, không bao giờ gán. */
  readonly numericId: number;
  /** Stable string ID, ví dụ "PC-C1". */
  readonly id: string;
  readonly lifecycle: SuiteLifecycle;
  readonly establishment: {
    readonly kind: EstablishmentKind;
    /** "ECDH-P256" | "X25519" | "MLKEM768-X25519" | ... */
    readonly algorithm: string;
    readonly artifact: EstablishmentArtifact;
  };
  readonly kdf: {
    /** "HKDF-SHA256" | "HKDF-SHA384" | ... */
    readonly algorithm: string;
    /**
     * Versioned transcript/label scheme. Legacy PC-C1 dùng labels hard-code
     * ("senderkey-v1"/"signal"); suite v3 dùng "privatechat/kdf-transcript/v3".
     */
    readonly transcriptVersion: string;
  };
  readonly aead: {
    /** "AES-256-GCM" | "CHACHA20-POLY1305" | ... */
    readonly algorithm: string;
    readonly nonceBytes: number;
    readonly tagBytes: number;
  };
  readonly hash: string;
  readonly mac?: string;
  /** Chưa chọn cho identity bundle (RFC 006 §12.2). */
  readonly signature?: string;
  /** Định dạng public key chấp nhận: "jwk" | "raw-public" | "spki" | ... */
  readonly publicKeyFormats: readonly string[];
  /**
   * Envelope version suite này GHI. PC-C1 ghi v2 hiện tại; suite agility ghi v3.
   */
  readonly wireEnvelope: WireEnvelopeVersion;
  /**
   * Envelope legacy suite này còn ĐỌC được ngoài `wireEnvelope` — chỉ có ý
   * nghĩa cho PC-C1 (đọc cả v1 không magic lẫn v2 PCMSG02).
   */
  readonly legacyReadEnvelopes?: readonly (1 | 2)[];
  /**
   * Fixed security/deployment rank do registry declare (RFC 006 §10.1 rule 5).
   * Chỉ dùng cho monotonic floor policy local — không lấy ordering từ server.
   * Rank cao hơn = không được rollback xuống rank thấp hơn trong cùng epoch.
   */
  readonly rank: number;
  /** Release/spec revision giới thiệu suite. */
  readonly introducedIn: string;
  /** Policy/documentation only — KHÔNG phải kill switch remote. */
  readonly sunsetAfter?: string;
  /** Ghi chú audit/migration, không ảnh hưởng wire behavior. */
  readonly notes?: string;
}

// ---------- Lifecycle transition rules (compile/release-time only) ----------

/**
 * Ma trận transition hợp lệ. Lifecycle được compile vào client release
 * (RFC 006 §6.3) — ma trận này phục vụ release tooling/tests, TUYỆT ĐỐI không
 * mutate frozen registry entries ở runtime. `forbidden` là terminal.
 */
const lc = <T extends readonly SuiteLifecycle[]>(arr: T): T =>
  Object.freeze([...arr]) as T;

export const SUITE_LIFECYCLE_TRANSITIONS: Readonly<
  Record<SuiteLifecycle, readonly SuiteLifecycle[]>
> = Object.freeze({
  draft: lc(["experimental", "write-preferred", "forbidden"] as const),
  experimental: lc([
    "write-preferred",
    "read-only",
    "deprecated",
    "forbidden",
  ] as const),
  "write-preferred": lc([
    "write-required",
    "read-only",
    "deprecated",
    "forbidden",
  ] as const),
  "write-required": lc(["read-only", "deprecated", "forbidden"] as const),
  "read-only": lc(["deprecated", "forbidden"] as const),
  deprecated: lc(["read-only", "forbidden"] as const),
  forbidden: lc([] as const),
});

/** Kiểm tra transition lifecycle có hợp lệ theo ma trận release-time. */
export function isLifecycleTransitionAllowed(
  from: SuiteLifecycle,
  to: SuiteLifecycle,
): boolean {
  return SUITE_LIFECYCLE_TRANSITIONS[from].includes(to);
}

/** Lifecycle nào cho phép ĐỌC ciphertext history/production. */
export function lifecycleAllowsRead(lifecycle: SuiteLifecycle): boolean {
  switch (lifecycle) {
    case "write-preferred":
    case "write-required":
    case "read-only":
    case "deprecated":
      return true;
    // experimental chỉ đọc trong test/flag scope — caller phải tự gate,
    // policy mặc định fail-closed coi như không đọc production.
    default:
      return false;
  }
}

/** Lifecycle nào cho phép GHI ciphertext mới. */
export function lifecycleAllowsWrite(lifecycle: SuiteLifecycle): boolean {
  return lifecycle === "write-preferred" || lifecycle === "write-required";
}

// ---------- Provider interfaces (RFC 006 §8.1) ----------

/**
 * Key establishment boundary. Implementations (WebCrypto P-256/X25519/native
 * hoặc reviewed hybrid) plug vào đây ở milestone sau — registry module không
 * ship implementation nào.
 */
export interface KeyEstablishmentProvider {
  readonly suite: AlgorithmSuite;
  generateKeyPair?(): Promise<unknown>;
  encapsulate?(args: {
    recipientPublicKey: unknown;
    transcript: Uint8Array;
  }): Promise<{ sharedSecret: Uint8Array; artifact: Uint8Array }>;
  decapsulate?(args: {
    recipientPrivateKey: unknown;
    artifact: Uint8Array;
    transcript: Uint8Array;
  }): Promise<Uint8Array>;
  deriveStaticShared?(args: {
    myPrivateKey: unknown;
    peerPublicKey: unknown;
    transcript: Uint8Array;
  }): Promise<Uint8Array>;
}

export interface KdfProvider {
  deriveKey(args: {
    suite: AlgorithmSuite;
    ikm: Uint8Array;
    salt: Uint8Array;
    info: Uint8Array;
    lengthBytes: number;
  }): Promise<Uint8Array>;
}

export interface DemProvider {
  seal(args: {
    suite: AlgorithmSuite;
    key: Uint8Array | CryptoKey;
    nonce: Uint8Array;
    plaintext: Uint8Array;
    aad: Uint8Array;
  }): Promise<Uint8Array>;
  open(args: {
    suite: AlgorithmSuite;
    key: Uint8Array | CryptoKey;
    nonce: Uint8Array;
    ciphertext: Uint8Array;
    aad: Uint8Array;
  }): Promise<Uint8Array>;
}

// ---------- Fail-closed errors ----------

/** Mã lỗi nội bộ — không expose oracle chi tiết ra API/public logs. */
export type SuiteErrorCode =
  | "suite-unknown"
  | "suite-draft"
  | "suite-experimental-gated"
  | "suite-forbidden"
  | "suite-not-readable"
  | "suite-not-writable"
  | "suite-registry-corrupt";

export class SuiteError extends Error {
  readonly code: SuiteErrorCode;
  constructor(code: SuiteErrorCode, message: string) {
    super(message);
    this.name = "SuiteError";
    this.code = code;
  }
}
