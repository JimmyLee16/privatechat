import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCaller, isFamilyRootVerified, jsonError } from "../_utils";

// POST /api/family/invites — dad/mom mời thành viên vào gia đình (0033).
// Body: { username, role: 'mom' | 'dad' | 'family_member' }
// → insert family_invites (service-role only — bảng này client không ghi được).
// Người được mời vào app thấy lời mời → accept/decline.
export async function POST(request: NextRequest) {
  const caller = await getCaller();
  if (!caller) return jsonError("unauthorized", 401);

  let body: { username?: string; role?: string };
  try {
    body = await request.json();
  } catch {
    return jsonError("invalid json");
  }

  const username = body.username?.trim().toLowerCase();
  const role = body.role;
  if (!username) return jsonError("thiếu username", 422);
  if (role !== "mom" && role !== "dad" && role !== "family_member") {
    return jsonError("role phải là mom, dad hoặc family_member", 422);
  }

  const admin = createAdminClient();

  // Caller phải là dad/mom của một family
  const { data: myMemberships } = await admin
    .from("family_members")
    .select("family_id")
    .eq("user_id", caller.id)
    .in("role", ["dad", "mom"]);
  const familyId = myMemberships?.[0]?.family_id;
  if (!familyId) {
    return jsonError("chỉ Bố/Mẹ của gia đình mới được mời thành viên", 403);
  }

  // Co-parent hợp lệ không cần verified như root; root của family bắt buộc
  // còn verified. Nếu root bị thu hồi, mọi invite mới đều dừng.
  if (!(await isFamilyRootVerified(familyId))) {
    return jsonError("Gia đình chưa có root parent được xác minh", 403);
  }

  // Resolve invitee theo username
  const { data: invitee } = await admin
    .from("profiles")
    .select("id, display_name")
    .eq("username", username)
    .maybeSingle();
  if (!invitee) return jsonError("không tìm thấy người dùng", 404);
  const inviteeId = invitee.id as string;

  // Invitee là tài khoản con (role='child' ở family bất kỳ) → cấm
  const { data: childRows } = await admin
    .from("family_members")
    .select("family_id")
    .eq("user_id", inviteeId)
    .eq("role", "child")
    .limit(1);
  if (childRows?.length) {
    return jsonError("tài khoản này là tài khoản con", 403);
  }

  // Invitee đã thuộc family nào → cấm (1 user ∈ 1 family)
  const { data: anyMembership } = await admin
    .from("family_members")
    .select("family_id")
    .eq("user_id", inviteeId)
    .limit(1)
    .maybeSingle();
  if (anyMembership) {
    return jsonError("người này đã thuộc một gia đình", 409);
  }

  // Slot dad/mom: mỗi family tối đa 1 dad + 1 mom
  if (role === "dad" || role === "mom") {
    const { data: slotTaken } = await admin
      .from("family_members")
      .select("user_id")
      .eq("family_id", familyId)
      .eq("role", role)
      .limit(1);
    if (slotTaken?.length) {
      return jsonError("gia đình đã có Bố/Mẹ", 409);
    }
  }

  // Đã có lời mời pending còn hạn → không spam. Pending quá hạn được chuyển
  // 'expired' trước khi mời lại (partial unique chỉ nhìn status='pending').
  const { data: pendingInviteRaw, error: pendingErr } = await admin
    .from("family_invites")
    .select("id, expires_at")
    .eq("family_id", familyId)
    .eq("invitee_id", inviteeId)
    .eq("status", "pending")
    .limit(1)
    .maybeSingle();
  if (pendingErr) return jsonError("không tạo được lời mời", 500);
  const pendingInvite = pendingInviteRaw as unknown as {
    id: string;
    expires_at: string | null;
  } | null;
  if (pendingInvite) {
    const expired =
      pendingInvite.expires_at !== null &&
      new Date(pendingInvite.expires_at) <= new Date();
    if (!expired) return jsonError("đã có lời mời đang chờ", 409);
    const { error: expireErr } = await admin
      .from("family_invites")
      .update({ status: "expired", responded_at: new Date().toISOString() })
      .eq("id", pendingInvite.id)
      .eq("status", "pending");
    if (expireErr) return jsonError("không tạo được lời mời", 500);
  }

  const { data: invite, error: invErr } = await admin
    .from("family_invites")
    .insert({
      family_id: familyId,
      inviter_id: caller.id,
      invitee_id: inviteeId,
      role_to_assign: role,
      status: "pending",
    })
    .select("id, role_to_assign, status")
    .single();
  if (invErr || !invite) {
    // 23505 = partial unique (family_id, invitee_id) pending — race với request khác
    if (invErr?.code === "23505") {
      return jsonError("đã có lời mời đang chờ", 409);
    }
    return jsonError("không tạo được lời mời", 500);
  }

  return NextResponse.json({
    ok: true,
    invite: {
      id: invite.id,
      role_to_assign: invite.role_to_assign,
      status: invite.status,
    },
  });
}
