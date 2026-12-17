// battleship.ts — bắn tàu 10×10, hạm đội [5,4,3,3,2] = 17 ô.
//
// Ẩn thông tin: layout KHÔNG lên move — commit hash lúc setup, chỉ 'reveal'
// {layout, nonce} khi ván kết thúc để verify. Trong battle, đối thủ trả
// 'report' {hit} cho mỗi 'fire' — honest-report; kết quả THẬT do engine
// recount lại từ 2 layout đã reveal (report gian lận không đổi được
// outcome — chỉ làm UI hiển thị sai trong lúc chơi).
//
// Lượt bắn: seat0 fire → seat1 report → seat1 fire → seat0 report → seat0
// fire… (xen kẽ). 17 hit reported → phase 'reveal' → đủ 2 reveal → done.

import type {
  EngineCtx,
  EngineMove,
  GameEngine,
  GameOutcome,
} from "../types";
import { commitOf } from "../secrets";

export const BS_SIZE = 10;
export const BS_CELLS = 100;
export const BS_FLEET = [5, 4, 3, 3, 2] as const;
export const BS_TOTAL = BS_FLEET.reduce((a, b) => a + b, 0); // 17

export interface Shot {
  /** seat người bắn */
  seat: number;
  cell: number;
  /** null = chờ report; true/false = đối thủ trả lời */
  hit: boolean | null;
}

export interface BattleshipState {
  phase: "commit" | "battle" | "reveal" | "done";
  commits: [string | null, string | null];
  /** seat đang được đợi hành động (battle) */
  awaitSeat: number;
  awaitKind: "fire" | "report";
  shots: Shot[];
  /** reported hits per shooter seat — 17 → phase reveal */
  hits: [number, number];
  /** layout đã reveal (17 ô) theo seat — null tới khi reveal */
  reveals: [number[] | null, number[] | null];
  done: boolean;
}

/**
 * 17 ô phải phân hoạch được thành đúng [5,4,3,3,2] tàu thẳng, liền ô và
 * không chồng nhau. Backtracking tối đa 17 ô/5 tàu — vẫn thuần sync cho replay.
 */
export function isValidBattleshipLayout(l: unknown): l is number[] {
  if (
    !Array.isArray(l) ||
    l.length !== BS_TOTAL ||
    !l.every((c) => Number.isInteger(c) && c >= 0 && c < BS_CELLS) ||
    new Set(l).size !== BS_TOTAL
  ) {
    return false;
  }

  const cells = [...l].sort((a, b) => a - b);
  const available = new Set(cells);
  const used = new Set<number>();
  const place = (sizes: number[]): boolean => {
    if (sizes.length === 0) return used.size === BS_TOTAL;
    const start = cells.find((cell) => !used.has(cell));
    if (start === undefined) return false;

    for (const size of [...new Set(sizes)]) {
      for (const step of [1, BS_SIZE]) {
        if (step === 1 && start % BS_SIZE > BS_SIZE - size) continue;
        const ship = Array.from({ length: size }, (_, i) => start + i * step);
        if (ship[ship.length - 1] >= BS_CELLS) continue;
        if (!ship.every((cell) => available.has(cell) && !used.has(cell))) {
          continue;
        }
        for (const cell of ship) used.add(cell);
        const next = sizes.slice();
        next.splice(next.indexOf(size), 1);
        if (place(next)) return true;
        for (const cell of ship) used.delete(cell);
      }
    }
    return false;
  };

  return place([...BS_FLEET]);
}

