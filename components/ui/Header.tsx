"use client";
import { cn } from "@/lib/utils/cn";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Icon } from "./Icon";

/** App header — safe-top, backdrop-blur, slot back/title/trailing */
export function Header({
  title,
  subtitle,
  back,
  onBack,
  leading,
  trailing,
  center,
  className,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  /** true = nút back gọi router.back() / onBack */
  back?: boolean;
  onBack?: () => void;
  /** Slot trái custom (thay nút back) */
  leading?: ReactNode;
  trailing?: ReactNode;
  /** Căn giữa title (kiểu iOS) thay vì trái */
  center?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const backBtn = back ? (
    <button
      type="button"
      aria-label="Quay lại"
      onClick={
        onBack ??
        (() =>
          // history.state.idx = vị trí nav của App Router — idx 0 = deep-link
          // vào thẳng page → back() sẽ thoát app → fallback về /chats.
          typeof window !== "undefined" && (window.history.state?.idx ?? 0) > 0
            ? router.back()
            : router.push("/chats"))
      }
      className="-ml-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-foreground/80 transition-all active:scale-95"
    >
      <Icon name="back" size={20} />
    </button>
  ) : null;

  const titleBlock = (title || subtitle) && (
    <div
      className={cn(
        "min-w-0",
        center ? "flex flex-col items-center" : "flex-1",
      )}
    >
      {title ? (
        <h1 className="truncate text-[17px] font-extrabold tracking-tight text-foreground">
          {title}
        </h1>
      ) : null}
      {subtitle ? (
        <div className="truncate text-[11px] font-semibold text-foreground/55">
          {subtitle}
        </div>
      ) : null}
    </div>
  );

  return (
    <header
      className={cn(
        "sticky top-0 z-40 border-b border-line bg-background/90 backdrop-blur-xl",
        "safe-top",
        className,
      )}
    >
      <div className="flex min-h-[56px] w-full items-center gap-2 px-3 py-2">
        {leading ?? backBtn}
        {center ? (
          <>
            <div className="flex-1" />
            {titleBlock}
            <div className="flex-1" />
          </>
        ) : (
          titleBlock
        )}
        <div className="flex shrink-0 items-center gap-1.5">{trailing}</div>
      </div>
    </header>
  );
}
