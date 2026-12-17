"use client";
// /games/play/{type} — solo games (g2048/mines/flappy/sudoku/simon + W3:
// snake/breakout). Không session/DB: chơi local, xong → kỷ lục Dexie + nút
// "Khoe điểm" (ShareScoreSheet → shareGameScore → message E2E vào conv chọn).
//
// W0: dynamic import từng game (code-split — docs/games-polish-plan.md §3.1)
// + gate meta.implemented cho game pre-register (snake/breakout → "Sắp ra
// mắt" khi deep-link; lobby đã disable nút).

import { Icon } from "@/components/ui/Icon";
import { GamesOff } from "@/components/games/GamesOff";
import { useGamesEnabled } from "@/lib/games/enabled";
import { ShareScoreSheet } from "@/components/games/solo/ShareScoreSheet";
import { getMeta, setMeta } from "@/lib/db";
import { submitGameScore } from "@/lib/games/leaderboard";
import { gameMeta } from "@/lib/games/registry";
import { SOLO_TYPES, type GameType } from "@/lib/games/types";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { use, useCallback, useEffect, useState } from "react";

function SoloLoading() {
  return (
    <div className="flex h-64 w-full items-center justify-center">
      <span className="animate-pulse text-3xl">🎮</span>
    </div>
  );
}

const FlappyGame = dynamic(
  () => import("@/components/games/solo/FlappyGame").then((m) => m.FlappyGame),
  { ssr: false, loading: SoloLoading },
);
const G2048Game = dynamic(
  () => import("@/components/games/solo/G2048Game").then((m) => m.G2048Game),
  { ssr: false, loading: SoloLoading },
);
const MinesGame = dynamic(
  () => import("@/components/games/solo/MinesGame").then((m) => m.MinesGame),
  { ssr: false, loading: SoloLoading },
);
const SimonGame = dynamic(
  () => import("@/components/games/solo/SimonGame").then((m) => m.SimonGame),
  { ssr: false, loading: SoloLoading },
);
const SudokuGame = dynamic(
  () => import("@/components/games/solo/SudokuGame").then((m) => m.SudokuGame),
  { ssr: false, loading: SoloLoading },
);
const SnakeGame = dynamic(
  () => import("@/components/games/solo/SnakeGame").then((m) => m.SnakeGame),
  { ssr: false, loading: SoloLoading },
);
const BreakoutGame = dynamic(
  () =>
    import("@/components/games/solo/BreakoutGame").then((m) => m.BreakoutGame),
  { ssr: false, loading: SoloLoading },
);
// W7 batch 1 — INT đăng ký sau khi stream verify (file FROZEN cho streams khác)
const TetrisGame = dynamic(
  () => import("@/components/games/solo/TetrisGame").then((m) => m.TetrisGame),
  { ssr: false, loading: SoloLoading },
);
const PongGame = dynamic(
  () => import("@/components/games/solo/PongGame").then((m) => m.PongGame),
  { ssr: false, loading: SoloLoading },
);
const WhackGame = dynamic(
  () => import("@/components/games/solo/WhackGame").then((m) => m.WhackGame),
  { ssr: false, loading: SoloLoading },
);
const StackGame = dynamic(
  () => import("@/components/games/solo/StackGame").then((m) => m.StackGame),
  { ssr: false, loading: SoloLoading },
);
const InvadersGame = dynamic(
  () =>
    import("@/components/games/solo/InvadersGame").then((m) => m.InvadersGame),
  { ssr: false, loading: SoloLoading },
);
// W7 batch 2 — INT đăng ký sau khi stream verify
const FruitninjaGame = dynamic(
  () =>
    import("@/components/games/solo/FruitninjaGame").then(
      (m) => m.FruitninjaGame,
    ),
  { ssr: false, loading: SoloLoading },
);
const MemorysoloGame = dynamic(
  () =>
    import("@/components/games/solo/MemorysoloGame").then(
      (m) => m.MemorysoloGame,
    ),
  { ssr: false, loading: SoloLoading },
);
const MazeGame = dynamic(
  () => import("@/components/games/solo/MazeGame").then((m) => m.MazeGame),
  { ssr: false, loading: SoloLoading },
);
const PianotilesGame = dynamic(
  () =>
    import("@/components/games/solo/PianotilesGame").then(
      (m) => m.PianotilesGame,
    ),
  { ssr: false, loading: SoloLoading },
);
const Slide15Game = dynamic(
  () => import("@/components/games/solo/Slide15Game").then((m) => m.Slide15Game),
  { ssr: false, loading: SoloLoading },
);

