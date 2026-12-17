// SVG dựng sẵn cho cờ/mìn; canvas vẽ procedural khi ảnh đang tải.

const spriteUrl = (svg: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export const MINES_FLAG_SPRITE_URL = spriteUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs><linearGradient id="r" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fb7185"/><stop offset="1" stop-color="#dc2626"/></linearGradient></defs>
  <path d="M17 55h29M25 12v43" fill="none" stroke="#e2e8f0" stroke-width="5" stroke-linecap="round"/>
  <path d="M28 9l27 11-27 12z" fill="url(#r)"/>
  <path d="M31 13l16 7-16 6z" fill="#fff" opacity=".2"/>
</svg>`);

export const MINES_MINE_SPRITE_URL = spriteUrl(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs><radialGradient id="b" cx="35%" cy="28%" r="72%"><stop stop-color="#475569"/><stop offset=".35" stop-color="#1f2937"/><stop offset="1" stop-color="#05070b"/></radialGradient></defs>
  <g stroke="#080b12" stroke-width="5" stroke-linecap="round"><path d="M32 5v10M32 49v10M5 32h10M49 32h10M13 13l7 7M44 44l7 7M51 13l-7 7M20 44l-7 7"/></g>
  <circle cx="32" cy="32" r="21" fill="url(#b)" stroke="#64748b" stroke-opacity=".45"/>
  <ellipse cx="25" cy="23" rx="6" ry="4" fill="#fff" opacity=".65" transform="rotate(-35 25 23)"/>
</svg>`);

export function drawFlagFallback(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  cell: number,
) {
  const px = cx - cell * 0.08;
  const top = cy - cell * 0.29;
  const bottom = cy + cell * 0.3;
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = Math.max(1.5, cell * 0.055);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(px, top);
  ctx.lineTo(px, bottom);
  ctx.moveTo(px - cell * 0.12, bottom);
  ctx.lineTo(px + cell * 0.14, bottom);
  ctx.stroke();
  ctx.fillStyle = "#ef4444";
  ctx.beginPath();
  ctx.moveTo(px + cell * 0.03, top);
  ctx.lineTo(px + cell * 0.37, top + cell * 0.12);
  ctx.lineTo(px + cell * 0.03, top + cell * 0.25);
  ctx.closePath();
  ctx.fill();
}

export function drawMineFallback(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  cell: number,
) {
  const radius = cell * 0.22;
  ctx.strokeStyle = "#080b12";
  ctx.lineWidth = Math.max(1.5, cell * 0.055);
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let k = 0; k < 8; k += 1) {
    const angle = (k * Math.PI) / 4;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.moveTo(cx + cos * radius * 0.65, cy + sin * radius * 0.65);
    ctx.lineTo(cx + cos * radius * 1.55, cy + sin * radius * 1.55);
  }
  ctx.stroke();
  const gradient = ctx.createRadialGradient(
    cx - radius * 0.35,
    cy - radius * 0.4,
    radius * 0.1,
    cx,
    cy,
    radius,
  );
  gradient.addColorStop(0, "#475569");
  gradient.addColorStop(0.4, "#1f2937");
  gradient.addColorStop(1, "#05070b");
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,.72)";
  ctx.beginPath();
  ctx.ellipse(cx - radius * 0.34, cy - radius * 0.38, radius * 0.26, radius * 0.16, -0.6, 0, Math.PI * 2);
  ctx.fill();
}

function drawSprite(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement | null | undefined,
  cx: number,
  cy: number,
  cell: number,
  fallback: (ctx: CanvasRenderingContext2D, cx: number, cy: number, cell: number) => void,
) {
  if (image?.complete && image.naturalWidth > 0) {
    const size = cell * 0.82;
    ctx.drawImage(image, cx - size / 2, cy - size / 2, size, size);
  } else {
    fallback(ctx, cx, cy, cell);
  }
}

export function drawFlagSprite(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement | null | undefined,
  cx: number,
  cy: number,
  cell: number,
) {
  drawSprite(ctx, image, cx, cy, cell, drawFlagFallback);
}

export function drawMineSprite(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement | null | undefined,
  cx: number,
  cy: number,
  cell: number,
) {
  drawSprite(ctx, image, cx, cy, cell, drawMineFallback);
}
