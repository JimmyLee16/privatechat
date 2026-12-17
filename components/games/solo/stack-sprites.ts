// Sprite/background cache cho Stack: gradient và asset chỉ rasterize một lần.

import { assetUrl, BG } from "@/lib/games/assets";
import {
  STACK_BASE_W,
  STACK_BLOCK_H,
  STACK_H,
  STACK_W,
  type StackBlock,
} from "@/lib/games/solo/stack";

const SCALE = 2;
const DEPTH = 6;
const PAD = 1;
const TAU = Math.PI * 2;

export interface StackSprites {
  city: HTMLCanvasElement;
  clouds: HTMLCanvasElement;
  space: HTMLCanvasElement;
  hue: number;
  blocks: Map<string, HTMLCanvasElement>;
}

interface DrawBlockOptions {
  current?: boolean;
  alpha?: number;
  rotation?: number;
}

function canvasFor(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width * SCALE));
  canvas.height = Math.max(1, Math.ceil(height * SCALE));
  return canvas;
}

function layerContext(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")!;
  ctx.save();
  ctx.setTransform(
    canvas.width / STACK_W,
    0,
    0,
    canvas.height / STACK_H,
    0,
    0,
  );
  ctx.clearRect(0, 0, STACK_W, STACK_H);
  return ctx;
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function paintCity(canvas: HTMLCanvasElement, building?: HTMLImageElement) {
  const ctx = layerContext(canvas);
  const sky = ctx.createLinearGradient(0, 0, 0, STACK_H);
  sky.addColorStop(0, "#17152f");
  sky.addColorStop(0.58, "#4b365c");
  sky.addColorStop(1, "#cf7d79");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, STACK_W, STACK_H);

  // Silhouette procedural luôn sẵn sàng, asset building phủ lên sau khi tải.
  for (let i = 0; i < 13; i += 1) {
    const width = 27 + ((i * 17) % 25);
    const height = 55 + ((i * 43) % 112);
    const x = i * 31 - 15;
    const y = STACK_H - height;
    ctx.fillStyle = i % 2 ? "#17182a" : "#202037";
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = "rgba(253, 211, 130, 0.38)";
    for (let wy = y + 12; wy < STACK_H - 12; wy += 17) {
      for (let wx = x + 7; wx < x + width - 4; wx += 12) {
        if ((Math.round(wx + wy) + i) % 3 === 0) ctx.fillRect(wx, wy, 3, 5);
      }
    }
  }
  if (building?.complete && building.naturalWidth > 0) {
    const height = 132;
    const width = (height * building.naturalWidth) / building.naturalHeight;
    ctx.globalAlpha = 0.66;
    for (let x = -width * 0.35; x < STACK_W + width; x += width - 3) {
      ctx.drawImage(building, x, STACK_H - height, width, height);
    }
    ctx.globalAlpha = 1;
  }
  const ground = ctx.createLinearGradient(0, STACK_H - 30, 0, STACK_H);
  ground.addColorStop(0, "rgba(12, 13, 27, 0)");
  ground.addColorStop(1, "#0b0c19");
  ctx.fillStyle = ground;
  ctx.fillRect(0, STACK_H - 34, STACK_W, 34);
  ctx.restore();
}

function paintClouds(
  canvas: HTMLCanvasElement,
  cloud?: HTMLImageElement,
  cloudAlt?: HTMLImageElement,
) {
  const ctx = layerContext(canvas);
  const sky = ctx.createLinearGradient(0, 0, 0, STACK_H);
  sky.addColorStop(0, "#233b68");
  sky.addColorStop(0.55, "#657ba4");
  sky.addColorStop(1, "#c095b2");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, STACK_W, STACK_H);
  ctx.fillStyle = "rgba(238, 242, 255, 0.12)";
  for (let i = 0; i < 9; i += 1) {
    const x = (i * 79 + 24) % (STACK_W + 80) - 40;
    const y = 44 + ((i * 97) % 390);
    ctx.beginPath();
    ctx.ellipse(x, y, 42 + (i % 3) * 12, 14 + (i % 2) * 7, 0, 0, TAU);
    ctx.fill();
  }

  const drawCloud = (
    image: HTMLImageElement | undefined,
    x: number,
    y: number,
    width: number,
    alpha: number,
  ) => {
    if (!image?.complete || image.naturalWidth === 0) return;
    const height = (width * image.naturalHeight) / image.naturalWidth;
    ctx.globalAlpha = alpha;
    ctx.drawImage(image, x, y, width, height);
  };
  drawCloud(cloud, -24, 72, 154, 0.72);
  drawCloud(cloudAlt, 224, 142, 174, 0.66);
  drawCloud(cloud, 76, 290, 188, 0.58);
  drawCloud(cloudAlt, -48, 422, 142, 0.52);
  drawCloud(cloud, 278, 390, 122, 0.48);
  ctx.restore();
}

