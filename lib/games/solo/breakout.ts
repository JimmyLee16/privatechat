// breakout.ts — physics thuần cho Breakout canvas. State JSON-serializable,
// deterministic theo seed/dt; legacy newBreakout(seed) giữ chế độ endless 7×5.

import type { LevelDef } from "../levels/types";
import { mulberry32 } from "../seed";

export const B_W = 360;
export const B_H = 520;
export const B_PADDLE_W = 72;
export const B_PADDLE_H = 12;
export const B_PADDLE_Y = 480;
export const B_BALL_R = 6;
export const B_SPEED = 320;
export const B_LEVEL_FACTOR = 1.08;

export const B_BRICK_COLS = 7;
export const B_BRICK_ROWS = 5;
export const B_BRICK_H = 20;
export const B_BRICK_TOP = 48;
export const B_BRICK_MARGIN = 8;
export const B_BRICK_GAP = 6;
export const B_BRICK_W =
  (B_W - 2 * B_BRICK_MARGIN - (B_BRICK_COLS - 1) * B_BRICK_GAP) /
  B_BRICK_COLS;
export const B_POWERUP_W = 30;
export const B_POWERUP_H = 16;
export const B_WIDE_SECONDS = 12;
export const B_SLOW_SECONDS = 10;
export const B_SLOW_FACTOR = 0.7;

export const B_COLORS = [
  "#7dd3fc",
  "#93c5fd",
  "#f9a8d4",
  "#6ee7b7",
  "#c4b5fd",
] as const;

export type BreakoutPowerUp = "wide" | "multi" | "slow" | "life";

export interface BreakoutBrick {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  hp: number;
  color: string;
  maxHp: number;
  unbreakable: boolean;
  bonus: boolean;
  drop?: BreakoutPowerUp;
}

