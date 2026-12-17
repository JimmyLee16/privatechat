"use client";

// Call logs — metadata bảng call_logs (không nội dung, RLS cl_select:
// member conv hoặc parent-monitor mới đọc được). 2 use-case:
//   • useConvCallLogs(convId) — merge vào timeline chat 1-1 (MessageList)
//   • useMyCallLogs()         — trang /calls lịch sử gọi của mình
// Realtime qua channel PUBLIC (giống call-logs-inbox): miễn realtime.messages
// authz; source-table RLS vẫn lọc rows theo JWT subscriber.
// Pagination: cả 2 đều cursor-based (started_at < oldest đang giữ) — conv
// triệu call cũng chỉ đi từng trang PAGE.

import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabase, registerChannel } from "@/lib/realtime/channels";
import { useChatStore } from "@/lib/stores/chat";
import type { CallLogLike } from "@/components/call/CallLogItem";

const COLS =
  "id, conversation_id, caller_id, callee_id, media, status, started_at, answered_at, ended_at";
const PAGE = 50;
const MY_PAGE = 100;

type CallLogRow = Omit<CallLogLike, "caller" | "callee">;

/** Upsert row vào list desc theo started_at. */
function upsertLog(list: CallLogRow[], row: CallLogRow): CallLogRow[] {
  const i = list.findIndex((x) => x.id === row.id);
  const next =
    i < 0 ? [row, ...list] : list.map((x) => (x.id === row.id ? row : x));
  return next.sort((a, b) => (a.started_at < b.started_at ? 1 : -1));
}

/** call_logs của 1 conv — trang mới nhất + loadOlder + live update. */
export function useConvCallLogs(convId: string | undefined): {
  logs: CallLogRow[];
  hasMore: boolean;
  loadingOlder: boolean;
  loadOlder: () => void;
} {
  const me = useChatStore((s) => s.me);
  const [logs, setLogs] = useState<CallLogRow[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);

  // Reset khi đổi conv/me — adjust-during-render (không setState sync trong effect).
  const key = `${convId ?? ""}|${me ?? ""}`;
  const [prevKey, setPrevKey] = useState(key);
  if (prevKey !== key) {
    setPrevKey(key);
    setLogs([]);
    setHasMore(true);
    setLoadingOlder(false);
  }

  useEffect(() => {
    if (!convId || !me) return;
    let alive = true;
    const sb = getSupabase();
    void sb
      .from("call_logs")
      .select(COLS)
      .eq("conversation_id", convId)
      .order("started_at", { ascending: false })
      .limit(PAGE)
      .then(({ data, error }) => {
        if (error) {
          console.warn("[useConvCallLogs] fetch failed:", error.message);
          return;
        }
        if (alive) {
          setLogs((data ?? []) as CallLogRow[]);
          setHasMore((data ?? []).length >= PAGE);
        }
      });

    const unreg = registerChannel({
      topic: `pgcl:${convId}`,
      options: { config: { private: false } },
      setup: (ch) =>
        ch.on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "call_logs",
            filter: `conversation_id=eq.${convId}`,
          },
          (p) => {
            if (!alive) return;
            if (p.eventType === "DELETE") {
              const id = (p.old as { id?: string }).id;
              if (id) setLogs((l) => l.filter((x) => x.id !== id));
              return;
            }
            const row = p.new as CallLogRow;
            setLogs((l) => upsertLog(l, row));
          },
        ),
    });
    return () => {
      alive = false;
      unreg();
    };
  }, [convId, me]);

  const logsRef = useRef(logs);
  useEffect(() => {
    logsRef.current = logs;
  }, [logs]);

  const loadOlder = useCallback(() => {
    if (!convId || !me) return;
    const oldest = logsRef.current[logsRef.current.length - 1]?.started_at;
    if (!oldest) return;
    const sb = getSupabase();
    setLoadingOlder(true);
    void sb
      .from("call_logs")
      .select(COLS)
      .eq("conversation_id", convId)
      .lt("started_at", oldest)
      .order("started_at", { ascending: false })
      .limit(PAGE)
      .then(({ data, error }) => {
        setLoadingOlder(false);
        if (error) {
          console.warn("[useConvCallLogs] loadOlder failed:", error.message);
          return;
        }
        const rows = (data ?? []) as CallLogRow[];
        if (rows.length < PAGE) setHasMore(false);
        if (rows.length) {
          setLogs((l) => {
            const seen = new Set(l.map((x) => x.id));
            return [...l, ...rows.filter((r) => !seen.has(r.id))].sort(
              (a, b) => (a.started_at < b.started_at ? 1 : -1),
            );
          });
        }
      });
  }, [convId, me]);

  return { logs, hasMore, loadingOlder, loadOlder };
}

export interface MyCallLog extends CallLogLike {
  /** user_id của phía bên kia (DM-only calls) */
  peerId: string;
}

