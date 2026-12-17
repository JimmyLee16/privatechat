// Sprite cache Whack: garden, đất và búa được pre-render một lần mỗi arena.

export const WHACK_VIEW_W = 390;
export const WHACK_VIEW_H = 480;

export interface WhackSprites {
  background: HTMLCanvasElement;
  hole: HTMLCanvasElement;
  mound: HTMLCanvasElement;
  mallet: HTMLCanvasElement;
  helmet: HTMLCanvasElement;
  goldenGlow: HTMLCanvasElement;
}

const SCALE = 2;
const TAU = Math.PI * 2;

function canvasFor(w: number, h: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(w * SCALE);
  canvas.height = Math.ceil(h * SCALE);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(SCALE, SCALE);
  return { canvas, ctx };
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

function makeBackground() {
  const { canvas, ctx } = canvasFor(WHACK_VIEW_W, WHACK_VIEW_H);
  const grass = ctx.createLinearGradient(0, 0, 0, WHACK_VIEW_H);
  grass.addColorStop(0, "#b9eda0");
  grass.addColorStop(0.48, "#79c66d");
  grass.addColorStop(1, "#438c4d");
  ctx.fillStyle = grass;
  ctx.fillRect(0, 0, WHACK_VIEW_W, WHACK_VIEW_H);

  const sunlight = ctx.createRadialGradient(70, 20, 5, 70, 20, 330);
  sunlight.addColorStop(0, "rgba(255,255,220,0.45)");
  sunlight.addColorStop(1, "rgba(255,255,220,0)");
  ctx.fillStyle = sunlight;
  ctx.fillRect(0, 0, WHACK_VIEW_W, WHACK_VIEW_H);

  // Texture deterministic: chấm cỏ mờ và vệt đất rất nhẹ, không gây nhiễu mục tiêu.
  for (let i = 0; i < 230; i += 1) {
    const x = (i * 83 + 29) % WHACK_VIEW_W;
    const y = (i * 47 + 17) % WHACK_VIEW_H;
    ctx.fillStyle =
      i % 3 === 0 ? "rgba(255,255,255,0.075)" : "rgba(21,85,39,0.065)";
    ctx.fillRect(x, y, 1 + (i % 2), 1 + ((i + 1) % 2));
  }
  ctx.strokeStyle = "rgba(32,105,46,0.12)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 34; i += 1) {
    const x = (i * 61 + 13) % WHACK_VIEW_W;
    const y = (i * 97 + 41) % WHACK_VIEW_H;
    ctx.beginPath();
    ctx.moveTo(x, y + 5);
    ctx.quadraticCurveTo(x - 2, y, x - 5, y - 3);
    ctx.moveTo(x, y + 5);
    ctx.quadraticCurveTo(x + 2, y, x + 5, y - 4);
    ctx.stroke();
  }
  return canvas;
}

function makeHole() {
  const { canvas, ctx } = canvasFor(132, 64);
  ctx.fillStyle = "rgba(28,61,28,0.24)";
  ctx.beginPath();
  ctx.ellipse(66, 37, 62, 21, 0, 0, TAU);
  ctx.fill();
  const rim = ctx.createRadialGradient(54, 18, 4, 66, 27, 58);
  rim.addColorStop(0, "#a96c36");
  rim.addColorStop(0.72, "#71411f");
  rim.addColorStop(1, "#472b19");
  ctx.fillStyle = rim;
  ctx.beginPath();
  ctx.ellipse(66, 27, 55, 20, 0, 0, TAU);
  ctx.fill();
  const dark = ctx.createRadialGradient(66, 22, 3, 66, 26, 46);
  dark.addColorStop(0, "#10100d");
  dark.addColorStop(0.72, "#24190f");
  dark.addColorStop(1, "#58351d");
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.ellipse(66, 25, 46, 13, 0, 0, TAU);
  ctx.fill();
  return canvas;
}

