"use client";
// MemoryBoard — 4×4 lật thẻ 3D. Giữ cả ảnh Kenney lẫn emoji cho ván cũ.

import { cn } from "@/lib/utils/cn";
import { playSfx } from "@/components/games/fx";
import { assetUrl } from "@/lib/games/assets";
import type { MemoryState } from "@/lib/games/engines/memory";
import { useEffect, useRef } from "react";

const MEMORY_CSS = `
.memory-flip-card {
  transition: transform .58s cubic-bezier(.18,1.35,.32,1);
  will-change: transform;
}
.memory-card-back {
  background-color: #211b35;
  background-image:
    radial-gradient(circle at 18% 22%, rgba(255,255,255,.1) 0 1px, transparent 1.5px),
    radial-gradient(circle at 82% 75%, rgba(196,181,253,.12) 0 1.5px, transparent 2px),
    linear-gradient(145deg, #382d5b 0%, #211b35 52%, #151225 100%);
  background-size: 19px 19px, 27px 27px, 100% 100%;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.14), inset 0 -8px 18px rgba(0,0,0,.2), 0 7px 14px rgba(0,0,0,.22);
}
.memory-match-glow { animation: memory-gold 1.15s ease-out both; }
.memory-mismatch { animation: memory-soft-shake .42s ease-in-out; }
@keyframes memory-gold {
  0% { box-shadow: 0 0 0 0 rgba(251,191,36,0); }
  35% { box-shadow: 0 0 0 4px rgba(251,191,36,.38), 0 0 28px 8px rgba(251,191,36,.5); }
  100% { box-shadow: 0 0 0 2px rgba(251,191,36,.18), 0 0 14px 2px rgba(251,191,36,.22); }
}
@keyframes memory-soft-shake {
  0%,100% { transform: translateX(0); }
  25% { transform: translateX(-3px) rotate(-1deg); }
  50% { transform: translateX(3px) rotate(1deg); }
  75% { transform: translateX(-2px); }
}
@media (prefers-reduced-motion: reduce) {
  .memory-flip-card { transition: none !important; }
  .memory-match-glow, .memory-mismatch { animation: none !important; }
}
`;

function PawEmblem() {
  return (
    <svg viewBox="0 0 64 64" className="h-1/2 w-1/2 text-violet-100/45" aria-hidden="true">
      <ellipse cx="18" cy="19" rx="7" ry="9" fill="currentColor" transform="rotate(-24 18 19)" />
      <ellipse cx="36" cy="13" rx="7" ry="9" fill="currentColor" />
      <ellipse cx="51" cy="25" rx="7" ry="9" fill="currentColor" transform="rotate(25 51 25)" />
      <ellipse cx="10" cy="37" rx="6" ry="8" fill="currentColor" transform="rotate(-35 10 37)" />
      <path d="M34 29c-10-5-20 4-20 14 0 9 8 12 15 9 5-2 8-2 13 0 8 3 15-2 13-10-2-9-12-16-21-13Z" fill="currentColor" />
      <path d="m31 36 2.2 4.5 5 .7-3.6 3.5.9 5-4.5-2.4-4.4 2.4.8-5-3.6-3.5 5-.7Z" fill="#c4b5fd" fillOpacity=".45" />
    </svg>
  );
}

