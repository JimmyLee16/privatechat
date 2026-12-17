// quiz.ts — Quiz tri thức ASYNC (không lượt): 2 máy cùng bộ câu seeded
// (pickQuiz(seed)), mỗi người gửi 1 move kind='done' {correct, ms}.
// Y hệt contract mathrace — thắng: đúng nhiều hơn → nhanh hơn → hoà.

import type {
  EngineCtx,
  EngineMove,
  GameEngine,
  GameOutcome,
} from "../types";
import { QUIZ_COUNT } from "../quiz-bank";

export interface QuizResult {
  correct: number;
  ms: number;
}

export interface QuizState {
  results: [QuizResult | null, QuizResult | null];
  done: boolean;
}

export function quizEngine(): GameEngine<QuizState> {
  return {
    init(): QuizState {
      return { results: [null, null], done: false };
    },

    apply(state, move: EngineMove, ctx: EngineCtx): QuizState {
      if (move.kind !== "done") return state;
      const seat = ctx.players.indexOf(move.player_id);
      if (seat < 0) throw new Error("không phải người chơi");
      if (state.results[seat]) throw new Error("đã nộp bài");

      const p = move.payload as { correct?: number; ms?: number };
      if (
        typeof p.correct !== "number" ||
        p.correct < 0 ||
        p.correct > QUIZ_COUNT ||
        typeof p.ms !== "number" ||
        p.ms < 0
      )
        throw new Error("kết quả không hợp lệ");

      const results: [QuizResult | null, QuizResult | null] = [
        state.results[0],
        state.results[1],
      ];
      results[seat] = { correct: p.correct, ms: p.ms };
      return { results, done: results[0] !== null && results[1] !== null };
    },

    outcome(state, ctx): GameOutcome | null {
      if (!state.done) return null;
      const [a, b] = state.results as [QuizResult, QuizResult];
      if (a.correct === b.correct && a.ms === b.ms)
        return { winner_id: null, result: "draw" };
      const winnerSeat =
        a.correct !== b.correct ? (a.correct > b.correct ? 0 : 1)
          : a.ms < b.ms ? 0 : 1;
      return { winner_id: ctx.players[winnerSeat] ?? null, result: "win" };
    },

    turnSeat: () => null, // async — không lượt
  };
}
