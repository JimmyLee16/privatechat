// Server-side DB helpers cho WebAuthn tables (service-role only).
// Dùng createAdminClient() — RLS deny-to-authenticated trên webauthn_* +
// user_key_backups, route handlers gọi qua đây. Không import vào client code.

import type { SupabaseClient } from "@supabase/supabase-js";
import { base64UrlToBytes, bytesToBase64Url, bytesToPgBytea, pgByteaToBytes } from "@/lib/crypto/encoding";

// TODO: replace with generated types (types/database.ts — agent A3)
export interface ChallengeRow {
  challenge: string;
  user_id: string;
  type: "registration" | "authentication";
  expires_at: string;
}

export interface WebauthnCredentialRow {
  id: string;
  user_id: string;
  /** bytea → PostgREST trả "\x<hex>"; bytes = raw credential id. */
  credential_id: string;
  /** bytea → COSE public key bytes. */
  public_key: string;
  counter: number;
  transports: string[] | null;
  device_name: string | null;
  last_used_at: string | null;
  created_at: string;
}

export interface KeyBackupRow {
  user_id: string;
  encrypted_private_key: string; // bytea "\x<hex>"
  iv: string; // bytea
  wrap_method: "webauthn_prf" | "passphrase";
  kdf_salt: string | null; // bytea
  /** bytea — credential bọc row này; PASSPHRASE_WRAP_CRED ("\x") = row passphrase. */
  credential_id: string;
  updated_at: string;
}

/** credential_id sentinel của passphrase wrap row — bytea rỗng "\x".
 *  PK (user_id, credential_id) → 1 user có N prf rows (mỗi credential 1 wrap)
 *  + tối đa 1 passphrase row. Enroll device mới không đè wrap device cũ. */
export const PASSPHRASE_WRAP_CRED = "\\x";

export const CHALLENGE_TTL_MS = 5 * 60 * 1000; // TTL 5 phút (spec)

/** L4: số challenge tối đa giữ lại per (user,type) — chặn DB bloat khi caller
 *  spam /options (mỗi call insert 1 row, chỉ cleanup hết hạn là không đủ). */
const KEEP_CHALLENGES_PER_TYPE = 5;

/** Lưu challenge row (TTL 5'). Dọn row hết hạn + challenge cũ cùng type. */
export async function saveChallenge(
  admin: SupabaseClient,
  args: { challenge: string; userId: string; type: ChallengeRow["type"] },
): Promise<void> {
  const { error } = await admin.from("webauthn_challenges").insert({
    challenge: args.challenge,
    user_id: args.userId,
    type: args.type,
    expires_at: new Date(Date.now() + CHALLENGE_TTL_MS).toISOString(),
  });
  if (error) throw error;
  // Dọn dẹp cơ hội — không await chặn response:
  //  1) L4: giữ tối đa KEEP_CHALLENGES_PER_TYPE challenge mới nhất per
  //     (user,type). Bảng không có created_at — expires_at là proxy hợp lệ
  //     (TTL cố định → expires_at ≈ thứ tự insert). Race 2 call đồng thời
  //     chỉ làm transient >N row, cleanup sau sẽ gom — đủ chặn bloat.
  //  2) Row hết hạn (mọi user — opportunistic như trước).
  void (async () => {
    try {
      const { data } = await admin
        .from("webauthn_challenges")
        .select("challenge")
        .eq("user_id", args.userId)
        .eq("type", args.type)
        .order("expires_at", { ascending: false });
      const stale = (data ?? []).slice(KEEP_CHALLENGES_PER_TYPE);
      if (stale.length) {
        await admin
          .from("webauthn_challenges")
          .delete()
          .in(
            "challenge",
            stale.map((r) => (r as { challenge: string }).challenge),
          );
      }
      await admin
        .from("webauthn_challenges")
        .delete()
        .lt("expires_at", new Date().toISOString());
    } catch (e) {
      // Best-effort cleanup — không bao giờ làm fail ceremony chính.
      console.warn("[webauthn] challenge cleanup failed:", e);
    }
  })().then(() => {});
}

/**
 * Delete-on-use, atomic: 1 DELETE với điều kiện challenge+user+type+chưa hết hạn.
 * Trả true khi đúng 1 row bị xoá → challenge hợp lệ VÀ đã tiêu thụ (single-use).
 * Dùng làm expectedChallenge callback cho @simplewebauthn/server verify*.
 */
export function consumeChallenge(
  admin: SupabaseClient,
  userId: string,
  type: ChallengeRow["type"],
) {
  return async (challenge: string): Promise<boolean> => {
    const { data, error } = await admin
      .from("webauthn_challenges")
      .delete()
      .eq("challenge", challenge)
      .eq("user_id", userId)
      .eq("type", type)
      .gt("expires_at", new Date().toISOString())
      .select("challenge");
    if (error) throw error;
    return (data?.length ?? 0) === 1;
  };
}

export function credentialIdToBytea(credentialIdB64Url: string): string {
  return bytesToPgBytea(base64UrlToBytes(credentialIdB64Url));
}

export function credentialIdFromBytea(bytea: string): string {
  return bytesToBase64Url(pgByteaToBytes(bytea));
}

export async function listCredentials(
  admin: SupabaseClient,
  userId: string,
): Promise<WebauthnCredentialRow[]> {
  const { data, error } = await admin
    .from("webauthn_credentials")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as WebauthnCredentialRow[];
}

