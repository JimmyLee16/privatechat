import type { ReactNode } from "react";

/** Empty state thân thiện — emoji lớn + câu khuyến khích (micro-joy §2.1) */
export function EmptyState({
  emoji = "💬",
  title,
  hint,
  action,
}: {
  emoji?: string;
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-8 py-16 text-center">
      <div className="mb-4 animate-pop text-6xl filter drop-shadow-md select-none">
        {emoji}
      </div>
      <p className="text-[15px] font-extrabold tracking-tight text-foreground">
        {title}
      </p>
      {hint ? (
        <p className="mt-1.5 max-w-[260px] text-[13px] leading-relaxed font-medium text-foreground/55">
          {hint}
        </p>
      ) : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
