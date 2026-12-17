"use client";
// useGameSound — WebAudio preset dùng chung (port beep() từ SimonGame).
// API FREEZE Wave 0 §3.4. play() fire-and-forget, Safari-safe try/catch —
// chỉ gọi từ event handler (autoplay policy), không dùng làm nhạc nền.

import { useCallback, useEffect, useRef } from "react";

export type GameSoundName = "win" | "lose" | "click" | "pop";

interface Tone {
  freq: number;
  ms: number;
  delay?: number;
  gain?: number;
}

const SOUNDS: Record<GameSoundName, Tone[]> = {
  win: [
    { freq: 523.3, ms: 130 },
    { freq: 659.3, ms: 130, delay: 0.1 },
    { freq: 784.0, ms: 180, delay: 0.2 },
  ],
  lose: [
    { freq: 330, ms: 150 },
    { freq: 247, ms: 220, delay: 0.12 },
  ],
  click: [{ freq: 600, ms: 50, gain: 0.07 }],
  pop: [{ freq: 880, ms: 90, gain: 0.1 }],
};

export function useGameSound(): { play: (name: GameSoundName) => void } {
  const ctxRef = useRef<AudioContext | null>(null);

  useEffect(
    () => () => {
      void ctxRef.current?.close().catch(() => undefined);
      ctxRef.current = null;
    },
    [],
  );

  const play = useCallback((name: GameSoundName) => {
    try {
      if (!ctxRef.current) ctxRef.current = new AudioContext();
      const ctx = ctxRef.current;
      if (ctx.state === "suspended") void ctx.resume();
      for (const t of SOUNDS[name]) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        const t0 = ctx.currentTime + (t.delay ?? 0);
        o.frequency.value = t.freq;
        o.connect(g);
        g.connect(ctx.destination);
        g.gain.setValueAtTime(t.gain ?? 0.12, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + t.ms / 1000);
        o.start(t0);
        o.stop(t0 + t.ms / 1000);
      }
    } catch {
      /* audio bị chặn — bỏ qua */
    }
  }, []);

  return { play };
}
