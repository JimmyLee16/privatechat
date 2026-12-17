// wordchain.ts — Nối chữ tiếng Việt (turn-based).
//
// Luật: từ mới ≥2 âm tiết, âm tiết đầu = âm tiết cuối từ trước, không lặp.
//   "con cá" → "cá vàng" → "vàng son" → …
// Hết giờ: lượt 60s — bên CHỜ gửi move {claim:true}; engine kiểm chứng bằng
// created_at server của move trước vs move claim (deterministic). Quá giờ
// → bên đang tới lượt thua. Bí từ tự bỏ cuộc qua resign (tầng api).
// Không giới hạn độ dài chuỗi — đấu tới khi hết giờ/đầu hàng.

import type {
  EngineCtx,
  EngineMove,
  GameEngine,
  GameOutcome,
} from "../types";

export const WORDCHAIN_TURN_MS = 60_000;

export interface WordchainState {
  /** chuỗi từ đã đi, theo thứ tự — chain[i] của players[i%2] */
  chain: string[];
  /** seat đang tới lượt (0/1) */
  turn: 0 | 1;
  /** created_at của move cuối — mốc tính 60s */
  lastAt: string | null;
  /** seat thắng bằng claim timeout (null = chưa có) */
  claimedBy: number | null;
}

/** Chuẩn hoá từ tiếng Việt: lower + gộp khoảng trắng. */
const norm = (w: string) => w.toLowerCase().trim().replace(/\s+/g, " ");
const syllables = (w: string) => norm(w).split(" ").filter(Boolean);
const firstSyl = (w: string) => syllables(w)[0] ?? "";
const lastSyl = (w: string) => syllables(w).slice(-1)[0] ?? "";

export function wordchainEngine(): GameEngine<WordchainState> {
  return {
    init(): WordchainState {
      return { chain: [], turn: 0, lastAt: null, claimedBy: null };
    },

    apply(state, move: EngineMove, ctx: EngineCtx): WordchainState {
      if (move.kind !== "move") return state;
      if (state.claimedBy !== null) throw new Error("ván đã kết thúc");
      const seat = ctx.players.indexOf(move.player_id);
      if (seat < 0) throw new Error("không phải người chơi");

      const p = move.payload as { word?: string; claim?: boolean };

      // Claim timeout: người CHỜ (không phải turn) claim khi đối thủ quá 60s
      if (p.claim === true) {
        if (seat === state.turn) throw new Error("tới lượt mình mà claim?");
        if (!state.lastAt || !move.created_at)
          throw new Error("chưa có mốc giờ");
        const elapsed =
          new Date(move.created_at).getTime() -
          new Date(state.lastAt).getTime();
        if (elapsed < WORDCHAIN_TURN_MS) throw new Error("chưa hết giờ");
        return { ...state, claimedBy: seat };
      }

      // Nước từ bình thường — phải đúng lượt
      if (seat !== state.turn) throw new Error("chưa tới lượt");
      const word = norm(p.word ?? "");
      const syls = syllables(word);
      if (syls.length < 2) throw new Error("từ phải có ít nhất 2 tiếng");
      if (state.chain.length > 0) {
        const prev = state.chain[state.chain.length - 1];
        if (firstSyl(word) !== lastSyl(prev))
          throw new Error(`phải bắt đầu bằng "${lastSyl(prev)}"`);
        if (state.chain.includes(word)) throw new Error("từ đã dùng");
      }
      return {
        chain: [...state.chain, word],
        turn: (state.turn ^ 1) as 0 | 1,
        lastAt: move.created_at ?? new Date().toISOString(),
        claimedBy: null,
      };
    },

    outcome(state, ctx): GameOutcome | null {
      if (state.claimedBy === null) return null;
      return { winner_id: ctx.players[state.claimedBy] ?? null, result: "timeout" };
    },

    turnSeat: (s) => (s.claimedBy !== null ? null : s.turn),
  };
}
