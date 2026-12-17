import { jsonError, requireSessionUser } from "@/lib/keys/config";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

// ICE servers server-side — TURN credentials KHÔNG đi qua NEXT_PUBLIC_*:
//   - Metered expiring creds (ưu tiên): METERED_DOMAIN + METERED_SECRET_KEY
//     (Dashboard → Developers) → POST /api/v1/turn/credential {expiryInSeconds}
//     → GET /api/v1/turn/credentials?apiKey → iceServers. TTL 4h, cache 3h50m
//     (Metered cần ~2min propagate + hard cutoff giết call đang chạy → TTL
//     phải dài hơn call dài nhất, không nên ngắn).
//     Fallback CHỈ development: TURN_URL/USERNAME/CREDENTIAL tĩnh
//     (comma-sep urls) hoặc STUN-only. Production bắt buộc ephemeral TURN;
//     thiếu config/provider lỗi → 503, không silently downgrade.
//   - Cloudflare TURN: CLOUDFLARE_TURN_KEY_ID + _API_TOKEN ở server, route
//     sinh credential TTL 1h qua generate-ice-servers, cache 50min.

// M10: static TURN = credential dài hạn dùng chung cho mọi user — không
// revoke/rotate được theo session. Chỉ giữ fallback tiện lợi ở development.
if (
  process.env.NODE_ENV !== "production" &&
  (process.env.TURN_URL ?? process.env.NEXT_PUBLIC_TURN_URL)
) {
  console.warn(
    "[call/ice] static TURN credentials enabled for development only",
  );
}

const METERED_EXPIRY_S = 14_400; // 4h — hard cutoff, phải > call dài nhất
const METERED_CACHE_MS = (METERED_EXPIRY_S - 600) * 1000;
const CF_TTL_S = 3_600;
const CF_CACHE_MS = (CF_TTL_S - 600) * 1000;
const DEFAULT_RESPONSE_TTL_MS = 50 * 60_000;
const PROVIDER_TIMEOUT_MS = 8_000;

interface IceServerBundle {
  servers: RTCIceServer[];
  /** Epoch-ms — hạn tối đa của cache phía client. */
  expiresAt: number;
}

let meteredCache: IceServerBundle | null = null;
let cfCache: IceServerBundle | null = null;

function freshCache(cache: IceServerBundle | null): IceServerBundle | null {
  return cache && cache.expiresAt > Date.now() ? cache : null;
}

function envTurn(url?: string, username?: string, credential?: string) {
  if (!url) return null;
  return {
    urls: url
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean),
    username: username || undefined,
    credential: credential || undefined,
  } satisfies RTCIceServer;
}

/** Chỉ nhận payload có ít nhất một TURN URL hợp lệ; STUN-only từ provider
 *  không đủ để mở call production. */
function normalizeTurnServers(
  value: unknown,
  dropPort53 = false,
): RTCIceServer[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const servers: RTCIceServer[] = [];
  let hasTurn = false;
  for (const raw of value) {
    if (!raw || typeof raw !== "object") return null;
    const server = raw as RTCIceServer;
    const inputUrls = Array.isArray(server.urls) ? server.urls : [server.urls];
    if (
      inputUrls.length === 0 ||
      inputUrls.some((url) => typeof url !== "string" || !url)
    ) {
      return null;
    }
    const urls = inputUrls.filter(
      (url) => !(dropPort53 && /:53(?:[?#]|$)/.test(url)),
    );
    if (!urls.length) continue;
    if (urls.some((url) => /^turns?:/i.test(url))) hasTurn = true;
    servers.push({ ...server, urls });
  }
  return hasTurn && servers.length ? servers : null;
}

function iceError(error: "turn_not_configured" | "turn_provider_unavailable") {
  return Response.json(
    { error },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

/** Metered expiring creds → bundle có hạn dùng; null nếu chưa config secret. */
async function meteredIceServers(): Promise<IceServerBundle | null> {
  const domain = process.env.METERED_DOMAIN;
  const secret = process.env.METERED_SECRET_KEY;
  if (!domain || !secret) return null;
  const cached = freshCache(meteredCache);
  if (cached) return cached;
  try {
    const cred = await fetch(
      `https://${domain}/api/v1/turn/credential?secretKey=${secret}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expiryInSeconds: METERED_EXPIRY_S }),
        cache: "no-store",
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      },
    );
    if (!cred.ok) {
      console.warn("[call/ice] metered credential failed:", cred.status);
      return null;
    }
    const { apiKey } = (await cred.json()) as { apiKey?: string };
    if (!apiKey) {
      console.warn("[call/ice] metered credential response invalid");
      return null;
    }
    const res = await fetch(
      `https://${domain}/api/v1/turn/credentials?apiKey=${apiKey}`,
      { cache: "no-store", signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) },
    );
    if (!res.ok) {
      console.warn("[call/ice] metered credentials failed:", res.status);
      return null;
    }
    const servers = normalizeTurnServers(await res.json());
    if (!servers) {
      console.warn("[call/ice] metered returned no valid TURN servers");
      return null;
    }
    meteredCache = { servers, expiresAt: Date.now() + METERED_CACHE_MS };
    return meteredCache;
  } catch {
    // Không log error object: fetch error có thể chứa URL apiKey/secret.
    console.warn("[call/ice] metered fetch failed or timed out");
    // Credential đã qua expiresAt không được dùng làm fallback.
    return null;
  }
}

async function cloudflareIceServers(): Promise<IceServerBundle | null> {
  const keyId = process.env.CLOUDFLARE_TURN_KEY_ID;
  const token = process.env.CLOUDFLARE_TURN_API_TOKEN;
  if (!keyId || !token) return null;
  const cached = freshCache(cfCache);
  if (cached) return cached;
  try {
    const res = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ttl: CF_TTL_S }),
        cache: "no-store",
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      },
    );
    if (!res.ok) {
      console.warn("[call/ice] cloudflare creds failed:", res.status);
      return null;
    }
    const data = (await res.json()) as { iceServers?: unknown };
    // Lọc :53 — browser chặn, chỉ gây chờ timeout.
    const servers = normalizeTurnServers(data.iceServers, true);
    if (!servers) {
      console.warn("[call/ice] cloudflare returned no valid TURN servers");
      return null;
    }
    cfCache = { servers, expiresAt: Date.now() + CF_CACHE_MS };
    return cfCache;
  } catch {
    console.warn("[call/ice] cloudflare fetch failed or timed out");
    return null;
  }
}

