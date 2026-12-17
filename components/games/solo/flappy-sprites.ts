import { assetUrl, BG } from "@/lib/games/assets";
import { F_GROUND, F_H, F_PIPE_W, F_W } from "@/lib/games/solo/flappy";

export type FlappyTheme = "night" | "day";

export interface FlappyPalette {
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  star: string | null;
  moonFill: string | null;
  moonGlow: string | null;
  sunCore: string | null;
  sunHaloIn: string | null;
  sunHaloOut: string | null;
  cloudFar: string;
  cloudNear: string;
  skylineA: string;
  skylineB: string;
  pipeLight: string;
  pipeBase: string;
  pipeDark: string;
  rimLight: string;
  rimBase: string;
  rimDark: string;
  pipeEdge: string;
  pipeStripe: string;
  pipeHi: string;
  pipeShadow: string;
  ridge: string;
  grassA: string;
  grassB: string;
  dirt: string;
  dirtDeep: string;
}

/** Bảng màu ngày/đêm nguyên bản; theme màn chỉ chọn lớp decor phía sau. */
export const PALETTES: Record<FlappyTheme, FlappyPalette> = {
  night: {
    skyTop: "#0e1630",
    skyMid: "#1a2547",
    skyHorizon: "#27345e",
    star: "#dfe6ff",
    moonFill: "#f8f3d8",
    moonGlow: "rgba(248,243,216,0.16)",
    sunCore: null,
    sunHaloIn: null,
    sunHaloOut: null,
    cloudFar: "rgba(165,185,235,0.10)",
    cloudNear: "rgba(180,200,240,0.16)",
    skylineA: "#0a0e1e",
    skylineB: "#0d1226",
    pipeLight: "#35a583",
    pipeBase: "#237a60",
    pipeDark: "#155744",
    rimLight: "#2a8a6b",
    rimBase: "#1e6a52",
    rimDark: "#123f31",
    pipeEdge: "#0b2a20",
    pipeStripe: "rgba(0,0,0,0.16)",
    pipeHi: "rgba(255,255,255,0.14)",
    pipeShadow: "rgba(0,0,0,0.22)",
    ridge: "#4ecf9f",
    grassA: "#1f7a5c",
    grassB: "#175f46",
    dirt: "#221f38",
    dirtDeep: "#191731",
  },
  day: {
    skyTop: "#5fb6ee",
    skyMid: "#8fd0f6",
    skyHorizon: "#e9f6fe",
    star: null,
    moonFill: null,
    moonGlow: null,
    sunCore: "#ffd93b",
    sunHaloIn: "rgba(255,220,90,0.5)",
    sunHaloOut: "rgba(255,220,90,0)",
    cloudFar: "rgba(255,255,255,0.65)",
    cloudNear: "rgba(255,255,255,0.85)",
    skylineA: "#a8c8e8",
    skylineB: "#96b9de",
    pipeLight: "#8fdc5a",
    pipeBase: "#58b12f",
    pipeDark: "#3a7d1f",
    rimLight: "#7ecf4e",
    rimBase: "#4ea32c",
    rimDark: "#36701c",
    pipeEdge: "#274d12",
    pipeStripe: "rgba(0,0,0,0.12)",
    pipeHi: "rgba(255,255,255,0.38)",
    pipeShadow: "rgba(0,0,0,0.16)",
    ridge: "#a5ef7c",
    grassA: "#71c937",
    grassB: "#54a627",
    dirt: "#dbb96f",
    dirtDeep: "#c9a758",
  },
};

export const FLAPPY_BG_SOURCES = {
  building: assetUrl(BG.building),
  tree: assetUrl(BG.tree),
  cloud: assetUrl(BG.cloud),
  cloudAlt: assetUrl(BG.cloudAlt),
  star: assetUrl(BG.star),
} as const;

export type FlappyBgImages = Record<
  keyof typeof FLAPPY_BG_SOURCES,
  HTMLImageElement | null
>;

export const FLAPPY_CAP_H = 18;
export const FLAPPY_GROUND_TILE_W = 72;

