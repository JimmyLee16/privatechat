"use client";
// useGameSession — load session + replay moves qua engine → state cho UI.
//
// Realtime: channel public `pgc:game:{sessionId}` (pattern pgc:{convId} của
// messages — postgres_changes row-level vẫn do RLS bảng lọc). Không đụng
// conv:{id} vì channel đó do màn chat sở hữu (setActiveConv dedupe theo topic).
//
// Replay: moves sort theo seq → engine.apply từng cái; move invalid (gian
// lận/desync) bị catch + đếm vào invalidCount để UI cảnh báo, KHÔNG nuốt lỗi
// vào state — peer vẫn thấy ván đúng.

import { useEffect, useRef, useState } from "react";
import { getSupabase, registerChannel } from "../realtime/channels";
import { useChatStore } from "../stores/chat";
import {
  acceptGameSession,
  cancelGameSession,
  finishGameSession,
  listGameMoves,
  nextGameMoveSeq,
  replayGameMovesDelta,
  resignGameSession,
  submitGameMove,
  type GameReplaySnapshot,
} from "../games/api";
import { getEngine } from "../games/registry";
import type {
  EngineCtx,
  EngineMove,
  GameMove,
  GameOutcome,
  GameSession,
  MoveKind,
} from "../games/types";
import type { Json } from "@/types/database";

export interface GameSessionView {
  session: GameSession | null;
  /** moves đã server-side confirm (echo hoặc fetch) */
  moves: GameMove[];
  /** moves mình vừa insert, chưa echo — render optimistic */
  pendingMoves: GameMove[];
  /** state đã replay (null = chưa active / chưa có engine) */
  state: unknown | null;
  /** số move không áp được (gian lận/desync) */
  invalidCount: number;
  outcome: GameOutcome | null;
  /** 0=p1,1=p2, -1 = spectator (chưa claim / member khác) */
  mySeat: number;
  isMyTurn: boolean;
  loading: boolean;
  /** kết quả của thao tác cuối — UI toast */
  accept: () => Promise<void>;
  cancel: () => Promise<void>;
  resign: () => Promise<void>;
  submitMove: (payload: Json, kind?: MoveKind) => Promise<boolean>;
}

