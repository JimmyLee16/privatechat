"use client";
// FruitninjaGame — 12 màn canvas 2D, SVG fruit sprites + ribbon/juice/frenzy.
// Physics/seed/level rules live in lib/games/solo/fruitninja.ts.

import {
  FloatingTextManager,
  Juice,
  LevelBanner,
  ParticleSystem,
  playSfx,
} from "@/components/games/fx";
import { LevelResult } from "@/components/games/levels/LevelResult";
import { LevelSelect } from "@/components/games/levels/LevelSelect";
import {
  mountGameCanvas,
  reducedMotion,
  withAlpha,
  type GameCanvas,
} from "@/lib/games/canvas";
import {
  nextLevelId,
  useLevelProgress,
  type LevelDef,
} from "@/lib/games/levels";
import { fruitninjaLevels } from "@/lib/games/levels/defs/fruitninja";
import {
  FN_FRENZY_COMBO,
  FN_FRENZY_DURATION,
  FN_FRENZY_TIME_SCALE,
  FN_GRAVITY,
  FN_H,
  FN_W,
  newFruitNinja,
  slashFruitNinja,
  tickFruitNinja,
  type FruitNinjaFinishReason,
  type FruitNinjaFruit,
  type FruitNinjaFruitKind,
  type FruitNinjaPoint,
  type FruitNinjaState,
} from "@/lib/games/solo/fruitninja";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as RPointerEvent,
} from "react";
import {
  FRUIT_JUICE_COLORS,
  getFruitSprites,
  type FruitNinjaHalf,
  type FruitNinjaSprites,
} from "./fruit-sprites";

const FIRST_SEED = Date.now();
const INITIAL_FRUIT_STATE = newFruitNinja(FIRST_SEED, fruitninjaLevels[0]);
const TRAIL_MS = 120;
const SLASH_SFX_MS = 60;
const RESULT_DELAY_MS = 450;

interface TrailPoint extends FruitNinjaPoint {
  t: number;
}

interface FlyingHalf {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  fruitKind: FruitNinjaFruitKind;
  side: FruitNinjaHalf;
  angle: number;
  spin: number;
  t: number;
  life: number;
}

interface JuiceSplat {
  x: number;
  y: number;
  color: string;
  age: number;
  life: number;
  blots: readonly { dx: number; dy: number; r: number }[];
}

interface ViewState {
  level: number;
  score: number;
  lives: number;
  remaining: number;
  combo: number;
  frenzy: boolean;
  over: boolean;
}

interface ResultState {
  level: number;
  score: number;
  lives: number;
  target: number;
  bestCombo: number;
  timeMs: number;
  completed: boolean;
  reason: FruitNinjaFinishReason | null;
  stars: 0 | 1 | 2 | 3;
}

function viewFromState(state: FruitNinjaState): ViewState {
  return {
    level: state.levelId ?? 1,
    score: state.score,
    lives: state.lives,
    remaining: Math.max(0, Math.ceil(state.durationSec - state.elapsed)),
    combo: state.combo,
    frenzy: state.elapsed < state.frenzyUntil,
    over: state.over,
  };
}

function fruitKindOf(fruit: FruitNinjaFruit): FruitNinjaFruitKind {
  return fruit.fruitKind ?? "watermelon";
}

