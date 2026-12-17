import { NextResponse } from "next/server";
import { randomInt } from "node:crypto";
import type { PostgrestError } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { AUTH_EMAIL_DOMAIN, toAuthEmail } from "@/lib/utils/auth-email";
import type { Database } from "@/types/database";

// Pseudo-email cho tài khoản con — phải KHỚP toAuthEmail() để con login được.
// (@child.internal bị Supabase reject: TLD giả → email_address_invalid)
export const CHILD_EMAIL_DOMAIN = AUTH_EMAIL_DOMAIN;

export function childEmail(username: string) {
  return toAuthEmail(username);
}

// Username rules: chữ/số/._- — dùng chung với form register.
export const USERNAME_RE = /^[a-zA-Z0-9._-]{3,24}$/;

export function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

// Lấy user đang login từ session cookie (SSR client). null nếu chưa login.
export async function getCaller() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) return null;
  return user;
}

// Caller có phải parent của childId? (check qua service role — đọc family_members)
export async function isParentOf(callerId: string, childId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("family_members")
    .select("family_id")
    .eq("user_id", childId)
    .eq("role", "child");
  if (!data?.length) return false;
  const familyIds = data.map((r) => r.family_id);
  const { data: parentRows } = await admin
    .from("family_members")
    .select("family_id")
    .eq("user_id", callerId)
    .in("role", ["dad", "mom"])
    .in("family_id", familyIds);
  return (parentRows?.length ?? 0) > 0;
}

// Tìm family mà caller là parent (dad/mom); chưa có → tạo family mới + add
// caller làm parent. Trả "NOT_VERIFIED" nếu caller chưa được operator xác
// minh phụ huynh (0033: profiles.parent_verified — chỉ service role ghi).
export async function isFamilyRootVerified(familyId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data: family } = await admin
    .from("families")
    .select("created_by")
    .eq("id", familyId)
    .maybeSingle();
  if (!family?.created_by) return false;
  const { data: root } = await admin
    .from("profiles")
    .select("parent_verified")
    .eq("id", family.created_by)
    .maybeSingle();
  return root?.parent_verified === true;
}

export async function getOrCreateParentFamily(
  callerId: string,
): Promise<string | "NOT_VERIFIED" | null> {
  const admin = createAdminClient();
  const { data: memberships } = await admin
    .from("family_members")
    .select("family_id")
    .eq("user_id", callerId)
    .in("role", ["dad", "mom"]);
  if (memberships?.length) {
    const familyId = memberships[0].family_id as string;
    // Co-parent do root mời KHÔNG cần operator verify như root. Quyền tiếp
    // tục phụ thuộc root của family vẫn còn verified (trust chain 0033).
    return (await isFamilyRootVerified(familyId)) ? familyId : "NOT_VERIFIED";
  }
  // Chỉ user được operator xác minh mới tạo ROOT family mới.
  const { data: profile } = await admin
    .from("profiles")
    .select("parent_verified")
    .eq("id", callerId)
    .maybeSingle();
  if (!profile || profile.parent_verified !== true) {
    return "NOT_VERIFIED";
  }
  // Copy nhãn bố/mẹ (nếu có) từ user metadata sang family_members (0030).
  const { data: userRes } = await admin.auth.admin.getUserById(callerId);
  const rawTitle: unknown = userRes?.user?.user_metadata?.parent_title;
  const parentTitle =
    rawTitle === "dad" || rawTitle === "mom" || rawTitle === "guardian"
      ? rawTitle
      : null;
  const { data: fam, error: famErr } = await admin
    .from("families")
    .insert({ created_by: callerId })
    .select("id")
    .single();
  if (famErr || !fam) return null;
  // Chỉ operator-verified user mới tới được đây; role chiếm slot theo nhãn
  // bố/mẹ — metadata 'guardian' KHÔNG dùng cho role (0033: mỗi family tối đa
  // 1 dad + 1 mom).
  // as Insert: types/database.ts chưa có cột parent_title (0030) — bỏ cast khi regen types.
  const member = {
    family_id: fam.id,
    user_id: callerId,
    role: parentTitle === "mom" ? "mom" : "dad",
    parent_title: parentTitle,
  } as Database["public"]["Tables"]["family_members"]["Insert"];
  const { error: memErr } = await admin.from("family_members").insert(member);
  if (memErr) return null;
  return fam.id as string;
}

export function randomInviteCode() {
  // 8 chữ số CSPRNG — single-use, rotate sau mỗi link (xem link route)
  return String(randomInt(10000000, 100000000));
}

// types/database.ts do coordinator regenerate sau migration. Giữ cast tại một
// boundary duy nhất thay vì rải `any` vào các route; client vẫn là SSR
// user-context nên SECURITY DEFINER đọc đúng auth.uid() từ session cookie.
type UserRpcClient = {
  rpc: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: PostgrestError | null }>;
};

export async function familyRpc<T = unknown>(
  name: string,
  args: Record<string, unknown>,
): Promise<{ data: T | null; error: PostgrestError | null }> {
  const supabase = await createClient();
  const { data, error } = await (supabase as unknown as UserRpcClient).rpc(
    name,
    args,
  );
  return { data: (data as T | null) ?? null, error };
}

export function familyRpcErrorIs(error: PostgrestError, code: string) {
  return error.message.includes(code);
}
