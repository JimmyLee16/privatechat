// TOTP (RFC 6238, HMAC-SHA256) — mã khôi phục gia đình tự đổi theo thời gian.
// Server-only. Step 90s (ba mẹ cần thời gian đọc mã cho con — ngắn hơn sẽ
// hết hạn trước khi kịp nhập). ±1 step tolerance cho clock skew.
//
// Stateless: không job nào chạy — code = HMAC(secret, step). Secret nằm trong
// family_recovery_codes (service-role only), KHÔNG BAO GIỜ trả về client;
// client chỉ nhận {code, secondsLeft}.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bytesToPgBytea, pgByteaToBytes } from "@/lib/crypto/encoding";

export const TOTP_STEP_S = 90;
export const TOTP_DIGITS = 6;
/** Tolerance ±1 step — chấp nhận mã của 90s trước/sau khi clock lệch nhẹ. */
const TOLERANCE_STEPS = 1;

export function generateTotpSecret(): Buffer {
  return randomBytes(20); // 160-bit — khuyến nghị RFC 4226/6238
}

function hotp(secret: Buffer, step: number): string {
  // 8-byte big-endian counter theo RFC.
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha256", secret).update(buf).digest();
  // Dynamic truncation (RFC 4226 §5.3).
  const off = h[h.length - 1] & 0x0f;
  const bin =
    ((h[off] & 0x7f) << 24) |
    (h[off + 1] << 16) |
    (h[off + 2] << 8) |
    h[off + 3];
  return String(bin % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

export function totpStep(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000 / TOTP_STEP_S);
}

/** Mã hiện tại + số giây còn lại trong step. */
export function totpNow(
  secret: Buffer,
  nowMs = Date.now(),
): { code: string; secondsLeft: number } {
  const step = totpStep(nowMs);
  const secondsLeft = TOTP_STEP_S - (Math.floor(nowMs / 1000) % TOTP_STEP_S);
  return { code: hotp(secret, step), secondsLeft };
}

/** Verify mã nhập — ±TOLERANCE_STEPS. Trả step khớp (để reset fail counter)
 *  hoặc null. */
export function totpVerify(
  secret: Buffer,
  code: string,
  nowMs = Date.now(),
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const step = totpStep(nowMs);
  for (let d = -TOLERANCE_STEPS; d <= TOLERANCE_STEPS; d++) {
    const s = step + d;
    const a = Buffer.from(hotp(secret, s));
    const b = Buffer.from(code);
    if (a.length === b.length && timingSafeEqual(a, b)) return s;
  }
  return null;
}

/** Child-only defense-in-depth ngay trước khi consume một TOTP step. */
export async function assertChildRecoveryRequest(
  admin: SupabaseClient,
  familyId: string,
  requesterId: string,
): Promise<void> {
  const { error } = await admin.rpc("assert_child_recovery_request", {
    p_family: familyId,
    p_requester: requesterId,
  });
  if (error) throw error;
}

/** Consume atomic ở DB — false nghĩa là step đã dùng hoặc đã cũ. */
export async function consumeRecoveryStep(
  admin: SupabaseClient,
  familyId: string,
  step: number,
): Promise<boolean> {
  const { data, error } = await admin.rpc("consume_recovery_step", {
    p_family: familyId,
    p_step: step,
  });
  if (error) throw error;
  return data === true;
}

// ---------- Secret store (migration 0045 — Supabase Vault) ----------
// Secret đọc/ghi qua RPC security-definer service-only. Cột
// family_recovery_codes.secret (plaintext, 0015) chỉ còn là fallback cho
// vault-less env / row chưa migrate; sau khi lên vault cột đó = '\x'.

/** Đọc TOTP secret của family. Ưu tiên vault (secret_ref →
 *  pc_totp_secret_get); RPC lỗi/trống → fallback cột `secret` legacy.
 *  Trả null khi family chưa có row / secret đã wipe mà vault không trả. */
export async function getFamilyTotpSecret(
  admin: SupabaseClient,
  familyId: string,
): Promise<Buffer | null> {
  const { data, error } = await admin.rpc("pc_totp_secret_get", {
    p_family: familyId,
  });
  if (!error && typeof data === "string" && data.startsWith("\\x")) {
    const bytes = pgByteaToBytes(data);
    if (bytes.length) return Buffer.from(bytes);
  }
  // Fallback: vault-less env / RPC chưa deploy / ref trỏ hụt — đọc cột
  // plaintext legacy (row chưa migrate hoặc fallback-put đã ghi).
  const { data: row } = await admin
    .from("family_recovery_codes")
    .select("secret")
    .eq("family_id", familyId)
    .maybeSingle();
  const legacy = (row as { secret?: string } | null)?.secret;
  if (!legacy || !legacy.startsWith("\\x")) return null;
  const bytes = pgByteaToBytes(legacy);
  return bytes.length ? Buffer.from(bytes) : null;
}

/** Ghi TOTP secret mới của family — vault trước (pc_totp_secret_put: tạo
 *  vault secret + trỏ secret_ref + wipe cột legacy, atomic trong function).
 *  RPC lỗi (vault chưa bật / chưa deploy) → fallback upsert cột `secret`
 *  plaintext — hành vi đúng như 0015 trên vault-less env. */
export async function putFamilyTotpSecret(
  admin: SupabaseClient,
  familyId: string,
  secret: Buffer,
): Promise<void> {
  const { error } = await admin.rpc("pc_totp_secret_put", {
    p_family: familyId,
    p_secret: bytesToPgBytea(secret),
  });
  if (!error) return;
  const { error: upErr } = await admin.from("family_recovery_codes").upsert(
    { family_id: familyId, secret: bytesToPgBytea(secret) },
    { onConflict: "family_id" },
  );
  if (upErr) throw upErr;
}
