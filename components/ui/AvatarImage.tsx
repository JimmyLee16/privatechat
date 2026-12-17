"use client";

// AvatarImage — avatar ẢNH (profiles.avatar_url = storage path, plaintext —
// hợp đồng thiết kế trong lib/account/avatar.ts). Tải objectURL lazy + cache
// module; đang tải → spinner mờ; fail / không có path → fallback <Avatar>
// emoji hiện có. Song song với components/ui/Avatar — KHÔNG thay thế.

import { fetchAvatarObjectUrl } from "@/lib/account/avatar";
import { cn } from "@/lib/utils/cn";
import { useEffect, useState } from "react";
import { Avatar, type AvatarSize } from "./Avatar";
import { Spinner } from "./Spinner";

/** Map số px → AvatarSize enum gần nhất cho fallback emoji. */
function nearestAvatarSize(px: number): AvatarSize {
  if (px <= 32) return "xs";
  if (px <= 44) return "sm";
  if (px <= 52) return "md";
  if (px <= 76) return "lg";
  return "xl";
}

// ── L8: whitelist input trước khi avatar chạm network/DOM ────────────────────
// profiles.avatar_url là USER-CONTROLLED (profiles_update own row) — giá trị
// độc ("https://evil.tld/track.gif", "../..", "data:text/html…") không được
// phép trở thành request network hay storage key.

/**
 * Path storage hợp lệ cho avatar — theo hợp đồng `avatars/{uid}/{ts}.jpg`
 * (lib/account/avatar.ts + 0036). Chặt: prefix avatars/, mỗi segment chỉ
 * [A-Za-z0-9._-], không "..", không scheme/leading-slash. Path không hợp lệ
 * → KHÔNG gọi storage (tránh biến avatar_url thành object key lạ).
 */
export function isSafeAvatarPath(path: string): boolean {
  if (path.length === 0 || path.length > 256) return false;
  if (!path.startsWith("avatars/")) return false;
  if (path.includes("..") || path.includes("\\")) return false;
  return /^avatars\/[A-Za-z0-9._\-/]+$/.test(path);
}

/** Host được phép render <img src> trực tiếp — Supabase project + localhost dev. */
function allowedAvatarHosts(): Set<string> {
  const hosts = new Set<string>(["localhost", "127.0.0.1", "[::1]"]);
  try {
    const supa = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (supa) hosts.add(new URL(supa).hostname);
  } catch {
    /* env malformed → chỉ còn localhost */
  }
  return hosts;
}

/**
 * Validate URL render thẳng trong <img src> (callsite KHÔNG đi qua storage
 * path). Trả URL nguyên nếu an toàn, null nếu không → caller fallback emoji.
 * Cho phép: same-origin path `/…` (không `//`), `blob:`/`data:image/*` (không
 * sinh request ra ngoài), `https:` tới host whitelist (Supabase storage public
 * / signed URL nếu sau này dùng), `http://localhost` dev.
 */
export function safeAvatarUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  // Same-origin absolute path — không phải protocol-relative `//host`.
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  if (url.startsWith("blob:")) return url;
  if (url.startsWith("data:image/")) return url;
  try {
    const u = new URL(url);
    if (u.protocol === "https:" && allowedAvatarHosts().has(u.hostname)) {
      return url;
    }
    if (
      u.protocol === "http:" &&
      (u.hostname === "localhost" ||
        u.hostname === "127.0.0.1" ||
        u.hostname === "[::1]")
    ) {
      return url;
    }
  } catch {
    /* không parse được → invalid */
  }
  return null;
}

export function AvatarImage({
  path,
  size,
  emoji,
  bg,
  className,
}: {
  /** Path storage trong profiles.avatar_url — null → fallback emoji. */
  path?: string | null;
  /** Kích thước hiển thị (px, hình tròn). */
  size: number;
  /** Emoji + nền gradient fallback khi không có / lỗi ảnh. */
  emoji: string;
  bg?: string;
  className?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  // L8: avatar_url user-controlled — chỉ fetch path đúng hợp đồng storage.
  const safePath = path && isSafeAvatarPath(path) ? path : null;

  // Path đổi → reset ngay trong render (adjust-during-render) thay vì
  // setState đồng bộ trong effect (lint react-hooks/set-state-in-effect).
  const [prevPath, setPrevPath] = useState(safePath);
  if (prevPath !== safePath) {
    setPrevPath(safePath);
    setUrl(null);
    setFailed(false);
  }

  useEffect(() => {
    let alive = true;
    if (!safePath) return;
    void fetchAvatarObjectUrl(safePath).then((u) => {
      if (!alive) return;
      if (u) setUrl(u);
      else setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [safePath]);

  if (!safePath || failed) {
    return (
      <Avatar
        emoji={emoji}
        bg={bg}
        size={nearestAvatarSize(size)}
        className={className}
      />
    );
  }

  if (!url) {
    return (
      <div
        className={cn(
          "flex shrink-0 select-none items-center justify-center rounded-full border border-white/10 bg-surface-2 text-foreground/30 shadow-inner",
          className,
        )}
        style={{ width: size, height: size }}
      >
        <Spinner size={Math.max(14, Math.round(size / 4))} />
      </div>
    );
  }

    return (
      // objectURL động (blob local) — next/image không tối ưu được, tắt
      // rule next/img tường minh cho đúng use case này.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
      alt="Ảnh đại diện"
      width={size}
      height={size}
      className={cn(
        "shrink-0 select-none rounded-full border border-white/10 object-cover shadow-inner",
        className,
      )}
      onError={() => setFailed(true)}
    />
  );
}
