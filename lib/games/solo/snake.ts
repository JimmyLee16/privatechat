// Logic thuần cho Snake canvas. State JSON-serializable, kể cả RNG và walls,
// để mọi màn chơi deterministic theo seed và có thể kiểm thử độc lập với UI.

import type { LevelDef } from "../levels/types";

export const S_W = 15;
export const S_H = 20;
export const S_START_LEN = 3;
export const S_BASE_TICK = 160;
export const S_TICK_STEP = 6;
export const S_MIN_TICK = 70;

export type SnakeDir = "up" | "down" | "left" | "right";

export interface Cell {
  x: number;
  y: number;
}

export interface SnakeState {
  w: number;
  h: number;
  /** đầu = index 0, đốt tăng dần về đuôi */
  snake: Cell[];
  /** hướng đã commit (đang đi) */
  dir: SnakeDir;
  /** hướng chờ — commit thành dir ở bước kế */
  pending: SnakeDir;
  food: Cell;
  /** tường trong bàn của màn hiện tại; rỗng ở chế độ classic */
  walls: Cell[];
  /** undefined = classic vô hạn; có giá trị = số mồi để qua màn */
  targetFood?: number;
  speedFactor: number;
  started: boolean;
  over: boolean;
  /** chỉ true khi đạt targetFood, khác thua do đâm tường/thân */
  completed: boolean;
  score: number;
  tickMs: number;
  acc: number;
  /** internal state mulberry32 — giữ food deterministic theo seed */
  rngA: number;
}

/** 1 bước mulberry32 dạng thuần — đúng công thức lib/games/seed.ts. */
function rngStep(a: number): { a: number; r: number } {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return { a, r: ((t ^ (t >>> 14)) >>> 0) / 4294967296 };
}

/** Đọc pattern nhiều dòng: '#' là tường, '.' và ký tự khác là ô trống. */
export function parseSnakeWalls(
  pattern: string | undefined,
  w = S_W,
  h = S_H,
): Cell[] {
  if (!pattern) return [];
  const rows = pattern
    .split(/\r?\n/)
    .map((row) => row.trim())
    .filter((row) => row.length > 0);
  const walls: Cell[] = [];
  for (let y = 0; y < Math.min(h, rows.length); y += 1) {
    const row = rows[y]!;
    for (let x = 0; x < Math.min(w, row.length); x += 1) {
      if (row[x] === "#") walls.push({ x, y });
    }
  }
  return walls;
}

