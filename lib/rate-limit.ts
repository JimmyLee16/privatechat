import { createAdminClient } from "@/lib/supabase/admin";

// Rate limiting MVP (audit M1) — in-memory sliding window.
//
// GIỚI HẠN ĐÃ BIẾT (chấp nhận cho P1): state nằm trong RAM của MỖI instance —
// reset khi server restart, không chia sẻ giữa các instance khi scale-out.
// Đủ chặn brute-force/spam đỉnh từ một IP; rate limiting tập trung
// (Upstash Redis, WAF/edge) = Phase 2.

/** timestamps (ms) của các request nằm trong window, theo key `${route}:${ip}`. */
const buckets = new Map<string, number[]>();

// Window lớn nhất từng thấy — cleanup toàn cục prune theo cutoff an toàn
// (prune muộn hơn không sai: mọi access đều lọc lại theo window thật của key).
let maxWindowMs = 0;

const CLEANUP_INTERVAL_MS = 60_000;

function cleanup() {
  const cutoff = Date.now() - maxWindowMs;
  for (const [key, ts] of buckets) {
    const live = ts.filter((t) => t > cutoff);
    if (live.length) buckets.set(key, live);
    else buckets.delete(key);
  }
}

const cleanupTimer = setInterval(cleanup, CLEANUP_INTERVAL_MS) as unknown as {
  unref?: () => void;
};
// unref (Node): timer không giữ event loop sống; runtime không có thì bỏ qua.
cleanupTimer.unref?.();

/** IP client từ reverse-proxy headers (Vercel đặt sẵn); 'unknown' nếu thiếu. */
export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0].trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

/** Sliding window per (route-key, IP). retryAfterSec = giây tới khi request
 * cũ nhất rời khỏi window (khi bị chặn). Request bị chặn KHÔNG được ghi vào
 * window — không kéo dài án treo khi spam liên tục. */
export function rateLimit(
  req: Request,
  opts: { key: string; limit: number; windowMs: number },
): { ok: boolean; retryAfterSec: number } {
  const key = `${opts.key}:${clientIp(req)}`;
  const now = Date.now();
  if (opts.windowMs > maxWindowMs) maxWindowMs = opts.windowMs;

  const cutoff = now - opts.windowMs;
  const live = (buckets.get(key) ?? []).filter((t) => t > cutoff);
  if (live.length >= opts.limit) {
    buckets.set(key, live);
    return {
      ok: false,
      retryAfterSec: Math.max(
        1,
        Math.ceil((live[0] + opts.windowMs - now) / 1000),
      ),
    };
  }
  live.push(now);
  buckets.set(key, live);
  return { ok: true, retryAfterSec: 0 };
}

interface PersistentRateLimitOptions {
  key: string;
  limit: number;
  windowMs: number;
  /** UID cho notify đã auth; IP là fallback cho webhook trước khi có actor. */
  subject?: string;
}

/** Persistent fixed-window limit qua migration 0049. Dùng cho webhook/notify;
 * KHÔNG thay đổi rateLimit sync ở trên. DB unavailable => fail-closed. */
export async function rateLimitPersistent(
  req: Request,
  opts: PersistentRateLimitOptions,
): Promise<{ ok: boolean; retryAfterSec: number }> {
  const clean = (value: string) =>
    value.replace(/[^A-Za-z0-9._:-]/g, "_").slice(0, 240) || "unknown";
  const key = `${clean(opts.key)}:${clean(opts.subject ?? clientIp(req))}`;
  const admin = createAdminClient();
  type RpcRow = { allowed: boolean; retry_after_sec: number };
  const rpc = admin.rpc as unknown as (
    fn: "consume_rate_limit",
    args: { p_key: string; p_limit: number; p_window_ms: number },
  ) => Promise<{
    data: RpcRow[] | null;
    error: { message: string } | null;
  }>;
  try {
    const { data, error } = await rpc("consume_rate_limit", {
      p_key: key,
      p_limit: opts.limit,
      p_window_ms: opts.windowMs,
    });
    const row = data?.[0];
    if (error || !row) {
      console.warn("[rate-limit] persistent backend unavailable");
      return { ok: false, retryAfterSec: 30 };
    }
    return {
      ok: row.allowed === true,
      retryAfterSec: Math.max(0, Math.floor(row.retry_after_sec)),
    };
  } catch {
    console.warn("[rate-limit] persistent backend unavailable");
    return { ok: false, retryAfterSec: 30 };
  }
}
