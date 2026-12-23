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
import {
  credentialIdFromBytea,
  credentialIdToBytea,
  getCredentialById,
} from "@/lib/keys/webauthn-db";
import {
  deleteRecoveryBackup,
  getAccountSecurityState,
  getRecoveryBackup,
  insertRecoveryBackup,
  listRecoveryBackups,
  type RecoveryBackupRow,
} from "@/lib/keys/recovery-db";
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToPgBytea,
  pgByteaToBytes,
} from "@/lib/crypto/encoding";

export const runtime = "nodejs";

// Khớp check constraints 0059 — validate sớm cho error message rõ, DB vẫn
// là lớp enforce cuối.
const CANONICAL_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_CIPHERTEXT_BYTES = 8208; // plaintext cap 8192 + GCM tag 16
const IV_BYTES = 12;
const KDF_SALT_BYTES = 32;
const KDF_ITER_MIN = 600_000;
const KDF_ITER_MAX = 10_000_000;

function metadataOf(row: RecoveryBackupRow) {
  return {
    id: row.id,
    wrap_method: row.wrap_method,
    credential_id: row.credential_id
      ? credentialIdFromBytea(row.credential_id)
      : null,
    status: row.status,
    account_key_epoch: row.account_key_epoch,
    kdf_iterations: row.kdf_iterations,
    replaces_backup_id: row.replaces_backup_id,
    pending_expires_at: row.pending_expires_at,
    activated_at: row.activated_at,
    created_at: row.created_at,
  };
}

/**
 * GET /api/keys/recovery — metadata list (không ciphertext), session đủ.
 * GET /api/keys/recovery?id=<uuid> — fetch 1 row đầy đủ để unwrap:
 *  - row webauthn_prf → BẮT BUỘC backup ticket của user (và khớp credential
 *    khi ticket mang cred) — mirror gate legacy /api/keys/backup.
 *  - row passphrase → session đủ (ciphertext tự-gating: sai passphrase thì
 *    unwrap fail — vé chỉ là defense-in-depth).
 */
export async function GET(req: Request) {
  try {
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const url = new URL(req.url);
    const backupId = url.searchParams.get("id");
    const admin = createAdminClient();

    if (!backupId) {
      const rows = await listRecoveryBackups(admin, session.id);
      return jsonNoStore({ backups: rows.map(metadataOf) });
    }

    const row = await getRecoveryBackup(admin, session.id, backupId);
    if (!row) return jsonError("no_backup", 404);

    const rl = await rateLimitPersistent(req, {
      key: "keys-recovery-fetch",
      subject: session.id,
      limit: 30,
      windowMs: 60 * 60 * 1000,
    });
    if (!rl.ok) {
      return jsonError("rate_limited", 429);
    }

    if (row.wrap_method === "webauthn_prf") {
      const ticket = verifyBackupTicket(req.headers.get("x-backup-ticket"));
      const rowCred = row.credential_id
        ? credentialIdFromBytea(row.credential_id)
        : null;
      const ok =
        ticket?.userId === session.id && (!ticket.cred || ticket.cred === rowCred);
      if (!ok) return jsonError("assertion_required", 403);
    }

    return jsonNoStore({
      id: row.id,
      status: row.status,
      account_key_epoch: row.account_key_epoch,
      payload_version: row.payload_version,
      envelope_version: row.envelope_version,
      suite: row.suite,
      wrap_method: row.wrap_method,
      credential_id: row.credential_id
        ? credentialIdFromBytea(row.credential_id)
        : null,
      kdf_salt: bytesToBase64Url(pgByteaToBytes(row.kdf_salt)),
      kdf_iterations: row.kdf_iterations,
      ciphertext: bytesToBase64Url(pgByteaToBytes(row.ciphertext)),
      iv: bytesToBase64Url(pgByteaToBytes(row.iv)),
      activated_at: row.activated_at,
      created_at: row.created_at,
    });
  } catch (e) {
    console.error("[keys/recovery GET]", e);
    return jsonError("internal", 500);
  }
}

interface PutBody {
  /** Client-generated canonical uuid — BẮT BUỘC vì backup id bind vào AAD của
   *  ciphertext (RFC005 §6.2): client phải biết id TRƯỚC khi encrypt, không
   *  thể dùng id server-generated. Server insert id này nguyên vẹn; conflict
   *  (retry nguyên trạng) được xử lý idempotent. */
  id: string;
  wrap_method: "webauthn_prf" | "passphrase";
  credential_id?: string | null; // b64url — bắt buộc với webauthn_prf
  kdf_salt: string; // b64url, 32 bytes
  kdf_iterations?: number | null; // bắt buộc với passphrase
  ciphertext: string; // b64url
  iv: string; // b64url, 12 bytes
  account_key_epoch: number;
  replaces_backup_id?: string | null;
  ticket?: string;
  /** H2 step-up: mật khẩu tài khoản — thay cho ticket (verify, không log). */
  password?: string;
}

