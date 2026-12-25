// Server-side DB helpers cho prekey RPCs (0063) — M2-PR2.
import type { SupabaseClient } from "@supabase/supabase-js";

export function prekeysV1Enabled(): boolean {
  return process.env.M2_PREKEYS_ENABLED === "1";
}

export async function uploadSignedPrekey(
  admin: SupabaseClient,
  args: {
    deviceId: string;
    spkId: string;
    publicKey: unknown;
    signature: string; // bytea literal
    serial: number;
    validFromUnix: number;
    validUntilUnix: number;
  },
): Promise<{ spk_id: string; serial: number; rotated: boolean }> {
  const { data, error } = await admin.rpc("pc_upload_signed_prekey", {
    p_device_id: args.deviceId,
    p_spk_id: args.spkId,
    p_public_key: args.publicKey,
    p_signature: args.signature,
    p_serial: args.serial,
    p_valid_from_unix: args.validFromUnix,
    p_valid_until_unix: args.validUntilUnix,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return row as { spk_id: string; serial: number; rotated: boolean };
}

export async function uploadOneTimePrekeys(
  admin: SupabaseClient,
  deviceId: string,
  prekeys: { id: string; public_key: unknown }[],
): Promise<{ uploaded: number; skipped: number }> {
  const { data, error } = await admin.rpc("pc_upload_one_time_prekeys", {
    p_device_id: deviceId,
    p_prekeys: prekeys,
    p_max_batch: 200,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return row as { uploaded: number; skipped: number };
}

export async function claimPrekeyBundle(
  admin: SupabaseClient,
  claimantId: string,
  targetDeviceId: string,
): Promise<Record<string, unknown>> {
  const { data, error } = await admin.rpc("pc_claim_prekey_bundle", {
    p_claimant: claimantId,
    p_target_device_id: targetDeviceId,
  });
  if (error) throw error;
  return data as Record<string, unknown>;
}

/** Available OPK count + active SPK metadata cho owner's replenish decisions. */
export async function getPrekeyStatus(
  admin: SupabaseClient,
  deviceId: string,
): Promise<{
  opk_available: number;
  active_spk: {
    id: string;
    serial: number;
    valid_from_unix: number;
    valid_until_unix: number;
  } | null;
}> {
  const [{ count, error: countError }, { data: spkRows, error: spkError }] =
    await Promise.all([
      admin
        .from("device_one_time_prekeys")
        .select("id", { count: "exact", head: true })
        .eq("device_id", deviceId)
        .eq("status", "available"),
      admin
        .from("device_signed_prekeys")
        .select("id,serial,valid_from_unix,valid_until_unix")
        .eq("device_id", deviceId)
        .eq("status", "active")
        .limit(1),
    ]);
  if (countError) throw countError;
  if (spkError) throw spkError;
  return {
    opk_available: count ?? 0,
    active_spk: (spkRows?.[0] as never) ?? null,
  };
}

/** Ownership check: device phải thuộc session user và còn active. */
export async function getOwnedActiveDevice(
  admin: SupabaseClient,
  userId: string,
  deviceId: string,
): Promise<{ id: string; signing_public_key: unknown } | null> {
  const { data, error } = await admin
    .from("crypto_devices")
    .select("id,signing_public_key")
    .eq("id", deviceId)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();
  if (error) throw error;
  return data as { id: string; signing_public_key: unknown } | null;
}
