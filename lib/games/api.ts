// api.ts — game session/moves trên Supabase (PostgREST + RLS 0023).
//
// Flow: createGameSession (session pending + invite msg) → acceptGameSession
// (p2 claim ghế, status active) → submitGameMove ×N → engine outcome →
// finishGameSession (một client thắng update race gửi result msg).
//
// Tin invite/kết quả đi qua chatStore.sendGameMessage — ciphertext E2E.

import { getSupabase } from "../realtime/channels";
import { useChatStore } from "../stores/chat";
import { gameMeta } from "./registry";
import type {
  EngineCtx,
  EngineMove,
  GameEngine,
  GameMove,
  GameOutcome,
  GameRef,
  GameSession,
  GameType,
  MoveKind,
} from "./types";
import type { Json } from "@/types/database";

const me = () => useChatStore.getState().me;

const sendGameMsg = (convId: string, ref: GameRef): void =>
  useChatStore.getState().sendGameMessage(convId, ref);

// ── Sessions ────────────────────────────────────────────────────────────────

/** Lấy session theo id (null nếu không thấy / RLS chặn). */
export async function getGameSession(
  sessionId: string,
): Promise<GameSession | null> {
  const { data, error } = await getSupabase()
    .from("game_sessions")
    .select("*")
    .eq("id", sessionId)
    .maybeSingle();
  if (error || !data) return null;
  return data as unknown as GameSession;
}

/** Tạo session pending + gửi invite message. Trả session id để navigate. */
export async function createGameSession(
  convId: string,
  type: GameType,
  config?: Json,
): Promise<{ sessionId: string } | { error: string }> {
  const uid = me();
  if (!uid) return { error: "signed_out" };
  const meta = gameMeta(type);
  const seed = Math.floor(Math.random() * 2_147_483_647);
  const { data, error } = await getSupabase()
    .from("game_sessions")
    .insert({
      conversation_id: convId,
      game_type: type,
      created_by: uid,
      p1_id: uid,
      p2_id: null,
      status: "pending",
      winner_id: null,
      result: null,
      started_at: null,
      finished_at: null,
      visibility: "private",
      join_mode: "open",
      seed,
      config: config ?? null,
    })
    .select("id")
    .single();
  if (error || !data) return { error: error?.message ?? "insert failed" };
  const sessionId = (data as { id: string }).id;
  void sendGameMsg(convId, {
    event: "invite",
    type,
    name: meta.name,
    emoji: meta.emoji,
    session_id: sessionId,
  });
  return { sessionId };
}

/**
 * Chấp nhận mời — claim ghế p2 + status active. Chỉ update được khi session
 * còn pending (eq status) → race nhiều người bấm: 1 người thắng, còn lại nhận
 * null → UI refresh hiện session đã active.
 */
export async function acceptGameSession(
  sessionId: string,
): Promise<GameSession | null> {
  const uid = me();
  if (!uid) return null;
  const { data, error } = await getSupabase()
    .from("game_sessions")
    .update({ p2_id: uid, status: "active", started_at: new Date().toISOString() })
    .eq("id", sessionId)
    .eq("status", "pending")
    .is("p2_id", null)
    .select()
    .maybeSingle();
  if (error) return null;
  return (data as unknown as GameSession) ?? null;
}

/** Huỷ session pending — C7: chỉ host/p1 (DB trigger cũng enforce). */
export async function cancelGameSession(sessionId: string): Promise<boolean> {
  const uid = me();
  if (!uid) return false;
  const { data, error } = await getSupabase()
    .from("game_sessions")
    .update({ status: "cancelled" })
    .eq("id", sessionId)
    .eq("status", "pending")
    .eq("p1_id", uid)
    .select("id")
    .maybeSingle();
  return !error && !!data;
}

// ── Moves ───────────────────────────────────────────────────────────────────

export const GAME_SEQ_MAX = 2_147_483_646;

/** Seq optimistic phía client; giá trị thật luôn do append_game_move cấp. */
export function nextGameMoveSeq(
  moves: readonly Pick<GameMove, "seq">[],
): number {
  let max = 0;
  for (const move of moves) {
    if (Number.isInteger(move.seq) && move.seq > max) max = move.seq;
  }
  if (max >= GAME_SEQ_MAX) throw new Error("seq_exhausted");
  return max + 1;
}

export interface GameReplaySnapshot {
  state: unknown;
  invalidCount: number;
  moveCount: number;
  lastMove: GameMove | null;
}

const sameMove = (a: GameMove | null | undefined, b: GameMove | null): boolean =>
  a === b ||
  (!!a && !!b &&
    a.session_id === b.session_id &&
    a.seq === b.seq &&
    a.player_id === b.player_id &&
    a.kind === b.kind &&
    a.created_at === b.created_at);

const engineMove = (m: GameMove): EngineMove => ({
  player_id: m.player_id,
  kind: m.kind,
  payload: m.payload,
  seq: m.seq,
  created_at: m.created_at,
});

/**
 * Replay thuần có cache: lần đầu (previous=null) full replay; append tiếp theo
 * chỉ apply phần delta. Nếu lịch sử prefix đổi (backfill/refetch) thì mới init
 * lại. Không sort/clone toàn bộ log ở mỗi event.
 */
