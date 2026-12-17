import { reducedMotion } from "@/lib/games/canvas";

function seconds(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function deltaSeconds(dt: number): number {
  return seconds(dt);
}

/** Bộ đếm hit-stop độc lập: trả về 0 khi đang đóng băng. */
export type HitStopAccumulator = (dt: number) => number;

/**
 * Tạo accumulator hit-stop (ms). Gọi hàm trả về với dt giây ở mỗi frame;
 * khi hit-stop kết thúc, dt được trả lại.
 */
export function hitStop(ms: number): HitStopAccumulator {
  let remaining = seconds(ms) / 1000;
  return (dt: number): number => {
    const delta = deltaSeconds(dt);
    if (remaining > 0) {
      remaining = Math.max(0, remaining - delta);
      return 0;
    }
    return delta;
  };
}

/** Shake/flash nhẹ cho một game; caller giữ instance và gọi update mỗi frame. */
export class Juice {
  private shakeAmount = 0;
  private shakeDuration = 0;
  private shakeRemaining = 0;
  private offsetX = 0;
  private offsetY = 0;
  private flashOpacity = 0;
  private flashColor = "#fff";
  private flashDuration = 0;
  private flashRemaining = 0;
  private freezeRemaining = 0;

  shake(magnitude: number): void {
    if (reducedMotion()) return;
    const amount = seconds(magnitude);
    if (amount === 0) return;
    this.shakeAmount = Math.max(this.shakeAmount, amount);
    this.shakeDuration = Math.max(this.shakeDuration, 0.22);
    this.shakeRemaining = Math.max(this.shakeRemaining, 0.22);
    this.randomizeShake();
  }

  flash(alpha = 0.35, color = "#fff"): void {
    this.flashOpacity = Math.max(this.flashOpacity, Math.min(1, seconds(alpha)));
    this.flashColor = color;
    this.flashDuration = 0.12;
    this.flashRemaining = this.flashDuration;
  }

  /** Đóng băng logic trong N giây; update() trả 0 cho tới khi hết. */
  freezeFor(secondsToFreeze: number): void {
    this.freezeRemaining = Math.max(
      this.freezeRemaining,
      seconds(secondsToFreeze),
    );
  }

  /** Effective dt (0 during hit-stop); also advances shake and flash. */
  update(dt: number): number {
    const delta = deltaSeconds(dt);
    if (this.freezeRemaining > 0) {
      this.freezeRemaining = Math.max(0, this.freezeRemaining - delta);
      return 0;
    }

    if (this.shakeRemaining > 0) {
      this.shakeRemaining = Math.max(0, this.shakeRemaining - delta);
      this.randomizeShake();
      if (this.shakeRemaining === 0) {
        this.shakeAmount = 0;
        this.shakeDuration = 0;
        this.offsetX = 0;
        this.offsetY = 0;
      }
    }
    if (this.flashRemaining > 0) {
      this.flashRemaining = Math.max(0, this.flashRemaining - delta);
      if (this.flashRemaining === 0) this.flashOpacity = 0;
    }
    return delta;
  }

  private randomizeShake(): void {
    if (this.shakeDuration === 0) return;
    const strength =
      this.shakeAmount * (this.shakeRemaining / this.shakeDuration);
    this.offsetX = (Math.random() * 2 - 1) * strength;
    this.offsetY = (Math.random() * 2 - 1) * strength;
  }

  /** Chỉ translate; caller chịu trách nhiệm ctx.save()/restore(). */
  applyShake(ctx: CanvasRenderingContext2D): void {
    ctx.translate(this.offsetX, this.offsetY);
  }

  renderFlash(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    if (this.flashRemaining === 0 || this.flashDuration === 0) return;
    const alpha =
      this.flashOpacity * (this.flashRemaining / this.flashDuration);
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillStyle = this.flashColor;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
}
