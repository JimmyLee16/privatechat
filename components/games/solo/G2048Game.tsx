"use client";
// G2048Game — 10 màn canvas 2D. Tile giữ gradient opaque (W6 hotfix), thêm
// texture/glow/shimmer, merge pop + particles/SFX và goal/challenge thuần TS.

import {
  FloatingTextManager,
  Juice,
  LevelBanner,
  ParticleSystem,
  playSfx,
} from "@/components/games/fx";
import { LevelResult as LevelResultDialog } from "@/components/games/levels/LevelResult";
import { LevelSelect } from "@/components/games/levels/LevelSelect";
import { assetUrl, PARTICLES } from "@/lib/games/assets";
import {
  easeOutBack,
  easeOutCubic,
  mountGameCanvas,
  reducedMotion,
} from "@/lib/games/canvas";
import {
  nextLevelId,
  starsFor,
  useLevelProgress,
  type LevelDef,
  type LevelResult as LevelResultData,
} from "@/lib/games/levels";
import { g2048Levels } from "@/lib/games/levels/defs/g2048";
import {
  isOver,
  new2048,
  transitions2048,
  type Dir2048,
  type G2048State,
  type MoveRecord2048,
} from "@/lib/games/solo/g2048";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  draw2048Tile,
  G2048_MILESTONES,
  round2048Rect,
  tile2048Style,
} from "./g2048-sprites";

const SLIDE_MS = 120;
const POP_MS = 140;
const TOTAL_MS = SLIDE_MS + POP_MS;
const POP_SCALE = 0.16;
const TAU = Math.PI * 2;

interface Anim2048 {
  records: MoveRecord2048[];
  merged: number[];
  spawnIdx: number;
  spawnVal: number;
  start: number;
}

interface ResultView {
  levelId: number;
  completed: boolean;
  score: number;
  moves: number;
  maxTile: number;
  timeMs: number;
  stars: 0 | 1 | 2 | 3;
}

function boardGeometry(width: number) {
  const pad = width * 0.018;
  const gap = width * 0.024;
  const cell = (width - pad * 2 - gap * 3) / 4;
  const xy = (index: number) => ({
    x: pad + (index % 4) * (cell + gap),
    y: pad + Math.floor(index / 4) * (cell + gap),
  });
  const center = (index: number) => {
    const point = xy(index);
    return { x: point.x + cell / 2, y: point.y + cell / 2 };
  };
  return { cell, xy, center };
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  now: number,
  cells: number[],
  anim: Anim2048 | null,
  particles: ParticleSystem,
  texts: FloatingTextManager,
  juice: Juice,
  animate: boolean,
): void {
  const width = canvas.clientWidth;
  if (width < 10) return;
  const dpr = canvas.width / width;
  const { cell, xy } = boardGeometry(width);
  const tile = (index: number, value: number, scale = 1) => {
    const point = xy(index);
    draw2048Tile(ctx, point.x, point.y, cell, value, scale, dpr, now, animate);
  };

  ctx.clearRect(0, 0, width, width);
  ctx.save();
  juice.applyShake(ctx);

  // Empty cell fill + inset border từ bản trước.
  ctx.fillStyle = "rgba(255,255,255,0.07)";
  ctx.strokeStyle = "rgba(255,255,255,0.07)";
  ctx.lineWidth = Math.max(1, cell * 0.02);
  for (let i = 0; i < 16; i += 1) {
    const point = xy(i);
    round2048Rect(ctx, point.x, point.y, cell, cell, cell * 0.11);
    ctx.fill();
    ctx.stroke();
  }

  if (!anim) {
    for (let i = 0; i < 16; i += 1) {
      if (cells[i]) tile(i, cells[i]!);
    }
  } else {
    const elapsed = now - anim.start;
    const destinations = new Set(anim.records.map((record) => record.to));
    for (let i = 0; i < 16; i += 1) {
      const value = anim.merged[i];
      if (!value || destinations.has(i) || i === anim.spawnIdx) continue;
      tile(i, value);
    }

    if (elapsed < SLIDE_MS) {
      const progress = easeOutCubic(Math.max(0, elapsed / SLIDE_MS));
      for (const record of anim.records) {
        const from = xy(record.from);
        const to = xy(record.to);
        draw2048Tile(
          ctx,
          from.x + (to.x - from.x) * progress,
          from.y + (to.y - from.y) * progress,
          cell,
          record.merged ? record.value / 2 : record.value,
          1,
          dpr,
          now,
          animate,
        );
      }
    } else {
      const popProgress = Math.min(1, (elapsed - SLIDE_MS) / POP_MS);
      const spawnScale = easeOutBack(popProgress);
      const seen = new Set<number>();
      for (const record of anim.records) {
        if (seen.has(record.to)) continue;
        seen.add(record.to);
        // Sin πp: 1 → 1.16 → 1, không snap từ 1.16 về 1 ở cuối animation.
        const scale = record.merged
          ? 1 + POP_SCALE * Math.sin(Math.PI * popProgress)
          : 1;
        tile(record.to, record.value, scale);
      }
      if (anim.spawnIdx >= 0) tile(anim.spawnIdx, anim.spawnVal, spawnScale);
    }
  }

  particles.render(ctx);
  texts.render(ctx);
  ctx.restore();
  juice.renderFlash(ctx, width, width);
}

