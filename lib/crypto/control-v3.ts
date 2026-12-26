// Control channel payloads — RFC 003 §14.3/§9.3 (M3-PR6). Control messages
// đi trong envelope v3 kind:"control" — encrypted, ratchet-protected như msg
// thường; server không bao giờ thấy plaintext type/content.
//
// Schema strict + versioned: unknown control type KHÔNG ĐƯỢC execute — parse
// fail-closed, caller không được best-effort interpretation. Serialize
// deterministic để mọi recipient copies cùng byte plaintext.
//
// Security notes từ RFC:
// - sender không được auto-resend plaintext quá cũ nếu deletion/disappearing
//   policy cấm — enforcement ở handler layer, schema chỉ carry type;
// - control channel không được auto-trust làm thay đổi device cert — module
//   này không có type nào cho cert operations, cố ý.

import { utf8ToBytes, bytesToUtf8 } from "./encoding";

export const CONTROL_V3_VERSION = 1;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// ---------- types ----------

export interface ControlResendRequest {
  type: "resend_request";
  /** Message id gốc cần gửi lại — lowercase uuid. */
  messageId: string;
  /** Máy đọc/debug — không phải machine enum vì forward-compat. */
  reason: string;
}

export interface ControlSessionReset {
  type: "session_reset";
  reason: string;
}

export interface ControlRatchetRefresh {
  type: "ratchet_refresh";
}

export interface ControlDeviceNotice {
  type: "device_notice";
  /** event string máy đọc — vd "device_revoked", "device_added". Handler
   *  phải treat là best-effort notice, không auto-trust cert changes. */
  event: string;
}

export type ControlV3Payload =
  | ControlResendRequest
  | ControlSessionReset
  | ControlRatchetRefresh
  | ControlDeviceNotice;

export type ControlV3ErrorCode =
  | "control-input-invalid"
  | "control-version-unsupported"
  | "control-type-unknown"
  | "control-shape-invalid";

export class ControlV3Error extends Error {
  readonly code: ControlV3ErrorCode;
  constructor(code: ControlV3ErrorCode, message: string) {
    super(message);
    this.name = "ControlV3Error";
    this.code = code;
  }
}

function fail(code: ControlV3ErrorCode, message: string): never {
  throw new ControlV3Error(code, message);
}

const MAX_REASON_LEN = 200;
const MAX_EVENT_LEN = 100;

function assertSafeString(value: unknown, field: string, maxLen: number): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maxLen ||
    /[\r\n\0]/.test(value)
  ) {
    return fail(
      "control-shape-invalid",
      `${field} phải là string 1..${maxLen} không control chars`,
    );
  }
  return value;
}

// ---------- serialize — deterministic key order, no whitespace ----------

export function serializeControlV3(payload: ControlV3Payload): Uint8Array {
  let obj: Record<string, unknown>;
  switch (payload.type) {
    case "resend_request":
      if (!UUID_RE.test(payload.messageId)) {
        return fail("control-shape-invalid", "messageId phải lowercase uuid");
      }
      assertSafeString(payload.reason, "reason", MAX_REASON_LEN);
      obj = {
        message_id: payload.messageId,
        reason: payload.reason,
        type: payload.type,
        v: CONTROL_V3_VERSION,
      };
      break;
    case "session_reset":
      assertSafeString(payload.reason, "reason", MAX_REASON_LEN);
      obj = {
        reason: payload.reason,
        type: payload.type,
        v: CONTROL_V3_VERSION,
      };
      break;
    case "ratchet_refresh":
      obj = { type: payload.type, v: CONTROL_V3_VERSION };
      break;
    case "device_notice":
      assertSafeString(payload.event, "event", MAX_EVENT_LEN);
      obj = {
        event: payload.event,
        type: payload.type,
        v: CONTROL_V3_VERSION,
      };
      break;
    default:
      return fail("control-type-unknown", "type không hỗ trợ");
  }
  // Keys đã được insert theo thứ tự sorted trong từng branch — JSON.stringify
  // giữ insertion order, verify bằng parse roundtrip ở write path callers.
  return utf8ToBytes(JSON.stringify(obj));
}

// ---------- parse — strict, unknown type fail-closed ----------

export function parseControlV3(bytes: Uint8Array): ControlV3Payload {
  let obj: unknown;
  try {
    obj = JSON.parse(bytesToUtf8(bytes));
  } catch {
    return fail("control-input-invalid", "payload không phải JSON hợp lệ");
  }
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
    return fail("control-input-invalid", "payload phải là JSON object");
  }
  const rec = obj as Record<string, unknown>;
  if (rec.v !== CONTROL_V3_VERSION) {
    return fail(
      "control-version-unsupported",
      `control version ${String(rec.v)} không hỗ trợ`,
    );
  }
  const keys = Object.keys(rec).sort();
  switch (rec.type) {
    case "resend_request": {
      if (keys.join(",") !== "message_id,reason,type,v") {
        return fail("control-shape-invalid", "resend_request keys mismatch");
      }
      const messageId = rec.message_id;
      if (typeof messageId !== "string" || !UUID_RE.test(messageId)) {
        return fail("control-shape-invalid", "message_id phải lowercase uuid");
      }
      return {
        type: "resend_request",
        messageId,
        reason: assertSafeString(rec.reason, "reason", MAX_REASON_LEN),
      };
    }
    case "session_reset": {
      if (keys.join(",") !== "reason,type,v") {
        return fail("control-shape-invalid", "session_reset keys mismatch");
      }
      return {
        type: "session_reset",
        reason: assertSafeString(rec.reason, "reason", MAX_REASON_LEN),
      };
    }
    case "ratchet_refresh": {
      if (keys.join(",") !== "type,v") {
        return fail("control-shape-invalid", "ratchet_refresh keys mismatch");
      }
      return { type: "ratchet_refresh" };
    }
    case "device_notice": {
      if (keys.join(",") !== "event,type,v") {
        return fail("control-shape-invalid", "device_notice keys mismatch");
      }
      return {
        type: "device_notice",
        event: assertSafeString(rec.event, "event", MAX_EVENT_LEN),
      };
    }
    default:
      // Unknown type KHÔNG được execute — fail-closed thay vì ignore.
      return fail(
        "control-type-unknown",
        `control type unknown: ${String(rec.type)}`,
      );
  }
}
