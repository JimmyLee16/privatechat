// C8 TOFU identity pinning. Public JWK/fingerprint là dữ liệu public và được
// persist theo account trong Dexie; private key/plaintext message không vào đây.

import {
  db,
  type PeerKeyPinRow,
} from "@/lib/db";
import {
  importPublicKeyJwk,
  publicKeyFingerprint,
  samePublicKey,
  type IdentityPublicJwk,
} from "./identity";
import { useUnlockStore } from "@/lib/stores/unlock";

export class PeerKeyChangedError extends Error {
  readonly code = "peer_key_changed";
  constructor(readonly peerId: string) {
    super(
      "Khoá danh tính của người nhận đã đổi. Mở Thông tin › Mã bảo mật để xác minh trước khi gửi hoặc chia sẻ lịch sử.",
    );
    this.name = "PeerKeyChangedError";
  }
}

export class PeerHistoryApprovalRequiredError extends Error {
  readonly code = "peer_history_approval_required";
  constructor(readonly peerId: string) {
    super("Cần xác minh khoá và duyệt chia sẻ lịch sử cho người này");
    this.name = "PeerHistoryApprovalRequiredError";
  }
}

export function peerPinStorageKey(ownerUid: string, peerId: string): string {
  return `${ownerUid.length}:${ownerUid}${peerId}`;
}

/** Reducer thuần — test TOFU/churn không cần IndexedDB. */
export function reducePeerKeyPin(args: {
  existing: PeerKeyPinRow | null;
  ownerUid: string;
  peerId: string;
  publicKey: IdentityPublicJwk;
  fingerprint: string;
  now?: number;
}): PeerKeyPinRow {
  const now = args.now ?? Date.now();
  const { existing } = args;
  if (!existing) {
    return {
      key: peerPinStorageKey(args.ownerUid, args.peerId),
      owner_uid: args.ownerUid,
      peer_id: args.peerId,
      public_key: args.publicKey,
      fingerprint: args.fingerprint,
      previous_fingerprint: null,
      status: "unverified",
      first_seen_at: now,
      last_seen_at: now,
      verified_at: null,
      history_approved_at: null,
      history_approved_convs: [],
      history_requested_convs: [],
    };
  }
  if (samePublicKey(existing.public_key, args.publicKey)) {
    return { ...existing, last_seen_at: now };
  }
  // Một key đang ở trạng thái changed không được churn/rollback tự mở khoá.
  // Giữ candidate đầu tiên cho tới khi user xác minh tường minh.
  if (existing.status === "changed") {
    return { ...existing, last_seen_at: now };
  }
  return {
    ...existing,
    public_key: args.publicKey,
    fingerprint: args.fingerprint,
    previous_fingerprint: existing.fingerprint,
    status: "changed",
    last_seen_at: now,
    verified_at: null,
    history_approved_at: null,
    history_approved_convs: [],
  };
}

export function canSendWithPeerPin(pin: PeerKeyPinRow | null): boolean {
  // first-seen unverified là TOFU hợp lệ; chỉ changed mới chặn.
  return pin !== null && pin.status !== "changed";
}

export function canBackfillWithPeerPin(
  pin: PeerKeyPinRow | null,
  convId: string,
): boolean {
  return (
    pin !== null &&
    pin.status === "verified" &&
    pin.history_approved_convs.includes(convId)
  );
}

export function verifyPeerPinRecord(
  pin: PeerKeyPinRow,
  expectedFingerprint: string,
  now = Date.now(),
): PeerKeyPinRow {
  // Chống TOCTOU: user chỉ xác minh đúng fingerprint vừa đối chiếu trên UI.
  if (!expectedFingerprint || pin.fingerprint !== expectedFingerprint) {
    throw new PeerKeyChangedError(pin.peer_id);
  }
  return { ...pin, status: "verified", verified_at: now, last_seen_at: now };
}

export function approvePeerHistoryRecord(
  pin: PeerKeyPinRow,
  convId: string,
  now = Date.now(),
): PeerKeyPinRow {
  if (pin.status !== "verified") {
    throw new PeerHistoryApprovalRequiredError(pin.peer_id);
  }
  return {
    ...pin,
    history_approved_at: now,
    history_approved_convs: pin.history_approved_convs.includes(convId)
      ? pin.history_approved_convs
      : [...pin.history_approved_convs, convId],
    last_seen_at: now,
  };
}

export function assertPeerSendTrusted(pin: PeerKeyPinRow): void {
  if (!canSendWithPeerPin(pin)) throw new PeerKeyChangedError(pin.peer_id);
}

