"use client";
// PongGame — đấu theo màn với physics thuần trong pong.ts; canvas chỉ giữ FX view.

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
  createPongSprites,
  PONG_BALL_SPRITE_SIZE,
  PONG_PADDLE_PAD,
  PONG_THEMES,
  type PongSprites,
} from "@/components/games/solo/pong-sprites";
import { assetUrl, PARTICLES } from "@/lib/games/assets";
import {
  mountGameCanvas,
  reducedMotion,
  withAlpha,
  type GameCanvas,
} from "@/lib/games/canvas";
import {
  nextLevelId,
  starsFor,
  useLevelProgress,
  type LevelDef,
} from "@/lib/games/levels";
import { pongLevels } from "@/lib/games/levels/defs/pong";
import {
  P_AI_X,
  P_BALL_R,
  P_H,
  P_PADDLE_H,
  P_PADDLE_W,
  P_PLAYER_X,
  P_W,
  launchPong,
  newPong,
  setPaddleY,
  tickPong,
  type PongEvent,
  type PongSide,
  type PongState,
} from "@/lib/games/solo/pong";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as RPointerEvent,
} from "react";

const PLAYER_COLOR = "#22d3ee";
const AI_COLOR = "#fb7185";
const TRAIL_LENGTH = 14;

type Phase = "select" | "playing" | "result";

interface ViewState {
  playerScore: number;
  aiScore: number;
  target: number;
  started: boolean;
  over: boolean;
  winner: PongSide | null;
}

interface ResultState {
  won: boolean;
  stars: 0 | 1 | 2 | 3;
  score: number;
  playerScore: number;
  aiScore: number;
}

interface ArenaFx {
  particles: ParticleSystem;
  juice: Juice;
  texts: FloatingTextManager;
  sprites: PongSprites;
}

function viewOf(state: PongState): ViewState {
  return {
    playerScore: state.playerScore,
    aiScore: state.aiScore,
    target: state.level?.target ?? 0,
    started: state.started,
    over: state.over,
    winner: state.winner,
  };
}

function finalScore(state: PongState): number {
  const shutout = state.winner === "player" && state.aiScore === 0;
  return state.playerScore + (shutout ? (state.level?.target ?? 0) : 0);
}

function drawScore(
  ctx: CanvasRenderingContext2D,
  state: PongState,
  motionReduced: boolean,
): void {
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "900 52px ui-monospace, SFMono-Regular, Consolas, monospace";
  for (const [value, x, color] of [
    [state.playerScore, 78, PLAYER_COLOR],
    [state.aiScore, P_W - 78, AI_COLOR],
  ] as const) {
    ctx.fillStyle = withAlpha("#ffffff", 0.82);
    ctx.shadowColor = color;
    ctx.shadowBlur = motionReduced ? 3 : 16;
    ctx.fillText(String(value).padStart(2, "0"), x, 58);
  }
  ctx.shadowBlur = 0;
  ctx.font = "800 10px system-ui, sans-serif";
  ctx.fillStyle = withAlpha("#ffffff", 0.38);
  ctx.fillText("BẠN", 78, 24);
  ctx.fillText("AI", P_W - 78, 24);
  ctx.font = "700 12px ui-monospace, monospace";
  ctx.fillStyle = withAlpha("#ffffff", 0.32);
  ctx.fillText(`ĐẾN ${state.level?.target ?? 0}`, P_W / 2, 88);
  ctx.restore();
}

