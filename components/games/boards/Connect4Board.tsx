"use client";
// Connect4Board — canvas 2D, 7 nút DOM vô hình giữ input/a11y.
// Seat 0 = vàng, seat 1 = đỏ. Logic nước đi chỉ nằm ở onCol.

import { cn } from "@/lib/utils/cn";
import { playSfx } from "@/components/games/fx";
import { mountGameCanvas, reducedMotion, withAlpha } from "@/lib/games/canvas";
import { C4_COLS, C4_ROWS, type C4State } from "@/lib/games/engines/connect4";
import { useEffect, useRef } from "react";

const PAD_K = 0.2;
const HOLE_K = 0.9;
const ASPECT = `${C4_COLS + 2 * PAD_K} / ${C4_ROWS + 2 * PAD_K}`;
const DROP_MS = 520;
const TAU = Math.PI * 2;
const BOARD_TOP = "#2563eb";
const BOARD_BOT = "#172554";
const WIN_GLOW = "#fbbf24";

interface Drop {
  col: number;
  row: number;
  seat: number;
  t0: number;
}

interface Grads {
  key: string;
  board: CanvasGradient;
  hole: CanvasGradient;
  holeShade: CanvasGradient;
  pieceShade: CanvasGradient;
  pieceHi: CanvasGradient;
  piece: [CanvasGradient, CanvasGradient];
}

function easeOutBounce(t: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
  if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
  return n1 * (t -= 2.625 / d1) * t + 0.984375;
}

function buildGrads(ctx: CanvasRenderingContext2D, w: number, h: number, d: number): Grads {
  const r = d / 2;
  const board = ctx.createLinearGradient(0, 0, w * 0.25, h);
  board.addColorStop(0, "#3b82f6");
  board.addColorStop(0.22, BOARD_TOP);
  board.addColorStop(1, BOARD_BOT);

  const hole = ctx.createRadialGradient(-r * 0.15, -r * 0.3, r * 0.08, 0, 0, r);
  hole.addColorStop(0, "#253565");
  hole.addColorStop(0.66, "#141d3d");
  hole.addColorStop(1, "#080f27");

  const holeShade = ctx.createLinearGradient(0, -r, 0, r);
  holeShade.addColorStop(0, "rgba(0,0,0,0.68)");
  holeShade.addColorStop(0.42, "rgba(0,0,0,0.18)");
  holeShade.addColorStop(0.72, "rgba(255,255,255,0.04)");
  holeShade.addColorStop(1, "rgba(255,255,255,0.12)");

  const pieceShade = ctx.createLinearGradient(0, -r, 0, r);
  pieceShade.addColorStop(0.5, "rgba(0,0,0,0)");
  pieceShade.addColorStop(1, "rgba(0,0,0,0.3)");
  const pieceHi = ctx.createRadialGradient(-r * 0.32, -r * 0.38, r * 0.03, -r * 0.28, -r * 0.34, r * 0.58);
  pieceHi.addColorStop(0, "rgba(255,255,255,0.78)");
  pieceHi.addColorStop(0.4, "rgba(255,255,255,0.24)");
  pieceHi.addColorStop(1, "rgba(255,255,255,0)");

  const mkPiece = (light: string, base: string, dark: string) => {
    const g = ctx.createRadialGradient(-r * 0.3, -r * 0.36, r * 0.06, 0, 0, r * 1.15);
    g.addColorStop(0, light);
    g.addColorStop(0.36, base);
    g.addColorStop(0.8, dark);
    g.addColorStop(1, "#111827");
    return g;
  };

  return {
    key: `${Math.round(w)}x${Math.round(h)}`,
    board,
    hole,
    holeShade,
    pieceShade,
    pieceHi,
    piece: [mkPiece("#fff7ae", "#fbbf24", "#d97706"), mkPiece("#fecdd3", "#f43f5e", "#9f1239")],
  };
}

function drawHole(ctx: CanvasRenderingContext2D, g: Grads, d: number) {
  ctx.beginPath();
  ctx.arc(0, 0, d / 2, 0, TAU);
  ctx.fillStyle = g.hole;
  ctx.fill();
  ctx.fillStyle = g.holeShade;
  ctx.fill();
  ctx.strokeStyle = "rgba(147,197,253,.22)";
  ctx.lineWidth = Math.max(1, d * 0.025);
  ctx.stroke();
}

