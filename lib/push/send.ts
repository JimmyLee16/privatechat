// Server-only — Web Push delivery with an exact service allowlist and SSRF guards.
// Payload ping-only (E2E): KHÔNG nội dung tin nhắn.

import dns from "node:dns";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import webpush from "web-push";

export const PUSH_TIMEOUT_MS = 5_000;
export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 10;
export const KNOWN_PUSH_SERVICE_HOSTNAMES = [
  "fcm.googleapis.com",
  "android.googleapis.com", // legacy GCM/FCM subscriptions vẫn được web-push hỗ trợ
  "updates.push.services.mozilla.com",
  "web.push.apple.com", // Safari Web Push
  "api.push.apple.com",
  "api.sandbox.push.apple.com",
] as const;

const KNOWN_HOSTS = new Set<string>(KNOWN_PUSH_SERVICE_HOSTNAMES);
const MAX_TARGETS_PER_BATCH = 200;
const SEND_CONCURRENCY = 4;
const SENDER_NAME_MAX = 50;
const SENDER_NAME_FALLBACK = "Ai đó";
const SENDER_NAME_BAD_CHARS =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushSendResult {
  sent: number;
  failed: number;
  /** endpoints 404/410 — subscription hết hạn, route nên xoá khỏi DB */
  expired: string[];
}

export interface PushPayload {
  type: "message" | "call" | "request" | "security" | "family_join";
  /** Phân nhánh copy trong SW cho cùng type — discriminator, không content. */
  event?: "key_changed";
  conv_id?: string;
  call_id?: string;
  /** Metadata tên người gửi, luôn qua sanitizeSenderName tại điểm gửi cuối. */
  sender_name?: string;
}

export interface ResolvedPushEndpoint {
  url: URL;
  addresses: dns.LookupAddress[];
}

let initialized = false;

export function initWebPush() {
  if (initialized) return;
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) throw new Error("VAPID keys chưa config (env)");
  webpush.setVapidDetails(
    process.env.VAPID_CONTACT ?? "mailto:admin@privatechat.local",
    pub,
    priv,
  );
  initialized = true;
}

/** Một bản sanitize duy nhất cho mọi push/email display name. Giữ emoji/ZWJ,
 * loại control, bidi override/isolate và ký tự format gây spoofing. */
export function sanitizeSenderName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value
    .normalize("NFC")
    .replace(SENDER_NAME_BAD_CHARS, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return SENDER_NAME_FALLBACK;
  return Array.from(clean).slice(0, SENDER_NAME_MAX).join("");
}

/** Whitelist duy nhất của payload. Unknown fields (text/body/content/...) bị
 * loại trước khi JSON.stringify, kể cả khi caller bị compromise. */
export function buildPushPayload(input: PushPayload): PushPayload {
  if (
    input.type !== "message" &&
    input.type !== "call" &&
    input.type !== "request" &&
    input.type !== "security" &&
    input.type !== "family_join"
  ) {
    throw new Error("invalid_push_payload_type");
  }
  const id = (value: unknown) =>
    typeof value === "string" && value.length > 0 && value.length <= 128
      ? value
      : undefined;
  return {
    type: input.type,
    event: input.event === "key_changed" ? "key_changed" : undefined,
    conv_id: id(input.conv_id),
    call_id: id(input.call_id),
    sender_name: sanitizeSenderName(input.sender_name),
  };
}

export function validatePushEndpoint(
  endpoint: string,
): { ok: true; url: URL } | { ok: false; reason: string } {
  if (endpoint.length === 0 || endpoint.length > 2048)
    return { ok: false, reason: "invalid_endpoint_length" };
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return { ok: false, reason: "invalid_endpoint_url" };
  }
  if (url.protocol !== "https:")
    return { ok: false, reason: "https_required" };
  if (url.username || url.password || url.hash)
    return { ok: false, reason: "endpoint_components_forbidden" };
  // Push services dùng HTTPS mặc định; không cho endpoint chọn port nội bộ.
  if (url.port && url.port !== "443")
    return { ok: false, reason: "endpoint_port_forbidden" };
  if (!KNOWN_HOSTS.has(url.hostname.toLowerCase()))
    return { ok: false, reason: "push_service_not_allowed" };
  return { ok: true, url };
}

function ipv4Bytes(address: string): number[] | null {
  if (isIP(address) !== 4) return null;
  return address.split(".").map(Number);
}

function isPublicIpv4(address: string): boolean {
  const b = ipv4Bytes(address);
  if (!b) return false;
  const [a, c, d] = b;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && c >= 64 && c <= 127) return false; // CGNAT
  if (a === 169 && c === 254) return false; // link-local
  if (a === 172 && c >= 16 && c <= 31) return false;
  if (a === 192 && c === 168) return false;
  if (a === 192 && c === 0 && (d === 0 || d === 2)) return false;
  if (a === 192 && c === 88 && d === 99) return false;
  if (a === 198 && (c === 18 || c === 19)) return false;
  if (a === 198 && c === 51 && d === 100) return false;
  if (a === 203 && c === 0 && d === 113) return false;
  return true;
}

/** Chuyển IPv6 (kể cả dạng nén/IPv4-mapped) thành 8 group 16-bit để kiểm
 * range bằng số, không dựa vào string prefix dễ bypass. */
