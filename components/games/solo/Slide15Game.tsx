"use client";
// Slide15Game — 12 màn DOM 3×3→5×5, tile SVG gỗ/kim loại và tween trượt.
// Pointer capture + tap <16px + vuốt đúng hướng được giữ nguyên cho mobile.

import {
  FloatingTextManager,
  LevelBanner,
  ParticleSystem,
  playSfx,
} from "@/components/games/fx";
import { LevelResult as LevelResultDialog } from "@/components/games/levels/LevelResult";
import { LevelSelect } from "@/components/games/levels/LevelSelect";
import {
  slide15TileSprite,
  type Slide15Skin,
} from "@/components/games/solo/slide15-sprites";
import { assetUrl, PARTICLES } from "@/lib/games/assets";
import { reducedMotion } from "@/lib/games/canvas";
import {
  nextLevelId,
  starsFor,
  useLevelProgress,
  type LevelDef,
  type LevelResult,
} from "@/lib/games/levels";
import { slide15Levels } from "@/lib/games/levels/defs/slide15";
import {
  dailySlide15Seed,
  moveCell,
  newSlide15,
  slide15Score,
  tickSlide15,
  type Slide15State,
} from "@/lib/games/solo/slide15";
import { cn } from "@/lib/utils/cn";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";

const TAU = Math.PI * 2;

type Phase = "select" | "playing" | "result";

interface ResultView {
  score: number;
  moves: number;
  timeMs: number;
  stars: 0 | 1 | 2 | 3;
}

const FRAME_STYLE: Record<Slide15Skin, CSSProperties> = {
  wood: {
    borderColor: "#4b2615",
    background:
      "linear-gradient(145deg, #87502d 0%, #4a2819 42%, #291710 100%)",
    boxShadow:
      "0 16px 34px rgba(0,0,0,.38), inset 0 2px 1px rgba(255,222,170,.24), inset 0 -4px 8px rgba(0,0,0,.48)",
  },
  metal: {
    borderColor: "#344153",
    background:
      "linear-gradient(145deg, #8998aa 0%, #465466 38%, #202b38 100%)",
    boxShadow:
      "0 16px 34px rgba(0,0,0,.4), inset 0 2px 1px rgba(255,255,255,.34), inset 0 -4px 8px rgba(0,0,0,.52)",
  },
};

const WELL_STYLE: CSSProperties = {
  background: "radial-gradient(circle at 50% 32%, #24212a 0%, #0d0c12 78%)",
  boxShadow:
    "inset 0 5px 10px rgba(0,0,0,.75), inset 0 -1px 0 rgba(255,255,255,.055)",
};

