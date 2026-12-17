"use client";
// Flappy theo màn: physics thuần trong lib, canvas giữ sprite/FX và cross-fade stage.
// Parrot + palette ngày/đêm + Dexie `flappy:theme` được giữ nguyên.

import { LevelResult as LevelResultDialog } from "@/components/games/levels/LevelResult";
import { LevelSelect } from "@/components/games/levels/LevelSelect";
import {
  FloatingTextManager,
  Juice,
  LevelBanner,
  ParticleSystem,
  playSfx,
} from "@/components/games/fx";
import {
  createFlappySprites,
  drawFlappyBackground,
  drawFlappyGround,
  FLAPPY_BG_SOURCES,
  FLAPPY_CAP_H,
  getFlappyFeatherTexture,
  type FlappyBgImages,
  type FlappySprites,
  type FlappyTheme,
} from "@/components/games/solo/flappy-sprites";
import { reducedMotion } from "@/lib/games/canvas";
import { getMeta, setMeta } from "@/lib/db";
import {
  nextLevelId,
  starsFor,
  useLevelProgress,
  type LevelDef,
  type LevelResult,
} from "@/lib/games/levels";
import { flappyLevels } from "@/lib/games/levels/defs/flappy";
import {
  F_BIRD_X,
  F_GROUND,
  F_H,
  F_PIPE_W,
  F_W,
  flap,
  newFlappy,
  tick,
  type FlappyState,
} from "@/lib/games/solo/flappy";
import { useCallback, useEffect, useRef, useState } from "react";

const THEME_KEY = "flappy:theme";
const PARROT_SRC = "/games/animals/parrot.png";
const WING_FILL = "#e2574c";
const WING_EDGE = "#8f2a1c";
const TRANSITION_SECONDS = 0.85;

type Phase = "select" | "playing" | "result";

interface ViewState {
  started: boolean;
  over: boolean;
  completed: boolean;
  score: number;
  target: number;
}

interface ResultState {
  won: boolean;
  stars: 0 | 1 | 2 | 3;
  score: number;
  timeMs: number;
}

interface FlappyFx {
  particles: ParticleSystem;
  juice: Juice;
  texts: FloatingTextManager;
}

function viewOf(state: FlappyState): ViewState {
  return {
    started: state.started,
    over: state.over,
    completed: state.completed,
    score: state.score,
    target: state.targetScore,
  };
}

function drawBird(
  ctx: CanvasRenderingContext2D,
  state: FlappyState,
  now: number,
  img: HTMLImageElement | null,
) {
  ctx.save();
  ctx.translate(F_BIRD_X, state.y);
  ctx.rotate(Math.max(-0.5, Math.min(1.1, state.vy / 500)));
  if (img) {
    const width = 30;
    const height =
      width * (img.naturalWidth > 0 ? img.naturalHeight / img.naturalWidth : 1);
    ctx.drawImage(img, -width / 2, -height / 2, width, height);
    const angle = state.started && !state.over && !state.completed
      ? Math.sin(now * 0.02) * 0.65 - 0.3
      : -0.3;
    ctx.save();
    ctx.translate(-10, -3);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.ellipse(-5.5, 0, 6.5, 3.8, 0, 0, Math.PI * 2);
    ctx.fillStyle = WING_FILL;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = WING_EDGE;
    ctx.stroke();
    ctx.restore();
  } else {
    ctx.font = "26px serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("🐤", 0, 0);
  }
  ctx.restore();
}

function drawPipes(
  ctx: CanvasRenderingContext2D,
  state: FlappyState,
  sprites: FlappySprites,
) {
  for (const pipe of state.pipes) {
    const top = pipe.gapY - state.gap / 2;
    const bottom = pipe.gapY + state.gap / 2;
    if (top > 0) {
      ctx.drawImage(sprites.body, pipe.x, 0, F_PIPE_W, top);
      ctx.drawImage(
        sprites.cap,
        pipe.x - 3,
        top - FLAPPY_CAP_H,
        F_PIPE_W + 6,
        FLAPPY_CAP_H,
      );
    }
    const bottomHeight = F_H - F_GROUND - bottom;
    if (bottomHeight > 0) {
      ctx.drawImage(sprites.body, pipe.x, bottom, F_PIPE_W, bottomHeight);
      ctx.drawImage(
        sprites.cap,
        pipe.x - 3,
        bottom,
        F_PIPE_W + 6,
        FLAPPY_CAP_H,
      );
    }
  }
}

