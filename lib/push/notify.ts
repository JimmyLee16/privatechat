// Server-only — notification event verification, durable dedupe and push fan-out.

import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";
import {
  buildPushPayload,
  sanitizeSenderName,
  sendPush,
  type PushPayload,
  type PushSendResult,
  type PushTarget,
} from "@/lib/push/send";

type Admin = SupabaseClient;

const UUID_RE = /^[\da-f]{8}-[\da-f]{4}-[1-5][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const EVENT_ID_RE = /^[A-Za-z0-9._:-]{8,120}$/;
const MAX_RECIPIENTS = 100;
const WEBHOOK_SKEW_SEC = 300;

export type NotificationEventType =
  | "message"
  | "call"
  | "missed_call"
  | "request"
  | "report";

export interface NotificationEventInput {
  eventId: string;
  actorId: string;
  type: NotificationEventType;
  convId?: string;
  messageId?: string;
  callId?: string;
  requestId?: string;
  reportId?: string;
}

export type ParsedNotificationEvent =
  | { ok: true; value: NotificationEventInput }
  | { ok: false; error: string };

export interface VerifiedNotificationEvent {
  input: NotificationEventInput;
  resourceId: string;
  recipientIds: string[];
  senderId?: string;
  childId?: string;
}

export type ValidatedNotificationEvent =
  | { ok: true; value: VerifiedNotificationEvent }
  | { ok: false; status: number; error: string };

export function isValidEventId(value: unknown): value is string {
  return typeof value === "string" && EVENT_ID_RE.test(value);
}

/** Parse/validate phần không phụ thuộc DB. actorOverride là UID từ session —
 * body không thể impersonate actor trên authenticated routes. */
export function parseNotificationEvent(
  body: unknown,
  actorOverride?: string,
  defaultType?: NotificationEventType,
): ParsedNotificationEvent {
  if (!body || typeof body !== "object" || Array.isArray(body))
    return { ok: false, error: "invalid_event" };
  const value = body as Record<string, unknown>;
  const type = defaultType ?? value.type;
  if (
    type !== "message" &&
    type !== "call" &&
    type !== "missed_call" &&
    type !== "request" &&
    type !== "report"
  ) {
    return { ok: false, error: "invalid_event_type" };
  }
  const eventId = value.event_id;
  const actorId = actorOverride ?? value.actor_id;
  if (!isValidEventId(eventId)) return { ok: false, error: "invalid_event_id" };
  if (typeof actorId !== "string" || !UUID_RE.test(actorId))
    return { ok: false, error: "invalid_actor_id" };

  const optionalUuid = (field: string) => {
    const item = value[field];
    return typeof item === "string" && UUID_RE.test(item) ? item : undefined;
  };
  const convId = optionalUuid("conv_id") ?? optionalUuid("conversation_id");
  const messageId = optionalUuid("message_id");
  const callId = optionalUuid("call_id");
  const requestId = optionalUuid("request_id");
  const reportId = optionalUuid("report_id");

  if ((type === "message" || type === "call" || type === "missed_call" || type === "request") && !convId)
    return { ok: false, error: "invalid_conv_id" };
  if (type === "message" && !messageId)
    return { ok: false, error: "invalid_message_id" };
  if ((type === "call" || type === "missed_call") && !callId)
    return { ok: false, error: "invalid_call_id" };
  if (type === "request" && !requestId)
    return { ok: false, error: "invalid_request_id" };
  if (type === "report" && !reportId)
    return { ok: false, error: "invalid_report_id" };

  return {
    ok: true,
    value: {
      eventId,
      actorId,
      type,
      convId,
      messageId,
      callId,
      requestId,
      reportId,
    },
  };
}

/** Signature v1 = HMAC-SHA256(secret, `${timestamp}.${eventId}.${rawBody}`).
 * rawBody là chuỗi request chưa parse/re-serialize. Timestamp là Unix seconds. */
export function createWebhookSignature(
  secret: string,
  timestamp: string,
  eventId: string,
  rawBody: string,
): string {
  return `sha256=${createHmac("sha256", secret)
    .update(`${timestamp}.${eventId}.${rawBody}`, "utf8")
    .digest("hex")}`;
}

export function verifyWebhookSignature(
  rawBody: string,
  headers: Headers,
  secret: string,
  nowMs = Date.now(),
): { ok: true; eventId: string } | { ok: false; error: string } {
  if (secret.length < 32) return { ok: false, error: "webhook_auth_failed" };
  const timestamp = headers.get("x-timestamp")?.trim() ?? "";
  const eventId = headers.get("x-event-id")?.trim() ?? "";
  const signature = headers.get("x-signature")?.trim() ?? "";
  if (!/^\d{1,16}$/.test(timestamp) || !isValidEventId(eventId))
    return { ok: false, error: "webhook_auth_failed" };
  const timestampSec = Number(timestamp);
  if (
    !Number.isSafeInteger(timestampSec) ||
    Math.abs(Math.floor(nowMs / 1000) - timestampSec) > WEBHOOK_SKEW_SEC
  ) {
    return { ok: false, error: "webhook_timestamp_expired" };
  }
  const match = /^sha256=([\da-f]{64})$/i.exec(signature);
  if (!match) return { ok: false, error: "webhook_auth_failed" };
  const expected = createWebhookSignature(secret, timestamp, eventId, rawBody);
  const gotBuffer = Buffer.from(match[1], "utf8");
  const expectedBuffer = Buffer.from(expected.slice(7), "utf8");
  if (!timingSafeEqual(gotBuffer, expectedBuffer))
    return { ok: false, error: "webhook_auth_failed" };
  return { ok: true, eventId };
}

/** Trạng thái delivery của một notification event (0055). */
export type NotificationDeliveryStatus = "pending" | "sent" | "failed" | "dead";

/** Row notification_dedupe theo 0055 (lease-based delivery state). */
export type NotificationDedupeRow =
  Database["public"]["Tables"]["notification_dedupe"]["Row"];

/** Kết quả claim_notification_event (0055): table(claimed, status, retry_after_sec). */
export interface NotificationClaimResult {
  claimed: boolean;
  status: string;
  retry_after_sec: number;
}

export type NotificationDeliveryOutcome = "sent" | "failed";

// Hằng số khớp 0055 complete_notification_event: backoff min(300, 30*2^attempts),
// attempts >= 6 → dead, attempts >= 4 → alert.
export const NOTIFICATION_BACKOFF_BASE_SEC = 30;
export const NOTIFICATION_BACKOFF_CAP_SEC = 300;
export const NOTIFICATION_DEAD_ATTEMPTS = 6;
export const NOTIFICATION_HIGH_ATTEMPTS = 4;

/** Backoff giây cho lần retry sau khi failed — phải khớp công thức trong 0055. */
export function notificationBackoffSec(attempts: number): number {
  const safe = Number.isFinite(attempts) ? Math.max(0, Math.floor(attempts)) : 0;
  return Math.min(
    NOTIFICATION_BACKOFF_CAP_SEC,
    NOTIFICATION_BACKOFF_BASE_SEC * 2 ** Math.min(safe, 9),
  );
}

/** Terminal = worker không retry nữa; row rời queue (partial index của 0055). */
export function isTerminalNotificationStatus(status: string): boolean {
  return status === "sent" || status === "dead";
}

/** Atomic insert-or-ignore trong 0049 + delivery state 0055; event ID bị khóa với
 *  kind/actor/resource, replay cùng channel trả claimed=false + status hiện tại. */
export async function claimNotificationEvent(
  admin: Admin,
  event: VerifiedNotificationEvent,
  channel: "push" | "email" = "push",
  payload?: Record<string, Json> | null,
): Promise<NotificationClaimResult> {
  const rpc = admin.rpc as unknown as (
    fn: "claim_notification_event",
    args: {
      p_event_id: string;
      p_kind: string;
      p_actor_id: string;
      p_resource_id: string;
      p_payload?: Record<string, Json> | null;
    },
  ) => Promise<{
    data: NotificationClaimResult | null;
    error: { message: string } | null;
  }>;
  const { data, error } = await rpc("claim_notification_event", {
    // Cùng event có thể fan-out push + email; replay vẫn single-shot per channel.
    p_event_id: `${channel}:${event.input.eventId}`,
    p_kind: event.input.type,
    p_actor_id: event.input.actorId,
    p_resource_id: event.resourceId,
    ...(payload !== undefined ? { p_payload: payload } : {}),
  });
  if (error) throw new Error(`claim_notification_event_failed: ${error.message}`);
  if (!data) throw new Error("claim_notification_event_failed: empty result");
  return {
    claimed: data.claimed,
    status: data.status,
    retry_after_sec: data.retry_after_sec,
  };
}

/** Worker nhận batch row due (pending/failed, lease hết hạn) với SKIP LOCKED — 0055. */
export async function nextDueNotificationEvents(
  admin: Admin,
  worker: string,
  limit = 20,
): Promise<NotificationDedupeRow[]> {
  const rpc = admin.rpc as unknown as (
    fn: "next_due_notification_events",
    args: { p_worker: string; p_limit?: number },
  ) => Promise<{
    data: NotificationDedupeRow[] | null;
    error: { message: string } | null;
  }>;
  const { data, error } = await rpc("next_due_notification_events", {
    p_worker: worker,
    p_limit: limit,
  });
  if (error) throw new Error(`next_due_notification_events_failed: ${error.message}`);
  return data ?? [];
}

/** Worker báo kết quả bằng lease còn hạn: sent (terminal) hoặc failed (+backoff,
 *  dead khi attempts >= 6). Lỗi RPC ném ra cho caller xử lý — 0055. */
export async function completeNotificationEvent(
  admin: Admin,
  eventId: string,
  channel: string,
  worker: string,
  outcome: NotificationDeliveryOutcome,
  error?: string | null,
): Promise<NotificationDedupeRow> {
  const rpc = admin.rpc as unknown as (
    fn: "complete_notification_event",
    args: {
      p_event_id: string;
      p_worker: string;
      p_outcome: NotificationDeliveryOutcome;
      p_error?: string | null;
    },
  ) => Promise<{
    data: NotificationDedupeRow | null;
    error: { message: string } | null;
  }>;
  const { data, error: rpcError } = await rpc("complete_notification_event", {
    p_event_id: `${channel}:${eventId}`,
    p_worker: worker,
    p_outcome: outcome,
    p_error: error ?? null,
  });
  if (rpcError)
    throw new Error(`complete_notification_event_failed: ${rpcError.message}`);
  if (!data) throw new Error("complete_notification_event_failed: empty result");
  return data;
}

interface NotifyPrefs {
  message?: boolean;
  call?: boolean;
  request?: boolean;
  security?: boolean;
  family_join?: boolean;
  show_sender_name?: boolean;
}

function prefOn(prefs: NotifyPrefs | null, key: keyof NotifyPrefs): boolean {
  return prefs?.[key] !== false;
}

export interface QuietControl {
  quiet_hours_enabled: boolean;
  quiet_from: string | null;
  quiet_to: string | null;
  quiet_timezone: string;
  quiet_days: number[] | null;
}

/** Pure quiet-hours check, dùng cùng semantics ISO weekday Sun=0 của DB. */
export function isQuietHoursActive(control: QuietControl, at = new Date()): boolean {
  if (!control.quiet_hours_enabled || !control.quiet_from || !control.quiet_to)
    return false;
  try {
    const timeZone = control.quiet_timezone || "Asia/Ho_Chi_Minh";
    const parts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
      hourCycle: "h23",
      timeZone,
    }).formatToParts(at);
    const get = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((part) => part.type === type)?.value;
    const hour = Number(get("hour"));
    const minute = Number(get("minute"));
    const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
      get("weekday") ?? "",
    );
    if (control.quiet_days && !control.quiet_days.includes(weekday)) return false;
    const parseTime = (value: string) => {
      const match = /^(\d{2}):(\d{2})/.exec(value);
      if (!match) return null;
      const h = Number(match[1]);
      const m = Number(match[2]);
      return h <= 23 && m <= 59 ? h * 60 + m : null;
    };
    const from = parseTime(control.quiet_from);
    const to = parseTime(control.quiet_to);
    if (from === null || to === null || !Number.isFinite(hour + minute)) return false;
    const now = hour * 60 + minute;
    return from <= to ? now >= from && now <= to : now >= from || now <= to;
  } catch {
    return false;
  }
}

