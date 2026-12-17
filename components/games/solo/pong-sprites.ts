import { withAlpha } from "@/lib/games/canvas";
import {
  P_H,
  P_PADDLE_H,
  P_PADDLE_W,
  P_W,
} from "@/lib/games/solo/pong";

export const PONG_PADDLE_PAD = 16;
export const PONG_BALL_SPRITE_SIZE = 56;

export const PONG_THEMES = [
  { accent: "#22d3ee", secondary: "#6366f1", background: "#070b16" },
  { accent: "#a78bfa", secondary: "#ec4899", background: "#0d0818" },
  { accent: "#34d399", secondary: "#22d3ee", background: "#06130f" },
] as const;

export interface PongSprites {
  arena: HTMLCanvasElement;
  playerPaddle: HTMLCanvasElement;
  aiPaddle: HTMLCanvasElement;
  ball: HTMLCanvasElement;
  accent: string;
}

function surface(
  width: number,
  height: number,
  paint: (ctx: CanvasRenderingContext2D) => void,
): HTMLCanvasElement {
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas không khả dụng");
  ctx.scale(scale, scale);
  paint(ctx);
  return canvas;
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function makeArena(
  theme: (typeof PONG_THEMES)[number],
  motionReduced: boolean,
): HTMLCanvasElement {
  return surface(P_W, P_H, (ctx) => {
    ctx.fillStyle = theme.background;
    ctx.fillRect(0, 0, P_W, P_H);

    const aura = ctx.createRadialGradient(
      P_W / 2,
      P_H / 2,
      12,
      P_W / 2,
      P_H / 2,
      310,
    );
    aura.addColorStop(0, withAlpha(theme.accent, 0.12));
    aura.addColorStop(0.58, withAlpha(theme.secondary, 0.035));
    aura.addColorStop(1, withAlpha(theme.background, 0));
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, P_W, P_H);

    ctx.lineWidth = 0.5;
    ctx.strokeStyle = withAlpha(theme.accent, 0.045);
    ctx.beginPath();
    for (let x = 12; x < P_W; x += 24) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, P_H);
    }
    for (let y = 12; y < P_H; y += 24) {
      ctx.moveTo(0, y);
      ctx.lineTo(P_W, y);
    }
    ctx.stroke();

    ctx.fillStyle = "rgba(255,255,255,0.018)";
    for (let y = 0; y < P_H; y += 4) ctx.fillRect(0, y, P_W, 1);

    ctx.save();
    ctx.shadowColor = theme.accent;
    ctx.shadowBlur = motionReduced ? 4 : 14;
    ctx.strokeStyle = withAlpha(theme.accent, 0.32);
    ctx.lineWidth = 1;
    ctx.strokeRect(8.5, 8.5, P_W - 17, P_H - 17);

    ctx.strokeStyle = withAlpha(theme.accent, 0.48);
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 12]);
    ctx.beginPath();
    ctx.moveTo(P_W / 2, 18);
    ctx.lineTo(P_W / 2, P_H - 18);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = withAlpha(theme.secondary, 0.38);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(P_W / 2, P_H / 2, 70, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = withAlpha(theme.accent, 0.65);
    ctx.beginPath();
    ctx.arc(P_W / 2, P_H / 2, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });
}

function makePaddle(color: string, motionReduced: boolean): HTMLCanvasElement {
  const pad = PONG_PADDLE_PAD;
  return surface(
    P_PADDLE_W + pad * 2,
    P_PADDLE_H + pad * 2,
    (ctx) => {
      ctx.translate(pad, pad);
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = motionReduced ? 5 : 18;
      const gradient = ctx.createLinearGradient(0, 0, P_PADDLE_W, 0);
      gradient.addColorStop(0, withAlpha(color, 0.58));
      gradient.addColorStop(0.48, color);
      gradient.addColorStop(1, withAlpha(color, 0.78));
      ctx.fillStyle = gradient;
      roundedRect(ctx, 0, 0, P_PADDLE_W, P_PADDLE_H, 6);
      ctx.fill();
      ctx.strokeStyle = withAlpha("#ffffff", 0.62);
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.restore();

      const sheen = ctx.createLinearGradient(0, 8, 0, P_PADDLE_H - 8);
      sheen.addColorStop(0, "rgba(255,255,255,0.72)");
      sheen.addColorStop(0.5, "rgba(255,255,255,0.18)");
      sheen.addColorStop(1, "rgba(255,255,255,0.03)");
      ctx.fillStyle = sheen;
      roundedRect(ctx, 3, 8, 2.5, P_PADDLE_H - 16, 1.25);
      ctx.fill();
    },
  );
}

function makeBall(accent: string, motionReduced: boolean): HTMLCanvasElement {
  const size = PONG_BALL_SPRITE_SIZE;
  const center = size / 2;
  return surface(size, size, (ctx) => {
    const glow = ctx.createRadialGradient(
      center,
      center,
      1,
      center,
      center,
      center - 1,
    );
    glow.addColorStop(0, "#ffffff");
    glow.addColorStop(0.18, "#ffffff");
    glow.addColorStop(0.34, withAlpha(accent, 0.95));
    glow.addColorStop(0.58, withAlpha(accent, motionReduced ? 0.2 : 0.38));
    glow.addColorStop(1, withAlpha(accent, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(center, center, center - 1, 0, Math.PI * 2);
    ctx.fill();

    const core = ctx.createRadialGradient(
      center - 2,
      center - 2,
      0,
      center,
      center,
      8,
    );
    core.addColorStop(0, "#ffffff");
    core.addColorStop(0.55, "#f8ffff");
    core.addColorStop(1, withAlpha(accent, 0.9));
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(center, center, 7, 0, Math.PI * 2);
    ctx.fill();
  });
}

/** Tạo toàn bộ sprite một lần khi mở sân/màn mới, không tạo gradient trong frame. */
export function createPongSprites(
  themeIndex: number,
  motionReduced: boolean,
): PongSprites {
  const normalized = ((Math.floor(themeIndex) % PONG_THEMES.length) +
    PONG_THEMES.length) % PONG_THEMES.length;
  const theme = PONG_THEMES[normalized]!;
  return {
    arena: makeArena(theme, motionReduced),
    playerPaddle: makePaddle("#22d3ee", motionReduced),
    aiPaddle: makePaddle("#fb7185", motionReduced),
    ball: makeBall(theme.accent, motionReduced),
    accent: theme.accent,
  };
}
