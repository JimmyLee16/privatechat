// Server-side helpers cho crypto_devices (service-role only — bảng đã revoke
// hết client roles ở 0059). Route handlers /api/keys/devices gọi qua đây.
// Không import vào client code.

import type { SupabaseClient } from "@supabase/supabase-js";

/** M1-PR5 behind flag: mutation+list routes chỉ mở khi env bật explicit.
 *  Chưa có enforcement trong message path — flag tách rollout khỏi deploy. */
export function devicesV1Enabled(): boolean {
  return process.env.M1_DEVICES_ENABLED === "1";
}

export interface CryptoDeviceRow {
  id: string;
  user_id: string;
  device_label: string | null;
  platform: string | null;
  enrollment_method:
    | "first_bootstrap"
    | "trusted_device"
    | "backup_restore"
    | "family_assisted"
    | "legacy_migration";
  suite: string;
  agreement_public_key: unknown;
  signing_public_key: unknown;
  aik_epoch: number;
  cert_serial: number;
  cert_created_at_unix: number;
  cert_expires_at_unix: number;
  status: "active" | "revoked" | "superseded";
  last_seen_at: string | null;
  revoked_at: string | null;
  revoked_by_device_id: string | null;
  revocation_reason: string | null;
  created_at: string;
  updated_at: string;
}

export async function listCryptoDevices(
  admin: SupabaseClient,
  userId: string,
): Promise<CryptoDeviceRow[]> {
  const { data, error } = await admin
    .from("crypto_devices")
    .select(
      "id,user_id,device_label,platform,enrollment_method,suite,aik_epoch,cert_serial,cert_created_at_unix,cert_expires_at_unix,status,last_seen_at,revoked_at,revoked_by_device_id,revocation_reason,created_at,updated_at",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as CryptoDeviceRow[];
}

export interface BootstrapDeviceResult {
  device_id: string;
  account_key_epoch: number;
  already_bootstrapped: boolean;
}

/** Atomic bootstrap qua RPC 0062 — publish AIK + insert first device 1 tx. */
export async function bootstrapCryptoDevice(
  admin: SupabaseClient,
  args: {
    userId: string;
    deviceId: string;
    deviceLabel: string | null;
    platform: string | null;
    aikPublicKey: unknown;
    agreementPublicKey: unknown;
    signingPublicKey: unknown;
    certPayload: unknown;
    certSignature: string; // bytea literal
    aikEpoch: number;
    certSerial: number;
    certCreatedAtUnix: number;
    certExpiresAtUnix: number;
  },
): Promise<BootstrapDeviceResult> {
  type RpcRow = BootstrapDeviceResult;
  const rpc = admin.rpc as unknown as (
    fn: "bootstrap_crypto_device",
    args: Record<string, unknown>,
  ) => Promise<{
    data: RpcRow[] | null;
    error: { message: string } | null;
  }>;
  const { data, error } = await rpc("bootstrap_crypto_device", {
    p_user_id: args.userId,
    p_device_id: args.deviceId,
    p_device_label: args.deviceLabel,
    p_platform: args.platform,
    p_aik_public_key: args.aikPublicKey,
    p_agreement_public_key: args.agreementPublicKey,
    p_signing_public_key: args.signingPublicKey,
    p_cert_payload: args.certPayload,
    p_cert_signature: args.certSignature,
    p_aik_epoch: args.aikEpoch,
    p_cert_serial: args.certSerial,
    p_cert_created_at_unix: args.certCreatedAtUnix,
    p_cert_expires_at_unix: args.certExpiresAtUnix,
  });
  if (error) throw error;
  const row = data?.[0];
  if (!row) throw new Error("bootstrap_crypto_device returned no row");
  return row;
}

export interface RevokeDeviceResult {
  revoked: boolean;
  already_revoked: boolean;
  remaining_active: number;
}

/** Atomic revoke qua RPC 0062 — revoker validation trong cùng transaction. */
export async function revokeCryptoDevice(
  admin: SupabaseClient,
  args: {
    userId: string;
    deviceId: string;
    revokedByDeviceId: string;
    reason: string | null;
  },
): Promise<RevokeDeviceResult> {
  type RpcRow = RevokeDeviceResult;
  const rpc = admin.rpc as unknown as (
    fn: "revoke_crypto_device",
    args: Record<string, unknown>,
  ) => Promise<{
    data: RpcRow[] | null;
    error: { message: string } | null;
  }>;
  const { data, error } = await rpc("revoke_crypto_device", {
    p_user_id: args.userId,
    p_device_id: args.deviceId,
    p_revoked_by_device_id: args.revokedByDeviceId,
    p_reason: args.reason,
  });
  if (error) throw error;
  const row = data?.[0];
  if (!row) throw new Error("revoke_crypto_device returned no row");
  return row;
}
