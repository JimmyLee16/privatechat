"use client";
// MemorysoloGame — 10 màn lật thẻ DOM 3D, 3 theme và hiệu ứng canvas overlay.

import { LevelResult as LevelResultDialog } from "@/components/games/levels/LevelResult";
import { LevelSelect } from "@/components/games/levels/LevelSelect";
import {
  LevelBanner,
  ParticleSystem,
  playSfx,
} from "@/components/games/fx";
import { foodSpriteUrl } from "@/components/games/solo/memorysolo-sprites";
import { assetUrl, PARTICLES, SPACE } from "@/lib/games/assets";
import { reducedMotion } from "@/lib/games/canvas";
import { memorysoloLevels } from "@/lib/games/levels/defs/memorysolo";
import {
  nextLevelId,
  starsFor,
  useLevelProgress,
} from "@/lib/games/levels";
import {
  flipCell,
  memorySoloScore,
  newMemorySolo,
  tickMemorySolo,
  type MemorySoloFace,
  type MemorySoloState,
  type MemorySoloTheme,
} from "@/lib/games/solo/memorysolo";
import { cn } from "@/lib/utils/cn";
import { useCallback, useEffect, useRef, useState } from "react";

const FACE_LABELS: Record<string, string> = {
  elephant: "Voi",
  giraffe: "Hươu cao cổ",
  hippo: "Hà mã",
  monkey: "Khỉ",
  panda: "Gấu trúc",
  parrot: "Vẹt",
  penguin: "Chim cánh cụt",
  rabbit: "Thỏ",
  player: "Phi thuyền",
  alien1: "Người ngoài hành tinh xanh",
  alien2: "Người ngoài hành tinh tím",
  alien3: "Người ngoài hành tinh cam",
  alien4: "Người ngoài hành tinh hồng",
  boss: "Thủ lĩnh vũ trụ",
  laserBlue: "Tia laser xanh",
  laserGreen: "Tia laser lục",
  laserRed: "Tia laser đỏ",
  apple: "Táo",
  banana: "Chuối",
  orange: "Cam",
  strawberry: "Dâu tây",
  grapes: "Nho",
  watermelon: "Dưa hấu",
  pineapple: "Dứa",
  cherries: "Anh đào",
  lemon: "Chanh vàng",
  pear: "Lê",
  peach: "Đào",
  kiwi: "Kiwi",
  plum: "Mận",
  coconut: "Dừa",
  avocado: "Bơ",
  mango: "Xoài",
  papaya: "Đu đủ",
  blueberries: "Việt quất",
};

const THEME_NAMES: Record<MemorySoloTheme, string> = {
  animals: "Bạn thú",
  space: "Vũ trụ",
  food: "Trái cây",
};

const THEME_FRONT: Record<MemorySoloTheme, string> = {
  animals: "linear-gradient(145deg, #fff7d6 0%, #f7c977 100%)",
  space: "linear-gradient(145deg, #25376d 0%, #11182f 100%)",
  food: "linear-gradient(145deg, #fff0e8 0%, #f9b8ad 100%)",
};

const VARIANT_COLORS = [
  "#f59e0b",
  "#38bdf8",
  "#c084fc",
  "#34d399",
  "#fb7185",
  "#f97316",
] as const;

const CARD_BACK_STYLE = {
  backgroundColor: "#171528",
  backgroundImage:
    "radial-gradient(circle at 25% 25%, rgba(196,181,253,.22) 0 2px, transparent 2.5px), radial-gradient(circle at 75% 75%, rgba(125,211,252,.16) 0 2px, transparent 2.5px), linear-gradient(135deg, rgba(139,92,246,.2), rgba(15,23,42,.35))",
  backgroundSize: "20px 20px, 20px 20px, 100% 100%",
};

interface ResultView {
  moves: number;
  timeMs: number;
  score: number;
  stars: 0 | 1 | 2 | 3;
}

function faceParts(face: MemorySoloFace): { base: string; variant: number } {
  const [base = face, suffix] = face.split("~");
  const parsed = Number.parseInt(suffix ?? "0", 10);
  return { base, variant: Number.isFinite(parsed) ? parsed : 0 };
}

function faceLabel(face: MemorySoloFace): string {
  const { base, variant } = faceParts(face);
  const label = FACE_LABELS[base] ?? base;
  return variant > 0 ? `${label}, biến thể ${variant + 1}` : label;
}

function faceImage(theme: MemorySoloTheme, base: string): string {
  if (theme === "food") return foodSpriteUrl(base);
  if (theme === "space") {
    return assetUrl(SPACE[base as keyof typeof SPACE] ?? SPACE.player);
  }
  return assetUrl(`animals/${base}.png`);
}

