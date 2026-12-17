import { cn } from "@/lib/utils/cn";

/** Badge số tin chưa đọc — màu theo theme conv (đặt data-conv-theme ở cha) */
export function UnreadBadge({
  count,
  className,
}: {
  count: number;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "conv-accent-bg inline-flex h-[22px] min-w-[22px] shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-black text-white shadow-md animate-pop",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
