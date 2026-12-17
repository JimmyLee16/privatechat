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
  credentialIdToBytea,
  getCredentialById,
  getKeyBackupByCred,
  getPassphraseBackup,
  getPrfBackup,
  listCredentials,
  listKeyBackups,
  PASSPHRASE_WRAP_CRED,
  upsertKeyBackup,
} from "@/lib/keys/webauthn-db";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToPgBytea,
  pgByteaToBytes,
} from "@/lib/crypto/encoding";

export const runtime = "nodejs";

const MAX_BLOB_BYTES = 8 * 1024; // pkcs8 P-256 + GCM tag ~ 200B — chặn abuse
const IV_BYTES = 12;

/**
 * Re-auth bằng mật khẩu tài khoản (H2 step-up — pattern reset-request).
 * Verify bằng signInWithPassword trên anon client server-side, KHÔNG persist
 * session, KHÔNG log password. Supabase Auth tự rate-limit brute-force.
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
 * GET /api/keys/backup — trả 1 wrapped identity key blob.
 * Chọn row:
 *  - ?credential_id=<b64url> → row prf của credential đó
 *  - ?method=passphrase      → row passphrase
 *  - mặc định                → row của ticket.cred (nếu có ticket), không thì
 *                              row passphrase; chỉ còn prf rows → 403
 *                              assertion_required (client chạy lại qua assert).
 * Gate:
 *  - row webauthn_prf → BẮT BUỘC backup ticket của user (và khớp credential
 *    khi ticket mang cred — assertion của cred A không mở blob của cred B).
 *  - row passphrase   → session đủ (ciphertext tự-gating: sai passphrase thì
 *    unwrap fail — vé chỉ là defense-in-depth).
 */
export async function GET(req: Request) {
  try {
    const session = await requireSessionUser();
    // Ticket CHỈ qua header "x-backup-ticket" — L1: ?ticket= trên URL lộ
    // trong access logs/proxy/browser history. Mọi caller đều đã dùng header.
    const url = new URL(req.url);
    const ticket = verifyBackupTicket(req.headers.get("x-backup-ticket"));
    const userId = session?.id ?? ticket?.userId ?? null;
    if (!userId) return jsonError("unauthorized", 401);
    if (session && ticket && session.id !== ticket.userId) {
      return jsonError("ticket/session mismatch", 403);
    }

    const admin = createAdminClient();
    const credParam = url.searchParams.get("credential_id");
    const methodParam = url.searchParams.get("method");

    // ?status=1 → chỉ metadata (methods + số prf rows) cho Settings —
    // không trả blob, session đủ (không lộ key material).
    if (url.searchParams.get("status") === "1") {
      if (!session) return jsonError("unauthorized", 401);
      const all = await listKeyBackups(admin, session.id);
      return jsonNoStore({
        methods: [...new Set(all.map((r) => r.wrap_method))],
        prf_count: all.filter(
          (r) =>
            r.wrap_method === "webauthn_prf" &&
            r.credential_id !== PASSPHRASE_WRAP_CRED,
        ).length,
      });
    }

    let row = null;
    if (methodParam === "passphrase") {
      row = await getPassphraseBackup(admin, userId);
    } else if (credParam) {
      let credBytea: string;
      try {
        if (base64UrlToBytes(credParam).length === 0) throw new Error();
        credBytea = credentialIdToBytea(credParam);
      } catch {
        return jsonError("invalid credential_id", 400);
      }
      row = await getKeyBackupByCred(admin, userId, credBytea);
    } else if (ticket?.cred) {
      row = await getPrfBackup(admin, userId, ticket.cred);
    } else {
      row = await getPassphraseBackup(admin, userId);
      if (!row) {
        // Không có passphrase row — còn prf rows thì bắt assertion trước.
        const all = await listKeyBackups(admin, userId);
        if (all.length === 0) return jsonError("no_backup", 404);
        return jsonError("assertion_required", 403);
      }
    }
    if (!row) return jsonError("no_backup", 404);

    if (row.wrap_method === "webauthn_prf") {
      const rowCred = credentialIdFromBytea(row.credential_id);
      const ok =
        ticket?.userId === userId && (!ticket.cred || ticket.cred === rowCred);
      if (!ok) return jsonError("assertion_required", 403);
    }

    return jsonNoStore({
      encrypted_private_key: bytesToBase64Url(
        pgByteaToBytes(row.encrypted_private_key),
      ),
      iv: bytesToBase64Url(pgByteaToBytes(row.iv)),
      wrap_method: row.wrap_method,
      kdf_salt: row.kdf_salt
        ? bytesToBase64Url(pgByteaToBytes(row.kdf_salt))
        : null,
      credential_id:
        row.credential_id === PASSPHRASE_WRAP_CRED
          ? null
          : credentialIdFromBytea(row.credential_id),
      updated_at: row.updated_at,
    });
  } catch (e) {
    console.error("[keys/backup GET]", e);
    return jsonError("internal", 500);
  }
}

interface PutBody {
  encrypted_private_key: string; // b64url
  iv: string; // b64url
  wrap_method: "webauthn_prf" | "passphrase";
  kdf_salt?: string | null; // b64url
  credential_id?: string | null; // b64url credential id
  ticket?: string;
  /** H2 step-up: mật khẩu tài khoản — thay cho ticket (verify, không log). */
  password?: string;
}