export function MemoryBoard({
  state,
  mySeat,
  canPlay,
  onCell,
}: {
  state: MemoryState;
  mySeat: number;
  canPlay: boolean;
  onCell: (cell: number) => void;
}) {
  const flipped = new Set(state.flipped);
  const previous = useRef<MemoryState | null>(null);
  const mismatch =
    state.flipped.length === 2 &&
    state.deck[state.flipped[0]!] !== state.deck[state.flipped[1]!];

  useEffect(() => {
    const prev = previous.current;
    if (prev) {
      const oldScore = prev.scores[0] + prev.scores[1];
      const newScore = state.scores[0] + state.scores[1];
      if (newScore > oldScore) {
        playSfx("pickup");
      } else if (
        state.flipped.length === 2 &&
        state.flipped.join(",") !== prev.flipped.join(",") &&
        state.deck[state.flipped[0]!] !== state.deck[state.flipped[1]!]
      ) {
        playSfx("error");
      }
      if (!prev.done && state.done) playSfx("win");
    }
    previous.current = state;
  }, [state]);

  return (
    <div className="mx-auto w-full max-w-[480px]">
      <style>{MEMORY_CSS}</style>
      <div className="mb-3 flex items-center justify-center gap-3 sm:gap-4">
        {[0, 1].map((s) => (
          <span
            key={s}
            className={cn(
              "flex min-h-11 items-center gap-1.5 rounded-full border px-4 py-2 text-[13px] font-extrabold shadow-sm",
              s === mySeat
                ? "border-sky-300/25 bg-sky-500/15 text-sky-300"
                : "border-rose-300/25 bg-rose-500/15 text-rose-300",
            )}
          >
            {s === mySeat ? "Bạn" : "Bạn kia"}: {state.scores[s]} cặp
          </span>
        ))}
      </div>
      <div
        className="grid grid-cols-4 gap-2.5 rounded-[28px] border border-violet-200/10 bg-[#191525] p-3 shadow-[0_18px_40px_rgba(0,0,0,.28)] sm:p-4"
        role="grid"
        aria-label="Bàn trí nhớ"
      >
        {state.deck.map((face, i) => {
          const matched = state.owner[i] !== -1;
          const open = matched || flipped.has(i);
          return (
            <button
              key={i}
              type="button"
              role="gridcell"
              disabled={!canPlay || open}
              onClick={() => onCell(i)}
              aria-label={`Thẻ ${i + 1}${open ? `, ${face}` : ", đang úp"}`}
              className={cn(
                "group pc-3d relative aspect-square select-none rounded-2xl outline-none transition-[transform] duration-200 focus-visible:ring-2 focus-visible:ring-sky-300",
                matched
                  ? "memory-match-glow scale-95 ring-2 ring-amber-300/65"
                  : open
                    ? cn("scale-[1.035] ring-2 ring-amber-300/65", mismatch && "memory-mismatch")
                    : "hover:-translate-y-0.5 active:scale-90",
                !canPlay && !open && "cursor-default",
              )}
            >
              <div className={cn("memory-flip-card pc-3d-card relative h-full w-full", open && "pc-3d-flip")}>
                <div className="memory-card-back pc-3d-face absolute inset-0 flex items-center justify-center overflow-hidden rounded-2xl border border-violet-200/15 transition-colors group-hover:border-violet-200/35">
                  <div className="absolute inset-1 rounded-xl border border-white/[.055]" />
                  <PawEmblem />
                </div>
                <div
                  className={cn(
                    "pc-3d-back backface-hidden absolute inset-0 flex items-center justify-center overflow-hidden rounded-2xl border shadow-inner",
                    matched
                      ? state.owner[i] === mySeat
                        ? "border-sky-200/30 bg-gradient-to-br from-sky-500/25 to-slate-900"
                        : "border-rose-200/30 bg-gradient-to-br from-rose-500/25 to-slate-900"
                      : "border-amber-200/35 bg-gradient-to-br from-amber-300/25 to-[#292137]",
                  )}
                >
                  {/^[a-z]+$/.test(face) ? (
                    // eslint-disable-next-line @next/next/no-img-element -- 8 ảnh nhỏ của game local
                    <img
                      src={assetUrl(`animals/${face}.png`)}
                      alt={face}
                      loading="eager"
                      className="h-[72%] w-[72%] object-contain drop-shadow-[0_3px_4px_rgba(0,0,0,0.48)]"
                    />
                  ) : (
                    <span className="text-3xl">{face}</span>
                  )}
                  {matched ? (
                    <span
                      className={cn(
                        "absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-white/25",
                        state.owner[i] === mySeat ? "bg-sky-400" : "bg-rose-400",
                      )}
                      aria-hidden="true"
                    />
                  ) : null}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
