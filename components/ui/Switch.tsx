"use client";
import { cn } from "@/lib/utils/cn";

/** iOS-style toggle — button role=switch, ≥44px hit area */
export function Switch({
  checked,
  onChange,
  disabled,
  label,
  className,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center disabled:opacity-40",
        className,
      )}
    >
      <span
        className={cn(
          "relative h-7 w-12 rounded-full transition-colors duration-200",
          checked ? "conv-accent-bg bg-accent" : "bg-foreground/20",
        )}
      >
        <span
          className={cn(
            "absolute top-[3px] left-[3px] h-[22px] w-[22px] rounded-full bg-white shadow-md transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)]",
            checked && "translate-x-5",
          )}
        />
      </span>
    </button>
  );
}