/** Vẽ trong hệ toạ độ logic 360×520; trail/FX là view-only, ngoài pure state. */
function drawFrame(
  gc: GameCanvas,
  el: HTMLCanvasElement,
  state: PongState,
  motionReduced: boolean,
  trail: { x: number; y: number }[],
  fx: ArenaFx,
  ballPulse: number,
): void {
  const width = el.clientWidth;
  const height = el.clientHeight;
  if (width < 10 || height < 10) return;
  const ctx = gc.ctx;
  ctx.save();
  ctx.scale(width / P_W, height / P_H);
  fx.juice.applyShake(ctx);

  ctx.drawImage(fx.sprites.arena, 0, 0, P_W, P_H);
  drawScore(ctx, state, motionReduced);

  if (motionReduced || !state.started || state.over) {
    trail.length = 0;
  } else {
    const last = trail[trail.length - 1];
    if (!last || Math.hypot(last.x - state.ball.x, last.y - state.ball.y) > 0.8) {
      trail.push({ x: state.ball.x, y: state.ball.y });
      if (trail.length > TRAIL_LENGTH) trail.shift();
    }
  }

  ctx.save();
  for (let i = 0; i < trail.length; i++) {
    const amount = (i + 1) / trail.length;
    const point = trail[i]!;
    ctx.fillStyle = withAlpha(fx.sprites.accent, amount * 0.24);
    ctx.shadowColor = fx.sprites.accent;
    ctx.shadowBlur = motionReduced ? 0 : 7;
    ctx.beginPath();
    ctx.arc(
      point.x,
      point.y,
      P_BALL_R * (0.22 + amount * 0.58),
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  ctx.restore();

  const paddleSpriteW = P_PADDLE_W + PONG_PADDLE_PAD * 2;
  const paddleSpriteH = P_PADDLE_H + PONG_PADDLE_PAD * 2;
  ctx.drawImage(
    fx.sprites.playerPaddle,
    P_PLAYER_X - PONG_PADDLE_PAD,
    state.player.y - P_PADDLE_H / 2 - PONG_PADDLE_PAD,
    paddleSpriteW,
    paddleSpriteH,
  );
  ctx.drawImage(
    fx.sprites.aiPaddle,
    P_AI_X - PONG_PADDLE_PAD,
    state.ai.y - P_PADDLE_H / 2 - PONG_PADDLE_PAD,
    paddleSpriteW,
    paddleSpriteH,
  );

  const ballSize = PONG_BALL_SPRITE_SIZE + ballPulse * 10;
  ctx.drawImage(
    fx.sprites.ball,
    state.ball.x - ballSize / 2,
    state.ball.y - ballSize / 2,
    ballSize,
    ballSize,
  );

  fx.particles.render(ctx);
  fx.texts.render(ctx);
  fx.juice.renderFlash(ctx, P_W, P_H);
  ctx.restore();
}

export function PongGame({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const { progress, loading, saveResult } = useLevelProgress("local", "pong");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef<PongState | null>(null);
  const levelRef = useRef<LevelDef | null>(null);
  const reported = useRef(false);
  const dragging = useRef<number | null>(null);
  const trailRef = useRef<{ x: number; y: number }[]>([]);
  const ballPulse = useRef(0);
  const runRef = useRef(0);
  const onOverRef = useRef(onOver);
  const finishRef = useRef<(state: PongState) => void>(() => undefined);
  const [phase, setPhase] = useState<Phase>("select");
  const [level, setLevel] = useState<LevelDef | null>(null);
  const [session, setSession] = useState(0);
  const [banner, setBanner] = useState(false);
  const [result, setResult] = useState<ResultState | null>(null);
  const [view, setView] = useState<ViewState>({
    playerScore: 0,
    aiScore: 0,
    target: 0,
    started: false,
    over: false,
    winner: null,
  });
  const arenaVisible = phase !== "select";

  useEffect(() => {
    onOverRef.current = onOver;
  }, [onOver]);

  const get = useCallback(() => {
    sim.current ??= newPong(
      (Math.random() * 0x7fffffff) | 0,
      levelRef.current ?? pongLevels[0],
    );
    return sim.current;
  }, []);

  const sync = useCallback((prev: PongState, next: PongState) => {
    if (
      prev.playerScore !== next.playerScore ||
      prev.aiScore !== next.aiScore ||
      prev.started !== next.started ||
      prev.over !== next.over ||
      prev.winner !== next.winner
    ) {
      setView(viewOf(next));
    }
  }, []);

  const startLevel = useCallback((levelId: number) => {
    const def = pongLevels.find((candidate) => candidate.id === levelId);
    if (!def) return;
    levelRef.current = def;
    sim.current = newPong((Math.random() * 0x7fffffff) | 0, def);
    reported.current = false;
    dragging.current = null;
    trailRef.current = [];
    ballPulse.current = 0;
    runRef.current += 1;
    setSession(runRef.current);
    setLevel(def);
    setView(viewOf(sim.current));
    setResult(null);
    setBanner(true);
    setPhase("playing");
  }, []);

  const exitToLevels = useCallback(() => {
    runRef.current += 1;
    sim.current = null;
    levelRef.current = null;
    setLevel(null);
    setResult(null);
    setBanner(false);
    setPhase("select");
  }, []);

  const finish = useCallback(
    (state: PongState) => {
      const def = levelRef.current;
      if (!def || !state.winner || reported.current) return;
      reported.current = true;
      const won = state.winner === "player";
      const score = finalScore(state);
      const run = runRef.current;
      playSfx(won ? "win" : "lose");
      navigator.vibrate?.(won ? [35, 35, 70] : [90, 45, 90]);
      onOverRef.current(
        score,
        `Màn ${def.id}: ${state.playerScore}-${state.aiScore}${won && state.aiScore === 0 ? " · shutout" : ""}`,
      );
      const levelResult = { completed: won, score };
      void saveResult(def, levelResult)
        .then((saved) => {
          if (run !== runRef.current) return;
          setResult({
            won,
            stars: won ? saved.stars : 0,
            score,
            playerScore: state.playerScore,
            aiScore: state.aiScore,
          });
          setPhase("result");
        })
        .catch(() => {
          if (run !== runRef.current) return;
          setResult({
            won,
            stars: starsFor(def, levelResult),
            score,
            playerScore: state.playerScore,
            aiScore: state.aiScore,
          });
          setPhase("result");
        });
    },
    [saveResult],
  );

  useEffect(() => {
    finishRef.current = finish;
  }, [finish]);

  const doLaunch = useCallback(() => {
    if (banner) return;
    const prev = get();
    if (prev.over || prev.started) return;
    const next = launchPong(prev);
    sim.current = next;
    sync(prev, next);
    navigator.vibrate?.(8);
  }, [banner, get, sync]);

  /** clientY (CSS px) → tâm paddle theo toạ độ logic 0..520. */
  const toLogicalY = useCallback((clientY: number): number => {
    const el = canvasRef.current;
    if (!el) return P_H / 2;
    const rect = el.getBoundingClientRect();
    return ((clientY - rect.top) / Math.max(1, rect.height)) * P_H;
  }, []);

  const movePlayer = useCallback(
    (y: number) => {
      const prev = get();
      if (prev.over) return;
      sim.current = setPaddleY(prev, y);
    },
    [get],
  );

  useEffect(() => {
    if (phase !== "playing") return;
    const handleKey = (event: KeyboardEvent) => {
      const state = get();
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        if (state.over) return;
        movePlayer(state.player.y + (event.key === "ArrowUp" ? -30 : 30));
      } else if (event.key === " ") {
        event.preventDefault();
        doLaunch();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [doLaunch, get, movePlayer, phase]);

  const handlePointerDown = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      if (phase !== "playing" || get().over) return;
      dragging.current = event.pointerId;
      movePlayer(toLogicalY(event.clientY));
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture may already be released.
      }
      doLaunch();
    },
    [doLaunch, get, movePlayer, phase, toLogicalY],
  );

  const handlePointerMove = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      if (dragging.current !== event.pointerId) return;
      movePlayer(toLogicalY(event.clientY));
    },
    [movePlayer, toLogicalY],
  );

  const endDrag = useCallback((event: RPointerEvent<HTMLDivElement>) => {
    if (dragging.current === event.pointerId) dragging.current = null;
  }, []);

  useEffect(() => {
    if (!arenaVisible) return;
    const el = canvasRef.current;
    if (!el) return;
    const gc = mountGameCanvas(el);
    const motionReduced = reducedMotion();
    const def = levelRef.current ?? pongLevels[0];
    const sprites = createPongSprites(Number(def.params?.theme ?? 0), motionReduced);
    const particles = new ParticleSystem();
    const juice = new Juice();
    const texts = new FloatingTextManager();
    const spark = ParticleSystem.loadTexture(assetUrl(PARTICLES.spark));
    const fx: ArenaFx = { particles, juice, texts, sprites };
    get();

    const emit = (event: PongEvent) => {
      if (event.type === "paddleHit") {
        const color = event.side === "player" ? PLAYER_COLOR : AI_COLOR;
        particles.burst(event.x, event.y, {
          count: 18,
          speed: 145,
          spread: Math.PI * 1.7,
          life: 0.42,
          size: 3.5,
          color: [color, "#ffffff", sprites.accent],
          gravity: 0,
          drag: 0.94,
          texture: spark,
          shape: "spark",
        });
        ballPulse.current = 1;
        juice.flash(0.055, color);
        playSfx("tap");
        navigator.vibrate?.(5);
      } else if (event.type === "wallHit") {
        particles.burst(event.x, event.y, {
          count: 6,
          speed: 65,
          life: 0.25,
          size: 2.5,
          color: sprites.accent,
          gravity: 0,
          drag: 0.92,
          texture: spark,
          shape: "spark",
        });
        playSfx("pop");
      } else {
        trailRef.current = [];
        if (event.side === "player") {
          texts.add("1", P_W - 64, event.y, {
            prefix: "+",
            color: PLAYER_COLOR,
            size: 28,
            life: 0.85,
            vy: -42,
          });
          particles.burst(P_W - 20, event.y, {
            count: 24,
            speed: 170,
            life: 0.6,
            size: 4,
            color: [PLAYER_COLOR, sprites.accent, "#ffffff"],
            gravity: 80,
            texture: spark,
          });
          playSfx("pickup");
        } else {
          juice.shake(3);
          playSfx("error");
        }
      }
    };

    gc.start((dt) => {
      const prev = get();
      const effectiveDt = juice.update(dt);
      const next = tickPong(prev, effectiveDt);
      sim.current = next;
      if (next !== prev) {
        for (const event of next.events) emit(event);
        sync(prev, next);
        if (next.over && !prev.over) finishRef.current(next);
      }
      particles.update(dt);
      texts.update(dt);
      ballPulse.current = Math.max(0, ballPulse.current - dt * 6);
      drawFrame(
        gc,
        el,
        next,
        motionReduced,
        trailRef.current,
        fx,
        ballPulse.current,
      );
    });
    return () => {
      particles.clear();
      texts.clear();
      gc.stop();
    };
  }, [arenaVisible, get, session, sync]);

  if (!arenaVisible) {
    return loading ? (
      <div className="flex min-h-56 items-center justify-center text-[14px] font-bold text-foreground/50">
        Đang tải tiến độ...
      </div>
    ) : (
      <LevelSelect
        title="Bóng bàn neon"
        subtitle="Thắng từng màn để thử thách AI nhanh và chính xác hơn."
        levels={pongLevels}
        progress={progress}
        onSelect={startLevel}
      />
    );
  }

  const themeIndex = Number(level?.params?.theme ?? 0);
  const accent = PONG_THEMES[themeIndex]?.accent ?? PONG_THEMES[0].accent;
  const nextId = level ? nextLevelId(pongLevels, level.id) : null;

  return (
    <div className="flex w-full max-w-[440px] flex-col items-center gap-3 px-4">
      <div className="flex min-h-11 w-full items-center justify-between gap-3">
        <button
          type="button"
          onClick={exitToLevels}
          className="min-h-11 rounded-xl px-2 text-[13px] font-bold text-foreground/55 transition-colors hover:bg-surface-2 hover:text-foreground"
        >
          ‹ Chọn màn
        </button>
        <span className="text-right text-[12px] font-extrabold text-foreground/65">
          Màn {level?.id} · {level?.name}
        </span>
      </div>

      <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center px-3">
        <div className="text-left">
          <div className="text-[10px] font-black tracking-[0.2em] text-cyan-300/60">
            BẠN
          </div>
          <div
            className="text-4xl leading-none font-black text-cyan-300"
            style={{ textShadow: "0 0 18px rgba(34,211,238,0.6)" }}
          >
            {view.playerScore}
          </div>
        </div>
        <div className="rounded-full border border-white/10 px-3 py-1 text-[11px] font-extrabold text-foreground/45">
          ĐẾN {view.target}
        </div>
        <div className="text-right">
          <div className="text-[10px] font-black tracking-[0.2em] text-rose-300/60">
            AI
          </div>
          <div
            className="text-4xl leading-none font-black text-rose-400"
            style={{ textShadow: "0 0 18px rgba(251,113,133,0.55)" }}
          >
            {view.aiScore}
          </div>
        </div>
      </div>

      <div
        className="relative w-full touch-none overflow-hidden rounded-3xl border bg-[#070b16] select-none"
        style={{ borderColor: withAlpha(accent, 0.3) }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <canvas
          ref={canvasRef}
          aria-label="Sân Bóng bàn neon: paddle trái của bạn, paddle phải của AI"
          className="block w-full"
          style={{ aspectRatio: `${P_W} / ${P_H}` }}
        />

        {!view.started && !view.over && !banner ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/45 px-6 text-center">
            <span className="text-[12px] font-black tracking-[0.22em] text-foreground/45">
              {level?.goal}
            </span>
            <span className="text-[24px] font-black text-white">{level?.name}</span>
            <span
              className="rounded-full px-6 py-3 text-[15px] font-extrabold text-white backdrop-blur"
              style={{ backgroundColor: withAlpha(accent, 0.24) }}
            >
              Chạm để phát bóng
            </span>
          </div>
        ) : null}
      </div>

      <p className="text-center text-[12px] font-semibold text-foreground/40">
        Kéo paddle trái theo ngón tay hoặc dùng ↑ ↓. Ghi đủ {view.target} điểm
        trước AI để thắng; thắng shutout được thưởng điểm.
      </p>

      {level ? (
        <LevelBanner
          level={level.id}
          title={level.name}
          show={banner}
          onDone={() => setBanner(false)}
        />
      ) : null}

      <LevelResultDialog
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title={result?.won ? "Chiến thắng!" : "AI đã thắng"}
        stats={[
          {
            label: "Tỷ số",
            value: `${result?.playerScore ?? 0} – ${result?.aiScore ?? 0}`,
          },
          { label: "Điểm", value: String(result?.score ?? 0) },
          { label: "Cấp AI", value: level?.name ?? "" },
        ]}
        hasNext={Boolean(result?.won && nextId !== null)}
        onReplay={() => level && startLevel(level.id)}
        onNext={() => nextId !== null && startLevel(nextId)}
        onExit={exitToLevels}
      />
    </div>
  );
}
