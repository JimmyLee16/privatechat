"use client";
import { Avatar } from "@/components/ui/Avatar";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/utils/cn";
import { useChatStore } from "@/lib/stores/chat";
import { useGamesEnabled } from "@/lib/games/enabled";
import Link from "next/link";
import { SearchBar } from "./SearchBar";

const FILTERS = [
  { key: "all", label: "Tất cả" },
  { key: "unread", label: "Chưa đọc" },
  { key: "family", label: "🏡 Gia đình" },
  { key: "friends", label: "✨ Bạn bè" },
] as const;

export type ChatFilter = (typeof FILTERS)[number]["key"];

/** Header màn /chats — avatar mình + brand + nút settings + search + filter chips */
export function ChatsHeader({
  query,
  onQuery,
  filter,
  onFilter,
  unreadTotal,
}: {
  query: string;
  onQuery: (v: string) => void;
  filter: ChatFilter;
  onFilter: (f: ChatFilter) => void;
  unreadTotal: number;
}) {
  const myProfile = useChatStore((s) => (s.me ? s.profiles[s.me] : undefined));
  const gamesOn = useGamesEnabled();
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-background/90 backdrop-blur-xl safe-top">
      <div className="flex h-14 w-full items-center justify-between px-4">
        <Link
          href="/settings"
          className="flex items-center gap-3 transition-transform active:scale-95"
          aria-label="Cài đặt cá nhân"
        >
          <Avatar emoji={myProfile?.emoji ?? "🙂"} bg={myProfile?.bg ?? "bg-surface-2"} path={myProfile?.avatarUrl} size="sm" presence="online" />
          <div className="flex flex-col">
            <div className="flex items-center gap-1">
              <span className="text-lg font-black tracking-tight text-foreground">
                PrivateChat
              </span>
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-accent/15 text-accent">
                <Icon name="shield-check" size={11} />
              </span>
            </div>
            <span className="text-[10px] font-bold tracking-tight text-accent">
              🔒 Mã hoá an toàn gia đình
            </span>
          </div>
        </Link>
        <div className="flex items-center gap-2">
          {gamesOn !== false ? (
            <Link
              href="/games"
              aria-label="Trò chơi"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-foreground/60 shadow-sm transition-all hover:text-foreground active:scale-95"
            >
              <Icon name="gamepad" size={19} />
            </Link>
          ) : null}
          <Link
            href="/settings"
            aria-label="Cài đặt"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-foreground/60 shadow-sm transition-all hover:text-foreground active:scale-95"
          >
            <Icon name="tune" size={19} />
          </Link>
        </div>
      </div>
      <div className="px-4 pt-1 pb-3">
        <SearchBar value={query} onChange={onQuery} />
      </div>
      <div className="no-scrollbar flex items-center gap-2 overflow-x-auto px-4 pb-3">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => onFilter(f.key)}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold transition-all active:scale-95",
              filter === f.key
                ? "bg-accent text-accent-ink shadow-md shadow-accent/25"
                : "border border-line bg-surface text-foreground/55 hover:text-foreground",
            )}
          >
            {f.label}
            {f.key === "unread" && unreadTotal > 0 && (
              <span
                className={cn(
                  "flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-extrabold",
                  filter === "unread"
                    ? "bg-black/20 text-white"
                    : "bg-rose-500/25 text-rose-400",
                )}
              >
                {unreadTotal}
              </span>
            )}
          </button>
        ))}
      </div>
    </header>
  );
}
