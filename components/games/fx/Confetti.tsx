"use client";
// Confetti — burst particle dùng keyframes pc-confetti-fall (globals.css).
// API FREEZE Wave 0 §3.4 (docs/games-polish-plan.md). active=true → sinh
// ~40 mảnh rồi tự tắt sau ~2.9s; active=false giữa chừng → dọn ngay.
// reduced-motion → không render gì.
//
// Lint react-hooks/set-state-in-effect: setState KHÔNG nằm trực tiếp trong
// effect body — mọi setState đi qua rAF/timer callback (random vẫn nằm
// ngoài render scope — convention repo).

import { reducedMotion } from "@/lib/games/canvas";
import { useEffect, useState } from "react";

const COLORS = [
  "#7dd3fc",
  "#fb7185",
  "#fde047",
  "#6ee7b7",
  "#c4b5fd",
  "#fdba74",
] as const;

interface Piece {
  left: number;
  size: number;
  color: string;
  dur: number;
  delay: number;
  sway: number;
}

const makePieces = (): Piece[] =>
  Array.from({ length: 40 }, () => ({
    left: Math.random() * 100,
    size: 5 + Math.random() * 6,
    color: COLORS[Math.floor(Math.random() * COLORS.length)] ?? "#7dd3fc",
    dur: 1.6 + Math.random() * 1.2,
    delay: Math.random() * 0.4,
    sway: Math.random() * 10 - 5,
  }));

export function Confetti({ active }: { active: boolean }) {
  const [pieces, setPieces] = useState<Piece[] | null>(null);

  useEffect(() => {
    if (!active) {
      // parent tắt giữa chừng → dọn mảnh còn đang rơi
      const clear = requestAnimationFrame(() => setPieces(null));
      return () => cancelAnimationFrame(clear);
    }
    if (reducedMotion()) return;
    const p = makePieces();
    // burst 1 frame sau — không thấy được, rule-compliant
    const raf = requestAnimationFrame(() => setPieces(p));
    const t = setTimeout(() => setPieces(null), 2900);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
    };
  }, [active]);

  if (!pieces) return null;
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 z-[60] overflow-hidden"
    >
      {pieces.map((p, i) => (
        <span
          key={i}
          className="pc-confetti absolute top-[-12px] block rounded-[2px]"
          style={{
            left: `${p.left}%`,
            width: p.size,
            height: p.size * 0.6,
            background: p.color,
            ["--pc-sway" as string]: `${p.sway.toFixed(1)}vw`,
            animationDuration: `${p.dur.toFixed(2)}s`,
            animationDelay: `${p.delay.toFixed(2)}s`,
          }}
        />
      ))}
    </div>
  );
}
