import { cn } from "@/lib/utils/cn";

/** Bubble "đang soạn tin…" của peer */
export function TypingBubble({
  name,
  className,
}: {
  /** Tên người đang gõ (group) — ẩn nếu không truyền */
  name?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <div className="inline-flex items-center gap-1.5 rounded-[20px] rounded-bl-md border border-line bg-surface px-3.5 py-3 shadow-sm">
        <span className="typing-dot h-2 w-2 rounded-full bg-foreground/45" />
        <span className="typing-dot h-2 w-2 rounded-full bg-foreground/45" />
        <span className="typing-dot h-2 w-2 rounded-full bg-foreground/45" />
      </div>
      {name ? (
        <span className="text-[12px] font-bold text-foreground/45 italic">
          {name} đang soạn tin…
        </span>
      ) : null}
    </div>
  );
}
