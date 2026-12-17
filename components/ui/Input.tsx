"use client";
import { cn } from "@/lib/utils/cn";
import type { InputHTMLAttributes, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export function Input({
  label,
  icon,
  trailing,
  error,
  className,
  id,
  ...rest
}: {
  label?: string;
  icon?: IconName;
  trailing?: ReactNode;
  error?: string;
} & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="space-y-1.5 text-left">
      {label ? (
        <label
          htmlFor={id}
          className="block pl-2 text-xs font-bold text-foreground/80"
        >
          {label}
        </label>
      ) : null}
      <div
        className={cn(
          "group relative flex items-center rounded-full border border-line bg-surface-2/80 px-4 py-3 transition-all duration-200",
          "focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20",
          error && "border-red-400/60",
          className,
        )}
      >
        {icon ? (
          <Icon
            name={icon}
            size={18}
            className="mr-2.5 shrink-0 text-foreground/40 transition-colors group-focus-within:text-accent"
          />
        ) : null}
        <input
          id={id}
          className="w-full border-none bg-transparent p-0 text-sm font-medium text-foreground placeholder:text-foreground/40 focus:outline-none"
          {...rest}
        />
        {trailing}
      </div>
      {error ? (
        <p className="pl-2 text-[11px] font-semibold text-red-400">{error}</p>
      ) : null}
    </div>
  );
}
