"use client";
// MancalaSowOverlay — FX canvas thuần visual đè board DOM. Đường rải đi đúng
// vòng 12 ô của engine; không chứa và không thay đổi logic multiplayer.

import { useEffect, useRef } from "react";
import { playSfx } from "@/components/games/fx";
import { easeOutCubic, mountGameCanvas, reducedMotion } from "@/lib/games/canvas";

const HOP_MS = 90;
const LAND_MS = 140;
const TAIL_MS = 150;
const STONE_R = 5;
const TAU = Math.PI * 2;

// Sprite pebble được pre-render một lần lúc effect chạy (không document ở SSR).
const PEBBLE_COLORS = [
  ["#fff7d6", "#fbbf24", "#92400e"],
  ["#ffe4e6", "#fb7185", "#9f1239"],
  ["#cffafe", "#22d3ee", "#155e75"],
  ["#ede9fe", "#a78bfa", "#5b21b6"],
] as const;
const PEBBLE_SIZES = [0.86, 1, 1.12] as const;

type PebbleSprites = HTMLCanvasElement[][];

function makePebbleSprites(): PebbleSprites {
  return PEBBLE_COLORS.map(([hi, mid, lo], colorIndex) =>
    PEBBLE_SIZES.map((scale, sizeIndex) => {
      const sprite = document.createElement("canvas");
      sprite.width = 32;
      sprite.height = 32;
      const ctx = sprite.getContext("2d")!;
      const radius = 11.5 * scale;
      const gradient = ctx.createRadialGradient(11, 9, 1, 16, 17, 15);
      gradient.addColorStop(0, hi);
      gradient.addColorStop(0.3, mid);
      gradient.addColorStop(1, lo);
      ctx.shadowColor = "rgba(0,0,0,.45)";
      ctx.shadowBlur = 3;
      ctx.shadowOffsetY = 1.5;
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.ellipse(16, 16, radius, radius * 0.9, (colorIndex - sizeIndex) * 0.12, 0, TAU);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(255,255,255,.5)";
      ctx.beginPath();
      ctx.ellipse(12, 11, radius * 0.28, radius * 0.16, -0.5, 0, TAU);
      ctx.fill();
      return sprite;
    }),
  );
}

function drawPebble(
  ctx: CanvasRenderingContext2D,
  sprites: PebbleSprites,
  index: number,
  x: number,
  y: number,
  radius: number,
  alpha = 1,
): void {
  const sprite = sprites[index % sprites.length]![index % PEBBLE_SIZES.length]!;
  const side = radius * 2.65;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(sprite, x - side / 2, y - side / 2, side, side);
  ctx.restore();
}

export interface SowTrigger {
  /** ô xuất phát 0..11 (dân 0..4/6..10 hoặc quan 5/11) */
  pit: number;
  /** chiều rải: +1 = index++ vòng 12 ô, −1 = index−− */
  dir: 1 | -1;
  /** số quân nhặt TRƯỚC khi rải */
  count: number;
  /** DOMRect 12 pit — toạ độ LOCAL so wrapper board */
  pitRects: Map<number, DOMRect>;
}

export interface MancalaCaptureTrigger {
  key: string;
  /** các điểm bắt đầu của quân bị ăn, local so wrapper */
  sources: { x: number; y: number }[];
  /** điểm kho điểm của seat ăn quân */
  target: { x: number; y: number };
  count: number;
}

export function MancalaSowOverlay({
  trigger,
  onDone,
}: {
  trigger: SowTrigger | null;
  onDone: () => void;
}) {
  if (!trigger) return null;
  return (
    <SowCanvas
      key={`${trigger.pit}:${trigger.dir}:${trigger.count}`}
      trigger={trigger}
      onDone={onDone}
    />
  );
}

