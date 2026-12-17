// M14 (security-audit-2026-10-01) — fail-fast cho WebAuthn env.
// lib/keys/config.ts có localhost defaults cho dev → production thiếu env sẽ
// ÂM THẦM verify chống rpID/origin "localhost" và attestation/assertion bị
// reject phía client với lỗi generic khó debug. Guard này chạy đầu các route
// /api/webauthn/{register,unlock}/* (những route dùng RP_ID/ORIGIN): env
// thiếu/sai → 500 với message rõ. KHÔNG log/trả giá trị env.
// Server-only.

import { jsonError } from "@/lib/keys/config";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** → mô tả vấn đề (không chứa giá trị env) hoặc null nếu hợp lệ. */
function findProblem(): string | null {
  const rpId = process.env.WEBAUTHN_RP_ID;
  const origin = process.env.WEBAUTHN_ORIGIN;
  const isProd = process.env.NODE_ENV === "production";

  // Bắt buộc set explicit — không nhận localhost fallback của config.ts,
  // mục đích guard là bắt config-drift khi deploy.
  if (!rpId?.trim()) return "WEBAUTHN_RP_ID chưa set";
  if (!origin?.trim()) return "WEBAUTHN_ORIGIN chưa set";

  // rpID = hostname thuần — không scheme/port/path/userinfo/space.
  if (/[:/@\s]/.test(rpId)) {
    return "WEBAUTHN_RP_ID phải là hostname thuần (không scheme/port/path)";
  }
  if (isProd && LOCAL_HOSTS.has(rpId)) {
    return "WEBAUTHN_RP_ID không được là localhost trong production";
  }

  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return "WEBAUTHN_ORIGIN không phải URL hợp lệ";
  }
  // WebAuthn chỉ chạy trên secure context: https, hoặc http+localhost (dev).
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return "WEBAUTHN_ORIGIN phải dùng https (http chỉ cho localhost dev)";
  }
  if (url.protocol === "http:" && !LOCAL_HOSTS.has(url.hostname)) {
    return "WEBAUTHN_ORIGIN http chỉ hợp lệ cho localhost";
  }
  if (isProd && url.protocol !== "https:") {
    return "WEBAUTHN_ORIGIN phải là https trong production";
  }
  // Origin chỉ gồm scheme://host[:port] — path/query/hash sẽ làm
  // expectedOrigin mismatch với origin browser gửi → verify luôn fail.
  if (url.pathname !== "/" || url.search || url.hash) {
    return "WEBAUTHN_ORIGIN không được chứa path/query/hash";
  }
  // Spec WebAuthn: rpID phải bằng host của origin hoặc là registrable
  // domain suffix của nó (origin "app.example.com" + rpID "example.com" OK;
  // ngược lại thì verify luôn fail → coi như misconfig).
  if (url.hostname !== rpId && !url.hostname.endsWith(`.${rpId}`)) {
    return "WEBAUTHN_RP_ID không khớp domain của WEBAUTHN_ORIGIN";
  }
  return null;
}

/**
 * Gọi đầu mỗi route /api/webauthn/{register,unlock}/* — trả Response 500 khi
 * env thiếu/sai (chi tiết lỗi log phía server), null khi OK.
 */
export function webauthnEnvGuard(): Response | null {
  const problem = findProblem();
  if (!problem) return null;
  console.error(`[webauthn] env misconfigured — ${problem}`);
  return jsonError("WebAuthn chưa được cấu hình trên server", 500);
}