function ipv6Groups(address: string): number[] | null {
  if (isIP(address) !== 6) return null;
  let normalized = address.toLowerCase();
  const lastColon = normalized.lastIndexOf(":");
  const tail = normalized.slice(lastColon + 1);
  if (tail.includes(".")) {
    const bytes = ipv4Bytes(tail);
    if (!bytes) return null;
    const high = ((bytes[0] << 8) | bytes[1]).toString(16);
    const low = ((bytes[2] << 8) | bytes[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const halves = normalized.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if ([...left, ...right].some((part) => !/^[\da-f]{1,4}$/.test(part)))
    return null;
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1))
    return null;
  return [
    ...left,
    ...Array.from({ length: missing }, () => "0"),
    ...right,
  ].map((part) => Number.parseInt(part, 16));
}

/** Chỉ chấp nhận global unicast thật. Private/loopback/link-local/ULA,
 * multicast, documentation và transition addresses đều fail-closed. */
export function isPublicIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPublicIpv4(address);
  if (family !== 6) return false;
  const groups = ipv6Groups(address);
  if (!groups) return false;
  if (
    groups.slice(0, 5).every((group) => group === 0) &&
    groups[5] === 0xffff
  ) {
    const a = groups[6] >> 8;
    const b = groups[6] & 0xff;
    const c = groups[7] >> 8;
    const d = groups[7] & 0xff;
    return isPublicIpv4(`${a}.${b}.${c}.${d}`);
  }
  // Global unicast 2000::/3; loại Teredo, 6to4 và documentation.
  if ((groups[0] & 0xe000) !== 0x2000) return false;
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return false;
  if (groups[0] === 0x2001 && groups[1] === 0) return false;
  if (groups[0] === 0x2002) return false;
  return true;
}

export function arePublicPushAddresses(
  addresses: readonly dns.LookupAddress[],
): boolean {
  return addresses.length > 0 && addresses.every((item) => isPublicIp(item.address));
}

async function lookupPublicAddresses(url: URL): Promise<dns.LookupAddress[]> {
  const addresses = await dns.promises.lookup(url.hostname, {
    all: true,
    verbatim: true,
  });
  // Một record độc hại cũng reject toàn bộ endpoint, tránh fallback sang IP xấu.
  if (!arePublicPushAddresses(addresses)) throw new Error("push_address_not_public");
  return addresses;
}

/** DNS chỉ được resolve một lần. Agent trả lại đúng tập IP đã duyệt cho cùng
 * hostname, nên connect không thể rebind sang private/loopback. */
function createPinnedLookup(
  expectedHostname: string,
  addresses: dns.LookupAddress[],
): LookupFunction {
  return (hostname, options, callback) => {
    if (hostname.toLowerCase() !== expectedHostname.toLowerCase()) {
      callback(new Error("push_hostname_mismatch"), [], 0);
      return;
    }
    if (options.all) {
      callback(null, addresses);
      return;
    }
    callback(null, addresses[0].address, addresses[0].family);
  };
}

async function withPushTimeout<T>(
  work: () => Promise<T>,
  onTimeout?: () => void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout?.();
      reject(new Error("push_timeout"));
    }, PUSH_TIMEOUT_MS);
    timer.unref?.();
  });
  try {
    return await Promise.race([work(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Subscribe dùng hàm này để reject cả host lạ lẫn DNS public→private. Send
 * dùng cùng guard bên dưới để các row cũ không thể bypass. */
export async function resolvePublicPushEndpoint(
  endpoint: string,
): Promise<ResolvedPushEndpoint> {
  const parsed = validatePushEndpoint(endpoint);
  if (!parsed.ok) throw new Error(parsed.reason);
  return withPushTimeout(async () => ({
    url: parsed.url,
    addresses: await lookupPublicAddresses(parsed.url),
  }));
}

async function deliverOne(target: PushTarget, body: string) {
  const parsed = validatePushEndpoint(target.endpoint);
  if (!parsed.ok) throw new Error(parsed.reason);
  let agent: https.Agent | undefined;
  let aborted = false;
  return withPushTimeout(
    async () => {
      const addresses = await lookupPublicAddresses(parsed.url);
      if (aborted) throw new Error("push_timeout");
      agent = new https.Agent({
        keepAlive: false,
        lookup: createPinnedLookup(parsed.url.hostname, addresses),
      });
      // web-push dùng https.request trực tiếp và KHÔNG follow 3xx. Mọi 3xx
      // là error; không có redirect-based SSRF hay chuyển Authorization.
      return webpush.sendNotification(
        {
          endpoint: target.endpoint,
          keys: { p256dh: target.p256dh, auth: target.auth },
        },
        body,
        { TTL: 3600, timeout: PUSH_TIMEOUT_MS, agent },
      );
    },
    () => {
      aborted = true;
      agent?.destroy();
    },
  ).finally(() => agent?.destroy());
}

export async function sendPush(
  targets: PushTarget[],
  payload: PushPayload,
): Promise<PushSendResult> {
  initWebPush();
  const body = JSON.stringify(buildPushPayload(payload));
  const batch = targets.slice(0, MAX_TARGETS_PER_BATCH);
  const results = new Array<PromiseSettledResult<unknown>>(batch.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(SEND_CONCURRENCY, batch.length) },
    async () => {
      while (next < batch.length) {
        const index = next++;
        try {
          await deliverOne(batch[index], body);
          results[index] = { status: "fulfilled", value: undefined };
        } catch (reason) {
          results[index] = { status: "rejected", reason };
        }
      }
    },
  );
  await Promise.all(workers);

  let sent = 0;
  let failed = targets.length - batch.length;
  const expired: string[] = [];
  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      sent++;
      return;
    }
    failed++;
    const status = (result.reason as { statusCode?: number })?.statusCode;
    if (status === 404 || status === 410 || status === 403) {
      expired.push(batch[index].endpoint);
    } else {
      // Không log endpoint, keys, payload, response body hoặc error object.
      console.warn("[push/send] delivery failed", {
        statusCode: status ?? "network",
      });
    }
  });
  return { sent, failed, expired: [...new Set(expired)] };
}
