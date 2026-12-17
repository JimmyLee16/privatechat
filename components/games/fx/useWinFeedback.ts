"use client";
// useWinFeedback — micro-joy khi kết thúc ván: vibrate + sound + confetti
// burst (DOM imperative overlay tự dọn — không bắt consumer render gì).
// API FREEZE Wave 0 §3.4. celebrate() gọi 1 lần mỗi outcome.

import { reducedMotion } from "@/lib/games/canvas";
import { useGameSound } from "./useGameSound";
import { useCallback } from "react";

const CONFETTI_COLORS = [
  "#7dd3fc",
  "#fb7185",
  "#fde047",
  "#6ee7b7",
  "#c4b5fd",
  "#fdba74",
] as const;

/** Burst confetti ra body — dùng chung với class .pc-confetti (keyframes
 *  pc-confetti-fall), tự remove sau khi mảnh cuối rơi hết. */
function burstConfetti() {
  if (typeof document === "undefined" || reducedMotion()) return;
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText =
    "position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:60";
  for (let i = 0; i < 40; i++) {
    const s = document.createElement("span");
    const size = 5 + Math.random() * 6;
    const dur = 1.6 + Math.random() * 1.2;
    const delay = Math.random() * 0.4;
    const sway = Math.random() * 10 - 5;
    const color = CONFETTI_COLORS[i % CONFETTI_COLORS.length] ?? "#7dd3fc";
    s.style.cssText =
      `position:absolute;top:-12px;left:${(Math.random() * 100).toFixed(1)}%;` +
      `width:${size.toFixed(1)}px;height:${(size * 0.6).toFixed(1)}px;` +
      `background:${color};border-radius:2px;` +
      `--pc-sway:${sway.toFixed(1)}vw;` +
      `animation:pc-confetti-fall ${dur.toFixed(2)}s cubic-bezier(.2,.6,.4,1) ${delay.toFixed(2)}s forwards`;
    host.appendChild(s);
  }
  document.body.appendChild(host);
  setTimeout(() => host.remove(), 4000);
}

export function useWinFeedback(): { celebrate: (won: boolean) => void } {
  const { play } = useGameSound();
  const celebrate = useCallback(
    (won: boolean) => {
      play(won ? "win" : "lose");
      navigator.vibrate?.(won ? [60, 40, 60] : [80, 40, 80]);
      if (won) burstConfetti();
    },
    [play],
  );
  return { celebrate };
}
