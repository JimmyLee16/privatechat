import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { AUTH_EMAIL_DOMAIN } from "@/lib/utils/auth-email";
import { sendEmail } from "@/lib/email";
import {
  contactRequestEmail,
  missedCallEmail,
  unreadDigestEmail,
} from "@/lib/email/templates";
import {
  claimNotificationEvent,
  completeNotificationEvent,
  notificationSenderName,
  parseNotificationEvent,
  validateNotificationEvent,
  verifyWebhookSignature,
  type NotificationEventType,
} from "@/lib/push/notify";
import { rateLimitPersistent } from "@/lib/rate-limit";

export const runtime = "nodejs";
const MAX_WEBHOOK_BODY_BYTES = 32 * 1024;
const MESSAGE_STALE_MS = 15 * 60_000;
const MAX_RECIPIENTS = 50;
const MAX_EMAILS_PER_USER = 10;
const WORKER_ID = "route:notify-email";

type Admin = ReturnType<typeof createAdminClient>;

async function isChild(admin: Admin, uid: string): Promise<boolean> {
  const { data } = await admin
    .from("family_members")
    .select("user_id")
    .eq("user_id", uid)
    .eq("role", "child")
    .limit(1);
  return (data?.length ?? 0) > 0;
}

async function parentEmails(admin: Admin, childId: string): Promise<string[]> {
  const { data: fams } = await admin
    .from("family_members")
    .select("family_id")
    .eq("user_id", childId)
    .eq("role", "child");
  const familyIds = (fams ?? []).map((row) => row.family_id);
  if (!familyIds.length) return [];
  const { data: parents } = await admin
    .from("family_members")
    .select("user_id")
    .in("family_id", familyIds)
    .in("role", ["dad", "mom"])
    .limit(MAX_EMAILS_PER_USER);
  const emails: string[] = [];
  for (const parent of parents ?? []) {
    const { data } = await admin.auth.admin.getUserById(parent.user_id);
    if (data.user?.email && !data.user.email.endsWith(`@${AUTH_EMAIL_DOMAIN}`))
      emails.push(data.user.email);
  }
  return [...new Set(emails)].slice(0, MAX_EMAILS_PER_USER);
}

async function emailsForUser(admin: Admin, uid: string): Promise<string[]> {
  if (await isChild(admin, uid)) return parentEmails(admin, uid);
  const { data } = await admin.auth.admin.getUserById(uid);
  const email = data.user?.email;
  return email && !email.endsWith(`@${AUTH_EMAIL_DOMAIN}`) ? [email] : [];
}

/** Fail-closed khi message/member không đọc được. Stale = message đã quá 15 phút,
  * vẫn chưa đọc (created_at > last_read_at), chưa xoá và chưa hết hạn. */
async function messageStale(
  admin: Admin,
  messageId: string,
  convId: string,
  uid: string,
): Promise<boolean> {
  const { data: message } = await admin
    .from("messages")
    .select("created_at, deleted_at, expires_at")
    .eq("id", messageId)
    .maybeSingle();
  if (!message) return false;
  if (message.deleted_at) return false;
  if (message.expires_at && new Date(message.expires_at).getTime() <= Date.now())
    return false;
  const createdAt = new Date(message.created_at).getTime();
  if (!Number.isFinite(createdAt)) return false;
  if (Date.now() - createdAt <= MESSAGE_STALE_MS) return false;
  const { data: member } = await admin
    .from("conversation_members")
    .select("last_read_at")
    .eq("conversation_id", convId)
    .eq("user_id", uid)
    .maybeSingle();
  if (!member) return false;
  const lastRead = member.last_read_at ? new Date(member.last_read_at).getTime() : 0;
  return createdAt > lastRead;
}

/** Body: {event_id, actor_id, kind, conv_id?, message_id?|request_id?|call_id?}.
 * Auth tách secret khỏi push: EMAIL_WEBHOOK_SECRET. Signature giống push v1. */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BODY_BYTES) {
      return NextResponse.json({ error: "body too large" }, { status: 413 });
    }
    const auth = verifyWebhookSignature(
      rawBody,
      request.headers,
      process.env.EMAIL_WEBHOOK_SECRET ?? "",
    );
    if (!auth.ok) return NextResponse.json({ error: "forbidden" }, { status: 403 });

    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "invalid json" }, { status: 400 });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "invalid event" }, { status: 422 });
    }
    const source = body as Record<string, unknown>;
    const kind = source.kind;
    if (kind !== "contact_request" && kind !== "missed_call" && kind !== "message") {
      return NextResponse.json({ error: "invalid kind" }, { status: 422 });
    }
    const type: NotificationEventType =
      kind === "contact_request" ? "request" : kind;
    const parsed = parseNotificationEvent({ ...source, type });
    if (!parsed.ok || parsed.value.eventId !== auth.eventId) {
      return NextResponse.json({ error: "invalid event" }, { status: 422 });
    }
    const input = parsed.value;

    const rl = await rateLimitPersistent(request, {
      key: `email-webhook:${input.convId ?? "event"}`,
      subject: input.actorId,
      limit: 20,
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
    const claim = await claimNotificationEvent(admin, event, "email");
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

    let sent = 0;
    let skipped = 0;
    let failed = 0;
    const failedRecipients: string[] = [];
    for (const uid of event.recipientIds.slice(0, MAX_RECIPIENTS)) {
      try {
        if (
          input.type === "message" &&
          input.messageId &&
          input.convId &&
          !(await messageStale(admin, input.messageId, input.convId, uid))
        ) {
          skipped++;
          continue;
        }
        const emails = await emailsForUser(admin, uid);
        if (!emails.length) {
          skipped++;
          continue;
        }

        let template: { subject: string; html: string };
        if (input.type === "request") {
          const childName = await notificationSenderName(admin, event.childId);
          const requester = await notificationSenderName(admin, event.senderId);
          template = contactRequestEmail(childName, requester);
        } else if (input.type === "missed_call") {
          template = missedCallEmail(
            await notificationSenderName(admin, event.senderId),
          );
        } else {
          template = unreadDigestEmail(1);
        }

        let recipientFailed = false;
        for (const to of emails) {
          try {
            await sendEmail({ to, subject: template.subject, html: template.html });
            sent++;
          } catch {
            failed++;
            recipientFailed = true;
            console.warn("[notify/email] provider delivery failed");
          }
        }
        if (recipientFailed) failedRecipients.push(uid);
      } catch {
        failed++;
        failedRecipients.push(uid);
        console.warn("[notify/email] recipient resolution failed");
      }
    }

    try {
      await completeNotificationEvent(
        admin,
        event.input.eventId,
        "email",
        WORKER_ID,
        failed > 0 ? "failed" : "sent",
        failed > 0
          ? `email_delivery_failed recipients=${failedRecipients.length} count=${failed}`
          : null,
      );
    } catch {
      console.warn("[notify/email] complete_notification_event skipped");
    }
    if (failed > 0 && sent === 0) {
      return NextResponse.json(
        { ok: false, error: "delivery_failed", duplicate: false, sent, skipped, failed },
        { status: 502 },
      );
    }
    return NextResponse.json({ ok: true, duplicate: false, sent, skipped, failed });
  } catch {
    console.error("[notify/email] webhook failed");
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}
