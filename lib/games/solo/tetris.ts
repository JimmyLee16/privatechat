// tetris.ts — Xếp khối: logic thuần cho game solo canvas (W7-G1).
// State JSON-serializable, mọi thao tác trả state mới. RNG là mulberry32
// dạng thuần (state `rngA` nằm trong TetrisState) để chuỗi 7-bag deterministic
// theo seed mà không giữ closure trong state.

import type { LevelDef } from "@/lib/games/levels/types";

export const T_W = 10;
export const T_H = 20;
export const T_BASE_TICK = 1000;
export const T_MIN_TICK = 80;
export const T_TICK_STEP = 80;

export type Tetromino = "I" | "J" | "L" | "O" | "S" | "T" | "Z";
export type TetrisCell = Tetromino | null;
export type TetrisMode = "marathon" | "sprint" | "ultra";
export type TetrisMove =
  | "left"
  | "right"
  | "rotate"
  | "softdrop"
  | "harddrop"
  | "hold";

export interface TetrisPoint {
  x: number;
  y: number;
}

export interface TetrisPiece {
  type: Tetromino;
  rot: number;
  /** Toạ độ góc trên-trái của khung 4×4 chứa tetromino. */
  x: number;
  y: number;
}

export interface TetrisState {
  /** 20 hàng × 10 cột; null = ô trống. */
  grid: TetrisCell[][];
  active: TetrisPiece;
  /** Quân kế tiếp để hiển thị preview. */
  next: Tetromino;
  /** Phần còn lại của 7-bag, không gồm active và next. */
  bag: Tetromino[];
  /** Internal state mulberry32 cho bag sau. */
  rngA: number;
  hold: Tetromino | null;
  canHold: boolean;
  score: number;
  lines: number;
  level: number;
  startLevel: number;
  tickMs: number;
  /** ms tích luỹ chưa đủ thành một bước rơi. */
  acc: number;
  /** ms chơi thực tế, chỉ chạy sau input đầu. */
  elapsedMs: number;
  mode: TetrisMode;
  /** null = chế độ Marathon cổ điển không giới hạn hàng. */
  goalLines: number | null;
  durationMs: number | null;
  locks: number;
  /** Chỉ số hàng trước khi xoá của lần lock gần nhất (phục vụ FX). */
  lastClearRows: number[];
  started: boolean;
  over: boolean;
  /** Đạt mục tiêu màn; khác với top-out (over nhưng completed=false). */
  completed: boolean;
}

export const TETROMINO_TYPES = ["I", "J", "L", "O", "S", "T", "Z"] as const;

/** Các rotation state hardcode theo khung SRS 4×4. O chỉ có một trạng thái. */
export const TETROMINOES: Record<
  Tetromino,
  readonly (readonly TetrisPoint[])[]
> = {
  I: [
    [
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 3, y: 1 },
    ],
    [
      { x: 2, y: 0 },
      { x: 2, y: 1 },
      { x: 2, y: 2 },
      { x: 2, y: 3 },
    ],
    [
      { x: 0, y: 2 },
      { x: 1, y: 2 },
      { x: 2, y: 2 },
      { x: 3, y: 2 },
    ],
    [
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 1, y: 2 },
      { x: 1, y: 3 },
    ],
  ],
  J: [
    [
      { x: 0, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
    ],
    [
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 1, y: 1 },
      { x: 1, y: 2 },
    ],
    [
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 2, y: 2 },
    ],
    [
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 2 },
      { x: 1, y: 2 },
    ],
  ],
  L: [
    [
      { x: 2, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
    ],
    [
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 1, y: 2 },
      { x: 2, y: 2 },
    ],
    [
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 0, y: 2 },
    ],
    [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 1, y: 2 },
    ],
  ],
  O: [
    [
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
    ],
  ],
  S: [
    [
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
    ],
    [
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 2, y: 2 },
    ],
    [
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 0, y: 2 },
      { x: 1, y: 2 },
    ],
    [
      { x: 0, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 1, y: 2 },
    ],
  ],
  T: [
    [
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
    ],
    [
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 1, y: 2 },
    ],
    [
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 1, y: 2 },
    ],
    [
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 1, y: 2 },
    ],
  ],
  Z: [
    [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
    ],
    [
      { x: 2, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 1, y: 2 },
    ],
    [
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 1, y: 2 },
      { x: 2, y: 2 },
    ],
    [
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
      { x: 0, y: 2 },
    ],
  ],
};

