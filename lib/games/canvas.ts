// lib/games/canvas.ts — canvas 2D util dùng chung cho game renders.
// API FREEZE Wave 0 (docs/games-polish-plan.md §3.3) — stream C1–C6 import
// từ đây, KHÔNG tự viết DPR/rAF riêng.
//
// Cách dùng: component giữ canvas ref → useEffect mount → mountGameCanvas(el)
// → gc.start((dt, now) => draw(gc.ctx, ...)) → return () => gc.stop().
// Loop tự pause khi tab hidden (tiết kiệm pin), dt clamp 0.1s chống spike
// sau resume. stop() là terminal (unmount) — không start lại sau stop.

export interface GameCanvas {
  ctx: CanvasRenderingContext2D;
  /** ép canvas khớp container theo DPR — trả kích thước logical px */
  resize(): { w: number; h: number };
  /** chạy rAF; gọi lại = thay draw (không double loop). dt giây, now ms */
  start(draw: (dt: number, now: number) => void): void;
  /** dừng + dọn listener/observer — terminal, dùng khi unmount */
  stop(): void;
}

export function mountGameCanvas(el: HTMLCanvasElement): GameCanvas {
  const ctx = el.getContext("2d");
  if (!ctx) throw new Error("2d context không khả dụng");

  const dpr = () => Math.min(window.devicePixelRatio || 1, 2);
  let w = 0;
  let h = 0;

  const apply = () => {
    w = el.clientWidth;
    h = el.clientHeight;
    const d = dpr();
    el.width = Math.max(1, Math.round(w * d));
    el.height = Math.max(1, Math.round(h * d));
    ctx.setTransform(d, 0, 0, d, 0, 0);
  };
  apply();
  const ro = new ResizeObserver(apply);
  ro.observe(el);

  let raf = 0;
  let running = false;
  let last = 0;
  let draw: ((dt: number, now: number) => void) | null = null;

  const frame = (now: number) => {
    if (!running) return;
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    draw?.(dt, now);
    raf = requestAnimationFrame(frame);
  };
  const resume = () => {
    if (running || !draw || document.hidden) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  const pause = () => {
    running = false;
    cancelAnimationFrame(raf);
  };
  const onVis = () => (document.hidden ? pause() : resume());
  document.addEventListener("visibilitychange", onVis);

  return {
    ctx,
    resize: () => {
      apply();
      return { w, h };
    },
    start(d) {
      draw = d;
      resume();
    },
    stop() {
      draw = null;
      pause();
      document.removeEventListener("visibilitychange", onVis);
      ro.disconnect();
    },
  };
}

export const easeOutCubic: (t: number) => number = (t) => 1 - (1 - t) ** 3;

export const easeOutBack: (t: number) => number = (t) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
};

export function reducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

/** "#7dd3fc" | "#38bdf8" → "rgba(...)" — dùng token hex với alpha canvas */
export function withAlpha(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  let s = m[1]!;
  if (s.length === 3) s = [...s].map((c) => c + c).join("");
  const n = parseInt(s, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
