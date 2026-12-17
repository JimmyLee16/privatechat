// simon.ts — Simon nhớ màu: 4 pad (0..3), chuỗi dài dần mỗi vòng.
// Pure logic — component lo hiển thị/timing/audio. Score = số vòng hoàn
// thành. newSimon(seed) giữ nguyên classic vô hạn; truyền LevelDef để bật
// mục tiêu, tốc độ nền và chế độ lặp lại ngược.

import { mulberry32 } from "../seed";

export const SIMON_PADS = 4;
export const SIMON_DEFAULT_PLAYBACK_MS = 450;
export const SIMON_MIN_PLAYBACK_MS = 150;

export type SimonMode = "classic" | "reverse";

/** Dạng structural của LevelDef, giữ engine độc lập UI/progress. */
export interface SimonLevelDefinition {
  params?: Record<string, number | string | boolean>;
}

export interface SimonGame {
  seq: number[];
  /** vị trí input hiện tại khi user lặp lại */
  inputPos: number;
  phase: "show" | "input" | "over";
  /** Các field level là optional để state classic cũ tương thích nguyên vẹn. */
  mode?: SimonMode;
  goalRounds?: number;
  playbackMs?: number;
  completed?: boolean;
}

function positiveParam(
  def: SimonLevelDefinition | undefined,
  key: string,
): number | undefined {
  const value = Number(def?.params?.[key]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/** def là optional: không truyền def giữ đúng state/signature classic cũ. */
export function newSimon(
  seed: number,
  def?: SimonLevelDefinition,
): { game: SimonGame; rnd: () => number } {
  const rnd = mulberry32(seed);
  const game: SimonGame = { seq: [], inputPos: 0, phase: "show" };
  if (!def) return { game, rnd };

  const rawGoal = positiveParam(def, "goalRounds");
  const goalRounds = rawGoal === undefined ? undefined : Math.max(1, Math.floor(rawGoal));
  const rawPlayback = positiveParam(def, "playbackMs");
  const playbackMs =
    rawPlayback === undefined
      ? undefined
      : Math.min(5_000, Math.max(SIMON_MIN_PLAYBACK_MS, Math.round(rawPlayback)));
  return {
    game: {
      ...game,
      mode: def.params?.mode === "reverse" ? "reverse" : "classic",
      ...(goalRounds === undefined ? {} : { goalRounds }),
      ...(playbackMs === undefined ? {} : { playbackMs }),
      completed: false,
    },
    rnd,
  };
}

/** Thêm 1 bước ngẫu nhiên vào chuỗi → phase 'show'. */
export function simonAdd(g: SimonGame, rnd: () => number): SimonGame {
  if (g.completed) return g;
  return {
    ...g,
    seq: [...g.seq, Math.floor(rnd() * SIMON_PADS)],
    inputPos: 0,
    phase: "show",
  };
}

/** Pad cần bấm tại inputPos; reverse đọc chuỗi từ cuối về đầu. */
export function simonExpectedPad(g: SimonGame): number | undefined {
  const index =
    g.mode === "reverse" ? g.seq.length - 1 - g.inputPos : g.inputPos;
  return g.seq[index];
}

/** Tốc độ phát lại tăng nhẹ sau mỗi vòng, có sàn để vẫn đọc được chuỗi. */
export function simonPlaybackMs(g: SimonGame): number {
  const base = g.playbackMs ?? SIMON_DEFAULT_PLAYBACK_MS;
  const round = Math.max(1, g.seq.length);
  return Math.max(
    SIMON_MIN_PLAYBACK_MS,
    Math.round(base * Math.pow(0.94, round - 1)),
  );
}

/** User bấm pad trong phase 'input'. Trả state mới (gameover → phase 'over',
 * hết chuỗi → caller gọi simonAdd cho vòng sau). Đạt goalRounds → completed. */
export function simonInput(
  g: SimonGame,
  pad: number,
): { game: SimonGame; ok: boolean; roundClear: boolean } {
  if (g.phase !== "input") return { game: g, ok: false, roundClear: false };
  if (simonExpectedPad(g) !== pad)
    return { game: { ...g, phase: "over" }, ok: false, roundClear: false };
  const inputPos = g.inputPos + 1;
  const roundClear = inputPos >= g.seq.length;
  const completed =
    roundClear && g.goalRounds !== undefined && g.seq.length >= g.goalRounds;
  return {
    game: completed
      ? { ...g, inputPos, phase: "over", completed: true }
      : { ...g, inputPos },
    ok: true,
    roundClear,
  };
}
