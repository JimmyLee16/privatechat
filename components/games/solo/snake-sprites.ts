// Sprite procedural/SVG cache cho Snake: không tải asset ngoài, chỉ tạo canvas
// một lần cho mỗi food/wall variant rồi scale khi vẽ.

export type SnakeFoodKind = "apple" | "gem";

export const SNAKE_FOOD_COLORS: Record<SnakeFoodKind, string> = {
  apple: "#fb4d6d",
  gem: "#a78bfa",
};

const SPRITE_SIZE = 128;
const TAU = Math.PI * 2;

type SpriteEntry = {
  canvas: HTMLCanvasElement;
  ready: boolean;
};

const foodCache = new Map<SnakeFoodKind, SpriteEntry>();
const wallCache = new Map<number, HTMLCanvasElement>();

const FOOD_SVG: Record<SnakeFoodKind, string> = {
  apple: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <defs><radialGradient id="apple" cx="32%" cy="24%" r="76%">
      <stop offset="0" stop-color="#ffb3c1"/><stop offset=".28" stop-color="#fb7185"/>
      <stop offset=".72" stop-color="#e11d48"/><stop offset="1" stop-color="#881337"/>
    </radialGradient></defs>
    <path d="M65 37C48 20 22 31 20 57c-3 32 23 55 43 55 4 0 5-3 9-3s5 3 9 3c21-7 31-37 24-59-7-22-27-25-40-16z" fill="url(#apple)" stroke="#9f1239" stroke-width="3"/>
    <path d="M65 39c-1-13 4-23 12-30" fill="none" stroke="#713f12" stroke-width="7" stroke-linecap="round"/>
    <path d="M72 24C77 8 96 7 105 12c-4 16-19 24-33 12z" fill="#4ade80" stroke="#15803d" stroke-width="2"/>
    <ellipse cx="43" cy="48" rx="10" ry="16" fill="#fff" opacity=".48" transform="rotate(35 43 48)"/>
  </svg>`,
  gem: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <defs><linearGradient id="gem" x1="20" y1="15" x2="105" y2="115" gradientUnits="userSpaceOnUse">
      <stop stop-color="#f5f3ff"/><stop offset=".24" stop-color="#c4b5fd"/>
      <stop offset=".62" stop-color="#8b5cf6"/><stop offset="1" stop-color="#4c1d95"/>
    </linearGradient></defs>
    <path d="M64 8 108 43 91 102 64 121 34 103 18 44z" fill="url(#gem)" stroke="#ddd6fe" stroke-width="3" stroke-linejoin="round"/>
    <path d="m18 44 46 18 44-19M64 8 45 44l19 77 19-78zM34 103l30-41 27 40" fill="none" stroke="#ede9fe" stroke-opacity=".52" stroke-width="2"/>
    <path d="m40 35 20-18-11 33z" fill="#fff" opacity=".7"/>
  </svg>`,
};

function detachedCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = SPRITE_SIZE;
  canvas.height = SPRITE_SIZE;
  return canvas;
}

