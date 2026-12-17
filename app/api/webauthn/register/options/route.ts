import { generateRegistrationOptions } from "@simplewebauthn/server";
import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
  WEBAUTHN_RP_ID,
  WEBAUTHN_RP_NAME,
} from "@/lib/keys/config";
import {
  credentialIdFromBytea,
  listCredentials,
  listKeyBackups,
  saveChallenge,
} from "@/lib/keys/webauthn-db";
import { verifyBackupTicket } from "@/lib/keys/backup-ticket";
import { hexToBytes } from "@/lib/crypto/encoding";
import { rateLimit } from "@/lib/rate-limit";
import { webauthnEnvGuard } from "@/lib/webauthn-env";

export const runtime = "nodejs";

interface RegisterOptionsBody {
  password?: string;
  /** Backup ticket từ assertion vừa verify — thay password khi đã có. */
  ticket?: string;
}

/** Re-auth bằng mật khẩu tài khoản (H2 step-up — pattern reset-request). */
async function verifyAccountPassword(
  admin: SupabaseClient,
  userId: string,
  password: string,
): Promise<boolean> {
  if (!password) return false;
  const { data: authUser } = await admin.auth.admin.getUserById(userId);
  const email = authUser?.user?.email;
  if (!email) return false;
  const anon = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { error } = await anon.auth.signInWithPassword({ email, password });
  return !error;
}

/**
 * POST /api/webauthn/register/options
 * → PublicKeyCredentialCreationOptionsJSON + challenge row (TTL 5', single-use).
 * Body: { password?: string, ticket?: string }.
 * Step-up khi đã có credential HOẶC identity_public_key HOẶC backup — riêng
 * tài khoản passphrase-only cũng không thể bị stolen-session thêm passkey.
 * Onboarding thật không deadlock: use-unlock chỉ publish identity và tạo
 * backup SAU khi enroll thành công, nên lúc xin options đầu tiên cả 3 đều
 * trống. Không cần onboarding window (vốn tạo khe hở cho session mới bị trộm);
 * nếu enroll đứt giữa chừng, password/ticket vẫn là đường tiếp tục an toàn.
 * Challenge single-use TTL 5' phát từ đây là bằng chứng đã qua gate cho verify.
 */
export async function POST(req: Request) {
  try {
    // M14: fail-fast khi WEBAUTHN_RP_ID/ORIGIN thiếu/sai.
    const envErr = webauthnEnvGuard();
    if (envErr) return envErr;

    // Rate limit (M1): chặn challenge bloat.
    const rl = rateLimit(req, { key: "wa-reg", limit: 10, windowMs: 60_000 });
    if (!rl.ok)
      return jsonError("Quá nhiều yêu cầu — thử lại sau giây lát", 429);

    const user = await requireSessionUser();
    if (!user) return jsonError("unauthorized", 401);

    let body: RegisterOptionsBody = {};
    try {
      body = (await req.json()) as RegisterOptionsBody;
    } catch {
      // body rỗng OK — chỉ onboarding mới được đi tiếp không step-up.
    }

    const admin = createAdminClient();
    const [existing, backups, profileResult] = await Promise.all([
      listCredentials(admin, user.id),
      listKeyBackups(admin, user.id),
      admin
        .from("profiles")
        .select("username, display_name, identity_public_key")
        .eq("id", user.id)
        .maybeSingle(),
    ]);
    const { data: profile, error: profileError } = profileResult;
    if (profileError) throw profileError;

    const ticket = verifyBackupTicket(
      req.headers.get("x-backup-ticket") ??
        (typeof body.ticket === "string" ? body.ticket : null),
    );
    const needsStepUp =
      existing.length > 0 ||
      backups.length > 0 ||
      profile?.identity_public_key != null;
    if (needsStepUp && ticket?.userId !== user.id) {
      const passwordOk = await verifyAccountPassword(
        admin,
        user.id,
        typeof body.password === "string" ? body.password : "",
      );
      if (!passwordOk) return jsonError("reauth-required", 401);
    }

    const options = await generateRegistrationOptions({
      rpName: WEBAUTHN_RP_NAME,
      rpID: WEBAUTHN_RP_ID,
      // WebAuthn user.id = bytes của uuid (16B) — ổn định, không phải random.
      userID: hexToBytes(user.id.replace(/-/g, "")),
      userName:
        (profile?.username as string | undefined) ?? `user-${user.id.slice(0, 8)}`,
      userDisplayName:
        (profile?.display_name as string | undefined) ??
        (profile?.username as string | undefined) ??
        "PrivateChat user",
      attestationType: "none",
      excludeCredentials: existing.map((c) => ({
        id: credentialIdFromBytea(c.credential_id),
        transports: c.transports ?? undefined,
      })),
      authenticatorSelection: {
        residentKey: "preferred",
        // PRF + key wrap cần user verification — bắt buộc.
        userVerification: "required",
        // Chỉ platform authenticator (Face ID/Touch ID/vân tay máy này) —
        // bỏ đường QR/hybrid: passkey sang thiết bị khác thường không có PRF
        // và UX "khoá bằng sinh trắc học máy này" cần credential nội bộ.
        authenticatorAttachment: "platform",
      },
      extensions: {
        // Xin PRF support — client đọc prf.enabled; eval salt client inject thêm.
        prf: {},
      },
    });

    await saveChallenge(admin, {
      challenge: options.challenge,
      userId: user.id,
      type: "registration",
    });

    return jsonNoStore(options);
  } catch (e) {
    console.error("[webauthn/register/options]", e);
    return jsonError("internal", 500);
  }
}
