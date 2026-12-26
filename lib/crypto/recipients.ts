// Recipient-device resolution cho v3 fan-out (RFC 003; M3-PR2).
//
// Mirror CHÍNH XÁC logic server trong migration 0064:
//   private.pc_dest_devices_v3     — recipient device set
//   private.pc_message_audience_canonical_v3 / fingerprint_v3  — PCAUD02
//   private.pc_dest_canonical_v3   / fingerprint_v3            — PCDEST01
//
// Client và server PHẢI đồng ý byte-exact về canonical string + fingerprint:
// RPC exact-set match reject mọi khác biệt (stale view → refetch, hoặc
// cheating upload → reject). Module pure/deterministic — không fetch, không
// DB. Data input shape mirror những gì server trả; wiring fetch thuộc M3-PR3.

import { utf8ToBytes, bytesToHex } from "./encoding";

export type RecipientDeviceStatus = "active" | "suspended" | "revoked";

export interface RecipientDeviceRow {
  deviceId: string;
  userId: string;
  status: RecipientDeviceStatus;
}

export interface RecipientResolutionInput {
  conversationId: string;
  /** Sender (owner) user id. */
  ownerId: string;
  /** Device đang gửi — bind vào PCDEST01 sender_device. */
  senderDeviceId: string;
  /** user_id rows trong conversation_members (KHÔNG cần thêm owner — module tự union). */
  memberUserIds: readonly string[];
  /**
   * dad/mom cùng family với owner KHI owner là child; rỗng nếu owner không
   * phải child hoặc không có parent. Caller fetch — module không biết family.
   */
  oversightParentUserIds: readonly string[];
  /** Candidate device rows của mọi user trong audience (có thể dư — module tự filter). */
  devices: readonly RecipientDeviceRow[];
}

export interface RecipientResolution {
  /** distinct, sorted lowercase — exact set phải khớp server. */
  recipientDeviceIds: string[];
  /** union members+parents, distinct, sorted lowercase. */
  audienceUserIds: string[];
  /** PCAUD02 canonical + fingerprint (audience binding, không device). */
  audienceCanonical: string;
  /** PCDEST01 canonical + fingerprint (device-level binding). */
  destinationCanonical: string;
  /** members/parents lists như trong PCAUD02 (debug/UI). */
  memberUserIds: string[];
  parentUserIds: string[];
}

export type RecipientsErrorCode = "recipients-input-invalid";

export class RecipientsError extends Error {
  readonly code: RecipientsErrorCode;
  constructor(code: RecipientsErrorCode, message: string) {
    super(message);
    this.name = "RecipientsError";
    this.code = code;
  }
}

function fail(code: RecipientsErrorCode, message: string): never {
  throw new RecipientsError(code, message);
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function assertUuid(value: string, field: string): void {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    return fail(
      "recipients-input-invalid",
      `${field} phải là lowercase uuid`,
    );
  }
}

/** distinct + sort byte-order. Input phải đã lowercase — SQL lower() trước khi sort. */
function distinctSortedLower(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.toLowerCase()))].sort();
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    utf8ToBytes(text) as BufferSource,
  );
  return bytesToHex(new Uint8Array(digest));
}

/** PCAUD02 canonical — mirror pc_message_audience_canonical_v3 byte-exact. */
export function buildAudienceCanonicalV3(
  conversationId: string,
  ownerId: string,
  memberUserIds: readonly string[],
  parentUserIds: readonly string[],
): string {
  assertUuid(conversationId, "conv");
  assertUuid(ownerId, "owner");
  const members = distinctSortedLower([...memberUserIds, ownerId]);
  const parents = distinctSortedLower(parentUserIds);
  for (const id of members) assertUuid(id, "member");
  for (const id of parents) assertUuid(id, "parent");
  return (
    "PCAUD02" + "\n" +
    "conv=" + conversationId.toLowerCase() + "\n" +
    "owner=" + ownerId.toLowerCase() + "\n" +
    "members=" + members.join(",") + "\n" +
    "parents=" + parents.join(",")
  );
}

/** PCDEST01 canonical — mirror pc_dest_canonical_v3 byte-exact. */
export function buildDestinationCanonicalV3(
  conversationId: string,
  senderDeviceId: string,
  recipientDeviceIds: readonly string[],
  audienceUserIds: readonly string[],
): string {
  assertUuid(conversationId, "conv");
  assertUuid(senderDeviceId, "sender_device");
  const recipients = distinctSortedLower(recipientDeviceIds);
  const audience = distinctSortedLower(audienceUserIds);
  for (const id of recipients) assertUuid(id, "recipient_device");
  for (const id of audience) assertUuid(id, "audience_user");
  return (
    "PCDEST01" + "\n" +
    "conv=" + conversationId.toLowerCase() + "\n" +
    "sender_device=" + senderDeviceId.toLowerCase() + "\n" +
    "crypto_version=3" + "\n" +
    "recipients=" + recipients.join(",") + "\n" +
    "audience_users=" + audience.join(",")
  );
}

export async function audienceFingerprintV3(canonical: string): Promise<string> {
  return sha256Hex(canonical);
}

export async function destinationFingerprintV3(canonical: string): Promise<string> {
  return sha256Hex(canonical);
}

/**
 * Resolve recipient device set — mirror pc_dest_devices_v3:
 *   audience = (conversation_members ∪ {owner}) ∪ parents-of-owner-if-child
 *   devices  = mọi device status='active' của audience users
 *
 * Bao gồm cả sender devices (own-copy) VÀ chính sender device — server
 * không loại trừ, client cũng không được loại trừ nếu không exact-set
 * match sẽ fail.
 */
export function resolveRecipientDeviceIds(
  input: RecipientResolutionInput,
): string[] {
  assertUuid(input.conversationId, "conv");
  assertUuid(input.ownerId, "owner");
  const audience = new Set(
    distinctSortedLower([...input.memberUserIds, input.ownerId]),
  );
  for (const id of distinctSortedLower(input.oversightParentUserIds)) {
    audience.add(id);
  }
  const devices = input.devices
    .filter(
      (row) =>
        row.status === "active" && audience.has(row.userId.toLowerCase()),
    )
    .map((row) => row.deviceId);
  return distinctSortedLower(devices);
}

/** Full resolution — recipient set + cả hai canonical string cho fingerprints. */
export function resolveRecipientsV3(
  input: RecipientResolutionInput,
): RecipientResolution {
  const memberUserIds = distinctSortedLower([...input.memberUserIds, input.ownerId]);
  const parentUserIds = distinctSortedLower(input.oversightParentUserIds);
  const audienceUserIds = distinctSortedLower([...memberUserIds, ...parentUserIds]);
  const recipientDeviceIds = resolveRecipientDeviceIds(input);
  const audienceCanonical = buildAudienceCanonicalV3(
    input.conversationId,
    input.ownerId,
    input.memberUserIds,
    input.oversightParentUserIds,
  );
  const destinationCanonical = buildDestinationCanonicalV3(
    input.conversationId,
    input.senderDeviceId,
    recipientDeviceIds,
    audienceUserIds,
  );
  return {
    recipientDeviceIds,
    audienceUserIds,
    audienceCanonical,
    destinationCanonical,
    memberUserIds,
    parentUserIds,
  };
}
