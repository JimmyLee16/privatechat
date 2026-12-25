// Explicit degraded policy model — M2-PR6, user decision D11.
// Khi target device hết one-time prekey, bootstrap KHÔNG BAO GIỜ tự động
// xuống degraded DH1..DH3: user phải xác nhận thủ công, confirmation là
// single-use, có expiry, và session degraded phải mang marker vĩnh viễn để
// UI label security downgrade suốt vòng đời session.
//
// State machine only — không có production UX wiring (đó là M3+). UX copy
// draft nằm ở cuối file dạng exported constants.

export const DEGRADED_DECISION_TTL_MS = 10 * 60 * 1000; // 10 phút
export const DEGRADED_CONFIRM_CONSUME_TTL_MS = 5 * 60 * 1000; // 5 phút

export type PolicyErrorCode =
  | "policy-input-invalid"
  | "policy-transition-invalid"
  | "policy-confirmation-expired"
  | "policy-confirmation-consumed"
  | "policy-confirmation-scope-mismatch";

export class PolicyError extends Error {
  readonly code: PolicyErrorCode;
  constructor(code: PolicyErrorCode, message: string) {
    super(message);
    this.name = "PolicyError";
    this.code = code;
  }
}

function fail(code: PolicyErrorCode, message: string): never {
  throw new PolicyError(code, message);
}

// ---------- bundle evaluation ----------

export type BundleInitiationClass = "full" | "degraded-decision-required";

/** Phân loại bundle cho initiation. `full` = bootstrap bình thường DH1..DH4;
 *  thiếu OPK = BẮT BUỘC qua explicit decision flow, không auto degraded. */
export function evaluateBundleForInitiation(bundle: {
  opk: unknown | null;
}): BundleInitiationClass {
  return bundle.opk == null ? "degraded-decision-required" : "full";
}

// ---------- decision request state machine ----------

export type DegradedDecisionStatus =
  | "pending" // chờ user quyết — tuyệt đối không được send
  | "confirmed" // user đồng ý — chờ consume one-shot cho bootstrap
  | "declined" // user từ chối — terminal, blocked
  | "consumed" // confirmation đã dùng cho một bootstrap — terminal
  | "expired" // hết hạn trước khi quyết/dùng — terminal
  | "superseded"; // peer replenish OPK → full bundle khả dụng — terminal

export interface DegradedDecisionRequest {
  id: string; // crypto random uuid — bind vào session marker sau bootstrap
  status: DegradedDecisionStatus;
  initiatorDevice: string;
  targetAccount: string;
  targetDevice: string;
  spkId: string;
  createdAt: number;
  expiresAt: number;
  decidedAt: number | null;
  confirmedAt: number | null;
}

function assertUuidish(value: string, what: string): void {
  if (typeof value !== "string" || value.length < 8) {
    fail("policy-input-invalid", `${what} invalid`);
  }
}

export function createDegradedDecisionRequest(options: {
  id: string;
  initiatorDevice: string;
  targetAccount: string;
  targetDevice: string;
  spkId: string;
  now: number;
}): DegradedDecisionRequest {
  assertUuidish(options.id, "request id");
  assertUuidish(options.initiatorDevice, "initiator device");
  assertUuidish(options.targetAccount, "target account");
  assertUuidish(options.targetDevice, "target device");
  if (!Number.isFinite(options.now) || options.now <= 0) {
    fail("policy-input-invalid", "now invalid");
  }
  return {
    id: options.id,
    status: "pending",
    initiatorDevice: options.initiatorDevice,
    targetAccount: options.targetAccount,
    targetDevice: options.targetDevice,
    spkId: options.spkId,
    createdAt: options.now,
    expiresAt: options.now + DEGRADED_DECISION_TTL_MS,
    decidedAt: null,
    confirmedAt: null,
  };
}

function assertStatus(
  req: DegradedDecisionRequest,
  expected: DegradedDecisionStatus,
  action: string,
): void {
  // Expiry là derived state — check trước mọi transition.
  if (req.status !== expected) {
    fail(
      "policy-transition-invalid",
      `không thể ${action} từ trạng thái ${req.status}`,
    );
  }
}

/** Lazy expiry — terminal transition, không quay lại. */
export function expireIfNeeded(
  req: DegradedDecisionRequest,
  now: number,
): DegradedDecisionRequest {
  if (
    (req.status === "pending" && now >= req.expiresAt) ||
    (req.status === "confirmed" &&
      req.confirmedAt !== null &&
      now >= req.confirmedAt + DEGRADED_CONFIRM_CONSUME_TTL_MS)
  ) {
    return { ...req, status: "expired" };
  }
  return req;
}

/** User xác nhận degraded — CHỈ từ pending, chưa expired. Confirmation là
 *  one-shot và có consume TTL ngắn: user confirm là để bootstrap ngay, không
 *  phải blanket approval treo vô hạn. */
export function confirmDegradedBootstrap(
  req: DegradedDecisionRequest,
  now: number,
): DegradedDecisionRequest {
  const current = expireIfNeeded(req, now);
  assertStatus(current, "pending", "confirm");
  return {
    ...current,
    status: "confirmed",
    decidedAt: now,
    confirmedAt: now,
  };
}

/** User từ chối — terminal. Caller phải block send, không retry ngầm. */
export function declineDegradedBootstrap(
  req: DegradedDecisionRequest,
  now: number,
): DegradedDecisionRequest {
  const current = expireIfNeeded(req, now);
  assertStatus(current, "pending", "decline");
  return { ...current, status: "declined", decidedAt: now };
}

