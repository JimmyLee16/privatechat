import assert from "node:assert/strict";
import {
  arePublicPushAddresses,
  buildPushPayload,
  isPublicIp,
  sanitizeSenderName,
  validatePushEndpoint,
  type PushPayload,
} from "../../lib/push/send";
import {
  claimNotificationEvent,
  completeNotificationEvent,
  createWebhookSignature,
  isQuietHoursActive,
  isTerminalNotificationStatus,
  isValidEventId,
  nextDueNotificationEvents,
  notificationBackoffSec,
  parseNotificationEvent,
  verifyWebhookSignature,
  type NotificationClaimResult,
  type NotificationDedupeRow,
  type NotificationDeliveryOutcome,
  type VerifiedNotificationEvent,
} from "../../lib/push/notify";

let checks = 0;
function test(name: string, run: () => void) {
  try {
    run();
    checks++;
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

const asyncTests: Array<[string, () => Promise<void>]> = [];
function testAsync(name: string, run: () => Promise<void>) {
  asyncTests.push([name, run]);
}

const actor = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const conv = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const message = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const call = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const request = "11111111-1111-4111-8111-111111111111";
const report = "22222222-2222-4222-8222-222222222222";

for (const endpoint of [
  "https://fcm.googleapis.com/fcm/send/token",
  "https://android.googleapis.com/gcm/send/token",
  "https://updates.push.services.mozilla.com/wpush/v2/token",
  "https://web.push.apple.com/safari-token",
  "https://api.push.apple.com/3/device/token",
  "https://api.sandbox.push.apple.com/3/device/token",
]) {
  test(`allow known push endpoint ${new URL(endpoint).hostname}`, () => {
    assert.equal(validatePushEndpoint(endpoint).ok, true);
  });
}

for (const endpoint of [
  "http://fcm.googleapis.com/fcm/send/token",
  "https://fcm.googleapis.com:444/fcm/send/token",
  "https://fcm.googleapis.com.evil.example/fcm/send/token",
  "https://evil.example/fcm/send/token",
  "https://user:pass@fcm.googleapis.com/fcm/send/token",
  "https://updates.push.services.mozilla.com@evil.example/token",
  "https://127.0.0.1:443/internal",
  "https://169.254.169.254/latest/meta-data",
  "https://[::1]/internal",
  "https://localhost/internal",
]) {
  test(`reject unsafe endpoint ${endpoint}`, () => {
    assert.equal(validatePushEndpoint(endpoint).ok, false);
  });
}

for (const ip of [
  "0.0.0.0",
  "10.0.0.1",
  "100.64.0.1",
  "127.0.0.1",
  "169.254.169.254",
  "172.16.0.1",
  "192.168.1.1",
  "198.18.0.1",
  "224.0.0.1",
  "::",
  "::1",
  "::ffff:127.0.0.1",
  "fc00::1",
  "fd12:3456::1",
  "fe80::1",
  "ff02::1",
  "2001:db8::1",
  "2001::1",
  "2002::1",
]) {
  test(`block non-public IP ${ip}`, () => assert.equal(isPublicIp(ip), false));
}
for (const ip of [
  "1.1.1.1",
  "8.8.8.8",
  "2606:4700:4700::1111",
  "2404:6800:4003:c02::64",
]) {
  test(`allow public IP ${ip}`, () => assert.equal(isPublicIp(ip), true));
}
test("reject empty or mixed public/private DNS answers", () => {
  assert.equal(arePublicPushAddresses([]), false);
  assert.equal(
    arePublicPushAddresses([
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]),
    false,
  );
});

test("payload whitelist never forwards message content", () => {
  const payload = buildPushPayload({
    type: "message",
    conv_id: conv,
    sender_name: "  Alice\u202e\u0000  ",
    text: "MESSAGE-SECRET",
    body: "MESSAGE-SECRET",
    content: "MESSAGE-SECRET",
  } as PushPayload);
  assert.equal("text" in payload, false);
  assert.equal("body" in payload, false);
  assert.equal("content" in payload, false);
  assert.equal(JSON.stringify(payload).includes("MESSAGE-SECRET"), false);
  assert.equal(payload.sender_name, "Alice");
});

test("sender name strips bidi/control and bounds Unicode code points", () => {
  const name = sanitizeSenderName(`\u061c\u2067${"😀".repeat(60)}\ufeff`);
  assert.ok(name);
  assert.equal(Array.from(name).length, 50);
  assert.equal(/[\u0000-\u001f\u061c\u202a-\u202e\u2066-\u2069\ufeff]/u.test(name), false);
  assert.equal(sanitizeSenderName("\u202e\u0000"), "Ai đó");
  assert.equal(sanitizeSenderName(undefined), undefined);
});

test("invalid payload type fails closed", () => {
  assert.throws(() =>
    buildPushPayload({ type: "other" } as unknown as PushPayload),
  );
});

test("parse valid message event and pin actor to session override", () => {
  const parsed = parseNotificationEvent(
    {
      event_id: `message:${message}`,
      actor_id: other,
      type: "message",
      conv_id: conv,
      message_id: message,
    },
    actor,
  );
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.actorId, actor);
    assert.equal(parsed.value.messageId, message);
  }
});

