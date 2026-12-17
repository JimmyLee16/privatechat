"use client";
// Breakout — 15 màn, physics pure trong lib; canvas chỉ render/input/FX.

import {
  B_H,
  B_PADDLE_Y,
  B_W,
  applyLevel,
  launchBreakout,
  newBreakout,
  setPaddle,
  tickBreakout,
  type BreakoutPowerUp,
  type BreakoutState,
} from "@/lib/games/solo/breakout";
import { breakoutLevels } from "@/lib/games/levels/defs/breakout";
import { nextLevelId, useLevelProgress } from "@/lib/games/levels";
import type { LevelDef } from "@/lib/games/levels/types";
import {
  mountGameCanvas,
  reducedMotion,
  type GameCanvas,
} from "@/lib/games/canvas";
import {
  FloatingTextManager,
  Juice,
  LevelBanner,
  ParticleSystem,
  playSfx,
} from "@/components/games/fx";
import { LevelSelect } from "@/components/games/levels/LevelSelect";
import { LevelResult } from "@/components/games/levels/LevelResult";
import {
  createBreakoutSprites,
  drawBallSprite,
  drawBrickSprite,
  drawPaddleSprite,
  drawPowerUpSprite,
  type BreakoutSprites,
} from "./breakout-sprites";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as RPointerEvent,
} from "react";

const FIRST_SEED = Date.now();
const TRAIL_LENGTH = 8;

interface ViewState {
  score: number;
  lives: number;
  level: number;
  launched: boolean;
  over: boolean;
}

interface ResultState {
  level: number;
  score: number;
  lives: number;
  completed: boolean;
  timeMs: number;
  stars: 0 | 1 | 2 | 3;
}

type Trails = Map<number, { x: number; y: number }[]>;

function viewFromState(state: BreakoutState): ViewState {
  return {
    score: state.score,
    lives: state.lives,
    level: state.level,
    launched: state.launched,
    over: state.over,
  };
}

function drawFrame(
  gc: GameCanvas,
  canvas: HTMLCanvasElement,
  state: BreakoutState,
  sprites: BreakoutSprites,
  trails: Trails,
  particles: ParticleSystem,
  juice: Juice,
  texts: FloatingTextManager,
) {
  const ctx = gc.ctx;
  ctx.save();
  ctx.scale(
    (canvas.clientWidth || B_W) / B_W,
    (canvas.clientHeight || B_H) / B_H,
  );
  juice.applyShake(ctx);
  ctx.drawImage(sprites.background, 0, 0, B_W, B_H);

  for (const brick of state.bricks) drawBrickSprite(ctx, sprites, brick);
  for (const drop of state.powerUps) drawPowerUpSprite(ctx, sprites, drop);

  const balls = state.balls?.length ? state.balls : [state.ball];
  for (let i = 0; i < balls.length; i += 1) {
    const trail = trails.get(balls[i]!.id ?? i) ?? [];
    for (let p = 0; p < trail.length; p += 1) {
      const amount = (p + 1) / trail.length;
      drawBallSprite(
        ctx,
        sprites,
        trail[p]!.x,
        trail[p]!.y,
        0.35 + amount * 0.45,
        amount * 0.28,
      );
    }
  }
  for (let i = 0; i < balls.length; i += 1) {
    drawBallSprite(ctx, sprites, balls[i]!.x, balls[i]!.y);
  }

  drawPaddleSprite(
    ctx,
    sprites,
    state.paddle.x,
    B_PADDLE_Y,
    state.paddle.w,
  );
  particles.render(ctx);
  texts.render(ctx);
  juice.renderFlash(ctx, B_W, B_H);
  ctx.restore();
}

const POWERUP_TEXT: Record<BreakoutPowerUp, string> = {
  wide: "PADDLE RỘNG",
  multi: "3 BÓNG",
  slow: "CHẬM LẠI",
  life: "+1 MẠNG",
};

