// fruitninja.ts — physics thuần cho game Chém hoa quả.
// Field logic 360×520, tick nhận dt giây. State JSON, immutable và seeded.
// LevelDef là tùy chọn: không truyền def vẫn giữ chế độ endless như bản gốc.

import type { LevelDef } from "@/lib/games/levels/types";

export const FN_W = 360;
export const FN_H = 520;
export const FN_GRAVITY = 720;
export const FN_SPAWN_START = 0.9;
export const FN_SPAWN_MIN = 0.55;
export const FN_SPAWN_RAMP = 60;
export const FN_COMBO_WINDOW = 0.85;
export const FN_FRENZY_COMBO = 5;
export const FN_FRENZY_DURATION = 3;
export const FN_FRENZY_SPAWN_FACTOR = 0.55;
export const FN_FRENZY_TIME_SCALE = 0.68;

export const FN_FRUIT_COLORS = [
  "#f43f5e",
  "#fb923c",
  "#a3e635",
  "#c4b5fd",
  "#fde047",
] as const;

export type FruitNinjaKind = "fruit" | "bomb";
export type FruitNinjaFruitKind =
  "watermelon" | "orange" | "apple" | "lemon" | "kiwi" | "strawberry";

export const FN_DEFAULT_FRUIT_MIX: readonly FruitNinjaFruitKind[] = [
  "watermelon",
  "orange",
  "apple",
  "strawberry",
  "lemon",
];

const ALL_FRUIT_KINDS: readonly FruitNinjaFruitKind[] = [
  "watermelon",
  "orange",
  "apple",
  "lemon",
  "kiwi",
  "strawberry",
];

export type FruitNinjaFinishReason = "bomb" | "missed" | "target" | "time";

export interface FruitNinjaFruit {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  kind: FruitNinjaKind;
  alive: boolean;
  /** View dùng kind này để chọn sprite; optional để tương thích state cũ. */
  fruitKind?: FruitNinjaFruitKind;
  rotation?: number;
  spin?: number;
}

export interface FruitNinjaState {
  started: boolean;
  over: boolean;
  completed: boolean;
  finishReason: FruitNinjaFinishReason | null;
  score: number;
  lives: number;
  elapsed: number;
  fruits: FruitNinjaFruit[];
  nextSpawn: number;
  rngState: number;
  nextId: number;
  levelId: number | null;
  /** 0 = endless; các giá trị dưới đây được resolve từ LevelDef.params. */
  durationSec: number;
  spawnInterval: number;
  bombChance: number;
  targetScore: number;
  fruitMix: FruitNinjaFruitKind[];
  combo: number;
  lastCutAt: number;
  frenzyUntil: number;
}

export interface FruitNinjaPoint {
  x: number;
  y: number;
}

export interface FruitNinjaSlashResult {
  state: FruitNinjaState;
  cutFruits: FruitNinjaFruit[];
  bombHit?: FruitNinjaFruit;
}

export interface FruitNinjaComboUpdate {
  combo: number;
  lastCutAt: number;
  frenzyUntil: number;
  frenzyStarted: boolean;
}

interface RandomStep {
  value: number;
  rngState: number;
}

interface ResolvedLevel {
  levelId: number | null;
  durationSec: number;
  spawnInterval: number;
  bombChance: number;
  targetScore: number;
  fruitMix: FruitNinjaFruitKind[];
}

