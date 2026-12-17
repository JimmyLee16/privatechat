// Game domain types — lib/games
//
// Sync model (migration 0023): game_sessions = metadata ván, game_moves =
// append-only log → client REPLAY moves qua engine thuần TS để suy ra state.
// Không có cột state mutable trên server — PK (session_id, seq) chống dup.
//
// Payload move = jsonb PLAINTEXT (nước cờ không sensitive; RLS lo quyền đọc).
// Invite/kết quả đi qua messages (message_type='game', ciphertext E2E) với
// payload.game bên dưới.

import type { Json } from "@/types/database";

// ── Game types (khớp check constraint game_sessions.game_type) ──────────────

export type GameType =
  | "caro3"      // cờ caro 3×3
  | "gomoku"     // cờ caro 5 trên 13×13
  | "connect4"   // xếp 4
  | "memory"     // trí nhớ lật thẻ
  | "rps"        // oẳn tù tì Bo3 (commit–reveal)
  | "mathrace"   // toán nhanh đua điểm (seeded)
  | "battleship" // bắn tàu (commit–reveal)
  | "checkers"   // cờ đam
  | "mancala"    // ô ăn quan
  | "g2048"      // solo → share điểm
  | "mines"      // solo → share điểm
  | "flappy"     // solo → share điểm
  | "quiz"       // trắc nghiệm tri thức đua điểm (seeded, async như mathrace)
  | "wordchain"  // nối chữ tiếng Việt (turn-based + 60s/lượt claim)
  | "sudoku"     // solo → bảng xếp hạng
  | "simon"      // solo → bảng xếp hạng
  | "snake"      // solo canvas 2D — pre-register W0 (plan §3.2)
  | "breakout"   // solo canvas 2D — pre-register W0 (plan §3.2)
  | "tetris"     // W7 solo — xếp khối
  | "pong"       // W7 solo — bóng bàn
  | "whack"      // W7 solo — đập chuột
  | "stack"      // W7 solo — tháp chồng
  | "invaders"   // W7 solo — xâm lăng
  | "fruitninja" // W7 solo — chém hoa quả
  | "memorysolo" // W7 solo — lật thẻ
  | "maze"       // W7 solo — mê cung
  | "pianotiles" // W7 solo — đàn nhạc
  | "slide15"    // W7 solo — trượt ô 1-15
  | "chess";     // W8 2P — cờ vua full legal

export const MULTIPLAYER_TYPES: readonly GameType[] = [
  "caro3",
  "gomoku",
  "connect4",
  "memory",
  "rps",
  "mathrace",
  "battleship",
  "checkers",
  "mancala",
  "quiz",
  "wordchain",
  "chess", // W8 2P
] as const;

export const SOLO_TYPES: readonly GameType[] = [
  "g2048",
  "mines",
  "flappy",
  "sudoku",
  "simon",
  "snake",
  "breakout",
  // W7 batch 1 — batch 2 thêm sau khi registry có meta (LeaderboardSection
  // filter gameMeta(t).implemented cần meta tồn tại trước)
  "tetris",
  "pong",
  "whack",
  "stack",
  "invaders",
  // W7 batch 2 — đã có meta
  "fruitninja",
  "memorysolo",
  "maze",
  "pianotiles",
  "slide15",
] as const;

// ── DB rows (mirror types/database.ts, có thêm narrowing) ───────────────────

export type SessionStatus = "pending" | "active" | "finished" | "cancelled";

export type MoveKind =
  | "move"        // nước đi thường (payload tuỳ game)
  | "commit"      // hidden-info: sha256(secret) — oẳn tù tì, đặt tàu
  | "reveal"      // hidden-info: lộ secret sau khi cả 2 commit
  | "setup"       // setup phase (vd bắn tàu xác nhận đặt xong)
  | "resign"      // đầu hàng
  | "draw_offer"  // cầu hoà
  | "draw_accept" // chấp nhận hoà
  | "done";       // async scoring (mathrace): {correct, total_ms}

export interface GameSession {
  id: string;
  /** null với phòng public (lobby) — không gắn conversation */
  conversation_id: string | null;
  game_type: GameType;
  created_by: string;
  p1_id: string;
  p2_id: string | null;
  status: SessionStatus;
  winner_id: string | null;
  result: string | null;
  /** 'private' = invite trong conv; 'public' = phòng sảnh chung (lobby peers) */
  visibility: "private" | "public";
  /** 'open' = vào luôn; 'confirm' = joiner claim ghế rồi chờ host duyệt */
  join_mode: "open" | "confirm";
  seed: number | null;
  config: Json | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface GameMove {
  session_id: string;
  seq: number;
  /** null với ván public */
  conversation_id: string | null;
  player_id: string;
  kind: MoveKind;
  payload: Json;
  created_at: string;
}

// ── Encrypted message payload (payload.game trong ciphertext) ───────────────

export type GameEvent = "invite" | "result" | "score";

/** Nằm TRONG ciphertext MessagePayload — vẫn E2E như mọi tin nhắn. */
export interface GameRef {
  event: GameEvent;
  type: GameType;
  /** tên hiển thị nhúng sẵn — preview/bubble không cần tra registry */
  name: string;
  /** emoji/icon của game cho bubble + preview */
  emoji: string;
  session_id?: string;
  /** result event: uid người thắng (null/undefined = hoà/thua) */
  winner_id?: string | null;
  /** 'win' | 'draw' | 'resign' | 'cancel' */
  result?: string;
  /** score event: điểm solo */
  score?: number;
  /** score event: vd "Kỷ lục mới" */
  detail?: string;
}

// ── Engine contract ─────────────────────────────────────────────────────────

export interface EngineCtx {
  /** seat 0 = p1 (người tạo/mời), seat 1 = p2 (người chấp nhận) */
  players: [string, string];
  seed: number | null;
  config?: Json | null;
}

/** Move sau khi normalize từ game_moves row — đã sort theo seq. */
export interface EngineMove {
  player_id: string;
  kind: MoveKind;
  payload: Json;
  seq: number;
  /** server timestamp — engine dùng cho luật thời gian (vd wordchain 60s),
   *  deterministic vì replay đều đọc cùng giá trị từ DB. */
  created_at?: string;
}

export interface GameOutcome {
  /** uid người thắng — null = hoà */
  winner_id: string | null;
  result: string;
}

/**
 * Engine thuần cho 1 game: init state → apply từng move (throw nếu invalid)
 * → outcome khi xong. State PHẢI JSON-serializable.
 *
 * kind='resign' xử lý ở tầng api (update session), engines bỏ qua — giữ log.
 */
export interface GameEngine<S = unknown> {
  init(ctx: EngineCtx): S;
  apply(state: S, move: EngineMove, ctx: EngineCtx): S;
  outcome(state: S, ctx: EngineCtx): GameOutcome | null;
  /** seat đang tới lượt; null = async game / đã xong / spectator */
  turnSeat(state: S): number | null;
}
