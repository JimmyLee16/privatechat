// connect4.ts — Xếp 4 (Connect Four): bàn 7×6, thả quân rơi xuống đáy cột,
// 4 quân liên tiếp (ngang/dọc/chéo) thắng. State JSON-serializable → replay.

import type {
  EngineCtx,
  EngineMove,
  GameEngine,
  GameOutcome,
} from "../types";

export const C4_COLS = 7;
export const C4_ROWS = 6;

export interface C4State {
  /** cells[r][c]: -1 trống; 0/1 = seat. r=0 hàng TRÊN cùng. */
  cells: number[];
  turn: number;
  /** cell vừa rơi (idx = r*COLS+c) — win check + animation */
  last: number;
  /** hàng quân mới rơi vào (cho animation drop) */
  lastRow: number;
  lastCol: number;
  winLine: number[] | null;
  done: boolean;
}

const DIRS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

export function connect4Engine(): GameEngine<C4State> {
  const idx = (r: number, c: number) => r * C4_COLS + c;

  function dropRow(cells: number[], col: number): number {
    for (let r = C4_ROWS - 1; r >= 0; r--) {
      if (cells[idx(r, col)] === -1) return r;
    }
    return -1;
  }

  function lineThrough(state: C4State, cell: number, dx: number, dy: number): number[] | null {
    const seat = state.cells[cell];
    const r0 = Math.floor(cell / C4_COLS);
    const c0 = cell % C4_COLS;
    const line = [cell];
    for (const sign of [1, -1]) {
      let r = r0 + dy * sign;
      let c = c0 + dx * sign;
      while (r >= 0 && r < C4_ROWS && c >= 0 && c < C4_COLS && state.cells[idx(r, c)] === seat) {
        line.push(idx(r, c));
        r += dy * sign;
        c += dx * sign;
      }
    }
    return line.length >= 4 ? line : null;
  }

  return {
    init(): C4State {
      return {
        cells: new Array(C4_COLS * C4_ROWS).fill(-1),
        turn: 0,
        last: -1,
        lastRow: -1,
        lastCol: -1,
        winLine: null,
        done: false,
      };
    },

    apply(state, move: EngineMove, ctx: EngineCtx): C4State {
      if (move.kind !== "move") return state;
      if (state.done) throw new Error("ván đã kết thúc");

      const col = (move.payload as { col?: number }).col;
      if (typeof col !== "number" || !Number.isInteger(col) || col < 0 || col >= C4_COLS)
        throw new Error("cột không hợp lệ");

      const seat = ctx.players.indexOf(move.player_id);
      if (seat !== state.turn) throw new Error("chưa tới lượt");

      const row = dropRow(state.cells, col);
      if (row < 0) throw new Error("cột đầy");

      const cells = state.cells.slice();
      cells[idx(row, col)] = seat;
      const next: C4State = {
        ...state,
        cells,
        last: idx(row, col),
        lastRow: row,
        lastCol: col,
        turn: 1 - state.turn,
      };
      for (const [dx, dy] of DIRS) {
        const line = lineThrough(next, next.last, dx, dy);
        if (line) {
          next.winLine = line;
          next.done = true;
          break;
        }
      }
      if (!next.winLine && cells.every((c) => c !== -1)) next.done = true;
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