export interface BreakoutBall {
  id?: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface BreakoutDrop {
  id: number;
  kind: BreakoutPowerUp;
  x: number;
  y: number;
  vy: number;
}

export type BreakoutEvent =
  | { type: "brick-break"; brick: BreakoutBrick; points: number }
  | { type: "brick-hit"; brick: BreakoutBrick }
  | { type: "paddle-hit"; x: number; y: number }
  | { type: "life-lost"; lives: number }
  | { type: "level-clear"; level: number }
  | { type: "power-up"; kind: BreakoutPowerUp; x: number; y: number };

export interface BreakoutState {
  seed: number;
  /** Bóng chính — giữ tương thích API single-ball. */
  ball: BreakoutBall;
  /** Chỉ xuất hiện khi MULTI đang có ≥2 bóng. */
  balls?: BreakoutBall[];
  paddle: { x: number; w: number; h: number };
  bricks: BreakoutBrick[];
  powerUps: BreakoutDrop[];
  score: number;
  lives: number;
  level: number;
  launches: number;
  launched: boolean;
  over: boolean;
  completed: boolean;
  wideFor: number;
  slowFor: number;
  speedFactor: number;
  levelDef?: LevelDef;
  nextBallId: number;
  nextDropId: number;
  /** Event của tick mới nhất; view đọc rồi tick sau tự xoá. */
  events: BreakoutEvent[];
}

/** Tốc độ legacy theo màn — signature và hệ số +8% không đổi. */
export function breakoutSpeed(level: number): number {
  return B_SPEED * B_LEVEL_FACTOR ** (level - 1);
}

function speedForState(state: BreakoutState): number {
  return (
    breakoutSpeed(state.level) *
    state.speedFactor *
    (state.slowFor > 0 ? B_SLOW_FACTOR : 1)
  );
}

function numberParam(def: LevelDef | undefined, key: string, fallback: number) {
  const value = def?.params?.[key];
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function parseHpMap(
  input: string | Record<string, number> | undefined,
): Record<string, number> {
  if (!input) return {};
  if (typeof input !== "string") return { ...input };
  const out: Record<string, number> = {};
  for (const pair of input.split(/[,;\n]/)) {
    const match = /^\s*([123PX])\s*[:=]\s*(\d+)\s*$/.exec(pair);
    if (match) out[match[1]!] = Number(match[2]);
  }
  return out;
}

function dropFor(
  seed: number,
  level: number,
  id: number,
  forced: boolean,
): BreakoutPowerUp | undefined {
  const rnd = mulberry32(
    (seed ^
      Math.imul(level + 1, 0x9e3779b1) ^
      Math.imul(id + 1, 0x85ebca6b)) >>>
      0,
  );
  // P luôn rơi; gạch thường có một tỷ lệ nhỏ rơi thêm, hoàn toàn seeded.
  if (!forced && rnd() >= 0.075) return undefined;
  const roll = rnd();
  if (roll < 0.34) return "wide";
  if (roll < 0.67) return "multi";
  if (roll < 0.94) return "slow";
  return "life"; // hiếm: 6%
}

/** Parse pattern . / 1 / 2 / 3 / X / P thành gạch ở toạ độ logic. */
export function parseBreakoutLayout(
  layout: string,
  hpMap?: string | Record<string, number>,
  seed = 0,
  level = 1,
): BreakoutBrick[] {
  const rows = layout
    .trim()
    .split(/\n/)
    .map((row) => row.trim())
    .filter(Boolean);
  if (rows.length === 0) throw new Error("Breakout layout rỗng");
  const cols = Math.max(...rows.map((row) => row.length));
  const hpOverrides = parseHpMap(hpMap);
  const width =
    (B_W - 2 * B_BRICK_MARGIN - (cols - 1) * B_BRICK_GAP) / cols;
  const out: BreakoutBrick[] = [];

  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r]!;
    for (let c = 0; c < row.length; c += 1) {
      const char = row[c]!;
      if (char === ".") continue;
      if (!/[123XP]/.test(char)) {
        throw new Error(`Ký tự Breakout không hợp lệ: ${char}`);
      }
      const id = r * cols + c;
      const unbreakable = char === "X";
      const bonus = char === "P";
      const defaultHp = unbreakable ? 0 : bonus ? 1 : Number(char);
      const hp = unbreakable ? 0 : (hpOverrides[char] ?? defaultHp);
      if (!unbreakable && (!Number.isInteger(hp) || hp < 1 || hp > 3)) {
        throw new Error(`HP Breakout không hợp lệ tại ${id}: ${hp}`);
      }
      out.push({
        id,
        x: B_BRICK_MARGIN + c * (width + B_BRICK_GAP),
        y: B_BRICK_TOP + r * (B_BRICK_H + B_BRICK_GAP),
        w: width,
        h: B_BRICK_H,
        hp,
        maxHp: hp,
        unbreakable,
        bonus,
        color: unbreakable
          ? "#475569"
          : bonus
            ? "#fbbf24"
            : B_COLORS[r % B_COLORS.length]!,
        drop: unbreakable ? undefined : dropFor(seed, level, id, bonus),
      });
    }
  }
  return out;
}

const CLASSIC_LAYOUT = Array.from({ length: B_BRICK_ROWS }, () =>
  "1".repeat(B_BRICK_COLS),
).join("\n");

function buildBricks(
  seed: number,
  level: number,
  def?: LevelDef,
): BreakoutBrick[] {
  const layout = def?.params?.layout;
  if (typeof layout === "string") {
    const hpMap = def?.params?.hpMap;
    return parseBreakoutLayout(
      layout,
      typeof hpMap === "string" ? hpMap : undefined,
      seed,
      level,
    );
  }
  return parseBreakoutLayout(CLASSIC_LAYOUT, undefined, seed, level);
}

