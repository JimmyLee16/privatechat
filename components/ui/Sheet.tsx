"use client";
import { cn } from "@/lib/utils/cn";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMounted } from "./use-mounted";

/** Bottom sheet — drag handle, backdrop tap + Esc đóng, safe-bottom */
export function Sheet({
  open,
  onClose,
  title,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const mounted = useMounted();
  const panelRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  // Kéo xuống để đóng (drag affordance)
  const onTouchStart = (e: React.TouchEvent) => {
    drag.current = { y: e.touches[0].clientY, dy: 0 };
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (!drag.current || !panelRef.current) return;
    const dy = Math.max(0, e.touches[0].clientY - drag.current.y);
    drag.current.dy = dy;
    panelRef.current.style.transform = `translateY(${dy}px)`;
  };
  const onTouchEnd = () => {
    if (!drag.current || !panelRef.current) return;
    if (drag.current.dy > 90) onClose();
    else panelRef.current.style.transform = "";
    drag.current = null;
  };

  if (!mounted || !open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center">
      {/* backdrop */}
      <div
        className="absolute inset-0 bg-black/50 animate-fade-in"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        className={cn(
          "relative w-full max-w-md rounded-t-[28px] border-t border-line bg-surface shadow-2xl",
          "animate-sheet-up max-h-[85dvh] flex flex-col",
          className,
        )}
      >
        {/* drag handle */}
        <div
          className="flex shrink-0 cursor-grab touch-none flex-col items-center pt-2.5 pb-1"
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
        >
          <div className="h-1 w-10 rounded-full bg-foreground/25" />
        </div>
        {title ? (
          <div className="shrink-0 px-5 pt-1 pb-3 text-center text-[15px] font-extrabold tracking-tight">
            {title}
          </div>
        ) : null}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-4 safe-bottom">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
