"use client";
// CaroBoard — bàn N×N cho caro3 (3×3) & gomoku (13×13).
// Chỉ render + phản hồi cảm giác; nước đi vẫn đi qua onCell như trước.

import { cn } from "@/lib/utils/cn";
import { playSfx } from "@/components/games/fx";
import type { NRowState } from "@/lib/games/engines/nrow";
import { useEffect, useId, useRef, useState } from "react";

const CARO_CSS = `
.caro-wood {
  background-color: #3b2927;
  background-image:
    repeating-linear-gradient(3deg, transparent 0 10px, rgba(255,255,255,.025) 10px 11px),
    repeating-linear-gradient(93deg, transparent 0 34px, rgba(15,7,5,.08) 34px 36px),
    linear-gradient(145deg, #65483a, #382625 72%);
}
.caro-cell { box-shadow: inset 0 1px 0 rgba(255,255,255,.07), inset 0 -1px 0 rgba(0,0,0,.16); }
.caro-last::after {
  content: ""; position: absolute; inset: 8%; border: 2px solid rgba(253,224,71,.85);
  border-radius: 28%; pointer-events: none; animation: caro-last-pulse 1.35s ease-out infinite;
}
.caro-stone-drop { animation: caro-stone-drop .38s cubic-bezier(.2,.9,.25,1.25) both; }
.caro-win-line {
  stroke-dasharray: 1; stroke-dashoffset: 1;
  animation: caro-win-draw .65s ease-out forwards, caro-win-glow 1.5s ease-in-out .65s infinite;
}
@keyframes caro-last-pulse { 0% { opacity: .9; transform: scale(.82); } 75%,100% { opacity: 0; transform: scale(1.18); } }
@keyframes caro-stone-drop { 0% { opacity: 0; transform: translateY(-35%) scale(1.3); } 70% { transform: translateY(5%) scale(.94); } 100% { opacity: 1; transform: none; } }
@keyframes caro-win-draw { to { stroke-dashoffset: 0; } }
@keyframes caro-win-glow { 0%,100% { opacity: .7; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .caro-last::after, .caro-stone-drop, .caro-win-line { animation: none !important; }
  .caro-win-line { stroke-dashoffset: 0; }
}
`;

/** X — chữ thập hồng khắc, có góc sáng/tối tạo cảm giác đá được chạm nổi. */
function XMarker({ className }: { className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false" className={className}>
      <defs>
        <linearGradient id={`${id}-face`} x1="12" y1="8" x2="52" y2="58" gradientUnits="userSpaceOnUse">
          <stop stopColor="#fecdd3" />
          <stop offset=".3" stopColor="#fb7185" />
          <stop offset=".72" stopColor="#e11d48" />
          <stop offset="1" stopColor="#9f1239" />
        </linearGradient>
        <filter id={`${id}-shadow`} x="-35%" y="-35%" width="170%" height="180%">
          <feDropShadow dx="0" dy="3" stdDeviation="2.4" floodColor="#160b12" floodOpacity=".65" />
        </filter>
      </defs>
      <g filter={`url(#${id}-shadow)`}>
        <path
          d="M17 7 32 22 47 7 57 17 42 32 57 47 47 57 32 42 17 57 7 47 22 32 7 17Z"
          fill={`url(#${id}-face)`}
          stroke="#881337"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path d="m16 13 16 15 16-15M13 18l15 14" fill="none" stroke="#ffe4e6" strokeOpacity=".58" strokeWidth="2.4" strokeLinecap="round" />
        <path d="m51 46-18-15M46 51 32 37 18 51" fill="none" stroke="#7f1d3a" strokeOpacity=".5" strokeWidth="2" strokeLinecap="round" />
      </g>
    </svg>
  );
}

