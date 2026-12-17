import { NextRequest, NextResponse } from "next/server";
import {
  familyRpc,
  familyRpcErrorIs,
  getCaller,
  jsonError,
} from "../_utils";
import { createAdminClient } from "@/lib/supabase/admin";
import { pushToParentsOf } from "@/lib/push/notify";
import { rateLimit } from "@/lib/rate-limit";

// POST /api/family/link — con nhập mã gia đình 8 số (flow B).
// RPC là transaction duy nhất: lock family + TTL + membership + controls +
// rotate. Admin chỉ còn dùng cho push best-effort sau khi RPC đã thành công.
export async function POST(request: NextRequest) {
  const rl = rateLimit(request, { key: "link", limit: 10, windowMs: 60_000 });
  if (!rl.ok) return jsonError("Quá nhiều yêu cầu — thử lại sau giây lát", 429);

  const caller = await getCaller();
  if (!caller) return jsonError("unauthorized", 401);

  let body: { code?: string };
  try {
    body = await request.json();
  } catch {
    return jsonError("invalid json");
  }

  const code = body.code?.trim();
  if (!code || !/^\d{8}$/.test(code)) {
    return jsonError("mã gia đình gồm 8 chữ số", 422);
  }

  const { data: familyId, error } = await familyRpc<string>(
    "redeem_family_code",
    { p_code: code },
  );
  if (error) {
    if (familyRpcErrorIs(error, "unauthorized")) {
      return jsonError("unauthorized", 401);
    }
    if (familyRpcErrorIs(error, "invalid_code")) {
      return jsonError("mã gia đình gồm 8 chữ số", 422);
    }
    if (familyRpcErrorIs(error, "parent_already_member")) {
      return jsonError("tài khoản phụ huynh không nhập mã gia đình", 409);
    }
    if (
      familyRpcErrorIs(error, "already_member") ||
      familyRpcErrorIs(error, "membership_conflict")
    ) {
      return jsonError("tài khoản đã thuộc một gia đình", 409);
    }
    if (familyRpcErrorIs(error, "code_not_found")) {
      return jsonError("mã không đúng", 404);
    }
    if (familyRpcErrorIs(error, "code_expired")) {
      return jsonError("mã đã hết hạn — nhờ ba mẹ đổi mã mới", 410);
    }
    if (familyRpcErrorIs(error, "family_not_verified")) {
      return jsonError("Gia đình chưa có root parent được xác minh", 403);
    }
    return jsonError("không link được — thử lại", 500);
  }
  if (!familyId) return jsonError("không link được — thử lại", 500);

  // Push báo dad/mom — best-effort, không làm rollback link đã commit.
  try {
    const admin = createAdminClient();
    const { data: profile } = await admin
      .from("profiles")
      .select("display_name, username")
      .eq("id", caller.id)
      .maybeSingle();
    void pushToParentsOf(admin, caller.id, {
      type: "family_join",
      sender_name: profile?.display_name ?? profile?.username ?? undefined,
    });
  } catch {
    /* push fail không ảnh hưởng link */
  }

  return NextResponse.json({ ok: true, family_id: familyId });
}
