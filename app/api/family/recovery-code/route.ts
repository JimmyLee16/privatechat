import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
} from "@/lib/keys/config";
import {
  generateTotpSecret,
  getFamilyTotpSecret,
  putFamilyTotpSecret,
  totpNow,
} from "@/lib/keys/totp";

export const runtime = "nodejs";

/**
 * GET /api/family/recovery-code — ba mẹ lấy mã khôi phục đang chạy (TOTP 90s)
 * để đọc cho con khi duyệt reset bằng mã. Chỉ parent của family được lấy.
 * Lazy-gen secret lần đầu. Response: {code, seconds_left} — KHÔNG trả secret.
 */
export async function GET() {
  try {
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const admin = createAdminClient();
    const { data: membership } = await admin
      .from("family_members")
      .select("family_id")
      .eq("user_id", session.id)
      .in("role", ["dad", "mom"])
      .limit(1)
      .maybeSingle();
    if (!membership) return jsonError("not_family_parent", 403);

    const familyId = membership.family_id as string;
    // Secret qua vault (0045 — secret_ref → vault.secrets); helper fallback
    // cột `secret` legacy trên vault-less env / row chưa migrate.
    let secret = await getFamilyTotpSecret(admin, familyId);
    if (!secret) {
      secret = generateTotpSecret();
      await putFamilyTotpSecret(admin, familyId, secret);
    }

    const { code, secondsLeft } = totpNow(secret);
    return jsonNoStore({ code, seconds_left: secondsLeft });
  } catch (e) {
    console.error("[family/recovery-code]", e);
    return jsonError("internal", 500);
  }
}
