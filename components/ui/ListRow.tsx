"use client";
import { cn } from "@/lib/utils/cn";
import type { ReactNode } from "react";
import { Icon } from "./Icon";

/** Row trong list settings/info — squircle icon + title/subtitle + trailing */
export function ListRow({
  leading,
  title,
  subtitle,
  trailing,
  onClick,
  danger,
  className,
}: {
  /** Thường là <RowIcon/> hoặc <Avatar/> */
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Mặc định chevron khi có onClick; truyền Switch/badge/... */
  trailing?: ReactNode;
  onClick?: () => void;
  danger?: boolean;
  className?: string;
}) {
  const interactive = !!onClick;
  const Comp = interactive ? "button" : "div";
  return (
    <Comp
      type={interactive ? "button" : undefined}
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-3 p-4 text-left min-h-[56px]",
        interactive &&
          "hover:bg-foreground/[0.03] active:bg-foreground/[0.06] transition-colors",
        className,
      )}
    >
      {leading}
      <div className="min-w-0 flex-1">
        <div
          className={cn(
            "truncate text-[15px] font-bold",
            danger ? "text-red-500 dark:text-red-400" : "text-foreground",
          )}
        >
          {title}
        </div>
        {subtitle ? (
          <div className="truncate text-xs font-medium text-foreground/55">
            {subtitle}
          </div>
        ) : null}
      </div>
      {trailing ??
        (interactive ? (
          <Icon
            name="chevron-right"
            size={18}
            className="shrink-0 text-foreground/35"
          />
        ) : null)}
    </Comp>
  );
}

/** Squircle icon nền pastel cho ListRow */
export function RowIcon({
  emoji,
  icon,
  className,
}: {
  emoji?: string;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-line bg-surface-2 text-xl",
        className,
      )}
    >
      {emoji ?? icon}
    </div>
  );
}