function glueBall(s: BreakoutState): BreakoutState {
  const x = s.paddle.x + s.paddle.w / 2;
  const y = B_PADDLE_Y - B_BALL_R - 2;
  if (s.ball.x === x && s.ball.y === y && !s.balls) return s;
  return {
    ...s,
    ball: { id: s.ball.id ?? 0, x, y, vx: 0, vy: 0 },
    balls: undefined,
  };
}

export function newBreakout(seed: number, def?: LevelDef): BreakoutState {
  const level = def?.id ?? 1;
  return glueBall({
    seed,
    ball: { id: 0, x: 0, y: 0, vx: 0, vy: 0 },
    paddle: { x: (B_W - B_PADDLE_W) / 2, w: B_PADDLE_W, h: B_PADDLE_H },
    bricks: buildBricks(seed, level, def),
    powerUps: [],
    score: 0,
    lives: 3,
    level,
    launches: 0,
    launched: false,
    over: false,
    completed: false,
    wideFor: 0,
    slowFor: 0,
    speedFactor: numberParam(def, "speedFactor", 1),
    levelDef: def,
    nextBallId: 1,
    nextDropId: 1,
    events: [],
  });
}

/** Sang màn trong cùng run: giữ score/lives/seed, reset bóng và hiệu ứng. */
export function applyLevel(
  state: BreakoutState,
  def: LevelDef,
): BreakoutState {
  return glueBall({
    ...state,
    ball: { id: 0, x: 0, y: 0, vx: 0, vy: 0 },
    balls: undefined,
    paddle: { x: (B_W - B_PADDLE_W) / 2, w: B_PADDLE_W, h: B_PADDLE_H },
    bricks: buildBricks(state.seed, def.id, def),
    powerUps: [],
    level: def.id,
    launched: false,
    over: false,
    completed: false,
    wideFor: 0,
    slowFor: 0,
    speedFactor: numberParam(def, "speedFactor", 1),
    levelDef: def,
    events: [],
  });
}

export function setPaddle(state: BreakoutState, x: number): BreakoutState {
  const px = Math.min(Math.max(0, x), B_W - state.paddle.w);
  if (px === state.paddle.x) return state;
  const paddle = { ...state.paddle, x: px };
  if (state.launched) return { ...state, paddle };
  return glueBall({ ...state, paddle });
}

export function launchBreakout(state: BreakoutState): BreakoutState {
  if (state.over || state.launched) return state;
  const rnd = mulberry32(
    (state.seed ^ ((state.launches + 1) * 0x6d2b79f5)) >>> 0,
  );
  const angle = (rnd() * 2 - 1) * (Math.PI / 6);
  const speed = speedForState(state);
  return {
    ...state,
    launches: state.launches + 1,
    launched: true,
    balls: undefined,
    events: [],
    ball: {
      ...state.ball,
      vx: Math.sin(angle) * speed,
      vy: -Math.cos(angle) * speed,
    },
  };
}

function breakableLeft(bricks: readonly BreakoutBrick[]): number {
  return bricks.reduce((count, brick) => count + (brick.unbreakable ? 0 : 1), 0);
}

function rotatedBall(
  ball: BreakoutBall,
  id: number,
  angle: number,
): BreakoutBall {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    id,
    x: ball.x,
    y: ball.y,
    vx: ball.vx * cos - ball.vy * sin,
    vy: ball.vx * sin + ball.vy * cos,
  };
}

/**
 * Physics immutable; sub-step ≤3px chống xuyên gạch. MULTI chỉ mất mạng khi
 * bóng cuối cùng rơi. Layout có X hoàn thành khi không còn gạch phá được.
 */
