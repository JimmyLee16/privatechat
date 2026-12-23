import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
} from "@/lib/keys/config";
import { devicesV1Enabled, listCryptoDevices } from "@/lib/keys/devices";

export const runtime = "nodejs";

/**
 * GET /api/keys/devices — list crypto_devices của session user.
 * M1-PR5 behind flag (M1_DEVICES_ENABLED=1): enrollment/revocation chưa
 * enforce trong message path, surface này phục vụ internal test + shadow
 * migration. Mọi field trả về đều là public key/metadata — không có secret.
 */
export async function GET() {
  try {
    if (!devicesV1Enabled()) return jsonError("not_found", 404);
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const admin = createAdminClient();
    const rows = await listCryptoDevices(admin, session.id);
    return jsonNoStore({
      devices: rows.map((row) => ({
        id: row.id,
        device_label: row.device_label,
        platform: row.platform,
        enrollment_method: row.enrollment_method,
        suite: row.suite,
        aik_epoch: row.aik_epoch,
        cert_serial: row.cert_serial,
        cert_created_at_unix: row.cert_created_at_unix,
        cert_expires_at_unix: row.cert_expires_at_unix,
        status: row.status,
        last_seen_at: row.last_seen_at,
        revoked_at: row.revoked_at,
        revoked_by_device_id: row.revoked_by_device_id,
        revocation_reason: row.revocation_reason,
        created_at: row.created_at,
      })),
    });
  } catch (e) {
    console.error("[keys/devices GET]", e);
    return jsonError("internal", 500);
  }
}