export function battleshipEngine(): GameEngine<BattleshipState> {
  return {
    init(): BattleshipState {
      return {
        phase: "commit",
        commits: [null, null],
        awaitSeat: 0,
        awaitKind: "fire",
        shots: [],
        hits: [0, 0],
        reveals: [null, null],
        done: false,
      };
    },

    apply(state, move: EngineMove, ctx: EngineCtx): BattleshipState {
      const seat = ctx.players.indexOf(move.player_id);
      if (seat < 0) throw new Error("không phải người chơi");
      if (state.done) throw new Error("ván đã kết thúc");

      switch (move.kind) {
        case "commit": {
          if (state.phase !== "commit") throw new Error("hết phase setup");
          const hash = (move.payload as { hash?: string }).hash;
          if (typeof hash !== "string" || hash.length < 16)
            throw new Error("commit không hợp lệ");
          if (state.commits[seat]) throw new Error("đã commit");
          const commits = state.commits.slice() as typeof state.commits;
          commits[seat] = hash;
          const both = commits[0] !== null && commits[1] !== null;
          return { ...state, commits, phase: both ? "battle" : "commit" };
        }

        case "move": // fire
          if (state.phase !== "battle") throw new Error("chưa vào trận");
          if (state.awaitKind !== "fire" || seat !== state.awaitSeat)
            throw new Error("chưa tới lượt bắn");
          {
            const cell = (move.payload as { cell?: number }).cell;
            if (
              typeof cell !== "number" ||
              !Number.isInteger(cell) ||
              cell < 0 ||
              cell >= BS_CELLS
            )
              throw new Error("ô không hợp lệ");
            if (state.shots.some((s) => s.seat === seat && s.cell === cell))
              throw new Error("ô đã bắn");
            return {
              ...state,
              shots: [...state.shots, { seat, cell, hit: null }],
              awaitKind: "report",
              awaitSeat: 1 - seat,
            };
          }

        case "setup": { // report — tái dùng kind 'setup' cho "trả lời tàu"
          if (state.phase !== "battle") throw new Error("không trong trận");
          if (state.awaitKind !== "report" || seat !== state.awaitSeat)
            throw new Error("chưa tới lượt trả lời");
          const hit = (move.payload as { hit?: boolean }).hit;
          if (typeof hit !== "boolean") throw new Error("report không hợp lệ");
          const shots = state.shots.slice();
          const last = shots[shots.length - 1];
          if (!last || last.hit !== null) throw new Error("không có phát bắn chờ");
          shots[shots.length - 1] = { ...last, hit };
          const hits: [number, number] = [state.hits[0], state.hits[1]];
          if (hit) hits[last.seat]++;
          if (hits[last.seat] >= BS_TOTAL)
            return { ...state, shots, hits, phase: "reveal" };
          // người vừa report bắn tiếp (xen kẽ)
          return {
            ...state,
            shots,
            hits,
            awaitKind: "fire",
            awaitSeat: seat,
          };
        }

        case "reveal": {
          if (state.phase !== "reveal") throw new Error("chưa tới phase reveal");
          if (state.reveals[seat]) throw new Error("đã reveal");
          const p = move.payload as { layout?: number[]; nonce?: string };
          if (!isValidBattleshipLayout(p.layout) || typeof p.nonce !== "string")
            throw new Error("layout không hợp lệ");
          const committed = state.commits[seat];
          const hash = commitOf(p.layout.join(","), p.nonce);
          if (hash !== committed) throw new Error("reveal sai commitment");
          const reveals = state.reveals.slice() as typeof state.reveals;
          reveals[seat] = [...p.layout].sort((a, b) => a - b);
          const both = reveals[0] !== null && reveals[1] !== null;
          return { ...state, reveals, done: both, phase: both ? "done" : "reveal" };
        }

        default:
          return state;
      }
    },

    outcome(state, ctx): GameOutcome | null {
      if (!state.done) return null;
      // Recount truth từ layouts đã reveal — report gian lận vô dụng.
      const [l0, l1] = state.reveals as [number[], number[]];
      const s0 = new Set(l0);
      const s1 = new Set(l1);
      let t0 = 0,
        t1 = 0;
      for (const sh of state.shots) {
        if (sh.seat === 0 && s1.has(sh.cell)) t0++;
        else if (sh.seat === 1 && s0.has(sh.cell)) t1++;
      }
      // Report bịa có thể đẩy sớm sang reveal. KHÔNG trao thắng theo số hit
      // cao hơn: chỉ một bên thật sự bắn đủ 17 ô mới được thắng; early reveal
      // khi cả hai thiếu 17 là no_contest (không phải draw/win).
      if (t0 !== BS_TOTAL && t1 !== BS_TOTAL) {
        return { winner_id: null, result: "no_contest" };
      }
      if (t0 === BS_TOTAL && t1 === BS_TOTAL) {
        return { winner_id: null, result: "draw" };
      }
      return {
        winner_id: ctx.players[t0 === BS_TOTAL ? 0 : 1] ?? null,
        result: "win",
      };
    },

    turnSeat(state): number | null {
      return state.phase === "battle" ? state.awaitSeat : null;
    },
  };
}

/** Đặt tàu ngẫu nhiên hợp lệ (không trùng ô, trong bàn) — kid-friendly: khỏi
 *  đặt tay. Trả flat list 17 ô (để commit hash + UI render). */
export function randomBattleshipLayout(
  rnd: () => number = Math.random,
): number[] {
  for (let attempt = 0; attempt < 100; attempt++) {
    const used = new Set<number>();
    const cells: number[] = [];
    let failed = false;
    for (const size of BS_FLEET) {
      let placed = false;
      for (let tries = 0; tries < 500; tries++) {
        const horiz = rnd() < 0.5;
        const r = Math.floor(rnd() * (horiz ? BS_SIZE : BS_SIZE - size + 1));
        const c = Math.floor(rnd() * (horiz ? BS_SIZE - size + 1 : BS_SIZE));
        const ship = Array.from({ length: size }, (_, i) =>
          horiz ? r * BS_SIZE + c + i : (r + i) * BS_SIZE + c,
        );
        if (ship.some((cell) => used.has(cell))) continue;
        for (const cell of ship) {
          used.add(cell);
          cells.push(cell);
        }
        placed = true;
        break;
      }
      if (!placed) {
        failed = true;
        break;
      }
    }
    if (!failed) {
      const sorted = cells.sort((a, b) => a - b);
      if (isValidBattleshipLayout(sorted)) return sorted;
    }
  }
  // RNG xấu không được làm layout thiếu ô/kẹt setup.
  return [0, 1, 2, 3, 4, 10, 11, 12, 13, 20, 21, 22, 30, 31, 32, 40, 41];
}
