import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
} from "@/lib/keys/config";
import { verifyBackupTicket } from "@/lib/keys/backup-ticket";
import { verifyAccountPassword } from "@/lib/keys/reauth";
import { rateLimitPersistent } from "@/lib/rate-limit";
import { pushToUsers } from "@/lib/push/notify";
import { devicesV1Enabled, revokeCryptoDevice } from "@/lib/keys/devices";

export const runtime = "nodejs";

const CANONICAL_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface RevokeBody {
  device_id: string;
  /** Device thực hiện revocation — phải còn active (trừ self-revoke, target
   *  đang active theo định nghĩa). Chặn revoke squabble trong race window. */
  revoked_by_device_id: string;
  reason?: string | null;
  ticket?: string;
  password?: string;
}

/**
 * POST /api/keys/devices/revoke — thu hồi 1 crypto device.
 * Atomic qua RPC 0062: revoker validation + status transition + count trong
 * 1 transaction. Idempotent — retry trả already_revoked=true.
 * Step-up bắt buộc: stolen-session không được tước device của nạn nhân.
 * KHÔNG block revoke device cuối cùng: trường hợp mất/trộm thiết bị là lúc
 * revocation cần nhất; remaining_active trả về để client UX cảnh báo.
 */
export async function POST(req: Request) {
  try {
    if (!devicesV1Enabled()) return jsonError("not_found", 404);
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const rl = await rateLimitPersistent(req, {
      key: "keys-devices-revoke",
      subject: session.id,
      limit: 10,
      windowMs: 60 * 60 * 1000,
    });
    if (!rl.ok) {
      return jsonError("rate_limited", 429);
    }

    let body: RevokeBody;
    try {
      body = (await req.json()) as RevokeBody;
    } catch {
      return jsonError("invalid json", 400);
    }
    if (
      !body ||
      typeof body.device_id !== "string" ||
      !CANONICAL_UUID_RE.test(body.device_id) ||
      typeof body.revoked_by_device_id !== "string" ||
      !CANONICAL_UUID_RE.test(body.revoked_by_device_id)
    ) {
      return jsonError("invalid body", 400);
    }
    if (
      body.reason != null &&
      (typeof body.reason !== "string" || body.reason.length > 200)
    ) {
      return jsonError("invalid reason", 400);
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
      const result = await revokeCryptoDevice(admin, {
        userId: session.id,
        deviceId: body.device_id,
        revokedByDeviceId: body.revoked_by_device_id,
        reason: typeof body.reason === "string" ? body.reason : null,
      });

      if (result.revoked) {
        // Device bị revoke là security event — máy thật cần biết ngay nếu
        // đây là hành động từ session trộm. Best-effort.
        void pushToUsers(admin, [session.id], {
          type: "security",
          event: "key_changed",
        });
      }

      return jsonNoStore({
        ok: true,
        revoked: result.revoked,
        already_revoked: result.already_revoked,
        remaining_active: result.remaining_active,
      });
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      if (typeof message === "string") {
        if (message.includes("no_device")) return jsonError("no_device", 404);
        if (message.includes("revoker_not_active")) {
          return jsonError("revoker_not_active", 409);
        }
        if (message.includes("device_not_active")) {
          return jsonError("device_not_active", 409);
        }
      }
      throw e;
    }
  } catch (e) {
    console.error("[keys/devices revoke]", e);
    return jsonError("internal", 500);
  }
}