function randomStep(rngState: number): RandomStep {
  const a = (rngState + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return {
    value: ((t ^ (t >>> 14)) >>> 0) / 4294967296,
    rngState: a >>> 0,
  };
}

function finiteParam(
  def: LevelDef | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = def?.params?.[key];
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function isFruitKind(value: string): value is FruitNinjaFruitKind {
  return (ALL_FRUIT_KINDS as readonly string[]).includes(value);
}

function resolveFruitMix(def: LevelDef | undefined): FruitNinjaFruitKind[] {
  const raw = def?.params?.fruitMix;
  if (typeof raw !== "string") return [...FN_DEFAULT_FRUIT_MIX];
  const parsed = raw
    .split(",")
    .map((item) => item.trim())
    .filter(isFruitKind);
  return parsed.length > 0 ? [...new Set(parsed)] : [...FN_DEFAULT_FRUIT_MIX];
}

function resolveLevel(def?: LevelDef): ResolvedLevel {
  return {
    levelId: def?.id ?? null,
    durationSec: finiteParam(def, "durationSec", 0, 0, 600),
    spawnInterval: finiteParam(def, "spawnInterval", 0, 0, 10),
    bombChance: finiteParam(def, "bombChance", 0.2, 0, 0.85),
    targetScore: Math.round(finiteParam(def, "targetScore", 0, 0, 10000)),
    fruitMix: resolveFruitMix(def),
  };
}

/** Nhịp endless gốc: 900ms → 550ms trong 60 giây đầu. */
export function fruitNinjaSpawnInterval(elapsed: number): number {
  const progress = Math.min(Math.max(elapsed, 0) / FN_SPAWN_RAMP, 1);
  return FN_SPAWN_START - (FN_SPAWN_START - FN_SPAWN_MIN) * progress;
}

/**
 * Cộng combo theo đồng hồ mô phỏng. Frenzy chỉ mở khi đạt mốc 5, kéo dài
 * đúng 3 giây và không bị gia hạn bởi các nhát chém trong chính frenzy.
 */
export function registerFruitNinjaCombo(
  state: Pick<FruitNinjaState, "combo" | "lastCutAt" | "frenzyUntil">,
  at: number,
  cutCount: number,
): FruitNinjaComboUpdate {
  const now = Number.isFinite(at) ? Math.max(0, at) : 0;
  const cuts = Number.isFinite(cutCount)
    ? Math.max(0, Math.floor(cutCount))
    : 0;
  const lastCutAt = Number.isFinite(state.lastCutAt) ? state.lastCutAt : -1000;
  const previousCombo = now - lastCutAt <= FN_COMBO_WINDOW ? state.combo : 0;
  const combo = cuts > 0 ? previousCombo + cuts : previousCombo;
  const frenzyStarted =
    cuts > 0 && previousCombo < FN_FRENZY_COMBO && combo >= FN_FRENZY_COMBO;
  return {
    combo,
    lastCutAt: cuts > 0 ? now : lastCutAt,
    frenzyUntil: frenzyStarted ? now + FN_FRENZY_DURATION : state.frenzyUntil,
    frenzyStarted,
  };
}

export function newFruitNinja(seed: number, def?: LevelDef): FruitNinjaState {
  const level = resolveLevel(def);
  return {
    started: false,
    over: false,
    completed: false,
    finishReason: null,
    score: 0,
    lives: 3,
    elapsed: 0,
    fruits: [],
    nextSpawn: level.spawnInterval > 0 ? level.spawnInterval : FN_SPAWN_START,
    rngState: seed >>> 0,
    nextId: 1,
    ...level,
    combo: 0,
    lastCutAt: -1000,
    frenzyUntil: 0,
  };
}

function spawnFruit(
  rngState: number,
  id: number,
  level: Pick<ResolvedLevel, "bombChance" | "fruitMix">,
): { fruit: FruitNinjaFruit; rngState: number } {
  const kind = randomStep(rngState);
  const x = randomStep(kind.rngState);
  const radius = randomStep(x.rngState);
  const horizontal = randomStep(radius.rngState);
  const vertical = randomStep(horizontal.rngState);
  const color = randomStep(vertical.rngState);
  const isBomb = kind.value < level.bombChance;
  const r = 17 + radius.value * 6;
  const mix = level.fruitMix.length > 0 ? level.fruitMix : FN_DEFAULT_FRUIT_MIX;
  const mixIndex = Math.min(
    mix.length - 1,
    Math.floor(color.value * mix.length),
  );

  return {
    fruit: {
      id,
      x: 34 + x.value * (FN_W - 68),
      y: FN_H + r,
      vx: (horizontal.value * 2 - 1) * 52,
      vy: -(600 + vertical.value * 90),
      r,
      color: isBomb
        ? "#18181b"
        : FN_FRUIT_COLORS[Math.floor(color.value * FN_FRUIT_COLORS.length)]!,
      kind: isBomb ? "bomb" : "fruit",
      fruitKind: isBomb ? undefined : mix[mixIndex],
      rotation: (horizontal.value - 0.5) * 0.7,
      spin: (vertical.value - 0.5) * 3.2,
      alive: true,
    },
    rngState: color.rngState,
  };
}

function advanceFruits(
  fruits: FruitNinjaFruit[],
  lives: number,
  dt: number,
): { fruits: FruitNinjaFruit[]; lives: number; over: boolean } {
  const kept: FruitNinjaFruit[] = [];
  let nextLives = lives;

  for (const fruit of fruits) {
    if (!fruit.alive) continue;
    const moved: FruitNinjaFruit = {
      ...fruit,
      x: fruit.x + fruit.vx * dt,
      y: fruit.y + fruit.vy * dt + 0.5 * FN_GRAVITY * dt * dt,
      vy: fruit.vy + FN_GRAVITY * dt,
      rotation: (fruit.rotation ?? 0) + (fruit.spin ?? 0) * dt,
    };
    if (moved.vy > 0 && moved.y - moved.r > FN_H) {
      if (moved.kind === "fruit") nextLives = Math.max(0, nextLives - 1);
      continue;
    }
    kept.push(moved);
  }

  return { fruits: kept, lives: nextLives, over: nextLives <= 0 };
}

function comboSnapshot(state: FruitNinjaState) {
  return {
    combo: state.combo ?? 0,
    lastCutAt: state.lastCutAt ?? -1000,
    frenzyUntil: state.frenzyUntil ?? 0,
  };
}

function spawnDelay(state: FruitNinjaState, at: number): number {
  const configured = state.spawnInterval ?? 0;
  const base = configured > 0 ? configured : fruitNinjaSpawnInterval(at);
  return at < (state.frenzyUntil ?? 0) ? base * FN_FRENZY_SPAWN_FACTOR : base;
}

/**
 * timeScale chỉ làm chậm physics (frenzy), không làm chậm timer/spawn clock.
 * Đạt targetScore → thắng ngay; nếu chưa đạt, hết durationSec → thua vì hết giờ.
 */
export function tickFruitNinja(
  state: FruitNinjaState,
  dt: number,
  timeScale = 1,
): FruitNinjaState {
  if (state.over) return state;
  if (state.lives <= 0) {
    return { ...state, over: true, completed: false, finishReason: "missed" };
  }
  if (!state.started || !Number.isFinite(dt) || dt <= 0) return state;

  const durationSec = state.durationSec ?? 0;
  const targetScore = state.targetScore ?? 0;
  const rawTarget = state.elapsed + dt;
  const target = durationSec > 0 ? Math.min(rawTarget, durationSec) : rawTarget;
  const reachedDuration = durationSec > 0 && rawTarget >= durationSec;
  const scale = Number.isFinite(timeScale) ? Math.max(0, timeScale) : 1;
  const epsilon = 1e-9;
  let cursor = state.elapsed;
  let nextSpawn = state.nextSpawn;
  let rngState = state.rngState;
  let nextId = state.nextId;
  let fruits = state.fruits;
  let lives = state.lives;
  let over = false;
  let completed = state.completed ?? false;
  let finishReason = state.finishReason ?? null;
  const level = {
    bombChance: state.bombChance ?? 0.2,
    fruitMix: state.fruitMix ?? [...FN_DEFAULT_FRUIT_MIX],
  };

  while (!over) {
    const shouldSpawn = nextSpawn <= target + epsilon;
    const stepEnd = shouldSpawn
      ? Math.max(cursor, Math.min(nextSpawn, target))
      : target;
    const stepDt = Math.max(0, stepEnd - cursor);

    if (stepDt > 0) {
      const advanced = advanceFruits(fruits, lives, stepDt * scale);
      fruits = advanced.fruits;
      lives = advanced.lives;
      over = advanced.over;
      cursor = stepEnd;
      if (over) {
        completed = false;
        finishReason = "missed";
        break;
      }
    }

    if (!shouldSpawn) break;

    const spawned = spawnFruit(rngState, nextId, level);
    fruits = [...fruits, spawned.fruit];
    rngState = spawned.rngState;
    nextId += 1;
    nextSpawn = cursor + spawnDelay(state, cursor);
    if (cursor >= target - epsilon) break;
  }

  if (!over && reachedDuration) {
    over = true;
    completed = targetScore > 0 && state.score >= targetScore && lives > 0;
    finishReason = completed ? "target" : "time";
  }

  const finalElapsed = over && !reachedDuration ? cursor : target;
  const combo = registerFruitNinjaCombo(comboSnapshot(state), finalElapsed, 0);
  return {
    ...state,
    elapsed: finalElapsed,
    fruits,
    lives,
    over,
    completed,
    finishReason,
    nextSpawn,
    rngState,
    nextId,
    combo: combo.combo,
    lastCutAt: combo.lastCutAt,
    frenzyUntil: combo.frenzyUntil,
    durationSec,
    targetScore,
    spawnInterval: state.spawnInterval ?? 0,
    bombChance: level.bombChance,
    fruitMix: level.fruitMix,
  };
}

function pointSegmentDistanceSquared(
  point: FruitNinjaPoint,
  a: FruitNinjaPoint,
  b: FruitNinjaPoint,
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    return (point.x - a.x) ** 2 + (point.y - a.y) ** 2;
  }
  const projection = Math.min(
    1,
    Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared),
  );
  const closestX = a.x + projection * dx;
  const closestY = a.y + projection * dy;
  return (point.x - closestX) ** 2 + (point.y - closestY) ** 2;
}

