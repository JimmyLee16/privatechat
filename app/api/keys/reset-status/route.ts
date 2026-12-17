import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
} from "@/lib/keys/config";

export const runtime = "nodejs";

/**
 * GET /api/keys/reset-status — request gần nhất của chính user (mọi status).
 * UI poll endpoint này để hiện pending/approved/denied/expired.
 * `active` = status pending|approved → request còn tác dụng.
 */
export async function GET() {
  try {
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("key_reset_requests")
      .select("*")
      .eq("user_id", session.id)
      .order("requested_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;

    const row = data as
      | (NonNullable<typeof data> & { revocation_pending?: boolean })
      | null;
    return jsonNoStore({
      request: row
        ? {
            id: row.id,
            status: row.status,
            requested_at: row.requested_at,
            ready_at: row.ready_at,
            resolved_at: row.resolved_at,
            active: row.status === "pending" || row.status === "approved",
            revocation_pending:
              row.status === "completed" && row.revocation_pending === true,
          }
        : null,
    });
  } catch (e) {
    console.error("[keys/reset-status GET]", e);
    return jsonError("internal", 500);
  }
}

/**
 * DELETE /api/keys/reset-status — huỷ request pending của chính user
 * (hoặc approved — user đổi ý trước khi execute). Đây cũng là nút
 * "Không phải tôi" của máy thật khi nhận push cảnh báo.
 */
export async function DELETE() {
  try {
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const admin = createAdminClient();
    const { data, error } = await admin
      .from("key_reset_requests")
      .update({ status: "cancelled", resolved_at: new Date().toISOString() })
      .eq("user_id", session.id)
      .in("status", ["pending", "approved"])
      .select("id");
    if (error) throw error;

    return jsonNoStore({ ok: true, cancelled: (data ?? []).length });
  } catch (e) {
    console.error("[keys/reset-status DELETE]", e);
    return jsonError("internal", 500);
  }
}
