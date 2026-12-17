import { createAdminClient } from "@/lib/supabase/admin";
import { jsonError, requireSessionUser } from "@/lib/keys/config";
import {
  claimNotificationEvent,
  completeNotificationEvent,
  notificationSenderName,
  parseNotificationEvent,
  payloadForVerifiedEvent,
  pushToUsersResult,
  validateNotificationEvent,
} from "@/lib/push/notify";
import { rateLimitPersistent } from "@/lib/rate-limit";

export const runtime = "nodejs";
const WORKER_ID = "route:messages-notify";

/** POST /api/messages/notify
 * message: {type:'message', conv_id, message_id, event_id}
 * call:    {type:'call', conv_id, call_id, event_id}
 * Server verify row thật, actor và targets; payload không chứa message content. */
export async function POST(req: Request) {
  try {
    const session = await requireSessionUser();
    if (!session) return jsonError("unauthorized", 401);

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return jsonError("invalid json", 400);
    }
    const missingType =
      !!body && typeof body === "object" && !Array.isArray(body) &&
      !("type" in body);
    const parsed = parseNotificationEvent(
      body,
      session.id,
      missingType ? "message" : undefined,
    );
    if (!parsed.ok) return jsonError(parsed.error, 422);

    const input = parsed.value;
    const rl = await rateLimitPersistent(req, {
      key: `msg-notify:${input.convId ?? "unknown"}`,
      subject: session.id,
      limit: 60,
      windowMs: 60_000,
    });
    if (!rl.ok) {
      return Response.json(
        { error: "Quá nhiều yêu cầu — thử lại sau giây lát" },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
      );
    }

    const admin = createAdminClient();
    const validated = await validateNotificationEvent(admin, input);
    if (!validated.ok) return jsonError(validated.error, validated.status);
    const event = validated.value;
    const claim = await claimNotificationEvent(admin, event);
    if (!claim.claimed) {
      return Response.json(
        {
          ok: true,
          duplicate: true,
          status: claim.status,
          retry_after_sec: claim.retry_after_sec,
          sent: 0,
          failed: 0,
        },
        {
          status: 200,
          headers:
            claim.retry_after_sec > 0
              ? { "Retry-After": String(claim.retry_after_sec) }
              : undefined,
        },
      );
    }

    const senderName = await notificationSenderName(admin, event.senderId);
    const result = await pushToUsersResult(
      admin,
      event.recipientIds,
      payloadForVerifiedEvent(event, senderName),
    );
    try {
      await completeNotificationEvent(
        admin,
        event.input.eventId,
        "push",
        WORKER_ID,
        result.failed > 0 ? "failed" : "sent",
        result.failed > 0 ? `push_delivery_failed count=${result.failed}` : null,
      );
    } catch {
      console.warn("[messages/notify] complete_notification_event skipped");
    }
    if (result.failed > 0 && result.sent === 0) {
      return Response.json(
        {
          ok: false,
          error: "delivery_failed",
          duplicate: false,
          sent: result.sent,
          failed: result.failed,
        },
        { status: 502 },
      );
    }
    return Response.json({ ok: true, duplicate: false, ...result });
  } catch {
    console.error("[messages/notify] request failed");
    return jsonError("internal", 500);
  }
}
