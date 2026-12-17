import { cn } from "@/lib/utils/cn";
import type { PresenceState } from "@/lib/hooks/use-presence";

const COLORS: Record<PresenceState, string> = {
  online: "bg-emerald-400",
  away: "bg-amber-400",
  offline: "bg-zinc-500",
};

/** Chấm trạng thái online — đặt trong container relative của Avatar */
export function PresenceDot({
  state,
  size = 14,
  className,
}: {
  state: PresenceState;
  size?: number;
  className?: string;
}) {
  if (state === "offline") return null;
  return (
    <span
      aria-hidden
      className={cn(
        "absolute bottom-0 right-0 rounded-full border-[2.5px] border-surface",
        COLORS[state],
        state === "online" && "animate-pulse",
        className,
      )}
      style={{ width: size, height: size }}
      title={state === "online" ? "Đang hoạt động" : "Đang bận"}
    />
  );
}