export function G2048Game({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const [phase, setPhase] = useState<"select" | "playing" | "result">("select");
  const [currentDef, setCurrentDef] = useState<LevelDef>(g2048Levels[0]!);
  const [state, setState] = useState<G2048State>(() =>
    new2048(Math.random, g2048Levels[0]),
  );
  const [banner, setBanner] = useState(false);
  const [result, setResult] = useState<ResultView | null>(null);
  const stateRef = useRef(state);
  const defRef = useRef<LevelDef>(g2048Levels[0]!);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<Anim2048 | null>(null);
  const particlesRef = useRef(new ParticleSystem());
  const juiceRef = useRef(new Juice());
  const textsRef = useRef(new FloatingTextManager());
  const textureRef = useRef<HTMLImageElement | null>(null);
  const milestonesRef = useRef(new Set<number>());
  const reported = useRef(false);
  const runId = useRef(0);
  const bannerRef = useRef(false);
  const startedAtRef = useRef(0);
  const resultTimerRef = useRef<number | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const { progress, loading, saveResult } = useLevelProgress("local", "g2048");

  const clearResultTimer = useCallback(() => {
    if (resultTimerRef.current !== null) {
      window.clearTimeout(resultTimerRef.current);
      resultTimerRef.current = null;
    }
  }, []);

  const begin = useCallback(
    (def: LevelDef) => {
      clearResultTimer();
      runId.current += 1;
      const fresh = new2048(Math.random, def);
      stateRef.current = fresh;
      defRef.current = def;
      animRef.current = null;
      particlesRef.current.clear();
      textsRef.current.clear();
      juiceRef.current = new Juice();
      milestonesRef.current.clear();
      reported.current = false;
      startedAtRef.current = 0;
      bannerRef.current = true;
      setCurrentDef(def);
      setState(fresh);
      setResult(null);
      setBanner(true);
      setPhase("playing");
    },
    [clearResultTimer],
  );

  const exitToSelect = useCallback(() => {
    clearResultTimer();
    runId.current += 1;
    bannerRef.current = false;
    animRef.current = null;
    particlesRef.current.clear();
    textsRef.current.clear();
    setBanner(false);
    setResult(null);
    setPhase("select");
  }, [clearResultTimer]);

  const dismissBanner = useCallback(() => {
    bannerRef.current = false;
    startedAtRef.current = performance.now();
    setBanner(false);
  }, []);

  const finishRun = useCallback(
    (finalState: G2048State) => {
      if (reported.current) return;
      reported.current = true;
      const def = defRef.current;
      const thisRun = runId.current;
      const completed = finalState.completed === true;
      const timeMs = startedAtRef.current
        ? Math.round(performance.now() - startedAtRef.current)
        : 0;
      const maxTile = Math.max(0, ...finalState.cells);
      const data: LevelResultData = {
        completed,
        score: finalState.score,
        moves: finalState.moves,
        timeMs,
      };
      bannerRef.current = false;
      setBanner(false);
      setResult({
        levelId: def.id,
        completed,
        score: finalState.score,
        moves: finalState.moves,
        maxTile,
        timeMs,
        stars: starsFor(def, data),
      });
      onOver(
        finalState.score,
        `${completed ? "Hoàn thành" : "Chưa hoàn thành"} màn ${def.id} • ${finalState.moves} nước • ô ${maxTile}`,
      );
      if (completed) playSfx("win");
      else playSfx("lose");
      navigator.vibrate?.(completed ? [20, 35, 20] : [55, 35, 70]);

      const applyStars = (stars: 0 | 1 | 2 | 3) => {
        if (thisRun !== runId.current) return;
        setResult((current) =>
          current?.levelId === def.id ? { ...current, stars } : current,
        );
      };
      void saveResult(def, data).then(
        (saved) => applyStars(saved.stars),
        () => applyStars(starsFor(def, data)),
      );
      resultTimerRef.current = window.setTimeout(
        () => {
          resultTimerRef.current = null;
          if (thisRun === runId.current) setPhase("result");
        },
        reducedMotion() ? 150 : 650,
      );
    },
    [onOver, saveResult],
  );

  const celebrateMerges = useCallback((records: MoveRecord2048[]) => {
    const merged = new Map<number, number>();
    for (const record of records) {
      if (record.merged) merged.set(record.to, record.value);
    }
    if (merged.size === 0) return;
    playSfx("merge");
    const canvas = canvasRef.current;
    if (!canvas || canvas.clientWidth < 10) return;
    const { cell, center } = boardGeometry(canvas.clientWidth);

    for (const [index, value] of merged) {
      const point = center(index);
      const style = tile2048Style(value);
      particlesRef.current.burst(point.x, point.y, {
        count: Math.min(18, 8 + Math.log2(value)),
        speed: Math.max(75, cell * 1.15),
        spread: TAU,
        life: 0.58,
        size: Math.max(3, cell * 0.055),
        color: [style.from, style.to, "#ffffff"],
        gravity: 85,
        drag: 0.95,
        texture: textureRef.current ?? undefined,
        shape: "spark",
      });

      if (
        (G2048_MILESTONES as readonly number[]).includes(value) &&
        !milestonesRef.current.has(value)
      ) {
        milestonesRef.current.add(value);
        textsRef.current.add(`${value}!`, point.x, point.y - cell * 0.25, {
          color: value >= 512 ? "#fdf4ff" : "#fef3c7",
          size: Math.max(22, cell * 0.32),
          life: 1.05,
          vy: -48,
        });
        particlesRef.current.burst(point.x, point.y, {
          count: 28,
          speed: cell * 1.8,
          spread: TAU,
          life: 0.9,
          size: Math.max(4, cell * 0.065),
          color: ["#ffffff", style.from, "#fde047"],
          gravity: 110,
          drag: 0.97,
          texture: textureRef.current ?? undefined,
        });
        juiceRef.current.flash(0.13, style.from);
        playSfx("levelup");
      }
    }
  }, []);

  const celebrateGoal = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || canvas.clientWidth < 10) return;
    const width = canvas.clientWidth;
    particlesRef.current.burst(width / 2, width / 2, {
      count: 76,
      speed: width * 0.55,
      spread: TAU,
      life: 1.2,
      size: Math.max(4, width * 0.014),
      color: ["#ffffff", "#fde047", "#67e8f9", "#f0abfc"],
      gravity: 150,
      drag: 0.985,
      texture: textureRef.current ?? undefined,
    });
    textsRef.current.add("ĐẠT MỤC TIÊU!", width / 2, width * 0.44, {
      color: "#fef08a",
      size: Math.max(22, width * 0.055),
      life: 1.2,
      vy: -34,
    });
    juiceRef.current.flash(0.18, "#fef3c7");
  }, []);

  const move = useCallback(
    (dir: Dir2048) => {
      if (phase !== "playing" || bannerRef.current) return;
      const previous = stateRef.current;
      if (previous.over || previous.completed) return;
      const transition = transitions2048(previous, dir);
      if (!transition) {
        juiceRef.current.shake(2.2); // invalid: tiny shake, không SFX
        return;
      }

      const empty = transition.state.cells.flatMap((value, index) =>
        value === 0 ? [index] : [],
      );
      const cells = [...transition.state.cells];
      let spawnIdx = -1;
      let spawnVal = 0;
      if (empty.length > 0) {
        spawnIdx = empty[Math.floor(Math.random() * empty.length)]!;
        spawnVal = Math.random() < 0.9 ? 2 : 4;
        cells[spawnIdx] = spawnVal;
      }
      const next: G2048State = {
        ...transition.state,
        cells,
        over: transition.state.completed
          ? false
          : transition.state.over || isOver(cells),
      };
      stateRef.current = next;
      if (reducedMotion()) {
        animRef.current = null;
      } else {
        animRef.current = {
          records: transition.moves,
          merged: transition.state.cells,
          spawnIdx,
          spawnVal,
          start: performance.now(),
        };
      }
      setState(next);
      celebrateMerges(transition.moves);
      navigator.vibrate?.(transition.moves.some((record) => record.merged) ? 12 : 7);

      if (next.completed && !previous.completed) {
        celebrateGoal();
        finishRun(next);
      } else if (next.over) {
        juiceRef.current.shake(5);
        juiceRef.current.flash(0.12, "#fb7185");
        finishRun(next);
      }
    },
    [celebrateGoal, celebrateMerges, finishRun, phase],
  );

  useEffect(() => {
    const keys: Record<string, Dir2048> = {
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowLeft: "left",
      ArrowRight: "right",
    };
    const handleKey = (event: KeyboardEvent) => {
      const dir = keys[event.key];
      if (!dir) return;
      event.preventDefault();
      move(dir);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [move]);

  useEffect(() => {
    textureRef.current = ParticleSystem.loadTexture(assetUrl(PARTICLES.star));
    return () => {
      runId.current += 1;
      if (resultTimerRef.current !== null) {
        window.clearTimeout(resultTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (phase === "select") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gameCanvas = mountGameCanvas(canvas);
    const motionReduced = reducedMotion();
    gameCanvas.start((dt, now) => {
      const juice = juiceRef.current;
      const fxDt = juice.update(dt);
      particlesRef.current.update(fxDt);
      textsRef.current.update(fxDt);
      const anim = animRef.current;
      if (anim && now - anim.start >= TOTAL_MS) animRef.current = null;
      drawFrame(
        gameCanvas.ctx,
        canvas,
        now,
        stateRef.current.cells,
        animRef.current,
        particlesRef.current,
        textsRef.current,
        juice,
        !motionReduced,
      );
    });
    return () => gameCanvas.stop();
  }, [phase]);

  if (phase === "select") {
    return (
      <LevelSelect
        title="2048"
        subtitle={
          loading
            ? "Đang tải tiến độ…"
            : "5 cột mốc • 5 thử thách giới hạn nước • Săn 3 sao"
        }
        levels={g2048Levels}
        progress={progress}
        onSelect={(id) => {
          const def = g2048Levels.find((level) => level.id === id);
          if (def) begin(def);
        }}
      />
    );
  }

  const targetTile = Number(currentDef.params?.targetTile ?? 2048);
  const maxMoves = Number(currentDef.params?.maxMoves ?? 0);
  const movesLeft = maxMoves > 0 ? Math.max(0, maxMoves - state.moves) : null;
  const best = Math.max(
    0,
    ...Object.values(progress).map((item) => item.bestScore ?? 0),
    state.score,
  );
  const upcomingId = nextLevelId(g2048Levels, result?.levelId ?? currentDef.id);
  const upcomingDef = result?.completed
    ? g2048Levels.find((level) => level.id === upcomingId)
    : undefined;

  return (
    <div className="flex w-full max-w-[480px] flex-col items-center gap-3 px-4 text-foreground">
      <div className="flex min-h-11 w-full items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[12px] font-extrabold text-foreground/55">
          Màn {currentDef.id} · {currentDef.name}
        </span>
        <button
          type="button"
          onClick={() => begin(currentDef)}
          className="flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface-2 px-4 text-[13px] font-bold transition-all active:scale-95"
        >
          🔄 Chơi lại
        </button>
      </div>

      <div className="grid w-full grid-cols-3 gap-2">
        {[
          { label: "Điểm", value: String(state.score), color: "text-white" },
          { label: "Kỷ lục", value: String(best), color: "text-amber-300" },
          { label: "Mục tiêu", value: `đạt ${targetTile}`, color: "text-cyan-300" },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-2xl border border-white/10 bg-[#14121c] px-3 py-2.5 text-center shadow-lg shadow-black/15"
          >
            <div className="text-[9px] font-extrabold tracking-wider text-white/45 uppercase">
              {item.label}
            </div>
            <div className={`mt-1 truncate text-[21px] leading-none font-black ${item.color}`}>
              {item.value}
            </div>
          </div>
        ))}
      </div>

      {movesLeft !== null ? (
        <div
          className={`rounded-full border px-4 py-1.5 text-[12px] font-extrabold ${
            movesLeft <= 20
              ? "border-rose-300/30 bg-rose-400/10 text-rose-200"
              : "border-indigo-300/20 bg-indigo-400/10 text-indigo-200"
          }`}
        >
          Còn {movesLeft}/{maxMoves} nước
        </div>
      ) : null}

      <div
        className="relative w-full touch-none select-none rounded-3xl border border-indigo-500/20 bg-gradient-to-b from-indigo-900/45 to-indigo-950/40 p-2"
        onTouchStart={(event) => {
          const point = event.touches[0];
          if (point) touch.current = { x: point.clientX, y: point.clientY };
        }}
        onTouchEnd={(event) => {
          const start = touch.current;
          touch.current = null;
          const end = event.changedTouches[0];
          if (!start || !end) return;
          const dx = end.clientX - start.x;
          const dy = end.clientY - start.y;
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
          move(
            Math.abs(dx) > Math.abs(dy)
              ? dx > 0
                ? "right"
                : "left"
              : dy > 0
                ? "down"
                : "up",
          );
        }}
      >
        <canvas
          ref={canvasRef}
          aria-label={`Bàn 2048 màn ${currentDef.id}, mục tiêu đạt ${targetTile}`}
          className="block aspect-square w-full"
        />

        {(state.over || state.completed) && phase === "playing" ? (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-3xl bg-black/55 backdrop-blur-[2px]">
            <span className="text-5xl">{state.completed ? "🏆" : "😵"}</span>
            <span className="text-[19px] font-extrabold">
              {state.completed ? `${targetTile}! Giỏi quá!` : "Hết nước rồi!"}
            </span>
            <span className="text-[14px] font-bold text-white/65">
              Điểm: {state.score}
            </span>
          </div>
        ) : null}
      </div>

      <p className="text-center text-[12px] font-semibold text-foreground/45">
        Vuốt hoặc dùng phím mũi tên • Mục tiêu <b>đạt {targetTile}</b>
        {movesLeft !== null ? ` trong ${maxMoves} nước` : ""}
      </p>

      <LevelBanner
        level={currentDef.id}
        title={currentDef.name}
        show={phase === "playing" && banner}
        onDone={dismissBanner}
      />
      <LevelResultDialog
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title={
          result?.completed
            ? `Đạt ${targetTile}!`
            : maxMoves > 0
              ? "Hết lượt thử thách!"
              : "Hết nước rồi!"
        }
        stats={[
          { label: "Điểm", value: String(result?.score ?? 0) },
          {
            label: "Số nước",
            value: `${result?.moves ?? 0}${maxMoves > 0 ? `/${maxMoves}` : ""}`,
          },
          { label: "Ô lớn nhất", value: String(result?.maxTile ?? 0) },
          { label: "Thờ i gian", value: `${Math.round((result?.timeMs ?? 0) / 1000)}s` },
        ]}
        hasNext={upcomingDef !== undefined}
        onReplay={() => begin(currentDef)}
        onNext={() => {
          if (upcomingDef) begin(upcomingDef);
        }}
        onExit={exitToSelect}
      />
    </div>
  );
}
