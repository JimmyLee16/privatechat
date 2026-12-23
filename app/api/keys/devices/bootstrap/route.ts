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
import { bootstrapCryptoDevice, devicesV1Enabled } from "@/lib/keys/devices";
import { verifyDeviceCertV1, DeviceCertError } from "@/lib/crypto/device-cert";
import type { IdentityPublicJwk } from "@/lib/crypto/identity";
import { base64UrlToBytes, bytesToPgBytea } from "@/lib/crypto/encoding";

export const runtime = "nodejs";

/** RFC 003 §620: device cert expiry tối đa 1 năm — server enforce, client
 *  không tự set expiry vô hạn. */
const MAX_CERT_LIFETIME_SECONDS = 365 * 24 * 60 * 60;
/** Clock skew tolerance cho created_at tương lai gần (client clock lệch). */
const CLOCK_SKEW_SECONDS = 300;
const CANONICAL_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface BootstrapBody {
  device_id: string;
  device_label?: string | null;
  platform?: string | null;
  /** AIK public JWK sẽ publish (epoch 1) hoặc phải khớp AIK đã publish. */
  aik_public_key: unknown;
  /** Canonical device cert payload object (client ký bằng AIK private). */
  cert_payload: unknown;
  /** ECDSA P-256 P1363 signature 64 bytes, base64url. */
  cert_signature: string;
  ticket?: string;
  password?: string;
}

/**
 * POST /api/keys/devices/bootstrap — first-device enrollment.
 * Atomic qua RPC 0062: publish AIK vào account_security_state + insert
 * crypto_devices row trong 1 transaction, advisory lock per user chặn
 * concurrent bootstrap cùng thắng.
 *
 * Server verify cert bằng device-cert.ts TRƯỚC khi gọi RPC:
 *  - schema canonical strict + signature ECDSA đúng với AIK được publish;
 *  - account/device binding khớp session/body — cert của người khác không
 *    transplant được;
 *  - lifetime ≤ 1 năm (RFC 003 §620) + validity window với skew 5 phút.
 * Mirror fields cho RPC lấy TỪ CERT đã verify, không tin body riêng —
 * không thể lệch mirror/payload.
 *
 * Step-up bắt buộc theo RFC 003 §700 (cùng mức key backup): ticket hoặc
 * password re-auth. Enrollment mới là operation nhạy cảm nhất của account.
 */
export async function POST(req: Request) {
  try {
    if (!devicesV1Enabled()) return jsonError("not_found", 404);
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const rl = await rateLimitPersistent(req, {
      key: "keys-devices-bootstrap",
      subject: session.id,
      limit: 5,
      windowMs: 60 * 60 * 1000,
    });
    if (!rl.ok) {
      return jsonError("rate_limited", 429);
    }

    let body: BootstrapBody;
    try {
      body = (await req.json()) as BootstrapBody;
    } catch {
      return jsonError("invalid json", 400);
    }
    if (
      !body ||
      typeof body.device_id !== "string" ||
      !CANONICAL_UUID_RE.test(body.device_id) ||
      typeof body.cert_signature !== "string" ||
      body.cert_payload === null ||
      typeof body.cert_payload !== "object"
    ) {
      return jsonError("invalid body", 400);
    }
    if (
      body.device_label != null &&
      (typeof body.device_label !== "string" || body.device_label.length > 120)
    ) {
      return jsonError("invalid device_label", 400);
    }
    if (
      body.platform != null &&
      (typeof body.platform !== "string" || body.platform.length > 80)
    ) {
      return jsonError("invalid platform", 400);
    }

    let signature: Uint8Array;
    try {
      signature = base64UrlToBytes(body.cert_signature);
    } catch {
      return jsonError("invalid encoding", 400);
    }

    // Verify cert strict — fail-closed với mọi schema/signature/binding lỗi.
    let verified;
    try {
      verified = await verifyDeviceCertV1({
        payload: body.cert_payload,
        signature,
        // Shape được validate bên trong verify (DeviceCertError → 400).
        aikPublicKey: body.aik_public_key as IdentityPublicJwk,
        expectedAccount: session.id,
        expectedDevice: body.device_id,
        maxLifetimeSeconds: MAX_CERT_LIFETIME_SECONDS,
        now: Math.floor(Date.now() / 1000) + CLOCK_SKEW_SECONDS,
      });
    } catch (e) {
      if (e instanceof DeviceCertError) {
        return jsonError(e.code, 400);
      }
      throw e;
    }

    const admin = createAdminClient();

    // H2 step-up — enrollment là operation nhạy cảm nhất (RFC 003 §700).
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
      const result = await bootstrapCryptoDevice(admin, {
        userId: session.id,
        deviceId: body.device_id,
        deviceLabel:
          typeof body.device_label === "string" ? body.device_label : null,
        platform: typeof body.platform === "string" ? body.platform : null,
        aikPublicKey: body.aik_public_key,
        agreementPublicKey: verified.payload.dak,
        signingPublicKey: verified.payload.dsk,
        certPayload: verified.payload,
        certSignature: bytesToPgBytea(signature),
        aikEpoch: verified.payload.aik_epoch,
        certSerial: verified.payload.cert_serial,
        certCreatedAtUnix: verified.payload.created_at,
        certExpiresAtUnix: verified.payload.expires_at,
      });

      if (!result.already_bootstrapped) {
        // First device của account là sự kiện security-significant — máy khác
        // (nếu có session) nên biết. Best-effort, không fail route.
        void pushToUsers(admin, [session.id], {
          type: "security",
          event: "key_changed",
        });
      }

      return jsonNoStore({
        ok: true,
        device_id: result.device_id,
        account_key_epoch: result.account_key_epoch,
        already_bootstrapped: result.already_bootstrapped,
      });
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      if (typeof message === "string") {
        if (message.includes("already_bootstrapped")) {
          return jsonError("already_bootstrapped", 409);
        }
        if (message.includes("device_id_conflict")) {
          return jsonError("device_id_conflict", 409);
        }
        if (message.includes("aik_mismatch")) {
          return jsonError("aik_mismatch", 409);
        }
        if (message.includes("epoch_mismatch")) {
          return jsonError("epoch_mismatch", 409);
        }
      }
      throw e;
    }
  } catch (e) {
    console.error("[keys/devices bootstrap]", e);
    return jsonError("internal", 500);
  }
}