for (const [name, body] of [
  [
    "missing event id",
    { type: "message", actor_id: actor, conv_id: conv, message_id: message },
  ],
  [
    "missing message id",
    { event_id: "event-message-1", type: "message", actor_id: actor, conv_id: conv },
  ],
  [
    "missing call row id",
    { event_id: "event-call-1", type: "call", actor_id: actor, conv_id: conv },
  ],
  [
    "invalid actor",
    { event_id: "event-call-1", type: "call", actor_id: "not-a-uuid", conv_id: conv, call_id: call },
  ],
] as const) {
  test(`event validation: ${name}`, () => {
    assert.equal(parseNotificationEvent(body).ok, false);
  });
}

test("parse call/request/report event identifiers", () => {
  assert.equal(
    parseNotificationEvent({
      event_id: `call:${call}`,
      type: "call",
      actor_id: actor,
      conv_id: conv,
      call_id: call,
    }).ok,
    true,
  );
  assert.equal(
    parseNotificationEvent({
      event_id: `request:${request}`,
      actor_id: actor,
      conversation_id: conv,
      request_id: request,
    }, undefined, "request").ok,
    true,
  );
  assert.equal(
    parseNotificationEvent(
      { event_id: `report:${report}`, actor_id: actor, report_id: report },
      undefined,
      "report",
    ).ok,
    true,
  );
});

test("event id charset/length is bounded", () => {
  assert.equal(isValidEventId("abc\n123456"), false);
  assert.equal(isValidEventId("short"), false);
  assert.equal(isValidEventId(`e${"x".repeat(120)}`), false);
  assert.equal(isValidEventId(`event:${message}`), true);
});

test("HMAC verifies raw body + timestamp + event id", () => {
  const secret = "w1d-secret-".repeat(4);
  const eventId = `message:${message}`;
  const rawBody = JSON.stringify({ event_id: eventId, hello: "world" });
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const headers = new Headers({
    "x-timestamp": timestamp,
    "x-event-id": eventId,
    "x-signature": createWebhookSignature(secret, timestamp, eventId, rawBody),
  });
  assert.deepEqual(verifyWebhookSignature(rawBody, headers, secret), {
    ok: true,
    eventId,
  });
  assert.equal(verifyWebhookSignature(`${rawBody} `, headers, secret).ok, false);
  assert.equal(
    verifyWebhookSignature(rawBody, headers, "wrong-secret-".repeat(4)).ok,
    false,
  );
});

test("HMAC rejects stale timestamp and malformed signature", () => {
  const secret = "w1d-secret-".repeat(4);
  const eventId = `call:${call}`;
  const rawBody = "{}";
  const stale = (Math.floor(Date.now() / 1000) - 301).toString();
  const headers = new Headers({
    "x-timestamp": stale,
    "x-event-id": eventId,
    "x-signature": createWebhookSignature(secret, stale, eventId, rawBody),
  });
  assert.equal(verifyWebhookSignature(rawBody, headers, secret).ok, false);
  headers.set("x-signature", "not-hmac");
  assert.equal(verifyWebhookSignature(rawBody, headers, secret).ok, false);
});