function paintSpace(canvas: HTMLCanvasElement, star?: HTMLImageElement) {
  const ctx = layerContext(canvas);
  const sky = ctx.createLinearGradient(0, 0, 0, STACK_H);
  sky.addColorStop(0, "#030611");
  sky.addColorStop(0.62, "#0d1029");
  sky.addColorStop(1, "#29173e");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, STACK_W, STACK_H);
  for (let i = 0; i < 92; i += 1) {
    const x = (i * 83 + 17) % STACK_W;
    const y = (i * 47 + 29) % STACK_H;
    const radius = 0.35 + (i % 4) * 0.28;
    ctx.globalAlpha = 0.25 + (i % 5) * 0.12;
    ctx.fillStyle = i % 3 === 0 ? "#d8b4fe" : "#e0f2fe";
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.fill();
  }
  if (star?.complete && star.naturalWidth > 0) {
    for (let i = 0; i < 18; i += 1) {
      const size = 8 + (i % 4) * 4;
      const x = (i * 101 + 37) % (STACK_W - 20);
      const y = (i * 71 + 13) % (STACK_H - 30);
      ctx.globalAlpha = 0.2 + (i % 3) * 0.15;
      ctx.drawImage(star, x, y, size, size);
    }
  }
  ctx.restore();
}

function loadImage(path: string, onLoad: (image: HTMLImageElement) => void) {
  const image = new Image();
  image.decoding = "async";
  image.onload = () => onLoad(image);
  image.onerror = () => undefined;
  image.src = assetUrl(path);
}

function makeBlock(
  width: number,
  height: number,
  hue: number,
  current: boolean,
): HTMLCanvasElement {
  const canvas = canvasFor(width + DEPTH + PAD * 2, height + DEPTH + PAD * 2);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(SCALE, SCALE);
  ctx.translate(PAD, PAD);
  const saturation = current ? 92 : 80;

  // Mặt trên sáng và mặt cạnh tối tạo khối pseudo-3D.
  const top = ctx.createLinearGradient(0, 0, width + DEPTH, DEPTH);
  top.addColorStop(0, `hsl(${hue} ${saturation}% 88%)`);
  top.addColorStop(1, `hsl(${(hue + 18) % 360} ${saturation}% 68%)`);
  ctx.fillStyle = top;
  ctx.beginPath();
  ctx.moveTo(0, DEPTH);
  ctx.lineTo(DEPTH, 0);
  ctx.lineTo(width + DEPTH, 0);
  ctx.lineTo(width, DEPTH);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = `hsl(${(hue + 18) % 360} ${Math.max(60, saturation - 12)}% 34%)`;
  ctx.beginPath();
  ctx.moveTo(width, DEPTH);
  ctx.lineTo(width + DEPTH, 0);
  ctx.lineTo(width + DEPTH, height);
  ctx.lineTo(width, height + DEPTH);
  ctx.closePath();
  ctx.fill();

  const front = ctx.createLinearGradient(0, DEPTH, 0, height + DEPTH);
  front.addColorStop(0, `hsl(${hue} ${saturation}% ${current ? 76 : 69}%)`);
  front.addColorStop(0.22, `hsl(${hue} ${saturation}% ${current ? 65 : 58}%)`);
  front.addColorStop(0.72, `hsl(${(hue + 12) % 360} ${saturation}% 48%)`);
  front.addColorStop(1, `hsl(${(hue + 22) % 360} ${saturation}% 35%)`);
  roundedRect(ctx, 0, DEPTH, width, height, 3);
  ctx.fillStyle = front;
  ctx.fill();

  ctx.save();
  roundedRect(ctx, 0, DEPTH, width, height, 3);
  ctx.clip();
  const gloss = ctx.createLinearGradient(0, DEPTH, width, height + DEPTH);
  gloss.addColorStop(0, "rgba(255,255,255,0.52)");
  gloss.addColorStop(0.28, "rgba(255,255,255,0.13)");
  gloss.addColorStop(0.52, "rgba(255,255,255,0)");
  gloss.addColorStop(1, "rgba(255,255,255,0.08)");
  ctx.fillStyle = gloss;
  ctx.fillRect(0, DEPTH, width, height);
  ctx.fillStyle = "rgba(255,255,255,0.34)";
  ctx.fillRect(3, DEPTH + 2, Math.max(0, width - 6), 1.4);
  ctx.restore();

  ctx.strokeStyle = current
    ? "rgba(255,255,255,0.78)"
    : "rgba(255,255,255,0.36)";
  ctx.lineWidth = current ? 1.1 : 0.75;
  roundedRect(ctx, 0.35, DEPTH + 0.35, width - 0.7, height - 0.7, 3);
  ctx.stroke();
  return canvas;
}