export function FlappyGame({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const { progress, loading, saveResult } = useLevelProgress("local", "flappy");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef<FlappyState>(newFlappy());
  const levelRef = useRef<LevelDef | null>(null);
  const onOverRef = useRef(onOver);
  const finishRef = useRef<(state: FlappyState) => void>(() => undefined);
  const reported = useRef(false);
  const runRef = useRef(0);
  const bannerRef = useRef(false);
  const worldX = useRef(0);
  const stageRef = useRef(0);
  const transitionRef = useRef({ from: 0, to: 0, age: TRANSITION_SECONDS });
  const parrotRef = useRef<HTMLImageElement | null>(null);
  const featherRef = useRef<HTMLImageElement | null>(null);
  const imagesRef = useRef<FlappyBgImages>({
    building: null,
    tree: null,
    cloud: null,
    cloudAlt: null,
    star: null,
  });
  const spritesRef = useRef<{
    theme: FlappyTheme;
    sprites: FlappySprites;
  } | null>(null);
  const [fx] = useState<FlappyFx>(() => ({
    particles: new ParticleSystem(),
    juice: new Juice(),
    texts: new FloatingTextManager(),
  }));
  const [phase, setPhase] = useState<Phase>("select");
  const [level, setLevel] = useState<LevelDef | null>(null);
  const [session, setSession] = useState(0);
  const [banner, setBanner] = useState(false);
  const [result, setResult] = useState<ResultState | null>(null);
  const [view, setView] = useState<ViewState>(() => viewOf(newFlappy()));
  const [theme, setTheme] = useState<FlappyTheme>("night");
  const themeRef = useRef<FlappyTheme>("night");
  const arenaVisible = phase !== "select";

  useEffect(() => {
    onOverRef.current = onOver;
  }, [onOver]);

  useEffect(() => {
    void getMeta(THEME_KEY).then((value) => {
      if (value === "day" || value === "night") {
        themeRef.current = value;
        setTheme(value);
      }
    });
  }, []);

  useEffect(() => {
    let disposed = false;
    const parrot = new Image();
    parrot.onload = () => {
      if (!disposed) parrotRef.current = parrot;
    };
    parrot.src = PARROT_SRC;
    featherRef.current = getFlappyFeatherTexture();
    for (const key of Object.keys(FLAPPY_BG_SOURCES) as (keyof FlappyBgImages)[]) {
      const image = new Image();
      image.decoding = "async";
      image.onload = () => {
        if (!disposed) imagesRef.current[key] = image;
      };
      image.src = FLAPPY_BG_SOURCES[key];
    }
    return () => {
      disposed = true;
      parrotRef.current = null;
    };
  }, []);

  const startLevel = useCallback((levelId: number) => {
    const def = flappyLevels.find((candidate) => candidate.id === levelId);
    if (!def) return;
    const nextStage = Number(def.params?.theme ?? 0);
    const previousStage = stageRef.current;
    stageRef.current = nextStage;
    transitionRef.current = {
      from: previousStage,
      to: nextStage,
      age: previousStage === nextStage ? TRANSITION_SECONDS : 0,
    };
    levelRef.current = def;
    sim.current = newFlappy(def);
    reported.current = false;
    worldX.current = 0;
    fx.particles.clear();
    fx.texts.clear();
    runRef.current += 1;
    setSession(runRef.current);
    setLevel(def);
    setView(viewOf(sim.current));
    setResult(null);
    bannerRef.current = true;
    setBanner(true);
    setPhase("playing");
  }, [fx]);

  const exitToLevels = useCallback(() => {
    runRef.current += 1;
    levelRef.current = null;
    sim.current = newFlappy();
    reported.current = false;
    fx.particles.clear();
    fx.texts.clear();
    setLevel(null);
    setResult(null);
    bannerRef.current = false;
    setBanner(false);
    setPhase("select");
  }, [fx]);

  const finish = useCallback((state: FlappyState) => {
    const def = levelRef.current;
    if (!def || reported.current || (!state.over && !state.completed)) return;
    reported.current = true;
    const won = state.completed;
    const score = state.score;
    const timeMs = Math.round(state.t * 1000);
    const run = runRef.current;
    const levelResult: LevelResult = { completed: won, score, timeMs };
    onOverRef.current(score, `Màn ${def.id}: ${score}/${state.targetScore} ống`);
    void saveResult(def, levelResult)
      .then((saved) => {
        if (run !== runRef.current) return;
        setResult({ won, stars: won ? saved.stars : 0, score, timeMs });
        setPhase("result");
      })
      .catch(() => {
        if (run !== runRef.current) return;
        setResult({
          won,
          stars: won ? starsFor(def, levelResult) : 0,
          score,
          timeMs,
        });
        setPhase("result");
      });
  }, [saveResult]);

  useEffect(() => {
    finishRef.current = finish;
  }, [finish]);

  const dismissBanner = useCallback(() => {
    bannerRef.current = false;
    setBanner(false);
  }, []);

  const tap = useCallback(() => {
    if (phase !== "playing" || bannerRef.current) return;
    const previous = sim.current;
    if (previous.over || previous.completed) return;
    const next = flap(previous);
    if (next === previous) return;
    sim.current = next;
    setView(viewOf(next));
    fx.particles.burst(F_BIRD_X - 15, next.y + 5, {
      count: 7,
      speed: 46,
      spread: Math.PI * 1.6,
      life: 0.48,
      size: 3.4,
      color: ["#ffd93b", "#e2574c", "#f8f3d8"],
      gravity: 95,
      drag: 0.94,
      texture: featherRef.current ?? undefined,
      shape: "square",
    });
    playSfx("flap");
    navigator.vibrate?.(8);
  }, [fx, phase]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === " " && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        tap();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [tap]);

  useEffect(() => {
    if (!arenaVisible) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = F_W * dpr;
    canvas.height = F_H * dpr;
    ctx.scale(dpr, dpr);
    const motionReduced = reducedMotion();
    let raf = 0;
    let loseTimer = 0;
    let last = performance.now();

    const loop = (now: number) => {
      const rawDt = Math.max(0, (now - last) / 1000);
      last = now;
      const dt = fx.juice.update(rawDt);
      const previous = sim.current;
      const state = tick(previous, dt);
      sim.current = state;
      if (
        state.score !== previous.score ||
        state.started !== previous.started ||
        state.over !== previous.over ||
        state.completed !== previous.completed
      ) {
        setView(viewOf(state));
      }

      if (state.score > previous.score) {
        fx.texts.add("1", F_BIRD_X + 28, state.y - 24, {
          prefix: "+",
          color: "#fff7a8",
          size: 23,
          life: 0.8,
          vy: -42,
        });
        playSfx("pickup");
        navigator.vibrate?.(10);
      }
      if (state.over && !previous.over) {
        fx.juice.shake(7);
        fx.juice.flash(0.42, "#ff5a5f");
        fx.particles.burst(F_BIRD_X, state.y, {
          count: 14,
          speed: 85,
          life: 0.55,
          size: 4,
          color: ["#e2574c", "#ffd93b", "#ffffff"],
          gravity: 180,
          texture: featherRef.current ?? undefined,
        });
        playSfx("hit");
        const run = runRef.current;
        loseTimer = window.setTimeout(() => {
          if (run === runRef.current) playSfx("lose");
        }, 120);
        navigator.vibrate?.([80, 40, 80]);
        finishRef.current(state);
      }
      if (state.completed && !previous.completed) {
        fx.particles.burst(F_W / 2, F_H / 2 - 40, {
          count: 28,
          speed: 125,
          life: 0.9,
          size: 4.5,
          color: ["#ffd93b", "#4ecf9f", "#ffffff"],
          gravity: 130,
          texture: featherRef.current ?? undefined,
        });
        playSfx("win");
        navigator.vibrate?.([35, 35, 70]);
        finishRef.current(state);
      }

      if (!state.over && !state.completed) {
        worldX.current += Math.min(dt, 0.05) * state.speed;
      }
      transitionRef.current.age += rawDt;
      fx.particles.update(rawDt);
      fx.texts.update(rawDt);

      if (spritesRef.current?.theme !== themeRef.current) {
        spritesRef.current = {
          theme: themeRef.current,
          sprites: createFlappySprites(themeRef.current),
        };
      }
      const sprites = spritesRef.current.sprites;
      const transition = transitionRef.current;
      const progress = Math.min(1, transition.age / TRANSITION_SECONDS);
      const eased = progress * progress * (3 - 2 * progress);

      ctx.clearRect(0, 0, F_W, F_H);
      ctx.save();
      fx.juice.applyShake(ctx);
      if (transition.from !== transition.to && progress < 1) {
        drawFlappyBackground(ctx, transition.from, imagesRef.current, worldX.current, now, themeRef.current, motionReduced);
        ctx.save();
        ctx.globalAlpha = eased;
        drawFlappyBackground(ctx, transition.to, imagesRef.current, worldX.current, now, themeRef.current, motionReduced);
        ctx.restore();
      } else {
        drawFlappyBackground(ctx, stageRef.current, imagesRef.current, worldX.current, now, themeRef.current, motionReduced);
      }
      drawPipes(ctx, state, sprites);
      drawFlappyGround(ctx, sprites, worldX.current);
      drawBird(ctx, state, now, parrotRef.current);
      fx.particles.render(ctx);
      fx.texts.render(ctx);

      ctx.save();
      ctx.fillStyle = "#ffffff";
      ctx.font = "800 28px system-ui";
      ctx.textAlign = "center";
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 6;
      ctx.fillText(
        state.targetScore > 0 ? `${state.score}/${state.targetScore}` : String(state.score),
        F_W / 2,
        54,
      );
      ctx.restore();
      ctx.restore();
      fx.juice.renderFlash(ctx, F_W, F_H);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(loseTimer);
      fx.particles.clear();
      fx.texts.clear();
    };
  }, [arenaVisible, fx, session]);

  if (!arenaVisible) {
    return loading ? (
      <div className="flex min-h-56 items-center justify-center text-[14px] font-bold text-foreground/50">
        Đang tải tiến độ...
      </div>
    ) : (
      <LevelSelect
        title="Vẹt bay"
        subtitle="10 vùng tr\u1eddi — khe hẹp dần, ống nhanh dần, ống chuyển động từ màn 4."
        levels={flappyLevels}
        progress={progress}
        onSelect={startLevel}
      />
    );
  }

  const nextId = level ? nextLevelId(flappyLevels, level.id) : null;
  return (
    <div className="flex w-full max-w-[440px] flex-col items-center gap-3 px-4">
      <div className="flex min-h-11 w-full items-center justify-between gap-2">
        <button
          type="button"
          onClick={exitToLevels}
          className="min-h-11 rounded-xl px-2 text-[13px] font-bold text-foreground/55 transition-colors hover:bg-surface-2 hover:text-foreground"
        >
          ‹ Chọn màn
        </button>
        <span className="min-w-0 flex-1 truncate text-right text-[12px] font-extrabold text-foreground/65">
          Màn {level?.id} · {level?.name}
        </span>
        <span className="rounded-full bg-white/10 px-3 py-1.5 text-[13px] font-black text-amber-300">
          {view.score}/{view.target}
        </span>
      </div>

      <div
        className="relative w-full touch-none overflow-hidden rounded-3xl border border-line select-none"
        onPointerDown={tap}
      >
        <canvas
          ref={canvasRef}
          aria-label={`Vẹt bay màn ${level?.id ?? 1}: vượt ${view.target} ống`}
          className="block w-full"
          style={{ aspectRatio: `${F_W}/${F_H}` }}
        />
        <button
          type="button"
          aria-label={theme === "night" ? "Đổi sang theme ban ngày" : "Đổi sang theme ban đêm"}
          onClick={(event) => {
            event.stopPropagation();
            const next: FlappyTheme = theme === "night" ? "day" : "night";
            setTheme(next);
            themeRef.current = next;
            void setMeta(THEME_KEY, next);
          }}
          onPointerDown={(event) => event.stopPropagation()}
          className="absolute top-2 right-2 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-xl backdrop-blur transition-all active:scale-95"
        >
          {theme === "night" ? "☀️" : "🌙"}
        </button>
        {!view.started && !view.over && !view.completed && !banner ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/45 px-6 text-center">
            <span className="text-[12px] font-black tracking-[0.18em] text-white/65">
              {level?.goal}
            </span>
            <span className="text-6xl">🦜</span>
            <span className="rounded-full bg-white/15 px-6 py-3 text-[16px] font-extrabold backdrop-blur">
              Chạm để bay!
            </span>
          </div>
        ) : null}
      </div>

      <p className="text-center text-[12px] font-semibold text-foreground/40">
        Chạm hoặc nhấn Space để vỗ cánh. Vượt đủ {view.target} ống để qua màn.
      </p>

      {level ? (
        <LevelBanner
          level={level.id}
          title={level.name}
          show={banner}
          onDone={dismissBanner}
        />
      ) : null}

      <LevelResultDialog
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title={result?.won ? "Qua màn!" : "Thử lại nhé!"}
        stats={[
          { label: "Ống đã qua", value: `${result?.score ?? 0}/${view.target}` },
          { label: "Th\u1eddi gian", value: `${((result?.timeMs ?? 0) / 1000).toFixed(1)} giây` },
          { label: "Vùng tr\u1eddi", value: level?.name ?? "" },
        ]}
        hasNext={Boolean(result?.won && nextId !== null)}
        onReplay={() => level && startLevel(level.id)}
        onNext={() => nextId !== null && startLevel(nextId)}
        onExit={exitToLevels}
      />
    </div>
  );
}
