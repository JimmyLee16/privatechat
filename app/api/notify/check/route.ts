import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimitPersistent } from "@/lib/rate-limit";

// GET /api/notify/check — poll endpoint cho iOS Shortcuts
// (generalplan §Notifications lớp 3). Token lưu trong bảng notify_tokens
// (RLS owner-only — user tự tạo/rotate trong Settings; không phải JWT).
//
// ⚠️ KHUYẾN NGHỊ: gửi token qua HEADER `x-notify-token` (tạo token trong
// Settings → "Kết nối iOS (Shortcuts)"). Token trong URL query (?key=)
// leak vào access logs / proxies / lịch sử URL (audit L3) — query chỉ còn
// là FALLBACK cho shortcut tạo trước Wave 5, không khuyến nghị dùng mới.
//
// Trả CHỈ counts {unread, pending_requests, missed_calls} — không content,
// giữ E2E-safe (metadata tối thiểu, qua HTTPS + token dài).
//   • unread            = tổng tin chưa đọc mọi conv (view unread_counts)
//   • pending_requests  = contact_requests pending của các con (parent) hoặc của chính mình (child)
//   • missed_calls      = call_logs missed trong 24h qua, mình là callee
export async function GET(request: NextRequest) {
  // Rate limit (M1): chặn quét token.
  const rl = await rateLimitPersistent(request, {
    key: "check",
    limit: 30,
    windowMs: 60_000,
  });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Quá nhiều yêu cầu — thử lại sau giây lát" },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(rl.retryAfterSec),
        },
      },
    );
  }

  // Header trước, query sau (fallback shortcut cũ).
  const key =
    request.headers.get("x-notify-token")?.trim() ||
    request.nextUrl.searchParams.get("key")?.trim();
  if (!key || key.length < 16 || key.length > 128) {
    return NextResponse.json(
      { error: "missing or invalid key" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const admin = createAdminClient();
  const { data: tok } = await admin
    .from("notify_tokens")
    .select("user_id")
    .eq("token", key)
    .maybeSingle();
  if (!tok) {
    return NextResponse.json(
      { error: "invalid key" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  const uid = tok.user_id;

  // --- unread ---
  const { data: unreadRows } = await admin
    .from("unread_counts")
    .select("unread")
    .eq("user_id", uid);
  const unread = (unreadRows ?? []).reduce(
    (s, r) => s + (r.unread ?? 0),
    0,
  );

  // --- pending_requests ---
  // child_ids = các con của uid (nếu uid là parent) + chính uid (nếu uid là child)
  const { data: parentFams } = await admin
    .from("family_members")
    .select("family_id")
    .eq("user_id", uid)
    .in("role", ["dad", "mom"]);
  const parentFamIds = (parentFams ?? []).map((r) => r.family_id);
  const childIds: string[] = [uid]; // bản thân (child tự request cũng thấy pending của mình)
  if (parentFamIds.length) {
    const { data: childRows } = await admin
      .from("family_members")
      .select("user_id")
      .eq("role", "child")
      .in("family_id", parentFamIds);
    childIds.push(...(childRows ?? []).map((r) => r.user_id));
  }

  const { count: pendingRequests } = await admin
    .from("contact_requests")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending")
    .in("child_id", childIds);

  // --- missed_calls (24h) ---
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count: missedCalls } = await admin
    .from("call_logs")
    .select("id", { count: "exact", head: true })
    .eq("callee_id", uid)
    .eq("status", "missed")
    .gte("started_at", since);

  return NextResponse.json(
    {
      unread,
      pending_requests: pendingRequests ?? 0,
      missed_calls: missedCalls ?? 0,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
