"use client";
// StackGame — tháp pseudo-3D, debris vật lý và 20 màn theo độ cao.
// Logic deterministic ở lib; Image/canvas/SFX/FX chỉ tồn tại ở view.

import {
  FloatingTextManager,
  Juice,
  LevelBanner,
  ParticleSystem,
  playSfx,
} from "@/components/games/fx";
import { LevelResult } from "@/components/games/levels/LevelResult";
import { LevelSelect } from "@/components/games/levels/LevelSelect";
import { assetUrl, PARTICLES } from "@/lib/games/assets";
import {
  mountGameCanvas,
  reducedMotion,
  type GameCanvas,
} from "@/lib/games/canvas";
import {
  nextLevelId,
  useLevelProgress,
  type LevelDef,
} from "@/lib/games/levels";
import { stackLevels } from "@/lib/games/levels/defs/stack";
import {
  STACK_BLOCK_H,
  STACK_H,
  STACK_W,
  dropStack,
  newStack,
  tickStack,
  type StackBlock,
  type StackCutPart,
  type StackState,
} from "@/lib/games/solo/stack";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as RPointerEvent,
} from "react";
import {
  createStackSprites,
  drawStackBackground,
  drawStackBlock,
  type StackSprites,
} from "./stack-sprites";

const CAMERA_TOP = 190;
const FIRST_SEED = Date.now();
const TAU = Math.PI * 2;

interface FallingPart extends StackCutPart {
  t: number;
  life: number;
  vy: number;
  vx: number;
  rotation: number;
  spin: number;
}

interface FlashRing {
  x: number;
  y: number;
  t: number;
  life: number;
}

interface ViewState {
  score: number;
  over: boolean;
  started: boolean;
  completed: boolean;
  perfects: number;
  combo: number;
}

interface ResultState {
  level: number;
  completed: boolean;
  score: number;
  perfects: number;
  timeMs: number;
  stars: 0 | 1 | 2 | 3;
}

function viewFrom(state: StackState): ViewState {
  return {
    score: state.score,
    over: state.over,
    started: state.started,
    completed: state.completed === true,
    perfects: state.perfects ?? 0,
    combo: state.combo ?? 0,
  };
}

function drawFrame(
  gc: GameCanvas,
  canvas: HTMLCanvasElement,
  state: StackState,
  sprites: StackSprites,
  parts: FallingPart[],
  rings: FlashRing[],
  offsetY: number,
  altitude: number,
  time: number,
  motionReduced: boolean,
  particles: ParticleSystem,
  texts: FloatingTextManager,
  juice: Juice,
) {
  const ctx = gc.ctx;
  ctx.save();
  ctx.scale(
    (canvas.clientWidth || STACK_W) / STACK_W,
    (canvas.clientHeight || STACK_H) / STACK_H,
  );
  drawStackBackground(ctx, sprites, altitude, time, motionReduced);

  ctx.save();
  juice.applyShake(ctx);
  if (!motionReduced && state.score >= 12) {
    const angle =
      Math.sin(time * 2.15) * Math.min(0.015, (state.score - 11) * 0.0005);
    ctx.translate(STACK_W / 2, STACK_H - 30);
    ctx.rotate(angle);
    ctx.translate(-STACK_W / 2, -(STACK_H - 30));
  }

  const floorY = STACK_H - 30 + offsetY;
  if (floorY < STACK_H + 40) {
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.fillRect(22, floorY, STACK_W - 44, 2);
  }
  for (const block of state.blocks) {
    const y = block.y + offsetY;
    if (y > -60 && y < STACK_H + 60) {
      drawStackBlock(ctx, sprites, block, block.x, y);
    }
  }
  for (const part of parts) {
    drawStackBlock(
      ctx,
      sprites,
      part,
      part.x,
      part.y + offsetY,
      {
        alpha: Math.max(0, 1 - part.t / part.life),
        rotation: motionReduced ? 0 : part.rotation,
      },
    );
  }

  for (const ring of rings) {
    const progress = Math.min(1, ring.t / ring.life);
    const radius = 12 + progress * 66;
    ctx.save();
    ctx.globalAlpha = (1 - progress) * 0.9;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3 - progress * 2;
    ctx.beginPath();
    ctx.ellipse(
      ring.x,
      ring.y + offsetY,
      radius,
      radius * 0.38,
      0,
      0,
      TAU,
    );
    ctx.stroke();
    ctx.restore();
  }

  if (!state.over && !state.completed) {
    const current: StackBlock = {
      x: state.current.x,
      y: state.current.y,
      w: state.current.w,
      h: STACK_BLOCK_H,
      level: state.blocks[state.blocks.length - 1]!.level + 1,
    };
    drawStackBlock(
      ctx,
      sprites,
      current,
      current.x,
      current.y + offsetY,
      { current: true },
    );
  }
  particles.render(ctx);
  texts.render(ctx);
  ctx.restore();
  juice.renderFlash(ctx, STACK_W, STACK_H);
  ctx.restore();
}

