// Sprite cache Breakout: mọi gradient/crack/rivet được vẽ một lần khi vào màn.

import {
  B_BALL_R,
  B_H,
  B_PADDLE_H,
  B_PADDLE_W,
  B_POWERUP_H,
  B_POWERUP_W,
  B_W,
  type BreakoutBrick,
  type BreakoutDrop,
  type BreakoutPowerUp,
} from "@/lib/games/solo/breakout";

const SCALE = 2;
const PADDLE_PAD = 8;
const BALL_PAD = 8;

export interface BreakoutSprites {
  background: HTMLCanvasElement;
  bricks: ReadonlyMap<string, HTMLCanvasElement>;
  cracks: ReadonlyMap<string, HTMLCanvasElement>;
  paddles: ReadonlyMap<string, HTMLCanvasElement>;
  ball: HTMLCanvasElement;
  powerUps: Readonly<Record<BreakoutPowerUp, HTMLCanvasElement>>;
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function canvasFor(w: number, h: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(w * SCALE));
  canvas.height = Math.max(1, Math.ceil(h * SCALE));
  const ctx = canvas.getContext("2d")!;
  ctx.scale(canvas.width / w, canvas.height / h);
  return { canvas, ctx };
}

function channels(hex: string) {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return { r: 130, g: 160, b: 200 };
  const value = Number.parseInt(match[1]!, 16);
  return {
    r: (value >> 16) & 255,
    g: (value >> 8) & 255,
    b: value & 255,
  };
}

function mix(hex: string, target: number, amount: number) {
  const { r, g, b } = channels(hex);
  const channel = (value: number) =>
    Math.round(value + (target - value) * amount);
  return `rgb(${channel(r)}, ${channel(g)}, ${channel(b)})`;
}

function brickKey(brick: BreakoutBrick) {
  return [
    brick.w.toFixed(3),
    brick.h,
    brick.color,
    brick.maxHp,
    brick.unbreakable ? "X" : "B",
    brick.bonus ? "P" : "-",
  ].join(":");
}

function crackKey(brick: BreakoutBrick, hp = brick.hp) {
  return `${brick.w.toFixed(3)}:${brick.h}:${brick.maxHp}:${hp}`;
}

