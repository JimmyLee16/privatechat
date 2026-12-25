import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
} from "@/lib/keys/config";
import { rateLimitPersistent } from "@/lib/rate-limit";
import {
  prekeysV1Enabled,
  uploadSignedPrekey,
  getOwnedActiveDevice,
} from "@/lib/keys/prekeys-db";
import { verifySpkSignature, PrekeyError } from "@/lib/crypto/prekeys";
import { base64UrlToBytes, bytesToPgBytea } from "@/lib/crypto/encoding";
import type { IdentityPublicJwk } from "@/lib/crypto/identity";

export const runtime = "nodejs";

const CANONICAL_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** SPK lifetime cap — mirror cert policy, client không tự set expiry vô hạn. */
const MAX_SPK_LIFETIME_SECONDS = 365 * 24 * 60 * 60;
const CLOCK_SKEW_SECONDS = 300;

interface SpkUploadBody {
  device_id: string;
  spk_id: string;
  public_key: unknown;
  /** ECDSA P-256 P1363 64 bytes base64url — ký bằng DSK của device. */
  signature: string;
  serial: number;
  valid_from_unix: number;
  valid_until_unix: number;
}

/**
 * POST /api/keys/prekeys/spk — upload/rotate signed prekey.
 * KHÔNG cần step-up auth riêng: DSK signature chính là authentication —
 * attacker có stolen session nhưng không có DSK private key (non-extractable,
 * không rời device) thì không forge được SPK hợp lệ. Đây là lý do SPK được
 * ký, và là lý do server PHẢI verify signature trước khi nhận upload.
 * Server verify: ownership + signature khớp stored DSK + window/lifetime cap.
 */
export async function POST(req: Request) {
  try {
    if (!prekeysV1Enabled()) return jsonError("not_found", 404);
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const rl = await rateLimitPersistent(req, {
      key: "keys-prekeys-spk",
      subject: session.id,
      limit: 20,
      windowMs: 60 * 60 * 1000,
    });
    if (!rl.ok) return jsonError("rate_limited", 429);

    let body: SpkUploadBody;
    try {
      body = (await req.json()) as SpkUploadBody;
    } catch {
      return jsonError("invalid json", 400);
    }
    if (
      !body ||
      !CANONICAL_UUID_RE.test(body.device_id ?? "") ||
      !CANONICAL_UUID_RE.test(body.spk_id ?? "") ||
      typeof body.public_key !== "object" ||
      body.public_key === null ||
      typeof body.signature !== "string" ||
      !Number.isInteger(body.serial) ||
      body.serial < 1 ||
      !Number.isInteger(body.valid_from_unix) ||
      !Number.isInteger(body.valid_until_unix)
    ) {
      return jsonError("invalid body", 400);
    }
    if (body.valid_until_unix - body.valid_from_unix > MAX_SPK_LIFETIME_SECONDS) {
      return jsonError("spk lifetime too long", 400);
    }
    if (body.valid_until_unix <= body.valid_from_unix) {
      return jsonError("spk window invalid", 400);
    }

    let signature: Uint8Array;
    try {
      signature = base64UrlToBytes(body.signature);
    } catch {
      return jsonError("invalid encoding", 400);
    }

    const admin = createAdminClient();
    const device = await getOwnedActiveDevice(admin, session.id, body.device_id);
    if (!device) return jsonError("device_not_found", 404);

    // Verify DSK signature — attacker không có DSK thì upload rác/spk của
    // kẻ khác không qua được. canonicalSpkSigningInput freeze shape 2 phía.
    try {
      await verifySpkSignature({
        deviceId: body.device_id,
        spkId: body.spk_id,
        spkPublicKey: body.public_key as IdentityPublicJwk,
        validFromUnix: body.valid_from_unix,
        validUntilUnix: body.valid_until_unix,
        signature,
        dskPublicKey: device.signing_public_key as IdentityPublicJwk,
        now: Math.floor(Date.now() / 1000) + CLOCK_SKEW_SECONDS,
      });
    } catch (e) {
      if (e instanceof PrekeyError) return jsonError(e.code, 400);
      throw e;
    }

    try {
      const result = await uploadSignedPrekey(admin, {
        deviceId: body.device_id,
        spkId: body.spk_id,
        publicKey: body.public_key,
        signature: bytesToPgBytea(signature),
        serial: body.serial,
        validFromUnix: body.valid_from_unix,
        validUntilUnix: body.valid_until_unix,
      });
      return jsonNoStore({
        ok: true,
        spk_id: result.spk_id,
        serial: result.serial,
        rotated: result.rotated,
      });
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      if (typeof message === "string") {
        if (message.includes("spk_id_conflict")) {
          return jsonError("spk_id_conflict", 409);
        }
        if (message.includes("spk_serial_rollback")) {
          return jsonError("spk_serial_rollback", 409);
        }
        if (message.includes("device_not_active")) {
          return jsonError("device_not_active", 409);
        }
      }
      throw e;
    }
  } catch (e) {
    console.error("[keys/prekeys/spk]", e);
    return jsonError("internal", 500);
  }
}