export function replayGameMovesDelta(
  engine: GameEngine<unknown>,
  ctx: EngineCtx,
  moves: readonly GameMove[],
  previous: GameReplaySnapshot | null,
): GameReplaySnapshot {
  const canAppend =
    previous !== null &&
    moves.length >= previous.moveCount &&
    (previous.moveCount === 0 ||
      sameMove(moves[previous.moveCount - 1], previous.lastMove));

  let state = canAppend ? previous.state : engine.init(ctx);
  let invalidCount = canAppend ? previous.invalidCount : 0;
  const start = canAppend ? previous.moveCount : 0;
  for (let i = start; i < moves.length; i++) {
    try {
      state = engine.apply(state, engineMove(moves[i]), ctx);
    } catch {
      invalidCount++;
    }
  }
  return {
    state,
    invalidCount,
    moveCount: moves.length,
    lastMove: moves[moves.length - 1] ?? null,
  };
}

interface AppendGameMoveRpcClient {
  rpc(
    fn: "append_game_move",
    args: { p_session_id: string; p_kind: MoveKind; p_payload: Json },
  ): Promise<{
    data: GameMove | null;
    error: { code?: string; message: string } | null;
  }>;
}

/** Append qua RPC C7. `_seq` chỉ còn phục vụ optimistic caller, server bỏ qua. */
export async function submitGameMove(
  sessionId: string,
  _seq: number,
  payload: Json,
  kind: MoveKind = "move",
): Promise<{ ok: true; move: GameMove } | { error: string }> {
  const uid = me();
  if (!uid) return { error: "signed_out" };
  const { data, error } = await (
    getSupabase() as unknown as AppendGameMoveRpcClient
  ).rpc("append_game_move", {
    p_session_id: sessionId,
    p_kind: kind,
    p_payload: payload,
  });
  if (error) {
    // Giữ recovery path cũ nếu một writer legacy/direct gây unique conflict.
    if (error.code === "23505" || error.message.includes("seq_conflict")) {
      return { error: "seq_conflict" };
    }
    return { error: error.message };
  }
  if (!data) return { error: "append_failed" };
  return { ok: true, move: data };
}

/** Load toàn bộ moves của session (replay) — asc theo seq. */
export async function listGameMoves(sessionId: string): Promise<GameMove[]> {
  const { data, error } = await getSupabase()
    .from("game_moves")
    .select("*")
    .eq("session_id", sessionId)
    .order("seq", { ascending: true });
  if (error || !data) return [];
  return data as unknown as GameMove[];
}

// ── Finish / resign ─────────────────────────────────────────────────────────

/**
 * Ghi kết quả — chỉ update khi session còn 'active' → đúng 1 client thắng
 * race → chỉ người đó gửi result msg (dedupe bubble). Trả true nếu mình là
 * người ghi được.
 */
export async function finishGameSession(
  session: GameSession,
  outcome: GameOutcome,
): Promise<boolean> {
  const { data, error } = await getSupabase()
    .from("game_sessions")
    .update({
      status: "finished",
      winner_id: outcome.winner_id,
      result: outcome.result,
      finished_at: new Date().toISOString(),
    })
    .eq("id", session.id)
    .eq("status", "active")
    .select("id")
    .maybeSingle();
  if (error || !data) return false;
  // Public lobby game: không có conv → không gửi result msg (kết quả hiện
  // trong lobby/session). Private giữ nguyên invite→result qua chat E2E.
  if (session.conversation_id) {
    const meta = gameMeta(session.game_type);
    void sendGameMsg(session.conversation_id, {
      event: "result",
      type: session.game_type,
      name: meta.name,
      emoji: meta.emoji,
      session_id: session.id,
      winner_id: outcome.winner_id,
      result: outcome.result,
    });
  }
  return true;
}

/** Đầu hàng — ghi resign move (giữ log) + finish với winner = đối thủ. */
export async function resignGameSession(
  session: GameSession,
  meId: string,
): Promise<void> {
  // RPC tự cấp seq; best-effort: lỗi log resign vẫn không chặn finish.
  await submitGameMove(session.id, 0, {}, "resign");
  const opponent = session.p1_id === meId ? session.p2_id : session.p1_id;
  await finishGameSession(session, {
    winner_id: opponent ?? null,
    result: "resign",
  });
}

/** Share điểm solo vào conv — chỉ là message, không tạo session. */
export function shareGameScore(
  convId: string,
  type: GameType,
  score: number,
  detail?: string,
): void {
  const meta = gameMeta(type);
  void sendGameMsg(convId, {
    event: "score",
    type,
    name: meta.name,
    emoji: meta.emoji,
    score,
    detail,
  });
}

// ── Lobby queries ───────────────────────────────────────────────────────────

/** Sessions của tôi đang pending/active — lobby "Đang chơi / lời mời". */
export async function listMyGameSessions(): Promise<GameSession[]> {
  const uid = me();
  if (!uid) return [];
  const { data, error } = await getSupabase()
    .from("game_sessions")
    .select("*")
    .or(`p1_id.eq.${uid},p2_id.eq.${uid}`)
    .in("status", ["pending", "active"])
    .order("created_at", { ascending: false })
    .limit(30);
  if (error || !data) return [];
  return data as unknown as GameSession[];
}

/** Sessions trong 1 conv — conv header "ván đang chơi" nếu có. */
export async function listConvGameSessions(convId: string): Promise<GameSession[]> {
  const { data, error } = await getSupabase()
    .from("game_sessions")
    .select("*")
    .eq("conversation_id", convId)
    .in("status", ["pending", "active"])
    .order("created_at", { ascending: false })
    .limit(10);
  if (error || !data) return [];
  return data as unknown as GameSession[];
}
