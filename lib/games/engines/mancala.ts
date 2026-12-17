// mancala.ts — Ô ăn quan (luật VN phổ thông, kid-friendly).
//
// Bàn: 12 ô theo vòng — [0..4] dân seat0, 5 = quan-phải seat0,
// [6..10] dân seat1, 11 = quan-phải seat1. Mỗi ô dân khởi đầu 5 quân,
// mỗi ô quan khởi đầu 1 quan (đáng 5 điểm khi bị ăn).
//
// Nước đi {pit, dir}: nhặt hết quân ô `pit` bên mình, rải từng viên theo
// chiều dir (+1 vòng lên index, −1 xuống). Sau viên cuối:
//   • ô kế có quân → nhặt hết rải tiếp (quan cũng là 1 viên, rải cuối)
//   • ô kế trống → ô kế nữa có quân → ĂN hết, rồi lặp: cứ "trống → có quân"
//     là ăn tiếp chuỗi; trống→trống hoặc có quân liền → dừng.
// Hết quân bên mình tới lượt → "rải quân giả": tự đặt 1 quân/ô, trừ 5 điểm.
// Ván hết khi CẢ 2 quan bị ăn → dân còn lại bên nào về bên đó. Điểm =
// quân ăn được + quan×5 + dân tàn. Cao hơn thắng, bằng → hoà.

import type {
  EngineCtx,
  EngineMove,
  GameEngine,
  GameOutcome,
} from "../types";

export interface MancalaState {
  /** số viên dân mỗi ô (quan KHÔNG nằm trong count — quan nằm ở quans) */
  stones: number[];
  /** các ô đang giữ quan (tối đa 2, ban đầu [5,11]) — quan = viên riêng,
   *  bị ăn thì biến mất, được rải thì di chuyển theo tay */
  quans: number[];
  /** điểm đã ăn của mỗi seat (dân=1, quan=5) */
  captured: [number, number];
  turn: number;
  done: boolean;
}

const PITS: [number, number][] = [
  [0, 4], // seat0: 0..4
  [6, 10], // seat1: 6..10
];

const next = (i: number, dir: number) => (i + dir + 12) % 12;

export function mancalaEngine(): GameEngine<MancalaState> {
  return {
    init(): MancalaState {
      const stones = new Array(12).fill(5);
      stones[5] = 0; // ô quan chỉ có quan, không có dân
      stones[11] = 0;
      return { stones, quans: [5, 11], captured: [0, 0], turn: 0, done: false };
    },

    apply(state, move: EngineMove, ctx: EngineCtx): MancalaState {
      if (move.kind !== "move") return state;
      if (state.done) throw new Error("ván đã kết thúc");

      const seat = ctx.players.indexOf(move.player_id);
      if (seat !== state.turn) throw new Error("chưa tới lượt");

      const p = move.payload as { pit?: number; dir?: number };
      const [lo, hi] = PITS[seat];
      if (
        typeof p.pit !== "number" ||
        p.pit < lo ||
        p.pit > hi ||
        (p.dir !== 1 && p.dir !== -1)
      )
        throw new Error("nước đi không hợp lệ");
      if (state.stones[p.pit] === 0) throw new Error("ô trống");

      const stones = state.stones.slice();
      let quans = state.quans.slice();
      const captured: [number, number] = [state.captured[0], state.captured[1]];
      const dir = p.dir;

      let hand = stones[p.pit];
      stones[p.pit] = 0;
      let handQuan = false;
      let pos = p.pit;

      for (;;) {
        // rải từng viên — quan (nếu đang cầm) rơi viên cuối cùng
        while (hand > 0) {
          pos = next(pos, dir);
          stones[pos]++;
          hand--;
          if (handQuan && hand === 0) quans.push(pos);
        }
        handQuan = false;

        const n1 = next(pos, dir);
        if (stones[n1] > 0 || quans.includes(n1)) {
          // nhặt hết ô kế rải tiếp (gồm cả quan nếu có)
          hand = stones[n1];
          stones[n1] = 0;
          if (quans.includes(n1)) {
            hand++;
            handQuan = true;
            quans = quans.filter((q) => q !== n1);
          }
          pos = n1;
          continue;
        }
        // n1 trống → chuỗi ăn: trống→(có quân) ăn, lặp tiếp trống kế
        let gap = n1;
        for (;;) {
          const target = next(gap, dir);
          if (stones[target] === 0 && !quans.includes(target)) break;
          captured[seat] += stones[target] + (quans.includes(target) ? 5 : 0);
          stones[target] = 0;
          quans = quans.filter((q) => q !== target);
          const after = next(target, dir);
          if (stones[after] !== 0 || quans.includes(after)) break;
          gap = after;
        }
        break;
      }

      const turn = 1 - state.turn;
      const done = quans.length === 0;
      if (done) {
        // dân tàn về chủ — ô quan (5/11) bỏ qua
        for (let s = 0; s < 2; s++) {
          const [a, b] = PITS[s];
          for (let i = a; i <= b; i++) captured[s] += stones[i];
        }
      } else {
        // rải quân giả: bên sắp đi hết quân → tự đặt 1/ô, −5 điểm
        const [a, b] = PITS[turn];
        let empty = true;
        for (let i = a; i <= b; i++) if (stones[i] > 0) empty = false;
        if (empty) {
          for (let i = a; i <= b; i++) stones[i] = 1;
          captured[turn] -= 5;
        }
      }

      return { stones, quans, captured, turn, done };
    },

    outcome(state, ctx): GameOutcome | null {
      if (!state.done) return null;
      const [a, b] = state.captured;
      if (a === b) return { winner_id: null, result: "draw" };
      return { winner_id: ctx.players[a > b ? 0 : 1] ?? null, result: "win" };
    },

    turnSeat(state): number | null {
      return state.done ? null : state.turn;
    },
  };
}
