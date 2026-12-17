// Backup ticket — HMAC-signed, stateless, short-lived.
// Phát hành sau khi webauthn register/verify hoặc unlock/verify thành công;
// gate truy cập GET/PUT /api/keys/backup. Không lưu DB — TTL trong payload.
// Server-only — không import vào client code.

import { createHmac, randomBytes, timingSafeEqual, createHash } from "node:crypto";

const SCOPE = "backup";
const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 phút — đủ cho enroll/unlock ceremony
const FORMAT = "v1";

interface TicketPayload {
  uid: string;
  scope: typeof SCOPE;
  /** Credential id (b64url) vừa verify — audit/trace, không bắt buộc. */
  cred?: string;
  exp: number; // epoch ms
  jti: string;
}

function b64url(b: Buffer | Uint8Array): string {
  return Buffer.from(b).toString("base64url");
}

/** Warn-once flag — log 1 lần khi phải derive secret thay vì dùng env riêng. */
let warnedDerivedSecret = false;

function signingSecret(): Buffer {
  // Ưu tiên secret riêng; fallback derive từ service-role key (server-only secret).
  // TODO(env): WEBAUTHN_TICKET_SECRET — thêm vào env.example khi integrate.
  const dedicated = process.env.WEBAUTHN_TICKET_SECRET;
  if (dedicated) return Buffer.from(dedicated, "utf8");
  if (!warnedDerivedSecret) {
    warnedDerivedSecret = true;
    // E6: derived secret = rotate service key vô hiệu mọi ticket đang bay +
    // ticket forgeable nếu service key lộ theo cách khác. OK cho dev, cần
    // secret riêng trên production (audit §9.8).
    console.warn(
      "[backup-ticket] WEBAUTHN_TICKET_SECRET chưa set — đang dùng derived secret từ SUPABASE_SERVICE_ROLE_KEY. Set secret riêng cho production.",
    );
  }
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) throw new Error("Thiếu SUPABASE_SERVICE_ROLE_KEY");
  return createHash("sha256")
    .update(`privatechat:backup-ticket:${FORMAT}:`)
    .update(serviceKey)
    .digest();
}

/** Issue ticket scope 'backup' cho user sau verified attestation/assertion. */
export function issueBackupTicket(
  userId: string,
  opts: { credentialId?: string; ttlMs?: number } = {},
): string {
  const payload: TicketPayload = {
    uid: userId,
    scope: SCOPE,
    cred: opts.credentialId,
    exp: Date.now() + (opts.ttlMs ?? DEFAULT_TTL_MS),
    jti: b64url(randomBytes(12)),
  };
  const payloadB64 = b64url(Buffer.from(JSON.stringify(payload), "utf8"));
  const sig = createHmac("sha256", signingSecret()).update(payloadB64).digest();
  return `${FORMAT}.${payloadB64}.${b64url(sig)}`;
}

/**
 * Verify ticket → {userId, cred} hoặc null (format sai / sig sai / hết hạn /
 * sai scope). `cred` = credential id (b64url) vừa verify — dùng bind ticket
 * với đúng backup row của credential đó.
 */
export function verifyBackupTicket(
  token: string | null | undefined,
): { userId: string; cred?: string } | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== FORMAT) return null;
  const [, payloadB64, sigB64] = parts;
  const expected = createHmac("sha256", signingSecret())
    .update(payloadB64)
    .digest();
  const got = Buffer.from(sigB64, "base64url");
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) {
    return null;
  }
  let payload: TicketPayload;
  try {
    payload = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8"),
    ) as TicketPayload;
  } catch {
    return null;
  }
  if (payload.scope !== SCOPE || !payload.uid) return null;
  if (typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
  return { userId: payload.uid, cred: payload.cred };
}
