// Pre-render Simon canvas: 4 nút annulus bo tròn, glossy và sáng/tối sẵn.
// Chỉ tạo canvas khi component mount phía client; render loop chỉ drawImage.

import { withAlpha } from "@/lib/games/canvas";

export const SIMON_SPRITE_SIZE = 360;
const SPRITE_DPR = 2;
const CENTER = SIMON_SPRITE_SIZE / 2;
const RADIUS = SIMON_SPRITE_SIZE / 2;
const R_IN = RADIUS * 0.29;
const R_OUT = RADIUS * 0.9;
const GAP = 0.055;

export const SIMON_QUADS = [
  { a0: Math.PI, a1: Math.PI * 1.5 },
  { a0: Math.PI * 1.5, a1: Math.PI * 2 },
  { a0: 0, a1: Math.PI * 0.5 },
  { a0: Math.PI * 0.5, a1: Math.PI },
] as const;

export const SIMON_PAD_STYLES = [
  { on: "#fb7185", light: "#fecdd3", idle: "#be123c", deep: "#4c0519", label: "Đỏ", frequency: 261.63 },
  { on: "#4ade80", light: "#bbf7d0", idle: "#15803d", deep: "#052e16", label: "Xanh lá", frequency: 329.63 },
  { on: "#60a5fa", light: "#bfdbfe", idle: "#1d4ed8", deep: "#172554", label: "Xanh dương", frequency: 392.0 },
  { on: "#fde047", light: "#fef9c3", idle: "#ca8a04", deep: "#422006", label: "Vàng", frequency: 523.25 },
] as const;

export interface SimonSprites {
  background: HTMLCanvasElement;
  idle: readonly HTMLCanvasElement[];
  lit: readonly HTMLCanvasElement[];
}

function sectorPath(ctx: CanvasRenderingContext2D, index: number): void {
  const q = SIMON_QUADS[index]!;
  ctx.beginPath();
  ctx.arc(CENTER, CENTER, R_OUT, q.a0 + GAP, q.a1 - GAP);
  ctx.arc(CENTER, CENTER, R_IN, q.a1 - GAP, q.a0 + GAP, true);
  ctx.closePath();
}

function padCenter(index: number): { x: number; y: number } {
  const q = SIMON_QUADS[index]!;
  const angle = (q.a0 + q.a1) / 2;
  const radius = (R_IN + R_OUT) / 2;
  return {
    x: CENTER + Math.cos(angle) * radius,
    y: CENTER + Math.sin(angle) * radius,
  };
}

function newSprite(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = SIMON_SPRITE_SIZE * SPRITE_DPR;
  canvas.height = SIMON_SPRITE_SIZE * SPRITE_DPR;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Simon: không tạo được sprite canvas");
  ctx.scale(SPRITE_DPR, SPRITE_DPR);
  return { canvas, ctx };
}

function makeBackground(): HTMLCanvasElement {
  const { canvas, ctx } = newSprite();
  const base = ctx.createRadialGradient(
    CENTER,
    CENTER * 0.82,
    RADIUS * 0.08,
    CENTER,
    CENTER,
    RADIUS * 1.25,
  );
  base.addColorStop(0, "#312942");
  base.addColorStop(0.55, "#1c1828");
  base.addColorStop(1, "#0b0911");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, SIMON_SPRITE_SIZE, SIMON_SPRITE_SIZE);

  const vignette = ctx.createRadialGradient(
    CENTER,
    CENTER,
    RADIUS * 0.45,
    CENTER,
    CENTER,
    RADIUS,
  );
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(0,0,0,0.42)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, SIMON_SPRITE_SIZE, SIMON_SPRITE_SIZE);
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(CENTER, CENTER, R_OUT + 7, 0, Math.PI * 2);
  ctx.stroke();
  return canvas;
}

function makePad(index: number, illuminated: boolean): HTMLCanvasElement {
  const { canvas, ctx } = newSprite();
  const style = SIMON_PAD_STYLES[index]!;
  const center = padCenter(index);
  ctx.lineJoin = "round";

  if (illuminated) {
    ctx.shadowColor = style.on;
    ctx.shadowBlur = 24;
  }
  sectorPath(ctx, index);
  const base = ctx.createRadialGradient(
    center.x - 28,
    center.y - 36,
    5,
    center.x,
    center.y,
    R_OUT * 0.82,
  );
  base.addColorStop(0, illuminated ? style.light : style.idle);
  base.addColorStop(0.52, illuminated ? style.on : style.idle);
  base.addColorStop(1, style.deep);
  ctx.fillStyle = base;
  ctx.fill();
  ctx.strokeStyle = illuminated ? style.on : style.idle;
  ctx.lineWidth = 9;
  ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.save();
  sectorPath(ctx, index);
  ctx.clip();

  // Highlight dạng radial tạo lớp kính bóng ở góc trên của từng pad.
  const gloss = ctx.createRadialGradient(
    center.x - 34,
    center.y - 44,
    0,
    center.x - 20,
    center.y - 28,
    R_OUT * 0.65,
  );
  gloss.addColorStop(0, `rgba(255,255,255,${illuminated ? 0.5 : 0.2})`);
  gloss.addColorStop(0.35, `rgba(255,255,255,${illuminated ? 0.16 : 0.055})`);
  gloss.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gloss;
  ctx.fillRect(0, 0, SIMON_SPRITE_SIZE, SIMON_SPRITE_SIZE);

  // Inner shadow rõ khi idle; khi sáng chỉ giữ một chút chiều sâu.
  sectorPath(ctx, index);
  ctx.strokeStyle = `rgba(0,0,0,${illuminated ? 0.14 : 0.42})`;
  ctx.lineWidth = illuminated ? 10 : 20;
  ctx.shadowColor = "rgba(0,0,0,0.65)";
  ctx.shadowBlur = illuminated ? 5 : 13;
  ctx.stroke();
  ctx.restore();

  sectorPath(ctx, index);
  ctx.strokeStyle = illuminated
    ? withAlpha(style.light, 0.88)
    : "rgba(255,255,255,0.18)";
  ctx.lineWidth = 2;
  ctx.stroke();
  return canvas;
}

export function createSimonSprites(): SimonSprites {
  return {
    background: makeBackground(),
    idle: SIMON_PAD_STYLES.map((_, index) => makePad(index, false)),
    lit: SIMON_PAD_STYLES.map((_, index) => makePad(index, true)),
  };
}
