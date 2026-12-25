import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
} from "@/lib/keys/config";
import {
  prekeysV1Enabled,
  getPrekeyStatus,
  getOwnedActiveDevice,
} from "@/lib/keys/prekeys-db";

export const runtime = "nodejs";

const CANONICAL_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * GET /api/keys/prekeys/status?device_id=<uuid> — owner-only status cho
 * replenish decisions: available OPK count + active SPK metadata. Chỉ trả
 * metadata/count — không có key material nào kể cả public.
 */
export async function GET(req: Request) {
  try {
    if (!prekeysV1Enabled()) return jsonError("not_found", 404);
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const deviceId = new URL(req.url).searchParams.get("device_id");
    if (!deviceId || !CANONICAL_UUID_RE.test(deviceId)) {
      return jsonError("invalid device_id", 400);
    }

    const admin = createAdminClient();
    const device = await getOwnedActiveDevice(admin, session.id, deviceId);
    if (!device) return jsonError("device_not_found", 404);

    const status = await getPrekeyStatus(admin, deviceId);
    return jsonNoStore(status);
  } catch (e) {
    console.error("[keys/prekeys/status]", e);
    return jsonError("internal", 500);
  }
}
