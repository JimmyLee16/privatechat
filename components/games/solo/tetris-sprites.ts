import { withAlpha } from "@/lib/games/canvas";
import type { Tetromino } from "@/lib/games/solo/tetris";

export const TETRIS_COLORS: Record<
  Tetromino,
  { light: string; base: string; dark: string }
> = {
  I: { light: "#a5f3fc", base: "#22d3ee", dark: "#0e7490" },
  J: { light: "#bfdbfe", base: "#60a5fa", dark: "#1d4ed8" },
  L: { light: "#fed7aa", base: "#fb923c", dark: "#c2410c" },
  O: { light: "#fef08a", base: "#facc15", dark: "#a16207" },
  S: { light: "#bbf7d0", base: "#4ade80", dark: "#15803d" },
  T: { light: "#e9d5ff", base: "#c084fc", dark: "#7e22ce" },
  Z: { light: "#fecdd3", base: "#fb7185", dark: "#be123c" },
};

export interface TetrisSprites {
  blocks: Record<Tetromino, HTMLCanvasElement>;
  ghosts: Record<Tetromino, HTMLCanvasElement>;
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function makeCanvas(size: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Không thể tạo sprite Xếp khối");
  return { canvas, ctx };
}

function renderBlock(type: Tetromino, size: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size);
  const color = TETRIS_COLORS[type];
  const inset = Math.max(1, size * 0.045);
  const x = inset;
  const y = inset;
  const side = size - inset * 2;
  const radius = size * 0.17;

  const gradient = ctx.createLinearGradient(0, y, 0, y + side);
  gradient.addColorStop(0, color.light);
  gradient.addColorStop(0.38, color.base);
  gradient.addColorStop(1, color.dark);
  roundedRect(ctx, x, y, side, side, radius);
  ctx.fillStyle = gradient;
  ctx.fill();

  // Cạnh trên sáng và cạnh đáy tối tạo khối bevel thay vì ô phẳng.
  roundedRect(
    ctx,
    x + side * 0.08,
    y + side * 0.055,
    side * 0.84,
    side * 0.12,
    radius * 0.45,
  );
  ctx.fillStyle = withAlpha("#ffffff", 0.52);
  ctx.fill();
  roundedRect(
    ctx,
    x + side * 0.055,
    y + side * 0.79,
    side * 0.89,
    side * 0.14,
    radius * 0.35,
  );
  ctx.fillStyle = withAlpha(color.dark, 0.72);
  ctx.fill();

  roundedRect(
    ctx,
    x + side * 0.19,
    y + side * 0.22,
    side * 0.19,
    side * 0.19,
    size * 0.025,
  );
  ctx.fillStyle = withAlpha("#ffffff", 0.3);
  ctx.fill();
  ctx.strokeStyle = withAlpha("#ffffff", 0.28);
  ctx.lineWidth = Math.max(1, size * 0.025);
  ctx.stroke();

  roundedRect(ctx, x, y, side, side, radius);
  ctx.strokeStyle = withAlpha("#ffffff", 0.3);
  ctx.lineWidth = Math.max(1, size * 0.035);
  ctx.stroke();
  return canvas;
}

function renderGhost(type: Tetromino, size: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size);
  const color = TETRIS_COLORS[type];
  const inset = Math.max(2, size * 0.11);
  roundedRect(
    ctx,
    inset,
    inset,
    size - inset * 2,
    size - inset * 2,
    size * 0.14,
  );
  ctx.fillStyle = withAlpha(color.base, 0.1);
  ctx.fill();
  ctx.setLineDash([size * 0.15, size * 0.09]);
  ctx.strokeStyle = withAlpha(color.light, 0.72);
  ctx.lineWidth = Math.max(1.5, size * 0.055);
  ctx.stroke();
  return canvas;
}

/** Gọi trong effect phía client: 7 block + 7 ghost, tái sử dụng mọi frame. */
export function createTetrisSprites(size = 48): TetrisSprites {
  const spriteSize = Math.max(12, Math.round(size));
  return {
    blocks: {
      I: renderBlock("I", spriteSize),
      J: renderBlock("J", spriteSize),
      L: renderBlock("L", spriteSize),
      O: renderBlock("O", spriteSize),
      S: renderBlock("S", spriteSize),
      T: renderBlock("T", spriteSize),
      Z: renderBlock("Z", spriteSize),
    },
    ghosts: {
      I: renderGhost("I", spriteSize),
      J: renderGhost("J", spriteSize),
      L: renderGhost("L", spriteSize),
      O: renderGhost("O", spriteSize),
      S: renderGhost("S", spriteSize),
      T: renderGhost("T", spriteSize),
      Z: renderGhost("Z", spriteSize),
    },
  };
}
