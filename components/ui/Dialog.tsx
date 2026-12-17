"use client";
import { cn } from "@/lib/utils/cn";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMounted } from "./use-mounted";

/** Centered dialog — backdrop + pop-in, Esc/backdrop đóng */
export function Dialog({
  open,
  onClose,
  title,
  children,
  className,
}: {
  open: boolean;
  onClose?: () => void;
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const mounted = useMounted();

  useEffect(() => {
    if (!open || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!mounted || !open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-6">
      <div
        className="absolute inset-0 bg-black/55 animate-fade-in"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          "relative w-full max-w-sm rounded-3xl border border-line bg-surface p-5 shadow-2xl animate-pop",
          className,
        )}
      >
        {title ? (
          <h2 className="mb-3 text-center text-[17px] font-extrabold tracking-tight">
            {title}
          </h2>
        ) : null}
        {children}
      </div>
    </div>,
    document.body,
  );
}