/**
 * Toàn bộ call_logs của mình (caller ∨ callee) cho trang /calls —
 * join profile cả 2 phía, live refresh khi có row mới/update.
 * loadMore: cursor = started_at của row cũ nhất đang giữ.
 */
export function useMyCallLogs(): {
  logs: MyCallLog[];
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  refresh: () => void;
} {
  const me = useChatStore((s) => s.me);
  const [logs, setLogs] = useState<MyCallLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  /** Join profiles của cả 2 phía cho 1 batch rows. */
  const mapRows = useCallback(
    async (rows: CallLogRow[]): Promise<MyCallLog[]> => {
      if (!me || rows.length === 0) return [];
      const sb = getSupabase();
      const ids = [
        ...new Set(rows.flatMap((r) => [r.caller_id, r.callee_id])),
      ];
      const profMap: Record<
        string,
        { display_name: string | null; avatar_emoji: string | null }
      > = {};
      if (ids.length) {
        const { data: profs } = await sb
          .from("profiles")
          .select("id, display_name, avatar_emoji")
          .in("id", ids);
        for (const p of profs ?? [])
          profMap[p.id] = {
            display_name: p.display_name,
            avatar_emoji: p.avatar_emoji,
          };
      }
      return rows.map((r) => ({
        ...r,
        caller: profMap[r.caller_id] ?? null,
        callee: profMap[r.callee_id] ?? null,
        peerId: r.caller_id === me ? r.callee_id : r.caller_id,
      }));
    },
    [me],
  );

  const refresh = useCallback(async () => {
    if (!me) return;
    const sb = getSupabase();
    const { data, error } = await sb
      .from("call_logs")
      .select(COLS)
      .or(`caller_id.eq.${me},callee_id.eq.${me}`)
      .order("started_at", { ascending: false })
      .limit(MY_PAGE);
    if (error) {
      console.warn("[useMyCallLogs] fetch failed:", error.message);
      setLoading(false);
      return;
    }
    const rows = (data ?? []) as CallLogRow[];
    const mapped = await mapRows(rows);
    // Merge — KHÔNG replace: giữ các trang cũ hơn user đã load qua loadMore.
    setLogs((prev) => {
      const byId = new Map(prev.map((x) => [x.id, x] as const));
      for (const r of mapped) byId.set(r.id, r);
      return [...byId.values()].sort((a, b) =>
        a.started_at < b.started_at ? 1 : -1,
      );
    });
    setLoading(false);
  }, [me, mapRows]);

  const loadMore = useCallback(() => {
    if (!me) return;
    const sb = getSupabase();
    setLoadingMore(true);
    const oldest = logs[logs.length - 1]?.started_at;
    if (!oldest) {
      setLoadingMore(false);
      return;
    }
    void sb
      .from("call_logs")
      .select(COLS)
      .or(`caller_id.eq.${me},callee_id.eq.${me}`)
      .lt("started_at", oldest)
      .order("started_at", { ascending: false })
      .limit(MY_PAGE)
      .then(async ({ data, error }) => {
        setLoadingMore(false);
        if (error) {
          console.warn("[useMyCallLogs] loadMore failed:", error.message);
          return;
        }
        const rows = (data ?? []) as CallLogRow[];
        if (rows.length < MY_PAGE) setHasMore(false);
        if (rows.length) {
          const mapped = await mapRows(rows);
          setLogs((l) => {
            const seen = new Set(l.map((x) => x.id));
            return [...l, ...mapped.filter((r) => !seen.has(r.id))].sort(
              (a, b) => (a.started_at < b.started_at ? 1 : -1),
            );
          });
        }
      });
  }, [me, logs, mapRows]);

  // loading reset khi đổi me — adjust-during-render.
  const [prevMe, setPrevMe] = useState(me);
  if (prevMe !== me) {
    setPrevMe(me);
    setLoading(true);
    setHasMore(true);
  }

  useEffect(() => {
    if (!me) return;
    // Defer fetch ra khỏi effect body — setState trong refresh không được
    // chạy synchronous trong effect (react-hooks/set-state-in-effect).
    const t = setTimeout(() => void refresh(), 0);
    // Live — 2 binding (caller ∨ callee) trên 1 public channel; bất kỳ
    // change nào → refetch (đơn giản + đủ tần suất).
    const unreg = registerChannel({
      topic: `callhist:${me}`,
      options: { config: { private: false } },
      setup: (ch) => {
        const on = (filter: string) =>
          ch.on(
            "postgres_changes",
            { event: "*", schema: "public", table: "call_logs", filter },
            () => void refresh(),
          );
        on(`caller_id=eq.${me}`);
        on(`callee_id=eq.${me}`);
      },
    });
    return () => {
      clearTimeout(t);
      unreg();
    };
  }, [me, refresh]);

  return {
    logs,
    loading: loading && !!me,
    hasMore,
    loadingMore,
    loadMore,
    refresh: () => void refresh(),
  };
}
