import { withAlpha } from "@/lib/games/canvas";

export const G2048_MILESTONES = [128, 256, 512, 1024, 2048] as const;

export interface Tile2048Style {
  from: string;
  to: string;
  fg: string;
}

const TILE: Record<number, Tile2048Style> = {
  2: { from: "#dbe4f0", to: "#b8c6da", fg: "#22304a" },
  4: { from: "#a5d8ff", to: "#6fb6f2", fg: "#0b2c4d" },
  8: { from: "#7ce3d3", to: "#2fb8a3", fg: "#053530" },
  16: { from: "#7ceab5", to: "#34d399", fg: "#064e3b" },
  32: { from: "#c3f06a", to: "#a3e635", fg: "#365314" },
  64: { from: "#fde047", to: "#facc15", fg: "#422006" },
  128: { from: "#fcc23f", to: "#f59e0b", fg: "#451a03" },
  256: { from: "#fca253", to: "#f97316", fg: "#431407" },
  512: { from: "#fb8098", to: "#f43f5e", fg: "#ffffff" },
  1024: { from: "#e08bf5", to: "#c026d3", fg: "#ffffff" },
  2048: { from: "#b39dfc", to: "#8b5cf6", fg: "#ffffff" },
};
const TILE_FALLBACK: Tile2048Style = {
  from: "#f78bc4",
  to: "#db2777",
  fg: "#ffffff",
};

export function tile2048Style(value: number): Tile2048Style {
  return TILE[value] ?? TILE_FALLBACK;
}

export function round2048Rect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Gradient opaque + vân chéo mảnh; glow/shimmer chỉ phủ trên nền đã đặc. */
export function draw2048Tile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  value: number,
  scale: number,
  dpr: number,
  now: number,
  animate: boolean,
): void {
  const style = tile2048Style(value);
  const milestone = (G2048_MILESTONES as readonly number[]).includes(value);
  ctx.save();
  ctx.translate(x + size / 2, y + size / 2);
  ctx.scale(Math.max(0.01, scale), Math.max(0.01, scale));
  const r = size * 0.11;

  if (value >= 128) {
    ctx.shadowColor = withAlpha(style.to, value >= 512 ? 0.58 : 0.42);
    ctx.shadowBlur = Math.min(26, 11 + (Math.log2(value) - 7) * 2.2) * dpr;
  }

  // Nền gradient hoàn toàn opaque — hotfix không dùng alpha cho tile.
  const gradient = ctx.createLinearGradient(0, -size / 2, 0, size / 2);
  gradient.addColorStop(0, style.from);
  gradient.addColorStop(1, style.to);
  ctx.fillStyle = gradient;
  round2048Rect(ctx, -size / 2, -size / 2, size, size, r);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;

  ctx.save();
  round2048Rect(ctx, -size / 2, -size / 2, size, size, r);
  ctx.clip();

  // Vân chéo rất mảnh, gom một path để không tăng draw-call theo từng sợi.
  const spacing = Math.max(6, size * 0.09);
  ctx.strokeStyle = "rgba(255,255,255,0.075)";
  ctx.lineWidth = Math.max(0.45, size * 0.005);
  ctx.beginPath();
  for (let offset = -size * 2; offset < size * 2; offset += spacing) {
    ctx.moveTo(-size / 2 + offset, size / 2);
    ctx.lineTo(-size / 2 + offset + size, -size / 2);
  }
  ctx.stroke();

  const sheen = ctx.createLinearGradient(-size / 2, -size / 2, size / 2, size / 2);
  sheen.addColorStop(0, "rgba(255,255,255,0.13)");
  sheen.addColorStop(0.42, "rgba(255,255,255,0.015)");
  sheen.addColorStop(1, "rgba(0,0,0,0.055)");
  ctx.fillStyle = sheen;
  ctx.fillRect(-size / 2, -size / 2, size, size);

  if (milestone && animate) {
    const phase = (now / 1800 + Math.log2(value) * 0.137) % 1;
    const bandX = -size * 1.35 + phase * size * 2.7;
    const shimmer = ctx.createLinearGradient(
      bandX - size * 0.32,
      0,
      bandX + size * 0.32,
      0,
    );
    shimmer.addColorStop(0, "rgba(255,255,255,0)");
    shimmer.addColorStop(0.48, "rgba(255,255,255,0.30)");
    shimmer.addColorStop(0.52, "rgba(255,255,255,0.42)");
    shimmer.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = shimmer;
    ctx.save();
    ctx.rotate(-Math.PI / 9);
    ctx.fillRect(-size, -size, size * 2, size * 2);
    ctx.restore();
  }
  ctx.restore();

  // Highlight inset giữ cảm giác khối nổi và cạnh luôn rõ.
  ctx.strokeStyle = "rgba(255,255,255,0.30)";
  ctx.lineWidth = Math.max(1, size * 0.02);
  round2048Rect(ctx, -size / 2 + 1.5, -size / 2 + 1.5, size - 3, size - 3, r - 1);
  ctx.stroke();
  if (value === 2048) {
    ctx.strokeStyle = "#ddd6fe";
    ctx.lineWidth = Math.max(2, size * 0.035);
    round2048Rect(ctx, -size / 2 + 1, -size / 2 + 1, size - 2, size - 2, r - 1);
    ctx.stroke();
  }

  ctx.fillStyle = style.fg;
  const fontSize = value >= 128 ? size * 0.2 : value >= 16 ? size * 0.24 : size * 0.27;
  ctx.font = `800 ${fontSize}px system-ui`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(value), 0, size * 0.02);
  ctx.restore();
}
