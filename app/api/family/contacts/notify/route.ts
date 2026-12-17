import { createAdminClient } from "@/lib/supabase/admin";
import { jsonError, requireSessionUser } from "@/lib/keys/config";
import {
  claimNotificationEvent,
  completeNotificationEvent,
  parseNotificationEvent,
  payloadForVerifiedEvent,
  pushToUsersResult,
  validateNotificationEvent,
} from "@/lib/push/notify";
import { rateLimitPersistent } from "@/lib/rate-limit";

export const runtime = "nodejs";
const WORKER_ID = "route:contacts-notify";

/** POST /api/family/contacts/notify
 * Body {conversation_id|conv_id, request_id, event_id}. Chỉ một request pending
 * thật được notify; recipients là parents của đúng child trong row. */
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
    const parsed = parseNotificationEvent(body, session.id, "request");
    if (!parsed.ok) return jsonError(parsed.error, 422);
    const input = parsed.value;

    const rl = await rateLimitPersistent(req, {
      key: `contact-notify:${input.convId ?? "unknown"}`,
      subject: session.id,
      limit: 20,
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
    const result = await pushToUsersResult(
      admin,
      event.recipientIds,
      payloadForVerifiedEvent(event),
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
      console.warn("[family/contacts/notify] complete_notification_event skipped");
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
    console.error("[family/contacts/notify] request failed");
    return jsonError("internal", 500);
  }
}
