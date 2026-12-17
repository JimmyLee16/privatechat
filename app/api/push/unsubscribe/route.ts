import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// POST /api/push/unsubscribe — xoá subscription theo endpoint (logout / user
// tắt notif / subscription hết hạn). Body: { endpoint }

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { endpoint?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const endpoint = body.endpoint?.trim();
  if (!endpoint || endpoint.length > 2048) {
    return NextResponse.json({ error: "valid endpoint required" }, { status: 400 });
  }

  // RLS: user chỉ xoá sub của mình (user_id=auth.uid() trong where)
  const { error } = await supabase
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", endpoint)
    .eq("user_id", user.id);

  if (error) {
    console.warn("[push/unsubscribe] delete failed");
    return NextResponse.json({ error: "db error" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
