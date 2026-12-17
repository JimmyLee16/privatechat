import { withAlpha } from "@/lib/games/canvas";
import type { MazeDirection } from "@/lib/games/solo/maze";

export interface MazeSprites {
  walls: HTMLCanvasElement[];
  floors: HTMLCanvasElement[];
  explorer: Record<MazeDirection, HTMLCanvasElement>;
  key: HTMLCanvasElement;
  door: HTMLCanvasElement;
  openDoor: HTMLCanvasElement;
}

function makeCanvas(size: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Không thể tạo sprite Mê cung");
  return { canvas, ctx };
}

function noise(index: number): number {
  const value = Math.sin(index * 91.731 + 17.17) * 43758.5453;
  return value - Math.floor(value);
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

function renderWall(variant: number, size: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size);
  const bases = ["#514b60", "#575064", "#4b475a", "#5a5367"];
  const gradient = ctx.createLinearGradient(0, 0, size, size);
  gradient.addColorStop(0, bases[variant % bases.length]!);
  gradient.addColorStop(1, "#302c3d");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  // Viên đá so le, mép sáng/tối và mortar mảnh tạo cảm giác brick bevel.
  const rows = 3;
  const brickH = size / rows;
  for (let row = 0; row < rows; row += 1) {
    const y = row * brickH;
    const offset = row % 2 === 0 ? -size * 0.23 : 0;
    for (let col = -1; col < 3; col += 1) {
      const x = offset + col * size * 0.52;
      const light = noise(variant * 31 + row * 7 + col * 3);
      ctx.fillStyle = withAlpha("#ffffff", 0.035 + light * 0.055);
      ctx.fillRect(x + 1, y + 1, size * 0.5, Math.max(1, size * 0.035));
      ctx.fillStyle = withAlpha("#0c0b12", 0.2);
      ctx.fillRect(x + 1, y + brickH - size * 0.055, size * 0.5, size * 0.04);
    }
    ctx.fillStyle = withAlpha("#17141f", 0.52);
    ctx.fillRect(0, y, size, Math.max(1, size * 0.025));
    const seamX = (row % 2 === 0 ? 0.48 : 0.74) * size;
    ctx.fillRect(seamX, y, Math.max(1, size * 0.022), brickH);
  }

  for (let i = 0; i < 24; i += 1) {
    const x = noise(variant * 101 + i * 2) * size;
    const y = noise(variant * 103 + i * 2 + 1) * size;
    ctx.fillStyle = withAlpha(i % 3 === 0 ? "#d8cee2" : "#17131f", 0.08);
    ctx.fillRect(x, y, Math.max(1, size * 0.018), Math.max(1, size * 0.018));
  }
  const bevel = ctx.createLinearGradient(0, 0, 0, size);
  bevel.addColorStop(0, withAlpha("#ffffff", 0.2));
  bevel.addColorStop(0.12, withAlpha("#ffffff", 0));
  bevel.addColorStop(0.86, withAlpha("#000000", 0));
  bevel.addColorStop(1, withAlpha("#000000", 0.34));
  ctx.fillStyle = bevel;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = withAlpha("#aca0bd", 0.18);
  ctx.lineWidth = Math.max(1, size * 0.025);
  ctx.strokeRect(0.5, 0.5, size - 1, size - 1);
  return canvas;
}

function renderFloor(variant: number, size: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size);
  const gradient = ctx.createLinearGradient(0, 0, size, size);
  gradient.addColorStop(0, variant % 2 === 0 ? "#242130" : "#272332");
  gradient.addColorStop(1, "#181620");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 40; i += 1) {
    const x = noise(variant * 149 + i * 2) * size;
    const y = noise(variant * 151 + i * 2 + 1) * size;
    const alpha = 0.025 + noise(variant * 157 + i) * 0.035;
    ctx.fillStyle = withAlpha(i % 2 ? "#c4b5d4" : "#05040a", alpha);
    const side = Math.max(0.7, size * (0.012 + noise(i + variant) * 0.015));
    ctx.fillRect(x, y, side, side);
  }
  ctx.strokeStyle = withAlpha("#afa0c0", 0.055);
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, size - 1, size - 1);
  ctx.fillStyle = withAlpha("#ffffff", 0.025);
  ctx.fillRect(1, 1, size - 2, Math.max(1, size * 0.025));
  return canvas;
}