/**
 * PUT /api/keys/backup — upsert 1 wrapped blob (per credential / passphrase).
 * Gate (H2 — mọi ghi đều cần step-up, session không đủ):
 *  - webauthn_prf: BẮT BUỘC ticket scope 'backup' của user, và khi ticket mang
 *    cred phải khớp body.credential_id; credential phải tồn tại trong
 *    webauthn_credentials (blob bọc bởi cred không tồn tại = dead weight).
 *    credential_id bắt buộc — không cho ghi row prf "trôi".
 *  - passphrase: ticket hợp lệ HOẶC password re-auth hợp lệ. Trước H2 fix
 *    passage này chỉ cần session → stolen-session ghi đè blob rác = victim
 *    lockout vĩnh viễn (audit H2). blob v2 (JSON {v:2,priv,pub}) client tự
 *    bọc — chỉ ai giữ private key mới dựng được blob ĐÚNG, nhưng step-up
 *    chặn cả việc ghi blob RÁC phá kênh khôi phục.
 * Push cảnh báo {type:'security', event:'key_changed'} (best-effort) khi:
 *  - ghi ĐÈ row đã có (passphrase hoặc prf), hoặc
 *  - row prf MỚI cho credential mới trong tài khoản đã có ≥1 credential
 *    trước đó (= vừa enroll thiết bị mới — client không tự push được).
 */
export async function PUT(req: Request) {
  try {
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    let body: PutBody;
    try {
      body = (await req.json()) as PutBody;
    } catch {
      return jsonError("invalid json", 400);
    }

    if (
      !body ||
      typeof body.encrypted_private_key !== "string" ||
      typeof body.iv !== "string" ||
      (body.wrap_method !== "webauthn_prf" && body.wrap_method !== "passphrase")
    ) {
      return jsonError("invalid body", 400);
    }

    let blob: Uint8Array;
    let iv: Uint8Array;
    let salt: Uint8Array | null = null;
    try {
      blob = base64UrlToBytes(body.encrypted_private_key);
      iv = base64UrlToBytes(body.iv);
      salt = body.kdf_salt ? base64UrlToBytes(body.kdf_salt) : null;
    } catch {
      return jsonError("invalid encoding", 400);
    }
    if (blob.length === 0 || blob.length > MAX_BLOB_BYTES) {
      return jsonError("blob size invalid", 400);
    }
    if (iv.length !== IV_BYTES) return jsonError("iv must be 12 bytes", 400);
    if (salt !== null && salt.length < 16) {
      return jsonError("kdf_salt too short", 400);
    }
    if (body.wrap_method === "webauthn_prf" && !salt) {
      // PRF salt bắt buộc — unlock/options đọc nó để build eval.
      return jsonError("kdf_salt required for webauthn_prf", 400);
    }

    const admin = createAdminClient();
    const ticket = verifyBackupTicket(body.ticket ?? null);
    const ticketOk = ticket?.userId === session.id;

    let credBytea = PASSPHRASE_WRAP_CRED;
    /** Ghi đè row cũ / enroll credential mới vào tài khoản đã có credential. */
    let securityAlert = false;
    if (body.wrap_method === "webauthn_prf") {
      if (!body.credential_id) {
        return jsonError("credential_id required for webauthn_prf", 400);
      }
      let credBytes: Uint8Array;
      try {
        credBytes = base64UrlToBytes(body.credential_id);
        if (credBytes.length === 0) throw new Error();
      } catch {
        return jsonError("invalid credential_id", 400);
      }
      // Ticket mang cred khác → assertion của cred A không được phép ghi
      // backup cho cred B (đề phòng confusion giữa các credential).
      if (!ticketOk || (ticket?.cred && ticket.cred !== body.credential_id)) {
        return jsonError("assertion_required", 403);
      }
      const cred = await getCredentialById(
        admin,
        session.id,
        body.credential_id,
      );
      if (!cred) return jsonError("unknown credential", 400);
      credBytea = credentialIdToBytea(body.credential_id);

      const prior = await getKeyBackupByCred(admin, session.id, credBytea);
      if (prior) {
        securityAlert = true; // re-wrap row đã có — cảnh báo theo dõi
      } else {
        // Row prf mới cho credential vừa verify = enroll thiết bị mới. Chỉ
        // cảnh báo khi user ĐÃ có credential khác trước đó (lần đầu enroll
        // là onboarding chính chủ — không spam).
        const creds = await listCredentials(admin, session.id);
        securityAlert = creds.length >= 2;
      }
    } else {
      // H2: passphrase row cũng cần step-up — ticket (assertion tươi) hoặc
      // password re-auth. KHÔNG còn đường session-only.
      if (!ticketOk) {
        const passwordOk = await verifyAccountPassword(
          admin,
          session.id,
          typeof body.password === "string" ? body.password : "",
        );
        if (!passwordOk) return jsonError("reauth-required", 401);
      }
      const prior = await getPassphraseBackup(admin, session.id);
      securityAlert = !!prior; // ghi đè mật khẩu khoá cũ — cảnh báo
    }

    await upsertKeyBackup(admin, {
      user_id: session.id,
      encrypted_private_key: bytesToPgBytea(blob),
      iv: bytesToPgBytea(iv),
      wrap_method: body.wrap_method,
      kdf_salt: salt ? bytesToPgBytea(salt) : null,
      credential_id: credBytea,
    });

    // Push best-effort cho chính user — máy thật nhận cảnh báo nếu đây là
    // stolen-session. pushToUsers tự nuốt lỗi (không fail route chính).
    if (securityAlert) {
      void pushToUsers(admin, [session.id], {
        type: "security",
        event: "key_changed",
      });
    }

    return jsonNoStore({ ok: true });
  } catch (e) {
    console.error("[keys/backup PUT]", e);
    return jsonError("internal", 500);
  }
}