export function slashFruitNinja(
  state: FruitNinjaState,
  points: FruitNinjaPoint[],
): FruitNinjaSlashResult {
  if (state.over) return { state, cutFruits: [] };
  if (state.lives <= 0) {
    return {
      state: { ...state, over: true, completed: false, finishReason: "missed" },
      cutFruits: [],
    };
  }

  const clean = points.filter(
    (point) => Number.isFinite(point.x) && Number.isFinite(point.y),
  );
  if (clean.length === 0) return { state, cutFruits: [] };

  const segments: { a: FruitNinjaPoint; b: FruitNinjaPoint }[] = [];
  if (clean.length === 1) {
    segments.push({ a: clean[0]!, b: clean[0]! });
  } else {
    for (let i = 1; i < clean.length; i++) {
      segments.push({ a: clean[i - 1]!, b: clean[i]! });
    }
  }

  const fruits = [...state.fruits];
  const cutFruits: FruitNinjaFruit[] = [];
  let score = state.score;

  for (let i = 0; i < fruits.length; i++) {
    const fruit = fruits[i]!;
    if (!fruit.alive) continue;
    const hitRadius = fruit.r + 6;
    const hit = segments.some(
      ({ a, b }) =>
        pointSegmentDistanceSquared(fruit, a, b) < hitRadius * hitRadius,
    );
    if (!hit) continue;

    if (fruit.kind === "bomb") {
      return {
        state: {
          ...state,
          started: true,
          fruits,
          over: true,
          completed: false,
          finishReason: "bomb",
        },
        cutFruits,
        bombHit: fruit,
      };
    }

    const cut = { ...fruit, alive: false };
    fruits[i] = cut;
    cutFruits.push(cut);
    score += 1;
  }

  if (cutFruits.length === 0) {
    return {
      state: state.started ? state : { ...state, started: true },
      cutFruits,
    };
  }

  const combo = registerFruitNinjaCombo(
    comboSnapshot(state),
    state.elapsed,
    cutFruits.length,
  );
  const targetScore = state.targetScore ?? 0;
  const completed = targetScore > 0 && score >= targetScore;
  const nextSpawn = combo.frenzyStarted
    ? Math.min(
        state.nextSpawn,
        state.elapsed +
          spawnDelay(
            { ...state, frenzyUntil: combo.frenzyUntil },
            state.elapsed,
          ),
      )
    : state.nextSpawn;

  return {
    state: {
      ...state,
      started: true,
      fruits,
      score,
      over: completed,
      completed,
      finishReason: completed ? "target" : null,
      combo: combo.combo,
      lastCutAt: combo.lastCutAt,
      frenzyUntil: combo.frenzyUntil,
      nextSpawn,
    },
    cutFruits,
  };
}
