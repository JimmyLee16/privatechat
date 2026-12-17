import { generateAuthenticationOptions } from "@simplewebauthn/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  jsonErrorNoStore as jsonError,
  jsonNoStore,
  requireSessionUser,
  WEBAUTHN_RP_ID,
} from "@/lib/keys/config";
import {
  credentialIdFromBytea,
  listCredentials,
  listKeyBackups,
  PASSPHRASE_WRAP_CRED,
  saveChallenge,
} from "@/lib/keys/webauthn-db";
import { pgByteaToBytes, bytesToBase64Url } from "@/lib/crypto/encoding";
import { rateLimit } from "@/lib/rate-limit";
import { webauthnEnvGuard } from "@/lib/webauthn-env";

export const runtime = "nodejs";

interface Body {
  /** Giới hạn 1 credential cụ thể (assertion-only, vd. test device). */
  credentialId?: string;
  /**
   * PRF eval salt (b64url) do client cung cấp — CHỈ dùng khi chưa có backup
   * (enroll fallback: wrap lần đầu bằng PRF output của credential mới).
   * Khi backup đã tồn tại, salt BẮT BUỘC lấy từ user_key_backups.kdf_salt.
   */
  salt?: string;
}

/**
 * POST /api/webauthn/unlock/options
 * → PublicKeyCredentialRequestOptionsJSON (+ prf.eval.first = salt từ backup)
 * + challenge row 'authentication' TTL 5' single-use.
 * PRF output không bao giờ qua server — salt là public, output ở client.
 */
export async function POST(req: Request) {
  try {
    // M14: fail-fast khi WEBAUTHN_RP_ID/ORIGIN thiếu/sai.
    const envErr = webauthnEnvGuard();
    if (envErr) return envErr;

    // Rate limit (M1): chặn challenge bloat.
    const rl = rateLimit(req, { key: "wa-unlock", limit: 15, windowMs: 60_000 });
    if (!rl.ok)
      return jsonError("Quá nhiều yêu cầu — thử lại sau giây lát", 429);

    const user = await requireSessionUser();
    if (!user) return jsonError("unauthorized", 401);

    let body: Body = {};
    try {
      body = (await req.json()) as Body;
    } catch {
      // body rỗng OK — POST không cần body.
    }

    const admin = createAdminClient();
    const [backups, creds] = await Promise.all([
      listKeyBackups(admin, user.id),
      listCredentials(admin, user.id),
    ]);
    if (creds.length === 0) {
      return jsonError("no_credentials", 404);
    }

    // Backup map theo credential (b64url) — mỗi prf row có salt RIÊNG.
    const prfBackupByCred = new Map(
      backups
        .filter(
          (b) =>
            b.wrap_method === "webauthn_prf" &&
            b.credential_id !== PASSPHRASE_WRAP_CRED,
        )
        .map((b) => [credentialIdFromBytea(b.credential_id), b]),
    );
    const prfCredentials = [...prfBackupByCred.keys()];
    const hasPassphraseBackup = backups.some(
      (b) => b.credential_id === PASSPHRASE_WRAP_CRED,
    );

    // Credential được chọn: body.credentialId → chỉ cred đó. Nếu chỉ có đúng
    // 1 prf backup thì tự bind vào credential của nó (salt phải khớp cred —
    // assert bằng cred khác sẽ sinh KEK sai, unwrap fail). Nhiều prf backup
    // mà không có credentialId → trả prfCredentials, KHÔNG inject eval:
    // client chọn cred (ưu tiên cred local) rồi re-POST với credentialId.
    let allowed = creds;
    let bindCredId = body.credentialId ?? null;
    if (!bindCredId && prfCredentials.length === 1) {
      bindCredId = prfCredentials[0];
    }
    if (bindCredId) {
      const row = creds.find(
        (c) => credentialIdFromBytea(c.credential_id) === bindCredId,
      );
      if (!row) return jsonError("unknown credential", 400);
      allowed = [row];
    }

    // PRF eval salt: salt của backup gắn credential được bind; hoặc
    // client-supplied cho enroll-fallback khi credential đó chưa có backup.
    let prfSaltB64: string | undefined;
    const boundBackup = bindCredId ? prfBackupByCred.get(bindCredId) : null;
    if (boundBackup?.kdf_salt) {
      prfSaltB64 = bytesToBase64Url(pgByteaToBytes(boundBackup.kdf_salt));
    } else if (!boundBackup && typeof body.salt === "string") {
      prfSaltB64 = body.salt;
    }

    const options = await generateAuthenticationOptions({
      rpID: WEBAUTHN_RP_ID,
      allowCredentials: allowed.map((c) => ({
        id: credentialIdFromBytea(c.credential_id),
        transports: c.transports ?? undefined,
      })),
      userVerification: "required",
      extensions: prfSaltB64
        ? // JSON options cần base64url string; client decode → BufferSource
          // trước khi navigator.credentials.get() (lib type khai là BufferSource).
          { prf: { eval: { first: prfSaltB64 as unknown as BufferSource } } }
        : undefined,
    });

    await saveChallenge(admin, {
      challenge: options.challenge,
      userId: user.id,
      type: "authentication",
    });

    return jsonNoStore({
      options,
      hasBackup: backups.length > 0,
      // Kênh biometric khả dụng khi có ≥1 prf backup; passphrase row song song.
      wrapMethod: prfCredentials.length
        ? "webauthn_prf"
        : hasPassphraseBackup
          ? "passphrase"
          : null,
      boundCredentialId: bindCredId,
      /** Credentials có prf backup — >1 và không bindCredId → client pick 1
       *  rồi re-POST với credentialId để nhận đúng salt. */
      prfCredentials,
      /** Có kênh dự phòng mật khẩu khoá (row sentinel). */
      hasPassphraseBackup,
    });
  } catch (e) {
    console.error("[webauthn/unlock/options]", e);
    return jsonError("internal", 500);
  }
}
