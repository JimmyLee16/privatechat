"use client";
// LobbySection — "🏟️ Sảnh chung" trên /games: phòng public của lobby peers
// (contact đã duyệt + family). Realtime postgres_changes pgc:lobby + số peer
// online qua scoped presence (M12 — không còn presence:lobby public).
// Join = claim ghế p2 (open → chơi luôn, confirm → chờ host duyệt).

import { EmojiAvatar, timeAgo } from "@/components/family/_shared";
import { cn } from "@/lib/utils/cn";
import {
  joinPublicGame,
  listLobbySessions,
  releaseJoinSeat,
  subscribeLobby,
  type LobbyRoom,
} from "@/lib/games/lobby";
import { gameMeta } from "@/lib/games/meta";
import { usePresence } from "@/lib/hooks/use-presence";
import { showToast } from "@/lib/push/toast";
import { onResumed } from "@/lib/realtime/channels";
import { useChatStore } from "@/lib/stores/chat";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

/** API trả object mới mỗi lần; so sánh payload để không render lại khi lobby
 *  không đổi. listLobbySessions giới hạn 30 phòng nên phép so sánh này nhỏ. */
const sameLobbyRooms = (
  previous: LobbyRoom[] | null,
  next: LobbyRoom[],
): boolean =>
  previous !== null && JSON.stringify(previous) === JSON.stringify(next);

