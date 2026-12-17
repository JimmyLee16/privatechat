// pong.ts — Bóng bàn solo vs AI: physics thuần, immutable và JSON-serializable.
// Logical field 360×520; tick nhận dt giây và chia sub-step ≤3px. Mọi yếu tố
// ngẫu nhiên (góc phát, hướng, sai số AI) derive từ mulberry32(seed + lượt phát).

import { mulberry32 } from "../seed";

export const P_W = 360;
export const P_H = 520;
export const P_PADDLE_W = 12;
export const P_PADDLE_H = 70;
export const P_PLAYER_X = 18;
export const P_AI_X = P_W - 18 - P_PADDLE_W;
export const P_BALL_R = 6;
export const P_SPEED = 300;
export const P_MAX_SPEED = 560;
export const P_SPEED_FACTOR = 1.04;
export const P_AI_SPEED = 245;
export const P_AI_ERROR = 38;

export type PongSide = "player" | "ai";

/** Dạng structural của LevelDef để engine không phụ thuộc module UI/progress. */
export interface PongLevelDefinition {
  params?: Record<string, number | string | boolean>;
}

export interface PongLevelConfig {
  aiReactionMs: number;
  aiMaxSpeed: number;
  aiErrorPx: number;
  ballSpeed: number;
  target: number;
  theme: 0 | 1 | 2;
}

export type PongEvent =
  | {
      type: "paddleHit";
      side: PongSide;
      x: number;
      y: number;
      speed: number;
    }
  | { type: "wallHit"; x: number; y: number }
  | {
      type: "score";
      side: PongSide;
      x: number;
      y: number;
      playerScore: number;
      aiScore: number;
    };