function drawExplorerFallback(
  ctx: CanvasRenderingContext2D,
  size: number,
): void {
  const s = size / 96;
  ctx.save();
  ctx.scale(s, s);
  ctx.fillStyle = "#7c4d2d";
  roundedRect(ctx, 17, 35, 19, 37, 8);
  ctx.fill();
  ctx.fillStyle = "#28b8b0";
  roundedRect(ctx, 24, 27, 49, 54, 19);
  ctx.fill();
  ctx.fillStyle = "#f3bd8d";
  roundedRect(ctx, 30, 31, 38, 31, 15);
  ctx.fill();
  ctx.fillStyle = "#d99b3c";
  roundedRect(ctx, 24, 20, 51, 17, 8);
  ctx.fill();
  ctx.fillStyle = "#f4c85c";
  roundedRect(ctx, 32, 13, 34, 18, 9);
  ctx.fill();
  ctx.fillStyle = "#243042";
  ctx.beginPath();
  ctx.arc(41, 44, 3.5, 0, Math.PI * 2);
  ctx.arc(56, 44, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#176b70";
  roundedRect(ctx, 29, 75, 15, 11, 5);
  ctx.fill();
  roundedRect(ctx, 54, 75, 15, 11, 5);
  ctx.fill();
  ctx.restore();
}

function explorerSvg(direction: MazeDirection): string {
  const eyeX = direction === "left" ? -6 : direction === "right" ? 6 : 0;
  const eyeY = direction === "up" ? -5 : direction === "down" ? 4 : 0;
  const pupilX = direction === "left" ? -1.8 : direction === "right" ? 1.8 : 0;
  const pupilY = direction === "up" ? -1.5 : direction === "down" ? 1.2 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
  <ellipse cx="49" cy="86" rx="25" ry="6" fill="#070a10" opacity=".35"/>
  <rect x="16" y="35" width="21" height="39" rx="9" fill="#82502e"/>
  <rect x="24" y="27" width="51" height="56" rx="20" fill="#1d8f91"/>
  <rect x="27" y="29" width="45" height="48" rx="18" fill="#35c7bb"/>
  <path d="M30 62 Q49 74 69 61 L69 73 Q49 84 30 72Z" fill="#199a98"/>
  <rect x="30" y="30" width="38" height="34" rx="16" fill="#f3bd8d"/>
  <rect x="24" y="20" width="52" height="17" rx="8" fill="#c98b36"/>
  <rect x="32" y="12" width="35" height="21" rx="10" fill="#f4c85c"/>
  <path d="M35 27 Q49 17 64 27" fill="none" stroke="#ffe59a" stroke-width="3" stroke-linecap="round"/>
  <rect x="43" y="12" width="13" height="5" rx="2.5" fill="#fff0ae" opacity=".75"/>
  <g fill="#fff">
    <ellipse cx="${41 + eyeX}" cy="${44 + eyeY}" rx="5.5" ry="6"/>
    <ellipse cx="${57 + eyeX}" cy="${44 + eyeY}" rx="5.5" ry="6"/>
  </g>
  <g fill="#20283a">
    <circle cx="${41 + eyeX + pupilX}" cy="${44 + eyeY + pupilY}" r="2.8"/>
    <circle cx="${57 + eyeX + pupilX}" cy="${44 + eyeY + pupilY}" r="2.8"/>
  </g>
  <path d="M45 ${55 + eyeY * 0.35} Q49 ${58 + eyeY * 0.35} 53 ${55 + eyeY * 0.35}" fill="none" stroke="#9c5d4b" stroke-width="1.8" stroke-linecap="round"/>
  <rect x="28" y="75" width="17" height="12" rx="5" fill="#155e68"/>
  <rect x="54" y="75" width="17" height="12" rx="5" fill="#155e68"/>
</svg>`;
}

function renderExplorer(direction: MazeDirection, size: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size);
  drawExplorerFallback(ctx, size);
  const image = new Image();
  image.decoding = "async";
  image.onload = () => {
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(image, 0, 0, size, size);
  };
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(explorerSvg(direction))}`;
  return canvas;
}

function renderKey(size: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size);
  const s = size / 64;
  ctx.save();
  ctx.scale(s, s);
  ctx.translate(32, 32);
  ctx.rotate(-Math.PI / 4);
  ctx.shadowColor = withAlpha("#fbbf24", 0.55);
  ctx.shadowBlur = 6;
  ctx.strokeStyle = "#fbbf24";
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(-13, 0, 9, 0, Math.PI * 2);
  ctx.moveTo(-4, 0);
  ctx.lineTo(20, 0);
  ctx.lineTo(20, 8);
  ctx.moveTo(10, 0);
  ctx.lineTo(10, 7);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "#fff1a8";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(-13, 0, 7, Math.PI * 0.85, Math.PI * 1.75);
  ctx.moveTo(-2, -2);
  ctx.lineTo(18, -2);
  ctx.stroke();
  ctx.restore();
  return canvas;
}

