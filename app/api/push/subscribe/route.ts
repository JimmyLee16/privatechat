import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  MAX_PUSH_SUBSCRIPTIONS_PER_USER,
  resolvePublicPushEndpoint,
} from "@/lib/push/send";
import { rateLimitPersistent } from "@/lib/rate-limit";

// POST /api/push/subscribe — lưu subscription của chính session user.
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const rl = await rateLimitPersistent(request, {
    key: "push-sub",
    subject: user.id,
    limit: 10,
    windowMs: 60_000,
  });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Quá nhiều yêu cầu — thử lại sau giây lát" },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSec) },
      },
    );
  }

  let body: {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
    device_label?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const endpoint = body.endpoint?.trim();
  const p256dh = body.keys?.p256dh;
  const auth = body.keys?.auth;
  if (!endpoint || !p256dh || !auth) {
    return NextResponse.json(
      { error: "endpoint + keys.p256dh + keys.auth required" },
      { status: 400 },
    );
  }
  if (endpoint.length > 2048 || p256dh.length > 200 || auth.length > 200) {
    return NextResponse.json({ error: "input quá dài" }, { status: 400 });
  }

  try {
    // Exact FCM/Mozilla/APNs host + HTTPS/443 + toàn bộ DNS addresses public.
    // Send-side resolve/pin lại lần nữa, nên DNS rebinding sau subscribe vô hiệu.
    await resolvePublicPushEndpoint(endpoint);
  } catch {
    return NextResponse.json(
      { error: "endpoint phải là push service public được hỗ trợ" },
      { status: 400 },
    );
  }

  const [{ count, error: countError }, { data: ownExisting, error: ownError }] =
    await Promise.all([
      supabase
        .from("push_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id),
      supabase
        .from("push_subscriptions")
        .select("id")
        .eq("user_id", user.id)
        .eq("endpoint", endpoint)
        .maybeSingle(),
    ]);
  if (countError || ownError) {
    return NextResponse.json({ error: "db error" }, { status: 500 });
  }
  if ((count ?? 0) >= MAX_PUSH_SUBSCRIPTIONS_PER_USER && !ownExisting) {
    return NextResponse.json({ error: "subscription_cap_exceeded" }, { status: 409 });
  }

  const row = {
    user_id: user.id,
    endpoint,
    p256dh,
    auth,
    device_label: body.device_label?.slice(0, 120) ?? null,
    last_used_at: new Date().toISOString(),
  };

  let { error } = await supabase
    .from("push_subscriptions")
    .upsert(row, { onConflict: "endpoint" });

  if (error?.message.includes("subscription_cap_exceeded")) {
    return NextResponse.json({ error: "subscription_cap_exceeded" }, { status: 409 });
  }
  if (error) {
    // Chỉ takeover khi chứng minh cùng p256dh+auth của subscription thật.
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const admin = createAdminClient();
    const { data: existing } = await admin
      .from("push_subscriptions")
      .select("user_id, p256dh, auth")
      .eq("endpoint", endpoint)
      .maybeSingle();
    if (!existing) {
      console.warn("[push/subscribe] upsert failed");
      return NextResponse.json({ error: "db error" }, { status: 500 });
    }
    if (existing.p256dh !== p256dh || existing.auth !== auth) {
      return NextResponse.json({ error: "endpoint_conflict" }, { status: 409 });
    }
    ({ error } = await admin
      .from("push_subscriptions")
      .update({
        user_id: user.id,
        device_label: row.device_label,
        last_used_at: row.last_used_at,
      })
      .eq("endpoint", endpoint));
  }

  if (error) {
    console.warn("[push/subscribe] upsert failed");
    return NextResponse.json({ error: "db error" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
