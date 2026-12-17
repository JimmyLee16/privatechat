// leaderboard.ts — bảng xếp hạng trong vòng quen biết (lobby peers + family).
//
// 2 nguồn:
//   - ĐIỂM solo: game_scores (submitGameScore khi solo game over)
//   - THẮNG 2P: aggregate game_sessions.status='finished' + winner_id
// RLS game_scores gsc_select giới hạn theo is_game_lobby_peer(user_id) +
// parent — không cần filter client-side thêm. Session RLS tương tự.
// Scope thời gian: 'week' (7 ngày) | 'all'.

import { getSupabase } from "../realtime/channels";
import { useChatStore } from "../stores/chat";
import type { GameType } from "./types";

export type LbScope = "week" | "all";

export interface LbEntry {
  userId: string;
  name: string;
  emoji: string;
  bg: string | null;
  avatarUrl: string | null;
  /** điểm cao nhất (solo) hoặc số trận thắng (2P) */
  value: number;
  detail?: string; // meta.detail của score row tốt nhất
  isMe: boolean;
}

const weekAgo = () => new Date(Date.now() - 7 * 86400_000).toISOString();

const me = () => useChatStore.getState().me;

type ProfileLite = {
  display_name: string | null;
  username: string;
  avatar_emoji: string | null;
  avatar_bg: string | null;
  avatar_url: string | null;
};

async function fetchProfiles(ids: string[]): Promise<Map<string, ProfileLite>> {
  if (!ids.length) return new Map();
  const { data } = await getSupabase()
    .from("profiles")
     .select("id, username, display_name, avatar_emoji, avatar_bg, avatar_url")
     .in("id", ids);
  return new Map((data ?? []).map((p) => [p.id as string, p as ProfileLite]));
}

// ── submit điểm solo ────────────────────────────────────────────────────────

/** Ghi điểm 1 lượt solo — fire-and-forget từ game over screen. */
export async function submitGameScore(
  type: GameType,
  score: number,
  meta?: { detail?: string; [k: string]: string | number | boolean | undefined },
): Promise<boolean> {
  const uid = me();
  if (!uid) return false;
  const { error } = await getSupabase()
    .from("game_scores")
    .insert({ user_id: uid, game_type: type, score, meta: meta ?? null });
  return !error;
}

// ── điểm cao (solo) ─────────────────────────────────────────────────────────

/** Top điểm cao nhất MỖI NGƯỜI của 1 game (scope theo thời gian). */
export async function listScoreLeaderboard(
  type: GameType,
  scope: LbScope,
): Promise<LbEntry[]> {
  let q = getSupabase()
    .from("game_scores")
    .select("user_id, score, meta, created_at")
    .eq("game_type", type)
    .order("score", { ascending: false })
    .limit(200);
  if (scope === "week") q = q.gte("created_at", weekAgo());
  const { data, error } = await q;
  if (error || !data) return [];

  // best-per-user
  const best = new Map<string, { score: number; detail?: string }>();
  for (const r of data as {
    user_id: string;
    score: number;
    meta: { detail?: string } | null;
  }[]) {
    const cur = best.get(r.user_id);
    if (!cur || r.score > cur.score)
      best.set(r.user_id, { score: r.score, detail: r.meta?.detail });
  }
  const top = [...best.entries()]
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 10);
  const profs = await fetchProfiles(top.map(([id]) => id));
  const myId = me();
  return top.map(([userId, v]) => {
    const p = profs.get(userId);
    return {
      userId,
      name: p?.display_name ?? p?.username ?? "Người lạ",
      emoji: p?.avatar_emoji ?? "🙂",
      bg: p?.avatar_bg ?? null,
      avatarUrl: p?.avatar_url ?? null,
      value: v.score,
      detail: v.detail,
      isMe: userId === myId,
    };
  });
}

// ── trận thắng (2P) ─────────────────────────────────────────────────────────

/** Top số ván thắng (mọi game 2P) — đếm winner_id trên finished sessions. */
export async function listWinLeaderboard(scope: LbScope): Promise<LbEntry[]> {
  let q = getSupabase()
    .from("game_sessions")
    .select("winner_id, finished_at")
    .eq("status", "finished")
    .not("winner_id", "is", null)
    .order("finished_at", { ascending: false })
    .limit(500);
  if (scope === "week") q = q.gte("finished_at", weekAgo());
  const { data, error } = await q;
  if (error || !data) return [];

  const wins = new Map<string, number>();
  for (const r of data as { winner_id: string | null }[]) {
    if (r.winner_id) wins.set(r.winner_id, (wins.get(r.winner_id) ?? 0) + 1);
  }
  const top = [...wins.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);
  const profs = await fetchProfiles(top.map(([id]) => id));
  const myId = me();
  return top.map(([userId, count]) => {
    const p = profs.get(userId);
    return {
      userId,
      name: p?.display_name ?? p?.username ?? "Người lạ",
      emoji: p?.avatar_emoji ?? "🙂",
      bg: p?.avatar_bg ?? null,
      avatarUrl: p?.avatar_url ?? null,
      value: count,
      isMe: userId === myId,
    };
  });
}