function drawBackground(ctx: CanvasRenderingContext2D): void {
  const wood = ctx.createLinearGradient(0, 0, FN_W, FN_H);
  wood.addColorStop(0, "#321c14");
  wood.addColorStop(0.45, "#1c1110");
  wood.addColorStop(1, "#09080b");
  ctx.fillStyle = wood;
  ctx.fillRect(-20, -20, FN_W + 40, FN_H + 40);

  for (let plank = 0; plank < 8; plank += 1) {
    const x = plank * 48 - 12;
    ctx.fillStyle =
      plank % 2 === 0 ? "rgba(255,163,92,.025)" : "rgba(0,0,0,.055)";
    ctx.fillRect(x, 0, 48, FN_H);
    ctx.strokeStyle = "rgba(0,0,0,.24)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, FN_H);
    ctx.stroke();
    ctx.strokeStyle = "rgba(236,172,112,.045)";
    ctx.lineWidth = 1;
    for (let grain = 0; grain < 3; grain += 1) {
      const gx = x + 10 + grain * 12;
      ctx.beginPath();
      ctx.moveTo(gx, -10);
      ctx.bezierCurveTo(gx - 8, 130, gx + 9, 280, gx - 2, FN_H + 10);
      ctx.stroke();
    }
  }

  const lantern = ctx.createRadialGradient(FN_W / 2, 40, 5, FN_W / 2, 40, 310);
  lantern.addColorStop(0, "rgba(255,191,112,.13)");
  lantern.addColorStop(0.55, "rgba(255,127,80,.025)");
  lantern.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = lantern;
  ctx.fillRect(0, 0, FN_W, FN_H);

  const vignette = ctx.createRadialGradient(
    FN_W / 2,
    FN_H * 0.43,
    90,
    FN_W / 2,
    FN_H * 0.45,
    350,
  );
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(0.65, "rgba(0,0,0,.1)");
  vignette.addColorStop(1, "rgba(0,0,0,.7)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, FN_W, FN_H);
}

function drawFruitSprite(
  ctx: CanvasRenderingContext2D,
  sprites: FruitNinjaSprites,
  fruit: FruitNinjaFruit,
  now: number,
): void {
  const size = fruit.r * 2.9;
  ctx.save();
  ctx.translate(fruit.x, fruit.y);
  ctx.rotate(fruit.rotation ?? 0);
  const image =
    fruit.kind === "bomb"
      ? sprites.bomb
      : sprites.fruits[fruitKindOf(fruit)].whole;
  ctx.drawImage(image, -size / 2, -size / 2, size, size);

  if (fruit.kind === "bomb") {
    // The SVG has a fuse/spark; this additive flicker makes its tip feel lit.
    const pulse = 0.75 + Math.sin(now * 0.035 + fruit.id) * 0.25;
    ctx.translate(size * 0.22, -size * 0.36);
    ctx.globalCompositeOperation = "lighter";
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 13 * pulse);
    glow.addColorStop(0, "rgba(255,255,220,.95)");
    glow.addColorStop(0.25, "rgba(255,196,55,.8)");
    glow.addColorStop(1, "rgba(255,88,16,0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, 13 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#fff3a6";
    ctx.lineWidth = 1.4;
    for (let ray = 0; ray < 5; ray += 1) {
      const angle = ray * 2.4 + now * 0.012;
      const inner = 4 + (ray % 2) * 2;
      const outer = inner + 4 + pulse * 3;
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
      ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawHalf(
  ctx: CanvasRenderingContext2D,
  sprites: FruitNinjaSprites,
  half: FlyingHalf,
): void {
  const fade = Math.max(0, 1 - half.t / half.life);
  const size = half.r * 2.9;
  ctx.save();
  ctx.globalAlpha = Math.min(1, fade * 1.7);
  ctx.translate(half.x, half.y);
  ctx.rotate(half.angle + half.spin * half.t);
  ctx.drawImage(
    sprites.fruits[half.fruitKind][half.side],
    -size / 2,
    -size / 2,
    size,
    size,
  );
  ctx.restore();
}

function updateCutFx(
  dt: number,
  halves: FlyingHalf[],
  splats: JuiceSplat[],
  motionReduced: boolean,
): void {
  if (motionReduced) {
    halves.length = 0;
    splats.length = 0;
    return;
  }
  for (let i = halves.length - 1; i >= 0; i -= 1) {
    const half = halves[i]!;
    half.t += dt;
    if (half.t >= half.life) {
      halves.splice(i, 1);
      continue;
    }
    half.vy += FN_GRAVITY * 0.72 * dt;
    half.x += half.vx * dt;
    half.y += half.vy * dt;
  }
  for (let i = splats.length - 1; i >= 0; i -= 1) {
    splats[i]!.age += dt;
    if (splats[i]!.age >= splats[i]!.life) splats.splice(i, 1);
  }
}

function drawSplats(
  ctx: CanvasRenderingContext2D,
  splats: readonly JuiceSplat[],
): void {
  for (const splat of splats) {
    const alpha = Math.max(0, 1 - splat.age / splat.life) * 0.28;
    ctx.fillStyle = withAlpha(splat.color, alpha);
    for (const blot of splat.blots) {
      ctx.beginPath();
      ctx.ellipse(
        splat.x + blot.dx,
        splat.y + blot.dy,
        blot.r * 1.35,
        blot.r,
        blot.dx * 0.03,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }
}

function drawRibbon(
  ctx: CanvasRenderingContext2D,
  trail: TrailPoint[],
  now: number,
): void {
  while (trail.length > 0 && now - trail[0]!.t > TRAIL_MS) trail.shift();
  if (trail.length < 2) return;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalCompositeOperation = "lighter";
  for (const pass of ["glow", "core"] as const) {
    for (let i = 1; i < trail.length; i += 1) {
      const a = trail[i - 1]!;
      const b = trail[i]!;
      const recency = Math.max(0, 1 - (now - b.t) / TRAIL_MS);
      const taper = i / (trail.length - 1);
      if (pass === "glow") {
        ctx.strokeStyle = withAlpha("#22d3ee", recency * taper * 0.38);
        ctx.lineWidth = 3 + taper * 12;
        ctx.shadowColor = "#67e8f9";
        ctx.shadowBlur = 15;
      } else {
        ctx.strokeStyle = withAlpha("#f8ffff", recency * (0.18 + taper * 0.82));
        ctx.lineWidth = 0.8 + taper * 4.8;
        ctx.shadowColor = "#ffffff";
        ctx.shadowBlur = 5;
      }
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawFrame(
  gc: GameCanvas,
  canvas: HTMLCanvasElement,
  state: FruitNinjaState,
  sprites: FruitNinjaSprites,
  dt: number,
  now: number,
  motionReduced: boolean,
  trail: TrailPoint[],
  halves: FlyingHalf[],
  splats: JuiceSplat[],
  particles: ParticleSystem,
  texts: FloatingTextManager,
  juice: Juice,
): void {
  const width = canvas.clientWidth || FN_W;
  const height = canvas.clientHeight || FN_H;
  const ctx = gc.ctx;
  updateCutFx(dt, halves, splats, motionReduced);

  ctx.save();
  ctx.scale(width / FN_W, height / FN_H);
  juice.applyShake(ctx);
  drawBackground(ctx);
  drawSplats(ctx, splats);
  for (const half of halves) drawHalf(ctx, sprites, half);
  for (const fruit of state.fruits) {
    if (fruit.alive) drawFruitSprite(ctx, sprites, fruit, now);
  }
  particles.render(ctx);
  if (!motionReduced) drawRibbon(ctx, trail, now);
  else trail.length = 0;
  texts.render(ctx);
  juice.renderFlash(ctx, FN_W, FN_H);
  ctx.restore();
}

function spawnCutFx(
  cuts: FruitNinjaFruit[],
  slashAngle: number,
  halves: FlyingHalf[],
  splats: JuiceSplat[],
  particles: ParticleSystem,
): void {
  const nx = -Math.sin(slashAngle);
  const ny = Math.cos(slashAngle);
  for (const fruit of cuts) {
    const fruitKind = fruitKindOf(fruit);
    const juiceColor = FRUIT_JUICE_COLORS[fruitKind];
    for (const side of [-1, 1] as const) {
      halves.push({
        x: fruit.x + nx * side * 4,
        y: fruit.y + ny * side * 4,
        vx: fruit.vx + nx * side * 105,
        vy: fruit.vy + ny * side * 62 - 38,
        r: fruit.r,
        fruitKind,
        side: side < 0 ? "right" : "left",
        angle: slashAngle - Math.PI / 2,
        spin: side * (2.4 + Math.random() * 2.2),
        t: 0,
        life: 0.95,
      });
    }
    particles.burst(fruit.x, fruit.y, {
      count: 18,
      speed: 145,
      spread: Math.PI * 2,
      life: 0.58,
      size: 3.8,
      color: [juiceColor, withAlpha(juiceColor, 0.72), "#fff1d6"],
      gravity: 390,
      drag: 0.985,
      shape: "circle",
    });
    particles.burst(fruit.x, fruit.y, {
      count: 5,
      speed: 190,
      spread: Math.PI * 2,
      life: 0.3,
      size: 2.2,
      color: juiceColor,
      gravity: 260,
      drag: 0.97,
      shape: "spark",
    });
    splats.push({
      x: fruit.x,
      y: fruit.y,
      color: juiceColor,
      age: 0,
      life: 1.25,
      blots: Array.from({ length: 7 }, (_, index) => {
        const angle = Math.random() * Math.PI * 2;
        const distance = index === 0 ? 0 : 7 + Math.random() * fruit.r;
        return {
          dx: Math.cos(angle) * distance,
          dy: Math.sin(angle) * distance,
          r: index === 0 ? fruit.r * 0.65 : 1.5 + Math.random() * 3.8,
        };
      }),
    });
  }
}

function spawnBombFx(
  bomb: FruitNinjaFruit,
  particles: ParticleSystem,
  juice: Juice,
): void {
  juice.flash(0.65, "#fff1d6");
  juice.shake(15);
  juice.freezeFor(0.055);
  particles.burst(bomb.x, bomb.y, {
    count: 55,
    speed: 245,
    spread: Math.PI * 2,
    life: 0.8,
    size: 5,
    color: ["#fff7c2", "#fdba3b", "#f45d22", "#57534e"],
    gravity: 260,
    drag: 0.975,
    shape: "spark",
  });
  particles.burst(bomb.x, bomb.y, {
    count: 18,
    speed: 75,
    spread: Math.PI * 2,
    life: 1.05,
    size: 8,
    color: ["#292524", "#57534e", "#78716c"],
    gravity: -35,
    drag: 0.96,
    shape: "circle",
  });
}

function resultTitle(result: ResultState | null): string {
  if (result?.completed) return "Màn hoàn thành!";
  if (result?.reason === "bomb") return "Chém trúng bom!";
  if (result?.reason === "missed") return "Rơi mất 3 trái!";
  return "Chưa đủ điểm mục tiêu";
}

export function FruitninjaGame({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef<FruitNinjaState>(INITIAL_FRUIT_STATE);
  const spritesRef = useRef<FruitNinjaSprites | null>(null);
  const particlesRef = useRef(new ParticleSystem());
  const juiceRef = useRef(new Juice());
  const textsRef = useRef(new FloatingTextManager());
  const trailRef = useRef<TrailPoint[]>([]);
  const halvesRef = useRef<FlyingHalf[]>([]);
  const splatsRef = useRef<JuiceSplat[]>([]);
  const dragId = useRef<number | null>(null);
  const lastPoint = useRef<FruitNinjaPoint | null>(null);
  const lastSlashSfx = useRef(-1000);
  const bestCombo = useRef(0);
  const bannerRef = useRef(true);
  const overAt = useRef<number | null>(null);
  const reported = useRef(false);
  const [phase, setPhase] = useState<"select" | "playing" | "result">("select");
  const [banner, setBanner] = useState(true);
  const [view, setView] = useState<ViewState>(() =>
    viewFromState(INITIAL_FRUIT_STATE),
  );
  const [result, setResult] = useState<ResultState | null>(null);
  const { progress, loading, saveResult } = useLevelProgress(
    "local",
    "fruitninja",
  );

  const sync = useCallback((state: FruitNinjaState) => {
    bestCombo.current = Math.max(bestCombo.current, state.combo);
    setView((current) => {
      const next = viewFromState(state);
      return Object.keys(next).every(
        (key) =>
          current[key as keyof ViewState] === next[key as keyof ViewState],
      )
        ? current
        : next;
    });
  }, []);

  const begin = useCallback((def: LevelDef) => {
    const next = newFruitNinja(Date.now(), def);
    sim.current = next;
    spritesRef.current = getFruitSprites();
    particlesRef.current.clear();
    textsRef.current.clear();
    juiceRef.current = new Juice();
    trailRef.current = [];
    halvesRef.current = [];
    splatsRef.current = [];
    dragId.current = null;
    lastPoint.current = null;
    bestCombo.current = 0;
    overAt.current = null;
    reported.current = false;
    bannerRef.current = true;
    setBanner(true);
    setResult(null);
    setView(viewFromState(next));
    setPhase("playing");
  }, []);

  const startById = useCallback(
    (id: number) => {
      const def = fruitninjaLevels.find((level) => level.id === id);
      if (def) begin(def);
    },
    [begin],
  );

  const dismissBanner = useCallback(() => {
    bannerRef.current = false;
    setBanner(false);
    if (!sim.current.over) sim.current = { ...sim.current, started: true };
  }, []);

  const exitToSelect = useCallback(() => {
    bannerRef.current = false;
    setBanner(false);
    setResult(null);
    setPhase("select");
  }, []);

  const replay = useCallback(() => {
    const id = result?.level ?? sim.current.levelId ?? 1;
    const def = fruitninjaLevels.find((level) => level.id === id);
    if (def) begin(def);
  }, [begin, result]);

  const next = useCallback(() => {
    if (!result?.completed) return;
    const id = nextLevelId(fruitninjaLevels, result.level);
    const def = fruitninjaLevels.find((level) => level.id === id);
    if (def) begin(def);
  }, [begin, result]);

  const toLogicalPoint = useCallback(
    (clientX: number, clientY: number): FruitNinjaPoint => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((clientX - rect.left) / Math.max(1, rect.width)) * FN_W,
        y: ((clientY - rect.top) / Math.max(1, rect.height)) * FN_H,
      };
    },
    [],
  );

  const slash = useCallback(
    (points: FruitNinjaPoint[]) => {
      const previous = sim.current;
      if (previous.over || bannerRef.current) return;
      const {
        state: next,
        cutFruits,
        bombHit,
      } = slashFruitNinja(previous, points);
      if (next === previous) return;
      sim.current = next;
      sync(next);

      if (cutFruits.length > 0) {
        const a = points[points.length - 2];
        const b = points[points.length - 1];
        const angle = a && b ? Math.atan2(b.y - a.y, b.x - a.x) : 0;
        if (!reducedMotion()) {
          spawnCutFx(
            cutFruits,
            angle,
            halvesRef.current,
            splatsRef.current,
            particlesRef.current,
          );
        }
        const x =
          cutFruits.reduce((sum, fruit) => sum + fruit.x, 0) / cutFruits.length;
        const y =
          cutFruits.reduce((sum, fruit) => sum + fruit.y, 0) / cutFruits.length;
        textsRef.current.add(String(cutFruits.length), x, y - 10, {
          prefix: "+",
          color: "#fff7d6",
          size: 18 + Math.min(8, cutFruits.length * 2),
          life: 0.65,
          vy: -42,
        });
        if (next.combo >= 2) {
          textsRef.current.add(`COMBO x${next.combo}`, x, y - 34, {
            color: next.combo >= FN_FRENZY_COMBO ? "#fde047" : "#67e8f9",
            size: 15 + Math.min(7, next.combo),
            life: 0.85,
            vy: -34,
          });
        }
        const now = performance.now();
        if (now - lastSlashSfx.current >= SLASH_SFX_MS) {
          lastSlashSfx.current = now;
          playSfx("slash");
        }
        juiceRef.current.freezeFor(0.018);
        navigator.vibrate?.(6);
      }

      if (
        next.frenzyUntil > previous.frenzyUntil &&
        next.combo >= FN_FRENZY_COMBO
      ) {
        textsRef.current.add("FRENZY!", FN_W / 2, FN_H * 0.31, {
          color: "#fde047",
          size: 32,
          life: FN_FRENZY_DURATION,
          vy: -8,
        });
        particlesRef.current.burst(FN_W / 2, FN_H * 0.34, {
          count: 45,
          speed: 210,
          spread: Math.PI * 2,
          life: 0.9,
          size: 4,
          color: ["#fde047", "#67e8f9", "#fb7185", "#a3e635"],
          gravity: 180,
          drag: 0.985,
          shape: "spark",
        });
        juiceRef.current.flash(0.16, "#fde047");
        playSfx("levelup");
      }

      if (bombHit) {
        spawnBombFx(bombHit, particlesRef.current, juiceRef.current);
        playSfx("explosion");
        navigator.vibrate?.([90, 35, 120]);
      }
      if (next.over) {
        dragId.current = null;
        lastPoint.current = null;
      }
    },
    [sync],
  );

  const handlePointerDown = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      if (phase !== "playing" || bannerRef.current || sim.current.over) return;
      const point = toLogicalPoint(event.clientX, event.clientY);
      dragId.current = event.pointerId;
      lastPoint.current = point;
      trailRef.current = [{ ...point, t: performance.now() }];
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // A tap still works if pointer capture is unavailable.
      }
      slash([point]);
    },
    [phase, slash, toLogicalPoint],
  );

  const handlePointerMove = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      if (dragId.current !== event.pointerId || sim.current.over) return;
      const point = toLogicalPoint(event.clientX, event.clientY);
      const previous = lastPoint.current ?? point;
      lastPoint.current = point;
      trailRef.current.push({ ...point, t: performance.now() });
      if (trailRef.current.length > 40) trailRef.current.shift();
      slash([previous, point]);
    },
    [slash, toLogicalPoint],
  );

  const endStroke = useCallback((event: RPointerEvent<HTMLDivElement>) => {
    if (dragId.current !== event.pointerId) return;
    dragId.current = null;
    lastPoint.current = null;
  }, []);

  useEffect(() => {
    if (phase !== "playing") return;
    const canvas = canvasRef.current;
    if (!canvas || !canvas.getContext("2d")) return;
    spritesRef.current ??= getFruitSprites();
    const gc = mountGameCanvas(canvas);
    const motionReduced = reducedMotion();

    gc.start((dt, now) => {
      const particles = particlesRef.current;
      const juice = juiceRef.current;
      const texts = textsRef.current;
      const fxDt = juice.update(dt);
      particles.update(fxDt);
      texts.update(fxDt);

      const previous = sim.current;
      let state = previous;
      if (!bannerRef.current && !previous.over) {
        const timeScale =
          previous.elapsed < previous.frenzyUntil ? FN_FRENZY_TIME_SCALE : 1;
        state = tickFruitNinja(previous, fxDt, timeScale);
        sim.current = state;
        if (state !== previous) {
          sync(state);
          if (state.lives < previous.lives) {
            juice.shake(5);
            playSfx("hit");
            navigator.vibrate?.(35);
          }
        }
      }

      if (state.over && overAt.current === null) {
        overAt.current = now;
        if (state.completed) {
          juice.flash(0.24, "#fef3c7");
          particles.burst(FN_W / 2, FN_H * 0.36, {
            count: 70,
            speed: 220,
            spread: Math.PI * 2,
            life: 1.1,
            size: 4.5,
            color: ["#fde047", "#67e8f9", "#fb7185", "#a3e635"],
            gravity: 190,
            drag: 0.985,
            shape: "square",
          });
          playSfx("win");
        } else if (state.finishReason !== "bomb") {
          playSfx("lose");
        }
      }

      if (
        state.over &&
        !reported.current &&
        now - (overAt.current ?? now) >= RESULT_DELAY_MS
      ) {
        reported.current = true;
        bannerRef.current = false;
        setBanner(false);
        const def =
          fruitninjaLevels.find((level) => level.id === state.levelId) ??
          fruitninjaLevels[0]!;
        const timeMs = Math.round(state.elapsed * 1000);
        const nextResult: ResultState = {
          level: def.id,
          score: state.score,
          lives: state.lives,
          target: state.targetScore,
          bestCombo: bestCombo.current,
          timeMs,
          completed: state.completed && state.lives > 0,
          reason: state.finishReason,
          stars: 0,
        };
        setResult(nextResult);
        setPhase("result");
        onOver(
          state.score,
          nextResult.completed
            ? `Hoàn thành màn ${def.id} • ${state.score} trái`
            : `Màn ${def.id} • ${state.score} trái`,
        );
        void saveResult(def, {
          completed: nextResult.completed,
          score: state.score,
          timeMs,
        }).then(
          (saved) => {
            setResult((current) =>
              current?.level === def.id
                ? { ...current, stars: saved.stars }
                : current,
            );
          },
          () => undefined,
        );
      }

      drawFrame(
        gc,
        canvas,
        state,
        spritesRef.current!,
        fxDt,
        now,
        motionReduced,
        trailRef.current,
        halvesRef.current,
        splatsRef.current,
        particles,
        texts,
        juice,
      );
    });
    return () => gc.stop();
  }, [onOver, phase, saveResult, sync]);

  if (phase === "select") {
    return (
      <LevelSelect
        title="Chém hoa quả"
        subtitle={
          loading
            ? "Đang tải tiến độ…"
            : "12 màn • combo 5 mở Frenzy • tránh bom"
        }
        levels={fruitninjaLevels}
        progress={progress}
        onSelect={startById}
      />
    );
  }

  const currentDef =
    fruitninjaLevels.find((level) => level.id === view.level) ??
    fruitninjaLevels[0]!;
  const nextId = result ? nextLevelId(fruitninjaLevels, result.level) : null;

  return (
    <div className="flex w-full max-w-[440px] flex-col items-center gap-3 px-4">
      <div className="grid w-full grid-cols-4 gap-1.5 px-1 text-center">
        <span className="rounded-full bg-surface px-2 py-1.5 text-[12px] font-extrabold text-foreground/75">
          Điểm{" "}
          <span className="text-rose-300">
            {view.score}/{currentDef.params?.targetScore ?? 0}
          </span>
        </span>
        <span
          aria-label={`Còn ${view.lives} mạng`}
          className="rounded-full bg-surface px-2 py-1.5 text-[12px] font-extrabold text-foreground/75"
        >
          Mạng <span className="text-rose-300">{view.lives}</span>
        </span>
        <span className="rounded-full bg-surface px-2 py-1.5 text-[12px] font-extrabold text-foreground/75">
          Còn <span className="text-amber-300">{view.remaining}</span>s
        </span>
        <span
          className={`rounded-full px-2 py-1.5 text-[12px] font-extrabold ${view.combo >= 2 ? "bg-cyan-400/15 text-cyan-200" : "bg-surface text-foreground/45"}`}
        >
          x{view.combo} combo
        </span>
      </div>

      <div
        className="relative w-full touch-none overflow-hidden rounded-3xl border border-amber-900/40 shadow-2xl shadow-black/30 select-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endStroke}
        onPointerCancel={endStroke}
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Bàn Chém hoa quả, màn ${view.level}: ${currentDef.name}`}
          className="block w-full"
          style={{ aspectRatio: `${FN_W} / ${FN_H}` }}
        />
        {view.frenzy && !view.over ? (
          <div className="pointer-events-none absolute inset-x-0 top-14 flex justify-center">
            <span className="rounded-full border border-amber-200/45 bg-amber-400/20 px-5 py-2 text-xl font-black tracking-wider text-amber-100 shadow-lg shadow-amber-500/20 backdrop-blur-sm">
              FRENZY!
            </span>
          </div>
        ) : null}
        {!banner &&
        !view.over &&
        view.remaining === currentDef.params?.durationSec ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-12 text-center text-[13px] font-bold text-white/70">
            Giữ và vuốt để chém • Combo 5 mở Frenzy
          </div>
        ) : null}
      </div>

      <p className="text-center text-[12px] font-semibold text-foreground/45">
        Màn {view.level}: {currentDef.name} • Đạt mục tiêu để thắng ngay; bom
        hoặc rơi 3 trái sẽ thua.
      </p>

      <LevelBanner
        level={view.level}
        title={currentDef.name}
        show={phase === "playing" && banner}
        onDone={dismissBanner}
      />
      <LevelResult
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title={resultTitle(result)}
        stats={[
          {
            label: "Điểm / mục tiêu",
            value: `${result?.score ?? 0} / ${result?.target ?? 0}`,
          },
          { label: "Combo cao nhất", value: `x${result?.bestCombo ?? 0}` },
          { label: "Mạng còn", value: String(result?.lives ?? 0) },
          {
            label: "Thời gian",
            value: `${((result?.timeMs ?? 0) / 1000).toFixed(1)}s`,
          },
        ]}
        hasNext={result?.completed === true && nextId !== null}
        onReplay={replay}
        onNext={next}
        onExit={exitToSelect}
      />
    </div>
  );
}
