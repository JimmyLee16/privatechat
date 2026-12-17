// mathrace.ts — toán nhanh ASYNC (không lượt): cả 2 tự làm bộ câu hỏi
// seeded (lib/games/seed.mathQuestions), mỗi người gửi ĐÚNG 1 move
// kind='done' {correct, ms} khi xong.
//
// Thắng: nhiều câu đúng hơn → nhanh hơn (ms nhỏ) → hoà nếu y hệt.

import type {
  EngineCtx,
  EngineMove,
  GameEngine,
  GameOutcome,
} from "../types";

export interface MathResult {
  correct: number;
  ms: number;
}

export interface MathRaceState {
  results: [MathResult | null, MathResult | null];
  done: boolean;
}

export const MATH_COUNT = 10;

export function mathraceEngine(): GameEngine<MathRaceState> {
  return {
    init(): MathRaceState {
      return { results: [null, null], done: false };
    },

    apply(state, move: EngineMove, ctx: EngineCtx): MathRaceState {
      if (move.kind !== "done") return state;

      const seat = ctx.players.indexOf(move.player_id);
      if (seat < 0) throw new Error("không phải người chơi");
      if (state.results[seat]) throw new Error("đã nộp bài");

      const p = move.payload as { correct?: number; ms?: number };
      if (
        typeof p.correct !== "number" ||
        p.correct < 0 ||
        p.correct > MATH_COUNT ||
        typeof p.ms !== "number" ||
        p.ms < 0
      )
        throw new Error("kết quả không hợp lệ");

      const results: [MathResult | null, MathResult | null] = [
        state.results[0],
        state.results[1],
      ];
      results[seat] = { correct: p.correct, ms: p.ms };
      const done = results[0] !== null && results[1] !== null;
      return { results, done };
    },

    outcome(state, ctx): GameOutcome | null {
      if (!state.done) return null;
      const [a, b] = state.results as [MathResult, MathResult];
      if (a.correct === b.correct && a.ms === b.ms)
        return { winner_id: null, result: "draw" };
      const winnerSeat =
        a.correct !== b.correct
          ? a.correct > b.correct
            ? 0
            : 1
          : a.ms < b.ms
            ? 0
            : 1;
      return { winner_id: ctx.players[winnerSeat] ?? null, result: "win" };
    },

    // async game — không có lượt
    turnSeat: () => null,
  };
}
