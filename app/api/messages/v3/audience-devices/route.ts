import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
} from "@/lib/keys/config";
import { getAudienceDevices, m3V3Enabled } from "@/lib/messages/v3";

export const runtime = "nodejs";

const CANONICAL_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * GET /api/messages/v3/audience-devices?conv=<uuid> — audience device data
 * cho v3 fan-out encryption. M3-PR3 behind flag (M3_V3_ENABLED=1), internal
 * test accounts only. Mọi field đều public key/metadata — không có secret.
 */
export async function GET(req: Request) {
  try {
    if (!m3V3Enabled()) return jsonError("not_found", 404);
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const conv = new URL(req.url).searchParams.get("conv");
    if (!conv || !CANONICAL_UUID_RE.test(conv)) {
      return jsonError("invalid conv", 400);
    }

    const admin = createAdminClient();
    const result = await getAudienceDevices(admin, session.id, conv);
    if (!result) return jsonError("not_a_member", 403);
    return jsonNoStore(result);
  } catch (e) {
    console.error("[messages/v3/audience-devices]", e);
    return jsonError("internal", 500);
  }
}
