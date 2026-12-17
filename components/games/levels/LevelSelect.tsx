"use client";

import { isUnlocked } from "@/lib/games/levels/progress";
import type { LevelDef, LevelProgress } from "@/lib/games/levels/types";

export function LevelSelect({
  title,
  subtitle,
  levels,
  progress,
  onSelect,
  onBack,
}: {
  title: string;
  subtitle?: string;
  levels: readonly LevelDef[];
  progress: Readonly<Record<number, LevelProgress>>;
  onSelect: (levelId: number) => void;
  onBack?: () => void;
}) {
  const ordered = [...levels].sort((a, b) => a.id - b.id);

  return (
    <section className="mx-auto w-full max-w-3xl px-4 py-5 text-foreground">
      <header className="mb-5 flex items-center gap-3">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="flex min-h-11 shrink-0 items-center rounded-xl px-2 text-[14px] font-bold text-foreground/65 transition-colors hover:bg-surface-2 hover:text-foreground"
          >
            ‹ Quay lại
          </button>
        ) : null}
        <div className="min-w-0">
          <h1 className="text-2xl font-black tracking-tight">{title}</h1>
          {subtitle ? (
            <p className="mt-0.5 text-[13px] font-medium text-foreground/50">
              {subtitle}
            </p>
          ) : null}
        </div>
      </header>

      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5">
        {ordered.map((level) => {
          const levelProgress = progress[level.id];
          const stars = levelProgress?.stars ?? 0;
          const unlocked = isUnlocked(levels, progress, level.id);
          const completed = levelProgress?.completed === true;
          return (
            <button
              key={level.id}
              type="button"
              disabled={!unlocked}
              onClick={() => onSelect(level.id)}
              aria-label={`Màn ${level.id}: ${level.name}${unlocked ? "" : " — đang khóa"}`}
              className={`relative flex min-h-28 flex-col items-center justify-center gap-1 rounded-2xl border border-line bg-surface-2/60 px-2 py-3 text-center shadow-sm transition-all hover:border-accent/40 hover:bg-surface-2 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:border-line disabled:active:scale-100 ${
                completed ? "ring-2 ring-emerald-400/35" : ""
              }`}
            >
              {!unlocked ? (
                <span
                  aria-hidden="true"
                  className="absolute top-2 right-2 text-[13px]"
                >
                  🔒
                </span>
              ) : null}
              <span className="text-2xl leading-none font-black">{level.id}</span>
              <span className="line-clamp-2 min-h-7 text-[11px] leading-tight font-bold text-foreground/60">
                {level.name}
              </span>
              <span aria-hidden="true" className="flex gap-0.5 text-[15px] leading-none">
                {[0, 1, 2].map((star) => (
                  <span
                    key={star}
                    className={star < stars ? "text-amber-400" : "text-white/20"}
                  >
                    {star < stars ? "★" : "☆"}
                  </span>
                ))}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
