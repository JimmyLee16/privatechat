// Server-side helpers cho v3 messaging substrate (M3-PR3). Service-role only —
// crypto_devices/account_security_state đã revoke client roles ở 0059.
// Không import vào client code.

import type { SupabaseClient } from "@supabase/supabase-js";

/** M3 internal flag — v3 surfaces chỉ mở khi env bật explicit. */
export function m3V3Enabled(): boolean {
  return process.env.M3_V3_ENABLED === "1";
}

export interface AudienceDeviceRow {
  id: string;
  user_id: string;
  suite: string;
  aik_epoch: number;
  cert_serial: number;
  certificate_payload: unknown;
  certificate_signature: string;
  status: string;
}

export interface AudienceDevicesResult {
  /** conversation_members ∪ {caller} — sorted làm việc của client module. */
  member_user_ids: string[];
  /** dad/mom cùng family với caller nếu caller là child. */
  oversight_parent_user_ids: string[];
  /** Active devices của mọi audience user — public material only. */
  devices: AudienceDeviceRow[];
  /** AIK public key + epoch per audience user (server-asserted pre-M5). */
  aik_keys: { user_id: string; account_key_epoch: number; active_aik_public_key: unknown }[];
}

/**
 * Audience device data cho v3 fan-out. Mirror đúng semantics của
 * private.pc_dest_devices_v3: audience = members ∪ caller ∪ oversight parents
 * của caller-nếu-child; devices = active only.
 *
 * Security note: endpoint này lộ public keys/metadata của audience cho caller
 * — vốn là data caller cần để encrypt. Member-check bắt buộc; oversight
 * parents của caller nhận được data vì chính caller sẽ encrypt copy cho họ.
 */
export async function getAudienceDevices(
  admin: SupabaseClient,
  callerId: string,
  conversationId: string,
): Promise<AudienceDevicesResult | null> {
  // Member check — chỉ member mới lấy được audience data.
  const { data: membership, error: memberError } = await admin
    .from("conversation_members")
    .select("user_id")
    .eq("conversation_id", conversationId);
  if (memberError) throw memberError;
  const memberIds = (membership ?? []).map((row) => row.user_id as string);
  if (!memberIds.includes(callerId)) return null;

  // Oversight parents của caller nếu caller là child (mirror SQL exactly).
  const { data: childRow } = await admin
    .from("family_members")
    .select("family_id")
    .eq("user_id", callerId)
    .eq("role", "child")
    .maybeSingle();
  let parentIds: string[] = [];
  if (childRow?.family_id) {
    const { data: parentRows, error: parentError } = await admin
      .from("family_members")
      .select("user_id")
      .eq("family_id", childRow.family_id)
      .in("role", ["dad", "mom"]);
    if (parentError) throw parentError;
    parentIds = (parentRows ?? []).map((row) => row.user_id as string);
  }

  const audience = [...new Set([...memberIds, callerId, ...parentIds])];

  const { data: devices, error: deviceError } = await admin
    .from("crypto_devices")
    .select(
      "id,user_id,suite,aik_epoch,cert_serial,certificate_payload,certificate_signature,status",
    )
    .in("user_id", audience)
    .eq("status", "active");
  if (deviceError) throw deviceError;

  const { data: aikRows, error: aikError } = await admin
    .from("account_security_state")
    .select("user_id,account_key_epoch,active_aik_public_key")
    .in("user_id", audience);
  if (aikError) throw aikError;

  return {
    member_user_ids: memberIds,
    oversight_parent_user_ids: parentIds,
    devices: (devices ?? []) as AudienceDeviceRow[],
    aik_keys: (aikRows ?? []) as AudienceDevicesResult["aik_keys"],
  };
}
