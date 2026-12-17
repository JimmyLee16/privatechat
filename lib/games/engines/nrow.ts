// nrow.ts — cờ caro / gomoku (N ô thắng trên bàn N×M).
// caro3 = {size:3, win:3}, gomoku = {size:13, win:5}.
// State JSON-serializable → replay qua apply() từng move theo seq.
// Ref luật: tic-tac-toe/gomoku chuẩn — luân phiên, ô trống, N liên tiếp thắng.

import type {
  EngineCtx,
  EngineMove,
  GameEngine,
  GameOutcome,
} from "../types";

export interface NRowState {
  size: number;
  win: number;
  /** -1 trống; 0/1 = seat (0 = p1 đi trước) */
  cells: number[];
  /** seat đang tới lượt */
  turn: number;
  /** cell vừa đánh (highlight + win check từ đây) */
  last: number;
  /** các cell thắng (render line) — null = chưa ai thắng */
  winLine: number[] | null;
  done: boolean;
}

const DIRS = [
  [1, 0],  // →
  [0, 1],  // ↓
  [1, 1],  // ↘
  [1, -1], // ↗
];

export function nrowEngine(opts: { size: number; win: number }): GameEngine<NRowState> {
  const { size, win } = opts;
  const idx = (r: number, c: number) => r * size + c;

  /** Đếm quân liên tiếp theo hướng (dx,dy) cả 2 phía từ cell — trả winLine nếu ≥win. */
  function lineThrough(state: NRowState, cell: number, dx: number, dy: number): number[] | null {
    const seat = state.cells[cell];
    const r0 = Math.floor(cell / size);
    const c0 = cell % size;
    const line = [cell];
    for (const sign of [1, -1]) {
      let r = r0 + dy * sign;
      let c = c0 + dx * sign;
      while (r >= 0 && r < size && c >= 0 && c < size && state.cells[idx(r, c)] === seat) {
        line.push(idx(r, c));
        r += dy * sign;
        c += dx * sign;
      }
    }
    return line.length >= win ? line : null;
  }

  return {
    init(): NRowState {
      return {
        size,
        win,
        cells: new Array(size * size).fill(-1),
        turn: 0,
        last: -1,
        winLine: null,
        done: false,
      };
    },

    apply(state, move: EngineMove, ctx: EngineCtx): NRowState {
      // kind ≠ 'move' (resign/commit/…) — tầng api xử lý, engine bỏ qua giữ log
      if (move.kind !== "move") return state;
      if (state.done) throw new Error("ván đã kết thúc");

      const p = (move.payload as { cell?: number }).cell;
      if (typeof p !== "number" || !Number.isInteger(p) || p < 0 || p >= size * size)
        throw new Error("ô không hợp lệ");

      const seat = ctx.players.indexOf(move.player_id);
      if (seat !== state.turn) throw new Error("chưa tới lượt");
      if (state.cells[p] !== -1) throw new Error("ô đã có quân");

      const cells = state.cells.slice();
      cells[p] = seat;
      const next: NRowState = { ...state, cells, last: p, turn: 1 - state.turn };

      for (const [dx, dy] of DIRS) {
        const line = lineThrough(next, p, dx, dy);
        if (line) {
          next.winLine = line;
          next.done = true;
          break;
        }
      }
      if (!next.winLine && cells.every((c) => c !== -1)) next.done = true; // hoà
      return next;
    },

    outcome(state, ctx): GameOutcome | null {
      if (!state.done) return null;
      if (state.winLine) {
        const seat = state.cells[state.last];
        return { winner_id: ctx.players[seat] ?? null, result: "win" };
      }
      return { winner_id: null, result: "draw" };
    },

    turnSeat(state): number | null {
      return state.done ? null : state.turn;
    },
  };
}