/**
 * POST /api/call/ice — trả iceServers + expiresAt (epoch-ms). Auth bắt buộc
 * (chặn public spam lấy TURN creds). Client cache không quá expiresAt; server
 * không trả credential cache đã hết hạn kể cả khi provider đang lỗi.
 */
export async function POST(req: Request) {
  // Rate limit (M1): chặn spam lấy TURN creds (cost).
  const rl = rateLimit(req, { key: "ice", limit: 30, windowMs: 60_000 });
  if (!rl.ok) return jsonError("Quá nhiều yêu cầu — thử lại sau giây lát", 429);

  const session = await requireSessionUser();
  if (!session) return jsonError("unauthorized", 401);

  const production = process.env.NODE_ENV === "production";
  const meteredConfigured = Boolean(
    process.env.METERED_DOMAIN && process.env.METERED_SECRET_KEY,
  );
  const cloudflareConfigured = Boolean(
    process.env.CLOUDFLARE_TURN_KEY_ID &&
      process.env.CLOUDFLARE_TURN_API_TOKEN,
  );
  const meteredConfigPresent = Boolean(
    process.env.METERED_DOMAIN || process.env.METERED_SECRET_KEY,
  );
  const cloudflareConfigPresent = Boolean(
    process.env.CLOUDFLARE_TURN_KEY_ID ||
      process.env.CLOUDFLARE_TURN_API_TOKEN,
  );
  const partialProviderConfig =
    (meteredConfigPresent && !meteredConfigured) ||
    (cloudflareConfigPresent && !cloudflareConfigured);
  if (
    production &&
    (partialProviderConfig || (!meteredConfigured && !cloudflareConfigured))
  ) {
    console.error("[call/ice] production ephemeral TURN is not configured");
    return iceError("turn_not_configured");
  }

  const servers: RTCIceServer[] = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ];

  const sources: string[] = ["stun"];
  const expiries: number[] = [];
  const meteredExp = await meteredIceServers();
  if (meteredExp && meteredExp.expiresAt > Date.now()) {
    servers.push(...meteredExp.servers);
    expiries.push(meteredExp.expiresAt);
    sources.push("metered-exp");
  } else {
    if (production && meteredConfigured) {
      console.error("[call/ice] metered unavailable; refusing ICE fallback");
      return iceError("turn_provider_unavailable");
    }
    if (!production) {
      const statik = envTurn(
        process.env.TURN_URL ?? process.env.NEXT_PUBLIC_TURN_URL,
        process.env.TURN_USERNAME ?? process.env.NEXT_PUBLIC_TURN_USERNAME,
        process.env.TURN_CREDENTIAL ?? process.env.NEXT_PUBLIC_TURN_CREDENTIAL,
      );
      if (statik) {
        servers.push(statik);
        sources.push("metered-static");
      }
    }
  }

  const cf = await cloudflareIceServers();
  if (cf && cf.servers.length && cf.expiresAt > Date.now()) {
    servers.push(...cf.servers);
    expiries.push(cf.expiresAt);
    sources.push("cloudflare");
  } else if (production && cloudflareConfigured) {
    console.error("[call/ice] cloudflare unavailable; refusing ICE fallback");
    return iceError("turn_provider_unavailable");
  }
  if (production && expiries.length === 0) {
    return iceError("turn_provider_unavailable");
  }
  // Vercel logs — biết request này trả TURN hay chỉ STUN (không log creds).
  console.info("[call/ice] sources:", sources.join("+"));

  // Static/STUN không có TTL provider → vẫn cap client cache ở 50min. Với
  // ephemeral creds, expiresAt sớm nhất là TTL an toàn của toàn response.
  const expiresAt = expiries.length
    ? Math.min(...expiries)
    : Date.now() + DEFAULT_RESPONSE_TTL_MS;
  return Response.json(
    { iceServers: servers, expiresAt },
    { headers: { "Cache-Control": "no-store" } },
  );
}