function drawPiece(ctx: CanvasRenderingContext2D, g: Grads, d: number, seat: number) {
  ctx.beginPath();
  ctx.arc(0, 0, d / 2, 0, TAU);
  ctx.fillStyle = g.piece[seat === 1 ? 1 : 0];
  ctx.fill();
  ctx.fillStyle = g.pieceShade;
  ctx.fill();
  ctx.fillStyle = g.pieceHi;
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,0.34)";
  ctx.lineWidth = Math.max(1, d * 0.024);
  ctx.stroke();

  // Vệt sáng dài trên mặt quân tạo cảm giác nhựa bóng.
  ctx.save();
  ctx.rotate(-0.48);
  ctx.beginPath();
  ctx.ellipse(-d * 0.13, -d * 0.24, d * 0.16, d * 0.055, 0, 0, TAU);
  ctx.fillStyle = "rgba(255,255,255,.42)";
  ctx.fill();
  ctx.restore();
}

function drawRing(
  ctx: CanvasRenderingContext2D,
  d: number,
  stroke: string,
  lw: number,
  blur: number,
  glow: string,
) {
  if (blur > 0) {
    ctx.shadowColor = glow;
    ctx.shadowBlur = blur;
  }
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.arc(0, 0, d / 2 - lw * 0.55, 0, TAU);
  ctx.stroke();
}