function positiveNumber(value: unknown, fallback: number): number {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Mồi mới ở ô trống, seeded qua rngA — không đè thân hay tường. */
function spawnFood(
  w: number,
  h: number,
  snake: Cell[],
  a: number,
  walls: Cell[] = [],
): { food: Cell | null; a: number } {
  const taken = new Set([...snake, ...walls].map((c) => c.y * w + c.x));
  const empty: number[] = [];
  for (let i = 0; i < w * h; i += 1) {
    if (!taken.has(i)) empty.push(i);
  }
  if (empty.length === 0) return { food: null, a };
  const st = rngStep(a);
  const idx = empty[Math.floor(st.r * empty.length)]!;
  return { food: { x: idx % w, y: Math.floor(idx / w) }, a: st.a };
}

/** Bàn mới 15×20. Tham số level là OPTIONAL nên newSnake(seed) giữ nguyên classic. */
export function newSnake(seed: number, def?: LevelDef): SnakeState {
  const cx = Math.floor(S_W / 2);
  const cy = Math.floor(S_H / 2);
  const snake: Cell[] = [];
  for (let i = 0; i < S_START_LEN; i += 1) snake.push({ x: cx - i, y: cy });

  const pattern = def?.params?.walls;
  const walls = parseSnakeWalls(typeof pattern === "string" ? pattern : undefined)
    // Layout lỗi không được đặt tường đè vị trí khởi tạo của rắn.
    .filter((wall) => !snake.some((c) => c.x === wall.x && c.y === wall.y));
  const speedFactor = positiveNumber(def?.params?.speedFactor, 1);
  const rawTarget = positiveNumber(def?.params?.targetFood, 0);
  const targetFood = rawTarget > 0 ? Math.max(1, Math.floor(rawTarget)) : undefined;
  const base: Omit<SnakeState, "food" | "rngA"> = {
    w: S_W,
    h: S_H,
    snake,
    dir: "right",
    pending: "right",
    walls,
    targetFood,
    speedFactor,
    started: false,
    over: false,
    completed: false,
    score: 0,
    tickMs: S_BASE_TICK / speedFactor,
    acc: 0,
  };
  const f = spawnFood(S_W, S_H, snake, seed >>> 0, walls);
  return { ...base, food: f.food ?? { x: 0, y: 0 }, rngA: f.a };
}

const OPPOSITE: Record<SnakeDir, SnakeDir> = {
  up: "down",
  down: "up",
  left: "right",
  right: "left",
};

/** Mở màn không đổi hướng. */
export function startSnake(state: SnakeState): SnakeState {
  if (state.started || state.over) return state;
  return { ...state, started: true };
}

/** Đặt hướng chờ, chặn quay 180°; bất kỳ input nào cũng mở màn. */
export function turnSnake(state: SnakeState, dir: SnakeDir): SnakeState {
  if (state.over) return state;
  if (OPPOSITE[dir] === state.dir) {
    return state.started ? state : { ...state, started: true };
  }
  return { ...state, pending: dir, started: true };
}

const DELTA: Record<SnakeDir, Cell> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/** Bước 1 ô: kiểm tra biên/tường/thân, ăn mồi và kiểm tra mục tiêu màn. */
function stepSnake(s: SnakeState): SnakeState {
  const d = DELTA[s.pending];
  const head = s.snake[0]!;
  const next: Cell = { x: head.x + d.x, y: head.y + d.y };
  const walls = s.walls ?? [];

  if (next.x < 0 || next.x >= s.w || next.y < 0 || next.y >= s.h) {
    return { ...s, dir: s.pending, over: true };
  }
  if (walls.some((c) => c.x === next.x && c.y === next.y)) {
    return { ...s, dir: s.pending, over: true };
  }
  for (const c of s.snake) {
    if (c.x === next.x && c.y === next.y) {
      return { ...s, dir: s.pending, over: true };
    }
  }

  const ate = next.x === s.food.x && next.y === s.food.y;
  const snake = ate ? [next, ...s.snake] : [next, ...s.snake.slice(0, -1)];
  if (!ate) return { ...s, dir: s.pending, snake };

  const score = s.score + 1;
  const speedFactor = s.speedFactor ?? 1;
  const tickMs = Math.max(
    S_MIN_TICK / speedFactor,
    S_BASE_TICK / speedFactor - Math.floor(score / 3) * S_TICK_STEP,
  );
  if (s.targetFood !== undefined && score >= s.targetFood) {
    return {
      ...s,
      dir: s.pending,
      snake,
      score,
      tickMs,
      over: true,
      completed: true,
    };
  }

  const f = spawnFood(s.w, s.h, snake, s.rngA, walls);
  if (!f.food) return { ...s, dir: s.pending, snake, score, tickMs, over: true };
  return { ...s, dir: s.pending, snake, score, tickMs, food: f.food, rngA: f.a };
}

/** dt = mili-giây; frame trễ có thể tiến nhiều ô, dừng ngay khi over. */
export function tickSnake(state: SnakeState, dt: number): SnakeState {
  if (state.over || !state.started) return state;
  let s: SnakeState = { ...state, acc: state.acc + dt };
  while (!s.over && s.acc >= s.tickMs) {
    s = { ...s, acc: s.acc - s.tickMs };
    s = stepSnake(s);
  }
  return s;
}
