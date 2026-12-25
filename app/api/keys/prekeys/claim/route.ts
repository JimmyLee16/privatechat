import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
} from "@/lib/keys/config";
import { rateLimitPersistent } from "@/lib/rate-limit";
import { prekeysV1Enabled, claimPrekeyBundle } from "@/lib/keys/prekeys-db";

export const runtime = "nodejs";

const CANONICAL_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * POST /api/keys/prekeys/claim — fetch bundle + atomic OPK claim.
 * Scope enforcement (family/contact/oversight, blocks win) nằm TRONG RPC
 * transaction — route không pre-check vì sẽ là TOCTOU. Rate limit theo
 * (claimant, target device) là defense chống OPK-exhaustion attack
 * (RFC 003 §7); audit rows trong prekey_bundle_claims phục vụ alert sau.
 *
 * Response = bundle jsonb nguyên trạng từ RPC (cert + spk + opk publics) —
 * tất cả đều là public key material, không có secret. Client initiator chịu
 * trách nhiệm verify cert chain + SPK signature + degraded handling.
 */
export async function POST(req: Request) {
  try {
    if (!prekeysV1Enabled()) return jsonError("not_found", 404);
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    let body: { target_device_id?: string };
    try {
      body = (await req.json()) as { target_device_id?: string };
    } catch {
      return jsonError("invalid json", 400);
    }
    const targetDeviceId = body?.target_device_id;
    if (!targetDeviceId || !CANONICAL_UUID_RE.test(targetDeviceId)) {
      return jsonError("invalid body", 400);
    }

    const rl = await rateLimitPersistent(req, {
      key: `keys-prekeys-claim:${targetDeviceId}`,
      subject: session.id,
      limit: 20,
      windowMs: 60 * 60 * 1000,
    });
    if (!rl.ok) return jsonError("rate_limited", 429);

    const admin = createAdminClient();
    try {
      const bundle = await claimPrekeyBundle(
        admin,
        session.id,
        targetDeviceId,
      );
      return jsonNoStore(bundle);
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      if (typeof message === "string") {
        if (message.includes("claim_not_allowed")) {
          return jsonError("claim_not_allowed", 403);
        }
        if (message.includes("device_not_found")) {
          return jsonError("device_not_found", 404);
        }
        if (message.includes("device_not_active")) {
          return jsonError("device_not_active", 409);
        }
        if (message.includes("no_valid_spk")) {
          return jsonError("no_valid_spk", 409);
        }
      }
      throw e;
    }
  } catch (e) {
    console.error("[keys/prekeys/claim]", e);
    return jsonError("internal", 500);
  }
}
