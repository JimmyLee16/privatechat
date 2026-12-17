// stack.ts — Tháp chồng: logic thuần cho game one-tap canvas (W7-G4).
// Field logic 360×520, dt tính bằng giây. State JSON-serializable và mọi hàm
// đều immutable; seed chỉ chọn cạnh/hướng xuất phát, không dùng RNG khi chơi.

import type { LevelDef } from "../levels/types";
import { mulberry32 } from "../seed";

export const STACK_W = 360;
export const STACK_H = 520;
export const STACK_BLOCK_H = 22;
export const STACK_BASE_W = 110;
export const STACK_BASE_Y = STACK_H - 52;
export const STACK_START_SPEED = 132;
export const STACK_MAX_SPEED = 260;
export const STACK_PERFECT_TOLERANCE = 2.5;
export const STACK_WIND_SPEED = 34;

export type StackDir = -1 | 1;

export interface StackBlock {
  x: number;
  y: number;
  w: number;
  h: number;
  level: number;
}

export interface StackCurrent {
  x: number;
  y: number;
  w: number;
  dir: StackDir;
  speed: number;
}

export interface StackState {
  seed: number;
  /** Khối nền ở index 0, khối cao nhất ở cuối mảng. */
  blocks: StackBlock[];
  current: StackCurrent;
  score: number;
  over: boolean;
  started: boolean;
  /** Các field level là optional để state classic cũ vẫn tương thích. */
  completed?: boolean;
  goalHeight?: number;
  speedFactor?: number;
  wind?: boolean;
  elapsed?: number;
  perfects?: number;
  combo?: number;
  levelId?: number;
}

/** Phần bị cắt trả riêng cho view làm particle; không nằm trong pure state. */
export interface StackCutPart {
  x: number;
  y: number;
  w: number;
  h: number;
  level: number;
}

export interface StackDropResult {
  state: StackState;
  cutPart: StackCutPart | null;
  perfect: boolean;
}

function positiveNumber(value: unknown, fallback: number): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** def là optional: newStack(seed) giữ nguyên chế độ classic vô hạn. */
export function newStack(seed: number, def?: LevelDef): StackState {
  const rnd = mulberry32(seed);
  const dir: StackDir = rnd() < 0.5 ? -1 : 1;
  const speedFactor = positiveNumber(def?.params?.speedFactor, 1);
  const startWidth = Math.min(
    STACK_W - 40,
    Math.max(16, positiveNumber(def?.params?.startWidth, STACK_BASE_W)),
  );
  const rawGoal = positiveNumber(def?.params?.goalHeight, 0);
  const goalHeight = rawGoal > 0 ? Math.max(1, Math.floor(rawGoal)) : undefined;
  const windParam = def?.params?.wind;
  const base: StackBlock = {
    x: (STACK_W - startWidth) / 2,
    y: STACK_BASE_Y,
    w: startWidth,
    h: STACK_BLOCK_H,
    level: 0,
  };
  return {
    seed: seed >>> 0,
    blocks: [base],
    current: {
      x: dir === 1 ? 0 : STACK_W - startWidth,
      y: base.y - STACK_BLOCK_H,
      w: startWidth,
      dir,
      speed: STACK_START_SPEED * speedFactor,
    },
    score: 0,
    over: false,
    started: false,
    completed: false,
    ...(goalHeight === undefined ? {} : { goalHeight }),
    speedFactor,
    wind: windParam === 1 || windParam === "1" || windParam === true,
    elapsed: 0,
    perfects: 0,
    combo: 0,
    ...(def ? { levelId: def.id } : {}),
  };
}

/** Trượt + phản xạ tại hai mép; gió thêm drift sine nhưng vẫn deterministic. */
export function tickStack(state: StackState, dt: number): StackState {
  if (
    state.over ||
    state.completed ||
    !Number.isFinite(dt) ||
    dt <= 0
  ) {
    return state;
  }
  const current = state.current;
  const previousElapsed = state.elapsed ?? 0;
  const elapsed = previousElapsed + dt;
  const windDelta = state.wind
    ? Math.sin((previousElapsed + dt / 2) * 2.4) *
      STACK_WIND_SPEED *
      (state.speedFactor ?? 1) *
      dt
    : 0;
  const maxX = STACK_W - current.w;
  if (maxX <= 0) {
    return { ...state, elapsed, current: { ...current, x: 0 } };
  }

  // phase luôn tăng; dir * windDelta chuyển drift từ trục x sang quỹ đạo gấp.
  const period = maxX * 2;
  const unfolded = current.dir === 1 ? current.x : period - current.x;
  const distance = current.speed * dt + current.dir * windDelta;
  const phase =
    (((unfolded + distance) % period) + period) % period;
  const dir: StackDir = phase < maxX ? 1 : -1;
  const x = phase < maxX ? phase : period - phase;
  return { ...state, elapsed, current: { ...current, x, dir } };
}

/**
 * Chốt khối đang trượt. Phần chung trở thành tầng mới, phần thừa được trả
 * trong cutPart để component làm hiệu ứng rơi. Không còn overlap → game over.
 */
export function dropStack(state: StackState): StackDropResult {
  if (state.over || state.completed) {
    return { state, cutPart: null, perfect: false };
  }
  const below = state.blocks[state.blocks.length - 1];
  if (!below) {
    return {
      state: { ...state, started: true, over: true },
      cutPart: null,
      perfect: false,
    };
  }

  const current = state.current;
  const level = below.level + 1;
  const left = Math.max(current.x, below.x);
  const right = Math.min(current.x + current.w, below.x + below.w);
  const overlap = right - left;
  if (overlap <= 0) {
    return {
      state: { ...state, started: true, over: true, combo: 0 },
      // Trượt hoàn toàn cũng là một mảnh rơi, thay vì biến mất tại chỗ.
      cutPart: {
        x: current.x,
        y: current.y,
        w: current.w,
        h: STACK_BLOCK_H,
        level,
      },
      perfect: false,
    };
  }

  const perfect = Math.abs(current.x - below.x) <= STACK_PERFECT_TOLERANCE;
  const block: StackBlock = {
    x: perfect ? below.x : left,
    y: current.y,
    w: perfect ? below.w : overlap,
    h: STACK_BLOCK_H,
    level,
  };
  const cutWidth = perfect ? 0 : current.w - overlap;
  const cutPart: StackCutPart | null =
    cutWidth > 0
      ? {
          x: current.x < left ? current.x : right,
          y: current.y,
          w: cutWidth,
          h: STACK_BLOCK_H,
          level,
        }
      : null;
  const dir: StackDir = current.dir === 1 ? -1 : 1;
  const score = state.score + 1;
  const speedFactor = state.speedFactor ?? 1;
  const next: StackState = {
    ...state,
    blocks: [...state.blocks, block],
    current: {
      x: dir === 1 ? 0 : STACK_W - block.w,
      y: current.y - STACK_BLOCK_H,
      w: block.w,
      dir,
      speed: Math.min(
        STACK_MAX_SPEED * speedFactor,
        current.speed + 6 * speedFactor,
      ),
    },
    score,
    started: true,
    completed:
      state.goalHeight !== undefined && score >= state.goalHeight,
    perfects: (state.perfects ?? 0) + (perfect ? 1 : 0),
    combo: perfect ? (state.combo ?? 0) + 1 : 0,
  };
  return { state: next, cutPart, perfect };
}
