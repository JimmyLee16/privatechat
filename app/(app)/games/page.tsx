"use client";
// /games — lobby: ván đang chơi/lời mời + catalog game.
// 2P: tạo ván từ trong cuộc trò chuyện (sheet [+] → 🎮) vì cần conv để mời;
// lobby chỉ list ván hiện có + hướng dẫn. Solo → /games/play (G4).

import { Icon } from "@/components/ui/Icon";
import { CreateRoomSheet } from "@/components/games/CreateRoomSheet";
import { GamesOff } from "@/components/games/GamesOff";
import { LeaderboardSection } from "@/components/games/LeaderboardSection";
import { LobbySection } from "@/components/games/LobbySection";
import { useGamesEnabled } from "@/lib/games/enabled";
import { GAME_META, gameMeta } from "@/lib/games/meta";
import { listMyGameSessions } from "@/lib/games/api";
import { useChatStore } from "@/lib/stores/chat";
import { cn } from "@/lib/utils/cn";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GameSession, GameType } from "@/lib/games/types";

export default function GamesLobby() {
  const router = useRouter();
  const me = useChatStore((s) => s.me);
  const gamesOn = useGamesEnabled();
  const [sessions, setSessions] = useState<GameSession[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [createRoom, setCreateRoom] = useState(false);

  useEffect(() => {
    let alive = true;
    void listMyGameSessions().then((rows) => {
      if (alive) {
        setSessions(rows);
        setLoaded(true);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  // Prefetch theo intent + idle budget: mỗi idle callback tối đa một route,
  // nhưng queue vẫn drain hết để giữ warm cache cho offline như trước.
  const prefetchedSolo = useRef<Set<GameType>>(new Set());
  const soloPrefetchQueue = useRef<GameType[]>([]);
  const prefetchSolo = useCallback(
    (type: GameType) => {
      if (prefetchedSolo.current.has(type)) return;
      prefetchedSolo.current.add(type);
      // Intent được ưu tiên, không bị chờ sau các route trong idle queue.
      soloPrefetchQueue.current = soloPrefetchQueue.current.filter(
        (queued) => queued !== type,
      );
      router.prefetch(`/games/play/${type}`);
    },
    [router],
  );

  useEffect(() => {
    soloPrefetchQueue.current = GAME_META.filter(
      (g) => g.solo && g.implemented && !prefetchedSolo.current.has(g.type),
    ).map((g) => g.type);
    let cancelled = false;
    let idleId: number | null = null;
    let fallbackId: ReturnType<typeof setTimeout> | null = null;

    const schedule = () => {
      if (
        cancelled ||
        soloPrefetchQueue.current.length === 0 ||
        idleId !== null ||
        fallbackId !== null
      ) {
        return;
      }
      if ("requestIdleCallback" in window) {
        // Timeout là ngân sách tiến độ, vẫn chỉ một route mỗi lần chạy.
        idleId = window.requestIdleCallback(run, { timeout: 2000 });
      } else {
        fallbackId = setTimeout(() => run(), 250);
      }
    };

    const run = (deadline?: IdleDeadline) => {
      idleId = null;
      fallbackId = null;
      if (cancelled) return;
      if (deadline && !deadline.didTimeout && deadline.timeRemaining() < 4) {
        schedule();
        return;
      }
      const next = soloPrefetchQueue.current.shift();
      if (next) prefetchSolo(next);
      schedule();
    };

    schedule();
    return () => {
      cancelled = true;
      if (idleId !== null) window.cancelIdleCallback(idleId);
      if (fallbackId !== null) clearTimeout(fallbackId);
      soloPrefetchQueue.current = [];
    };
  }, [prefetchSolo]);

  if (gamesOn === false) return <GamesOff />;

  const solo = GAME_META.filter((g) => g.solo);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-line bg-background/90 px-3 backdrop-blur-xl safe-top">
        <button
          type="button"
          aria-label="Quay lại"
          // back() sẽ rớt về ván vừa chơi (/games/[id] nằm trên stack) —
          // lobby luôn về /chats, replace để không chồng entry
          onClick={() => router.replace("/chats")}
          className="flex h-11 w-11 items-center justify-center rounded-full text-foreground/70 transition-all hover:bg-surface active:scale-95"
        >
          <Icon name="back" size={20} />
        </button>
        <span className="text-xl">🎮</span>
        <span className="text-[16px] font-extrabold">Trò chơi</span>
      </header>

      <div className="mx-auto w-full max-w-[720px] flex-1 overflow-y-auto px-4 pb-8 lg:max-w-[900px]">
        {/* ván đang chơi / lời mời */}
        <h2 className="pt-5 pb-2 text-[13px] font-extrabold tracking-wide text-foreground/50 uppercase">
          Ván của bạn
        </h2>
        {!loaded ? (
          <div className="flex justify-center py-6">
            <span className="animate-pulse text-3xl">🎮</span>
          </div>
        ) : sessions.length === 0 ? (
          <p className="rounded-2xl border border-line bg-surface/60 px-4 py-5 text-center text-[13px] font-semibold text-foreground/45">
            Chưa có ván nào — mời bạn bè chơi trong cuộc trò chuyện nhé!
          </p>
        ) : (
          <div className="flex flex-col gap-2 sm:grid sm:grid-cols-2">
            {sessions.map((s) => {
              const m = gameMeta(s.game_type);
              const invited = s.status === "pending" && s.created_by !== me;
              return (
                <Link
                  key={s.id}
                  href={`/games/${s.id}`}
                  className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3 transition-all active:scale-[0.98]"
                >
                  <span
                    className={`flex h-11 w-11 items-center justify-center rounded-xl text-xl ${m.bg}`}
                  >
                    {m.emoji}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-extrabold">
                      {m.name}
                    </div>
                    <div className="text-[11px] font-semibold text-foreground/45">
                      {invited
                        ? "🎮 Lời mời — chạm để nhận"
                        : s.status === "pending"
                          ? "⏳ Đang chờ bạn chấp nhận"
                          : "▶️ Đang đánh"}
                    </div>
                  </div>
                  <span
                    className={cn(
                      "rounded-full px-3 py-1 text-[11px] font-extrabold",
                      invited || s.status === "active"
                        ? "bg-accent/15 text-accent"
                        : "bg-surface-2 text-foreground/45",
                    )}
                  >
                    {invited ? "Vào" : s.status === "active" ? "Tiếp" : "Chờ"}
                  </span>
                </Link>
              );
            })}
          </div>
        )}

        {/* catalog solo */}
        <h2 className="pt-6 pb-2 text-[13px] font-extrabold tracking-wide text-foreground/50 uppercase">
          Chơi một mình
        </h2>
        <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
          {solo.map((g) => {
            const onIntent = g.implemented
              ? () => prefetchSolo(g.type)
              : undefined;
            return (
              <button
                key={g.type}
                type="button"
                disabled={!g.implemented}
                onPointerEnter={onIntent}
                onPointerDown={onIntent}
                onFocus={onIntent}
                onClick={
                  g.implemented
                    ? () => router.push(`/games/play/${g.type}`)
                    : undefined
                }
                className={cn(
                  "flex flex-col items-center gap-2 rounded-3xl border border-line bg-surface-2/50 p-4",
                  g.implemented
                    ? "transition-all hover:bg-surface-2 active:scale-95"
                    : "opacity-45",
                )}
              >
                <span
                  className={`flex h-12 w-12 items-center justify-center rounded-2xl text-2xl ${g.bg}`}
                >
                  {g.emoji}
                </span>
                <span className="text-[12px] font-extrabold">{g.name}</span>
                <span className="text-center text-[10px] leading-tight font-medium text-foreground/45">
                  {g.implemented ? g.hint : "Sắp ra mắt"}
                </span>
              </button>
            );
          })}
        </div>

        {/* sảnh chung — phòng public của contact đã duyệt + family */}
        <LobbySection onCreateRoom={() => setCreateRoom(true)} />

        {/* bảng xếp hạng trong vòng quen biết */}
        <LeaderboardSection />
      </div>
      <CreateRoomSheet open={createRoom} onClose={() => setCreateRoom(false)} />
    </div>
  );
}
