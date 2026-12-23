// Server-side DB helpers cho recovery_backups v3 + account_security_state
// (service-role only — bảng đã revoke hết client roles ở 0059).
// Route handlers /api/keys/recovery gọi qua đây. Không import vào client code.

import type { SupabaseClient } from "@supabase/supabase-js";

export interface RecoveryBackupRow {
  id: string;
  user_id: string;
  account_key_epoch: number;
  payload_version: number;
  envelope_version: number;
  suite: string;
  wrap_method: "webauthn_prf" | "passphrase";
  /** bytea "\x<hex>" hoặc null (passphrase rows). */
  credential_id: string | null;
  kdf_salt: string; // bytea
  kdf_iterations: number | null;
  ciphertext: string; // bytea
  iv: string; // bytea
  status: "pending" | "active";
  replaces_backup_id: string | null;
  pending_expires_at: string | null;
  activated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AccountSecurityStateRow {
  user_id: string;
  account_key_epoch: number;
  active_aik_public_key: unknown;
  backup_schema_min: number;
  created_at: string;
  updated_at: string;
}

export async function getAccountSecurityState(
  admin: SupabaseClient,
  userId: string,
): Promise<AccountSecurityStateRow | null> {
  const { data, error } = await admin
    .from("account_security_state")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return (data as AccountSecurityStateRow | null) ?? null;
}

export async function listRecoveryBackups(
  admin: SupabaseClient,
  userId: string,
): Promise<RecoveryBackupRow[]> {
  const { data, error } = await admin
    .from("recovery_backups")
    // Single-line literal — supabase-js type-level parser không evaluate
    // được concatenated string và rơi về GenericStringError.
    .select(
      "id,user_id,account_key_epoch,payload_version,envelope_version,suite,wrap_method,credential_id,kdf_iterations,status,replaces_backup_id,pending_expires_at,activated_at,created_at,updated_at",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as RecoveryBackupRow[];
}

/** Full row gồm ciphertext — chỉ dùng cho fetch endpoint đã gate. */
export async function getRecoveryBackup(
  admin: SupabaseClient,
  userId: string,
  backupId: string,
): Promise<RecoveryBackupRow | null> {
  const { data, error } = await admin
    .from("recovery_backups")
    .select("*")
    .eq("id", backupId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return (data as RecoveryBackupRow | null) ?? null;
}

export async function insertRecoveryBackup(
  admin: SupabaseClient,
  row: {
    id: string; // client-generated — bind vào AAD trước khi encrypt
    user_id: string;
    account_key_epoch: number;
    wrap_method: "webauthn_prf" | "passphrase";
    credential_id: string | null; // bytea literal
    kdf_salt: string; // bytea literal
    kdf_iterations: number | null;
    ciphertext: string; // bytea literal
    iv: string; // bytea literal
    replaces_backup_id: string | null;
  },
): Promise<RecoveryBackupRow> {
  const { data, error } = await admin
    .from("recovery_backups")
    .insert(row)
    .select(
      "id,status,pending_expires_at,created_at,account_key_epoch,wrap_method",
    )
    .single();
  if (error) throw error;
  return data as RecoveryBackupRow;
}

export async function deleteRecoveryBackup(
  admin: SupabaseClient,
  userId: string,
  backupId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("recovery_backups")
    .delete()
    .eq("id", backupId)
    .eq("user_id", userId)
    .select("id");
  if (error) throw error;
  return (data?.length ?? 0) === 1;
}

export interface ActivateRecoveryResult {
  activated: boolean;
  already_active: boolean;
  replaced_deleted: number;
  expired_deleted: number;
}

/** Atomic activation qua RPC 0061 — pending→active + chain/cleanup trong 1 tx. */
export async function activateRecoveryBackup(
  admin: SupabaseClient,
  userId: string,
  backupId: string,
): Promise<ActivateRecoveryResult> {
  type RpcRow = ActivateRecoveryResult;
  const rpc = admin.rpc as unknown as (
    fn: "activate_recovery_backup",
    args: { p_user_id: string; p_backup_id: string },
  ) => Promise<{
    data: RpcRow[] | null;
    error: { message: string } | null;
  }>;
  const { data, error } = await rpc("activate_recovery_backup", {
    p_user_id: userId,
    p_backup_id: backupId,
  });
  if (error) throw error;
  const row = data?.[0];
  if (!row) throw new Error("activate_recovery_backup returned no row");
  return row;
}
