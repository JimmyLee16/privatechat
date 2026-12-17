// Cron worker cho việc xoá account: POST /api/account/delete với header
// x-deletion-worker-key (xem app/api/account/delete/route.ts nhánh worker).
// Zero-dependency, Node 20+ (dùng AbortSignal.timeout). Chạy mỗi phút bởi
// scheduler ngoài (Vercel Cron / pg_cron+pg_net), ví dụ:
//   APP_URL=https://app.example.com ACCOUNT_DELETION_WORKER_SECRET=... \
//     node scripts/cron-account-deletion.mjs
//
// Exit codes:
//   0 — HTTP < 400 và body không báo lỗi (ok !== false, không có accounts[].status
//       === "failed", errors rỗng)
//   1 — thiếu env / secret quá ngắn / HTTP >= 400 / timeout / lỗi mạng
//   2 — HTTP ok nhưng body báo thất bại (ok === false, errors non-empty,
//       hoặc có account status === "failed")
//
// Không bao giờ in secret ra stdout/stderr.

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MIN_SECRET_LENGTH = 32;
const REQUEST_TIMEOUT_MS = 20000;

export const EXIT_OK = 0;
export const EXIT_TRANSPORT = 1;
export const EXIT_BODY_FAILURE = 2;

function redact(value) {
  return typeof value === "string" ? value : JSON.stringify(value);
}

function summarizeBody(body) {
  const accounts = Array.isArray(body?.accounts) ? body.accounts : [];
  return {
    ok: body?.ok,
    accounts: accounts.map((a) => ({
      id: a?.id,
      status: a?.status,
      step: a?.step,
      attempts: a?.attempts,
      error: a?.error ?? null,
    })),
    orphanResults: body?.orphanResults,
    errors: Array.isArray(body?.errors) ? body.errors : [],
  };
}

function bodyHasFailure(body) {
  if (!body || typeof body !== "object") return false;
  if (body.ok === false) return true;
  if (Array.isArray(body.errors) && body.errors.length > 0) return true;
  if (Array.isArray(body.accounts)) {
    return body.accounts.some((a) => a && a.status === "failed");
  }
  return false;
}

/**
 * Chạy một lượt cron. Trả về exit code; không bao giờ throw ra ngoài.
 * fetchImpl mặc định gọi globalThis.fetch tại thời điểm gọi (test mock global).
 */
export async function runCron({ env = process.env, fetchImpl, log = console.log } = {}) {
  const appUrl = env.APP_URL;
  const secret = env.ACCOUNT_DELETION_WORKER_SECRET;

  if (!appUrl) {
    log("FAIL: thiếu env APP_URL");
    return EXIT_TRANSPORT;
  }
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    log(
      `FAIL: thiếu ACCOUNT_DELETION_WORKER_SECRET hoặc ngắn hơn ${MIN_SECRET_LENGTH} ký tự`,
    );
    return EXIT_TRANSPORT;
  }

  const base = appUrl.replace(/\/+$/, "");
  const url = `${base}/api/account/delete`;
  const doFetch = fetchImpl ?? ((...args) => fetch(...args));

  let response;
  try {
    response = await doFetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-deletion-worker-key": secret,
      },
      body: "{}",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      log(`FAIL: timeout sau ${REQUEST_TIMEOUT_MS}ms — ${url}`);
    } else {
      const message = error instanceof Error ? error.message : String(error);
      log(`FAIL: lỗi mạng — ${redact(message)}`);
    }
    return EXIT_TRANSPORT;
  }

  if (response.status >= 400) {
    log(`FAIL: HTTP ${response.status} — ${url}`);
    return EXIT_TRANSPORT;
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    log(`WARN: HTTP ${response.status} nhưng body không phải JSON; coi như thành công`);
    return EXIT_OK;
  }

  const summary = summarizeBody(body);
  log(
    `OK: HTTP ${response.status} — ok=${String(summary.ok)} accounts=${summary.accounts.length} errors=${summary.errors.length}`,
  );
  for (const account of summary.accounts) {
    log(
      `  account ${account.id ?? "?"} status=${account.status ?? "?"} step=${account.step ?? "?"} attempts=${account.attempts ?? "?"}`,
    );
  }
  for (const error of summary.errors) {
    log(`  error: ${redact(error)}`);
  }

  if (bodyHasFailure(body)) {
    log("FAIL: body báo xoá thất bại (ok=false / errors / account status=failed)");
    return EXIT_BODY_FAILURE;
  }
  return EXIT_OK;
}

const invokedDirectly =
  !!process.argv[1] &&
  fileURLToPath(import.meta.url) === realpathSync(process.argv[1]);

if (invokedDirectly) {
  runCron().then((code) => {
    process.exit(code);
  });
}
