import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
} from "@/lib/keys/config";
import { verifyBackupTicket } from "@/lib/keys/backup-ticket";
import { verifyAccountPassword } from "@/lib/keys/reauth";
import { rateLimitPersistent } from "@/lib/rate-limit";
import { activateRecoveryBackup } from "@/lib/keys/recovery-db";

export const runtime = "nodejs";

/**
 * POST /api/keys/recovery/activate — chuyển pending → active sau khi client
 * đã verify unwrap được locally. Atomic trong RPC 0061: activation +
 * hard-delete replaced row + cleanup expired pendings cùng transaction.
 *
 * Step-up bắt buộc (ticket hoặc password re-auth): activation ghi nhận kênh
 * khôi phục mới của tài khoản — stolen-session không được tự ý chốt kênh.
 * Idempotent: retry sau network crash trả already_active=true, không lỗi.
 */
export async function POST(req: Request) {
  try {
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const rl = await rateLimitPersistent(req, {
      key: "keys-recovery-activate",
      subject: session.id,
      limit: 20,
      windowMs: 60 * 60 * 1000,
    });
    if (!rl.ok) {
      return jsonError("rate_limited", 429);
    }

    let body: { id?: string; ticket?: string; password?: string };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return jsonError("invalid json", 400);
    }
    if (!body || typeof body.id !== "string" || body.id.length === 0) {
      return jsonError("missing id", 400);
    }

    const admin = createAdminClient();

    const ticket = verifyBackupTicket(
      body.ticket ?? req.headers.get("x-backup-ticket"),
    );
    if (ticket?.userId !== session.id) {
      const passwordOk = await verifyAccountPassword(
        admin,
        session.id,
        typeof body.password === "string" ? body.password : "",
      );
      if (!passwordOk) return jsonError("reauth-required", 401);
    }

    try {
      const result = await activateRecoveryBackup(admin, session.id, body.id);
      return jsonNoStore({
        ok: true,
        activated: result.activated,
        already_active: result.already_active,
        replaced_deleted: result.replaced_deleted,
        expired_deleted: result.expired_deleted,
      });
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      if (typeof message === "string") {
        if (message.includes("no_backup")) return jsonError("no_backup", 404);
        if (message.includes("backup_expired")) {
          return jsonError("backup_expired", 410);
        }
      }
      throw e;
    }
  } catch (e) {
    console.error("[keys/recovery activate]", e);
    return jsonError("internal", 500);
  }
}
