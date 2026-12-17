import { easeOutBack, reducedMotion } from "@/lib/games/canvas";

export interface FloatingTextOptions {
  color?: string;
  size?: number;
  /** Giây. */
  life?: number;
  /** Vận tốc dọc px/giây; mặc định bay lên. */
  vy?: number;
  prefix?: string;
}

interface FloatingText {
  text: string;
  x: number;
  y: number;
  color: string;
  size: number;
  life: number;
  vy: number;
  age: number;
}

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

/** Chữ điểm/combo bay lên cho canvas, không phụ thuộc React. */
export class FloatingTextManager {
  private readonly items: FloatingText[] = [];

  add(text: string, x: number, y: number, opts: FloatingTextOptions = {}): void {
    this.items.push({
      text: `${opts.prefix ?? ""}${text}`,
      x,
      y,
      color: opts.color ?? "#fff",
      size: Math.max(1, finiteOr(opts.size, 24)),
      life: Math.max(0.01, finiteOr(opts.life, 1)),
      vy: finiteOr(opts.vy, -48),
      age: 0,
    });
  }

  update(dt: number): void {
    const delta = Math.max(0, finiteOr(dt, 0));
    for (let i = this.items.length - 1; i >= 0; i -= 1) {
      const item = this.items[i]!;
      item.age += delta;
      if (item.age >= item.life) {
        const last = this.items.pop()!;
        if (i < this.items.length) this.items[i] = last;
      }
    }
  }

  render(ctx: CanvasRenderingContext2D): void {
    if (this.items.length === 0) return;
    const motionReduced = reducedMotion();
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    try {
      for (const item of this.items) {
        const progress = Math.min(1, item.age / item.life);
        const alpha =
          progress > 0.7 ? Math.max(0, (1 - progress) / 0.3) : 1;
        const popProgress = Math.min(1, item.age / 0.18);
        const scale = motionReduced ? 1 : easeOutBack(popProgress);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = item.color;
        ctx.font = `800 ${item.size}px system-ui, sans-serif`;
        ctx.save();
        ctx.translate(item.x, item.y + item.vy * item.age);
        ctx.scale(scale, scale);
        ctx.fillText(item.text, 0, 0);
        ctx.restore();
      }
    } finally {
      ctx.restore();
    }
  }

  clear(): void {
    this.items.length = 0;
  }
}