function makeMound() {
  const { canvas, ctx } = canvasFor(132, 58);
  const dirt = ctx.createRadialGradient(48, 8, 4, 66, 25, 70);
  dirt.addColorStop(0, "#c98b4b");
  dirt.addColorStop(0.45, "#9a5d2f");
  dirt.addColorStop(1, "#57331e");
  ctx.fillStyle = dirt;
  ctx.beginPath();
  ctx.moveTo(5, 47);
  ctx.bezierCurveTo(8, 23, 25, 10, 48, 11);
  ctx.bezierCurveTo(66, 1, 89, 8, 99, 17);
  ctx.bezierCurveTo(119, 22, 128, 35, 127, 49);
  ctx.quadraticCurveTo(66, 62, 5, 47);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "#4f923e";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(8, 34);
  ctx.bezierCurveTo(26, 10, 45, 15, 53, 13);
  ctx.bezierCurveTo(78, 5, 104, 17, 123, 35);
  ctx.stroke();
  ctx.strokeStyle = "#82bd52";
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 18; i += 1) {
    const x = 13 + i * 6.2;
    const y = 28 - Math.sin((i / 17) * Math.PI) * 13;
    ctx.beginPath();
    ctx.moveTo(x, y + 5);
    ctx.lineTo(x + (i % 2 ? 3 : -3), y - 3 - (i % 3));
    ctx.stroke();
  }
  for (let i = 0; i < 28; i += 1) {
    const x = 17 + ((i * 37) % 98);
    const y = 24 + ((i * 19) % 25);
    ctx.fillStyle = i % 2 ? "rgba(255,210,140,0.2)" : "rgba(49,25,14,0.22)";
    ctx.beginPath();
    ctx.arc(x, y, 0.8 + (i % 3) * 0.35, 0, TAU);
    ctx.fill();
  }
  return canvas;
}

function makeMallet() {
  const { canvas, ctx } = canvasFor(100, 116);
  ctx.shadowColor = "rgba(25,20,12,0.3)";
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 3;
  const handle = ctx.createLinearGradient(43, 40, 65, 106);
  handle.addColorStop(0, "#f2c17b");
  handle.addColorStop(0.45, "#b87536");
  handle.addColorStop(1, "#71401f");
  roundedRect(ctx, 46, 34, 18, 76, 8);
  ctx.fillStyle = handle;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "rgba(83,42,17,0.65)";
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,230,177,0.55)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(51, 46);
  ctx.lineTo(54, 99);
  ctx.stroke();

  const wood = ctx.createLinearGradient(0, 8, 0, 48);
  wood.addColorStop(0, "#f7cf88");
  wood.addColorStop(0.18, "#dca55b");
  wood.addColorStop(0.65, "#a8622d");
  wood.addColorStop(1, "#71401f");
  ctx.shadowColor = "rgba(25,20,12,0.32)";
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 3;
  roundedRect(ctx, 10, 8, 80, 40, 11);
  ctx.fillStyle = wood;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "#693918";
  ctx.lineWidth = 2;
  ctx.stroke();
  roundedRect(ctx, 16, 12, 68, 10, 5);
  ctx.fillStyle = "rgba(255,239,191,0.45)";
  ctx.fill();
  ctx.fillStyle = "rgba(78,39,17,0.26)";
  roundedRect(ctx, 11, 13, 9, 30, 4);
  ctx.fill();
  roundedRect(ctx, 80, 13, 9, 30, 4);
  ctx.fill();
  ctx.strokeStyle = "rgba(96,49,20,0.35)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(27, 30);
  ctx.bezierCurveTo(40, 25, 52, 36, 72, 28);
  ctx.moveTo(30, 38);
  ctx.bezierCurveTo(46, 33, 56, 42, 69, 36);
  ctx.stroke();
  return canvas;
}

function makeHelmet() {
  const { canvas, ctx } = canvasFor(64, 40);
  const metal = ctx.createLinearGradient(0, 3, 0, 33);
  metal.addColorStop(0, "#f1f5f9");
  metal.addColorStop(0.25, "#a9b7c7");
  metal.addColorStop(0.62, "#526277");
  metal.addColorStop(1, "#273449");
  ctx.fillStyle = metal;
  ctx.beginPath();
  ctx.moveTo(7, 29);
  ctx.arc(32, 29, 25, Math.PI, 0);
  ctx.lineTo(57, 31);
  ctx.lineTo(7, 31);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#1e293b";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  roundedRect(ctx, 3, 28, 58, 8, 4);
  ctx.fillStyle = "#64748b";
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,0.65)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(30, 27, 19, Math.PI * 1.15, Math.PI * 1.65);
  ctx.stroke();
  ctx.fillStyle = "#dbeafe";
  for (const x of [10, 54]) {
    ctx.beginPath();
    ctx.arc(x, 32, 1.6, 0, TAU);
    ctx.fill();
  }
  return canvas;
}

function makeGoldenGlow() {
  const { canvas, ctx } = canvasFor(112, 112);
  const glow = ctx.createRadialGradient(56, 56, 4, 56, 56, 54);
  glow.addColorStop(0, "rgba(255,244,167,0.8)");
  glow.addColorStop(0.35, "rgba(251,191,36,0.38)");
  glow.addColorStop(1, "rgba(251,191,36,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 112, 112);
  return canvas;
}

export function createWhackSprites(): WhackSprites {
  return {
    background: makeBackground(),
    hole: makeHole(),
    mound: makeMound(),
    mallet: makeMallet(),
    helmet: makeHelmet(),
    goldenGlow: makeGoldenGlow(),
  };
}
