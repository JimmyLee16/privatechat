import type { NextConfig } from "next";
import { withSerwist } from "@serwist/turbopack";

// M13 (audit 2026-10-01) — security headers áp cho mọi route.
// - script-src 'unsafe-inline' là hạn chế tạm: Next inject inline bootstrap
//   scripts + theme script trong app/layout.tsx. Next 16 hỗ trợ nonce qua
//   proxy nhưng yêu cầu dynamic render mọi page; HTML đã cache qua Serwist có
//   thể mang nonce cũ và không khớp response mới. Cần thiết kế lại navigation
//   cache của SW cùng CSP trước khi bỏ unsafe-inline (app/sw.ts ngoài W2-L).
//   CSP vẫn chặn clickjacking (frame-ancestors), object/base/form injection.
// - connect-src: https/wss Supabase (REST + Realtime). Emoji data vi đã
//   vendored (public/vendor/emoji-vi.json — M15) → không còn CDN runtime.
// - Permissions-Policy: camera/mic (self) cho cuộc gọi WebRTC.
// - HSTS chỉ bật tường minh bằng PRODUCTION_HSTS=1 ở production, sau khi HTTPS
//   domain và mọi subdomain đã được xác nhận. Flag phải có khi load Next config.
const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' blob: data:",
      "font-src 'self'",
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
      "worker-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; "),
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(self), geolocation=(), display-capture=()",
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // M13: tắt X-Powered-By.
  poweredByHeader: false,
  async headers() {
    const headers = [...securityHeaders];
    if (
      process.env.NODE_ENV === "production" &&
      process.env.PRODUCTION_HSTS === "1"
    ) {
      headers.push({
        key: "Strict-Transport-Security",
        value: "max-age=31536000; includeSubDomains",
      });
    }
    return [{ source: "/:path*", headers }];
  },
};

export default withSerwist(nextConfig);