function makeBrick(brick: BreakoutBrick) {
  const { canvas, ctx } = canvasFor(brick.w, brick.h);
  const { w, h } = brick;
  const gradient = ctx.createLinearGradient(0, 0, 0, h);
  if (brick.unbreakable) {
    gradient.addColorStop(0, "#94a3b8");
    gradient.addColorStop(0.18, "#475569");
    gradient.addColorStop(0.62, "#1e293b");
    gradient.addColorStop(1, "#0f172a");
  } else {
    gradient.addColorStop(0, mix(brick.color, 255, 0.65));
    gradient.addColorStop(0.18, mix(brick.color, 255, 0.25));
    gradient.addColorStop(0.58, brick.color);
    gradient.addColorStop(1, mix(brick.color, 0, 0.42));
  }
  roundedRect(ctx, 0.5, 0.5, w - 1, h - 1, 5);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = brick.unbreakable
    ? "rgba(226,232,240,0.4)"
    : "rgba(255,255,255,0.35)";
  ctx.lineWidth = 0.8;
  ctx.stroke();

  ctx.save();
  roundedRect(ctx, 1, 1, w - 2, h - 2, 4);
  ctx.clip();
  const gloss = ctx.createLinearGradient(0, 1, 0, h * 0.58);
  gloss.addColorStop(0, "rgba(255,255,255,0.58)");
  gloss.addColorStop(0.45, "rgba(255,255,255,0.12)");
  gloss.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gloss;
  ctx.fillRect(2, 1, w - 4, h * 0.55);
  const bottom = ctx.createLinearGradient(0, h - 6, 0, h);
  bottom.addColorStop(0, "rgba(0,0,0,0)");
  bottom.addColorStop(1, "rgba(0,0,0,0.48)");
  ctx.fillStyle = bottom;
  ctx.fillRect(0, h - 7, w, 7);
  ctx.restore();

  ctx.strokeStyle = "rgba(255,255,255,0.62)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(6, 2);
  ctx.lineTo(w - 6, 2);
  ctx.stroke();

  if (brick.unbreakable) {
    for (const [x, y] of [
      [5, 5],
      [w - 5, 5],
      [5, h - 5],
      [w - 5, h - 5],
    ]) {
      ctx.beginPath();
      ctx.arc(x!, y!, 1.5, 0, Math.PI * 2);
      ctx.fillStyle = "#cbd5e1";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x! + 0.4, y! + 0.6, 0.7, 0, Math.PI * 2);
      ctx.fillStyle = "#334155";
      ctx.fill();
    }
  } else if (brick.maxHp > 1) {
    ctx.fillStyle = "rgba(15,23,42,0.52)";
    for (let i = 0; i < brick.maxHp; i += 1) {
      ctx.beginPath();
      ctx.arc(w - 5 - i * 4, h - 4, 1.15, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (brick.bonus) {
    ctx.font = "900 10px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.fillText("?", w / 2, h / 2 + 0.5);
  }
  return canvas;
}

function makeCracks(brick: BreakoutBrick, hp: number) {
  const { canvas, ctx } = canvasFor(brick.w, brick.h);
  const damage = brick.maxHp - hp;
  if (damage <= 0) return canvas;
  const { w, h } = brick;
  ctx.save();
  roundedRect(ctx, 1, 1, w - 2, h - 2, 4);
  ctx.clip();
  ctx.strokeStyle = "rgba(15,23,42,0.7)";
  ctx.lineWidth = 1.15;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(w * 0.46, 0);
  ctx.lineTo(w * 0.4, h * 0.35);
  ctx.lineTo(w * 0.55, h * 0.55);
  ctx.lineTo(w * 0.48, h);
  ctx.moveTo(w * 0.4, h * 0.35);
  ctx.lineTo(w * 0.25, h * 0.48);
  ctx.lineTo(w * 0.16, h * 0.82);
  if (damage > 1) {
    ctx.moveTo(w * 0.83, 0);
    ctx.lineTo(w * 0.7, h * 0.28);
    ctx.lineTo(w * 0.82, h * 0.52);
    ctx.lineTo(w * 0.67, h * 0.78);
    ctx.lineTo(w * 0.72, h);
    ctx.moveTo(w * 0.55, h * 0.55);
    ctx.lineTo(w * 0.75, h * 0.66);
    ctx.moveTo(0, h * 0.3);
    ctx.lineTo(w * 0.2, h * 0.4);
  }
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,0.26)";
  ctx.lineWidth = 0.45;
  ctx.translate(0.8, 0);
  ctx.stroke();
  ctx.restore();
  return canvas;
}

function makePaddle(width: number) {
  const w = width;
  const h = B_PADDLE_H;
  const { canvas, ctx } = canvasFor(w + PADDLE_PAD * 2, h + PADDLE_PAD * 2);
  ctx.translate(PADDLE_PAD, PADDLE_PAD);
  ctx.shadowColor = "rgba(103,232,249,0.75)";
  ctx.shadowBlur = 7;
  const metal = ctx.createLinearGradient(0, 0, 0, h);
  metal.addColorStop(0, "#f8fafc");
  metal.addColorStop(0.2, "#94a3b8");
  metal.addColorStop(0.48, "#e2e8f0");
  metal.addColorStop(0.7, "#475569");
  metal.addColorStop(1, "#1e293b");
  roundedRect(ctx, 0, 0, w, h, 6);
  ctx.fillStyle = metal;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "rgba(255,255,255,0.7)";
  ctx.lineWidth = 0.7;
  ctx.stroke();

  const stripe = ctx.createLinearGradient(w * 0.28, 0, w * 0.72, 0);
  stripe.addColorStop(0, "rgba(34,211,238,0)");
  stripe.addColorStop(0.35, "#22d3ee");
  stripe.addColorStop(0.5, "#ecfeff");
  stripe.addColorStop(0.65, "#22d3ee");
  stripe.addColorStop(1, "rgba(34,211,238,0)");
  roundedRect(ctx, w * 0.25, 3, w * 0.5, h - 6, 3);
  ctx.fillStyle = stripe;
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  roundedRect(ctx, 6, 1.5, w - 12, 1.5, 1);
  ctx.fill();
  return canvas;
}

function makeBall() {
  const size = (B_BALL_R + BALL_PAD) * 2;
  const { canvas, ctx } = canvasFor(size, size);
  const center = size / 2;
  const glow = ctx.createRadialGradient(center, center, 1, center, center, center);
  glow.addColorStop(0, "#ffffff");
  glow.addColorStop(0.25, "#ecfeff");
  glow.addColorStop(0.43, "#67e8f9");
  glow.addColorStop(0.62, "rgba(34,211,238,0.45)");
  glow.addColorStop(1, "rgba(34,211,238,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);
  const core = ctx.createRadialGradient(
    center - 2,
    center - 2,
    0.5,
    center,
    center,
    B_BALL_R,
  );
  core.addColorStop(0, "#ffffff");
  core.addColorStop(0.55, "#cffafe");
  core.addColorStop(1, "#22d3ee");
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(center, center, B_BALL_R, 0, Math.PI * 2);
  ctx.fill();
  return canvas;
}

function makePowerUp(kind: BreakoutPowerUp) {
  const { canvas, ctx } = canvasFor(B_POWERUP_W, B_POWERUP_H);
  const colors: Record<BreakoutPowerUp, [string, string, string]> = {
    wide: ["#a5f3fc", "#0891b2", "W"],
    multi: ["#ddd6fe", "#7c3aed", "M"],
    slow: ["#bfdbfe", "#2563eb", "S"],
    life: ["#fecdd3", "#e11d48", "L"],
  };
  const [light, dark, letter] = colors[kind];
  const gradient = ctx.createLinearGradient(0, 0, 0, B_POWERUP_H);
  gradient.addColorStop(0, light);
  gradient.addColorStop(0.5, dark);
  gradient.addColorStop(1, "#0f172a");
  roundedRect(ctx, 0.5, 0.5, B_POWERUP_W - 1, B_POWERUP_H - 1, 8);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.75)";
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.4)";
  roundedRect(ctx, 4, 2, B_POWERUP_W - 8, 3, 2);
  ctx.fill();
  ctx.font = "900 10px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#fff";
  ctx.fillText(letter, B_POWERUP_W / 2, B_POWERUP_H / 2 + 1);
  return canvas;
}

