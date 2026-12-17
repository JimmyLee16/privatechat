// rps.ts — oẳn tù tì Bo3 (thắng 2 hiệp trước) với commit–reveal.
//
// Mỗi hiệp: 2 'commit' {hash} (bất kỳ thứ tự) → 2 'reveal' {choice, nonce}.
// Reveal chỉ hợp lệ SAU KHI CẢ 2 COMMIT — chống nhìn lựa chọn rồi chọn theo.
// hash = sha256("{choice}:{nonce}") verify trong engine (sync — secrets.ts).
// Hiệp hoà không tính điểm. Async game — turnSeat null (phase tự chạy).

import type {
  EngineCtx,
  EngineMove,
  GameEngine,
  GameOutcome,
} from "../types";
import { commitOf } from "../secrets";

export type RpsChoice = "rock" | "paper" | "scissors";
const CHOICES: RpsChoice[] = ["rock", "paper", "scissors"];
const WINS_NEEDED = 2;

export interface RpsState {
  round: number;
  /** commit hash của hiệp hiện tại theo seat */
  commits: [string | null, string | null];
  reveals: [RpsChoice | null, RpsChoice | null];
  /** lịch sử hiệp: lựa chọn 2 bên + seat thắng (null = hoà) */
  log: { picks: [RpsChoice, RpsChoice]; win: number | null }[];
  wins: [number, number];
  done: boolean;
}

/** a thắng b? → seat thắng hiệp, null = hoà. */
const beats = (a: RpsChoice, b: RpsChoice): number | null => {
  if (a === b) return null;
  return (a === "rock" && b === "scissors") ||
    (a === "scissors" && b === "paper") ||
    (a === "paper" && b === "rock")
    ? 0
    : 1;
};

export function rpsEngine(): GameEngine<RpsState> {
  return {
    init(): RpsState {
      return {
        round: 0,
        commits: [null, null],
        reveals: [null, null],
        log: [],
        wins: [0, 0],
        done: false,
      };
    },

    apply(state, move: EngineMove, ctx: EngineCtx): RpsState {
      const seat = ctx.players.indexOf(move.player_id);
      if (seat < 0) throw new Error("không phải người chơi");
      if (state.done) throw new Error("ván đã kết thúc");

      if (move.kind === "commit") {
        const hash = (move.payload as { hash?: string }).hash;
        if (typeof hash !== "string" || hash.length < 16)
          throw new Error("commit không hợp lệ");
        if (state.commits[seat]) throw new Error("đã commit hiệp này");
        const commits = state.commits.slice() as typeof state.commits;
        commits[seat] = hash;
        return { ...state, commits };
      }

      if (move.kind === "reveal") {
        // bắt buộc cả 2 commit trước — lộ sớm cho đối thủ thấy trước khi
        // họ commit thì họ chọn theo (gian lận)
        if (!state.commits[0] || !state.commits[1])
          throw new Error("chưa đủ commit");
        if (state.reveals[seat]) throw new Error("đã reveal hiệp này");
        const p = move.payload as { choice?: string; nonce?: string };
        if (!CHOICES.includes(p.choice as RpsChoice) || typeof p.nonce !== "string")
          throw new Error("reveal không hợp lệ");
        if (commitOf(p.choice as string, p.nonce) !== state.commits[seat])
          throw new Error("reveal sai commitment");

        const reveals = state.reveals.slice() as typeof state.reveals;
        reveals[seat] = p.choice as RpsChoice;
        if (!reveals[0] || !reveals[1]) return { ...state, reveals };

        // đủ 2 reveal → chốt hiệp
        const win = beats(reveals[0]!, reveals[1]!);
        const seatWin = win === null ? null : win;
        const wins: [number, number] = [state.wins[0], state.wins[1]];
        if (seatWin !== null) wins[seatWin]++;
        return {
          ...state,
          round: state.round + 1,
          commits: [null, null],
          reveals: [null, null],
          log: [
            ...state.log,
            { picks: [reveals[0]!, reveals[1]!], win: seatWin },
          ],
          wins,
          done: wins[0] >= WINS_NEEDED || wins[1] >= WINS_NEEDED,
        };
      }

      return state; // kind khác (resign…) — tầng api lo
    },

    outcome(state, ctx): GameOutcome | null {
      if (!state.done) return null;
      const seat = state.wins[0] > state.wins[1] ? 0 : 1;
      return { winner_id: ctx.players[seat] ?? null, result: "win" };
    },

    turnSeat: () => null, // async phases
  };
}
