import assert from "node:assert/strict";
import { build } from "esbuild";

type RouteModule = typeof import("../../app/api/call/ice/route");
type RtcModule = typeof import("../../lib/call/rtc");

const NOW = Date.parse("2026-11-24T12:00:00.000Z");
const DEFAULT_TTL_MS = 50 * 60_000;
const ENV_KEYS = [
  "NODE_ENV",
  "METERED_DOMAIN",
  "METERED_SECRET_KEY",
  "CLOUDFLARE_TURN_KEY_ID",
  "CLOUDFLARE_TURN_API_TOKEN",
  "TURN_URL",
  "TURN_USERNAME",
  "TURN_CREDENTIAL",
  "NEXT_PUBLIC_TURN_URL",
  "NEXT_PUBLIC_TURN_USERNAME",
  "NEXT_PUBLIC_TURN_CREDENTIAL",
] as const;

type EnvKey = (typeof ENV_KEYS)[number];
interface IceResponse {
  error?: string;
  iceServers?: RTCIceServer[];
  expiresAt?: number;
}

let checks = 0;
let moduleId = 0;
const logs: string[] = [];

async function check(
  name: string,
  run: () => void | Promise<void>,
): Promise<void> {
  await run();
  checks += 1;
  console.log(`ok ${checks} — ${name}`);
}

function setEnv(key: EnvKey, value?: string): void {
  if (value === undefined) delete process.env[key];
  else Reflect.set(process.env, key, value);
}

function clearTurnEnv(): void {
  for (const key of ENV_KEYS) setEnv(key);
}

function request(): Request {
  return new Request("https://privatechat.test/api/call/ice", {
    method: "POST",
  });
}

async function body(response: Response): Promise<IceResponse> {
  return (await response.json()) as IceResponse;
}

function assertNoStore(response: Response): void {
  assert.equal(response.headers.get("cache-control"), "no-store");
}

async function bundle(entryPoint: string, routeStubs = false): Promise<string> {
  const result = await build({
    absWorkingDir: process.cwd(),
    entryPoints: [entryPoint],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    write: false,
    logLevel: "silent",
    plugins: routeStubs
      ? [
          {
            name: "w5-turn-offline-stubs",
            setup(pluginBuild) {
              pluginBuild.onResolve(
                { filter: /^@\/lib\/keys\/config$/ },
                () => ({ path: "keys-config", namespace: "w5-stub" }),
              );
              pluginBuild.onResolve(
                { filter: /^@\/lib\/rate-limit$/ },
                () => ({ path: "rate-limit", namespace: "w5-stub" }),
              );
              pluginBuild.onLoad(
                { filter: /^keys-config$/, namespace: "w5-stub" },
                () => ({
                  loader: "ts",
                  contents: `
                    export async function requireSessionUser() {
                      return { id: "qa-user" };
                    }
                    export function jsonError(message, status) {
                      return Response.json(
                        { error: message },
                        { status, headers: { "Cache-Control": "no-store" } },
                      );
                    }
                  `,
                }),
              );
              pluginBuild.onLoad(
                { filter: /^rate-limit$/, namespace: "w5-stub" },
                () => ({
                  loader: "ts",
                  contents: `
                    export function rateLimit() {
                      return { ok: true, retryAfterSec: 0 };
                    }
                  `,
                }),
              );
            },
          },
        ]
      : [],
  });
  const source = result.outputFiles?.[0]?.text;
  assert.ok(source, `no bundle output for ${entryPoint}`);
  return source;
}

async function instantiate<T>(source: string): Promise<T> {
  // URL duy nhất = module instance mới, reset provider/client cache giữa các case.
  const tagged = `${source}\n// w5-turn instance ${++moduleId}`;
  const url = `data:text/javascript;base64,${Buffer.from(tagged).toString("base64")}`;
  return (await import(url)) as T;
}

