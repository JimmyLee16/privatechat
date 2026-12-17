"use client";

import type { ReactNode } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { Icon, type IconName } from "@/components/ui/Icon";

// ---- Primitives nội bộ cho components/family ----
// Ui primitives (components/ui/*) đang là stub của A1 — khi A1 xong, các
// primitive dưới đây có thể swap sang import từ ui/ mà không đổi API.

/** Pastel gradient cho emoji avatar theo `avatar_bg` key (conv theme palette). */
export function emojiBgClass(bg?: string | null): string {
  switch (bg) {
    case "peach":
      return "from-amber-400/30 via-orange-400/25 to-rose-400/20 border-orange-400/30";
    case "lavender":
      return "from-violet-400/30 via-indigo-400/25 to-sky-400/20 border-violet-400/30";
    case "mint":
      return "from-emerald-400/30 via-teal-400/25 to-sky-400/20 border-emerald-400/30";
    case "pink":
      return "from-pink-400/30 via-rose-400/25 to-fuchsia-400/20 border-pink-400/30";
    case "sky":
      return "from-sky-400/30 via-blue-400/25 to-indigo-400/20 border-sky-400/30";
    case "sunshine":
      return "from-yellow-400/30 via-amber-400/25 to-orange-400/20 border-yellow-400/30";
    default:
      return "from-sky-400/20 via-indigo-400/15 to-rose-400/10 border-line";
  }
}

/** Avatar thống nhất cho family/games: ảnh nếu có path, fallback emoji + nền. */
export function EmojiAvatar({
  emoji,
  bg,
  path,
  size = 52,
  online,
}: {
  emoji?: string | null;
  bg?: string | null;
  path?: string | null;
  size?: number;
  online?: boolean;
}) {
  return (
    <Avatar
      emoji={emoji ?? "🙂"}
      bg={bg}
      path={path}
      size={size}
      presence={online === true ? "online" : undefined}
    />
  );
}

/** Toggle pill ≥44px touch (thay ui/Switch khi stub). */
export function Toggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex items-center shrink-0 w-12 h-7 rounded-full transition-colors duration-200 ease-in-out p-1 min-h-[28px]
        ${checked ? "bg-accent" : "bg-surface-2"}
        ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
    >
      <span
        className={`w-5 h-5 bg-white rounded-full shadow-md transition-transform duration-200 ease-in-out ${
          checked ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  );
}

/** Section heading nhỏ uppercase. */
export function SectionTitle({
  icon,
  children,
  trailing,
}: {
  icon?: IconName;
  children: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between px-1">
      <div className="flex items-center gap-2">
        {icon && <Icon name={icon} size={18} className="text-accent" />}
        <span className="text-xs font-bold uppercase tracking-wider text-foreground/60">
          {children}
        </span>
      </div>
      {trailing}
    </div>
  );
}

/** Card nền surface bo 24px theo design. */
export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`bg-surface border border-line rounded-3xl shadow-sm ${className}`}
    >
      {children}
    </div>
  );
}

/** "2 giờ trước" / "Hôm qua" — relative time ngắn tiếng Việt. */
export function timeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  const diff = Date.now() - t;
  const m = Math.floor(diff / 60000);
  if (m < 1) return "Vừa xong";
  if (m < 60) return `${m} phút trước`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} giờ trước`;
  const d = Math.floor(h / 24);
  if (d === 1) return "Hôm qua";
  if (d < 7) return `${d} ngày trước`;
  return new Date(iso).toLocaleDateString("vi-VN");
}

/** Nhãn bố/mẹ (0030 parent_title) — display-only. Badge kèm 🛡️. */
export function parentTitleBadge(t?: string | null): string {
  if (t === "dad") return "Bố 🛡️";
  if (t === "mom") return "Mẹ 🛡️";
  return "Phụ huynh 🛡️";
}

/** Tag plain cho search list (ContactRow) — không icon. */
export function parentTitleTag(t?: string | null): string {
  if (t === "dad") return "Bố";
  if (t === "mom") return "Mẹ";
  return "Phụ huynh";
}

/** Nhãn vai trò family (redesign role) — dad/mom/child/family_member. */
export function roleLabel(role: string): string {
  if (role === "dad") return "Bố";
  if (role === "mom") return "Mẹ";
  if (role === "child") return "Con";
  if (role === "family_member") return "Thành viên";
  return "Thành viên";
}
