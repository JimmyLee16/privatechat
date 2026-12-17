import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import nextConfig from "../../next.config";

const ENV_KEYS = [
  "NODE_ENV",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "PRODUCTION_HSTS",
] as const;
const originalEnv = Object.fromEntries(
  ENV_KEYS.map((key) => [key, process.env[key]]),
) as Record<(typeof ENV_KEYS)[number], string | undefined>;

let checks = 0;
async function check(
  name: string,
  run: () => void | Promise<void>,
): Promise<void> {
  await run();
  checks += 1;
  console.log(`ok ${checks} — ${name}`);
}

function setEnv(key: (typeof ENV_KEYS)[number], value?: string): void {
  if (value === undefined) delete process.env[key];
  else Reflect.set(process.env, key, value);
}

function setSupabaseEnv(nodeEnv: string, url?: string, anonKey?: string): void {
  setEnv("NODE_ENV", nodeEnv);
  setEnv("NEXT_PUBLIC_SUPABASE_URL", url);
  setEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", anonKey);
}

async function configuredHeaders() {
  assert.equal(typeof nextConfig.headers, "function");
  if (typeof nextConfig.headers !== "function") return [];
  const rules = await nextConfig.headers();
  assert.equal(rules.length, 1);
  assert.equal(rules[0]?.source, "/:path*");
  return rules[0]?.headers ?? [];
}

function request(pathname: string): NextRequest {
  return new NextRequest(`https://privatechat.test${pathname}`);
}

async function main(): Promise<void> {
  const originalFetch = globalThis.fetch;
  // Chặn mọi network call: anonymous auth guard không cần Supabase/DB thật.
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: "offline QA" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });

  try {
    const { proxy } = await import("../../proxy");

    await check("CSP and baseline security headers stay global", async () => {
      setEnv("NODE_ENV", "production");
      setEnv("PRODUCTION_HSTS");
      const headers = await configuredHeaders();
      const values = new Map(headers.map((header) => [header.key, header.value]));
      const csp = values.get("Content-Security-Policy");
      assert.ok(csp);
      for (const directive of [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "frame-ancestors 'none'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ]) {
        assert.ok(csp.includes(directive), `missing CSP directive: ${directive}`);
      }
      assert.equal(values.get("X-Frame-Options"), "DENY");
      assert.equal(values.get("X-Content-Type-Options"), "nosniff");
      assert.equal(
        values.get("Referrer-Policy"),
        "strict-origin-when-cross-origin",
      );
      assert.equal(
        values.get("Permissions-Policy"),
        "camera=(self), microphone=(self), geolocation=(), display-capture=()",
      );
    });

    await check("HSTS requires production and PRODUCTION_HSTS=1", async () => {
      const cases = [
        ["production", "1", "max-age=31536000; includeSubDomains"],
        ["production", undefined, undefined],
        ["production", "0", undefined],
        ["development", "1", undefined],
        ["test", "1", undefined],
      ] as const;
      for (const [nodeEnv, flag, expected] of cases) {
        setEnv("NODE_ENV", nodeEnv);
        setEnv("PRODUCTION_HSTS", flag);
        const headers = await configuredHeaders();
        const hsts = headers.find(
          (header) => header.key === "Strict-Transport-Security",
        );
        assert.equal(hsts?.value, expected, `${nodeEnv}/${flag ?? "unset"}`);
      }
    });

    await check("anonymous /games redirects to /login without a live DB", async () => {
      setSupabaseEnv(
        "test",
        "https://offline.supabase.co",
        "offline-anon-key",
      );
      const response = await proxy(request("/games"));
      assert.equal(response.status, 302);
      const location = new URL(response.headers.get("location") ?? "");
      assert.equal(location.pathname, "/login");
      assert.equal(location.searchParams.get("next"), "/games");
    });

    await check("new and existing protected prefixes redirect anonymously", async () => {
      setSupabaseEnv(
        "test",
        "https://offline.supabase.co",
        "offline-anon-key",
      );
      for (const pathname of [
        "/games/session-1",
        "/contacts",
        "/contacts/pending",
        "/calls",
        "/calls/history",
        "/chats",
        "/new",
        "/chat/conv-1",
        "/call/call-1",
        "/settings",
        "/family",
      ]) {
        const response = await proxy(request(pathname));
        assert.equal(response.status, 302, pathname);
        const location = new URL(response.headers.get("location") ?? "");
        assert.equal(location.pathname, "/login", pathname);
        assert.equal(location.searchParams.get("next"), pathname);
      }
    });

    await check("protected prefixes do not overmatch similar public paths", async () => {
      setSupabaseEnv(
        "test",
        "https://offline.supabase.co",
        "offline-anon-key",
      );
      for (const pathname of ["/gamespace", "/contacts-old", "/callsign"]) {
        const response = await proxy(request(pathname));
        assert.equal(response.status, 200, pathname);
      }
    });

    await check("production missing Supabase env fails closed with 500", async () => {
      const cases = [
        [undefined, undefined],
        ["https://offline.supabase.co", undefined],
        [undefined, "offline-anon-key"],
      ] as const;
      for (const [url, anonKey] of cases) {
        setSupabaseEnv("production", url, anonKey);
        const response = await proxy(request("/games"));
        assert.equal(response.status, 500);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.doesNotMatch(await response.text(), /<html/i);
      }
    });

    await check("development missing Supabase env remains fail-open", async () => {
      setSupabaseEnv("development");
      const response = await proxy(request("/games"));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("x-middleware-next"), "1");
    });
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of ENV_KEYS) setEnv(key, originalEnv[key]);
  }

  console.log(`\nw2l-headers: ${checks} checks passed`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