export function tickBreakout(state: BreakoutState, dt: number): BreakoutState {
  if (state.over) return state;
  if (!state.launched) {
    const glued = glueBall(state);
    if (glued === state && state.events.length === 0) return state;
    return { ...glued, events: [] };
  }
  dt = Math.min(Math.max(0, dt), 0.05);

  let bricks = state.bricks;
  let drops = state.powerUps;
  let score = state.score;
  let lives = state.lives;
  let level = state.level;
  let launched = true;
  let over = false;
  let completed = false;
  let nextDropId = state.nextDropId;
  let nextBallId = state.nextBallId;
  let paddle = state.paddle;
  let wideFor = Math.max(0, state.wideFor - dt);
  let slowFor = Math.max(0, state.slowFor - dt);
  const events: BreakoutEvent[] = [];

  if (state.wideFor > 0 && wideFor === 0) {
    paddle = {
      ...paddle,
      x: Math.min(paddle.x, B_W - B_PADDLE_W),
      w: B_PADDLE_W,
    };
  }

  let active = (state.balls?.length ? state.balls : [state.ball]).map((ball) => ({
    ...ball,
  }));
  if (state.slowFor > 0 && slowFor === 0) {
    active = active.map((ball) => ({
      ...ball,
      vx: ball.vx / B_SLOW_FACTOR,
      vy: ball.vy / B_SLOW_FACTOR,
    }));
  }

  const speed = speedForState({ ...state, slowFor });
  const survivors: BreakoutBall[] = [];

  for (const source of active) {
    let { x, y, vx, vy } = source;
    let lost = false;
    const maxV = Math.max(Math.abs(vx), Math.abs(vy));
    const steps = Math.max(1, Math.ceil((maxV * dt) / 3));
    const sdt = dt / steps;

    for (let i = 0; i < steps; i += 1) {
      const px = x;
      const py = y;
      x += vx * sdt;
      y += vy * sdt;

      if (x < B_BALL_R) {
        x = B_BALL_R;
        vx = -vx;
      } else if (x > B_W - B_BALL_R) {
        x = B_W - B_BALL_R;
        vx = -vx;
      }
      if (y < B_BALL_R) {
        y = B_BALL_R;
        vy = -vy;
      }

      let hit: BreakoutBrick | null = null;
      for (const brick of bricks) {
        if (x + B_BALL_R <= brick.x || x - B_BALL_R >= brick.x + brick.w) {
          continue;
        }
        if (y + B_BALL_R <= brick.y || y - B_BALL_R >= brick.y + brick.h) {
          continue;
        }
        hit = brick;
        break;
      }

      if (hit) {
        const fromAbove = py + B_BALL_R <= hit.y;
        const fromBelow = py - B_BALL_R >= hit.y + hit.h;
        const fromLeft = px + B_BALL_R <= hit.x;
        const fromRight = px - B_BALL_R >= hit.x + hit.w;
        if (fromAbove || fromBelow) {
          vy = -vy;
          y = fromAbove ? hit.y - B_BALL_R : hit.y + hit.h + B_BALL_R;
        } else if (fromLeft || fromRight) {
          vx = -vx;
          x = fromLeft ? hit.x - B_BALL_R : hit.x + hit.w + B_BALL_R;
        } else {
          vy = -vy;
        }

        if (hit.unbreakable) {
          events.push({ type: "brick-hit", brick: hit });
        } else if (hit.hp > 1) {
          const damaged = { ...hit, hp: hit.hp - 1 };
          bricks = bricks.map((brick) => (brick === hit ? damaged : brick));
          events.push({ type: "brick-hit", brick: damaged });
        } else {
          bricks = bricks.filter((brick) => brick !== hit);
          const points = 10 + level + (hit.maxHp - 1) * 5;
          score += points;
          events.push({ type: "brick-break", brick: hit, points });
          if (hit.drop) {
            drops = [
              ...drops,
              {
                id: nextDropId,
                kind: hit.drop,
                x: hit.x + hit.w / 2,
                y: hit.y + hit.h / 2,
                vy: 110,
              },
            ];
            nextDropId += 1;
          }
        }
        if (breakableLeft(bricks) === 0) break;
      }

      if (
        vy > 0 &&
        y + B_BALL_R >= B_PADDLE_Y &&
        y - B_BALL_R <= B_PADDLE_Y + B_PADDLE_H &&
        x + B_BALL_R >= paddle.x &&
        x - B_BALL_R <= paddle.x + paddle.w
      ) {
        const off = Math.max(
          -1,
          Math.min(1, (x - (paddle.x + paddle.w / 2)) / (paddle.w / 2)),
        );
        const angle = off * (Math.PI / 3);
        vx = Math.sin(angle) * speed;
        vy = -Math.cos(angle) * speed;
        y = B_PADDLE_Y - B_BALL_R;
        events.push({ type: "paddle-hit", x, y: B_PADDLE_Y });
      }

      if (y - B_BALL_R > B_H) {
        lost = true;
        break;
      }
    }

    if (!lost) survivors.push({ ...source, x, y, vx, vy });
    if (breakableLeft(bricks) === 0) break;
  }

  if (survivors.length === 0 && breakableLeft(bricks) > 0) {
    lives -= 1;
    launched = false;
    over = lives <= 0;
    drops = [];
    events.push({ type: "life-lost", lives });
  }

  // Capsule rơi và thu bằng paddle; mỗi tick chỉ cập nhật một lần.
  if (launched && breakableLeft(bricks) > 0) {
    const remaining: BreakoutDrop[] = [];
    for (const drop of drops) {
      const moved = { ...drop, y: drop.y + drop.vy * dt };
      const caught =
        moved.y + B_POWERUP_H >= B_PADDLE_Y &&
        moved.y <= B_PADDLE_Y + B_PADDLE_H &&
        moved.x + B_POWERUP_W / 2 >= paddle.x &&
        moved.x - B_POWERUP_W / 2 <= paddle.x + paddle.w;
      if (caught) {
        events.push({ type: "power-up", kind: drop.kind, x: moved.x, y: B_PADDLE_Y });
        if (drop.kind === "wide") {
          wideFor = B_WIDE_SECONDS;
          paddle = {
            ...paddle,
            x: Math.min(paddle.x, B_W - B_PADDLE_W * 1.4),
            w: B_PADDLE_W * 1.4,
          };
        } else if (drop.kind === "slow") {
          if (slowFor <= 0) {
            for (let i = 0; i < survivors.length; i += 1) {
              survivors[i] = {
                ...survivors[i]!,
                vx: survivors[i]!.vx * B_SLOW_FACTOR,
                vy: survivors[i]!.vy * B_SLOW_FACTOR,
              };
            }
          }
          slowFor = B_SLOW_SECONDS;
        } else if (drop.kind === "life") {
          lives += 1;
        } else if (survivors.length > 0) {
          const source = survivors[0]!;
          const split = [
            rotatedBall(source, source.id ?? 0, -Math.PI / 6),
            rotatedBall(source, nextBallId, 0),
            rotatedBall(source, nextBallId + 1, Math.PI / 6),
          ];
          nextBallId += 2;
          survivors.splice(0, 1, ...split);
        }
      } else if (moved.y < B_H + B_POWERUP_H) {
        remaining.push(moved);
      }
    }
    drops = remaining;
  }

  if (breakableLeft(bricks) === 0 && lives > 0) {
    events.push({ type: "level-clear", level });
    drops = [];
    if (state.levelDef) {
      completed = true;
      over = true;
      launched = false;
    } else {
      level += 1;
      bricks = buildBricks(state.seed, level);
      launched = false;
    }
  }

  const next: BreakoutState = {
    ...state,
    ball: survivors[0] ?? state.ball,
    balls: launched && survivors.length > 1 ? survivors : undefined,
    paddle,
    bricks,
    powerUps: drops,
    score,
    lives,
    level,
    launched,
    over,
    completed,
    wideFor,
    slowFor,
    nextBallId,
    nextDropId,
    events,
  };
  if (!launched) return glueBall(next);
  return next;
}
