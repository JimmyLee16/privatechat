import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
} from "@/lib/keys/config";
import { pushToUsers } from "@/lib/push/notify";

export const runtime = "nodejs";

interface ExecuteKeyResetResult {
  request_status: string;
  did_execute: boolean;
  revocation_pending: boolean;
}

function hasErrorCode(error: { message?: string } | null, code: string) {
  return error?.message?.includes(code) ?? false;
}

/**
 * POST /api/keys/reset-execute — thực thi đặt lại khoá một lần, idempotent.
 * RPC khóa request và transaction hoá role/cooldown + wipe + completed:
 *  - child pending KHÔNG được qua cooldown; chỉ approved.
 *  - parent/family_member/unlinked pending được qua sau ready_at.
 * Supabase Auth signOut không thể nằm trong Postgres transaction. Do đó
 * revocation_pending=true được giữ cho tới khi signOut('others') và bước mark
 * thành công; lỗi revoke trả 503 retryable, KHÔNG trả {ok:true}.
 */
export async function POST() {
  try {
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const admin = createAdminClient();
    // RPC 0047 chưa có trong generated types (coordinator gộp sau); bỏ generic
    // ở boundary này nhưng giữ input/output interface tường minh.
    const db = admin as SupabaseClient;
    const { data: req, error } = await admin
      .from("key_reset_requests")
      .select("id, status, ready_at")
      .eq("user_id", session.id)
      .or(
        "status.in.(pending,approved),and(status.eq.completed,revocation_pending.eq.true)",
      )
      .order("requested_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!req) return jsonError("no_request", 404);

    const { data: executionRows, error: executeError } = await db.rpc(
      "execute_key_reset",
      { p_request_id: req.id, p_user_id: session.id },
    );
    if (executeError) {
      if (hasErrorCode(executeError, "parent_approval_required")) {
        return jsonNoStore(
          { error: "parent_approval_required", ready_at: req.ready_at },
          { status: 403 },
        );
      }
      if (hasErrorCode(executeError, "cooldown")) {
        return jsonNoStore(
          { error: "cooldown", ready_at: req.ready_at },
          { status: 403 },
        );
      }
      if (hasErrorCode(executeError, "no_request")) {
        return jsonError("no_request", 404);
      }
      throw executeError;
    }

    const execution = (
      executionRows as ExecuteKeyResetResult[] | null
    )?.[0];
    if (!execution) throw new Error("execute_key_reset returned no row");

    if (execution.did_execute) {
      // Cảnh báo reset đã xảy ra ngay cả khi revoke sau đó lỗi; không chờ tới
      // khi báo thành công mới cho các thiết bị thật biết.
      void pushToUsers(admin, [session.id], { type: "security" });
    }

    if (!execution.revocation_pending) {
      return jsonNoStore({
        ok: true,
        executed: execution.did_execute,
        sessions_revoked: true,
      });
    }

    try {
      const supabase = await createClient();
      const {
        data: { session: current },
      } = await supabase.auth.getSession();
      if (!current?.access_token) {
        throw new Error("missing current access token");
      }

      const { error: revokeError } = await admin.auth.admin.signOut(
        current.access_token,
        "others",
      );
      if (revokeError) throw revokeError;

      const { error: markError } = await db.rpc(
        "mark_key_reset_sessions_revoked",
        { p_request_id: req.id, p_user_id: session.id },
      );
      if (markError) throw markError;
    } catch {
      // Không log token/session. DB đã completed nhưng revocation_pending còn
      // true nên request có thể retry an toàn mà không wipe lần nữa.
      console.warn(
        "[keys/reset-execute] Auth/session revocation chưa hoàn tất",
      );
      return jsonNoStore(
        {
          error: "revocation_failed",
          reset_completed: true,
          retryable: true,
        },
        { status: 503 },
      );
    }

    return jsonNoStore({
      ok: true,
      executed: execution.did_execute,
      sessions_revoked: true,
    });
  } catch (e) {
    console.error("[keys/reset-execute]", e);
    return jsonError("internal", 500);
  }
}
