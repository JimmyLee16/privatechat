import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  claimNotificationEvent,
  completeNotificationEvent,
  notificationSenderName,
  parseNotificationEvent,
  payloadForVerifiedEvent,
  pushToUsersResult,
  validateNotificationEvent,
  verifyWebhookSignature,
} from "@/lib/push/notify";
import { rateLimitPersistent } from "@/lib/rate-limit";

export const runtime = "nodejs";
const MAX_WEBHOOK_BODY_BYTES = 32 * 1024;
const WORKER_ID = "route:push-send";

/** Internal webhook. Auth v1: X-Timestamp (Unix seconds), X-Event-Id và
 * X-Signature=sha256=<HMAC(`${timestamp}.${eventId}.${rawBody}`)>.
 * Body dùng cùng event schema với authenticated notify; không arbitrary targets. */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BODY_BYTES) {
      return NextResponse.json({ error: "body too large" }, { status: 413 });
    }
    const auth = verifyWebhookSignature(
      rawBody,
      request.headers,
      process.env.PUSH_WEBHOOK_SECRET ?? "",
    );
    if (!auth.ok) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }

    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "invalid json" }, { status: 400 });
    }
    const parsed = parseNotificationEvent(body);
    if (!parsed.ok || parsed.value.eventId !== auth.eventId) {
      return NextResponse.json({ error: "invalid event" }, { status: 422 });
    }
    const input = parsed.value;

    const rl = await rateLimitPersistent(request, {
      key: `push-webhook:${input.convId ?? input.reportId ?? "event"}`,
      subject: input.actorId,
      limit: 60,
      windowMs: 60_000,
    });
    if (!rl.ok) {
      return NextResponse.json(
        { error: "rate_limited" },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
      );
    }

    const admin = createAdminClient();
    const validated = await validateNotificationEvent(admin, input);
    if (!validated.ok) {
      return NextResponse.json(
        { error: validated.error },
        { status: validated.status },
      );
    }
    const event = validated.value;
    const claim = await claimNotificationEvent(admin, event);
    if (!claim.claimed) {
      return NextResponse.json(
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
      console.warn("[push/send] complete_notification_event skipped");
    }
    if (result.failed > 0 && result.sent === 0) {
      return NextResponse.json(
        {
          ok: false,
          error: "delivery_failed",
          duplicate: false,
          sent: result.sent,
          failed: result.failed,
          expired: result.expired.length,
        },
        { status: 502 },
      );
    }
    return NextResponse.json({
      ok: true,
      duplicate: false,
      sent: result.sent,
      failed: result.failed,
      expired: result.expired.length,
    });
  } catch {
    console.error("[push/send] webhook failed");
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}