function requireIDB(): void {
  if (typeof indexedDB === "undefined") {
    throw new Error("peer_pin_unavailable");
  }
}

function notifyTrustChanged(): void {
  useUnlockStore.getState().notePeerTrustChange();
}

/** Quan sát + ghim key. Không throw ở changed để UI vẫn đọc được candidate;
 *  đường encrypt phải gọi assertPeerSendTrusted sau helper này. */
export async function observePeerPublicKey(
  ownerUid: string,
  peerId: string,
  publicKey: IdentityPublicJwk,
): Promise<PeerKeyPinRow> {
  requireIDB();
  if (!ownerUid || !peerId || ownerUid === peerId) {
    throw new Error("peer_pin_scope_invalid");
  }
  // Validate curve/point trước khi ghim hoặc đưa vào ECDH.
  await importPublicKeyJwk(publicKey);
  const fingerprint = await publicKeyFingerprint(publicKey);
  let result: PeerKeyPinRow | null = null;
  let trustChanged = false;
  await db.transaction("rw", db.peer_key_pins, async () => {
    const key = peerPinStorageKey(ownerUid, peerId);
    const existing = (await db.peer_key_pins.get(key)) ?? null;
    const next = reducePeerKeyPin({
      existing,
      ownerUid,
      peerId,
      publicKey,
      fingerprint,
    });
    result = next;
    trustChanged =
      !existing ||
      existing.status !== next.status ||
      existing.fingerprint !== next.fingerprint;
    await db.peer_key_pins.put(next);
  });
  if (!result) throw new Error("peer_pin_write_failed");
  if (trustChanged) notifyTrustChanged();
  return result;
}

export async function getPeerKeyPin(
  ownerUid: string,
  peerId: string,
): Promise<PeerKeyPinRow | null> {
  if (typeof indexedDB === "undefined" || !ownerUid || !peerId) return null;
  return (await db.peer_key_pins.get(peerPinStorageKey(ownerUid, peerId))) ?? null;
}

export async function verifyPeerKey(
  ownerUid: string,
  peerId: string,
  expectedFingerprint: string,
): Promise<PeerKeyPinRow> {
  requireIDB();
  let result: PeerKeyPinRow | null = null;
  await db.transaction("rw", db.peer_key_pins, async () => {
    const pin = await db.peer_key_pins.get(peerPinStorageKey(ownerUid, peerId));
    if (!pin) throw new PeerKeyChangedError(peerId);
    result = verifyPeerPinRecord(pin, expectedFingerprint);
    await db.peer_key_pins.put(result);
  });
  if (!result) throw new PeerKeyChangedError(peerId);
  notifyTrustChanged();
  return result;
}

export async function approvePeerHistory(
  ownerUid: string,
  peerId: string,
  convId: string,
): Promise<PeerKeyPinRow> {
  requireIDB();
  let result: PeerKeyPinRow | null = null;
  await db.transaction("rw", db.peer_key_pins, async () => {
    const pin = await db.peer_key_pins.get(peerPinStorageKey(ownerUid, peerId));
    if (!pin) throw new PeerHistoryApprovalRequiredError(peerId);
    result = approvePeerHistoryRecord(pin, convId);
    await db.peer_key_pins.put(result);
  });
  if (!result) throw new PeerHistoryApprovalRequiredError(peerId);
  notifyTrustChanged();
  return result;
}

/** Đánh dấu nhu cầu duyệt history của cả parent (không nằm member list). */
export async function requestPeerHistory(
  ownerUid: string,
  peerId: string,
  convId: string,
): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  let changed = false;
  await db.transaction("rw", db.peer_key_pins, async () => {
    const pin = await db.peer_key_pins.get(peerPinStorageKey(ownerUid, peerId));
    if (!pin || canBackfillWithPeerPin(pin, convId)) return;
    if (pin.history_requested_convs.includes(convId)) return;
    await db.peer_key_pins.update(pin.key, {
      history_requested_convs: [...pin.history_requested_convs, convId],
    });
    changed = true;
  });
  if (changed) notifyTrustChanged();
}

export async function listPendingHistoryApprovals(
  ownerUid: string,
  convId: string,
): Promise<PeerKeyPinRow[]> {
  if (typeof indexedDB === "undefined" || !ownerUid) return [];
  return db.peer_key_pins
    .filter(
      (pin) =>
        pin.owner_uid === ownerUid &&
        pin.history_requested_convs.includes(convId) &&
        !canBackfillWithPeerPin(pin, convId),
    )
    .toArray();
}