export interface FlappySprites {
  body: HTMLCanvasElement;
  cap: HTMLCanvasElement;
  ground: HTMLCanvasElement;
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

/** Texture ống/cap/đất tạo một lần cho mỗi palette, không tạo gradient trong rAF. */
export function createFlappySprites(theme: FlappyTheme): FlappySprites {
  const pal = PALETTES[theme];
  const body = surface(F_PIPE_W, F_H - F_GROUND, (ctx) => {
    const round = ctx.createLinearGradient(0, 0, F_PIPE_W, 0);
    round.addColorStop(0, pal.pipeDark);
    round.addColorStop(0.16, pal.pipeLight);
    round.addColorStop(0.48, pal.pipeBase);
    round.addColorStop(0.82, pal.pipeBase);
    round.addColorStop(1, pal.pipeDark);
    ctx.fillStyle = round;
    ctx.fillRect(0, 0, F_PIPE_W, F_H - F_GROUND);

    const vertical = ctx.createLinearGradient(0, 0, 0, F_H - F_GROUND);
    vertical.addColorStop(0, "rgba(255,255,255,0.12)");
    vertical.addColorStop(0.5, "rgba(255,255,255,0)");
    vertical.addColorStop(1, "rgba(0,0,0,0.18)");
    ctx.fillStyle = vertical;
    ctx.fillRect(0, 0, F_PIPE_W, F_H - F_GROUND);

    const highlight = ctx.createLinearGradient(0, 0, 0, F_H - F_GROUND);
    highlight.addColorStop(0, pal.pipeHi);
    highlight.addColorStop(1, "rgba(255,255,255,0.02)");
    ctx.fillStyle = highlight;
    ctx.fillRect(6, 0, 6, F_H - F_GROUND);
    ctx.fillStyle = pal.pipeShadow;
    ctx.fillRect(F_PIPE_W - 10, 0, 6, F_H - F_GROUND);
    ctx.fillStyle = pal.pipeStripe;
    for (let y = 38; y < F_H - F_GROUND; y += 54) {
      ctx.fillRect(2, y, F_PIPE_W - 4, 4);
      ctx.fillRect(5, y + 4, F_PIPE_W - 10, 1);
    }
    ctx.strokeStyle = pal.pipeEdge;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(0.75, 0, F_PIPE_W - 1.5, F_H - F_GROUND);
  });

  const cap = surface(F_PIPE_W + 6, FLAPPY_CAP_H, (ctx) => {
    const w = F_PIPE_W + 6;
    const round = ctx.createLinearGradient(0, 0, w, 0);
    round.addColorStop(0, pal.rimDark);
    round.addColorStop(0.18, pal.rimLight);
    round.addColorStop(0.5, pal.rimBase);
    round.addColorStop(1, pal.rimDark);
    ctx.fillStyle = round;
    ctx.fillRect(0, 0, w, FLAPPY_CAP_H);
    const lip = ctx.createLinearGradient(0, 0, 0, FLAPPY_CAP_H);
    lip.addColorStop(0, "rgba(255,255,255,0.25)");
    lip.addColorStop(0.28, "rgba(255,255,255,0.03)");
    lip.addColorStop(1, "rgba(0,0,0,0.28)");
    ctx.fillStyle = lip;
    ctx.fillRect(0, 0, w, FLAPPY_CAP_H);
    ctx.fillStyle = pal.pipeHi;
    ctx.fillRect(6, 3, 6, FLAPPY_CAP_H - 7);
    ctx.fillStyle = pal.ridge;
    ctx.globalAlpha = 0.5;
    ctx.fillRect(2, 1, w - 4, 2);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = pal.pipeEdge;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, FLAPPY_CAP_H - 2);
  });

