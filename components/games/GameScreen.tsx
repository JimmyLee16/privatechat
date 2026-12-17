"use client";
// GameScreen — màn ván /games/{sessionId}: header + trạng thái + board.
//
// Trạng thái theo session:
//   pending   → mình tạo: chờ bạn / mình được mời: nút Chấp nhận·Từ chối
//   active    → turn indicator + board dispatch theo game_type + nút Đầu hàng
//   finished  → banner kết quả (+ confetti/vibrate khi thắng) + Chơi lại
//   cancelled → banner huỷ
// Spectator (member khác / parent monitor): read-only, không nút.

import { Icon } from "@/components/ui/Icon";
import { useGameSession } from "@/lib/hooks/use-game-session";
import { GamesOff } from "./GamesOff";
import { useGamesEnabled } from "@/lib/games/enabled";
import { createGameSession } from "@/lib/games/api";
import {
  createPublicGameSession,
  hostConfirmJoin,
  joinPublicGame,
  releaseJoinSeat,
} from "@/lib/games/lobby";
import { getSupabase } from "@/lib/realtime/channels";
import { gameMeta } from "@/lib/games/registry";
import { showToast } from "@/lib/push/toast";
import { useChatStore } from "@/lib/stores/chat";
import { cn } from "@/lib/utils/cn";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import type { NRowState } from "@/lib/games/engines/nrow";
import type { C4State } from "@/lib/games/engines/connect4";
import type { MemoryState } from "@/lib/games/engines/memory";
import type { MathRaceState } from "@/lib/games/engines/mathrace";
import type { MancalaState } from "@/lib/games/engines/mancala";
import type { CheckersState } from "@/lib/games/engines/checkers";
import type { ChessState } from "@/lib/games/engines/chess";
import type { RpsState, RpsChoice } from "@/lib/games/engines/rps";
import type { BattleshipState } from "@/lib/games/engines/battleship";
import type { QuizState } from "@/lib/games/engines/quiz";
import type { WordchainState } from "@/lib/games/engines/wordchain";

// W0: lazy board theo game_type (code-split — plan §3.1) — chỉ tải board của
// ván đang mở. Props/components GIỮ NGUYÊN (contract §2.1), JSX trong
// board() switch không đổi.
const BoardLoading = () => (
  <div className="flex h-64 w-full items-center justify-center">
    <span className="animate-pulse text-3xl">🎮</span>
  </div>
);

const CaroBoard = dynamic(
  () => import("./boards/CaroBoard").then((m) => m.CaroBoard),
  { ssr: false, loading: BoardLoading },
);
const Connect4Board = dynamic(
  () => import("./boards/Connect4Board").then((m) => m.Connect4Board),
  { ssr: false, loading: BoardLoading },
);
const MemoryBoard = dynamic(
  () => import("./boards/MemoryBoard").then((m) => m.MemoryBoard),
  { ssr: false, loading: BoardLoading },
);
const MathRaceBoard = dynamic(
  () => import("./boards/MathRaceBoard").then((m) => m.MathRaceBoard),
  { ssr: false, loading: BoardLoading },
);
const MancalaBoard = dynamic(
  () => import("./boards/MancalaBoard").then((m) => m.MancalaBoard),
  { ssr: false, loading: BoardLoading },
);
const CheckersBoard = dynamic(
  () => import("./boards/CheckersBoard").then((m) => m.CheckersBoard),
  { ssr: false, loading: BoardLoading },
);
const RpsBoard = dynamic(
  () => import("./boards/RpsBoard").then((m) => m.RpsBoard),
  { ssr: false, loading: BoardLoading },
);
const BattleshipBoard = dynamic(
  () => import("./boards/BattleshipBoard").then((m) => m.BattleshipBoard),
  { ssr: false, loading: BoardLoading },
);
const QuizBoard = dynamic(
  () => import("./boards/QuizBoard").then((m) => m.QuizBoard),
  { ssr: false, loading: BoardLoading },
);
const WordchainBoard = dynamic(
  () => import("./boards/WordchainBoard").then((m) => m.WordchainBoard),
  { ssr: false, loading: BoardLoading },
);
const ChessBoard = dynamic(
  () => import("./boards/ChessBoard").then((m) => m.ChessBoard),
  { ssr: false, loading: BoardLoading },
);