function SowCanvas({ trigger, onDone }: { trigger: SowTrigger; onDone: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    if (reducedMotion()) {
      onDoneRef.current();
      return;
    }
    const gc = mountGameCanvas(el);
    const sprites = makePebbleSprites();
    const { pit, dir, count, pitRects } = trigger;
    const centers = new Map<number, { x: number; y: number }>();
    pitRects.forEach((r, i) =>
      centers.set(i, { x: r.left + r.width / 2, y: r.top + r.height / 2 }),
    );
    const pitAt = (step: number) => (((pit + dir * step) % 12) + 12) % 12;
    let ok = count > 0;
    for (let s = 0; s <= count && ok; s++) if (!centers.has(pitAt(s))) ok = false;
    if (!ok) {
      onDoneRef.current();
      return;
    }

    const totalMs = (count - 1) * HOP_MS + count * HOP_MS + LAND_MS + TAIL_MS;
    const landed = new Set<number>();
    let elapsed = 0;
    let done = false;

    const drawStone = (ctx: CanvasRenderingContext2D, k: number) => {
      const t = elapsed - k * HOP_MS;
      const hops = k + 1;
      const landAt = hops * HOP_MS;
      if (t < 0 || t > landAt + LAND_MS) return;
      let x: number;
      let y: number;
      let alpha = 1;
      let r = STONE_R + (((k * 13) % 3) - 1) * 0.4;
      if (t >= landAt) {
        if (!landed.has(k)) {
          landed.add(k);
          playSfx("pop");
        }
        const f = (t - landAt) / LAND_MS;
        const c = centers.get(pitAt(hops))!;
        x = c.x;
        y = c.y + 3 * f;
        alpha = 1 - f;
        r *= 1 - 0.3 * f;
      } else {
        const hop = Math.min(Math.floor(t / HOP_MS), hops - 1);
        const f = (t - hop * HOP_MS) / HOP_MS;
        const a = centers.get(pitAt(hop))!;
        const b = centers.get(pitAt(hop + 1))!;
        const e = easeOutCubic(f);
        x = a.x + (b.x - a.x) * e;
        y = a.y + (b.y - a.y) * e;
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        const lift = Math.min(12 + dist * 0.14, 32) + (((k * 37) % 5) - 2) * 1.5;
        y -= lift * 4 * f * (1 - f);
      }
      drawPebble(ctx, sprites, k, x, y, r, alpha);
    };

    gc.start((dt) => {
      if (done) return;
      elapsed += dt * 1000;
      const ctx = gc.ctx;
      ctx.clearRect(0, 0, el.clientWidth, el.clientHeight);
      if (elapsed >= totalMs) {
        done = true;
        onDoneRef.current();
        return;
      }
      for (let k = 0; k < count; k++) drawStone(ctx, k);
    });
    return () => gc.stop();
  }, [trigger]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 h-full w-full"
    />
  );
}

/** Quân bị ăn bay cong về kho điểm; trigger đã được board đo sẵn toạ độ. */
export function MancalaCaptureOverlay({
  trigger,
  onDone,
}: {
  trigger: MancalaCaptureTrigger | null;
  onDone: () => void;
}) {
  if (!trigger) return null;
  return <CaptureCanvas key={trigger.key} trigger={trigger} onDone={onDone} />;
}

function CaptureCanvas({
  trigger,
  onDone,
}: {
  trigger: MancalaCaptureTrigger;
  onDone: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    if (reducedMotion()) {
      onDoneRef.current();
      return;
    }
    const gc = mountGameCanvas(el);
    const sprites = makePebbleSprites();
    const count = Math.max(3, Math.min(20, trigger.count));
    const stagger = 26;
    const flight = 480;
    const total = flight + stagger * (count - 1) + 80;
    let elapsed = 0;
    let done = false;

    gc.start((dt) => {
      if (done) return;
      elapsed += dt * 1000;
      const ctx = gc.ctx;
      ctx.clearRect(0, 0, el.clientWidth, el.clientHeight);
      if (elapsed >= total) {
        done = true;
        onDoneRef.current();
        return;
      }
      for (let i = 0; i < count; i++) {
        const local = elapsed - i * stagger;
        if (local < 0 || local > flight) continue;
        const source = trigger.sources[i % trigger.sources.length] ?? trigger.target;
        const f = Math.min(1, local / flight);
        const e = easeOutCubic(f);
        const x = source.x + (trigger.target.x - source.x) * e;
        const y =
          source.y + (trigger.target.y - source.y) * e - Math.sin(f * Math.PI) * (28 + (i % 4) * 5);
        const alpha = f > 0.82 ? (1 - f) / 0.18 : 1;
        drawPebble(ctx, sprites, i, x, y, 5.5 * (1 - f * 0.25), alpha);
      }
    });
    return () => gc.stop();
  }, [trigger]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-20 h-full w-full"
    />
  );
}
