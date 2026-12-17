"use client";

// Floating bottom tab bar — 4 tab chính (Danh bạ / Cuộc gọi / Chat / Cài đặt).
// Chỉ render trên chính các trang đó (whitelist pathname) — ẩn trong
// /chat/[id], /call, /family, /new… đúng chuẩn app chat.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useChatStore } from "@/lib/stores/chat";
import { cn } from "@/lib/utils/cn";
import { Icon, type IconName } from "./Icon";

const TABS: { href: string; icon: IconName; label: string }[] = [
  { href: "/contacts", icon: "users", label: "Danh bạ" },
  { href: "/calls", icon: "phone", label: "Cuộc gọi" },
  { href: "/chats", icon: "message-circle", label: "Chat" },
  { href: "/settings", icon: "settings", label: "Cài đặt" },
];

export function BottomTabs() {
  const pathname = usePathname();
  const unreadTotal = useChatStore((s) =>
    s.conversations.reduce((sum, c) => sum + c.unread, 0),
  );

  const visible = TABS.some((t) => t.href === pathname);
  if (!visible) return null;

  return (
    <nav
      aria-label="Điều hướng chính"
      className="safe-bottom fixed bottom-4 left-1/2 z-40 -translate-x-1/2"
    >
      <div className="flex items-center gap-1 rounded-full border border-line bg-surface/90 p-1.5 shadow-2xl shadow-black/40 backdrop-blur-xl">
        {TABS.map((t) => {
          const active = pathname === t.href;
          const badge = t.href === "/chats" ? unreadTotal : 0;
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex min-w-[68px] flex-col items-center gap-0.5 rounded-full px-3 py-2 transition-all active:scale-95",
                active
                  ? "bg-accent/15 text-accent"
                  : "text-foreground/50 hover:text-foreground",
              )}
            >
              <span className="relative">
                <Icon name={t.icon} size={20} />
                {badge > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-extrabold text-white">
                    {badge > 99 ? "99+" : badge}
                  </span>
                )}
              </span>
              <span className="text-[10px] font-bold leading-none">
                {t.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
