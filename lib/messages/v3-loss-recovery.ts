// v3 loss recovery (M3-PR6) — resend-request orchestration phía receiver.
// Implementation thật: UX (LockedBubble) → control channel → author device.
//
// Contract với UX (LockedBubble):
//   - "queued"      → yêu cầu gửi lại đã được xếp hàng (UX backoff 30s)
//   - "unavailable" → không gửi được ngay — UX toast thử lại sau.
//
// Flow: lookup cached message row → author device (sender_device_id là plaintext
// holder chắc chắn) → gửi resend_request control qua v3-control. Author xử lý
// ở processV3ControlEnvelopes: plaintext chỉ đến từ encrypted local history
// (FS — ciphertext gốc không decrypt lại được), re-encrypt copy mới cho
// requester device và upload qua msg_envelope_resend_guarded.

import { db } from "../db";
import { requestV3ResendControl } from "./v3-control";

export async function requestV3Resend(args: {
  messageId: string;
  convId: string;
}): Promise<"queued" | "unavailable"> {
  try {
    const row = await db.messages.get(args.messageId);
    // v1/v2 rows không có sender_device_id — resend chỉ áp dụng cho v3.
    if (!row || row.conv_id !== args.convId || !row.sender_device_id) {
      return "unavailable";
    }
    // owner_uid của cache row chính là account đang unlock trên device này —
    // không cần caller truyền identity riêng.
    return await requestV3ResendControl({
      me: row.owner_uid,
      convId: args.convId,
      messageId: args.messageId,
      targetDeviceId: row.sender_device_id,
      reason: "user-request",
    });
  } catch {
    return "unavailable";
  }
}
