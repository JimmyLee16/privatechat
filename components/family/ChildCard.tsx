"use client";

import Link from "next/link";
import { EmojiAvatar } from "./_shared";
import { Icon } from "@/components/ui/Icon";

// ChildCard — card con trong /family: emoji avatar, tên, tag "Trẻ em 🛡️",
// subtitle stats, chevron → link sang /family/[childId].
export function ChildCard({
  name,
  username,
  emoji,
  bg,
  path,
  subtitle,
  online,
  href,
  onClick,
}: {
  name: string;
  username?: string;
  emoji?: string | null;
  bg?: string | null;
  path?: string | null;
  subtitle?: string;
  /** M12 — chấm xanh online (presence:fam scope, từ usePresence). */
  online?: boolean;
  href?: string;
  onClick?: () => void;
}) {
  const inner = (
    <div className="group relative bg-surface hover:bg-surface-2 border border-line rounded-3xl p-4 transition-all duration-200 cursor-pointer active:scale-[0.98]">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <EmojiAvatar emoji={emoji} bg={bg} path={path} size={52} online={online} />
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-base font-bold text-foreground truncate">
                {name}
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-accent/15 text-accent border border-accent/20 whitespace-nowrap inline-flex items-center gap-1">
                <Icon name="shield" size={11} />
                Trẻ em
              </span>
            </div>
            <div className="flex items-center text-xs text-foreground/60 gap-1.5">
              <Icon name="forum" size={15} className="text-accent" />
              <span className="truncate">
                {subtitle ?? (username ? `@${username}` : "")}
              </span>
            </div>
          </div>
        </div>
        <div className="w-11 h-11 rounded-full flex items-center justify-center text-foreground/40 group-hover:text-foreground transition-colors shrink-0">
          <Icon name="chevron-right" size={22} />
        </div>
      </div>
    </div>
  );

  if (href) {
    return (
      <Link href={href} className="block min-h-[44px]">
        {inner}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} className="block w-full text-left min-h-[44px]">
      {inner}
    </button>
  );
}