/**
 * PUT /api/keys/recovery — tạo pending backup row v3.
 * Step-up BẮT BUỘC (mirror legacy H2 — stolen-session không ghi rác vào
 * kênh khôi phục được nữa):
 *  - webauthn_prf: backup ticket scope 'backup' của user; ticket mang cred
 *    phải khớp body.credential_id; credential phải tồn tại.
 *  - passphrase: ticket hợp lệ HOẶC password re-auth.
 * Precondition fail-closed: account_security_state phải tồn tại với epoch
 * > 0 (AIK đã publish qua shadow migration flow M1-PR6) và body.epoch phải
 * khớp epoch hiện tại — backup bọc AIK của epoch khác là ciphertext vô
 * dụng/không nhất quán.
 */
export async function PUT(req: Request) {
  try {
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const rl = await rateLimitPersistent(req, {
      key: "keys-recovery-create",
      subject: session.id,
      limit: 10,
      windowMs: 60 * 60 * 1000,
    });
    if (!rl.ok) {
      return jsonError("rate_limited", 429);
    }

    let body: PutBody;
    try {
      body = (await req.json()) as PutBody;
    } catch {
      return jsonError("invalid json", 400);
    }

    if (
      !body ||
      typeof body.id !== "string" ||
      !CANONICAL_UUID_RE.test(body.id) ||
      (body.wrap_method !== "webauthn_prf" && body.wrap_method !== "passphrase") ||
      typeof body.ciphertext !== "string" ||
      typeof body.iv !== "string" ||
      typeof body.kdf_salt !== "string" ||
      !Number.isInteger(body.account_key_epoch) ||
      body.account_key_epoch < 1
    ) {
      return jsonError("invalid body", 400);
    }

    let ciphertext: Uint8Array;
    let iv: Uint8Array;
    let salt: Uint8Array;
    try {
      ciphertext = base64UrlToBytes(body.ciphertext);
      iv = base64UrlToBytes(body.iv);
      salt = base64UrlToBytes(body.kdf_salt);
    } catch {
      return jsonError("invalid encoding", 400);
    }
    if (ciphertext.length === 0 || ciphertext.length > MAX_CIPHERTEXT_BYTES) {
      return jsonError("ciphertext size invalid", 400);
    }
    if (iv.length !== IV_BYTES) return jsonError("iv must be 12 bytes", 400);
    if (salt.length !== KDF_SALT_BYTES) {
      return jsonError("kdf_salt must be 32 bytes", 400);
    }
    if (
      body.wrap_method === "passphrase" &&
      (!Number.isInteger(body.kdf_iterations) ||
        (body.kdf_iterations as number) < KDF_ITER_MIN ||
        (body.kdf_iterations as number) > KDF_ITER_MAX)
    ) {
      return jsonError("kdf_iterations out of range", 400);
    }
    if (body.wrap_method === "webauthn_prf" && body.kdf_iterations != null) {
      return jsonError("kdf_iterations must be null for webauthn_prf", 400);
    }
    if (body.wrap_method === "webauthn_prf" && !body.credential_id) {
      return jsonError("credential_id required for webauthn_prf", 400);
    }
    if (body.wrap_method === "passphrase" && body.credential_id) {
      return jsonError("credential_id must be null for passphrase", 400);
    }

    const admin = createAdminClient();

    // H2 step-up — mọi ghi đều cần, session không đủ.
    const ticket = verifyBackupTicket(body.ticket ?? null);
    const ticketOk = ticket?.userId === session.id;

    let credBytea: string | null = null;
    if (body.wrap_method === "webauthn_prf") {
      if (!ticketOk || (ticket?.cred && ticket.cred !== body.credential_id)) {
        return jsonError("assertion_required", 403);
      }
      try {
        if (base64UrlToBytes(body.credential_id as string).length === 0) {
          throw new Error();
        }
      } catch {
        return jsonError("invalid credential_id", 400);
      }
      const cred = await getCredentialById(
        admin,
        session.id,
        body.credential_id as string,
      );
      if (!cred) return jsonError("unknown credential", 400);
      credBytea = credentialIdToBytea(body.credential_id as string);
    } else if (!ticketOk) {
      const passwordOk = await verifyAccountPassword(
        admin,
        session.id,
        typeof body.password === "string" ? body.password : "",
      );
      if (!passwordOk) return jsonError("reauth-required", 401);
    }

    // Epoch coherence — fail-closed khi chưa publish AIK.
    const state = await getAccountSecurityState(admin, session.id);
    if (!state || state.account_key_epoch < 1) {
      return jsonError("aik_not_published", 409);
    }
    if (state.account_key_epoch !== body.account_key_epoch) {
      return jsonError("epoch_mismatch", 409);
    }

    // Replacement chain — row bị thay thế phải thuộc chính user.
    if (body.replaces_backup_id) {
      const replaced = await getRecoveryBackup(
        admin,
        session.id,
        body.replaces_backup_id,
      );
      if (!replaced) return jsonError("invalid replaces_backup_id", 400);
    }

    const prior = await listRecoveryBackups(admin, session.id);
    const hadActive = prior.some((r) => r.status === "active");

    let inserted: RecoveryBackupRow;
    try {
      inserted = await insertRecoveryBackup(admin, {
        id: body.id,
        user_id: session.id,
        account_key_epoch: body.account_key_epoch,
        wrap_method: body.wrap_method,
        credential_id: credBytea,
        kdf_salt: bytesToPgBytea(salt),
        kdf_iterations:
          body.wrap_method === "passphrase"
            ? (body.kdf_iterations as number)
            : null,
        ciphertext: bytesToPgBytea(ciphertext),
        iv: bytesToPgBytea(iv),
        replaces_backup_id: body.replaces_backup_id ?? null,
      });
    } catch (e) {
      // Client-generated id → retry nguyên trạng sau network failure sẽ
      // conflict PK. Byte-identical ciphertext = cùng một backup → idempotent
      // success; khác bytes = id reuse thật → 409.
      if ((e as { code?: string }).code === "23505") {
        const existing = await getRecoveryBackup(admin, session.id, body.id);
        if (
          existing &&
          pgByteaToBytes(existing.ciphertext).join(",") === ciphertext.join(",")
        ) {
          return jsonNoStore({
            ok: true,
            id: existing.id,
            status: existing.status,
            pending_expires_at: existing.pending_expires_at,
            deduplicated: true,
          });
        }
        return jsonError("backup_id_conflict", 409);
      }
      throw e;
    }

    // Push best-effort: tạo backup mới trên tài khoản đã có active backup =
    // enroll thiết bị mới hoặc stolen-session — máy thật nên biết.
    if (hadActive) {
      void pushToUsers(admin, [session.id], {
        type: "security",
        event: "key_changed",
      });
    }

    return jsonNoStore({
      ok: true,
      id: inserted.id,
      status: inserted.status,
      pending_expires_at: inserted.pending_expires_at,
    });
  } catch (e) {
    console.error("[keys/recovery PUT]", e);
    return jsonError("internal", 500);
  }
}

