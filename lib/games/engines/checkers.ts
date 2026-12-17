// checkers.ts — cờ đam quốc tế (10×10) qua package `draughts` (MPL-2.0,
// dep ngoài — không copy code). Engine chỉ giữ FEN → replay deterministic.
//
// seat0 (p1) = Trắng đi trước ('w'), seat1 = Đen.
// Move payload {from, to} — số ô theo chuẩn 1..50 của draughts.

import { Draughts, type DraughtsMove } from "draughts";
import type {
  EngineCtx,
  EngineMove,
  GameEngine,
  GameOutcome,
} from "../types";

export interface CheckersState {
  fen: string;
}

const seatOf = (turn: string): number => (turn === "w" ? 0 : 1);

/** Nước đi hợp lệ từ 1 ô — board highlight đích. Trả [] nếu fen hỏng. */
export function checkersLegalMoves(fen: string, square: number): DraughtsMove[] {
  try {
    return new Draughts(fen).getLegalMoves(square);
  } catch {
    return [];
  }
}

export function checkersEngine(): GameEngine<CheckersState> {
  return {
    init(): CheckersState {
      return { fen: new Draughts().fen() };
    },

    apply(state, move: EngineMove, ctx: EngineCtx): CheckersState {
      if (move.kind !== "move") return state;

      const d = new Draughts(state.fen);
      const seat = ctx.players.indexOf(move.player_id);
      if (seat !== seatOf(d.turn())) throw new Error("chưa tới lượt");

      const p = move.payload as { from?: number; to?: number };
      if (typeof p.from !== "number" || typeof p.to !== "number")
        throw new Error("nước đi không hợp lệ");

      const res = d.move({ from: p.from, to: p.to });
      if (!res) throw new Error("nước đi không hợp lệ");
      return { fen: d.fen() };
    },

    outcome(state, ctx): GameOutcome | null {
      const d = new Draughts(state.fen);
      if (!d.gameOver()) return null;
      // bên tới lượt không còn nước → thua
      const loser = seatOf(d.turn());
      return { winner_id: ctx.players[1 - loser] ?? null, result: "win" };
    },

    turnSeat(state): number | null {
      const d = new Draughts(state.fen);
      return d.gameOver() ? null : seatOf(d.turn());
    },
  };
}