async function quietBlockedIds(admin: Admin, userIds: string[]): Promise<Set<string>> {
  const blocked = new Set<string>();
  if (!userIds.length) return blocked;
  const { data } = await admin
    .from("child_controls")
    .select(
      "child_id, quiet_hours_enabled, quiet_from, quiet_to, quiet_timezone, quiet_days",
    )
    .in("child_id", userIds)
    .eq("quiet_hours_enabled", true);
  for (const row of (data ?? []) as (QuietControl & { child_id: string })[]) {
    if (isQuietHoursActive(row)) blocked.add(row.child_id);
  }
  return blocked;
}

async function parentIdsOf(admin: Admin, childId: string): Promise<string[]> {
  const { data: childRows } = await admin
    .from("family_members")
    .select("family_id")
    .eq("user_id", childId)
    .eq("role", "child");
  const familyIds = (childRows ?? []).map((row) => row.family_id);
  if (!familyIds.length) return [];
  const { data: parentRows } = await admin
    .from("family_members")
    .select("user_id")
    .in("family_id", familyIds)
    .in("role", ["dad", "mom"]);
  return [...new Set((parentRows ?? []).map((row) => row.user_id))];
}

function invalidEvent(status: number, error: string): ValidatedNotificationEvent {
  return { ok: false, status, error };
}

