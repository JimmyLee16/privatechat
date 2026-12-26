// Parent backfill core — D07/RFC 003 §12 (M3-PR5). Late-approved audience
// (parent) không decrypt được envelopes cũ vì không có copy address tới
// devices của họ. Backfill = authorized source device re-encrypt bounded
// history thành envelopes mới cho target devices.
//
// Constraints cứng (D07, không được nới trong module này):
// - chỉ authorized source device re-encrypt — plaintext lấy từ encrypted
//   local history (§10.5) của chính device đó, KHÔNG qua server/cloud;
// - bounded theo count + time window, hard caps mirror SQL 0065 — client
//   validate trước cho UX sớm, server enforce lại fail-closed;
// - explicit + audited: mọi quyết định approve/deny/complete đều qua RPC
//   có audit trail (decided_by_device, messages_reencrypted);
// - KHÔNG áp dụng cho device mới của cùng user (D06 forward-only) — target
//   phải là user khác source.
//
// Module này pure validation/types — không IO. Orchestration ở
// lib/messages/v3-backfill.ts.

/** Hard caps — mirror CHÍNH XÁC enforcement trong migration 0065. */
export const BACKFILL_MAX_COUNT = 200;
export const BACKFILL_MAX_WINDOW_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
export const BACKFILL_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface BackfillScope {
  maxCount: number;
  sinceIso: string;
  untilIso: string;
}

export type BackfillRequestStatus =
  | "pending"
  | "approved"
  | "denied"
  | "completed"
  | "expired";

export interface BackfillRequest {
  id: string;
  conversation_id: string;
  target_user_id: string;
  source_user_id: string;
  status: BackfillRequestStatus;
  max_count: number;
  since_ts: string;
  until_ts: string;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  decided_by_device_id: string | null;
  completed_at: string | null;
  messages_reencrypted: number;
}

export type BackfillErrorCode =
  | "backfill-count-out-of-range"
  | "backfill-window-too-large"
  | "backfill-window-inverted"
  | "backfill-self-target"
  | "backfill-timestamp-invalid"
  | "backfill-request-inactive"
  | "backfill-request-expired"
  | "backfill-not-source"
  | "backfill-bound-reached";

export class BackfillError extends Error {
  readonly code: BackfillErrorCode;
  constructor(code: BackfillErrorCode, message: string) {
    super(message);
    this.name = "BackfillError";
    this.code = code;
  }
}

function fail(code: BackfillErrorCode, message: string): never {
  throw new BackfillError(code, message);
}

function parseIso(iso: string, code: BackfillErrorCode): number {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) fail(code, `timestamp không hợp lệ: ${iso}`);
  return ms;
}

/**
 * Validate scope theo hard caps trước khi tạo request. Mirror fail-closed
 * của backfill_request_create trong SQL — client bắt sớm cho UX, nhưng
 * server vẫn là enforcement thật.
 */
export function validateBackfillScope(scope: BackfillScope): void {
  if (
    !Number.isInteger(scope.maxCount) ||
    scope.maxCount < 1 ||
    scope.maxCount > BACKFILL_MAX_COUNT
  ) {
    fail(
      "backfill-count-out-of-range",
      `max_count phải trong [1, ${BACKFILL_MAX_COUNT}]`,
    );
  }
  const since = parseIso(scope.sinceIso, "backfill-timestamp-invalid");
  const until = parseIso(scope.untilIso, "backfill-timestamp-invalid");
  if (since >= until) {
    fail("backfill-window-inverted", "since phải trước until");
  }
  if (until - since > BACKFILL_MAX_WINDOW_MS) {
    fail(
      "backfill-window-too-large",
      `window tối đa ${BACKFILL_MAX_WINDOW_MS / (24 * 60 * 60 * 1000)} ngày`,
    );
  }
}

/** Guard tạo request — target phải khác source (D06: không backfill cho
 *  device mới của cùng user, case đó forward-only). */
export function validateBackfillParties(args: {
  targetUserId: string;
  sourceUserId: string;
}): void {
  if (args.targetUserId === args.sourceUserId) {
    fail(
      "backfill-self-target",
      "target trùng source — same-user device là forward-only theo D06",
    );
  }
}

/** Request còn executable không — mirror guard của insert RPC. */
export function assertBackfillExecutable(
  request: BackfillRequest,
  callerUserId: string,
  nowMs: number = Date.now(),
): void {
  if (request.source_user_id !== callerUserId) {
    fail("backfill-not-source", "chỉ source user mới execute được");
  }
  if (request.status !== "approved") {
    fail("backfill-request-inactive", `status=${request.status}`);
  }
  if (parseIso(request.expires_at, "backfill-timestamp-invalid") < nowMs) {
    fail("backfill-request-expired", "request đã hết TTL");
  }
  if (request.messages_reencrypted >= request.max_count) {
    fail("backfill-bound-reached", "đã đạt max_count");
  }
}

/**
 * Plan deterministic: filter plaintexts vào đúng window (defense-in-depth
 * trên index range), sort ascending theo created_at rồi message id, cap tại
 * min(maxCount, remaining budget). Pure — testable không cần IDB.
 */
export function planBackfillMessages<
  T extends { messageId: string; createdAt: string },
>(args: {
  entries: T[];
  scope: BackfillScope;
  alreadyReencrypted: number;
}): T[] {
  const remaining = args.scope.maxCount - args.alreadyReencrypted;
  if (remaining <= 0) return [];
  const since = Date.parse(args.scope.sinceIso);
  const until = Date.parse(args.scope.untilIso);
  return [...args.entries]
    .filter((e) => {
      const ms = Date.parse(e.createdAt);
      return Number.isFinite(ms) && ms >= since && ms <= until;
    })
    .sort((a, b) =>
      a.createdAt === b.createdAt
        ? a.messageId.localeCompare(b.messageId)
        : a.createdAt.localeCompare(b.createdAt),
    )
    .slice(0, remaining);
}