export default function SoloGamePage({
  params,
}: PageProps<"/games/play/[type]">) {
  const { type } = use(params);
  const router = useRouter();
  const gamesOn = useGamesEnabled();
  const game = SOLO_TYPES.includes(type as GameType)
    ? (type as GameType)
    : null;
  const meta = game ? gameMeta(game) : null;

  const [finalScore, setFinalScore] = useState<number | null>(null);
  const [detail, setDetail] = useState<string | undefined>();
  const [best, setBest] = useState<number | null>(null);
  const [isRecord, setIsRecord] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const bestKey = `gamebest:${game}`;

  useEffect(() => {
    if (!game) return;
    void getMeta(`gamebest:${game}`).then((v) =>
      setBest(v === null ? null : Number(v)),
    );
  }, [game]);

  const onOver = useCallback(
    (score: number, d?: string) => {
      setFinalScore(score);
      setDetail(d);
      void getMeta(bestKey).then((v) => {
        const prev = v === null ? -1 : Number(v);
        if (score > prev) {
          void setMeta(bestKey, String(score));
          setBest(score);
          setIsRecord(prev >= 0);
        } else {
          setBest(prev);
        }
      });
      // Leaderboard sảnh chung — fire-and-forget (RLS: chỉ chính mình ghi)
      if (game && score > 0) void submitGameScore(game, score, { detail: d });
    },
    [bestKey, game],
  );

  if (gamesOn === false) return <GamesOff />;

  if (!game || !meta) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <p className="text-[14px] font-bold text-foreground/50">
          Không có game này 🤔
        </p>
      </div>
    );
  }

  // W3 pre-register: chưa implement → màn "sắp ra mắt" (deep-link vẫn có UI).
  // W3-INT flip implemented:true là game thật render ngay — file này FROZEN.
  if (!meta.implemented) {
    return (
      <div className="flex min-h-dvh flex-col bg-background">
        <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-line bg-background/90 px-3 backdrop-blur-xl safe-top">
          <button
            type="button"
            aria-label="Quay lại"
            onClick={() => router.push("/games")}
            className="flex h-11 w-11 items-center justify-center rounded-full text-foreground/70 transition-all hover:bg-surface active:scale-95"
          >
            <Icon name="back" size={20} />
          </button>
          <span className="text-xl">{meta.emoji}</span>
          <span className="text-[16px] font-extrabold">{meta.name}</span>
        </header>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <span className="text-6xl">{meta.emoji}</span>
          <p className="text-[15px] font-bold text-foreground/60">
            {meta.name} sắp ra mắt 🚧
          </p>
          <p className="text-[12px] font-semibold text-foreground/40">
            Game đang được xây dựng — hẹn gặp bạn sớm!
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-line bg-background/90 px-3 backdrop-blur-xl safe-top">
        <button
          type="button"
          aria-label="Quay lại"
          onClick={() => router.push("/games")}
          className="flex h-11 w-11 items-center justify-center rounded-full text-foreground/70 transition-all hover:bg-surface active:scale-95"
        >
          <Icon name="back" size={20} />
        </button>
        <span className="text-xl">{meta.emoji}</span>
        <span className="text-[16px] font-extrabold">{meta.name}</span>
        {best !== null ? (
          <span className="ml-auto rounded-full bg-surface-2 px-3 py-1 text-[11px] font-extrabold text-amber-400">
            🏆 {best}
          </span>
        ) : null}
      </header>

      <div className="flex flex-1 flex-col items-center justify-center gap-4 py-4">
        {game === "g2048" ? <G2048Game onOver={onOver} /> : null}
        {game === "mines" ? <MinesGame onOver={onOver} /> : null}
        {game === "flappy" ? <FlappyGame onOver={onOver} /> : null}
        {game === "sudoku" ? <SudokuGame onOver={onOver} /> : null}
        {game === "simon" ? <SimonGame onOver={onOver} /> : null}
        {game === "snake" ? <SnakeGame onOver={onOver} /> : null}
        {game === "breakout" ? <BreakoutGame onOver={onOver} /> : null}
        {game === "tetris" ? <TetrisGame onOver={onOver} /> : null}
        {game === "pong" ? <PongGame onOver={onOver} /> : null}
        {game === "whack" ? <WhackGame onOver={onOver} /> : null}
        {game === "stack" ? <StackGame onOver={onOver} /> : null}
        {game === "invaders" ? <InvadersGame onOver={onOver} /> : null}
        {game === "fruitninja" ? <FruitninjaGame onOver={onOver} /> : null}
        {game === "memorysolo" ? <MemorysoloGame onOver={onOver} /> : null}
        {game === "maze" ? <MazeGame onOver={onOver} /> : null}
        {game === "pianotiles" ? <PianotilesGame onOver={onOver} /> : null}
        {game === "slide15" ? <Slide15Game onOver={onOver} /> : null}

        {finalScore !== null ? (
          <div className="flex w-full max-w-[360px] flex-col items-center gap-2 px-4">
            {isRecord ? (
              <span className="animate-bounce text-[14px] font-extrabold text-amber-400">
                🎉 Kỷ lục mới!
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              className="conv-own flex h-12 w-full items-center justify-center gap-2 rounded-full text-[15px] font-extrabold text-white shadow-lg transition-all active:scale-95"
            >
              📣 Khoe điểm {finalScore}
            </button>
          </div>
        ) : null}
      </div>

      {finalScore !== null ? (
        <ShareScoreSheet
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          type={game}
          score={finalScore}
          detail={detail}
        />
      ) : null}
    </div>
  );
}