/** Verify row thật + actor + target. Không nhận target user_ids từ client/webhook. */
export async function validateNotificationEvent(
  admin: Admin,
  input: NotificationEventInput,
): Promise<ValidatedNotificationEvent> {
  if (input.type === "message") {
    const { data: message } = await admin
      .from("messages")
      .select("id, conversation_id, sender_id, deleted_at, expires_at")
      .eq("id", input.messageId ?? "")
      .maybeSingle();
    if (!message) return invalidEvent(404, "message_not_found");
    if (
      message.conversation_id !== input.convId ||
      message.sender_id !== input.actorId
    ) {
      return invalidEvent(403, "message_actor_mismatch");
    }
    if (
      message.deleted_at ||
      (message.expires_at && new Date(message.expires_at).getTime() <= Date.now())
    ) {
      return invalidEvent(409, "message_not_active");
    }
    const { data: actorMember } = await admin
      .from("conversation_members")
      .select("user_id")
      .eq("conversation_id", input.convId ?? "")
      .eq("user_id", input.actorId)
      .maybeSingle();
    if (!actorMember) return invalidEvent(403, "message_actor_not_member");
    const { data: members } = await admin
      .from("conversation_members")
      .select("user_id, muted")
      .eq("conversation_id", input.convId ?? "");
    const recipientIds = (members ?? [])
      .filter((member) => member.user_id !== input.actorId && !member.muted)
      .map((member) => member.user_id);
    return {
      ok: true,
      value: {
        input,
        resourceId: message.id,
        recipientIds,
        senderId: input.actorId,
      },
    };
  }

  if (input.type === "call" || input.type === "missed_call") {
    const { data: call } = await admin
      .from("call_logs")
      .select("id, conversation_id, caller_id, callee_id, status")
      .eq("id", input.callId ?? "")
      .maybeSingle();
    if (!call) return invalidEvent(404, "call_not_found");
    const expectedStatus = input.type === "call" ? "ringing" : "missed";
    if (call.status !== expectedStatus)
      return invalidEvent(409, "call_not_in_required_state");
    if (call.conversation_id !== input.convId || call.caller_id !== input.actorId)
      return invalidEvent(403, "call_actor_mismatch");
    const { data: conversation } = await admin
      .from("conversations")
      .select("type, approval_pending")
      .eq("id", input.convId ?? "")
      .maybeSingle();
    if (
      !conversation ||
      conversation.type !== "dm" ||
      conversation.approval_pending !== false
    ) {
      return invalidEvent(409, "call_conversation_not_callable");
    }
    const { data: members } = await admin
      .from("conversation_members")
      .select("user_id, muted")
      .eq("conversation_id", input.convId ?? "")
      .in("user_id", [input.actorId, call.callee_id]);
    const caller = (members ?? []).find((member) => member.user_id === input.actorId);
    const callee = (members ?? []).find((member) => member.user_id === call.callee_id);
    if (!caller || !callee || input.actorId === call.callee_id)
      return invalidEvent(403, "call_membership_mismatch");
    const { data: controls } = await admin
      .from("child_controls")
      .select("child_id, calls_enabled")
      .in("child_id", [input.actorId, call.callee_id]);
    if ((controls ?? []).some((control) => control.calls_enabled === false))
      return invalidEvent(403, "calls_disabled");
    return {
      ok: true,
      value: {
        input,
        resourceId: call.id,
        recipientIds: callee.muted ? [] : [call.callee_id],
        senderId: call.caller_id,
      },
    };
  }

  if (input.type === "request") {
    const { data: request } = await admin
      .from("contact_requests")
      .select("id, child_id, contact_id, conversation_id, status")
      .eq("id", input.requestId ?? "")
      .maybeSingle();
    if (!request) return invalidEvent(404, "request_not_found");
    if (request.status !== "pending")
      return invalidEvent(409, "request_not_pending");
    if (request.conversation_id !== input.convId)
      return invalidEvent(403, "request_conversation_mismatch");
    if (request.child_id !== input.actorId && request.contact_id !== input.actorId)
      return invalidEvent(403, "request_actor_mismatch");
    return {
      ok: true,
      value: {
        input,
        resourceId: request.id,
        recipientIds: await parentIdsOf(admin, request.child_id),
        senderId: input.actorId,
        childId: request.child_id,
      },
    };
  }

  const { data: report } = await admin
    .from("user_reports")
    .select("id, reporter_id, target_id, status")
    .eq("id", input.reportId ?? "")
    .maybeSingle();
  if (!report) return invalidEvent(404, "report_not_found");
  if (report.reporter_id !== input.actorId)
    return invalidEvent(403, "report_actor_mismatch");
  if (report.status !== "new") return invalidEvent(409, "report_not_new");
  const { data: child } = await admin
    .from("family_members")
    .select("user_id")
    .eq("user_id", report.reporter_id)
    .eq("role", "child")
    .maybeSingle();
  return {
    ok: true,
    value: {
      input,
      resourceId: report.id,
      recipientIds: child ? await parentIdsOf(admin, report.reporter_id) : [],
      senderId: report.reporter_id,
      childId: child ? report.reporter_id : undefined,
    },
  };
}