/** O — vòng xanh da trời bóng, viền trong tối và vệt sáng kiểu men sứ. */
function OMarker({ className }: { className?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false" className={className}>
      <defs>
        <linearGradient id={`${id}-ring`} x1="15" y1="10" x2="48" y2="55" gradientUnits="userSpaceOnUse">
          <stop stopColor="#e0f2fe" />
          <stop offset=".25" stopColor="#7dd3fc" />
          <stop offset=".62" stopColor="#0ea5e9" />
          <stop offset="1" stopColor="#0369a1" />
        </linearGradient>
        <filter id={`${id}-shadow`} x="-35%" y="-35%" width="170%" height="180%">
          <feDropShadow dx="0" dy="3" stdDeviation="2.4" floodColor="#071522" floodOpacity=".7" />
        </filter>
      </defs>
      <g filter={`url(#${id}-shadow)`}>
        <circle cx="32" cy="32" r="21" fill="none" stroke="#075985" strokeWidth="14" />
        <circle cx="32" cy="32" r="21" fill="none" stroke={`url(#${id}-ring)`} strokeWidth="10.5" />
        <path d="M17.5 23.5A18 18 0 0 1 40 15.5" fill="none" stroke="#f0f9ff" strokeOpacity=".8" strokeWidth="3" strokeLinecap="round" />
        <path d="M45 46a18 18 0 0 1-15 4" fill="none" stroke="#082f49" strokeOpacity=".45" strokeWidth="2.5" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function CaroBoard({
  state,
  size,
  canPlay,
  onCell,
}: {
  state: NRowState;
  size: number;
  canPlay: boolean;
  onCell: (cell: number) => void;
}) {
  const compact = size > 8;
  const [zoom, setZoom] = useState(false);
  const winSet = state.winLine ? new Set(state.winLine) : null;
  const markerSize = compact ? "h-[82%] w-[82%]" : "h-[74%] w-[74%]";
  const previousLast = useRef(state.last);
  const hadWin = useRef(state.winLine !== null);

  useEffect(() => {
    if (previousLast.current !== state.last && state.last >= 0) playSfx("drop");
    previousLast.current = state.last;
  }, [state.last]);

  useEffect(() => {
    const hasWin = state.winLine !== null;
    if (hasWin && !hadWin.current) playSfx("win");
    hadWin.current = hasWin;
  }, [state.winLine]);

  const orderedWin = state.winLine
    ? [...state.winLine].sort(
        (a, b) => Math.floor(a / size) - Math.floor(b / size) || (a % size) - (b % size),
      )
    : null;
  const winFrom = orderedWin?.[0];
  const winTo = orderedWin?.at(-1);

  return (
    <div className="w-full">
      <style>{CARO_CSS}</style>
      {compact ? (
        <div className="mb-2 flex justify-end sm:hidden">
          <button
            type="button"
            onClick={() => setZoom((z) => !z)}
            aria-label={zoom ? "Thu nhỏ bàn cờ" : "Phóng to bàn cờ"}
            className="flex min-h-11 items-center gap-1.5 rounded-full border border-amber-200/20 bg-[#342629] px-4 text-[12px] font-bold text-amber-50/80 shadow-lg transition-all active:scale-95"
          >
            {zoom ? "Thu vừa khung" : "Phóng to bàn cờ"}
          </button>
        </div>
      ) : null}
      <div className={cn(compact && "overflow-x-auto pb-1")}>
        <div
          className="caro-wood mx-auto w-full max-w-[560px] rounded-2xl p-2 shadow-[0_18px_45px_rgba(0,0,0,.38)] ring-1 ring-amber-100/15 sm:p-3"
          style={{ minWidth: compact && zoom ? size * 44 + 16 : undefined }}
        >
          <div className="relative">
            <div
              className={cn("grid gap-[2px] rounded-lg bg-[#c49a6c]/35 p-[2px]")}
              style={{ gridTemplateColumns: `repeat(${size}, 1fr)` }}
              role="grid"
              aria-label="Bàn cờ caro"
            >
              {state.cells.map((seat, i) => {
                const isWin = winSet?.has(i) ?? false;
                const isLast = state.last === i;
                return (
                  <button
                    key={i}
                    type="button"
                    role="gridcell"
                    disabled={!canPlay || seat !== -1}
                    onClick={() => onCell(i)}
                    aria-label={`Ô ${Math.floor(i / size) + 1},${(i % size) + 1}${seat === 0 ? ", quân X" : seat === 1 ? ", quân O" : ""}`}
                    className={cn(
                      "caro-cell relative flex aspect-square items-center justify-center transition-colors",
                      compact ? "rounded-[3px]" : "rounded-[7px]",
                      isWin
                        ? "bg-amber-300/35"
                        : seat === -1
                          ? canPlay
                            ? "bg-[#4b3732]/95 hover:bg-[#725344] active:bg-[#87634d]"
                            : "bg-[#41312e]/95"
                          : "bg-[#513b33]/95",
                      isLast && !isWin && "caro-last",
                    )}
                  >
                    {seat === 0 ? (
                      <XMarker className={cn(markerSize, isLast && "caro-stone-drop")} />
                    ) : seat === 1 ? (
                      <OMarker className={cn(markerSize, isLast && "caro-stone-drop")} />
                    ) : null}
                  </button>
                );
              })}
            </div>
            {winFrom !== undefined && winTo !== undefined ? (
              <svg
                className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <line
                  x1={((winFrom % size) + 0.5) * (100 / size)}
                  y1={(Math.floor(winFrom / size) + 0.5) * (100 / size)}
                  x2={((winTo % size) + 0.5) * (100 / size)}
                  y2={(Math.floor(winTo / size) + 0.5) * (100 / size)}
                  pathLength={1}
                  className="caro-win-line"
                  stroke="#fbbf24"
                  strokeOpacity=".45"
                  strokeWidth="7"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
                <line
                  x1={((winFrom % size) + 0.5) * (100 / size)}
                  y1={(Math.floor(winFrom / size) + 0.5) * (100 / size)}
                  x2={((winTo % size) + 0.5) * (100 / size)}
                  y2={(Math.floor(winTo / size) + 0.5) * (100 / size)}
                  pathLength={1}
                  className="caro-win-line"
                  stroke="#fff7d6"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