export interface PongBall {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface PongPaddle {
  /** Tâm paddle theo trục y. */
  y: number;
  w: number;
  h: number;
}

export interface PongState {
  seed: number;
  ball: PongBall;
  player: PongPaddle;
  ai: PongPaddle;
  /** Lệch tâm khi AI ngắm bóng — seeded mỗi lượt phát để AI không hoàn hảo. */
  aiError: number;
  /** Điểm phong cách arcade cũ: đỡ bóng +1, AI hỏng +5. */
  score: number;
  over: boolean;
  started: boolean;
  launches: number;
  /** Số lần AI để bóng vượt qua mép phải. */
  rally: number;
  /** null = chế độ arcade legacy; có config = đấu theo màn tới target. */
  level: PongLevelConfig | null;
  playerScore: number;
  aiScore: number;
  winner: PongSide | null;
  /** Mục tiêu đã chốt ở lần AI "nhìn" gần nhất. */
  aiAimY: number;
  /** Seconds until the next AI target refresh. */
  aiReactionLeft: number;
  /** FX trong frame vừa tick; view đọc rồi thay bằng danh sách frame kế. */
  events: PongEvent[];
}

interface PongServe {
  vx: number;
  vy: number;
  aiError: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

function clampPaddleY(y: number, h: number): number {
  return clamp(y, h / 2, P_H - h / 2);
}

function paramNumber(
  params: Record<string, number | string | boolean>,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = Number(params[key] ?? fallback);
  return clamp(Number.isFinite(value) ? value : fallback, min, max);
}

function readLevel(def: PongLevelDefinition | undefined): PongLevelConfig | null {
  if (!def) return null;
  const params = def.params ?? {};
  const rawTheme = Math.floor(paramNumber(params, "theme", 0, 0, 2));
  return {
    aiReactionMs: paramNumber(params, "aiReactionMs", 180, 20, 2_000),
    aiMaxSpeed: paramNumber(params, "aiMaxSpeed", P_AI_SPEED, 40, 1_000),
    aiErrorPx: paramNumber(params, "aiErrorPx", P_AI_ERROR, 0, 160),
    ballSpeed: paramNumber(params, "ballSpeed", P_SPEED, 120, 900),
    target: Math.floor(paramNumber(params, "target", 5, 1, 99)),
    theme: rawTheme as 0 | 1 | 2,
  };
}

/** Góc ±45° quanh trục ngang, hướng trái/phải và lỗi AI đều deterministic. */
function seededServe(
  seed: number,
  index: number,
  speed = P_SPEED,
  errorPx = P_AI_ERROR,
): PongServe {
  const rnd = mulberry32((seed ^ ((index + 1) * 0x6d2b79f5)) >>> 0);
  const direction = rnd() < 0.5 ? -1 : 1;
  const angle = (rnd() * 2 - 1) * (Math.PI / 4);
  return {
    vx: direction * Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    aiError: (rnd() * 2 - 1) * errorPx,
  };
}

function centeredBall(serve: PongServe): PongBall {
  return { x: P_W / 2, y: P_H / 2, vx: serve.vx, vy: serve.vy };
}

/** Không truyền def giữ nguyên arcade legacy; truyền LevelDef bật đấu theo màn. */
export function newPong(seed: number, def?: PongLevelDefinition): PongState {
  const level = readLevel(def);
  const serve = seededServe(
    seed,
    0,
    level?.ballSpeed ?? P_SPEED,
    level?.aiErrorPx ?? P_AI_ERROR,
  );
  return {
    seed,
    ball: centeredBall(serve),
    player: { y: P_H / 2, w: P_PADDLE_W, h: P_PADDLE_H },
    ai: { y: P_H / 2, w: P_PADDLE_W, h: P_PADDLE_H },
    aiError: serve.aiError,
    score: 0,
    over: false,
    started: false,
    launches: 0,
    rally: 0,
    level,
    playerScore: 0,
    aiScore: 0,
    winner: null,
    aiAimY: P_H / 2,
    aiReactionLeft: level ? level.aiReactionMs / 1000 : 0,
    events: [],
  };
}

/** Đặt tâm paddle player theo y logic; clamp toàn paddle trong field. */
export function setPaddleY(state: PongState, y: number): PongState {
  if (state.over) return state;
  const py = clampPaddleY(y, state.player.h);
  if (py === state.player.y) return state;
  return { ...state, player: { ...state.player, y: py } };
}

/** Phát bóng từ giữa. Cùng seed + cùng lượt phát → cùng vận tốc và lỗi AI. */
export function launchPong(state: PongState): PongState {
  if (state.over || state.started) return state;
  const serve = seededServe(
    state.seed,
    state.launches,
    state.level?.ballSpeed ?? P_SPEED,
    state.level?.aiErrorPx ?? P_AI_ERROR,
  );
  return {
    ...state,
    ball: { ...state.ball, vx: serve.vx, vy: serve.vy },
    aiError: serve.aiError,
    aiAimY: P_H / 2,
    aiReactionLeft: state.level ? state.level.aiReactionMs / 1000 : 0,
    events: [],
    started: true,
    launches: state.launches + 1,
  };
}

/** Bật khỏi paddle dọc: hướng mới theo offset chạm, tốc +4% và có cap. */
function bounce(
  vx: number,
  vy: number,
  y: number,
  paddle: PongPaddle,
  direction: -1 | 1,
): { vx: number; vy: number } {
  const offset = clamp((y - paddle.y) / (paddle.h / 2), -1, 1);
  const angle = offset * (Math.PI / 3); // mép ±60° quanh trục ngang
  const speed = Math.min(P_MAX_SPEED, Math.hypot(vx, vy) * P_SPEED_FACTOR);
  return {
    vx: direction * Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
  };
}

/**
 * Một bước physics dt giây. Legacy giữ nguyên luật điểm arcade. Ở chế độ màn,
 * mỗi lần bóng ra biên là một điểm đối đầu; bên đạt target trước sẽ thắng.
 * AI theo màn chỉ cập nhật mục tiêu sau reaction delay và có speed/error riêng.
 */
export function tickPong(state: PongState, dt: number): PongState {
  if (state.over || !state.started || dt <= 0) return state;
  dt = Math.min(dt, 0.05); // chống spike sau khi resume tab

  const level = state.level ?? null;
  let { x, y, vx, vy } = state.ball;
  let aiY = clampPaddleY(state.ai.y, state.ai.h);
  let aiError = state.aiError;
  let aiAimY = state.aiAimY ?? P_H / 2;
  let aiReactionLeft = state.aiReactionLeft ?? 0;
  let score = state.score;
  let rally = state.rally;
  let launches = state.launches;
  let playerScore = state.playerScore ?? 0;
  let aiScore = state.aiScore ?? 0;
  let winner = state.winner ?? null;
  let over = false;
  const events: PongEvent[] = [];

  const maxV = Math.max(Math.abs(vx), Math.abs(vy));
  const steps = Math.max(1, Math.ceil((maxV * dt) / 3));
  const sdt = dt / steps;
  const playerRight = P_PLAYER_X + state.player.w;

  for (let i = 0; i < steps; i++) {
    if (level) {
      aiReactionLeft -= sdt;
      if (aiReactionLeft <= 0) {
        aiAimY = clampPaddleY(
          vx > 0 ? y + aiError : P_H / 2 + aiError * 0.25,
          state.ai.h,
        );
        aiReactionLeft = level.aiReactionMs / 1000;
      }
      const delta = aiAimY - aiY;
      aiY += clamp(
        delta,
        -level.aiMaxSpeed * sdt,
        level.aiMaxSpeed * sdt,
      );
    } else {
      // AI legacy: đuổi liên tục khi bóng tới, lùi về giữa khi bóng đi xa.
      const target = vx > 0 ? y + aiError : P_H / 2 + aiError * 0.25;
      const delta = target - aiY;
      aiY += clamp(delta, -P_AI_SPEED * sdt, P_AI_SPEED * sdt);
    }
    aiY = clampPaddleY(aiY, state.ai.h);

    const px = x;
    x += vx * sdt;
    y += vy * sdt;

    // Trần/đáy chỉ đổi vy và clamp y; không thay đổi x.
    if (y < P_BALL_R) {
      y = P_BALL_R;
      vy = -vy;
      events.push({ type: "wallHit", x: clamp(x, 0, P_W), y });
    } else if (y > P_H - P_BALL_R) {
      y = P_H - P_BALL_R;
      vy = -vy;
      events.push({ type: "wallHit", x: clamp(x, 0, P_W), y });
    }

    const overlapsPlayer =
      y + P_BALL_R >= state.player.y - state.player.h / 2 &&
      y - P_BALL_R <= state.player.y + state.player.h / 2;
    if (
      vx < 0 &&
      px - P_BALL_R >= playerRight &&
      x - P_BALL_R <= playerRight &&
      overlapsPlayer
    ) {
      const hit = bounce(vx, vy, y, state.player, 1);
      vx = hit.vx;
      vy = hit.vy;
      x = playerRight + P_BALL_R;
      score += 1;
      events.push({
        type: "paddleHit",
        side: "player",
        x: playerRight,
        y,
        speed: Math.hypot(vx, vy),
      });
    }

    const overlapsAi =
      y + P_BALL_R >= aiY - state.ai.h / 2 &&
      y - P_BALL_R <= aiY + state.ai.h / 2;
    if (
      vx > 0 &&
      px + P_BALL_R <= P_AI_X &&
      x + P_BALL_R >= P_AI_X &&
      overlapsAi
    ) {
      const hit = bounce(vx, vy, y, { ...state.ai, y: aiY }, -1);
      vx = hit.vx;
      vy = hit.vy;
      x = P_AI_X - P_BALL_R;
      events.push({
        type: "paddleHit",
        side: "ai",
        x: P_AI_X,
        y,
        speed: Math.hypot(vx, vy),
      });
    }

    if (x + P_BALL_R < 0) {
      aiScore += 1;
      events.push({
        type: "score",
        side: "ai",
        x: 0,
        y: clamp(y, 30, P_H - 30),
        playerScore,
        aiScore,
      });
      if (!level || aiScore >= level.target) {
        over = true;
        if (level) winner = "ai";
        break;
      }
      const serve = seededServe(
        state.seed,
        launches,
        level.ballSpeed,
        level.aiErrorPx,
      );
      x = P_W / 2;
      y = P_H / 2;
      vx = serve.vx;
      vy = serve.vy;
      aiError = serve.aiError;
      aiAimY = P_H / 2;
      aiReactionLeft = level.aiReactionMs / 1000;
      launches += 1;
      break;
    }
    if (x - P_BALL_R > P_W) {
      playerScore += 1;
      rally += 1;
      score += 5;
      events.push({
        type: "score",
        side: "player",
        x: P_W,
        y: clamp(y, 30, P_H - 30),
        playerScore,
        aiScore,
      });
      if (level && playerScore >= level.target) {
        over = true;
        winner = "player";
        break;
      }
      const serve = seededServe(
        state.seed,
        launches,
        level?.ballSpeed ?? P_SPEED,
        level?.aiErrorPx ?? P_AI_ERROR,
      );
      x = P_W / 2;
      y = P_H / 2;
      vx = serve.vx;
      vy = serve.vy;
      aiError = serve.aiError;
      aiAimY = P_H / 2;
      aiReactionLeft = level ? level.aiReactionMs / 1000 : 0;
      launches += 1;
      break;
    }
  }

  return {
    ...state,
    ball: { x, y, vx, vy },
    ai: { ...state.ai, y: aiY },
    aiError,
    aiAimY,
    aiReactionLeft,
    score,
    rally,
    launches,
    playerScore,
    aiScore,
    winner,
    over,
    events,
  };
}
