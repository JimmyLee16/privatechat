import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
} from "@/lib/keys/config";
import { rateLimitPersistent } from "@/lib/rate-limit";
import {
  prekeysV1Enabled,
  uploadOneTimePrekeys,
  getOwnedActiveDevice,
} from "@/lib/keys/prekeys-db";

export const runtime = "nodejs";

const CANONICAL_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_BATCH = 200;

interface OpkUploadBody {
  device_id: string;
  prekeys: { id: string; public_key: unknown }[];
}

/**
 * POST /api/keys/prekeys/opk — batch upload one-time prekeys.
 * OPK không ký riêng (RFC 003 §6.2): chúng được bind vào device qua claim
 * transcript. Ownership check là đủ ở đây vì OPK public vô hại nếu không có
 * private counterpart — private keys không bao giờ rời vault của device.
 * Batch upload idempotent theo client-generated ids (retry nguyên trạng).
 */
export async function POST(req: Request) {
  try {
    if (!prekeysV1Enabled()) return jsonError("not_found", 404);
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const rl = await rateLimitPersistent(req, {
      key: "keys-prekeys-opk",
      subject: session.id,
      limit: 30,
      windowMs: 60 * 60 * 1000,
    });
    if (!rl.ok) return jsonError("rate_limited", 429);

    let body: OpkUploadBody;
    try {
      body = (await req.json()) as OpkUploadBody;
    } catch {
      return jsonError("invalid json", 400);
    }
    if (
      !body ||
      !CANONICAL_UUID_RE.test(body.device_id ?? "") ||
      !Array.isArray(body.prekeys) ||
      body.prekeys.length === 0 ||
      body.prekeys.length > MAX_BATCH ||
      body.prekeys.some(
        (p) =>
          !p ||
          !CANONICAL_UUID_RE.test(p.id ?? "") ||
          typeof p.public_key !== "object" ||
          p.public_key === null,
      )
    ) {
      return jsonError("invalid body", 400);
    }

    const admin = createAdminClient();
    const device = await getOwnedActiveDevice(admin, session.id, body.device_id);
    if (!device) return jsonError("device_not_found", 404);

    try {
      const result = await uploadOneTimePrekeys(
        admin,
        body.device_id,
        body.prekeys,
      );
      return jsonNoStore({
        ok: true,
        uploaded: result.uploaded,
        skipped: result.skipped,
      });
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      if (typeof message === "string") {
        if (message.includes("opk_id_conflict")) {
          return jsonError("opk_id_conflict", 409);
        }
        if (message.includes("opk_batch")) {
          return jsonError("opk_batch_invalid", 400);
        }
      }
      throw e;
    }
  } catch (e) {
    console.error("[keys/prekeys/opk]", e);
    return jsonError("internal", 500);
  }
}