export function LobbySection({
  onCreateRoom,
}: {
  onCreateRoom: () => void;
}) {
  const router = useRouter();
  const me = useChatStore((s) => s.me);
  const [rooms, setRooms] = useState<LobbyRoom[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // M12: không còn presence:lobby (public channel lộ online-status cho
  // strangers) — đếm online trong sảnh từ scoped presence store: peers của
  // lobby (host + ghế p2 của các phòng đang hiện) phần lớn đã được cover bởi
  // auto scopes presence:dm:* / presence:fam:*. Peer không thuộc scope nào
  // → hiện offline (trade-off đã chấp nhận).
  const presence = usePresence();

  // Một request tại một thời điểm; realtime burst chỉ tạo một trailing fetch.
  // Scheduler sống trong effect để teardown huỷ timer và chặn setState sau unmount.
  const scheduleRefetch = useRef<(delay?: number) => void>(() => {});
  const refetch = useCallback((delay = 0) => {
    scheduleRefetch.current(delay);
  }, []);

  useEffect(() => {
    let alive = true;
    let inFlight = false;
    let queued = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const schedule = (delay = 150) => {
      if (!alive) return;
      if (inFlight) {
        queued = true;
        return;
      }
      // Giữ window hiện tại thay vì reset liên tục khi realtime spam.
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, delay);
    };

    const run = async () => {
      if (!alive) return;
      if (inFlight) {
        queued = true;
        return;
      }
      inFlight = true;
      try {
        const next = await listLobbySessions();
        if (alive) {
          setRooms((previous) =>
            sameLobbyRooms(previous, next) ? previous : next,
          );
        }
      } catch {
        // Giữ snapshot cuối khi mạng lỗi; realtime/resume sau sẽ thử lại.
      } finally {
        inFlight = false;
        if (queued && alive) {
          queued = false;
          schedule(0);
        }
      }
    };

    scheduleRefetch.current = schedule;
    void run();
    const unSub = subscribeLobby(() => refetch(150));
    const unResumed = onResumed(() => refetch(0));
    return () => {
      alive = false;
      if (timer !== null) clearTimeout(timer);
      scheduleRefetch.current = () => {};
      unSub();
      unResumed();
    };
  }, [refetch]);

  // distinct lobby peers ≠ mình, đang online theo scoped presence.
  const online = (() => {
    const ids = new Set<string>();
    for (const r of rooms ?? []) {
      if (r.session.created_by !== me) ids.add(r.session.created_by);
      if (r.session.p2_id && r.session.p2_id !== me) ids.add(r.session.p2_id);
    }
    let n = 0;
    for (const id of ids) if (presence[id] === "online") n++;
    return n;
  })();

  const join = async (room: LobbyRoom) => {
    if (busy) return;
    setBusy(room.session.id);
    const res = await joinPublicGame(room.session);
    setBusy(null);
    if (res === "joined") {
      router.push(`/games/${room.session.id}`);
    } else if (res === "waiting") {
      showToast("⏳ Đã gửi yêu cầu — chờ host duyệt nhé!");
      void refetch();
    } else if (res && "error" in res) {
      showToast(
        res.error === "room_taken"
          ? "😅 Có người vào trước rồi!"
          : "😥 Không vào được phòng",
      );
      void refetch();
    }
  };

  const withdraw = async (room: LobbyRoom) => {
    if (busy) return;
    setBusy(room.session.id);
    await releaseJoinSeat(room.session.id);
    setBusy(null);
    void refetch();
  };

  return (
    <section>
      <div className="flex items-center justify-between pt-6 pb-2">
        <h2 className="text-[13px] font-extrabold tracking-wide text-foreground/50 uppercase">
          🏟️ Sảnh chung
        </h2>
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[10px] font-extrabold text-emerald-400">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
            {online} đang online
          </span>
          <button
            type="button"
            onClick={onCreateRoom}
            className="conv-own flex h-9 items-center gap-1 rounded-full px-4 text-[12px] font-extrabold text-white shadow-md transition-all active:scale-95"
          >
            + Tạo phòng
          </button>
        </div>
      </div>

      {rooms === null ? (
        <div className="flex justify-center py-5">
          <span className="animate-pulse text-2xl">🏟️</span>
        </div>
      ) : rooms.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line bg-surface/40 px-4 py-5 text-center text-[12px] font-semibold text-foreground/45">
          Chưa có phòng nào mở — tạo phòng đầu tiên để bạn bè vào chơi!
        </p>
      ) : (
        <div className="flex flex-col gap-2 sm:grid sm:grid-cols-2">
          {rooms.map((room) => {
            const s = room.session;
            const meta = gameMeta(s.game_type);
            const isHost = s.created_by === me;
            const isP2 = s.p2_id === me;
            const isPlayer = s.p1_id === me || isP2;

            let cta: React.ReactNode;
            if (s.status === "active") {
              cta = (
                <Link
                  href={`/games/${s.id}`}
                  className={cn(
                    "rounded-full px-4 py-2 text-[12px] font-extrabold transition-all active:scale-95",
                    isPlayer
                      ? "conv-own text-white shadow-md"
                      : "bg-surface-2 text-foreground/70",
                  )}
                >
                  {isPlayer ? "Tiếp tục" : "👁 Xem"}
                </Link>
              );
            } else if (isHost) {
              cta = (
                <Link
                  href={`/games/${s.id}`}
                  className="rounded-full bg-amber-400/15 px-4 py-2 text-[12px] font-extrabold text-amber-400 transition-all active:scale-95"
                >
                  {s.p2_id ? "🔔 Có người vào!" : "Phòng của bạn"}
                </Link>
              );
            } else if (isP2) {
              // đã claim ghế (confirm mode) — chờ host duyệt
              cta = (
                <div className="flex items-center gap-1.5">
                  <Link
                    href={`/games/${s.id}`}
                    className="rounded-full bg-surface-2 px-3.5 py-2 text-[11px] font-extrabold text-foreground/60"
                  >
                    ⏳ Chờ duyệt
                  </Link>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void withdraw(room)}
                    className="rounded-full border border-line px-3 py-2 text-[11px] font-bold text-foreground/50 transition-all active:scale-95 disabled:opacity-50"
                  >
                    Rút
                  </button>
                </div>
              );
            } else if (s.p2_id) {
              cta = (
                <span className="rounded-full bg-surface-2 px-3.5 py-2 text-[11px] font-bold text-foreground/40">
                  Chờ duyệt…
                </span>
              );
            } else {
              cta = (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void join(room)}
                  className="conv-own rounded-full px-5 py-2 text-[12px] font-extrabold text-white shadow-md transition-all active:scale-95 disabled:opacity-50"
                >
                  {busy === s.id
                    ? "…"
                    : s.join_mode === "confirm"
                      ? "Xin vào"
                      : "Vào chơi"}
                </button>
              );
            }

            return (
              <div
                key={s.id}
                className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3"
              >
                <EmojiAvatar
                  emoji={room.hostEmoji}
                  bg={room.hostBg}
                  path={room.hostAvatarUrl}
                  size={44}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-lg">{meta.emoji}</span>
                    <span className="truncate text-[14px] font-extrabold">
                      {meta.name}
                    </span>
                  </div>
                  <div className="truncate text-[11px] font-semibold text-foreground/45">
                    {isHost ? "Phòng của bạn" : `của ${room.hostName}`} ·{" "}
                    {timeAgo(s.created_at)}
                  </div>
                </div>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold",
                    s.join_mode === "open"
                      ? "bg-emerald-500/15 text-emerald-400"
                      : "bg-violet-500/15 text-violet-400",
                  )}
                >
                  {s.join_mode === "open" ? "Vào luôn" : "Chờ duyệt"}
                </span>
                {cta}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