function TurnChip({ label, active }: { label: string; active: boolean }) {
  return (
    <span
      className={cn(
        "rounded-full px-3 py-1 text-[12px] font-extrabold transition-all",
        active
          ? "bg-accent text-accent-ink shadow-md shadow-accent/25"
          : "bg-surface-2 text-foreground/45",
      )}
    >
      {label}
    </span>
  );
}

export function GameScreen({ sessionId }: { sessionId: string }) {
  const v = useGameSession(sessionId);
  const router = useRouter();
  const me = useChatStore((s) => s.me);
  const profiles = useChatStore((s) => s.profiles);
  const gamesOn = useGamesEnabled();
  const [rematching, setRematching] = useState(false);
  const [peerName, setPeerName] = useState<string | null>(null);

  const meta = v.session ? gameMeta(v.session.game_type) : null;
  const isPlayer = v.mySeat >= 0;
  const opponentId = v.session
    ? v.session.p1_id === me
      ? v.session.p2_id
      : v.session.p1_id
    : null;
  const opponentName =
    (opponentId ? profiles[opponentId]?.name : null) ?? peerName ?? "bạn";

  // Phòng public: đối thủ có thể không nằm trong profiles store → fetch trực
  // tiếp (profiles readable cho authenticated — chỉ lấy tên hiển thị).
  useEffect(() => {
    if (!opponentId || profiles[opponentId]?.name) return;
    let alive = true;
    void getSupabase()
      .from("profiles")
      .select("username, display_name")
      .eq("id", opponentId)
      .maybeSingle()
      .then(({ data }) => {
        if (alive && data) {
          setPeerName(
            (data as { display_name: string | null; username: string })
              .display_name ??
              (data as { username: string }).username,
          );
        }
      });
    return () => {
      alive = false;
    };
  }, [opponentId, profiles]);

  // Micro-joy: rung + 🎉 khi mình thắng (một lần khi outcome xuất hiện)
  const iWon = v.outcome?.winner_id === me && v.outcome?.result === "win";
  useEffect(() => {
    if (iWon) navigator.vibrate?.([60, 40, 60]);
  }, [iWon]);

  const rematch = async () => {
    const s = v.session;
    if (!s || rematching) return;
    setRematching(true);
    const res = s.conversation_id
      ? await createGameSession(s.conversation_id, s.game_type)
      : await createPublicGameSession(s.game_type, s.join_mode);
    setRematching(false);
    if ("error" in res) return showToast("😥 Không tạo được ván mới");
    // replace: ván cũ đã finished — back từ ván mới không nên rớt về nó
    router.replace(`/games/${res.sessionId}`);
  };

  const board = () => {
    const s = v.session;
    if (!s || !v.state) return null;
    switch (s.game_type) {
      case "caro3":
      case "gomoku":
        return (
          <CaroBoard
            state={v.state as NRowState}
            size={s.game_type === "caro3" ? 3 : 13}
            canPlay={v.isMyTurn}
            onCell={(cell) =>
              void v
                .submitMove({ cell })
                .then((ok) => !ok && showToast("Nước đi không hợp lệ"))
            }
          />
        );
      case "connect4":
        return (
          <Connect4Board
            state={v.state as C4State}
            canPlay={v.isMyTurn}
            onCol={(col) =>
              void v
                .submitMove({ col })
                .then((ok) => !ok && showToast("Nước đi không hợp lệ"))
            }
          />
        );
      case "memory":
        return (
          <MemoryBoard
            state={v.state as MemoryState}
            mySeat={v.mySeat}
            canPlay={v.isMyTurn}
            onCell={(cell) =>
              void v
                .submitMove({ cell })
                .then((ok) => !ok && showToast("Nước đi không hợp lệ"))
            }
          />
        );
      case "mathrace":
        return (
          <MathRaceBoard
            state={v.state as MathRaceState}
            seed={s.seed ?? 1}
            mySeat={v.mySeat}
            onDone={(correct, ms) =>
              void v
                .submitMove({ correct, ms }, "done")
                .then((ok) => !ok && showToast("Không nộp được bài"))
            }
          />
        );
      case "mancala":
        return (
          <MancalaBoard
            state={v.state as MancalaState}
            mySeat={v.mySeat}
            canPlay={v.isMyTurn}
            onMove={(pit, dir) =>
              void v
                .submitMove({ pit, dir })
                .then((ok) => !ok && showToast("Nước đi không hợp lệ"))
            }
          />
        );
      case "checkers":
        return (
          <CheckersBoard
            state={v.state as CheckersState}
            mySeat={v.mySeat}
            canPlay={v.isMyTurn}
            onMove={(from, to) =>
              void v
                .submitMove({ from, to })
                .then((ok) => !ok && showToast("Nước đi không hợp lệ"))
            }
          />
        );
      case "chess":
        return (
          <ChessBoard
            state={v.state as ChessState}
            mySeat={v.mySeat}
            canPlay={v.isMyTurn}
            onMove={(from, to, promotion) =>
              void v
                .submitMove({ from, to, promotion })
                .then((ok) => !ok && showToast("Nước đi không hợp lệ"))
            }
          />
        );
      case "rps":
        return (
          <RpsBoard
            state={v.state as RpsState}
            sessionId={s.id}
            mySeat={v.mySeat}
            active={s.status === "active" && isPlayer}
            onCommit={(hash) => void v.submitMove({ hash }, "commit")}
            onReveal={(choice: RpsChoice, nonce: string) =>
              void v.submitMove({ choice, nonce }, "reveal")
            }
          />
        );
      case "quiz":
        return (
          <QuizBoard
            state={v.state as QuizState}
            seed={s.seed ?? 1}
            mySeat={v.mySeat}
            onDone={(correct, ms) =>
              void v
                .submitMove({ correct, ms }, "done")
                .then((ok) => !ok && showToast("Không nộp được bài"))
            }
          />
        );
      case "wordchain":
        return (
          <WordchainBoard
            state={v.state as WordchainState}
            mySeat={v.mySeat}
            canPlay={isPlayer}
            onWord={(word) => v.submitMove({ word })}
            onClaim={() => void v.submitMove({ claim: true })}
          />
        );
      case "battleship":
        return (
          <BattleshipBoard
            state={v.state as BattleshipState}
            sessionId={s.id}
            mySeat={v.mySeat}
            active={s.status === "active" && isPlayer}
            onCommit={(hash) => void v.submitMove({ hash }, "commit")}
            onFire={(cell) => void v.submitMove({ cell }, "move")}
            onReport={(hit) => void v.submitMove({ hit }, "setup")}
            onReveal={(layout, nonce) =>
              void v.submitMove({ layout, nonce }, "reveal")
            }
          />
        );
      default:
        return (
          <div className="rounded-3xl border border-line bg-surface p-8 text-center">
            <div className="text-4xl">🚧</div>
            <div className="mt-2 text-[14px] font-bold text-foreground/60">
              Game này sắp ra mắt!
            </div>
          </div>
        );
    }
  };

  /* ---- header ---- */
  const header = (
    <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-line bg-background/90 px-3 backdrop-blur-xl safe-top">
      <button
        type="button"
        aria-label="Quay lại"
        onClick={() => router.back()}
        className="flex h-11 w-11 items-center justify-center rounded-full text-foreground/70 transition-all hover:bg-surface active:scale-95"
      >
        <Icon name="back" size={20} />
      </button>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="text-xl">{meta?.emoji ?? "🎮"}</span>
        <span className="truncate text-[16px] font-extrabold">
          {meta?.name ?? "Trò chơi"}
        </span>
        {v.session?.status === "active" && isPlayer ? (
          v.isMyTurn ? (
            <TurnChip label="Tới lượt bạn" active />
          ) : (
            <TurnChip label={`Lượt ${opponentName}`} active={false} />
          )
        ) : null}
      </div>
      {v.session?.status === "active" && isPlayer ? (
        <button
          type="button"
          onClick={() => void v.resign()}
          className="flex h-11 items-center rounded-full border border-line bg-surface px-3.5 text-[12px] font-bold text-foreground/60 transition-all active:scale-95"
        >
          🏳️ Đầu hàng
        </button>
      ) : null}
    </header>
  );

  /* ---- gate: parent tắt games_enabled ---- */
  if (gamesOn === false) return <GamesOff />;

  /* ---- loading / not found ---- */
  if (v.loading && !v.session) {
    return (
      <div className="flex min-h-dvh flex-col bg-background">
        {header}
        <div className="flex flex-1 items-center justify-center">
          <span className="animate-pulse text-4xl">🎮</span>
        </div>
      </div>
    );
  }
  if (!v.session) {
    return (
      <div className="flex min-h-dvh flex-col bg-background">
        {header}
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <span className="text-5xl">🔍</span>
          <p className="text-[15px] font-bold text-foreground/60">
            Không tìm thấy ván này
          </p>
        </div>
      </div>
    );
  }

  const s = v.session;

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      {header}
      <div className="mx-auto flex w-full max-w-[720px] flex-1 flex-col items-center justify-center gap-4 px-3 py-4 sm:px-4 sm:py-6 lg:max-w-[880px]">
        {/* pending: private = invite accept/cancel; public = lobby room
            (host chờ người vào / duyệt joiner, joiner chờ duyệt, peer join) */}
        {s.status === "pending" ? (
          <div className="flex w-full max-w-[420px] flex-col items-center gap-4 rounded-3xl border border-line bg-surface p-8 text-center">
            <span className="animate-bounce text-5xl">{meta?.emoji}</span>
            {s.visibility === "public" ? (
              s.p1_id === me ? (
                s.p2_id ? (
                  // host: có người xin vào (join_mode=confirm)
                  <>
                    <p className="text-[15px] font-bold">
                      🔔 {opponentName} muốn vào chơi {meta?.name}!
                    </p>
                    <div className="flex gap-3">
                      <button
                        type="button"
                        onClick={() => void releaseJoinSeat(s.id)}
                        className="h-11 rounded-full border border-line bg-surface-2 px-6 text-[13px] font-bold text-foreground/70 transition-all active:scale-95"
                      >
                        Từ chối
                      </button>
                      <button
                        type="button"
                        onClick={() => void hostConfirmJoin(s.id)}
                        className="conv-own flex h-11 items-center rounded-full px-7 text-[14px] font-extrabold text-white shadow-lg transition-all active:scale-95"
                      >
                        Cho vào ✅
                      </button>
                    </div>
                  </>
                ) : (
                  // host: phòng đang mở chờ người
                  <>
                    <p className="text-[15px] font-bold">
                      🏟️ Phòng đang mở trong sảnh
                    </p>
                    <p className="text-[12px] font-semibold text-foreground/50">
                      {s.join_mode === "confirm"
                        ? "Bạn bè xin vào sẽ hiện ở đây để bạn duyệt"
                        : "Bạn bè vào sảnh là chơi được ngay"}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        void v.cancel().then(() => router.replace("/games"))
                      }
                      className="h-11 rounded-full border border-line bg-surface-2 px-6 text-[13px] font-bold text-foreground/70 transition-all active:scale-95"
                    >
                      Đóng phòng
                    </button>
                  </>
                )
              ) : s.p2_id === me ? (
                // joiner: đã xin vào, chờ host duyệt
                <>
                  <p className="text-[15px] font-bold">
                    ⏳ Đã xin vào — chờ {opponentName} duyệt
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      void releaseJoinSeat(s.id).then(() =>
                        router.replace("/games"),
                      )
                    }
                    className="h-11 rounded-full border border-line bg-surface-2 px-6 text-[13px] font-bold text-foreground/70 transition-all active:scale-95"
                  >
                    Rút yêu cầu
                  </button>
                </>
              ) : s.p2_id ? (
                // peer khác: ghế đã có người claim, chờ host
                <p className="text-[15px] font-bold text-foreground/60">
                  Có người đang xin vào — chờ host duyệt
                </p>
              ) : (
                // peer: ghế trống → vào chơi / xin vào
                <>
                  <p className="text-[15px] font-bold">
                    Phòng {meta?.name} của {opponentName}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      void joinPublicGame(s).then((res) => {
                        if (res === "waiting") {
                          showToast("⏳ Đã gửi yêu cầu — chờ host duyệt nhé!");
                        } else if (res && typeof res === "object") {
                          showToast("😥 Có người vào trước rồi!");
                        }
                      })
                    }
                    className="conv-own flex h-11 items-center rounded-full px-7 text-[14px] font-extrabold text-white shadow-lg transition-all active:scale-95"
                  >
                    {s.join_mode === "confirm" ? "Xin vào 🛡️" : "Vào chơi 🎮"}
                  </button>
                </>
              )
            ) : s.created_by === me ? (
              <>
                <p className="text-[15px] font-bold">
                  Đang chờ {opponentName} nhận lời…
                </p>
                <button
                  type="button"
                  onClick={() => void v.cancel().then(() => router.back())}
                  className="h-11 rounded-full border border-line bg-surface-2 px-6 text-[13px] font-bold text-foreground/70 transition-all active:scale-95"
                >
                  Huỷ lời mời
                </button>
              </>
            ) : (
              <>
                <p className="text-[15px] font-bold">
                  {opponentName} mời bạn chơi {meta?.name}! {meta?.emoji}
                </p>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => void v.cancel().then(() => router.back())}
                    className="h-11 rounded-full border border-line bg-surface-2 px-6 text-[13px] font-bold text-foreground/70 transition-all active:scale-95"
                  >
                    Từ chối
                  </button>
                  <button
                    type="button"
                    onClick={() => void v.accept()}
                    className="conv-own flex h-11 items-center rounded-full px-7 text-[14px] font-extrabold text-white shadow-lg transition-all active:scale-95"
                  >
                    Chơi ngay 🎮
                  </button>
                </div>
              </>
            )}
          </div>
        ) : null}

        {/* finished / cancelled banner */}
        {s.status === "finished" ? (
          <div className="w-full max-w-[420px] rounded-3xl border border-line bg-surface p-5 text-center">
            <div className="text-4xl">
              {iWon ? "🎉" : s.winner_id ? "😝" : "🤝"}
            </div>
            <div className="mt-1 text-[17px] font-black">
              {s.result === "no_contest"
                ? "Ván không hợp lệ — không có người thắng"
                : s.result === "resign" && s.winner_id === me
                  ? "Đối thủ đầu hàng — bạn thắng!"
                : s.result === "resign"
                  ? "Bạn đã đầu hàng"
                  : s.winner_id === me
                    ? "Bạn thắng! Xuất sắc 🎉"
                    : s.winner_id
                      ? `${opponentName} thắng rồi!`
                      : "Hoà! 🤝"}
            </div>
            {isPlayer ? (
              <button
                type="button"
                disabled={rematching}
                onClick={() => void rematch()}
                className="conv-own mt-3 h-11 rounded-full px-7 text-[14px] font-extrabold text-white shadow-lg transition-all active:scale-95 disabled:opacity-50"
              >
                {rematching ? "⏳ Đang tạo…" : "🔄 Chơi lại"}
              </button>
            ) : null}
          </div>
        ) : s.status === "cancelled" ? (
          <div className="w-full max-w-[420px] rounded-3xl border border-line bg-surface p-5 text-center text-[15px] font-bold text-foreground/60">
            Lời mời đã huỷ 🙅
          </div>
        ) : null}

        {/* board — active + replay (finished cũng render ván cuối).
            Wrapper theme: nền gradient nhẹ theo chủ đề game (GameMeta.theme). */}
        {s.status === "active" || s.status === "finished" ? (
          <div className={cn("w-full rounded-3xl p-3 sm:p-5", meta?.theme)}>
            {board()}
          </div>
        ) : null}

        {v.invalidCount > 0 ? (
          <p className="text-[12px] font-semibold text-amber-400">
            ⚠️ {v.invalidCount} nước đi không hợp lệ đã bị bỏ qua
          </p>
        ) : null}
      </div>
    </div>
  );
}