test("quiet hours handles overnight and quiet days", () => {
  const control = {
    quiet_hours_enabled: true,
    quiet_from: "22:00:00",
    quiet_to: "06:00:00",
    quiet_timezone: "UTC",
    quiet_days: null,
  };
  assert.equal(isQuietHoursActive(control, new Date("2026-01-02T23:00:00Z")), true);
  assert.equal(isQuietHoursActive(control, new Date("2026-01-02T12:00:00Z")), false);
  assert.equal(isQuietHoursActive(control, new Date("2026-01-02T05:00:00Z")), true);
  assert.equal(
    isQuietHoursActive({ ...control, quiet_days: [5] }, new Date("2026-01-02T23:00:00Z")),
    true,
  );
  assert.equal(
    isQuietHoursActive({ ...control, quiet_days: [0] }, new Date("2026-01-02T23:00:00Z")),
    false,
  );
  assert.equal(
    isQuietHoursActive({ ...control, quiet_hours_enabled: false }, new Date("2026-01-02T23:00:00Z")),
    false,
  );
});

// ============ 0055 delivery-state wrappers (mocked admin rpc, no live IO) ============

type RpcResult = { data: unknown; error: { message: string } | null };
type AdminMock = Parameters<typeof claimNotificationEvent>[0];

function mockAdmin(
  handler: (fn: string, args: Record<string, unknown>) => RpcResult,
): { admin: AdminMock; calls: Array<{ fn: string; args: Record<string, unknown> }> } {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const admin = {
    rpc: (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return Promise.resolve(handler(fn, args));
    },
  } as unknown as AdminMock;
  return { admin, calls };
}

const verifiedEvent: VerifiedNotificationEvent = {
  input: {
    eventId: `message:${message}`,
    actorId: actor,
    type: "message",
    convId: conv,
    messageId: message,
  },
  resourceId: message,
  recipientIds: [other],
  senderId: actor,
};

const dedupeRow = {
  actor_id: actor,
  attempts: 1,
  channel: "push",
  created_at: "2026-11-26T00:00:00Z",
  event_id: `push:message:${message}`,
  event_kind: "message",
  last_error: null,
  lease_expires_at: "2026-11-26T00:01:00Z",
  lease_owner: "worker-a",
  next_retry_at: "2026-11-26T00:00:00Z",
  payload: null,
  resource_id: message,
  status: "pending",
  updated_at: "2026-11-26T00:00:00Z",
} as NotificationDedupeRow;

testAsync("claim returns 0055 table shape and channel-prefixed event id", async () => {
  const { admin, calls } = mockAdmin(() => ({
    data: { claimed: true, status: "pending", retry_after_sec: 0 },
    error: null,
  }));
  const result = await claimNotificationEvent(admin, verifiedEvent);
  assert.deepEqual(result, { claimed: true, status: "pending", retry_after_sec: 0 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].fn, "claim_notification_event");
  assert.equal(calls[0].args.p_event_id, `push:${verifiedEvent.input.eventId}`);
  assert.equal(calls[0].args.p_kind, "message");
  assert.equal(calls[0].args.p_actor_id, actor);
  assert.equal(calls[0].args.p_resource_id, message);
  assert.equal("p_payload" in calls[0].args, false);
});

testAsync("claim replay returns claimed=false + current status + retry_after", async () => {
  const { admin, calls } = mockAdmin(() => ({
    data: { claimed: false, status: "failed", retry_after_sec: 42 },
    error: null,
  }));
  const result = await claimNotificationEvent(admin, verifiedEvent, "email");
  assert.deepEqual(result, { claimed: false, status: "failed", retry_after_sec: 42 });
  assert.equal(calls[0].args.p_event_id, `email:${verifiedEvent.input.eventId}`);
});

testAsync("claim forwards optional payload metadata", async () => {
  const { admin, calls } = mockAdmin(() => ({
    data: { claimed: true, status: "pending", retry_after_sec: 0 },
    error: null,
  }));
  await claimNotificationEvent(admin, verifiedEvent, "push", { title: "Tin nhắn mới" });
  assert.deepEqual(calls[0].args.p_payload, { title: "Tin nhắn mới" });
});

