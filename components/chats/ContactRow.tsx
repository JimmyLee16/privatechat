"use client";
import { Avatar } from "@/components/ui/Avatar";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/utils/cn";
import type { PresenceState } from "@/lib/hooks/use-presence";

/** 1 liên hệ trong NewChatSheet/AddMemberSheet — luôn selectable (contact
 *  chưa duyệt của con tạo conv gated 0022 — tag cảnh báo, không disable). */
export function ContactRow({
  emoji,
  bg,
  path,
  name,
  username,
  tag,
  tagTone = "accent",
  presence,
  selected,
  onToggle,
}: {
  emoji: string;
  bg: string;
  path?: string | null;
  name: string;
  username: string;
  tag?: string;
  /** amber = cảnh báo gate ba mẹ (cần duyệt / đang chờ) */
  tagTone?: "accent" | "amber";
  presence?: PresenceState;
  selected?: boolean;
  onToggle?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="flex w-full items-center justify-between gap-3 p-3 text-left transition-colors hover:bg-foreground/[0.03] active:bg-foreground/[0.05]"
    >
      <div className="flex min-w-0 items-center gap-3">
        <Avatar emoji={emoji} bg={bg} path={path} size="md" presence={presence} />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-[15px] font-extrabold text-foreground">
              {name}
            </h3>
            {tag ? (
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-bold",
                  tagTone === "amber"
                    ? "border border-amber-400/30 bg-amber-400/10 text-amber-600 dark:text-amber-300"
                    : "bg-accent/10 text-accent",
                )}
              >
                {tagTone === "amber" ? <Icon name="hourglass" size={10} /> : null}
                {tag}
              </span>
            ) : null}
          </div>
          <p className="truncate text-xs font-medium text-foreground/50">
            @{username}
          </p>
        </div>
      </div>
      <span
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-all",
          selected
            ? "conv-accent-bg bg-accent text-white shadow-sm"
            : "border-2 border-foreground/20",
        )}
      >
        {selected ? <Icon name="check" size={14} /> : null}
      </span>
    </button>
  );
}