export function MemorysoloGame({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const [phase, setPhase] = useState<"select" | "playing" | "result">("select");
  const [levelId, setLevelId] = useState<number>(memorysoloLevels[0].id);
  const [game, setGame] = useState<MemorySoloState | null>(null);
  const [banner, setBanner] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [mismatch, setMismatch] = useState<number[]>([]);
  const [result, setResult] = useState<ResultView | null>(null);
  const [reduceMotion] = useState(() => reducedMotion());
  const boardRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const particlesRef = useRef(new ParticleSystem());
  const sparkTextureRef = useRef<HTMLImageElement | null>(null);
  const reported = useRef(false);
  const runId = useRef(0);
  const resultTimer = useRef<number | null>(null);
  const { progress, loading, saveResult } = useLevelProgress("local", "memorysolo");

  const level = memorysoloLevels.find((item) => item.id === levelId) ?? memorysoloLevels[0];
  const theme = level.params.theme;
  const cols = level.params.cols;
  const rows = level.params.rows;
  const previewMs = level.params.previewMs;
  const startedAt = game?.startedAt ?? null;
  const over = game?.over ?? false;

  const clearResultTimer = useCallback(() => {
    if (resultTimer.current !== null) {
      window.clearTimeout(resultTimer.current);
      resultTimer.current = null;
    }
  }, []);

  const beginLevel = useCallback(
    (id: number) => {
      const def = memorysoloLevels.find((item) => item.id === id);
      if (!def) return;
      runId.current += 1;
      clearResultTimer();
      reported.current = false;
      particlesRef.current.clear();
      sparkTextureRef.current ??= ParticleSystem.loadTexture(
        assetUrl(PARTICLES.spark),
      );
      setLevelId(id);
      setGame(newMemorySolo(Math.floor(Math.random() * 2_147_483_647), def));
      setResult(null);
      setMismatch([]);
      setPreviewing(false);
      setBanner(true);
      setPhase("playing");
      playSfx("levelup");
    },
    [clearResultTimer],
  );

  const exitToSelect = useCallback(() => {
    runId.current += 1;
    clearResultTimer();
    particlesRef.current.clear();
    setBanner(false);
    setPreviewing(false);
    setResult(null);
    setPhase("select");
  }, [clearResultTimer]);

  const dismissBanner = useCallback(() => {
    setBanner(false);
    setPreviewing(true);
  }, []);

  useEffect(() => {
    if (!previewing || phase !== "playing") return;
    const timer = window.setTimeout(() => setPreviewing(false), previewMs);
    return () => window.clearTimeout(timer);
  }, [phase, previewMs, previewing]);

  useEffect(() => {
    if (startedAt === null || over || phase !== "playing") return;
    const interval = window.setInterval(() => {
      setGame((current) =>
        current && !current.over
          ? tickMemorySolo(current, Date.now())
          : current,
      );
    }, 500);
    return () => window.clearInterval(interval);
  }, [over, phase, startedAt]);

  useEffect(() => {
    if (mismatch.length === 0) return;
    const timer = window.setTimeout(() => setMismatch([]), 420);
    return () => window.clearTimeout(timer);
  }, [mismatch]);

  useEffect(() => {
    if (phase === "select") return;
    const canvas = canvasRef.current;
    const board = boardRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !board || !ctx) return;
    let frame = 0;
    let previous = performance.now();

    const draw = (now: number) => {
      const rect = board.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.max(1, Math.round(rect.width * dpr));
      const height = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);
      particlesRef.current.update((now - previous) / 1000);
      particlesRef.current.render(ctx);
      previous = now;
      frame = requestAnimationFrame(draw);
    };

    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [phase]);

  useEffect(
    () => () => {
      runId.current += 1;
      if (resultTimer.current !== null) window.clearTimeout(resultTimer.current);
    },
    [],
  );

  const sparkleAt = useCallback((indices: number[]) => {
    const board = boardRef.current;
    if (!board) return;
    const bounds = board.getBoundingClientRect();
    for (const index of indices) {
      const rect = cardRefs.current[index]?.getBoundingClientRect();
      if (!rect) continue;
      particlesRef.current.burst(
        rect.left - bounds.left + rect.width / 2,
        rect.top - bounds.top + rect.height / 2,
        {
          count: 16,
          speed: 105,
          spread: Math.PI * 2,
          life: 0.75,
          size: 5,
          color: ["#fef08a", "#ffffff", "#7dd3fc"],
          gravity: 70,
          drag: 0.95,
          texture: sparkTextureRef.current ?? undefined,
          shape: "spark",
        },
      );
    }
  }, []);

  const confettiBurst = useCallback(() => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return;
    particlesRef.current.burst(rect.width / 2, rect.height / 2, {
      count: 110,
      speed: 250,
      spread: Math.PI * 2,
      life: 1.7,
      size: 7,
      color: ["#fde047", "#fb7185", "#7dd3fc", "#6ee7b7", "#c4b5fd"],
      gravity: 300,
      drag: 0.985,
      shape: "square",
    });
  }, []);

  const finish = useCallback(
    (finalState: MemorySoloState) => {
      if (reported.current) return;
      reported.current = true;
      const def =
        memorysoloLevels.find((item) => item.id === levelId) ?? memorysoloLevels[0];
      const run = runId.current;
      const score = memorySoloScore(finalState);
      const data = {
        completed: true,
        score,
        moves: finalState.moves,
        timeMs: finalState.elapsed,
      };
      onOver(
        score,
        `Màn ${def.id} • ${finalState.moves} nước • ${Math.floor(finalState.elapsed / 1000)}s`,
      );
      void saveResult(def, data)
        .then((saved) => saved.stars)
        .catch(() => starsFor(def, data))
        .then((stars) => {
          if (run !== runId.current) return;
          setResult({
            moves: finalState.moves,
            timeMs: finalState.elapsed,
            score,
            stars,
          });
          clearResultTimer();
          resultTimer.current = window.setTimeout(() => {
            if (run === runId.current) setPhase("result");
          }, 700);
        });
    },
    [clearResultTimer, levelId, onOver, saveResult],
  );

  const tap = useCallback(
    (cell: number) => {
      if (!game || phase !== "playing" || banner || previewing || game.over) {
        return;
      }
      const next = flipCell(game, cell, Date.now());
      if (next === game) return;
      setGame(next);

      const added = next.matched.filter((index) => !game.matched.includes(index));
      if (added.length > 0) {
        sparkleAt(added);
        playSfx("pickup");
        setMismatch([]);
      } else if (next.flipped.length === 2) {
        setMismatch(next.flipped);
        playSfx("error");
      } else {
        playSfx("tap");
      }

      if (next.over) {
        playSfx("win");
        confettiBurst();
        finish(next);
      }
    },
    [banner, confettiBurst, finish, game, phase, previewing, sparkleAt],
  );

  if (phase === "select") {
    return (
      <LevelSelect
        title="Lật thẻ trí nhớ"
        subtitle={
          loading
            ? "Đang tải tiến độ…"
            : "10 màn • Bạn thú, vũ trụ và trái cây • Săn 3 sao"
        }
        levels={memorysoloLevels}
        progress={progress}
        onSelect={beginLevel}
      />
    );
  }

  const seconds = Math.floor((game?.elapsed ?? 0) / 1000);
  const flipped = new Set(game?.flipped ?? []);
  const matchedCells = new Set(game?.matched ?? []);
  const shaking = new Set(mismatch);
  const pairCount = (game?.deck.length ?? cols * rows) / 2;
  const matchedPairs = matchedCells.size / 2;
  const nextId = nextLevelId(memorysoloLevels, levelId);

  return (
    <div className="flex w-full max-w-[460px] flex-col items-center gap-3 px-4">
      <div className="flex w-full items-center justify-between gap-2 text-[12px] font-extrabold sm:text-[13px]">
        <span className="rounded-full bg-surface-2 px-3 py-1.5 whitespace-nowrap">
          🃏 {game?.moves ?? 0} nước
        </span>
        <span className="rounded-full bg-surface-2 px-3 py-1.5 whitespace-nowrap">
          ⏱️ {seconds}s
        </span>
        <span className="rounded-full bg-emerald-400/10 px-3 py-1.5 whitespace-nowrap text-emerald-300">
          ✦ {matchedPairs}/{pairCount}
        </span>
      </div>
      <p className="text-center text-[12px] font-bold text-foreground/45">
        Màn {levelId} · {level.name} · {THEME_NAMES[theme]}
      </p>

      <div
        ref={boardRef}
        className="relative mx-auto w-full max-w-[440px] select-none"
      >
        <div
          className="grid w-full gap-1 sm:gap-2.5"
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
          role="grid"
          aria-label={`Bàn Lật thẻ ${cols} nhân ${rows}, chủ đề ${THEME_NAMES[theme]}`}
        >
          {Array.from({ length: cols * rows }, (_, i) => {
            const face = game?.deck[i] ?? "elephant";
            const { base, variant } = faceParts(face);
            const matched = matchedCells.has(i);
            const open = previewing || matched || flipped.has(i);
            const label = faceLabel(face);
            return (
              <button
                key={i}
                ref={(node) => {
                  cardRefs.current[i] = node;
                }}
                type="button"
                role="gridcell"
                disabled={!game || game.over || open || banner || phase !== "playing"}
                onClick={() => tap(i)}
                aria-label={
                  matched
                    ? `${label} ở thẻ ${i + 1}, đã ghép`
                    : open
                      ? `${label} ở thẻ ${i + 1}`
                      : `Thẻ úp ${i + 1}`
                }
                className={cn(
                  "group pc-3d relative aspect-square min-h-11 min-w-0 touch-manipulation rounded-2xl tap-highlight-transparent disabled:cursor-default",
                  game !== null && !reduceMotion && "transition-all duration-200",
                  matched
                    ? "pc-anim-glow scale-[0.96] ring-2 ring-emerald-300/80"
                    : open
                      ? "scale-[1.025] ring-2 ring-amber-300/60"
                      : game !== null && !reduceMotion && "active:scale-90",
                  shaking.has(i) && !reduceMotion && "pc-anim-shake",
                )}
              >
                <div
                  className={cn(
                    "pc-3d-card relative h-full w-full will-change-transform",
                    open && "pc-3d-flip",
                  )}
                >
                  <div
                    className="pc-3d-face absolute inset-0 flex items-center justify-center overflow-hidden rounded-2xl border border-violet-300/20 shadow-[inset_0_1px_0_rgba(255,255,255,.14),0_4px_10px_rgba(0,0,0,.25)] group-hover:brightness-110"
                    style={CARD_BACK_STYLE}
                  >
                    <span className="flex h-[52%] w-[52%] rotate-12 items-center justify-center rounded-xl border border-violet-200/20 bg-white/[0.035] text-[clamp(1rem,5vw,2rem)] text-violet-100/35 shadow-inner">
                      ✦
                    </span>
                  </div>
                  <div
                    className={cn(
                      "pc-3d-back backface-hidden absolute inset-0 flex items-center justify-center overflow-hidden rounded-2xl border-2 shadow-[inset_0_1px_0_rgba(255,255,255,.35),0_4px_12px_rgba(0,0,0,.25)]",
                      matched && "bg-emerald-400/20",
                    )}
                    style={{
                      background: THEME_FRONT[theme],
                      borderColor: VARIANT_COLORS[variant % VARIANT_COLORS.length],
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- sprite local/SVG nhỏ, cần tải tức thì cho thẻ */}
                    <img
                      src={faceImage(theme, base)}
                      alt=""
                      loading="eager"
                      draggable={false}
                      className="h-[72%] w-[72%] object-contain drop-shadow-[0_3px_4px_rgba(0,0,0,0.35)]"
                    />
                    {variant > 0 ? (
                      <span
                        aria-hidden="true"
                        className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-black/45 px-1 text-[9px] font-black text-white"
                      >
                        {variant + 1}
                      </span>
                    ) : null}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20 h-full w-full"
        />

        {previewing ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-2 z-30 flex justify-center">
            <span className="rounded-full bg-[#14121C]/85 px-4 py-2 text-[12px] font-extrabold text-amber-200 shadow-lg backdrop-blur-sm">
              Nhớ vị trí các thẻ…
            </span>
          </div>
        ) : null}

        {game?.over && phase === "playing" ? (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
            <span className="pc-anim-pop rounded-2xl bg-[#14121C]/85 px-6 py-3 text-[20px] font-black text-amber-300 shadow-xl backdrop-blur-sm">
              Hoàn thành! ✦
            </span>
          </div>
        ) : null}
      </div>

      <p className="text-center text-[12px] font-semibold text-foreground/45">
        Hai thẻ sai sẽ úp lại ở lần lật kế tiếp. Ít nước và nhanh hơn để đạt 3 sao.
      </p>

      <LevelBanner
        level={levelId}
        title={level.name}
        show={phase === "playing" && banner}
        onDone={dismissBanner}
      />
      <LevelResultDialog
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title="Trí nhớ siêu đỉnh!"
        stats={[
          { label: "Số nước", value: `${result?.moves ?? 0}/${level.par.moves}` },
          {
            label: "Số giây",
            value: `${Math.floor((result?.timeMs ?? 0) / 1000)}s`,
          },
          { label: "Điểm", value: String(result?.score ?? 0) },
        ]}
        hasNext={nextId !== null}
        onReplay={() => beginLevel(levelId)}
        onNext={() => {
          if (nextId !== null) beginLevel(nextId);
        }}
        onExit={exitToSelect}
      />
    </div>
  );
}