testAsync("claim propagates rpc error instead of swallowing", async () => {
  const { admin } = mockAdmin(() => ({
    data: null,
    error: { message: "permission denied" },
  }));
  await assert.rejects(
    () => claimNotificationEvent(admin, verifiedEvent),
    /claim_notification_event_failed: permission denied/,
  );
});

testAsync("claim fails closed on empty result", async () => {
  const { admin } = mockAdmin(() => ({ data: null, error: null }));
  await assert.rejects(
    () => claimNotificationEvent(admin, verifiedEvent),
    /claim_notification_event_failed: empty result/,
  );
});

testAsync("nextDue leases due rows with worker + limit", async () => {
  const { admin, calls } = mockAdmin(() => ({ data: [dedupeRow], error: null }));
  const rows = await nextDueNotificationEvents(admin, "worker-a");
  assert.deepEqual(rows, [dedupeRow]);
  assert.equal(calls[0].fn, "next_due_notification_events");
  assert.deepEqual(calls[0].args, { p_worker: "worker-a", p_limit: 20 });
});

testAsync("nextDue honours explicit limit and propagates errors", async () => {
  const limited = mockAdmin(() => ({ data: [], error: null }));
  const rows = await nextDueNotificationEvents(limited.admin, "worker-b", 5);
  assert.deepEqual(rows, []);
  assert.deepEqual(limited.calls[0].args, { p_worker: "worker-b", p_limit: 5 });
  const failing = mockAdmin(() => ({
    data: null,
    error: { message: "invalid_notification_worker" },
  }));
  await assert.rejects(
    () => nextDueNotificationEvents(failing.admin, ""),
    /next_due_notification_events_failed: invalid_notification_worker/,
  );
});

testAsync("complete maps channel-prefixed id + outcome and returns row", async () => {
  const { admin, calls } = mockAdmin(() => ({
    data: { ...dedupeRow, status: "sent", lease_owner: null },
    error: null,
  }));
  const row = await completeNotificationEvent(
    admin,
    verifiedEvent.input.eventId,
    "push",
    "worker-a",
    "sent",
  );
  assert.equal(row.status, "sent");
  assert.deepEqual(calls[0].args, {
    p_event_id: `push:${verifiedEvent.input.eventId}`,
    p_worker: "worker-a",
    p_outcome: "sent",
    p_error: null,
  });
});

testAsync("complete forwards error text and propagates lease errors", async () => {
  const failed = mockAdmin(() => ({
    data: { ...dedupeRow, status: "failed", last_error: "boom" },
    error: null,
  }));
  const row = await completeNotificationEvent(
    failed.admin,
    verifiedEvent.input.eventId,
    "push",
    "worker-a",
    "failed",
    "boom",
  );
  assert.equal(row.status, "failed");
  assert.equal(failed.calls[0].args.p_error, "boom");
  const lost = mockAdmin(() => ({
    data: null,
    error: { message: "notification_lease_lost" },
  }));
  await assert.rejects(
    () =>
      completeNotificationEvent(
        lost.admin,
        verifiedEvent.input.eventId,
        "push",
        "worker-b",
        "sent",
      ),
    /complete_notification_event_failed: notification_lease_lost/,
  );
});

// ============ pure helpers: backoff + terminal classification (0055 formulas) ============

for (const [attempts, expected] of [
  [0, 30],
  [1, 60],
  [2, 120],
  [3, 240],
  [4, 300],
  [5, 300],
  [9, 300],
  [100, 300],
  [-3, 30],
  [2.7, 120],
  [Number.NaN, 30],
] as const) {
  test(`backoff attempts=${attempts} -> ${expected}s`, () => {
    assert.equal(notificationBackoffSec(attempts), expected);
  });
}

for (const [status, expected] of [
  ["sent", true],
  ["dead", true],
  ["pending", false],
  ["failed", false],
  ["", false],
  ["unknown", false],
] as const) {
  test(`terminal status ${JSON.stringify(status)} -> ${expected}`, () => {
    assert.equal(isTerminalNotificationStatus(status), expected);
  });
}

// ============ route contract helpers (mirror inline logic trong app/api/*/notify|send) ============