/**
 * DELETE /api/keys/recovery?id=<uuid> — xoá 1 backup row (owner-scoped).
 * Step-up bắt buộc (ticket hoặc password) — stolen-session không được tước
 * dần kênh khôi phục. Không hard-block xoá row cuối: user có thể đang rotate
 * kênh; response trả remaining_active để client UX cảnh báo.
 */
export async function DELETE(req: Request) {
  try {
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    const backupId = new URL(req.url).searchParams.get("id");
    if (!backupId) return jsonError("missing id", 400);

    const rl = await rateLimitPersistent(req, {
      key: "keys-recovery-delete",
      subject: session.id,
      limit: 10,
      windowMs: 60 * 60 * 1000,
    });
    if (!rl.ok) {
      return jsonError("rate_limited", 429);
    }

    const admin = createAdminClient();

    const ticket = verifyBackupTicket(req.headers.get("x-backup-ticket"));
    if (ticket?.userId !== session.id) {
      let password = "";
      try {
        const body = (await req.json()) as { password?: string };
        password = typeof body?.password === "string" ? body.password : "";
      } catch {
        // body rỗng OK — password vắng → fail dưới đây.
      }
      const passwordOk = await verifyAccountPassword(admin, session.id, password);
      if (!passwordOk) return jsonError("ticket-required", 401);
    }

    const removed = await deleteRecoveryBackup(admin, session.id, backupId);
    if (!removed) return jsonError("no_backup", 404);

    const rest = await listRecoveryBackups(admin, session.id);
    const remainingActive = rest.filter((r) => r.status === "active").length;
    if (remainingActive === 0) {
      // Cảnh báo sớm — user vừa xoá kênh v3 cuối, nên tạo lại ngay khi có
      // thể. Legacy channels vẫn có thể tồn tại nên không block.
      void pushToUsers(admin, [session.id], {
        type: "security",
        event: "key_changed",
      });
    }

    return jsonNoStore({ ok: true, remaining_active: remainingActive });
  } catch (e) {
    console.error("[keys/recovery DELETE]", e);
    return jsonError("internal", 500);
  }
}

