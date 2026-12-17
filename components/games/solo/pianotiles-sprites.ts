import { withAlpha } from "@/lib/games/canvas";

export interface PianoSprites {
  stage: HTMLCanvasElement;
  tiles: readonly HTMLCanvasElement[];
  pressedTiles: readonly HTMLCanvasElement[];
  laneGlows: readonly HTMLCanvasElement[];
  tileWidth: number;
  tileHeight: number;
}

function surface(
  width: number,
  height: number,
  paint: (ctx: CanvasRenderingContext2D) => void,
): HTMLCanvasElement {
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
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

function makeStage(
  width: number,
  height: number,
  hitY: number,
  colors: readonly string[],
): HTMLCanvasElement {
  return surface(width, height, (ctx) => {
    const base = ctx.createLinearGradient(0, 0, 0, height);
    base.addColorStop(0, "#1a1429");
    base.addColorStop(0.48, "#0e0d18");
    base.addColorStop(1, "#06070d");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);

    // Hai spotlight mềm trên sân khấu; sprite tạo một lần, không tốn gradient/frame.
    for (const [x, color] of [
      [width * 0.22, colors[0] ?? "#38bdf8"],
      [width * 0.78, colors[3] ?? "#34d399"],
    ] as const) {
      const light = ctx.createRadialGradient(x, -30, 8, x, 30, height * 0.7);
      light.addColorStop(0, withAlpha("#ffffff", 0.13));
      light.addColorStop(0.28, withAlpha(color, 0.075));
      light.addColorStop(1, withAlpha(color, 0));
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, width, height);
    }

    const floor = ctx.createRadialGradient(
      width / 2,
      hitY,
      10,
      width / 2,
      hitY,
      width * 0.72,
    );
    floor.addColorStop(0, "rgba(167,139,250,0.09)");
    floor.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = floor;
    ctx.fillRect(0, 0, width, height);

    const laneWidth = width / colors.length;
    for (let lane = 0; lane < colors.length; lane += 1) {
      ctx.fillStyle = lane % 2 === 0 ? "rgba(255,255,255,0.014)" : "rgba(0,0,0,0.035)";
      ctx.fillRect(lane * laneWidth, 0, laneWidth, height);
    }
    ctx.strokeStyle = "rgba(255,255,255,0.075)";
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    for (let lane = 1; lane < colors.length; lane += 1) {
      const x = lane * laneWidth + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    ctx.stroke();

    // Vùng hit rất nhạt để vạch phát sáng nổi bật mà không che nốt.
    const hitZone = ctx.createLinearGradient(0, hitY - 52, 0, hitY + 52);
    hitZone.addColorStop(0, "rgba(255,255,255,0)");
    hitZone.addColorStop(0.5, "rgba(255,255,255,0.035)");
    hitZone.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = hitZone;
    ctx.fillRect(0, hitY - 52, width, 104);

    ctx.fillStyle = "rgba(255,255,255,0.13)";
    for (let i = 0; i < 24; i += 1) {
      const x = (i * 83 + 31) % width;
      const y = (i * 47 + 17) % Math.max(1, hitY - 70);
      ctx.beginPath();
      ctx.arc(x, y, i % 3 === 0 ? 0.8 : 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function makeTile(
  width: number,
  height: number,
  color: string,
  pressed: boolean,
  motionReduced: boolean,
): HTMLCanvasElement {
  return surface(width, height + 5, (ctx) => {
    ctx.save();
    ctx.shadowColor = pressed ? color : "rgba(0,0,0,0.8)";
    ctx.shadowBlur = motionReduced ? 2 : pressed ? 14 : 7;
    ctx.shadowOffsetY = 3;

    // Cạnh dưới tối/lệch 4px tạo chiều dày 3D nhẹ.
    roundedRect(ctx, 0, 4, width, height - 1, 9);
    ctx.fillStyle = pressed ? withAlpha(color, 0.65) : "#020207";
    ctx.fill();

    const body = ctx.createLinearGradient(0, 0, 0, height);
    if (pressed) {
      body.addColorStop(0, "#ffffff");
      body.addColorStop(0.16, color);
      body.addColorStop(1, withAlpha(color, 0.72));
    } else {
      body.addColorStop(0, "#3b3b47");
      body.addColorStop(0.38, "#1b1b24");
      body.addColorStop(1, "#07070c");
    }
    roundedRect(ctx, 0, 0, width, height - 4, 9);
    ctx.fillStyle = body;
    ctx.fill();
    ctx.restore();

    roundedRect(ctx, 0, 0, width, height - 4, 9);
    ctx.strokeStyle = pressed ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0.2)";
    ctx.lineWidth = 0.9;
    ctx.stroke();

    const sheen = ctx.createLinearGradient(0, 3, 0, height * 0.52);
    sheen.addColorStop(0, pressed ? "rgba(255,255,255,0.75)" : "rgba(255,255,255,0.3)");
    sheen.addColorStop(1, "rgba(255,255,255,0.015)");
    roundedRect(ctx, 5, 4, width - 10, height * 0.38, 5);
    ctx.fillStyle = sheen;
    ctx.fill();

    ctx.fillStyle = pressed ? "rgba(255,255,255,0.8)" : withAlpha(color, 0.38);
    roundedRect(ctx, 9, height - 7, width - 18, 2, 1);
    ctx.fill();
  });
}

function makeLaneGlow(
  width: number,
  height: number,
  hitY: number,
  color: string,
): HTMLCanvasElement {
  return surface(width, height, (ctx) => {
    const vertical = ctx.createLinearGradient(0, 0, 0, height);
    vertical.addColorStop(0, withAlpha(color, 0));
    vertical.addColorStop(0.55, withAlpha(color, 0.018));
    vertical.addColorStop(1, withAlpha(color, 0.14));
    ctx.fillStyle = vertical;
    ctx.fillRect(0, 0, width, height);

    const aura = ctx.createRadialGradient(width / 2, hitY, 2, width / 2, hitY, 105);
    aura.addColorStop(0, withAlpha(color, 0.32));
    aura.addColorStop(0.45, withAlpha(color, 0.09));
    aura.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, width, height);
  });
}

/** Cache stage/tile/glow bằng canvas 2×; chỉ gọi phía client khi mount. */
export function createPianoSprites(
  colors: readonly string[],
  width: number,
  height: number,
  hitY: number,
  motionReduced: boolean,
): PianoSprites {
  const tileWidth = width / colors.length - 14;
  const tileHeight = 42;
  return {
    stage: makeStage(width, height, hitY, colors),
    tiles: colors.map((color) => makeTile(tileWidth, tileHeight, color, false, motionReduced)),
    pressedTiles: colors.map((color) => makeTile(tileWidth, tileHeight, color, true, motionReduced)),
    laneGlows: colors.map((color) => makeLaneGlow(width / colors.length, height, hitY, color)),
    tileWidth,
    tileHeight,
  };
}
