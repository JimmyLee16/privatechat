import { reducedMotion } from "@/lib/games/canvas";

export type EaseFunction = (t: number) => number;

export const easeInOutCubic: EaseFunction = (t) =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

export const easeOutElastic: EaseFunction = (t) => {
  if (t === 0 || t === 1) return t;
  const c4 = (2 * Math.PI) / 3;
  return 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
};

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export interface AnimateOptions {
  /** Duration in milliseconds. */
  duration: number;
  ease?: EaseFunction;
  /** Nhận tiến độ đã qua easing, trong khoảng 0–1 (elastic có thể overshoot). */
  onUpdate: (t01: number) => void;
  onDone?: () => void;
}

/**
 * Chạy tween bằng requestAnimationFrame và trả hàm hủy.
 * reduced-motion: không chạy onUpdate, gọi onDone ngay lập tức.
 */
export function animate(options: AnimateOptions): () => void {
  if (reducedMotion()) {
    options.onDone?.();
    return () => undefined;
  }

  if (
    typeof window === "undefined" ||
    typeof window.requestAnimationFrame !== "function" ||
    !Number.isFinite(options.duration) ||
    options.duration <= 0
  ) {
    options.onUpdate(1);
    options.onDone?.();
    return () => undefined;
  }

  const ease = options.ease ?? ((t: number) => t);
  const start = performance.now();
  let cancelled = false;
  let frameId = 0;

  const frame = (now: number) => {
    if (cancelled) return;
    const t = Math.min(1, Math.max(0, (now - start) / options.duration));
    options.onUpdate(ease(t));
    if (t >= 1) {
      options.onDone?.();
      return;
    }
    frameId = window.requestAnimationFrame(frame);
  };

  frameId = window.requestAnimationFrame(frame);
  return () => {
    if (cancelled) return;
    cancelled = true;
    window.cancelAnimationFrame(frameId);
  };
}