function blockSprite(
  sprites: StackSprites,
  width: number,
  height: number,
  level: number,
  current: boolean,
) {
  const roundedWidth = Math.max(0.1, Math.round(width * 100) / 100);
  const hue = (sprites.hue + level * 7) % 360;
  const key = `${roundedWidth}:${height}:${hue}:${current ? 1 : 0}`;
  let sprite = sprites.blocks.get(key);
  if (!sprite) {
    sprite = makeBlock(roundedWidth, height, hue, current);
    sprites.blocks.set(key, sprite);
  }
  return sprite;
}

/** Khởi tạo nền + các khối đầu; asset async repaint đúng một lần khi tải xong. */
export function createStackSprites(
  levelId: number,
  startWidth = STACK_BASE_W,
): StackSprites {
  const city = canvasFor(STACK_W, STACK_H);
  const clouds = canvasFor(STACK_W, STACK_H);
  const space = canvasFor(STACK_W, STACK_H);
  paintCity(city);
  paintClouds(clouds);
  paintSpace(space);

  loadImage(BG.building, (image) => paintCity(city, image));
  let cloud: HTMLImageElement | undefined;
  let cloudAlt: HTMLImageElement | undefined;
  const repaintClouds = () => paintClouds(clouds, cloud, cloudAlt);
  loadImage(BG.cloud, (image) => {
    cloud = image;
    repaintClouds();
  });
  loadImage(BG.cloudAlt, (image) => {
    cloudAlt = image;
    repaintClouds();
  });
  loadImage(BG.star, (image) => paintSpace(space, image));

  const sprites: StackSprites = {
    city,
    clouds,
    space,
    hue: (188 + levelId * 47) % 360,
    blocks: new Map(),
  };
  blockSprite(sprites, startWidth, STACK_BLOCK_H, 0, false);
  blockSprite(sprites, startWidth, STACK_BLOCK_H, 1, true);
  return sprites;
}

export function drawStackBlock(
  ctx: CanvasRenderingContext2D,
  sprites: StackSprites,
  block: StackBlock,
  x = block.x,
  y = block.y,
  options: DrawBlockOptions = {},
) {
  if (block.w <= 0) return;
  const sprite = blockSprite(
    sprites,
    block.w,
    block.h,
    block.level,
    options.current === true,
  );
  const width = block.w + DEPTH + PAD * 2;
  const height = block.h + DEPTH + PAD * 2;
  ctx.save();
  ctx.globalAlpha *= options.alpha ?? 1;
  ctx.translate(x + block.w / 2, y + block.h / 2);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.drawImage(
    sprite,
    -block.w / 2 - PAD,
    -block.h / 2 - DEPTH - PAD,
    width,
    height,
  );
  ctx.restore();
}

function smoothstep(from: number, to: number, value: number) {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** City → clouds → space; tổng alpha luôn bằng 1 nên cross-fade không bị đục. */
export function drawStackBackground(
  ctx: CanvasRenderingContext2D,
  sprites: StackSprites,
  altitude: number,
  time: number,
  motionReduced: boolean,
) {
  const cloudMix = smoothstep(7, 15, altitude);
  const spaceMix = smoothstep(23, 33, altitude);
  const weights = {
    city: 1 - cloudMix,
    clouds: cloudMix * (1 - spaceMix),
    space: spaceMix,
  };
  ctx.save();
  ctx.fillStyle = "#080b18";
  ctx.fillRect(0, 0, STACK_W, STACK_H);

  ctx.globalAlpha = weights.city;
  ctx.drawImage(sprites.city, 0, 0, STACK_W, STACK_H);
  if (weights.clouds > 0) {
    const drift = motionReduced ? 0 : (time * 7) % STACK_W;
    ctx.globalAlpha = weights.clouds;
    ctx.drawImage(sprites.clouds, -drift, 0, STACK_W, STACK_H);
    ctx.drawImage(sprites.clouds, STACK_W - drift, 0, STACK_W, STACK_H);
  }
  ctx.globalAlpha = weights.space;
  ctx.drawImage(sprites.space, 0, 0, STACK_W, STACK_H);
  ctx.restore();
}