function foodSprite(kind: SnakeFoodKind): SpriteEntry {
  const cached = foodCache.get(kind);
  if (cached) return cached;
  const entry: SpriteEntry = { canvas: detachedCanvas(), ready: false };
  foodCache.set(kind, entry);
  const image = new Image();
  image.decoding = "async";
  image.onload = () => {
    entry.canvas.getContext("2d")?.drawImage(image, 0, 0, SPRITE_SIZE, SPRITE_SIZE);
    entry.ready = true;
  };
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(FOOD_SVG[kind])}`;
  return entry;
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wallSprite(variant: number): HTMLCanvasElement {
  const key = variant % 3;
  const cached = wallCache.get(key);
  if (cached) return cached;
  const canvas = detachedCanvas();
  const ctx = canvas.getContext("2d")!;
  const bases = ["#475569", "#50596b", "#46525e"];
  const gradient = ctx.createLinearGradient(8, 5, 120, 124);
  gradient.addColorStop(0, "#94a3b8");
  gradient.addColorStop(0.22, bases[key]!);
  gradient.addColorStop(1, "#1e293b");
  roundedRect(ctx, 4, 4, 120, 120, 19);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = "#172033";
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(20, 12);
  ctx.lineTo(108, 12);
  ctx.lineTo(116, 22);
  ctx.lineTo(22, 22);
  ctx.lineTo(12, 34);
  ctx.lineTo(12, 24);
  ctx.closePath();
  ctx.fillStyle = "rgba(255,255,255,.2)";
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(12, 26);
  ctx.lineTo(22, 22);
  ctx.lineTo(22, 105);
  ctx.lineTo(12, 116);
  ctx.closePath();
  ctx.fillStyle = "rgba(255,255,255,.1)";
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(18, 113);
  ctx.lineTo(108, 113);
  ctx.lineTo(116, 102);
  ctx.lineTo(116, 112);
  ctx.lineTo(106, 120);
  ctx.lineTo(24, 120);
  ctx.closePath();
  ctx.fillStyle = "rgba(0,0,0,.28)";
  ctx.fill();

  ctx.strokeStyle = "rgba(15,23,42,.38)";
  ctx.lineWidth = 2.5;
  ctx.lineCap = "round";
  ctx.beginPath();
  if (key === 0) {
    ctx.moveTo(75, 35);
    ctx.lineTo(65, 53);
    ctx.lineTo(74, 63);
    ctx.lineTo(66, 78);
  } else if (key === 1) {
    ctx.moveTo(35, 76);
    ctx.lineTo(52, 67);
    ctx.lineTo(62, 72);
  } else {
    ctx.moveTo(84, 61);
    ctx.lineTo(94, 74);
    ctx.lineTo(87, 90);
  }
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,.1)";
  for (const [x, y] of [[39, 40], [94, 35], [43, 96], [99, 98]]) {
    ctx.beginPath();
    ctx.arc(x + key * 2, y, 2, 0, TAU);
    ctx.fill();
  }
  wallCache.set(key, canvas);
  return canvas;
}

function fallbackApple(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  const gradient = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.08, cx, cy, r);
  gradient.addColorStop(0, "#fecdd3");
  gradient.addColorStop(0.35, "#fb7185");
  gradient.addColorStop(1, "#be123c");
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.45);
  ctx.bezierCurveTo(cx - r * 0.9, cy - r, cx - r * 1.1, cy + r * 0.65, cx, cy + r);
  ctx.bezierCurveTo(cx + r * 1.1, cy + r * 0.65, cx + r * 0.9, cy - r, cx, cy - r * 0.45);
  ctx.fill();
  ctx.strokeStyle = "#78350f";
  ctx.lineWidth = Math.max(1.5, r * 0.12);
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.42);
  ctx.lineTo(cx + r * 0.18, cy - r * 0.9);
  ctx.stroke();
  ctx.fillStyle = "#4ade80";
  ctx.beginPath();
  ctx.ellipse(cx + r * 0.42, cy - r * 0.78, r * 0.35, r * 0.16, -0.45, 0, TAU);
  ctx.fill();
}

function fallbackGem(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  const gradient = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  gradient.addColorStop(0, "#f5f3ff");
  gradient.addColorStop(0.4, "#a78bfa");
  gradient.addColorStop(1, "#5b21b6");
  ctx.fillStyle = gradient;
  ctx.strokeStyle = "#ddd6fe";
  ctx.lineWidth = Math.max(1, r * 0.08);
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r * 0.85, cy - r * 0.35);
  ctx.lineTo(cx + r * 0.55, cy + r * 0.75);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r * 0.6, cy + r * 0.7);
  ctx.lineTo(cx - r * 0.85, cy - r * 0.35);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

export function snakeFoodKind(score: number, level: number): SnakeFoodKind {
  return (score + level) % 4 === 0 ? "gem" : "apple";
}

/** Vẽ food có pulse nhẹ; SVG chưa decode xong thì dùng vector fallback. */
export function drawSnakeFood(
  ctx: CanvasRenderingContext2D,
  kind: SnakeFoodKind,
  cx: number,
  cy: number,
  cell: number,
  now: number,
  motionReduced: boolean,
) {
  const pulse = motionReduced ? 1 : 1 + Math.sin(now / 230) * 0.055;
  const radius = cell * 0.43 * pulse;
  const halo = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius * 1.55);
  halo.addColorStop(0, `${SNAKE_FOOD_COLORS[kind]}55`);
  halo.addColorStop(1, `${SNAKE_FOOD_COLORS[kind]}00`);
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 1.55, 0, TAU);
  ctx.fill();

  const sprite = foodSprite(kind);
  if (sprite.ready) {
    ctx.drawImage(sprite.canvas, cx - radius, cy - radius, radius * 2, radius * 2);
  } else if (kind === "apple") {
    fallbackApple(ctx, cx, cy, radius * 0.82);
  } else {
    fallbackGem(ctx, cx, cy, radius * 0.88);
  }
}

/** Tường đá vát cạnh đã pre-render; chỉ drawImage trong game loop. */
export function drawSnakeWall(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  index: number,
) {
  ctx.drawImage(wallSprite(index), x + 0.35, y + 0.35, size - 0.7, size - 0.7);
}
