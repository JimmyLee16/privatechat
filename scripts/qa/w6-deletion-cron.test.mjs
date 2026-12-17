// QA cho scripts/cron-account-deletion.mjs — không network: mock globalThis.fetch.
// Chạy: npx --no-install tsx scripts/qa/w6-deletion-cron.test.mjs

import assert from "node:assert/strict";

import { runCron, EXIT_OK, EXIT_TRANSPORT, EXIT_BODY_FAILURE } from "../cron-account-deletion.mjs";

const SECRET = "w6-test-worker-secret-0123456789abcdef";
const APP_URL = "https://privatechat.test";

const originalFetch = globalThis.fetch;
const originalEnv = {
  APP_URL: process.env.APP_URL,
  ACCOUNT_DELETION_WORKER_SECRET: process.env.ACCOUNT_DELETION_WORKER_SECRET,
};

let checks = 0;
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      checks += 1;
      console.log(`ok ${checks} — ${name}`);
    });
}

function setEnv(overrides) {
  if (overrides.APP_URL === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = overrides.APP_URL;
  if (overrides.ACCOUNT_DELETION_WORKER_SECRET === undefined) {
    delete process.env.ACCOUNT_DELETION_WORKER_SECRET;
  } else {
    process.env.ACCOUNT_DELETION_WORKER_SECRET = overrides.ACCOUNT_DELETION_WORKER_SECRET;
  }
}

function mockFetch(impl) {
  globalThis.fetch = impl;
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function captureLog() {
  const lines = [];
  return { lines, log: (line) => lines.push(String(line)) };
}

async function main() {
  try {
    await check("success: HTTP 200 + ok=true → exit 0, đúng URL/header/body", async () => {
      setEnv({ APP_URL, ACCOUNT_DELETION_WORKER_SECRET: SECRET });
      let seen;
      mockFetch(async (url, init) => {
        seen = { url, init };
        return jsonResponse(200, {
          ok: true,
          accounts: [
            { id: "job-1", uid: "u-1", status: "done", step: "done", attempts: 3, error: null },
          ],
          orphanResults: [],
          errors: [],
        });
      });
      const { lines, log } = captureLog();
      const code = await runCron({ log });
      assert.equal(code, EXIT_OK);
      assert.equal(seen.url, `${APP_URL}/api/account/delete`);
      assert.equal(seen.init.method, "POST");
      assert.equal(seen.init.body, "{}");
      assert.equal(seen.init.headers["x-deletion-worker-key"], SECRET);
      assert.equal(seen.init.headers["content-type"], "application/json");
      assert.ok(seen.init.signal instanceof AbortSignal);
      assert.ok(lines.every((l) => !l.includes(SECRET)), "không được in secret");
    });

    await check("401 → exit 1 (HTTP semantics giữ nguyên)", async () => {
      setEnv({ APP_URL, ACCOUNT_DELETION_WORKER_SECRET: SECRET });
      mockFetch(async () => jsonResponse(401, { error: "unauthorized" }));
      const { lines, log } = captureLog();
      const code = await runCron({ log });
      assert.equal(code, EXIT_TRANSPORT);
      assert.ok(lines.some((l) => l.includes("HTTP 401")));
      assert.ok(lines.every((l) => !l.includes(SECRET)));
    });

    await check("timeout (AbortSignal.timeout) → exit 1, không throw", async () => {
      setEnv({ APP_URL, ACCOUNT_DELETION_WORKER_SECRET: SECRET });
      mockFetch(async (_url, init) => {
        assert.ok(init.signal instanceof AbortSignal);
        assert.equal(typeof init.signal.aborted, "boolean");
        throw new DOMException("The operation timed out.", "TimeoutError");
      });
      const { log } = captureLog();
      const code = await runCron({ log });
      assert.equal(code, EXIT_TRANSPORT);
    });

    await check("network error → exit 1", async () => {
      setEnv({ APP_URL, ACCOUNT_DELETION_WORKER_SECRET: SECRET });
      mockFetch(async () => {
        throw new TypeError("fetch failed");
      });
      const code = await runCron({ log: () => {} });
      assert.equal(code, EXIT_TRANSPORT);
    });

    await check("HTTP 200 nhưng accounts có status=failed → exit 2", async () => {
      setEnv({ APP_URL, ACCOUNT_DELETION_WORKER_SECRET: SECRET });
      mockFetch(async () =>
        jsonResponse(200, {
          ok: false,
          accounts: [{ id: "job-2", uid: "u-2", status: "failed", step: "storage", attempts: 2, error: "step_failed" }],
          orphanResults: [],
          errors: ["job-2 step_failed"],
        }),
      );
      const code = await runCron({ log: () => {} });
      assert.equal(code, EXIT_BODY_FAILURE);
    });

    await check("HTTP 200, ok=true nhưng errors non-empty → exit 2", async () => {
      setEnv({ APP_URL, ACCOUNT_DELETION_WORKER_SECRET: SECRET });
      mockFetch(async () =>
        jsonResponse(200, { ok: true, accounts: [], orphanResults: [], errors: ["orphan x"] }),
      );
      const code = await runCron({ log: () => {} });
      assert.equal(code, EXIT_BODY_FAILURE);
    });

    await check("thiếu ACCOUNT_DELETION_WORKER_SECRET → exit 1, không gọi fetch", async () => {
      setEnv({ APP_URL, ACCOUNT_DELETION_WORKER_SECRET: undefined });
      let called = false;
      mockFetch(async () => {
        called = true;
        return jsonResponse(200, { ok: true, accounts: [], errors: [] });
      });
      const code = await runCron({ log: () => {} });
      assert.equal(code, EXIT_TRANSPORT);
      assert.equal(called, false);
    });

    await check("secret quá ngắn (<32) → exit 1, không gọi fetch", async () => {
      setEnv({ APP_URL, ACCOUNT_DELETION_WORKER_SECRET: "short" });
      let called = false;
      mockFetch(async () => {
        called = true;
        return jsonResponse(200, { ok: true, accounts: [], errors: [] });
      });
      const code = await runCron({ log: () => {} });
      assert.equal(code, EXIT_TRANSPORT);
      assert.equal(called, false);
    });

    await check("thiếu APP_URL → exit 1, không gọi fetch", async () => {
      setEnv({ APP_URL: undefined, ACCOUNT_DELETION_WORKER_SECRET: SECRET });
      let called = false;
      mockFetch(async () => {
        called = true;
        return jsonResponse(200, { ok: true, accounts: [], errors: [] });
      });
      const code = await runCron({ log: () => {} });
      assert.equal(code, EXIT_TRANSPORT);
      assert.equal(called, false);
    });

    await check("APP_URL có trailing slash vẫn ghép đúng path", async () => {
      setEnv({ APP_URL: `${APP_URL}/`, ACCOUNT_DELETION_WORKER_SECRET: SECRET });
      let seen;
      mockFetch(async (url, init) => {
        seen = { url, init };
        return jsonResponse(200, { ok: true, accounts: [], orphanResults: [], errors: [] });
      });
      const code = await runCron({ log: () => {} });
      assert.equal(code, EXIT_OK);
      assert.equal(seen.url, `${APP_URL}/api/account/delete`);
    });
  } finally {
    globalThis.fetch = originalFetch;
    setEnv(originalEnv);
  }

  console.log(`\nw6-deletion-cron: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