/** Một bước mulberry32 thuần — cùng công thức lib/games/seed.ts. */
function rngStep(a: number): { a: number; r: number } {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return { a, r: ((t ^ (t >>> 14)) >>> 0) / 4294967296 };
}

/** Fisher–Yates bằng mulberry32; mỗi bag chứa đủ 7 loại đúng một lần. */
function shuffledBag(a: number): { bag: Tetromino[]; a: number } {
  const bag: Tetromino[] = [...TETROMINO_TYPES];
  for (let i = bag.length - 1; i > 0; i--) {
    const st = rngStep(a);
    a = st.a;
    const j = Math.floor(st.r * (i + 1));
    [bag[i], bag[j]] = [bag[j]!, bag[i]!];
  }
  return { bag, a };
}

function emptyGrid(): TetrisCell[][] {
  return Array.from({ length: T_H }, () =>
    Array<TetrisCell>(T_W).fill(null),
  );
}

function spawnPiece(type: Tetromino): TetrisPiece {
  // Khung 4×4 bắt đầu tại cột 3 → quân nằm giữa trần bàn 10 cột.
  return { type, rot: 0, x: 3, y: 0 };
}

/** Bốn ô thực của một quân trên bàn (view cũng dùng cho preview/ghost). */
export function tetrisCells(piece: TetrisPiece): TetrisPoint[] {
  const rotations = TETROMINOES[piece.type];
  const shape = rotations[piece.rot] ?? rotations[0]!;
  return shape.map((p) => ({ x: piece.x + p.x, y: piece.y + p.y }));
}

function validPiece(grid: TetrisCell[][], piece: TetrisPiece): boolean {
  for (const p of tetrisCells(piece)) {
    if (p.x < 0 || p.x >= T_W || p.y >= T_H) return false;
    // Cho phép một phần khung nằm trên trần; ô âm không chạm grid.
    if (p.y >= 0 && grid[p.y]![p.x] !== null) return false;
  }
  return true;
}

function tickForLevel(level: number): number {
  return Math.max(T_MIN_TICK, T_BASE_TICK - (level - 1) * T_TICK_STEP);
}