function makeBackground() {
  const { canvas, ctx } = canvasFor(B_W, B_H);
  const bg = ctx.createLinearGradient(0, 0, 0, B_H);
  bg.addColorStop(0, "#111827");
  bg.addColorStop(0.55, "#14121c");
  bg.addColorStop(1, "#090b14");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, B_W, B_H);
  const glow = ctx.createRadialGradient(B_W / 2, 100, 0, B_W / 2, 100, 260);
  glow.addColorStop(0, "rgba(34,211,238,0.07)");
  glow.addColorStop(1, "rgba(34,211,238,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, B_W, B_H);
  ctx.strokeStyle = "rgba(148,163,184,0.045)";
  ctx.lineWidth = 0.5;
  for (let x = 0; x <= B_W; x += 24) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, B_H);
    ctx.stroke();
  }
  for (let y = 0; y <= B_H; y += 24) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(B_W, y);
    ctx.stroke();
  }
  return canvas;
}

/** Pre-render mọi biến thể HP/crack của layout trước khi loop bắt đầu. */
export function createBreakoutSprites(
  bricks: readonly BreakoutBrick[],
): BreakoutSprites {
  const brickMap = new Map<string, HTMLCanvasElement>();
  const crackMap = new Map<string, HTMLCanvasElement>();
  for (const brick of bricks) {
    const key = brickKey(brick);
    if (!brickMap.has(key)) brickMap.set(key, makeBrick(brick));
    if (!brick.unbreakable && brick.maxHp > 1) {
      for (let hp = 1; hp <= brick.maxHp; hp += 1) {
        const keyForHp = crackKey(brick, hp);
        if (!crackMap.has(keyForHp)) {
          crackMap.set(keyForHp, makeCracks(brick, hp));
        }
      }
    }
  }
  const paddles = new Map<string, HTMLCanvasElement>();
  paddles.set(B_PADDLE_W.toFixed(2), makePaddle(B_PADDLE_W));
  paddles.set((B_PADDLE_W * 1.4).toFixed(2), makePaddle(B_PADDLE_W * 1.4));
  return {
    background: makeBackground(),
    bricks: brickMap,
    cracks: crackMap,
    paddles,
    ball: makeBall(),
    powerUps: {
      wide: makePowerUp("wide"),
      multi: makePowerUp("multi"),
      slow: makePowerUp("slow"),
      life: makePowerUp("life"),
    },
  };
}

export function drawBrickSprite(
  ctx: CanvasRenderingContext2D,
  sprites: BreakoutSprites,
  brick: BreakoutBrick,
) {
  const base = sprites.bricks.get(brickKey(brick));
  if (base) ctx.drawImage(base, brick.x, brick.y, brick.w, brick.h);
  if (!brick.unbreakable && brick.maxHp > 1) {
    const cracks = sprites.cracks.get(crackKey(brick));
    if (cracks) ctx.drawImage(cracks, brick.x, brick.y, brick.w, brick.h);
  }
}

export function drawPaddleSprite(
  ctx: CanvasRenderingContext2D,
  sprites: BreakoutSprites,
  x: number,
  y: number,
  width: number,
) {
  const key = (width > B_PADDLE_W * 1.2
    ? B_PADDLE_W * 1.4
    : B_PADDLE_W
  ).toFixed(2);
  const sprite = sprites.paddles.get(key)!;
  ctx.drawImage(
    sprite,
    x - PADDLE_PAD,
    y - PADDLE_PAD,
    width + PADDLE_PAD * 2,
    B_PADDLE_H + PADDLE_PAD * 2,
  );
}

export function drawBallSprite(
  ctx: CanvasRenderingContext2D,
  sprites: BreakoutSprites,
  x: number,
  y: number,
  scale = 1,
  alpha = 1,
) {
  const size = (B_BALL_R + BALL_PAD) * 2 * scale;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(sprites.ball, x - size / 2, y - size / 2, size, size);
  ctx.restore();
}

export function drawPowerUpSprite(
  ctx: CanvasRenderingContext2D,
  sprites: BreakoutSprites,
  drop: BreakoutDrop,
) {
  ctx.drawImage(
    sprites.powerUps[drop.kind],
    drop.x - B_POWERUP_W / 2,
    drop.y,
    B_POWERUP_W,
    B_POWERUP_H,
  );
}
