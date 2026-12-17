import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getCaller,
  getOrCreateParentFamily,
  jsonError,
  randomInviteCode,
} from "../../_utils";

// POST /api/family/invite/rotate — parent đổi mã gia đình 8 số (TTL 24h).
// Body: {} — caller phải là dad/mom của family (chưa có family → auto tạo
// nếu đã được operator xác minh). Trả { code, expires_at }.
export async function POST() {
  const caller = await getCaller();
  if (!caller) return jsonError("unauthorized", 401);

  const admin = createAdminClient();

  // M8: tài khoản con không dùng tính năng parent
  const { data: childRow } = await admin
    .from("family_members")
    .select("family_id")
    .eq("user_id", caller.id)
    .eq("role", "child")
    .limit(1)
    .maybeSingle();
  if (childRow) {
    return jsonError("tài khoản của con không dùng tính năng này", 403);
  }

  const familyId = await getOrCreateParentFamily(caller.id);
  if (familyId === "NOT_VERIFIED") {
    return jsonError(
      "Tài khoản chưa được xác minh phụ huynh. Liên hệ quản trị viên để được xác minh.",
      403,
    );
  }
  if (!familyId) return jsonError("không tìm được family của bạn", 500);

  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  // Retry vài lần phòng trùng code (unique constraint)
  for (let i = 0; i < 5; i++) {
    const code = randomInviteCode();
    const { error } = await admin
      .from("families")
      .update({ invite_code: code, invite_expires_at: expiresAt })
      .eq("id", familyId);
    if (!error) {
      return NextResponse.json({ code, expires_at: expiresAt });
    }
    if (error.code !== "23505") {
      // không phải lỗi unique → fail luôn
      return jsonError("không đổi được mã", 500);
    }
  }
  return jsonError("không đổi được mã", 500);
}