export function payloadForVerifiedEvent(
  event: VerifiedNotificationEvent,
  senderName?: string,
): PushPayload {
  const input = event.input;
  if (input.type === "request") return buildPushPayload({ type: "request" });
  if (input.type === "report") return buildPushPayload({ type: "security" });
  return buildPushPayload({
    type: input.type === "message" ? "message" : "call",
    conv_id: input.convId,
    call_id: input.callId,
    sender_name: senderName,
  });
}

export async function notificationSenderName(
  admin: Admin,
  userId: string | undefined,
): Promise<string> {
  if (!userId) return "Ai đó";
  const { data } = await admin
    .from("profiles")
    .select("display_name, username")
    .eq("id", userId)
    .maybeSingle();
  return sanitizeSenderName(data?.display_name ?? data?.username) ?? "Ai đó";
}

/** Detailed variant cho webhook response; wrapper pushToUsers giữ Promise<void>. */
export async function pushToUsersResult(
  admin: Admin,
  userIds: string[],
  payload: PushPayload,
): Promise<PushSendResult> {
  try {
    const recipients = [...new Set(userIds)].slice(0, MAX_RECIPIENTS);
    if (!recipients.length) return { sent: 0, failed: 0, expired: [] };
    const [{ data: subs }, { data: prefRows }, quietBlocked] = await Promise.all([
      admin
        .from("push_subscriptions")
        .select("endpoint, p256dh, auth, user_id")
        .in("user_id", recipients)
        .limit(1000),
      admin.from("profiles").select("id, notify_prefs").in("id", recipients),
      payload.type === "message" || payload.type === "call"
        ? quietBlockedIds(admin, recipients)
        : Promise.resolve(new Set<string>()),
    ]);
    const rows = (subs ?? []) as (PushTarget & { user_id: string })[];
    if (!rows.length) return { sent: 0, failed: 0, expired: [] };

    const prefs = new Map<string, NotifyPrefs | null>();
    for (const row of (prefRows ?? []) as {
      id: string;
      notify_prefs: NotifyPrefs | null;
    }[]) {
      prefs.set(row.id, row.notify_prefs ?? null);
    }

    const withName: PushTarget[] = [];
    const noName: PushTarget[] = [];
    for (const sub of rows) {
      if (quietBlocked.has(sub.user_id)) continue;
      const pref = prefs.get(sub.user_id) ?? null;
      if (!prefOn(pref, payload.type)) continue;
      (prefOn(pref, "show_sender_name") ? withName : noName).push(sub);
    }
    if (!withName.length && !noName.length) return { sent: 0, failed: 0, expired: [] };

    const stripped: PushPayload = { ...payload, sender_name: undefined };
    const results = await Promise.all([
      withName.length ? sendPush(withName, payload) : null,
      noName.length ? sendPush(noName, stripped) : null,
    ]);
    const result = results.reduce<PushSendResult>(
      (total, item) => ({
        sent: total.sent + (item?.sent ?? 0),
        failed: total.failed + (item?.failed ?? 0),
        expired: [...total.expired, ...(item?.expired ?? [])],
      }),
      { sent: 0, failed: 0, expired: [] },
    );
    result.expired = [...new Set(result.expired)];
    if (result.expired.length) {
      await admin.from("push_subscriptions").delete().in("endpoint", result.expired);
    }
    const attempted = [...withName, ...noName]
      .map((target) => target.endpoint)
      .filter((endpoint) => !result.expired.includes(endpoint));
    if (attempted.length) {
      await admin
        .from("push_subscriptions")
        .update({ last_used_at: new Date().toISOString() })
        .in("endpoint", attempted);
    }
    return result;
  } catch {
    // Best-effort, không lộ endpoint/payload/provider error vào logs.
    console.warn("[push/notify] delivery unavailable");
    return { sent: 0, failed: 0, expired: [] };
  }
}

/** Signature cũ được giữ cho family/key lanes; lỗi delivery không throw. */
export async function pushToUsers(
  admin: SupabaseClient,
  userIds: string[],
  payload: PushPayload,
): Promise<void> {
  await pushToUsersResult(admin, userIds, payload);
}

/** Push ping tới mọi parent cùng family với childId — signature giữ nguyên. */
export async function pushToParentsOf(
  admin: SupabaseClient,
  childId: string,
  payload: PushPayload,
): Promise<void> {
  await pushToUsers(admin, await parentIdsOf(admin, childId), payload);
}