function renderDoor(size: number, open: boolean): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(size);
  const s = size / 64;
  ctx.save();
  ctx.scale(s, s);
  if (open) {
    ctx.fillStyle = "#4a2d20";
    ctx.fillRect(3, 3, 9, 58);
    ctx.fillRect(52, 3, 9, 58);
    ctx.fillRect(3, 3, 58, 9);
    ctx.fillStyle = "#9a6338";
    ctx.fillRect(5, 5, 3, 54);
    ctx.fillRect(54, 5, 3, 54);
    ctx.fillRect(7, 5, 50, 3);
    ctx.fillStyle = withAlpha("#fbbf24", 0.18);
    ctx.fillRect(13, 13, 38, 48);
  } else {
    roundedRect(ctx, 3, 2, 58, 60, 5);
    ctx.fillStyle = "#3b241c";
    ctx.fill();
    for (let plank = 0; plank < 5; plank += 1) {
      const x = 6 + plank * 10.5;
      const gradient = ctx.createLinearGradient(x, 0, x + 10, 0);
      gradient.addColorStop(0, "#785036");
      gradient.addColorStop(0.45, "#a66c3d");
      gradient.addColorStop(1, "#5c3929");
      ctx.fillStyle = gradient;
      ctx.fillRect(x, 5, 10, 54);
      ctx.strokeStyle = withAlpha("#2b1712", 0.38);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 3, 9);
      ctx.bezierCurveTo(x + 7, 22, x, 35, x + 5, 55);
      ctx.stroke();
    }
    ctx.fillStyle = "#4a2c22";
    ctx.fillRect(4, 15, 56, 6);
    ctx.fillRect(4, 46, 56, 6);
    ctx.fillStyle = "#d6a13b";
    roundedRect(ctx, 26, 29, 14, 16, 3);
    ctx.fill();
    ctx.strokeStyle = "#f8d878";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(33, 29, 5, Math.PI, 0);
    ctx.stroke();
    ctx.fillStyle = "#60421e";
    ctx.beginPath();
    ctx.arc(33, 36, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  return canvas;
}

/** Gọi trong effect phía client; mọi tile được dựng một lần rồi tái sử dụng. */
export function createMazeSprites(size = 64): MazeSprites {
  const spriteSize = Math.max(32, Math.round(size));
  return {
    walls: [0, 1, 2, 3].map((variant) => renderWall(variant, spriteSize)),
    floors: [0, 1, 2, 3].map((variant) => renderFloor(variant, spriteSize)),
    explorer: {
      up: renderExplorer("up", spriteSize),
      down: renderExplorer("down", spriteSize),
      left: renderExplorer("left", spriteSize),
      right: renderExplorer("right", spriteSize),
    },
    key: renderKey(spriteSize),
    door: renderDoor(spriteSize, false),
    openDoor: renderDoor(spriteSize, true),
  };
}