function positiveNumber(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** def là tuỳ chọn: không truyền vẫn giữ Marathon cổ điển và RNG cũ. */
export function newTetris(seed: number, def?: LevelDef): TetrisState {
  const first = shuffledBag(seed >>> 0);
  const requestedMode = def?.params?.mode;
  const mode: TetrisMode =
    requestedMode === "sprint" || requestedMode === "ultra"
      ? requestedMode
      : "marathon";
  const startLevel = Math.max(
    1,
    Math.floor(positiveNumber(def?.params?.startLevel) ?? 1),
  );
  const configuredGoal = positiveNumber(def?.params?.goalLines);
  const goalLines =
    mode === "ultra"
      ? null
      : Math.floor(configuredGoal ?? (mode === "sprint" ? 40 : 0)) || null;
  const durationMs =
    mode === "ultra"
      ? (positiveNumber(def?.params?.durationSec) ?? 120) * 1000
      : null;
  return {
    grid: emptyGrid(),
    active: spawnPiece(first.bag[0]!),
    next: first.bag[1]!,
    bag: first.bag.slice(2),
    rngA: first.a,
    hold: null,
    canHold: true,
    score: 0,
    lines: 0,
    level: startLevel,
    startLevel,
    tickMs: tickForLevel(startLevel),
    acc: 0,
    elapsedMs: 0,
    mode,
    goalLines,
    durationMs,
    locks: 0,
    lastClearRows: [],
    started: false,
    over: false,
    completed: false,
  };
}

function clearFullLines(grid: TetrisCell[][]): {
  grid: TetrisCell[][];
  count: number;
  rows: number[];
} {
  const rows: number[] = [];
  const kept = grid.filter((row, index) => {
    if (row.some((cell) => cell === null)) return true;
    rows.push(index);
    return false;
  });
  const count = T_H - kept.length;
  const fresh = Array.from({ length: count }, () =>
    Array<TetrisCell>(T_W).fill(null),
  );
  return { grid: [...fresh, ...kept], count, rows };
}

/** Lấy next làm active, bảo đảm queue luôn có preview và nạp bag mới khi cạn. */
function spawnNext(s: TetrisState): TetrisState {
  let bag = s.bag;
  let rngA = s.rngA;
  if (bag.length === 0) {
    const fresh = shuffledBag(rngA);
    bag = fresh.bag;
    rngA = fresh.a;
  }
  const active = spawnPiece(s.next);
  return {
    ...s,
    active,
    next: bag[0]!,
    bag: bag.slice(1),
    rngA,
    canHold: true,
    over: !validPiece(s.grid, active),
  };
}

const LINE_SCORE = [0, 40, 100, 300, 1200] as const;

/** Lock quân, xoá hàng, tính điểm/level rồi spawn; đè chỗ spawn → game over. */
function lockActive(s: TetrisState): TetrisState {
  const copied = s.grid.map((row) => row.slice());
  let lockedOut = false;
  for (const p of tetrisCells(s.active)) {
    if (p.y < 0) {
      lockedOut = true;
      continue;
    }
    copied[p.y]![p.x] = s.active.type;
  }

  const cleared = clearFullLines(copied);
  const lines = s.lines + cleared.count;
  const level = s.startLevel + Math.floor(lines / 10);
  const next: TetrisState = {
    ...s,
    grid: cleared.grid,
    score: s.score + (LINE_SCORE[cleared.count] ?? 0) * s.level,
    lines,
    level,
    tickMs: tickForLevel(level),
    locks: s.locks + 1,
    lastClearRows: cleared.rows,
  };
  if (s.goalLines !== null && lines >= s.goalLines) {
    return { ...next, over: true, completed: true, canHold: false };
  }
  if (lockedOut) return { ...next, over: true, canHold: false };
  return spawnNext(next);
}

function gravityStep(s: TetrisState): TetrisState {
  const moved = { ...s.active, y: s.active.y + 1 };
  if (validPiece(s.grid, moved)) return { ...s, active: moved };
  return lockActive(s);
}

/** Vị trí y mà active sẽ chạm khi thả rơi (không thay đổi state). */
export function ghostY(state: TetrisState): number {
  let y = state.active.y;
  while (
    validPiece(state.grid, { ...state.active, y: y + 1 })
  ) {
    y += 1;
  }
  return y;
}

/** Input rời: mọi input đầu tiên đều mở màn; input sau khi over là no-op. */
export function moveTetris(state: TetrisState, move: TetrisMove): TetrisState {
  if (state.over) return state;
  const s = state.started ? state : { ...state, started: true };

  if (move === "left" || move === "right") {
    const active = {
      ...s.active,
      x: s.active.x + (move === "left" ? -1 : 1),
    };
    return validPiece(s.grid, active) ? { ...s, active } : s;
  }

  if (move === "rotate") {
    // Không wall-kick: chỉ đổi rotation tại chỗ, không đẩy x/y để né tường.
    const active = {
      ...s.active,
      rot: (s.active.rot + 1) % TETROMINOES[s.active.type].length,
    };
    return validPiece(s.grid, active) ? { ...s, active } : s;
  }

  if (move === "hold") {
    if (!s.canHold) return s;
    const holding = s.active.type;
    if (s.hold === null) {
      const swapped = spawnNext({ ...s, hold: holding });
      return { ...swapped, canHold: false };
    }
    const active = spawnPiece(s.hold);
    return {
      ...s,
      active,
      hold: holding,
      canHold: false,
      over: !validPiece(s.grid, active),
    };
  }

  if (move === "softdrop") {
    const active = { ...s.active, y: s.active.y + 1 };
    if (validPiece(s.grid, active)) {
      return { ...s, active, score: s.score + 1 };
    }
    return lockActive(s);
  }

  const active = { ...s.active, y: ghostY(s) };
  return lockActive({ ...s, active });
}

/** dt = mili-giây. Gravity chỉ chạy sau input đầu; frame trễ có thể đi nhiều ô. */
export function tickTetris(state: TetrisState, dt: number): TetrisState {
  if (state.over || !state.started || dt <= 0) return state;
  let s: TetrisState = {
    ...state,
    acc: state.acc + dt,
    elapsedMs: state.elapsedMs + dt,
  };
  if (
    s.mode === "ultra" &&
    s.durationMs !== null &&
    s.elapsedMs >= s.durationMs
  ) {
    return {
      ...s,
      elapsedMs: s.durationMs,
      over: true,
      completed: true,
      canHold: false,
    };
  }
  while (!s.over && s.acc >= s.tickMs) {
    s = { ...s, acc: s.acc - s.tickMs };
    s = gravityStep(s);
  }
  return s;
}
