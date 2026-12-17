import { reducedMotion } from "@/lib/games/canvas";

export type ParticleShape = "circle" | "square" | "spark";

export interface ParticleOptions {
  count?: number;
  speed?: number;
  /** Góc rải (radian); burst mặc định 2π, trail mặc định quanh hướng lên. */
  spread?: number;
  /** Lifetime của mỗi hạt, tính bằng giây. */
  life?: number;
  size?: number;
  color?: string | string[];
  gravity?: number;
  /** Hệ số giảm tốc theo frame 60fps (0–1). */
  drag?: number;
  texture?: HTMLImageElement;
  shape?: ParticleShape;
}

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
  gravity: number;
  drag: number;
  rotation: number;
  spin: number;
  texture: HTMLImageElement | null;
  shape: ParticleShape;
}

const MAX_PARTICLES = 300;
const TAU = Math.PI * 2;
const EMPTY_OPTIONS: ParticleOptions = {};

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function createParticle(): Particle {
  return {
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    age: 0,
    life: 1,
    size: 3,
    color: "#fff",
    gravity: 0,
    drag: 0.96,
    rotation: 0,
    spin: 0,
    texture: null,
    shape: "circle",
  };
}

/** Pool hạt cố định cho canvas 2D; không cấp phát trong update/render. */
export class ParticleSystem {
  private static readonly textureCache = new Map<string, HTMLImageElement>();

  private readonly particles: Particle[] = Array.from(
    { length: MAX_PARTICLES },
    createParticle,
  );
  private cursor = 0;
  private countAlive = 0;

  /**
   * Lấy ảnh đã cache. Ảnh chưa tải xong/lỗi vẫn trả về cùng một đối tượng;
   * render() sẽ dùng hình tròn procedural cho tới khi ảnh sẵn sàng.
   */
  static loadTexture(url: string): HTMLImageElement {
    const cached = ParticleSystem.textureCache.get(url);
    if (cached) return cached;
    // Canvas chỉ chạy phía client. Trả về giá trị rỗng khi gọi nhầm ở SSR;
    // render() nhận diện nó và đi nhánh procedural fallback.
    if (typeof Image === "undefined") {
      return null as unknown as HTMLImageElement;
    }
    const image = new Image();
    image.decoding = "async";
    // Cache trước khi gán src để các caller cùng lúc không tạo request lặp.
    ParticleSystem.textureCache.set(url, image);
    image.onerror = () => undefined;
    image.src = url;
    return image;
  }

  get aliveCount(): number {
    return this.countAlive;
  }

  burst(x: number, y: number, opts: ParticleOptions = EMPTY_OPTIONS): void {
    this.spawn(x, y, opts, false);
  }

  trail(x: number, y: number, opts: ParticleOptions = EMPTY_OPTIONS): void {
    this.spawn(x, y, opts, true);
  }

