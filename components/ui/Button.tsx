"use client";
import { cn } from "@/lib/utils/cn";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "surface" | "ghost" | "danger" | "outline";
export type ButtonSize = "sm" | "md" | "lg";

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-[linear-gradient(135deg,var(--conv-a,#38bdf8),var(--conv-b,#2563eb))] text-[var(--conv-ink,#fff)] font-extrabold shadow-lg shadow-sky-500/20 hover:brightness-110",
  surface:
    "bg-surface-2 text-foreground border border-line font-bold hover:brightness-105",
  outline:
    "bg-surface text-foreground border border-line font-bold hover:bg-surface-2",
  ghost: "text-foreground/80 font-bold hover:bg-surface-2",
  danger:
    "bg-red-500/10 text-red-500 dark:text-red-400 border border-red-500/25 font-bold hover:bg-red-500/15",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-9 px-4 text-sm rounded-full gap-1.5",
  md: "h-11 px-5 text-sm rounded-full gap-2",
  lg: "h-[52px] px-6 text-[15px] rounded-full gap-2",
};

export function Button({
  variant = "primary",
  size = "md",
  loading,
  icon,
  full,
  className,
  children,
  disabled,
  ...rest
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  full?: boolean;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={cn(
        "inline-flex items-center justify-center transition-all duration-150",
        "active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none",
        "min-h-[44px] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
        VARIANTS[variant],
        SIZES[size],
        full && "w-full",
        className,
      )}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? (
        <Spinner size={16} />
      ) : (
        icon && <span className="inline-flex shrink-0">{icon}</span>
      )}
      {children}
    </button>
  );
}
