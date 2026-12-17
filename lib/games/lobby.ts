// lobby.ts — sảnh chung: phòng public của lobby peers (contact đã duyệt +
// family, RLS is_game_lobby_peer lo scope). Không conversation, không message
// — join = claim ghế p2, host có thể chọn join_mode='confirm' (chờ duyệt).
//
// Realtime: subscribeLobby() → `pgc:lobby` postgres_changes trên
// game_sessions visibility=public (RLS lọc row theo JWT). KHÔNG còn
// `presence:lobby` (M12: channel public lộ online-status + uid của trẻ cho
// strangers) — UI đếm online qua scoped presence store (dm/fam channels).

import {
  getSupabase,
  registerChannel,
} from "../realtime/channels";
import { useChatStore } from "../stores/chat";
import { gameMeta } from "./registry";
import type { GameSession, GameType } from "./types";

const me = () => useChatStore.getState().me;

export type JoinMode = "open" | "confirm";

export interface LobbyRoom {
  session: GameSession;
  hostName: string;
  hostEmoji: string;
  hostBg: string | null;
  hostAvatarUrl: string | null;
}

// ── Queries ─────────────────────────────────────────────────────────────────

/** Phòng public đang pending/active trong vòng quen biết của tôi. */
export async function listLobbySessions(): Promise<LobbyRoom[]> {
  const since = new Date(Date.now() - 6 * 3600_000).toISOString();
  const { data, error } = await getSupabase()
    .from("game_sessions")
    .select("*")
    .eq("visibility", "public")
    .in("status", ["pending", "active"])
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error || !data) return [];
  const sessions = data as unknown as GameSession[];

  const hostIds = [...new Set(sessions.map((s) => s.created_by))];
  const { data: profs } = hostIds.length
    ? await getSupabase()
        .from("profiles")
         .select("id, username, display_name, avatar_emoji, avatar_bg, avatar_url")
         .in("id", hostIds)
    : { data: [] };
  const byId = new Map(
    (profs ?? []).map((p) => [
      p.id as string,
      p as {
        username: string;
        display_name: string | null;
        avatar_emoji: string | null;
        avatar_bg: string | null;
        avatar_url: string | null;
      },
    ]),
  );

  return sessions.map((s) => {
    const p = byId.get(s.created_by);
    return {
      session: s,
      hostName: p?.display_name ?? p?.username ?? "Người lạ",
      hostEmoji: p?.avatar_emoji ?? gameMeta(s.game_type).emoji,
      hostBg: p?.avatar_bg ?? null,
      hostAvatarUrl: p?.avatar_url ?? null,
    };
  });
}

// ── Create / join ───────────────────────────────────────────────────────────

/** Tạo phòng sảnh — không conv, không invite msg (lobby list = thông báo). */
export async function createPublicGameSession(
  type: GameType,
  joinMode: JoinMode,
): Promise<{ sessionId: string } | { error: string }> {
  const uid = me();
  if (!uid) return { error: "signed_out" };
  const seed = Math.floor(Math.random() * 2_147_483_647);
  const { data, error } = await getSupabase()
    .from("game_sessions")
    .insert({
      conversation_id: null,
      game_type: type,
      created_by: uid,
      p1_id: uid,
      p2_id: null,
      status: "pending",
      winner_id: null,
      result: null,
      started_at: null,
      finished_at: null,
      seed,
      visibility: "public",
      join_mode: joinMode,
    })
    .select("id")
    .single();
  if (error || !data) return { error: error?.message ?? "insert failed" };
  return { sessionId: (data as { id: string }).id };
}

/**
 * Vào phòng — claim ghế p2 (race-safe: eq p2_id null → 1 người thắng).
 * open → active luôn; confirm → giữ pending chờ host duyệt.
 * Trả 'joined' (đã vào chơi) | 'waiting' (chờ host) | {error}.
 */
export async function joinPublicGame(
  s: GameSession,
): Promise<"joined" | "waiting" | { error: string }> {
  const uid = me();
  if (!uid) return { error: "signed_out" };
  const patch =
    s.join_mode === "open"
      ? {
          p2_id: uid,
          status: "active",
          started_at: new Date().toISOString(),
        }
      : { p2_id: uid };
  const { data, error } = await getSupabase()
    .from("game_sessions")
    .update(patch)
    .eq("id", s.id)
    .eq("status", "pending")
    .is("p2_id", null)
    .select("id")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "room_taken" }; // ai đó chiếm ghế trước
  return s.join_mode === "open" ? "joined" : "waiting";
}

/** Host duyệt joiner — pending + có p2 → active. */
export async function hostConfirmJoin(sessionId: string): Promise<boolean> {
  const { data, error } = await getSupabase()
    .from("game_sessions")
    .update({ status: "active", started_at: new Date().toISOString() })
    .eq("id", sessionId)
    .eq("status", "pending")
    .eq("p1_id", me() ?? "")
    .not("p2_id", "is", null)
    .select("id")
    .maybeSingle();
  return !error && !!data;
}

/** Host từ chối / joiner tự rút → ghế p2 trả về trống (phòng mở lại). */
export async function releaseJoinSeat(sessionId: string): Promise<boolean> {
  const uid = me();
  if (!uid) return false;
  const { data, error } = await getSupabase()
    .from("game_sessions")
    .update({ p2_id: null })
    .eq("id", sessionId)
    .eq("status", "pending")
    .eq("visibility", "public")
    .or(`p1_id.eq.${uid},p2_id.eq.${uid}`)
    .select("id")
    .maybeSingle();
  return !error && !!data;
}

// ── Realtime ────────────────────────────────────────────────────────────────

/** postgres_changes trên public sessions → onChange (caller refetch). */
export function subscribeLobby(onChange: () => void): () => void {
  return registerChannel({
    topic: "pgc:lobby",
    options: { config: { private: false } },
    setup(ch) {
      ch.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "game_sessions",
          filter: "visibility=eq.public",
        },
        () => onChange(),
      );
    },
  });
}

// Presence sảnh đã BỎ (M12): `presence:lobby` là channel public (`private:
// false`, 0025) → mọi user kể cả stranger đọc được online-status + uid của
// trẻ. UI đếm "đang online" qua usePresenceStore (scoped dm/fam — lane M12).