/** Peer replenish OPK trong lúc pending/confirmed → full bundle khả dụng.
 *  Luôn prefer full path: degraded request terminal, bootstrap đi đường full. */
export function supersedeByFullBundle(
  req: DegradedDecisionRequest,
): DegradedDecisionRequest {
  if (req.status !== "pending" && req.status !== "confirmed") {
    fail(
      "policy-transition-invalid",
      `không thể supersede từ trạng thái ${req.status}`,
    );
  }
  return { ...req, status: "superseded" };
}

// ---------- consume + session marker ----------

/**
 * Marker ghi vào session state khi bootstrap degraded — vĩnh viễn theo
 * session, UI phải label security downgrade suốt vòng đời session (D11).
 * Cũng dùng cho responder-side detection từ init header (`opk: null`).
 */
export interface DegradedSessionMarker {
  reason: "missing-opk";
  confirmationId: string | null; // null nếu detect phía responder (không có request local)
  targetAccount: string;
  targetDevice: string;
  spkId: string;
  confirmedAt: number | null;
  recordedAt: number;
}

/**
 * Consume confirmation cho MỘT bootstrap — one-shot. Scope phải khớp chính
 * xác bundle thật sự dùng (chống confirm cho device A rồi tiêu cho device B).
 * Trả marker để ghi vào session state.
 */
export function consumeDegradedConfirmation(
  req: DegradedDecisionRequest,
  scope: { targetAccount: string; targetDevice: string; spkId: string },
  now: number,
): { consumed: DegradedDecisionRequest; marker: DegradedSessionMarker } {
  const current = expireIfNeeded(req, now);
  if (current.status === "expired") {
    fail("policy-confirmation-expired", "confirmation đã hết hạn");
  }
  if (current.status === "consumed") {
    fail("policy-confirmation-consumed", "confirmation đã dùng — one-shot");
  }
  assertStatus(current, "confirmed", "consume");
  if (
    scope.targetAccount !== current.targetAccount ||
    scope.targetDevice !== current.targetDevice ||
    scope.spkId !== current.spkId
  ) {
    fail(
      "policy-confirmation-scope-mismatch",
      "confirmation scope không khớp bundle thực tế",
    );
  }
  const consumed: DegradedDecisionRequest = { ...current, status: "consumed" };
  const marker: DegradedSessionMarker = {
    reason: "missing-opk",
    confirmationId: current.id,
    targetAccount: current.targetAccount,
    targetDevice: current.targetDevice,
    spkId: current.spkId,
    confirmedAt: current.confirmedAt,
    recordedAt: now,
  };
  return { consumed, marker };
}

/** Responder-side detection: init header `opk: null` nghĩa là initiator đã
 *  bootstrap degraded — session phía responder cũng phải label degraded.
 *  Không cần confirmation vì quyết định là của initiator; responder chỉ cần
 *  visibility để UI cảnh báo. */
export function degradedMarkerFromInitHeader(init: {
  spk: string;
  opk: string | null;
}): Omit<
  DegradedSessionMarker,
  "targetAccount" | "targetDevice" | "recordedAt"
> | null {
  if (init.opk !== null) return null;
  return {
    reason: "missing-opk",
    confirmationId: null,
    spkId: init.spk,
    confirmedAt: null,
  };
}

/** Helper cho send gate: session/bootstrap này có được phép send không.
 *  Fail-closed theo mặc định — chỉ `full` hoặc degraded đã confirm+consume
 *  mới pass. */
export function sendGateDecision(options: {
  bundleClass: BundleInitiationClass;
  degradedRequest: DegradedDecisionRequest | null;
  now: number;
}): "allowed-full" | "allowed-degraded" | "blocked-decision-pending" | "blocked-declined-or-expired" {
  const { bundleClass, degradedRequest, now } = options;
  if (bundleClass === "full") return "allowed-full";
  if (!degradedRequest) return "blocked-decision-pending";
  const current = expireIfNeeded(degradedRequest, now);
  switch (current.status) {
    case "confirmed":
    case "consumed":
      return "allowed-degraded";
    case "pending":
      return "blocked-decision-pending";
    default:
      return "blocked-declined-or-expired";
  }
}

// ---------- UX copy draft (production wiring thuộc M3+) ----------

export const DEGRADED_UX_COPY = {
  decisionTitle: "Thiết bị người nhận thiếu khóa dùng-một-lần",
  decisionBody:
    "Thiết bị này đã hết khóa mã hóa dùng-một-lần. Bạn vẫn có thể gửi tin nhắn, nhưng phiên sẽ kém an toàn hơn bình thường: nếu khóa định kỳ của thiết bị bị lộ sau này, các tin nhắn đầu phiên có thể bị giải mã. Bạn có muốn tiếp tục không?",
  confirmLabel: "Vẫn gửi (kém an toàn hơn)",
  declineLabel: "Không gửi",
  sessionBadge: "Bảo mật giảm",
  sessionBanner:
    "Phiên này được thiết lập khi thiết bị thiếu khóa dùng-một-lần. Các tin nhắn đầu phiên không có đầy đủ bảo vệ tiến-bí.",
  responderNotice:
    "Thiết bị của bạn đã hết khóa dùng-một-lần khi phiên này được thiết lập. Nên tải lên khóa mới để các phiên sau an toàn đầy đủ.",
} as const;
