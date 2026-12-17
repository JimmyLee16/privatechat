// flappy.ts — physics thuần cho Flappy Bird clone (canvas ở component).
//
// Logical space 288×512 (classic), UI scale theo width màn. tick() nhận dt
// giây từ rAF → deterministic theo dt. Testable: chạy step loop không cần
// canvas.

import type { LevelDef } from "../levels";

export const F_W = 288;
export const F_H = 512;
export const F_GROUND = 64; // độ cao dải đất
export const F_BIRD_X = 72;
export const F_BIRD_R = 13;
export const F_GRAV = 1500; // px/s²
export const F_FLAP = -430; // vận tốc búng cánh
export const F_PIPE_W = 52;
export const F_GAP = 132; // khe hở ống (to cho trẻ em)
export const F_SPEED = 130; // px/s
export const F_PIPE_EVERY = 1.9; // giây giữa 2 ống
export const F_PIPE_MOVE = 20; // biên độ ống chuyển động (px)

export interface FlappyPipe {
  x: number;
  gapY: number; // tâm khe hở hiện tại
  scored: boolean;
  /** Tâm gốc + pha sin; optional để state cũ vẫn tương thích. */
  baseGapY?: number;
  movePhase?: number;
}

export interface FlappyState {
  /** 0 = chờ bắt đầu, đang bay >0, rơi chết → over */
  t: number;
  y: number;
  vy: number;
  pipes: FlappyPipe[];
  score: number;
  started: boolean;
  over: boolean;
  /** thời điểm chết — UI hiện bảng điểm sau 0.5s */
  deadAt: number | null;
  /** Tham số màn; giá trị mặc định giữ nguyên lối chơi endless cũ. */
  gap: number;
  speed: number;
  pipeEvery: number;
  movingPipes: boolean;
  /** 0 = endless; >0 = qua màn khi đạt số ống này. */
  targetScore: number;
  completed: boolean;
}

function numberParam(
  def: LevelDef | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = def?.params?.[key];
  const value = typeof raw === "number" ? raw : Number(raw ?? fallback);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** Không đổi chữ ký cũ: không truyền def vẫn tạo game endless mặc định. */
export function newFlappy(def?: LevelDef): FlappyState {
  const moving = def?.params?.movingPipes;
  return {
    t: 0,
    y: F_H / 2 - 40,
    vy: 0,
    pipes: [],
    score: 0,
    started: false,
    over: false,
    deadAt: null,
    gap: numberParam(def, "gap", F_GAP, 80, 220),
    speed: numberParam(def, "speed", F_SPEED, 60, 400),
    pipeEvery: numberParam(def, "pipeEvery", F_PIPE_EVERY, 0.5, 5),
    movingPipes: moving === 1 || moving === "1" || moving === true,
    targetScore: Math.round(numberParam(def, "targetScore", 0, 0, 999)),
    completed: false,
  };
}

const ceiling = () => 0;
const floor = () => F_H - F_GROUND - F_BIRD_R;

function gapBounds(gap: number): { min: number; max: number } {
  const min = gap / 2 + 36;
  return { min, max: Math.max(min, F_H - F_GROUND - 36 - gap / 2) };
}

function clampGap(y: number, gap: number): number {
  const bounds = gapBounds(gap);
  return Math.min(bounds.max, Math.max(bounds.min, y));
}

function gapAt(rng: () => number, gap: number): number {
  const bounds = gapBounds(gap);
  return bounds.min + rng() * (bounds.max - bounds.min);
}

/** Búng cánh — tap/space. Bắt đầu game nếu chưa started. */
export function flap(state: FlappyState): FlappyState {
  if (state.over || state.completed) return state;
  return { ...state, vy: F_FLAP, started: true };
}

/** dt giây — 1 step physics + spawn/despawn ống + va chạm + điểm. */
export function tick(
  state: FlappyState,
  dt: number,
  rng: () => number = Math.random,
): FlappyState {
  if (state.over || state.completed || !state.started) return state;
  // clamp dt (tab rớt frame) — 50ms max
  dt = Math.min(dt, 0.05);
  const t = state.t + dt;
  const vy = state.vy + F_GRAV * dt;
  const y = state.y + vy * dt;
  const spawnX = F_W + F_PIPE_W;
  const gap = state.gap ?? F_GAP;
  const speed = state.speed ?? F_SPEED;
  const pipeEvery = state.pipeEvery ?? F_PIPE_EVERY;
  const movingPipes = state.movingPipes ?? false;

  let pipes = state.pipes
    .map((p) => {
      if (!movingPipes) return { ...p, x: p.x - speed * dt };
      const baseGapY = p.baseGapY ?? p.gapY;
      const movePhase = p.movePhase ?? 0;
      return {
        ...p,
        x: p.x - speed * dt,
        baseGapY,
        movePhase,
        gapY: clampGap(
          baseGapY + Math.sin(t * 2.4 + movePhase) * F_PIPE_MOVE,
          gap,
        ),
      };
    })
    .filter((p) => p.x > -F_PIPE_W - 4);

  // spawn: không có ống nào hoặc ống cuối đã đi đủ xa
  const last = pipes[pipes.length - 1];
  const dueByTime = Math.floor(t / pipeEvery) > Math.floor(state.t / pipeEvery);
  if ((!last || dueByTime) && t > 0.4) {
    const pipe: FlappyPipe = { x: spawnX, gapY: gapAt(rng, gap), scored: false };
    if (movingPipes) {
      pipe.baseGapY = pipe.gapY;
      pipe.movePhase = t * 1.7;
    }
    pipes.push(pipe);
  }

  // score: chim vượt qua mép phải ống
  let score = state.score;
  pipes = pipes.map((p) => {
    if (!p.scored && p.x + F_PIPE_W < F_BIRD_X - F_BIRD_R) {
      score++;
      return { ...p, scored: true };
    }
    return p;
  });

  // va chạm: đất/trần
  let over = y <= ceiling() || y >= floor();
  // va chạm ống: chim (hình tròn) nằm trong dải x của ống và ngoài khe
  for (const p of pipes) {
    if (F_BIRD_X + F_BIRD_R < p.x || F_BIRD_X - F_BIRD_R > p.x + F_PIPE_W)
      continue;
    if (y - F_BIRD_R < p.gapY - gap / 2 || y + F_BIRD_R > p.gapY + gap / 2)
      over = true;
  }

  const completed =
    state.completed ||
    ((state.targetScore ?? 0) > 0 && score >= state.targetScore && !over);

  return {
    ...state,
    t,
    y: Math.min(y, floor()),
    vy,
    pipes,
    score,
    over,
    completed,
    deadAt: over ? state.deadAt ?? t : null,
  };
}
