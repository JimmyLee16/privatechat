import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
} from "@/lib/keys/config";
import { verifyBackupTicket } from "@/lib/keys/backup-ticket";
import { pushToUsers } from "@/lib/push/notify";
import {
  credentialIdFromBytea,
  deleteCredential,
  listCredentials,
  listKeyBackups,
  PASSPHRASE_WRAP_CRED,
} from "@/lib/keys/webauthn-db";
import { base64UrlToBytes } from "@/lib/crypto/encoding";

export const runtime = "nodejs";

/**
 * Re-auth bằng mật khẩu tài khoản (H2 step-up — pattern reset-request).
 * Verify server-side qua anon client, không persist session, không log.
 */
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
 * GET /api/webauthn/credentials — danh sách khoá sinh trắc học của chính user.
 * webauthn_credentials RLS deny-to-authenticated → đọc qua admin client ở đây
 * (client KHÔNG query bảng trực tiếp). Chỉ trả field UI cần — KHÔNG trả
 * public_key/counter/user_id; credential_id (b64url) đủ làm khoá cho DELETE.
 * `has_backup` = credential đang bọc 1 backup row — revoke nó sẽ mất kênh
 * mở khoá đó (UI cảnh báo trước).
 */
export async function GET() {
  try {
    const user = await requireSessionUser();
    if (!user) return jsonError("unauthorized", 401);

    const admin = createAdminClient();
    const [rows, backups] = await Promise.all([
      listCredentials(admin, user.id),
      listKeyBackups(admin, user.id),
    ]);
    const backedUpCreds = new Set(
      backups
        .filter(
          (b) =>
            b.wrap_method === "webauthn_prf" &&
            b.credential_id !== PASSPHRASE_WRAP_CRED,
        )
        .map((b) => credentialIdFromBytea(b.credential_id)),
    );

    return jsonNoStore({
      credentials: rows.map((r) => {
        const id = credentialIdFromBytea(r.credential_id);
        return {
          credential_id: id,
          device_name: r.device_name,
          transports: r.transports,
          last_used_at: r.last_used_at,
          created_at: r.created_at,
          has_backup: backedUpCreds.has(id),
        };
      }),
      has_passphrase_backup: backups.some(
        (b) => b.credential_id === PASSPHRASE_WRAP_CRED,
      ),
    });
  } catch (e) {
    console.error("[webauthn/credentials GET]", e);
    return jsonError("internal", 500);
  }
}

/**
 * DELETE /api/webauthn/credentials?credential_id=<b64url>
 * Thu hồi 1 khoá sinh trắc học — RPC scope user_id + credential_id. Backup
 * bọc bởi credential bị xoá cùng transaction và trả `removed_backup` cho UI.
 * H2 step-up: yêu cầu backup-ticket (x-backup-ticket — assertion tươi) HOẶC
 * password re-auth trong body — session trộm không thu hồi dần từng kênh
 * mở khoá được nữa. Không ticket/password → 401 "ticket-required".
 * Last-channel guard nằm TRONG transaction + advisory lock theo user: hai
 * lần xoá cuối đồng thời chỉ một lần được qua, lần sau nhận 409.
 */
export async function DELETE(req: Request) {
  try {
    const user = await requireSessionUser();
    if (!user) return jsonError("unauthorized", 401);

    const credentialId = new URL(req.url).searchParams.get("credential_id");
    if (!credentialId) return jsonError("missing credential_id", 400);
    try {
      // Validate base64url trước khi convert sang bytea literal.
      if (base64UrlToBytes(credentialId).length === 0) {
        return jsonError("invalid credential_id", 400);
      }
    } catch {
      return jsonError("invalid credential_id", 400);
    }

    const admin = createAdminClient();

    // H2 step-up: ticket (header) HOẶC password re-auth (body, không log).
    const ticket = verifyBackupTicket(req.headers.get("x-backup-ticket"));
    if (ticket?.userId !== user.id) {
      let password = "";
      try {
        const body = (await req.json()) as { password?: string };
        password = typeof body?.password === "string" ? body.password : "";
      } catch {
        // body rỗng OK — password vắng → fail dưới đây.
      }
      const passwordOk = await verifyAccountPassword(admin, user.id, password);
      if (!passwordOk) return jsonError("ticket-required", 401);
    }

    let result: Awaited<ReturnType<typeof deleteCredential>>;
    try {
      result = await deleteCredential(admin, user.id, credentialId);
    } catch (e) {
      const message = (e as { message?: unknown } | null)?.message;
      if (typeof message === "string" && message.includes("last_recovery_channel")) {
        return jsonError("Không thể xoá kênh khôi phục duy nhất", 409);
      }
      throw e;
    }
    if (!result.removed) return jsonError("not_found", 404);

    // Push best-effort cho chính user — máy thật nhận cảnh báo nếu đây là
    // stolen-session đang thu hồi dần kênh mở khoá.
    void pushToUsers(admin, [user.id], {
      type: "security",
      event: "key_changed",
    });

    return jsonNoStore({
      ok: true,
      remaining: result.remaining ?? 0,
      removed_backup: result.removed_backup,
      removed_v3_backups: result.removed_v3_backups ?? 0,
      remaining_backups: result.remaining_backups ?? 0,
      has_passphrase_backup: result.has_passphrase_backup ?? false,
    });
  } catch (e) {
    console.error("[webauthn/credentials DELETE]", e);
    return jsonError("internal", 500);
  }
}