const MESSAGE_STALE_MS = 15 * 60_000;

/** Duplicate response body khi claim trả claimed=false (0055 status/retry_after_sec). */
function routeDuplicateBody(claim: NotificationClaimResult) {
  return {
    ok: true,
    duplicate: true,
    status: claim.status,
    retry_after_sec: claim.retry_after_sec,
    sent: 0,
    failed: 0,
  };
}

/** Route complete outcome + 502 total-failure flag từ PushSendResult counts. */
function routeDeliveryDecision(
  sent: number,
  failed: number,
): { outcome: NotificationDeliveryOutcome; totalFailure: boolean } {
  return {
    outcome: failed > 0 ? "failed" : "sent",
    totalFailure: failed > 0 && sent === 0,
  };
}

/** last_error redacted: chỉ số đếm, không provider error/endpoint/token. */
function routeRedactedError(channel: "push" | "email", failed: number): string {
  return `${channel}_delivery_failed count=${failed}`;
}

/** Pure core của messageStale trong app/api/notify/email/route.ts. */
function isMessageStale(
  message: {
    created_at: string | null;
    deleted_at: string | null;
    expires_at: string | null;
  },
  lastReadAt: string | null,
  now = Date.now(),
): boolean {
  if (!message.created_at) return false;
  if (message.deleted_at) return false;
  if (message.expires_at && new Date(message.expires_at).getTime() <= now) return false;
  const createdAt = new Date(message.created_at).getTime();
  if (!Number.isFinite(createdAt)) return false;
  if (now - createdAt <= MESSAGE_STALE_MS) return false;
  const lastRead = lastReadAt ? new Date(lastReadAt).getTime() : 0;
  return createdAt > lastRead;
}

test("route duplicate body carries 0055 status + retry_after_sec", () => {
  assert.deepEqual(
    routeDuplicateBody({ claimed: false, status: "failed", retry_after_sec: 42 }),
    { ok: true, duplicate: true, status: "failed", retry_after_sec: 42, sent: 0, failed: 0 },
  );
  assert.deepEqual(
    routeDuplicateBody({ claimed: false, status: "sent", retry_after_sec: 0 }),
    { ok: true, duplicate: true, status: "sent", retry_after_sec: 0, sent: 0, failed: 0 },
  );
});

for (const [sent, failed, outcome, totalFailure] of [
  [0, 0, "sent", false],
  [2, 0, "sent", false],
  [1, 1, "failed", false],
  [0, 3, "failed", true],
  [0, 1, "failed", true],
] as const) {
  test(`delivery decision sent=${sent} failed=${failed} -> ${outcome}, 502=${totalFailure}`, () => {
    assert.deepEqual(routeDeliveryDecision(sent, failed), { outcome, totalFailure });
  });
}

test("redacted delivery error never contains provider detail", () => {
  const err = routeRedactedError("push", 2);
  assert.equal(err, "push_delivery_failed count=2");
  assert.equal(/bearer|token|secret|endpoint|https?:/i.test(err), false);
  assert.ok(err.length <= 500);
});

const NOW = new Date("2026-11-26T12:00:00Z").getTime();
const old = new Date(NOW - 20 * 60_000).toISOString();
const fresh = new Date(NOW - 5 * 60_000).toISOString();
const justOld = new Date(NOW - MESSAGE_STALE_MS - 1000).toISOString();
const justFresh = new Date(NOW - MESSAGE_STALE_MS + 1000).toISOString();