export function Connect4Board({
  state,
  canPlay,
  onCol,
}: {
  state: C4State;
  canPlay: boolean;
  onCol: (col: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  const prevRef = useRef<C4State | null>(null);
  const winSetRef = useRef<Set<number> | null>(null);
  const dropRef = useRef<Drop | null>(null);
  const hoverRef = useRef<number | null>(null);
  const canPlayRef = useRef(canPlay);
  const dirtyRef = useRef(true);
  const sizeRef = useRef({ w: 0, h: 0 });
  const gradsRef = useRef<Grads | null>(null);

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = state;
    stateRef.current = state;
    hoverRef.current = null;
    winSetRef.current = state.winLine ? new Set(state.winLine) : null;
    const newMove =
      prev !== null &&
      state.last >= 0 &&
      state.last !== prev.last &&
      state.lastRow >= 0 &&
      state.lastRow < C4_ROWS &&
      state.lastCol >= 0 &&
      state.lastCol < C4_COLS;
    if (newMove) playSfx("drop");
    if (prev !== null && state.winLine !== null && prev.winLine === null) playSfx("win");
    dropRef.current =
      newMove && !reducedMotion()
        ? {
            col: state.lastCol,
            row: state.lastRow,
            seat: state.cells[state.last] ?? -1,
            t0: performance.now(),
          }
        : null;
    dirtyRef.current = true;
  }, [state]);

  useEffect(() => {
    canPlayRef.current = canPlay;
    if (!canPlay) {
      hoverRef.current = null;
      dirtyRef.current = true;
    }
  }, [canPlay]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el || !el.getContext("2d")) return;
    const gc = mountGameCanvas(el);
    sizeRef.current = gc.resize();
    gc.start((_dt, now) => {
      const st = stateRef.current;
      const { w, h } = sizeRef.current;
      if (!w || !h) return;
      if (dropRef.current && now - dropRef.current.t0 >= DROP_MS) dropRef.current = null;
      const reduced = reducedMotion();
      const drop = reduced ? null : dropRef.current;
      const winSet = winSetRef.current;
      const winPulse = !drop && !reduced && winSet !== null;
      if (!drop && !winPulse && !dirtyRef.current) return;

      const s = Math.min(w / (C4_COLS + 2 * PAD_K), h / (C4_ROWS + 2 * PAD_K));
      const d = HOLE_K * s;
      const left = (w - C4_COLS * s) / 2;
      const top = (h - C4_ROWS * s) / 2;
      const cx = (c: number) => left + s * (c + 0.5);
      const cy = (r: number) => top + s * (r + 0.5);
      const ctx = gc.ctx;

      let g = gradsRef.current;
      const key = `${Math.round(w)}x${Math.round(h)}`;
      if (!g || g.key !== key) {
        g = buildGrads(ctx, w, h, d);
        gradsRef.current = g;
      }

      ctx.fillStyle = g.board;
      ctx.fillRect(0, 0, w, h);
      // Gờ nhựa bóng: sáng ở nắp trên, tối dần ở đáy.
      ctx.fillStyle = "rgba(255,255,255,.13)";
      ctx.fillRect(0, 0, w, Math.max(2, s * 0.07));
      ctx.fillStyle = "rgba(2,6,23,.2)";
      ctx.fillRect(0, h - Math.max(3, s * 0.09), w, Math.max(3, s * 0.09));

      const dropIdx = drop ? drop.row * C4_COLS + drop.col : -1;
      const pulse = reduced ? 0.7 : 0.5 + 0.5 * Math.sin(now * (TAU / 1200));
      for (let r = 0; r < C4_ROWS; r++) {
        for (let c = 0; c < C4_COLS; c++) {
          const i = r * C4_COLS + c;
          const seat = st.cells[i] ?? -1;
          const winning = !drop && (winSet?.has(i) ?? false);
          ctx.save();
          ctx.translate(cx(c), cy(r));
          if (winning && !reduced) ctx.scale(1 + pulse * 0.035, 1 + pulse * 0.035);
          if (seat >= 0 && seat <= 1 && i !== dropIdx) drawPiece(ctx, g, d, seat);
          else drawHole(ctx, g, d);
          ctx.restore();
        }
      }

      // Ghost nằm đúng ô sẽ rơi tới; focus bàn phím cũng xem được.
      const hoverCol = canPlayRef.current ? hoverRef.current : null;
      if (!drop && hoverCol !== null) {
        let ghostRow = -1;
        for (let r = C4_ROWS - 1; r >= 0; r--) {
          if (st.cells[r * C4_COLS + hoverCol] === -1) {
            ghostRow = r;
            break;
          }
        }
        if (ghostRow >= 0) {
          ctx.save();
          ctx.globalAlpha = 0.34;
          ctx.translate(cx(hoverCol), cy(ghostRow));
          drawPiece(ctx, g, d, st.turn);
          ctx.restore();
          ctx.save();
          ctx.translate(cx(hoverCol), cy(ghostRow));
          drawRing(ctx, d, "rgba(255,255,255,.65)", Math.max(1.5, s * 0.025), 0, "");
          ctx.restore();
        }
      }

      if (drop) {
        const p = Math.min((now - drop.t0) / DROP_MS, 1);
        const target = cy(drop.row);
        const fromY = -0.6 * s;
        const y = fromY + (target - fromY) * easeOutBounce(p);
        ctx.save();
        ctx.translate(cx(drop.col), y);
        drawPiece(ctx, g, d, drop.seat);
        ctx.restore();
      }

      if (!drop && st.last >= 0 && !(winSet?.has(st.last) ?? false)) {
        ctx.save();
        ctx.translate(cx(st.last % C4_COLS), cy(Math.floor(st.last / C4_COLS)));
        drawRing(ctx, d, withAlpha("#ffffff", 0.65), Math.max(2, s * 0.03), 0, "");
        ctx.restore();
      }

      if (!drop && winSet) {
        for (const i of winSet) {
          ctx.save();
          ctx.translate(cx(i % C4_COLS), cy(Math.floor(i / C4_COLS)));
          ctx.beginPath();
          ctx.arc(0, 0, d * 0.43, 0, TAU);
          ctx.fillStyle = withAlpha(WIN_GLOW, 0.08 + 0.2 * pulse);
          ctx.fill();
          drawRing(
            ctx,
            d,
            withAlpha(WIN_GLOW, 0.45 + 0.5 * pulse),
            Math.max(2.5, s * 0.05),
            7 + 14 * pulse,
            WIN_GLOW,
          );
          ctx.restore();
        }
      }

      if (!drop && !winPulse) dirtyRef.current = false;
    });

    const ro = new ResizeObserver(() => {
      sizeRef.current = gc.resize();
      dirtyRef.current = true;
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      gc.stop();
    };
  }, []);

  const showGhost = (col: number) => {
    if (!canPlayRef.current) return;
    hoverRef.current = col;
    dirtyRef.current = true;
  };
  const hideGhost = (col: number) => {
    if (hoverRef.current === col) hoverRef.current = null;
    dirtyRef.current = true;
  };

  return (
    <div
      className="relative mx-auto w-full max-w-[540px] overflow-hidden rounded-[28px] border border-blue-300/25 bg-blue-950 shadow-[0_20px_50px_rgba(2,6,23,.5),inset_0_1px_0_rgba(255,255,255,.2)] ring-4 ring-blue-950/50"
      role="group"
      aria-label="Bàn xếp 4"
    >
      <canvas ref={canvasRef} aria-hidden="true" className="block w-full" style={{ aspectRatio: ASPECT }} />
      <div className="absolute inset-0 flex">
        {Array.from({ length: C4_COLS }, (_, c) => {
          const full = state.cells[c] !== -1;
          return (
            <button
              key={c}
              type="button"
              disabled={!canPlay || full}
              onMouseEnter={() => showGhost(c)}
              onMouseLeave={() => hideGhost(c)}
              onFocus={() => showGhost(c)}
              onBlur={() => hideGhost(c)}
              onClick={() => {
                hideGhost(c);
                onCol(c);
              }}
              aria-label={`Thả quân vào cột ${c + 1}`}
              className={cn(
                "h-full flex-1 rounded-xl transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-200/80",
                canPlay && !full ? "cursor-pointer hover:bg-white/[.045] active:bg-white/10" : "cursor-default",
              )}
            />
          );
        })}
      </div>
    </div>
  );
}