  const ground = surface(FLAPPY_GROUND_TILE_W, F_GROUND, (ctx) => {
    const dirt = ctx.createLinearGradient(0, 16, 0, F_GROUND);
    dirt.addColorStop(0, pal.dirt);
    dirt.addColorStop(1, pal.dirtDeep);
    ctx.fillStyle = dirt;
    ctx.fillRect(0, 0, FLAPPY_GROUND_TILE_W, F_GROUND);
    ctx.fillStyle = pal.grassA;
    ctx.fillRect(0, 0, FLAPPY_GROUND_TILE_W, 17);
    ctx.fillStyle = pal.grassB;
    ctx.beginPath();
    ctx.moveTo(24, 0);
    ctx.lineTo(48, 0);
    ctx.lineTo(60, 17);
    ctx.lineTo(36, 17);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = pal.ridge;
    ctx.fillRect(0, 0, FLAPPY_GROUND_TILE_W, 3);
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.fillRect(0, 17, FLAPPY_GROUND_TILE_W, 2);
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    for (const [x, y, r] of [[12, 32, 2], [51, 43, 2.5], [30, 55, 1.5]] as const) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  return { body, cap, ground };
}

function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const decorRng = mulberry32(1234);
const STARS = Array.from({ length: 40 }, () => ({
  x: decorRng() * F_W,
  y: 8 + decorRng() * (F_H - F_GROUND - 174),
  r: 0.5 + decorRng() * 1.3,
  phase: decorRng() * Math.PI * 2,
  a: 0.45 + decorRng() * 0.5,
}));
const mod = (n: number, m: number) => ((n % m) + m) % m;
const ready = (img: HTMLImageElement | null): img is HTMLImageElement =>
  Boolean(img?.complete && img.naturalWidth > 0);

function drawStars(
  ctx: CanvasRenderingContext2D,
  now: number,
  color: string,
  motionReduced: boolean,
  intensity: number,
) {
  ctx.save();
  const baseAlpha = ctx.globalAlpha;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  for (const star of STARS) {
    const twinkle = motionReduced
      ? star.a
      : star.a * (0.45 + 0.55 * Math.sin(now / 300 + star.phase));
    ctx.globalAlpha = baseAlpha * Math.max(0.06, twinkle) * intensity;
    ctx.beginPath();
    ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawMoon(
  ctx: CanvasRenderingContext2D,
  sky: CanvasGradient,
  fill: string,
  glow: string,
) {
  const x = F_W - 72;
  const y = 84;
  const halo = ctx.createRadialGradient(x, y, 12, x, y, 56);
  halo.addColorStop(0, glow);
  halo.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(x, y, 56, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = sky;
  ctx.beginPath();
  ctx.arc(x + 9, y - 6, 17.5, 0, Math.PI * 2);
  ctx.fill();
}

function drawSun(ctx: CanvasRenderingContext2D, pal: FlappyPalette) {
  if (!pal.sunCore || !pal.sunHaloIn || !pal.sunHaloOut) return;
  const x = F_W - 72;
  const y = 84;
  const halo = ctx.createRadialGradient(x, y, 10, x, y, 57);
  halo.addColorStop(0, pal.sunHaloIn);
  halo.addColorStop(1, pal.sunHaloOut);
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(x, y, 57, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.sunCore;
  ctx.beginPath();
  ctx.arc(x, y, 19, 0, Math.PI * 2);
  ctx.fill();
}

function drawCloudFallback(
  ctx: CanvasRenderingContext2D,
  worldX: number,
  color: string,
  factor: number,
) {
  const period = F_W + 100;
  ctx.fillStyle = color;
  for (let i = 0; i < 3; i += 1) {
    const x = mod(i * 130 + 40 - worldX * factor, period) - 50;
    const y = 90 + i * 72;
    ctx.beginPath();
    ctx.ellipse(x, y, 28, 10, 0, 0, Math.PI * 2);
    ctx.ellipse(x - 18, y + 4, 14, 7, 0, 0, Math.PI * 2);
    ctx.ellipse(x + 18, y + 4, 15, 8, 0, 0, Math.PI * 2);
    ctx.ellipse(x + 2, y - 7, 15, 9, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawScrollingImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  worldX: number,
  factor: number,
  y: number,
  height: number,
  alpha: number,
  gap: number,
): boolean {
  if (!ready(img)) return false;
  const width = height * (img.naturalWidth / img.naturalHeight);
  const period = Math.max(12, width + gap);
  const offset = mod(worldX * factor, period);
  ctx.save();
  ctx.globalAlpha *= alpha;
  for (let x = -offset - period; x < F_W + period; x += period) {
    ctx.drawImage(img, x, y, width, height);
  }
  ctx.restore();
  return true;
}

function drawCityFallback(
  ctx: CanvasRenderingContext2D,
  worldX: number,
  pal: FlappyPalette,
) {
  const base = F_H - F_GROUND;
  const period = F_W + 48;
  for (let i = 0; i < 12; i += 1) {
    const w = 20 + (i % 3) * 6;
    const h = 28 + ((i * 23) % 58);
    const x = mod(i * 31 - worldX * 0.16, period) - 32;
    ctx.fillStyle = i % 2 === 0 ? pal.skylineA : pal.skylineB;
    ctx.fillRect(x, base - h, w, h);
    if (i % 4 === 0) ctx.fillRect(x + w / 2 - 1, base - h - 9, 2, 9);
  }
}

function drawForestFallback(ctx: CanvasRenderingContext2D, worldX: number) {
  const base = F_H - F_GROUND;
  for (let i = 0; i < 9; i += 1) {
    const x = mod(i * 43 - worldX * 0.12, F_W + 60) - 30;
    const h = 62 + (i % 3) * 15;
    ctx.fillStyle = i % 2 === 0 ? "#1d5f45" : "#2b7450";
    ctx.beginPath();
    ctx.moveTo(x, base - h);
    ctx.lineTo(x - 25, base);
    ctx.lineTo(x + 25, base);
    ctx.closePath();
    ctx.fill();
  }
}

function drawStageStars(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  worldX: number,
) {
  if (!ready(img)) return;
  ctx.save();
  ctx.globalAlpha *= 0.72;
  for (let i = 0; i < 22; i += 1) {
    const star = STARS[i]!;
    const size = 8 + star.r * 7;
    const x = mod(star.x - worldX * 0.035, F_W + 24) - 12;
    ctx.drawImage(img, x - size / 2, star.y - size / 2, size, size);
  }
  ctx.restore();
}

/** Bốn stage: 0 city, 1 forest, 2 clouds, 3 night stars. */
export function drawFlappyBackground(
  ctx: CanvasRenderingContext2D,
  stage: number,
  images: FlappyBgImages,
  worldX: number,
  now: number,
  theme: FlappyTheme,
  motionReduced: boolean,
) {
  const pal = PALETTES[theme];
  const normalized = mod(Math.floor(stage), 4);
  ctx.save();
  const sky = ctx.createLinearGradient(0, 0, 0, F_H);
  sky.addColorStop(0, pal.skyTop);
  sky.addColorStop(0.72, pal.skyMid);
  sky.addColorStop(1, pal.skyHorizon);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, F_W, F_H);

  if (pal.star) drawStars(ctx, now, pal.star, motionReduced, normalized === 3 ? 1 : 0.5);
  if (pal.moonFill && pal.moonGlow) drawMoon(ctx, sky, pal.moonFill, pal.moonGlow);
  drawSun(ctx, pal);

  if (normalized === 0) {
    if (!drawScrollingImage(ctx, images.cloudAlt, worldX, 0.2, 82, 48, theme === "day" ? 0.5 : 0.16, 100)) {
      drawCloudFallback(ctx, worldX, pal.cloudFar, 0.2);
    }
    if (!drawScrollingImage(ctx, images.building, worldX, 0.16, F_H - F_GROUND - 104, 104, 0.82, 12)) {
      drawCityFallback(ctx, worldX, pal);
    }
  } else if (normalized === 1) {
    if (!drawScrollingImage(ctx, images.cloudAlt, worldX, 0.18, 68, 46, theme === "day" ? 0.42 : 0.13, 110)) {
      drawCloudFallback(ctx, worldX, pal.cloudFar, 0.18);
    }
    if (!drawScrollingImage(ctx, images.tree, worldX, 0.12, F_H - F_GROUND - 122, 122, 0.9, 8)) {
      drawForestFallback(ctx, worldX);
    }
  } else if (normalized === 2) {
    if (!drawScrollingImage(ctx, images.cloudAlt, worldX, 0.16, 74, 62, theme === "day" ? 0.6 : 0.18, 70)) {
      drawCloudFallback(ctx, worldX, pal.cloudFar, 0.16);
    }
    if (!drawScrollingImage(ctx, images.cloud, worldX, 0.34, 190, 88, theme === "day" ? 0.88 : 0.28, 46)) {
      drawCloudFallback(ctx, worldX, pal.cloudNear, 0.34);
    }
  } else {
    drawStageStars(ctx, images.star, worldX);
    if (!drawScrollingImage(ctx, images.cloudAlt, worldX, 0.14, 190, 54, 0.12, 120)) {
      drawCloudFallback(ctx, worldX, pal.cloudFar, 0.14);
    }
  }
  ctx.restore();
}

export function drawFlappyGround(
  ctx: CanvasRenderingContext2D,
  sprites: FlappySprites,
  worldX: number,
) {
  const offset = mod(worldX, FLAPPY_GROUND_TILE_W);
  for (let x = -offset - FLAPPY_GROUND_TILE_W; x < F_W + FLAPPY_GROUND_TILE_W; x += FLAPPY_GROUND_TILE_W) {
    ctx.drawImage(sprites.ground, x, F_H - F_GROUND, FLAPPY_GROUND_TILE_W, F_GROUND);
  }
}

let featherTexture: HTMLImageElement | null = null;

/** SVG nhỏ dạng lông vẹt; ParticleSystem có fallback procedural khi ảnh đang tải. */
export function getFlappyFeatherTexture(): HTMLImageElement {
  if (featherTexture) return featherTexture;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><path d="M3 17C1 9 6 2 16 2c2 8-3 14-11 14z" fill="#ffd93b" stroke="#e2574c" stroke-width="1.2"/><path d="M3 18L14 5M6 14l-1-5m4 2l5-1" fill="none" stroke="#8f2a1c" stroke-width="1" stroke-linecap="round"/></svg>`;
  featherTexture = new Image();
  featherTexture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return featherTexture;
}