export async function getCredentialById(
  admin: SupabaseClient,
  userId: string,
  credentialIdB64Url: string,
): Promise<WebauthnCredentialRow | null> {
  const { data, error } = await admin
    .from("webauthn_credentials")
    .select("*")
    .eq("user_id", userId)
    .eq("credential_id", credentialIdToBytea(credentialIdB64Url))
    .maybeSingle();
  if (error) throw error;
  return (data as WebauthnCredentialRow | null) ?? null;
}

export async function insertCredential(
  admin: SupabaseClient,
  row: {
    user_id: string;
    credential_id: string; // bytea literal
    public_key: string; // bytea literal (COSE)
    counter: number;
    transports: string[] | null;
    device_name: string | null;
  },
): Promise<void> {
  const { error } = await admin.from("webauthn_credentials").insert(row);
  if (error) throw error;
}

/** Persist counter bằng conditional UPDATE trong RPC; false = replay/race. */
export async function bumpCredentialCounter(
  admin: SupabaseClient,
  rowId: string,
  newCounter: number,
): Promise<boolean> {
  const { data, error } = await admin.rpc("bump_webauthn_counter", {
    p_credential_id: rowId,
    p_new_counter: newCounter,
  });
  if (error) throw error;
  return data === true;
}

export interface DeleteCredentialResult {
  removed: boolean;
  removed_backup: boolean;
  /** 0060: số recovery_backups v3 rows bọc bởi credential này bị hard-delete
   *  cùng transaction (ciphertext chết — KEK không derive lại được). */
  removed_v3_backups: number | null;
  remaining: number | null;
  remaining_backups: number | null;
  has_passphrase_backup: boolean | null;
}

/** Transaction: xoá credential + bound backup, chặn race last-channel. */
export async function deleteCredential(
  admin: SupabaseClient,
  userId: string,
  credentialIdB64Url: string,
): Promise<DeleteCredentialResult> {
  const { data, error } = await admin.rpc("delete_webauthn_credential", {
    p_user_id: userId,
    p_credential_id: credentialIdToBytea(credentialIdB64Url),
  });
  if (error) throw error;
  const result = (data as DeleteCredentialResult[] | null)?.[0];
  if (!result) throw new Error("delete_webauthn_credential returned no row");
  return result;
}

/** Mọi backup row của user (n prf + tối đa 1 passphrase). */
export async function listKeyBackups(
  admin: SupabaseClient,
  userId: string,
): Promise<KeyBackupRow[]> {
  const { data, error } = await admin
    .from("user_key_backups")
    .select("*")
    .eq("user_id", userId);
  if (error) throw error;
  return (data ?? []) as KeyBackupRow[];
}

/** Lấy đúng 1 backup row theo credential_id bytea literal ("\x…"). */
export async function getKeyBackupByCred(
  admin: SupabaseClient,
  userId: string,
  credentialIdBytea: string,
): Promise<KeyBackupRow | null> {
  const { data, error } = await admin
    .from("user_key_backups")
    .select("*")
    .eq("user_id", userId)
    .eq("credential_id", credentialIdBytea)
    .maybeSingle();
  if (error) throw error;
  return (data as KeyBackupRow | null) ?? null;
}

/** Backup row bọc bằng PRF của 1 credential cụ thể (b64url). */
export function getPrfBackup(
  admin: SupabaseClient,
  userId: string,
  credentialIdB64Url: string,
): Promise<KeyBackupRow | null> {
  return getKeyBackupByCred(
    admin,
    userId,
    credentialIdToBytea(credentialIdB64Url),
  );
}

/** Row passphrase (credential_id = sentinel). */
export function getPassphraseBackup(
  admin: SupabaseClient,
  userId: string,
): Promise<KeyBackupRow | null> {
  return getKeyBackupByCred(admin, userId, PASSPHRASE_WRAP_CRED);
}

/** Upsert theo (user_id, credential_id) — credential_id bắt buộc
 *  (prf → bytea credential; passphrase → PASSPHRASE_WRAP_CRED). */
export async function upsertKeyBackup(
  admin: SupabaseClient,
  row: {
    user_id: string;
    encrypted_private_key: string; // bytea literal
    iv: string; // bytea literal
    wrap_method: "webauthn_prf" | "passphrase";
    kdf_salt: string | null; // bytea literal
    credential_id: string; // bytea literal — KHÔNG null
  },
): Promise<void> {
  const { error } = await admin.from("user_key_backups").upsert(
    { ...row, updated_at: new Date().toISOString() },
    { onConflict: "user_id,credential_id" },
  );
  if (error) throw error;
}

/** Xoá 1 backup row theo credential_id bytea literal. */
export async function deleteKeyBackup(
  admin: SupabaseClient,
  userId: string,
  credentialIdBytea: string,
): Promise<void> {
  const { error } = await admin
    .from("user_key_backups")
    .delete()
    .eq("user_id", userId)
    .eq("credential_id", credentialIdBytea);
  if (error) throw error;
}

/** Wipe toàn bộ backups — key reset (identity mới → blob cũ vô dụng). */
export async function deleteAllKeyBackups(
  admin: SupabaseClient,
  userId: string,
): Promise<void> {
  const { error } = await admin
    .from("user_key_backups")
    .delete()
    .eq("user_id", userId);
  if (error) throw error;
}

/** Wipe toàn bộ credentials — key reset (đuổi passkey của attacker/máy mất). */
export async function deleteAllCredentials(
  admin: SupabaseClient,
  userId: string,
): Promise<void> {
  const { error } = await admin
    .from("webauthn_credentials")
    .delete()
    .eq("user_id", userId);
  if (error) throw error;
}
