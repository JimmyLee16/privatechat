// memory.ts — trí nhớ lật thẻ 4×4 (8 cặp thú — assets Kenney Animal Pack CC0,
// public/games/animals/{face}.png).
// Deck sinh từ ctx.seed → 2 máy giống hệt nhau.
//
// Luật: lật 1 thẻ/lần. Cặp đầu tiên lật sai → úp lại KHI seat tiếp theo lật
// thẻ đầu của mình (flipped luôn hiển thị cho peer tới khi move kế). Trùng
// cặp → +1 điểm, giữ lượt. Hết cặp → điểm cao thắng, bằng → hoà.

import type {
  EngineCtx,
  EngineMove,
  GameEngine,
  GameOutcome,
} from "../types";
import { mulberry32, shuffled } from "../seed";

// Faces = tên thú (file public/games/animals/{face}.png — Kenney CC0).
// W6 (2026-10-01): key đổi từ emoji sang tên file. Ván CŨ đang active có
// deck emoji cũ → MemoryBoard fallback render emoji text; logic so khớp
// string trong state cũ không đổi (deck[a] === deck[b] vẫn đúng).
const FACES = [
  "elephant",
  "giraffe",
  "hippo",
  "monkey",
  "panda",
  "parrot",
  "penguin",
  "rabbit",
] as const;
const CELLS = 16;

export interface MemoryState {
  /** emoji mỗi ô — seeded, giống nhau 2 máy */
  deck: string[];
  /** -1 chưa lật xong cặp; seat sở hữu cặp đã khớp */
  owner: number[];
  /** index ô đang ngửa chưa resolve (0..2) */
  flipped: number[];
  scores: [number, number];
  turn: number;
  done: boolean;
}

export function memoryEngine(): GameEngine<MemoryState> {
  return {
    init(ctx): MemoryState {
      const rnd = mulberry32(ctx.seed ?? 1);
      const pairs = shuffled(FACES, rnd).slice(0, 8);
      return {
        deck: shuffled([...pairs, ...pairs], rnd),
        owner: new Array(CELLS).fill(-1),
        flipped: [],
        scores: [0, 0],
        turn: 0,
        done: false,
      };
    },

    apply(state, move: EngineMove, ctx: EngineCtx): MemoryState {
      if (move.kind !== "move") return state;
      if (state.done) throw new Error("ván đã kết thúc");

      const seat = ctx.players.indexOf(move.player_id);
      if (seat !== state.turn) throw new Error("chưa tới lượt");

      const cell = (move.payload as { cell?: number }).cell;
      if (typeof cell !== "number" || !Number.isInteger(cell) || cell < 0 || cell >= CELLS)
        throw new Error("ô không hợp lệ");
      if (state.owner[cell] !== -1) throw new Error("thẻ đã khớp");
      if (state.flipped.includes(cell)) throw new Error("thẻ đang ngửa");

      // pair lật sai của lượt trước úp lại ngay khi có flip mới
      const flipped = state.flipped.length === 2 ? [] : state.flipped.slice();
      flipped.push(cell);

      if (flipped.length < 2) return { ...state, flipped };

      const [a, b] = flipped;
      if (state.deck[a] === state.deck[b]) {
        const owner = state.owner.slice();
        owner[a] = owner[b] = seat;
        const scores: [number, number] = [state.scores[0], state.scores[1]];
        scores[seat]++;
        const done = owner.every((o) => o !== -1);
        return { ...state, owner, flipped: [], scores, done };
      }
      // trật — giữ ngửa cho peer thấy, đổi lượt
      return { ...state, flipped, turn: 1 - state.turn };
    },

    outcome(state, ctx): GameOutcome | null {
      if (!state.done) return null;
      const [a, b] = state.scores;
      if (a === b) return { winner_id: null, result: "draw" };
      return {
        winner_id: ctx.players[a > b ? 0 : 1] ?? null,
        result: "win",
      };
    },

    turnSeat(state): number | null {
      return state.done ? null : state.turn;
    },
  };
}
