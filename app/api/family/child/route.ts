import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  USERNAME_RE,
  childEmail,
  getCaller,
  getOrCreateParentFamily,
  jsonError,
} from "../_utils";

// POST /api/family/child — phụ huynh tạo tài khoản con (flow A, generalplan §1.2)
// Body: { username, display_name?, avatar_emoji?, avatar_bg? }
// → admin.createUser(pseudo-email + random password, email_confirm)
//   + family_members role=child + child_controls defaults
// Trả { child_id, username, initial_password } — password hiện 1 lần cho phụ huynh
// đưa con (spec: parent biết password con là trade-off đã chấp nhận).
export async function POST(request: NextRequest) {
  const caller = await getCaller();
  if (!caller) return jsonError("unauthorized", 401);

  let body: {
    username?: string;
    display_name?: string;
    avatar_emoji?: string;
    avatar_bg?: string;
  };
  try {
    body = await request.json();
  } catch {
    return jsonError("invalid json");
  }

  const username = body.username?.trim().toLowerCase();
  if (!username || !USERNAME_RE.test(username)) {
    return jsonError("username 3-24 ký tự, chỉ chữ/số/._-", 422);
  }

  const admin = createAdminClient();

  // Username phải unique (profiles.username citext unique)
  const { data: existing } = await admin
    .from("profiles")
    .select("id")
    .eq("username", username)
    .maybeSingle();
  if (existing) return jsonError("Username đã được sử dụng", 409);

  // M8: tài khoản con không dùng tính năng parent (tạo tài khoản con)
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

  // Caller cần 1 family làm parent — chưa có thì tạo (family đầu tiên).
  const familyId = await getOrCreateParentFamily(caller.id);
  if (familyId === "NOT_VERIFIED") {
    return jsonError(
      "Tài khoản chưa được xác minh phụ huynh. Liên hệ quản trị viên để được xác minh.",
      403,
    );
  }
  if (!familyId) return jsonError("không tạo được family", 500);

  const initialPassword = crypto.randomUUID() + "." + crypto.randomUUID();
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email: childEmail(username),
    password: initialPassword,
    email_confirm: true, // pseudo-email không cần verify
    user_metadata: {
      username,
      display_name: body.display_name ?? username,
      avatar_emoji: body.avatar_emoji ?? "🦊",
      avatar_bg: body.avatar_bg ?? "peach",
      is_child: true,
    },
  });
  if (createErr || !created.user) {
    // L5: không trả createErr.message thô ra client (lộ detail Supabase:
    // "already registered", constraint names...) — log server-side, trả
    // generic. Username-trùng race (pre-check trên có window nhỏ) → 409
    // generic giữ UX; enumeration risk thấp — caller đã qua gate
    // parent_verified (getOrCreateParentFamily).
    console.error("[family/child] createUser:", createErr);
    const code = (createErr as { code?: string } | null)?.code ?? "";
    const msg = (createErr?.message ?? "").toLowerCase();
    const dup =
      code === "email_exists" ||
      code === "user_already_exists" ||
      msg.includes("already been registered") ||
      msg.includes("already registered");
    return jsonError(
      dup
        ? "Username đã được sử dụng"
        : "Không tạo được tài khoản con — thử lại sau",
      dup ? 409 : 500,
    );
  }
  const childId = created.user.id;

  // Rollback tối thiểu: nếu ghi family thất bại → xoá auth user vừa tạo
  const { error: memErr } = await admin.from("family_members").insert({
    family_id: familyId,
    user_id: childId,
    role: "child",
  });
  if (memErr) {
    await admin.auth.admin.deleteUser(childId);
    return jsonError("không link được family", 500);
  }

  await admin
    .from("child_controls")
    .insert({ child_id: childId, updated_by: caller.id });

  return NextResponse.json({
    child_id: childId,
    username,
    initial_password: initialPassword,
    family_id: familyId,
  });
}