  private spawn(
    x: number,
    y: number,
    opts: ParticleOptions,
    isTrail: boolean,
  ): void {
    if (reducedMotion()) return;

    const amount = Math.min(
      MAX_PARTICLES,
      Math.max(0, Math.floor(finiteOr(opts.count, isTrail ? 2 : 18))),
    );
    if (amount === 0) return;

    const speed = Math.max(0, finiteOr(opts.speed, isTrail ? 32 : 150));
    const spread = Math.max(
      0,
      finiteOr(opts.spread, isTrail ? Math.PI * 0.65 : TAU),
    );
    const life = Math.max(0.01, finiteOr(opts.life, isTrail ? 0.35 : 0.65));
    const size = Math.max(0.1, finiteOr(opts.size, isTrail ? 3 : 4));
    const gravity = finiteOr(opts.gravity, isTrail ? 0 : 240);
    const drag = clamp(finiteOr(opts.drag, 0.96), 0, 1);
    const baseAngle = isTrail ? -Math.PI / 2 : 0;
    const colors = opts.color;

    for (let i = 0; i < amount; i += 1) {
      const particle = this.particles[this.cursor]!;
      this.cursor = (this.cursor + 1) % MAX_PARTICLES;
      if (!particle.active) this.countAlive += 1;

      const angle = baseAngle + (Math.random() - 0.5) * spread;
      const velocity = speed * (0.7 + Math.random() * 0.6);
      particle.active = true;
      particle.x = x;
      particle.y = y;
      particle.vx = Math.cos(angle) * velocity;
      particle.vy = Math.sin(angle) * velocity;
      particle.age = 0;
      particle.life = life;
      particle.size = size * (0.75 + Math.random() * 0.5);
      particle.color = Array.isArray(colors)
        ? (colors[Math.floor(Math.random() * colors.length)] ?? "#fff")
        : (colors ?? "#fff");
      particle.gravity = gravity;
      particle.drag = drag;
      particle.rotation = Math.random() * TAU;
      particle.spin = (Math.random() - 0.5) * 8;
      particle.texture = opts.texture ?? null;
      particle.shape = opts.shape ?? "circle";
    }
  }

  update(dt: number): void {
    const delta = clamp(finiteOr(dt, 0), 0, 0.1);
    if (delta === 0) return;

    for (let i = 0; i < MAX_PARTICLES; i += 1) {
      const particle = this.particles[i]!;
      if (!particle.active) continue;
      particle.age += delta;
      if (particle.age >= particle.life) {
        particle.active = false;
        this.countAlive -= 1;
        continue;
      }
      const damping = Math.pow(particle.drag, delta * 60);
      particle.vx *= damping;
      particle.vy = particle.vy * damping + particle.gravity * delta;
      particle.x += particle.vx * delta;
      particle.y += particle.vy * delta;
      particle.rotation += particle.spin * delta;
    }
  }

  render(ctx: CanvasRenderingContext2D): void {
    if (reducedMotion() || this.countAlive === 0) return;

    ctx.save();
    try {
      for (let i = 0; i < MAX_PARTICLES; i += 1) {
        const particle = this.particles[i]!;
        if (!particle.active) continue;
        const progress = particle.age / particle.life;
        ctx.globalAlpha = clamp(1 - progress, 0, 1);

        const texture = particle.texture;
        if (texture) {
          if (texture.complete && texture.naturalWidth > 0) {
            const side = particle.size * 2;
            ctx.drawImage(
              texture,
              particle.x - particle.size,
              particle.y - particle.size,
              side,
              side,
            );
          } else {
            // Ảnh đang tải hoặc lỗi → luôn có hình tròn thay thế.
            ctx.fillStyle = particle.color;
            ctx.beginPath();
            ctx.arc(particle.x, particle.y, particle.size, 0, TAU);
            ctx.fill();
          }
          continue;
        }

        ctx.fillStyle = particle.color;
        ctx.strokeStyle = particle.color;
        if (particle.shape === "square") {
          ctx.save();
          ctx.translate(particle.x, particle.y);
          ctx.rotate(particle.rotation);
          ctx.fillRect(
            -particle.size / 2,
            -particle.size / 2,
            particle.size,
            particle.size,
          );
          ctx.restore();
        } else if (particle.shape === "spark") {
          ctx.lineWidth = Math.max(1, particle.size * 0.5);
          ctx.beginPath();
          ctx.moveTo(particle.x, particle.y);
          ctx.lineTo(
            particle.x - particle.vx * 0.025,
            particle.y - particle.vy * 0.025,
          );
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(particle.x, particle.y, particle.size, 0, TAU);
          ctx.fill();
        }
      }
    } finally {
      ctx.restore();
    }
  }

  clear(): void {
    for (let i = 0; i < MAX_PARTICLES; i += 1) {
      this.particles[i]!.active = false;
    }
    this.countAlive = 0;
    this.cursor = 0;
  }
}
