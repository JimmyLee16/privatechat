import { spawnSync } from "node:child_process";
import { createSerwistRoute } from "@serwist/turbopack";

// Revision giúp version hoá precached pages (tránh cache cũ)
const revision =
  spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf-8" }).stdout?.trim() ||
  crypto.randomUUID();

// Service worker được build + phục vụ tại /serwist/sw.js (Turbopack recipe)
// ⚠️ Lưu ý khi deploy Vercel: route này cần chạy lúc build (force-static) —
// xem https://github.com/serwist/serwist/issues/360 nếu gặp lỗi runtime.
export const { dynamic, dynamicParams, revalidate, generateStaticParams, GET } =
  createSerwistRoute({
    additionalPrecacheEntries: [{ url: "/~offline", revision }],
    swSrc: "app/sw.ts",
    useNativeEsbuild: true,
    // Sticker KHÔNG precache — để install size không phình khi thêm pack.
    // sw.ts có runtime CacheFirst riêng cho /stickers/ (tải on-demand,
    // cache offline sau lần dùng đầu).
    globIgnores: ["public/stickers/**"],
  });
