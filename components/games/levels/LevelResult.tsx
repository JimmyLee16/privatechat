"use client";

import { useId } from "react";

export function LevelResult({
  open,
  stars,
  title,
  stats,
  hasNext,
  onReplay,
  onNext,
  onExit,
}: {
  open: boolean;
  stars: 0 | 1 | 2 | 3;
  title: string;
  stats?: readonly { label: string; value: string }[];
  hasNext: boolean;
  onReplay: () => void;
  onNext: () => void;
  onExit: () => void;
}) {
  const titleId = useId();
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-sm rounded-[28px] border border-white/10 bg-surface p-6 text-center text-foreground shadow-2xl"
      >
        <h2 id={titleId} className="text-2xl font-black tracking-tight">
          {title}
        </h2>

        <div aria-label={`${stars} trên 3 sao`} className="my-5 flex justify-center gap-2">
          {[0, 1, 2].map((star) => (
            <span
              key={`${stars}-${star}`}
              aria-hidden="true"
              className={`pc-anim-pop text-5xl leading-none ${
                star < stars ? "text-amber-400" : "text-white/20"
              }`}
              style={{
                animationDelay: `${star * 120}ms`,
                animationFillMode: "both",
              }}
            >
              {star < stars ? "★" : "☆"}
            </span>
          ))}
        </div>

        {stats && stats.length > 0 ? (
          <dl className="mb-5 space-y-2 rounded-2xl bg-surface-2/60 px-4 py-3">
            {stats.map((stat) => (
              <div key={stat.label} className="flex items-center justify-between gap-4 text-[14px]">
                <dt className="font-medium text-foreground/50">{stat.label}</dt>
                <dd className="font-extrabold">{stat.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        <div className="grid gap-2.5 sm:grid-cols-3">
          <button
            type="button"
            onClick={onReplay}
            className="min-h-11 rounded-2xl border border-line bg-surface-2 px-3 text-[14px] font-extrabold transition-all hover:bg-surface-2/70 active:scale-[0.98]"
          >
            Chơi lại
          </button>
          {hasNext ? (
            <button
              type="button"
              onClick={onNext}
              className="min-h-11 rounded-2xl bg-accent px-3 text-[14px] font-extrabold text-accent-ink shadow-lg shadow-accent/20 transition-all hover:brightness-105 active:scale-[0.98]"
            >
              Màn tiếp
            </button>
          ) : null}
          <button
            type="button"
            onClick={onExit}
            className="min-h-11 rounded-2xl px-3 text-[14px] font-bold text-foreground/55 transition-colors hover:bg-surface-2 hover:text-foreground"
          >
            Chọn màn
          </button>
        </div>
      </div>
    </div>
  );
}