export function useGameSession(sessionId: string): GameSessionView {
  const meId = useChatStore((s) => s.me);
  const [session, setSession] = useState<GameSession | null>(null);
  const [moves, setMoves] = useState<GameMove[]>([]);
  const [pendingMoves, setPendingMoves] = useState<GameMove[]>([]);
  const [loading, setLoading] = useState(true);
  const finishedSent = useRef(false);
  const [replayCache, setReplayCache] = useState<{
    key: string;
    sourceMoves: readonly GameMove[];
    snapshot: GameReplaySnapshot;
  } | null>(null);

  // Reset state khi đổi session — adjust-during-render (tránh setState
  // synchronous trong effect, react-hooks/set-state-in-effect).
  const [prevId, setPrevId] = useState(sessionId);
  if (prevId !== sessionId) {
    setPrevId(sessionId);
    setSession(null);
    setMoves([]);
    setPendingMoves([]);
    setLoading(true);
    setReplayCache(null);
  }

  // load lần đầu + subscribe pgc:game:{id}
  useEffect(() => {
    let alive = true;
    finishedSent.current = false;

    void (async () => {
      const sb = getSupabase();
      const [{ data: s }, { data: ms }] = await Promise.all([
        sb.from("game_sessions").select("*").eq("id", sessionId).maybeSingle(),
        sb
          .from("game_moves")
          .select("*")
          .eq("session_id", sessionId)
          .order("seq", { ascending: true }),
      ]);
      if (!alive) return;
      setSession((s as unknown as GameSession) ?? null);
      setMoves((ms ?? []) as unknown as GameMove[]);
      setLoading(false);
    })();

    const unreg = registerChannel({
      topic: `pgc:game:${sessionId}`,
      options: { config: { private: false } },
      setup(ch) {
        ch.on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "game_moves",
            filter: `session_id=eq.${sessionId}`,
          },
          (p) => {
            const row = p.new as unknown as GameMove;
            if (!Number.isSafeInteger(row?.seq) || row.seq < 1) return;
            setMoves((cur) =>
              cur.some((m) => m.seq === row.seq)
                ? cur
                : [...cur, row].sort((a, b) => a.seq - b.seq),
            );
            setPendingMoves((cur) => cur.filter((m) => m.seq !== row.seq));
          },
        );
        ch.on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "game_sessions",
            filter: `id=eq.${sessionId}`,
          },
          (p) => setSession(p.new as unknown as GameSession),
        );
      },
    });
    return () => {
      alive = false;
      unreg();
    };
  }, [sessionId]);

  const engine = session ? getEngine(session.game_type) : null;

  // Confirmed log chỉ apply delta; full replay đúng lần load/context đổi hoặc
  // khi prefix đổi sau refetch. Cache ở state (adjust-during-render có guard)
  // để không đọc/ghi ref trong render theo React compiler rules.
  const replay = (() => {
    if (!engine || !session?.p2_id) {
      if (replayCache !== null) setReplayCache(null);
      return {
        state: null as unknown | null,
        outcome: null as GameOutcome | null,
        invalidCount: 0,
      };
    }
    const ctx: EngineCtx = {
      players: [session.p1_id, session.p2_id],
      seed: session.seed,
      config: session.config,
    };
    const key = JSON.stringify([
      session.id,
      session.game_type,
      ctx.players,
      ctx.seed,
      ctx.config,
    ]);
    let snapshot: GameReplaySnapshot;
    if (replayCache?.key === key && replayCache.sourceMoves === moves) {
      snapshot = replayCache.snapshot;
    } else {
      const previous = replayCache?.key === key ? replayCache.snapshot : null;
      snapshot = replayGameMovesDelta(engine, ctx, moves, previous);
      setReplayCache({ key, sourceMoves: moves, snapshot });
    }

    // Pending optimistic (rất ít) apply trên bản sao state, không làm bẩn
    // confirmed cache. Bỏ echo chính xác; nếu seq dự đoán va vào move của peer
    // thì vẫn thử optimistic để rollback hiển thị được (RPS reset sau conflict).
    let state = snapshot.state;
    let invalidCount = snapshot.invalidCount;
    const optimistic = pendingMoves
      .filter((m) => {
        const confirmed = moves.find((c) => c.seq === m.seq);
        return !confirmed ||
          confirmed.player_id !== m.player_id ||
          confirmed.kind !== m.kind ||
          JSON.stringify(confirmed.payload) !== JSON.stringify(m.payload);
      })
      .sort((a, b) => a.seq - b.seq);
    for (const m of optimistic) {
      const em: EngineMove = {
        player_id: m.player_id,
        kind: m.kind,
        payload: m.payload,
        seq: m.seq,
        created_at: m.created_at,
      };
      try {
        state = engine.apply(state, em, ctx);
      } catch {
        invalidCount++;
      }
    }
    return {
      state,
      outcome: engine.outcome(state, ctx),
      invalidCount,
    };
  })();

  // kết thúc ván — client đầu tiên thấy outcome ghi server (dedupe qua eq status)
  useEffect(() => {
    if (
      replay.outcome &&
      session?.status === "active" &&
      !finishedSent.current
    ) {
      finishedSent.current = true;
      void finishGameSession(session, replay.outcome);
    }
  }, [replay.outcome, session]);

  const mySeat =
    session && meId
      ? session.p1_id === meId
        ? 0
        : session.p2_id === meId
          ? 1
          : -1
      : -1;

  const turnSeat = engine && replay.state ? engine.turnSeat(replay.state) : null;
  const isMyTurn =
    session?.status === "active" && turnSeat !== null && turnSeat === mySeat;

  return {
    session,
    moves,
    pendingMoves,
    state: replay.state,
    invalidCount: replay.invalidCount,
    outcome: replay.outcome,
    mySeat,
    isMyTurn,
    loading,

    accept: async () => {
      await acceptGameSession(sessionId);
      // UPDATE echo sẽ refresh session — fallback refetch nếu channel chưa join
      const { data } = await getSupabase()
        .from("game_sessions")
        .select("*")
        .eq("id", sessionId)
        .maybeSingle();
      if (data) setSession(data as unknown as GameSession);
    },

    cancel: async () => {
      const ok = await cancelGameSession(sessionId);
      if (ok) setSession((s) => (s ? { ...s, status: "cancelled" } : s));
    },

    resign: async () => {
      if (!session || !meId) return;
      await resignGameSession(session, meId);
      setSession((s) =>
        s
          ? {
              ...s,
              status: "finished",
              winner_id: s.p1_id === meId ? s.p2_id : s.p1_id,
              result: "resign",
              finished_at: new Date().toISOString(),
            }
          : s,
      );
    },

    submitMove: async (payload, kind = "move") => {
      if (!session || !meId) return false;
      let seq: number;
      try {
        seq = nextGameMoveSeq([...moves, ...pendingMoves]);
      } catch {
        return false;
      }
      const optimistic: GameMove = {
        session_id: sessionId,
        seq,
        conversation_id: session.conversation_id,
        player_id: meId,
        kind,
        payload,
        created_at: new Date().toISOString(),
      };
      setPendingMoves((cur) => [...cur, optimistic]);
      const res = await submitGameMove(sessionId, seq, payload, kind);
      if ("error" in res) {
        setPendingMoves((cur) => cur.filter((m) => m.seq !== seq));
        if (res.error === "seq_conflict") {
          // Legacy/direct writer chiếm seq — refetch rồi caller tự retry.
          const fresh = await listGameMoves(sessionId);
          setMoves(fresh);
        }
        return false;
      }
      setPendingMoves((cur) => cur.filter((m) => m.seq !== seq));
      // RPC trả row có seq THẬT (có thể khác optimistic khi hai bên cùng đi).
      // Merge ngay để không chờ echo; realtime handler dedupe theo (session,seq).
      setMoves((cur) =>
        cur.some((m) => m.seq === res.move.seq)
          ? cur
          : [...cur, res.move].sort((a, b) => a.seq - b.seq),
      );
      return true;
    },
  };
}