function formatClock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function Slide15Game({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const [phase, setPhase] = useState<Phase>("select");
  const phaseRef = useRef<Phase>("select");
  const [selected, setSelected] = useState<LevelDef>(slide15Levels[0]);
  const selectedRef = useRef<LevelDef>(slide15Levels[0]);
  const [game, setGame] = useState<Slide15State | null>(null);
  const gameRef = useRef<Slide15State | null>(null);
  const [banner, setBanner] = useState(false);
  const bannerRef = useRef(false);
  const [result, setResult] = useState<ResultView | null>(null);
  const [invalid, setInvalid] = useState<{ index: number; id: number } | null>(
    null,
  );
  const [reduceMotion] = useState(() => reducedMotion());
  const gesture = useRef<{ x: number; y: number; index: number } | null>(null);
  const reported = useRef(false);
  const runRef = useRef(0);
  const invalidId = useRef(0);
  const lastDrop = useRef(Number.NEGATIVE_INFINITY);
  const boardRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const starTexture = useRef<HTMLImageElement | null>(null);
  const [fx] = useState(() => ({
    particles: new ParticleSystem(),
    texts: new FloatingTextManager(),
  }));
  const { progress, loading, saveResult } = useLevelProgress("local", "slide15");
  const progressRef = useRef(progress);

  useEffect(() => {
    progressRef.current = progress;
  }, [progress]);

  useEffect(
    () => () => {
      runRef.current += 1;
    },
    [],
  );

  const startLevel = useCallback(
    (def: LevelDef) => {
      const seed =
        def.params?.daily === 1
          ? dailySlide15Seed()
          : Math.floor(Math.random() * 2_147_483_647);
      const fresh = newSlide15(seed, def);
      runRef.current += 1;
      selectedRef.current = def;
      gameRef.current = fresh;
      reported.current = false;
      gesture.current = null;
      lastDrop.current = Number.NEGATIVE_INFINITY;
      fx.particles.clear();
      fx.texts.clear();
      starTexture.current ??= ParticleSystem.loadTexture(
        assetUrl(PARTICLES.star),
      );
      setSelected(def);
      setGame(fresh);
      setResult(null);
      setInvalid(null);
      bannerRef.current = true;
      setBanner(true);
      phaseRef.current = "playing";
      setPhase("playing");
    },
    [fx],
  );

  const exitToSelect = useCallback(() => {
    runRef.current += 1;
    phaseRef.current = "select";
    bannerRef.current = false;
    gameRef.current = null;
    gesture.current = null;
    fx.particles.clear();
    fx.texts.clear();
    setBanner(false);
    setResult(null);
    setGame(null);
    setPhase("select");
  }, [fx]);

  const dismissBanner = useCallback(() => {
    bannerRef.current = false;
    setBanner(false);
  }, []);

  const startedAt = game?.startedAt ?? null;
  const over = game?.over ?? false;

  useEffect(() => {
    if (startedAt === null || over || phase !== "playing") return;
    const interval = window.setInterval(() => {
      const prev = gameRef.current;
      if (!prev || prev.startedAt === null || prev.over) return;
      const next = tickSlide15(prev, performance.now());
      gameRef.current = next;
      setGame(next);
    }, 500);
    return () => window.clearInterval(interval);
  }, [over, phase, startedAt]);

  useEffect(() => {
    if (phase === "select") return;
    const canvas = canvasRef.current;
    const board = boardRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !board || !ctx) return;
    starTexture.current ??= ParticleSystem.loadTexture(
      assetUrl(PARTICLES.star),
    );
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
      const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
      previous = now;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);
      fx.particles.update(dt);
      fx.texts.update(dt);
      fx.particles.render(ctx);
      fx.texts.render(ctx);
      frame = requestAnimationFrame(draw);
    };

    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [fx, phase]);

  const confetti = useCallback(() => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return;
    fx.particles.burst(rect.width / 2, rect.height * 0.44, {
      count: 120,
      speed: 245,
      spread: TAU,
      life: 1.65,
      size: 7,
      color: ["#fde047", "#fb7185", "#7dd3fc", "#6ee7b7", "#c4b5fd"],
      gravity: 290,
      drag: 0.985,
      shape: "square",
    });
    fx.particles.burst(rect.width / 2, rect.height * 0.4, {
      count: 34,
      speed: 180,
      spread: TAU,
      life: 1.1,
      size: 5,
      color: ["#ffffff", "#fde047"],
      gravity: 130,
      drag: 0.97,
      texture: starTexture.current ?? undefined,
      shape: "spark",
    });
  }, [fx]);

  const finish = useCallback(
    (finalState: Slide15State) => {
      if (reported.current) return;
      reported.current = true;
      const def = selectedRef.current;
      const run = runRef.current;
      const score = slide15Score(finalState);
      const timeMs = Math.round(finalState.elapsed);
      const data: LevelResult = {
        completed: true,
        score,
        moves: finalState.moves,
        timeMs,
      };
      playSfx("win");
      confetti();
      navigator.vibrate?.([40, 30, 65]);

      const previous = progressRef.current[def.id];
      const personalBest =
        previous?.completed !== true ||
        score > (previous.bestScore ?? Number.NEGATIVE_INFINITY) ||
        finalState.moves < (previous.bestMoves ?? Number.POSITIVE_INFINITY) ||
        timeMs < (previous.bestTimeMs ?? Number.POSITIVE_INFINITY);
      if (personalBest) {
        playSfx("levelup");
        const rect = boardRef.current?.getBoundingClientRect();
        if (rect) {
          fx.texts.add("Kỷ lục!", rect.width / 2, rect.height * 0.28, {
            color: "#fde047",
            size: 28,
            life: 1.35,
            vy: -42,
          });
        }
      }

      onOver(
        score,
        `Màn ${def.id} · ${finalState.moves} nước · ${formatClock(timeMs)}`,
      );
      const starsPromise = saveResult(def, data)
        .then((saved) => saved.stars)
        .catch(() => starsFor(def, data));
      const delay = new Promise<void>((resolve) => {
        window.setTimeout(resolve, 700);
      });
      void Promise.all([starsPromise, delay]).then(([stars]) => {
        if (run !== runRef.current) return;
        setResult({ score, moves: finalState.moves, timeMs, stars });
        phaseRef.current = "result";
        setPhase("result");
      });
    },
    [confetti, fx, onOver, saveResult],
  );

  const move = useCallback(
    (index: number) => {
      if (phaseRef.current !== "playing" || bannerRef.current) return;
      const prev = gameRef.current;
      if (!prev || prev.over) return;
      const now = performance.now();
      const timed = tickSlide15(prev, now);
      const next = moveCell(timed, index, now);
      if (next === timed) {
        invalidId.current += 1;
        setInvalid({ index, id: invalidId.current });
        playSfx("error");
        return;
      }

      gameRef.current = next;
      setGame(next);
      setInvalid(null);
      if (now - lastDrop.current >= 40) {
        lastDrop.current = now;
        playSfx("drop");
      }
      if (next.over) finish(next);
    },
    [finish],
  );

  const swipeTowardBlank = (index: number, dx: number, dy: number): boolean => {
    const current = gameRef.current;
    if (!current) return false;
    const size = Math.sqrt(current.board.length);
    const blank = current.board.indexOf(0);
    const rowDelta = Math.floor(blank / size) - Math.floor(index / size);
    const colDelta = (blank % size) - (index % size);
    const horizontal =
      rowDelta === 0 &&
      colDelta !== 0 &&
      Math.abs(dx) >= 16 &&
      Math.abs(dx) >= Math.abs(dy) &&
      Math.sign(dx) === Math.sign(colDelta);
    const vertical =
      colDelta === 0 &&
      rowDelta !== 0 &&
      Math.abs(dy) >= 16 &&
      Math.abs(dy) >= Math.abs(dx) &&
      Math.sign(dy) === Math.sign(rowDelta);
    return horizontal || vertical;
  };

  if (phase === "select") {
    return (
      <>
        {loading ? (
          <p className="pt-4 text-center text-[12px] font-semibold text-foreground/45">
            Đang tải tiến độ…
          </p>
        ) : null}
        <LevelSelect
          title="Trượt ô số"
          subtitle="12 màn · 3×3 → 5×5 · Bàn daily mới mỗi ngày"
          levels={slide15Levels}
          progress={progress}
          onSelect={(id) => {
            const def = slide15Levels.find((level) => level.id === id);
            if (def) startLevel(def);
          }}
        />
      </>
    );
  }

  const size = game
    ? Math.sqrt(game.board.length)
    : Number(selected.params?.size ?? 4);
  const skin: Slide15Skin = selected.params?.skin === "metal" ? "metal" : "wood";
  const board = game?.board ?? [];
  const blank = board.indexOf(0);
  const best = progress[selected.id];
  const nextId = nextLevelId(slide15Levels, selected.id);

  return (
    <div className="flex w-full max-w-[430px] flex-col items-center gap-3 px-3">
      <div className="flex min-h-11 w-full items-center justify-between gap-2">
        <button
          type="button"
          onClick={exitToSelect}
          className="min-h-11 rounded-xl px-2 text-[13px] font-bold text-foreground/55 transition-colors hover:bg-surface-2 hover:text-foreground"
        >
          ‹ Chọn màn
        </button>
        <span className="min-w-0 flex-1 truncate text-center text-[12px] font-extrabold text-foreground/65">
          Màn {selected.id} · {selected.name}
        </span>
        <button
          type="button"
          aria-label="Chơi lại màn này"
          onClick={() => startLevel(selected)}
          className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-[20px] transition-colors hover:bg-surface-2 active:scale-95"
        >
          ↻
        </button>
      </div>

      <div className="grid w-full grid-cols-3 gap-2 text-center text-[12px] font-extrabold" aria-live="polite">
        <span className="rounded-full bg-surface-2 px-2 py-2 whitespace-nowrap">
          Nước <span className="text-amber-300">{game?.moves ?? 0}</span>
          <span className="text-foreground/35">/{selected.par?.moves ?? "—"}</span>
        </span>
        <span className="rounded-full bg-surface-2 px-2 py-2 whitespace-nowrap">
          ⏱️ <span className="text-sky-300">{formatClock(game?.elapsed ?? 0)}</span>
        </span>
        <span className="rounded-full bg-amber-400/10 px-2 py-2 whitespace-nowrap text-amber-200">
          🏆 {best?.bestMoves ?? "—"}n · {best?.bestTimeMs === undefined ? "—" : formatClock(best.bestTimeMs)}
        </span>
      </div>

      <div
        ref={boardRef}
        className="relative w-full max-w-[400px] rounded-[28px] border-4 p-2 select-none sm:p-3"
        style={FRAME_STYLE[skin]}
      >
        <div
          className="relative aspect-square w-full overflow-hidden rounded-[19px] bg-[#100e14] shadow-[inset_0_3px_12px_rgba(0,0,0,.72)]"
          role="grid"
          aria-label={`Bàn Trượt ô ${size} nhân ${size}, màn ${selected.id}`}
          aria-rowcount={size}
          aria-colcount={size}
        >
          <div
            className="absolute inset-0 grid"
            style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: size * size }, (_, index) => (
              <div
                key={index}
                role="gridcell"
                aria-label={index === blank ? "Ô trống" : `Vị trí ${index + 1}`}
                className="p-[3px] sm:p-1"
              >
                <span
                  className="block h-full w-full rounded-[18%] border border-black/35"
                  style={WELL_STYLE}
                />
              </div>
            ))}
          </div>

          {board.map((value, index) => {
            if (value === 0) return null;
            const adjacent =
              Math.abs(index - blank) === size ||
              (Math.floor(index / size) === Math.floor(blank / size) &&
                Math.abs(index - blank) === 1);
            const shaking = invalid?.index === index && !reduceMotion;
            return (
              <button
                key={value}
                type="button"
                role="gridcell"
                disabled={!game || game.over || banner || phase !== "playing"}
                aria-label={`Ô ${value}${adjacent ? ", kề ô trống" : ""}`}
                onPointerDown={(event) => {
                  // capture để pointerup luôn về đúng ô đang bấm
                  event.currentTarget.setPointerCapture(event.pointerId);
                  gesture.current = { x: event.clientX, y: event.clientY, index };
                }}
                onPointerUp={(event) => {
                  // tap <16px = move ô kề trống; vuốt >=16px chỉ nhận nếu
                  // đúng hướng về ô trống — hướng sai KHÔNG ăn tap.
                  const began = gesture.current;
                  gesture.current = null;
                  if (!began || began.index !== index) return;
                  const dx = event.clientX - began.x;
                  const dy = event.clientY - began.y;
                  if (Math.max(Math.abs(dx), Math.abs(dy)) >= 16) {
                    if (swipeTowardBlank(index, dx, dy)) move(index);
                    return;
                  }
                  move(index);
                }}
                onPointerCancel={() => {
                  gesture.current = null;
                }}
                className="group absolute top-0 left-0 touch-none p-[3px] tap-highlight-transparent transition-transform duration-150 ease-out will-change-transform disabled:cursor-default sm:p-1"
                style={{
                  width: `${100 / size}%`,
                  height: `${100 / size}%`,
                  transform: `translate(${(index % size) * 100}%, ${Math.floor(index / size) * 100}%)`,
                  transitionDuration: reduceMotion ? "0ms" : "150ms",
                }}
              >
                <span
                  key={shaking ? invalid.id : 0}
                  aria-hidden="true"
                  className={cn(
                    "block h-full w-full bg-contain bg-center bg-no-repeat transition-[transform,filter] duration-100 group-active:scale-95 group-focus-visible:ring-4 group-focus-visible:ring-amber-200/80",
                    adjacent && "group-hover:brightness-110",
                    shaking && "pc-anim-shake",
                  )}
                  style={{
                    backgroundImage: `url("${slide15TileSprite(value, skin)}")`,
                  }}
                />
              </button>
            );
          })}
        </div>

        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20 h-full w-full rounded-[24px]"
        />

        {game?.over && phase === "playing" ? (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
            <span className="pc-anim-pop rounded-2xl bg-[#14121C]/88 px-6 py-3 text-[20px] font-black text-amber-300 shadow-xl backdrop-blur-sm">
              Xếp xong rồi! ✦
            </span>
          </div>
        ) : null}
      </div>

      <p className="text-center text-[12px] font-semibold text-foreground/45">
        Chạm ô kề chỗ trống, hoặc vuốt ô về phía chỗ trống. Đạt par nước và thởi gian để nhận 3 sao.
      </p>

      <LevelBanner
        level={selected.id}
        title={selected.name}
        show={phase === "playing" && banner}
        onDone={dismissBanner}
      />
      <LevelResultDialog
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title="Xếp số hoàn tất!"
        stats={[
          {
            label: "Nước / par",
            value: `${result?.moves ?? 0}/${selected.par?.moves ?? "—"}`,
          },
          {
            label: "Thởi gian / par",
            value: `${formatClock(result?.timeMs ?? 0)}/${formatClock(selected.par?.timeMs ?? 0)}`,
          },
          { label: "Điểm", value: String(result?.score ?? 0) },
        ]}
        hasNext={nextId !== null}
        onReplay={() => startLevel(selected)}
        onNext={() => {
          const def = slide15Levels.find((level) => level.id === nextId);
          if (def) startLevel(def);
        }}
        onExit={exitToSelect}
      />
    </div>
  );
}