export function BreakoutGame({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef<BreakoutState>(newBreakout(FIRST_SEED, breakoutLevels[0]));
  const spritesRef = useRef<BreakoutSprites | null>(null);
  const particlesRef = useRef(new ParticleSystem());
  const juiceRef = useRef(new Juice());
  const textsRef = useRef(new FloatingTextManager());
  const trailsRef = useRef<Trails>(new Map());
  const reported = useRef(false);
  const bannerRef = useRef(true);
  const elapsedRef = useRef(0);
  const [phase, setPhase] = useState<"select" | "playing" | "result">("select");
  const [banner, setBanner] = useState(true);
  const [view, setView] = useState<ViewState>({
    score: 0,
    lives: 3,
    level: 1,
    launched: false,
    over: false,
  });
  const [result, setResult] = useState<ResultState | null>(null);
  const { progress, loading, saveResult } = useLevelProgress("local", "breakout");

  const begin = useCallback((def: LevelDef, carryRun = false) => {
    const next = carryRun
      ? applyLevel(sim.current, def)
      : newBreakout(Date.now(), def);
    sim.current = next;
    spritesRef.current = createBreakoutSprites(next.bricks);
    particlesRef.current.clear();
    textsRef.current.clear();
    juiceRef.current = new Juice();
    trailsRef.current.clear();
    reported.current = false;
    elapsedRef.current = 0;
    bannerRef.current = true;
    setBanner(true);
    setResult(null);
    setView(viewFromState(next));
    setPhase("playing");
  }, []);

  const startById = useCallback(
    (id: number) => {
      const def = breakoutLevels.find((level) => level.id === id);
      if (def) begin(def);
    },
    [begin],
  );

  const exitToSelect = useCallback(() => {
    bannerRef.current = false;
    setBanner(false);
    setResult(null);
    setPhase("select");
  }, []);

  const replay = useCallback(() => {
    const id = result?.level ?? sim.current.level;
    const def = breakoutLevels.find((level) => level.id === id);
    if (def) begin(def);
  }, [begin, result]);

  const next = useCallback(() => {
    if (!result?.completed) return;
    const id = nextLevelId(breakoutLevels, result.level);
    const def = breakoutLevels.find((level) => level.id === id);
    if (def) begin(def, true);
  }, [begin, result]);

  const dismissBanner = useCallback(() => {
    bannerRef.current = false;
    setBanner(false);
  }, []);

  const doLaunch = useCallback(() => {
    const state = sim.current;
    if (phase !== "playing" || bannerRef.current || state.over || state.launched) {
      return;
    }
    sim.current = launchBreakout(state);
    setView((current) => ({ ...current, launched: true }));
    navigator.vibrate?.(8);
  }, [phase]);

  const toLogicalX = useCallback((clientX: number): number => {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const rect = canvas.getBoundingClientRect();
    return ((clientX - rect.left) / Math.max(1, rect.width)) * B_W;
  }, []);

  useEffect(() => {
    if (phase !== "playing") return;
    const handler = (event: KeyboardEvent) => {
      const state = sim.current;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        if (state.over || bannerRef.current) return;
        sim.current = setPaddle(
          state,
          state.paddle.x + (event.key === "ArrowLeft" ? -30 : 30),
        );
      } else if (event.key === " ") {
        event.preventDefault();
        doLaunch();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [doLaunch, phase]);

  const handlePointerDown = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      const state = sim.current;
      if (phase !== "playing" || bannerRef.current || state.over) return;
      sim.current = setPaddle(
        state,
        toLogicalX(event.clientX) - state.paddle.w / 2,
      );
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer đã rời khỏi canvas.
      }
      doLaunch();
    },
    [doLaunch, phase, toLogicalX],
  );

  const handlePointerMove = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      const state = sim.current;
      if (phase !== "playing" || bannerRef.current || state.over) return;
      sim.current = setPaddle(
        state,
        toLogicalX(event.clientX) - state.paddle.w / 2,
      );
    },
    [phase, toLogicalX],
  );

  useEffect(() => {
    if (phase !== "playing") return;
    const canvas = canvasRef.current;
    if (!canvas || !canvas.getContext("2d")) return;
    if (!spritesRef.current) {
      spritesRef.current = createBreakoutSprites(sim.current.bricks);
    }
    const gc = mountGameCanvas(canvas);
    const motionReduced = reducedMotion();

    gc.start((dt) => {
      const particles = particlesRef.current;
      const juice = juiceRef.current;
      const texts = textsRef.current;
      const fxDt = juice.update(dt);
      particles.update(fxDt);
      texts.update(fxDt);

      const previous = sim.current;
      let state = previous;
      if (!bannerRef.current) {
        state = tickBreakout(previous, fxDt);
        sim.current = state;
        elapsedRef.current += fxDt;
      }

      if (state !== previous) {
        setView((current) => {
          if (
            current.score === state.score &&
            current.lives === state.lives &&
            current.level === state.level &&
            current.launched === state.launched &&
            current.over === state.over
          ) {
            return current;
          }
          return viewFromState(state);
        });

        for (const event of state.events) {
          if (event.type === "brick-break") {
            const { brick } = event;
            particles.burst(brick.x + brick.w / 2, brick.y + brick.h / 2, {
              count: 13,
              speed: 135,
              spread: Math.PI * 2,
              life: 0.48,
              size: 4.5,
              color: brick.color,
              gravity: 290,
              drag: 0.97,
              shape: "square",
            });
            texts.add(String(event.points), brick.x + brick.w / 2, brick.y, {
              prefix: "+",
              color: brick.color,
              size: 14,
              life: 0.7,
              vy: -34,
            });
            playSfx("pop");
          } else if (event.type === "brick-hit") {
            const { brick } = event;
            particles.burst(brick.x + brick.w / 2, brick.y + brick.h / 2, {
              count: 4,
              speed: 65,
              life: 0.2,
              size: 2,
              color: "#e0f2fe",
              gravity: 40,
              shape: "spark",
            });
            playSfx("tap");
          } else if (event.type === "paddle-hit") {
            juice.flash(0.08, "#a5f3fc");
            particles.burst(event.x, event.y, {
              count: 5,
              speed: 55,
              life: 0.22,
              size: 2,
              color: "#67e8f9",
              shape: "spark",
            });
          } else if (event.type === "life-lost") {
            juice.shake(8);
            playSfx("lose");
            navigator.vibrate?.(45);
          } else if (event.type === "power-up") {
            playSfx("pickup");
            texts.add(POWERUP_TEXT[event.kind], event.x, event.y - 18, {
              color: "#fef08a",
              size: 13,
              life: 0.9,
              vy: -38,
            });
          } else if (event.type === "level-clear") {
            particles.burst(B_W / 2, 185, {
              count: 70,
              speed: 190,
              spread: Math.PI * 2,
              life: 1.1,
              size: 5,
              color: ["#67e8f9", "#f9a8d4", "#fde047", "#6ee7b7", "#c4b5fd"],
              gravity: 180,
              drag: 0.985,
              shape: "square",
            });
            juice.flash(0.16, "#fef3c7");
            playSfx("win");
          }
        }
        if (state.score > previous.score) navigator.vibrate?.(6);
      }

      const trails = trailsRef.current;
      const balls = state.balls?.length ? state.balls : [state.ball];
      if (motionReduced || !state.launched || state.over) {
        trails.clear();
      } else {
        const alive = new Set<number>();
        for (let i = 0; i < balls.length; i += 1) {
          const ball = balls[i]!;
          const id = ball.id ?? i;
          alive.add(id);
          const trail = trails.get(id) ?? [];
          trail.push({ x: ball.x, y: ball.y });
          if (trail.length > TRAIL_LENGTH) trail.shift();
          trails.set(id, trail);
        }
        for (const id of trails.keys()) {
          if (!alive.has(id)) trails.delete(id);
        }
      }

      if ((state.over || state.completed) && !reported.current) {
        reported.current = true;
        bannerRef.current = false;
        setBanner(false);
        const def = state.levelDef ?? breakoutLevels[state.level - 1]!;
        const timeMs = Math.round(elapsedRef.current * 1000);
        const completed = state.completed;
        setResult({
          level: state.level,
          score: state.score,
          lives: state.lives,
          completed,
          timeMs,
          stars: 0,
        });
        setPhase("result");
        onOver(
          state.score,
          completed ? `🏆 Hoàn thành màn ${state.level}` : `💥 Màn ${state.level}`,
        );
        void saveResult(def, {
          completed,
          score: state.score,
          timeMs,
        }).then(
          (saved) => {
            setResult((current) =>
              current?.level === def.id ? { ...current, stars: saved.stars } : current,
            );
          },
          () => undefined,
        );
      }

      drawFrame(
        gc,
        canvas,
        state,
        spritesRef.current!,
        trails,
        particles,
        juice,
        texts,
      );
    });
    return () => gc.stop();
  }, [onOver, phase, saveResult]);

  if (phase === "select") {
    return (
      <LevelSelect
        title="Phá gạch"
        subtitle={
          loading
            ? "Đang tải tiến độ…"
            : "15 màn thủ công • gạch giáp • 4 loại capsule"
        }
        levels={breakoutLevels}
        progress={progress}
        onSelect={startById}
      />
    );
  }

  const currentDef = breakoutLevels.find((level) => level.id === view.level);
  const nextId = result ? nextLevelId(breakoutLevels, result.level) : null;

  return (
    <div className="flex w-full max-w-[440px] flex-col items-center gap-3 px-4">
      <div className="flex w-full items-center justify-center gap-2 px-1">
        <span className="rounded-full bg-surface px-3 py-1.5 text-[13px] font-extrabold text-foreground/80">
          Điểm <span className="text-cyan-300">{view.score}</span>
        </span>
        <span
          aria-label={`${view.lives} mạng`}
          className="rounded-full bg-surface px-3 py-1.5 text-[13px] font-extrabold"
        >
          {view.lives > 0 ? "❤️".repeat(view.lives) : "🖤"}
        </span>
        <span className="rounded-full bg-surface px-3 py-1.5 text-[13px] font-extrabold text-foreground/80">
          Màn <span className="text-amber-300">{view.level}</span>
        </span>
      </div>
      <div
        className="relative w-full touch-none overflow-hidden rounded-3xl border border-line select-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="Sân chơi Phá gạch"
          style={{ width: "100%", aspectRatio: `${B_W}/${B_H}` }}
        />
        {!view.launched && !view.over && !banner && phase === "playing" ? (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/35">
            <span className="text-5xl">⚡</span>
            <span className="rounded-full bg-white/15 px-6 py-3 text-[16px] font-extrabold backdrop-blur">
              Chạm để thả bóng
            </span>
            <span className="text-[13px] font-bold text-white/65">
              {currentDef?.name}
            </span>
          </div>
        ) : null}
      </div>
      <p className="text-center text-[12px] font-semibold text-foreground/40">
        Vuốt để hứng bóng • W rộng paddle • M ba bóng • S chậm • L thêm mạng
      </p>

      <LevelBanner
        level={view.level}
        title={currentDef?.name}
        show={phase === "playing" && banner}
        onDone={dismissBanner}
      />
      <LevelResult
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title={result?.completed ? "Phá gạch thành công!" : "Hết mạng rồi!"}
        stats={[
          { label: "Điểm", value: String(result?.score ?? 0) },
          { label: "Mạng còn", value: String(result?.lives ?? 0) },
          {
            label: "Thời gian",
            value: `${Math.floor((result?.timeMs ?? 0) / 1000)}s`,
          },
        ]}
        hasNext={result?.completed === true && nextId !== null}
        onReplay={replay}
        onNext={next}
        onExit={exitToSelect}
      />
    </div>
  );
}