export function StackGame({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef<StackState>(newStack(FIRST_SEED, stackLevels[0]));
  const defRef = useRef<LevelDef>(stackLevels[0]!);
  const spritesRef = useRef<StackSprites | null>(null);
  const particlesRef = useRef(new ParticleSystem());
  const juiceRef = useRef(new Juice());
  const textsRef = useRef(new FloatingTextManager());
  const textureRef = useRef<HTMLImageElement | null>(null);
  const reported = useRef(false);
  const runId = useRef(0);
  const bannerRef = useRef(false);
  const endTimerRef = useRef<number | null>(null);
  const partsRef = useRef<FallingPart[]>([]);
  const ringsRef = useRef<FlashRing[]>([]);
  const cameraRef = useRef(0);
  const altitudeRef = useRef(0);
  const timeRef = useRef(0);
  const [phase, setPhase] = useState<"select" | "playing" | "result">("select");
  const [currentDef, setCurrentDef] = useState<LevelDef>(stackLevels[0]!);
  const [banner, setBanner] = useState(false);
  const [view, setView] = useState<ViewState>({
    score: 0,
    over: false,
    started: false,
    completed: false,
    perfects: 0,
    combo: 0,
  });
  const [result, setResult] = useState<ResultState | null>(null);
  const { progress, loading, saveResult } = useLevelProgress("local", "stack");

  const sync = useCallback((state: StackState) => {
    setView((current) => {
      const next = viewFrom(state);
      return current.score === next.score &&
        current.over === next.over &&
        current.started === next.started &&
        current.completed === next.completed &&
        current.perfects === next.perfects &&
        current.combo === next.combo
        ? current
        : next;
    });
  }, []);

  const clearEndTimer = useCallback(() => {
    if (endTimerRef.current !== null) {
      window.clearTimeout(endTimerRef.current);
      endTimerRef.current = null;
    }
  }, []);

  const begin = useCallback(
    (def: LevelDef) => {
      clearEndTimer();
      runId.current += 1;
      const next = newStack(Date.now(), def);
      sim.current = next;
      defRef.current = def;
      spritesRef.current = createStackSprites(def.id, next.blocks[0]!.w);
      particlesRef.current.clear();
      textsRef.current.clear();
      juiceRef.current = new Juice();
      partsRef.current = [];
      ringsRef.current = [];
      cameraRef.current = 0;
      altitudeRef.current = 0;
      timeRef.current = 0;
      reported.current = false;
      bannerRef.current = true;
      setCurrentDef(def);
      setResult(null);
      setView(viewFrom(next));
      setBanner(true);
      setPhase("playing");
      playSfx("levelup");
    },
    [clearEndTimer],
  );

  const finishRun = useCallback(
    (state: StackState) => {
      endTimerRef.current = null;
      const def = defRef.current;
      const thisRun = runId.current;
      const completed = state.completed === true && !state.over;
      const timeMs = Math.round((state.elapsed ?? 0) * 1000);
      bannerRef.current = false;
      setBanner(false);
      setResult({
        level: def.id,
        completed,
        score: state.score,
        perfects: state.perfects ?? 0,
        timeMs,
        stars: completed ? 1 : 0,
      });
      setPhase("result");
      onOver(
        state.score,
        `${completed ? "Hoàn thành" : "Dừng ở"} màn ${def.id}: ${state.score} tầng`,
      );
      // score = độ cao; par.score trong defs chính là goalHeight.
      void saveResult(def, { completed, score: state.score, timeMs }).then(
        (saved) => {
          if (thisRun !== runId.current) return;
          setResult((current) =>
            current?.level === def.id
              ? { ...current, stars: saved.stars }
              : current,
          );
        },
        () => undefined,
      );
    },
    [onOver, saveResult],
  );

  const exitToSelect = useCallback(() => {
    clearEndTimer();
    runId.current += 1;
    reported.current = false;
    bannerRef.current = false;
    setBanner(false);
    setResult(null);
    setPhase("select");
  }, [clearEndTimer]);

  const dismissBanner = useCallback(() => {
    bannerRef.current = false;
    setBanner(false);
  }, []);

  const drop = useCallback(() => {
    if (phase !== "playing" || bannerRef.current) return;
    const previous = sim.current;
    if (previous.over || previous.completed) return;
    const dropped = dropStack(previous);
    const next = dropped.state;
    sim.current = next;
    playSfx("drop");

    const below = previous.blocks[previous.blocks.length - 1]!;
    if (dropped.cutPart) {
      const direction =
        dropped.cutPart.x + dropped.cutPart.w / 2 < below.x + below.w / 2
          ? -1
          : 1;
      partsRef.current.push({
        ...dropped.cutPart,
        t: 0,
        life: 1.35,
        vy: 34,
        vx: direction * 58,
        rotation: 0,
        spin: direction * (2.8 + Math.min(3, dropped.cutPart.w / 30)),
      });
    }

    const placed = next.blocks[next.blocks.length - 1]!;
    const effectX = placed.x + placed.w / 2;
    const effectY = placed.y + cameraRef.current + placed.h / 2;
    if (dropped.perfect) {
      ringsRef.current.push({ x: effectX, y: placed.y + placed.h / 2, t: 0, life: 0.55 });
      particlesRef.current.burst(effectX, effectY, {
        count: 26 + Math.min(18, (next.combo ?? 0) * 2),
        speed: 150,
        spread: TAU,
        life: 0.75,
        size: 4.5,
        color: ["#ffffff", "#fef08a", "#a5f3fc"],
        gravity: 95,
        drag: 0.97,
        texture: textureRef.current ?? undefined,
      });
      textsRef.current.add(
        (next.combo ?? 0) > 1 ? `PERFECT! ×${next.combo}` : "PERFECT!",
        effectX,
        effectY - 24,
        { color: "#ffffff", size: 20, life: 0.9, vy: -42 },
      );
      juiceRef.current.flash(0.11, "#ffffff");
      juiceRef.current.freezeFor(0.025);
      playSfx("pickup");
    }

    if (next.over) {
      juiceRef.current.shake(9);
      juiceRef.current.flash(0.2, "#fb7185");
      playSfx("lose");
      navigator.vibrate?.([60, 30, 80]);
    } else if (next.completed) {
      particlesRef.current.burst(STACK_W / 2, effectY, {
        count: 72,
        speed: 205,
        spread: TAU,
        life: 1.15,
        size: 5.5,
        color: ["#ffffff", "#fde047", "#67e8f9", "#f0abfc"],
        gravity: 160,
        drag: 0.985,
        texture: textureRef.current ?? undefined,
      });
      textsRef.current.add("ĐẠT MỤC TIÊU!", STACK_W / 2, effectY - 48, {
        color: "#fef08a",
        size: 22,
        life: 1.2,
        vy: -34,
      });
      juiceRef.current.flash(0.18, "#fef3c7");
      playSfx("win");
      navigator.vibrate?.([20, 35, 20]);
    } else {
      navigator.vibrate?.(dropped.perfect ? 12 : 6);
    }
    sync(next);

    if ((next.over || next.completed) && !reported.current) {
      reported.current = true;
      const thisRun = runId.current;
      // Đợi một nhịp ngắn để debris/ring/shake hiển thị trước result dialog.
      endTimerRef.current = window.setTimeout(() => {
        if (thisRun === runId.current) finishRun(next);
      }, 600);
    }
  }, [finishRun, phase, sync]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || (event.key !== " " && event.code !== "Space")) return;
      event.preventDefault();
      drop();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drop]);

  const handlePointerDown = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      drop();
    },
    [drop],
  );

  useEffect(() => {
    textureRef.current = ParticleSystem.loadTexture(assetUrl(PARTICLES.star));
    return () => {
      runId.current += 1;
      if (endTimerRef.current !== null) window.clearTimeout(endTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (phase !== "playing") return;
    const canvas = canvasRef.current;
    if (!canvas || !canvas.getContext("2d")) return;
    spritesRef.current ??= createStackSprites(
      defRef.current.id,
      sim.current.blocks[0]!.w,
    );
    const gc = mountGameCanvas(canvas);
    const motionReduced = reducedMotion();

    gc.start((dt) => {
      const particles = particlesRef.current;
      const texts = textsRef.current;
      const juice = juiceRef.current;
      const fxDt = juice.update(dt);
      const previous = sim.current;
      const next = bannerRef.current ? previous : tickStack(previous, fxDt);
      sim.current = next;
      if (!motionReduced && !bannerRef.current) timeRef.current += dt;

      for (let i = partsRef.current.length - 1; i >= 0; i -= 1) {
        const part = partsRef.current[i]!;
        part.t += fxDt;
        if (part.t >= part.life) {
          partsRef.current.splice(i, 1);
          continue;
        }
        part.vy += 540 * fxDt;
        part.x += part.vx * fxDt;
        part.y += part.vy * fxDt;
        if (!motionReduced) part.rotation += part.spin * fxDt;
      }
      for (let i = ringsRef.current.length - 1; i >= 0; i -= 1) {
        const ring = ringsRef.current[i]!;
        ring.t += fxDt;
        if (ring.t >= ring.life) ringsRef.current.splice(i, 1);
      }
      particles.update(fxDt);
      texts.update(fxDt);

      const target = Math.max(0, CAMERA_TOP - next.current.y);
      cameraRef.current = motionReduced
        ? target
        : cameraRef.current + (target - cameraRef.current) * (1 - Math.exp(-12 * dt));
      altitudeRef.current = motionReduced
        ? next.score
        : altitudeRef.current +
          (next.score - altitudeRef.current) * (1 - Math.exp(-4 * dt));
      drawFrame(
        gc,
        canvas,
        next,
        spritesRef.current!,
        partsRef.current,
        ringsRef.current,
        cameraRef.current,
        altitudeRef.current,
        timeRef.current,
        motionReduced,
        particles,
        texts,
        juice,
      );
    });
    return () => gc.stop();
  }, [phase]);

  if (phase === "select") {
    return (
      <LevelSelect
        title="Tháp chồng"
        subtitle={
          loading
            ? "Đang tải tiến độ…"
            : "20 màn • thành phố, tầng mây và không gian • gió từ màn 10"
        }
        levels={stackLevels}
        progress={progress}
        onSelect={(id) => {
          const def = stackLevels.find((level) => level.id === id);
          if (def) begin(def);
        }}
      />
    );
  }

  const goalHeight = Number(currentDef.params?.goalHeight ?? 0);
  const upcomingId = nextLevelId(stackLevels, result?.level ?? currentDef.id);
  const upcomingDef = result?.completed
    ? stackLevels.find((level) => level.id === upcomingId)
    : undefined;

  return (
    <div className="flex w-full max-w-[440px] flex-col items-center gap-3 px-4 text-foreground">
      <div className="flex min-h-11 w-full flex-wrap items-center justify-center gap-2 px-1">
        <span className="rounded-full bg-surface px-3 py-1.5 text-[13px] font-extrabold text-foreground/80">
          Cao <span className="text-cyan-300">{view.score}/{goalHeight}</span>
        </span>
        <span className="rounded-full bg-surface px-3 py-1.5 text-[12px] font-extrabold text-foreground/70">
          PERFECT {view.perfects} · <span className="text-amber-300">×{view.combo}</span>
        </span>
        <span className="rounded-full bg-surface px-3 py-1.5 text-[13px] font-extrabold text-foreground/80">
          Màn <span className="text-fuchsia-300">{currentDef.id}</span>
        </span>
        {currentDef.params?.wind === 1 ? (
          <span className="rounded-full border border-sky-300/20 bg-sky-400/10 px-2.5 py-1 text-[11px] font-extrabold text-sky-200">
            GIÓ
          </span>
        ) : null}
      </div>

      <div
        className="relative w-full touch-none select-none overflow-hidden rounded-3xl border border-fuchsia-300/25 bg-[#14121c] shadow-2xl shadow-fuchsia-950/20"
        onPointerDown={handlePointerDown}
      >
        <canvas
          ref={canvasRef}
          aria-label={`Tháp chồng màn ${currentDef.id}, ${view.score} trên ${goalHeight} tầng`}
          className="block w-full"
          style={{ aspectRatio: `${STACK_W} / ${STACK_H}` }}
        />
        {!view.started && !view.over && !view.completed && !banner && phase === "playing" ? (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/30 text-center">
            <span className="rounded-full bg-white/15 px-6 py-3 text-[16px] font-extrabold backdrop-blur">
              Chạm để thả khối
            </span>
            <span className="px-8 text-[13px] font-semibold text-white/70">
              Thả khớp để giữ độ rộng và tạo chuỗi PERFECT
            </span>
          </div>
        ) : null}
      </div>
      <p className="text-center text-[12px] font-semibold text-foreground/45">
        Chạm hoặc nhấn Space để chốt khối • Mục tiêu {goalHeight} tầng
      </p>

      <LevelBanner
        level={currentDef.id}
        title={currentDef.name}
        show={phase === "playing" && banner}
        onDone={dismissBanner}
      />
      <LevelResult
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title={result?.completed ? "Chạm đỉnh thành công!" : "Tháp đổ rồi!"}
        stats={[
          { label: "Độ cao (điểm)", value: `${result?.score ?? 0}/${goalHeight}` },
          { label: "PERFECT", value: String(result?.perfects ?? 0) },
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