for (const [name, message, lastReadAt, expected] of [
  ["fresh message not stale", { created_at: fresh, deleted_at: null, expires_at: null }, null, false],
  ["old + unread (lastRead null) stale", { created_at: old, deleted_at: null, expires_at: null }, null, true],
  ["old + created after lastRead stale", { created_at: old, deleted_at: null, expires_at: null }, new Date(NOW - 30 * 60_000).toISOString(), true],
  ["old + already read not stale", { created_at: old, deleted_at: null, expires_at: null }, new Date(NOW - 10 * 60_000).toISOString(), false],
  ["old + deleted not stale", { created_at: old, deleted_at: new Date(NOW - 60_000).toISOString(), expires_at: null }, null, false],
  ["old + expired not stale", { created_at: old, deleted_at: null, expires_at: new Date(NOW - 60_000).toISOString() }, null, false],
  ["old + expires in future still stale", { created_at: old, deleted_at: null, expires_at: new Date(NOW + 60_000).toISOString() }, null, true],
  ["missing created_at fail-closed", { created_at: null, deleted_at: null, expires_at: null }, null, false],
  ["boundary exactly 15m not older -> not stale", { created_at: new Date(NOW - MESSAGE_STALE_MS).toISOString(), deleted_at: null, expires_at: null }, null, false],
  ["15m+1s older + unread -> stale", { created_at: justOld, deleted_at: null, expires_at: null }, null, true],
  ["just under 15m -> not stale", { created_at: justFresh, deleted_at: null, expires_at: null }, null, false],
] as const) {
  test(`messageStale: ${name} -> ${expected}`, () => {
    assert.equal(isMessageStale(message, lastReadAt, NOW), expected);
  });
}

testAsync("route flow: claimed=true completes sent, failed case carries redacted error", async () => {
  const { admin, calls } = mockAdmin((fn, args) => {
    if (fn === "claim_notification_event")
      return { data: { claimed: true, status: "pending", retry_after_sec: 0 }, error: null };
    if (fn === "complete_notification_event")
      return { data: { ...dedupeRow, status: args.p_outcome }, error: null };
    return { data: null, error: null };
  });
  const claim = await claimNotificationEvent(admin, verifiedEvent);
  assert.equal(claim.claimed, true);
  const okDecision = routeDeliveryDecision(2, 0);
  await completeNotificationEvent(
    admin, verifiedEvent.input.eventId, "push", "route:messages-notify",
    okDecision.outcome, null,
  );
  const failDecision = routeDeliveryDecision(0, 2);
  await completeNotificationEvent(
    admin, verifiedEvent.input.eventId, "push", "route:messages-notify",
    failDecision.outcome, routeRedactedError("push", 2),
  );
  const completes = calls.filter((c) => c.fn === "complete_notification_event");
  assert.equal(completes.length, 2);
  assert.equal(completes[0].args.p_event_id, `push:${verifiedEvent.input.eventId}`);
  assert.equal(completes[0].args.p_outcome, "sent");
  assert.equal(completes[0].args.p_error, null);
  assert.equal(completes[1].args.p_outcome, "failed");
  assert.equal(completes[1].args.p_error, "push_delivery_failed count=2");
  assert.equal(completes[1].args.p_worker, "route:messages-notify");
});

testAsync("route flow: claimed=false returns duplicate, never completes", async () => {
  const { admin, calls } = mockAdmin(() => ({
    data: { claimed: false, status: "failed", retry_after_sec: 240 },
    error: null,
  }));
  const claim = await claimNotificationEvent(admin, verifiedEvent, "email");
  assert.equal(claim.claimed, false);
  assert.deepEqual(routeDuplicateBody(claim), {
    ok: true, duplicate: true, status: "failed", retry_after_sec: 240, sent: 0, failed: 0,
  });
  assert.equal(calls.filter((c) => c.fn === "complete_notification_event").length, 0);
  assert.equal(calls[0].args.p_event_id, `email:${verifiedEvent.input.eventId}`);
});

testAsync("route flow: complete lease_lost is swallowed by route catch, error stays out of response", async () => {
  const { admin } = mockAdmin((fn) => {
    if (fn === "claim_notification_event")
      return { data: { claimed: true, status: "pending", retry_after_sec: 0 }, error: null };
    return { data: null, error: { message: "notification_lease_lost" } };
  });
  const claim = await claimNotificationEvent(admin, verifiedEvent);
  assert.equal(claim.claimed, true);
  await assert.rejects(
    () => completeNotificationEvent(admin, verifiedEvent.input.eventId, "push", "route:push-send", "sent"),
    /notification_lease_lost/,
  );
});

void (async () => {
  for (const [name, run] of asyncTests) {
    try {
      await run();
      checks++;
    } catch (error) {
      console.error(`FAIL ${name}`);
      throw error;
    }
  }
  console.log(`w1d-notify: ${checks} checks passed (pure functions, no live IO)`);
})();