async function main(): Promise<void> {
  const originalFetch = globalThis.fetch;
  const originalDateNow = Date.now;
  const originalAbortTimeout = AbortSignal.timeout;
  const originalWarn = console.warn;
  const originalInfo = console.info;
  const originalError = console.error;
  const originalEnv = Object.fromEntries(
    ENV_KEYS.map((key) => [key, process.env[key]]),
  ) as Record<EnvKey, string | undefined>;

  console.warn = (...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  };
  console.info = (...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  };
  console.error = (...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  };

  try {
    clearTurnEnv();
    Date.now = () => NOW;
    // Bundle local, alias auth/rate-limit sang stub: tuyệt đối không DB/live IO.
    const [routeSource, rtcSource] = await Promise.all([
      bundle("app/api/call/ice/route.ts", true),
      bundle("lib/call/rtc.ts"),
    ]);

    await check("production Cloudflare success preserves no-store, TTL and cache", async () => {
      clearTurnEnv();
      setEnv("NODE_ENV", "production");
      setEnv("CLOUDFLARE_TURN_KEY_ID", "qa-cloudflare-key");
      setEnv("CLOUDFLARE_TURN_API_TOKEN", "qa-cloudflare-token");
      const route = await instantiate<RouteModule>(routeSource);
      let fetches = 0;
      globalThis.fetch = async (input, init) => {
        fetches += 1;
        assert.equal(
          String(input),
          "https://rtc.live.cloudflare.com/v1/turn/keys/qa-cloudflare-key/credentials/generate-ice-servers",
        );
        assert.equal(init?.method, "POST");
        assert.equal(init?.cache, "no-store");
        assert.ok(init?.signal);
        assert.equal(init.signal.aborted, false);
        assert.equal(
          new Headers(init.headers).get("authorization"),
          "Bearer qa-cloudflare-token",
        );
        assert.deepEqual(JSON.parse(String(init.body)), { ttl: 3_600 });
        return Response.json({
          iceServers: [
            {
              urls: [
                "turns:turn.example.test:5349?transport=tcp",
                "turn:turn.example.test:53?transport=udp",
              ],
              username: "ephemeral-cf-user",
              credential: "ephemeral-cf-pass",
            },
            { urls: "stun:provider.example.test:3478" },
          ],
        });
      };

      const first = await route.POST(request());
      assert.equal(first.status, 200);
      assertNoStore(first);
      const firstBody = await body(first);
      assert.equal(firstBody.expiresAt, NOW + DEFAULT_TTL_MS);
      assert.equal(firstBody.iceServers?.length, 5);
      const turn = firstBody.iceServers?.find((server) => {
        const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
        return urls.some((url) => url.startsWith("turn"));
      });
      assert.deepEqual(turn?.urls, [
        "turns:turn.example.test:5349?transport=tcp",
      ]);

      const second = await route.POST(request());
      assert.equal(second.status, 200);
      assertNoStore(second);
      assert.equal(fetches, 1, "fresh provider cache must be reused");
    });

    await check("production Metered provider error never falls back to static TURN", async () => {
      clearTurnEnv();
      setEnv("NODE_ENV", "production");
      setEnv("METERED_DOMAIN", "metered.example.test");
      setEnv("METERED_SECRET_KEY", "qa-metered-secret");
      setEnv("TURN_URL", "turn:static.example.test:3478");
      setEnv("TURN_USERNAME", "static-user");
      setEnv("TURN_CREDENTIAL", "static-pass");
      const route = await instantiate<RouteModule>(routeSource);
      let fetches = 0;
      globalThis.fetch = async (input, init) => {
        fetches += 1;
        assert.match(String(input), /credential\?secretKey=/);
        assert.equal(init?.cache, "no-store");
        assert.ok(init?.signal);
        return Response.json({ error: "qa provider down" }, { status: 503 });
      };
      const response = await route.POST(request());
      assert.equal(response.status, 503);
      assertNoStore(response);
      assert.deepEqual(await body(response), {
        error: "turn_provider_unavailable",
      });
      assert.equal(fetches, 1);
    });

    await check("production provider timeout is bounded and fails closed", async () => {
      clearTurnEnv();
      setEnv("NODE_ENV", "production");
      setEnv("CLOUDFLARE_TURN_KEY_ID", "qa-cloudflare-key");
      setEnv("CLOUDFLARE_TURN_API_TOKEN", "qa-cloudflare-token");
      const route = await instantiate<RouteModule>(routeSource);
      let timeoutMs = 0;
      AbortSignal.timeout = (ms) => {
        timeoutMs = ms;
        return AbortSignal.abort(new DOMException("qa timeout", "TimeoutError"));
      };
      globalThis.fetch = async (_input, init) => {
        assert.ok(init?.signal?.aborted);
        throw init.signal.reason;
      };
      const response = await route.POST(request());
      assert.equal(response.status, 503);
      assertNoStore(response);
      assert.deepEqual(await body(response), {
        error: "turn_provider_unavailable",
      });
      assert.equal(timeoutMs, 8_000);
      AbortSignal.timeout = originalAbortTimeout;
    });

    await check("production missing ephemeral config returns an explicit 503", async () => {
      clearTurnEnv();
      setEnv("NODE_ENV", "production");
      const route = await instantiate<RouteModule>(routeSource);
      globalThis.fetch = async () => {
        assert.fail("missing config must not call a provider");
      };
      const response = await route.POST(request());
      assert.equal(response.status, 503);
      assertNoStore(response);
      assert.deepEqual(await body(response), { error: "turn_not_configured" });
    });

    await check("production rejects static and legacy NEXT_PUBLIC TURN fallback", async () => {
      for (const legacy of [false, true]) {
        clearTurnEnv();
        setEnv("NODE_ENV", "production");
        setEnv(legacy ? "NEXT_PUBLIC_TURN_URL" : "TURN_URL", "turn:static.example.test:3478");
        setEnv(
          legacy ? "NEXT_PUBLIC_TURN_USERNAME" : "TURN_USERNAME",
          "static-user",
        );
        setEnv(
          legacy ? "NEXT_PUBLIC_TURN_CREDENTIAL" : "TURN_CREDENTIAL",
          "static-pass",
        );
        const route = await instantiate<RouteModule>(routeSource);
        globalThis.fetch = async () => {
          assert.fail("static-only production config must not call a provider");
        };
        const response = await route.POST(request());
        assert.equal(response.status, 503);
        assertNoStore(response);
        assert.deepEqual(await body(response), { error: "turn_not_configured" });
      }
    });

    await check("development keeps static TURN and STUN-only fallbacks", async () => {
      clearTurnEnv();
      setEnv("NODE_ENV", "development");
      setEnv("TURN_URL", "turn:static.example.test:3478");
      setEnv("TURN_USERNAME", "static-user");
      setEnv("TURN_CREDENTIAL", "static-pass");
      const staticRoute = await instantiate<RouteModule>(routeSource);
      globalThis.fetch = async () => {
        assert.fail("development static fallback must not call a provider");
      };
      const staticResponse = await staticRoute.POST(request());
      assert.equal(staticResponse.status, 200);
      assertNoStore(staticResponse);
      const staticBody = await body(staticResponse);
      assert.equal(staticBody.iceServers?.length, 4);
      assert.equal(staticBody.expiresAt, NOW + DEFAULT_TTL_MS);
      assert.equal(staticBody.iceServers?.[3]?.username, "static-user");

      clearTurnEnv();
      setEnv("NODE_ENV", "development");
      const stunRoute = await instantiate<RouteModule>(routeSource);
      const stunResponse = await stunRoute.POST(request());
      assert.equal(stunResponse.status, 200);
      assertNoStore(stunResponse);
      assert.equal((await body(stunResponse)).iceServers?.length, 3);
    });

    await check("client accepts ephemeral TURN and honors response expiry", async () => {
      clearTurnEnv();
      setEnv("NODE_ENV", "production");
      const rtc = await instantiate<RtcModule>(rtcSource);
      let fetches = 0;
      globalThis.fetch = async (input, init) => {
        fetches += 1;
        assert.equal(String(input), "/api/call/ice");
        assert.equal(init?.method, "POST");
        assert.equal(init?.cache, "no-store");
        return Response.json({
          iceServers: [
            { urls: "stun:stun.example.test:3478" },
            {
              urls: "turns:turn.example.test:5349",
              username: "ephemeral-cf-user",
              credential: "ephemeral-cf-pass",
            },
          ],
          expiresAt: Date.now() + 10_000,
        });
      };
      assert.equal((await rtc.fetchIceServers()).length, 2);
      assert.equal((await rtc.fetchIceServers()).length, 2);
      assert.equal(fetches, 1, "fresh client cache must be reused");
      Date.now = () => NOW + 10_000;
      assert.equal((await rtc.fetchIceServers()).length, 2);
      assert.equal(fetches, 2, "credential must refresh at server expiry");
      Date.now = () => NOW;
    });

    await check("client rejects production route errors and STUN-only success", async () => {
      clearTurnEnv();
      setEnv("NODE_ENV", "production");
      const errorRtc = await instantiate<RtcModule>(rtcSource);
      globalThis.fetch = async () =>
        Response.json({ error: "turn_provider_unavailable" }, { status: 503 });
      await assert.rejects(errorRtc.fetchIceServers(), /HTTP 503/);

      const stunRtc = await instantiate<RtcModule>(rtcSource);
      globalThis.fetch = async () =>
        Response.json({
          iceServers: [{ urls: "stun:stun.example.test:3478" }],
          expiresAt: NOW + DEFAULT_TTL_MS,
        });
      await assert.rejects(stunRtc.fetchIceServers(), /no TURN server/);
    });

    await check("client development route error keeps STUN-only fallback", async () => {
      clearTurnEnv();
      setEnv("NODE_ENV", "development");
      const rtc = await instantiate<RtcModule>(rtcSource);
      globalThis.fetch = async () =>
        Response.json({ error: "offline qa" }, { status: 503 });
      const servers = await rtc.fetchIceServers();
      assert.equal(servers.length, 3);
      assert.ok(
        servers.every((server) => String(server.urls).startsWith("stun:")),
      );
    });

    await check("route logs never expose provider or static credentials", () => {
      const output = logs.join("\n");
      for (const secret of [
        "qa-cloudflare-token",
        "qa-metered-secret",
        "qa-metered-api-key",
        "ephemeral-cf-pass",
        "static-user",
        "static-pass",
      ]) {
        assert.equal(output.includes(secret), false, `logged credential: ${secret}`);
      }
    });
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = originalDateNow;
    AbortSignal.timeout = originalAbortTimeout;
    console.warn = originalWarn;
    console.info = originalInfo;
    console.error = originalError;
    for (const key of ENV_KEYS) setEnv(key, originalEnv[key]);
  }

  console.log(`\nw5-turn: ${checks} checks passed`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
