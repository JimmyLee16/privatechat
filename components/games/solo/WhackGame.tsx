"use client";
// WhackGame — 12 wave trên canvas: sprite Kenney, hang đất, búa gỗ và FX.
// Luật deterministic nằm trong lib; component chỉ giữ clock, input, save và render.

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
  mountGameCanvas,
  reducedMotion,
  type GameCanvas,
} from "@/lib/games/canvas";
import { nextLevelId, useLevelProgress } from "@/lib/games/levels";
import { whackLevels } from "@/lib/games/levels/defs/whack";
import type { LevelDef } from "@/lib/games/levels/types";
import {
  newWhack,
  tickWhack,
  WHACK_ANIMALS,
  WHACK_CELLS,
  WHACK_LIVES,
  WHACK_POINTS,
  whackAt,
  type WhackAnimal,
  type WhackEvent,
  type WhackState,
} from "@/lib/games/solo/whack";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as RPointerEvent,
} from "react";
import {
  createWhackSprites,
  WHACK_VIEW_H,
  WHACK_VIEW_W,
  type WhackSprites,
} from "./whack-sprites";

const W = WHACK_VIEW_W;
const H = WHACK_VIEW_H;
const TAU = Math.PI * 2;
const INITIAL_VIEW: ViewState = {
  score: 0,
  lives: WHACK_LIVES,
  remaining: 30,
  combo: 0,
  over: false,
};
const HOLES = Array.from({ length: WHACK_CELLS }, (_, cell) => ({
  x: 65 + (cell % 3) * 130,
  y: 130 + Math.floor(cell / 3) * 125,
}));

interface ViewState {
  score: number;
  lives: number;
  remaining: number;
  combo: number;
  over: boolean;
}

interface ResultState {
  level: number;
  score: number;
  target: number;
  lives: number;
  hits: number;
  bestCombo: number;
  completed: boolean;
  timeMs: number;
  stars: 0 | 1 | 2 | 3;
}

interface PointerState {
  x: number;
  y: number;
  visible: boolean;
  swingAt: number;
}

interface FxTextures {
  star: HTMLImageElement;
  spark: HTMLImageElement;
  flame: HTMLImageElement;
  smoke: HTMLImageElement;
}

function activeEvent(state: WhackState, cell: number): WhackEvent | undefined {
  return state.events.find(
    (event) =>
      event.cell === cell &&
      event.resolved === null &&
      event.born <= state.elapsed &&
      state.elapsed - event.born < event.ttl,
  );
}

function viewFromState(state: WhackState): ViewState {
  return {
    score: state.score ?? state.hits,
    lives: state.lives ?? WHACK_LIVES,
    remaining: Math.max(
      0,
      Math.ceil(((state.durationMs ?? 30_000) - state.elapsed) / 1_000),
    ),
    combo: state.combo,
    over: state.over,
  };
}

function starPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rotation = 0,
) {
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? radius : radius * 0.45;
    const angle = rotation - Math.PI / 2 + (i * Math.PI) / 5;
    const px = x + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawAnimal(
  ctx: CanvasRenderingContext2D,
  event: WhackEvent,
  image: HTMLImageElement,
  sprites: WhackSprites,
  elapsed: number,
  now: number,
  motionReduced: boolean,
) {
  const hole = HOLES[event.cell]!;
  const age = Math.max(0, elapsed - event.born);
  const left = Math.max(0, event.ttl - age);
  const appear = Math.min(1, age / 170);
  const spring = motionReduced ? appear : easeOutBack(appear);
  const sink = Math.min(1, left / 150);
  const amount = Math.max(0, spring * sink);
  if (amount <= 0.005) return;

  const maxW = event.kind === "fast" ? 76 : 84;
  const maxH = event.kind === "fast" ? 76 : 84;
  const loaded = image.complete && image.naturalWidth > 0;
  const ratio = loaded ? image.naturalWidth / image.naturalHeight : 1;
  const w = ratio >= 1 ? maxW : maxW * ratio;
  const h = ratio >= 1 ? maxH / ratio : maxH;
  const bottomY = hole.y + 16 + (1 - amount) * 22;

  if (event.kind === "golden") {
    ctx.save();
    ctx.globalAlpha = 0.72 + Math.sin(now / 120) * 0.16;
    ctx.drawImage(sprites.goldenGlow, hole.x - 56, hole.y - 105, 112, 112);
    ctx.restore();
  } else if (event.kind === "fast") {
    ctx.save();
    ctx.strokeStyle = "rgba(125,211,252,0.8)";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    for (let i = 0; i < 3; i += 1) {
      const y = hole.y - 64 + i * 18;
      ctx.beginPath();
      ctx.moveTo(hole.x - 54 - i * 4, y);
      ctx.lineTo(hole.x - 36, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.save();
  ctx.translate(hole.x, bottomY);
  ctx.scale(0.76 + amount * 0.24, amount);
  if (event.kind === "bomb") {
    ctx.filter = "grayscale(1) brightness(0.52) contrast(1.25)";
  } else if (event.kind === "golden") {
    ctx.filter = "sepia(0.42) saturate(1.7) brightness(1.12)";
  }
  if (loaded) {
    ctx.drawImage(image, -w / 2, -h, w, h);
  } else {
    ctx.fillStyle = event.kind === "bomb" ? "#334155" : "#f8fafc";
    ctx.beginPath();
    ctx.arc(0, -34, 31, 0, TAU);
    ctx.fill();
    ctx.font = "34px system-ui";
    ctx.textAlign = "center";
    ctx.fillText("🐾", 0, -23);
  }
  ctx.filter = "none";

  if (event.kind === "armored" && (event.hp ?? 2) > 1) {
    ctx.drawImage(sprites.helmet, -32, -h - 3, 64, 40);
  } else if (event.kind === "fast") {
    ctx.font = "900 24px system-ui";
    ctx.textAlign = "center";
    ctx.fillStyle = "#e0f2fe";
    ctx.fillText("⚡", 27, -49);
  } else if (event.kind === "bomb") {
    ctx.fillStyle = "#7f1d1d";
    ctx.strokeStyle = "#fecaca";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(25, -54, 15, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fff7ed";
    ctx.font = "900 20px system-ui";
    ctx.textAlign = "center";
    ctx.fillText("!", 25, -47);
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(34, -67);
    ctx.quadraticCurveTo(43, -77, 45, -66);
    ctx.stroke();
  } else if (event.kind === "golden") {
    ctx.fillStyle = "#fff7ad";
    starPath(ctx, 27, -56, 12, now / 500);
    ctx.fill();
  }
  ctx.restore();

  if (event.kind === "golden") {
    ctx.fillStyle = "rgba(255,247,173,0.9)";
    for (let i = 0; i < 3; i += 1) {
      const angle = now / 650 + (i * TAU) / 3;
      starPath(
        ctx,
        hole.x + Math.cos(angle) * 46,
        hole.y - 47 + Math.sin(angle) * 31,
        4,
        angle,
      );
      ctx.fill();
    }
  }
}

function drawMallet(
  ctx: CanvasRenderingContext2D,
  sprites: WhackSprites,
  pointer: PointerState,
  now: number,
  motionReduced: boolean,
) {
  if (!pointer.visible) return;
  let rotation = -0.72;
  const swing = (now - pointer.swingAt) / 1_000;
  if (!motionReduced && swing >= 0 && swing < 0.2) {
    const t = swing / 0.2;
    const strike = t < 0.42 ? t / 0.42 : 1 - (t - 0.42) / 0.58;
    rotation += strike * 1.35;
  }
  ctx.save();
  ctx.translate(pointer.x + 20, pointer.y + 40);
  ctx.rotate(rotation);
  ctx.drawImage(sprites.mallet, -52, -99, 100, 116);
  ctx.restore();
}

function drawFrame(
  gc: GameCanvas,
  canvas: HTMLCanvasElement,
  state: WhackState,
  sprites: WhackSprites,
  animals: ReadonlyMap<WhackAnimal, HTMLImageElement>,
  particles: ParticleSystem,
  juice: Juice,
  texts: FloatingTextManager,
  pointer: PointerState,
  now: number,
  motionReduced: boolean,
) {
  const ctx = gc.ctx;
  ctx.save();
  ctx.scale((canvas.clientWidth || W) / W, (canvas.clientHeight || H) / H);
  juice.applyShake(ctx);
  ctx.drawImage(sprites.background, 0, 0, W, H);

  for (let cell = 0; cell < WHACK_CELLS; cell += 1) {
    const hole = HOLES[cell]!;
    const event = activeEvent(state, cell);
    ctx.drawImage(sprites.hole, hole.x - 66, hole.y - 25, 132, 64);
    if (event) {
      drawAnimal(
        ctx,
        event,
        animals.get(event.animal)!,
        sprites,
        state.elapsed,
        now,
        motionReduced,
      );
    }
    ctx.drawImage(sprites.mound, hole.x - 66, hole.y - 3, 132, 58);
    if (event) {
      const left = Math.max(0, event.ttl - (state.elapsed - event.born));
      const ratio = Math.max(0, Math.min(1, left / event.ttl));
      ctx.fillStyle = "rgba(20,35,20,0.35)";
      ctx.fillRect(hole.x - 39, hole.y + 48, 78, 4);
      ctx.fillStyle =
        event.kind === "bomb"
          ? "#f87171"
          : event.kind === "golden"
            ? "#fde047"
            : event.kind === "fast"
              ? "#7dd3fc"
              : "#d9f99d";
      ctx.fillRect(hole.x - 39, hole.y + 48, 78 * ratio, 4);
    }
  }

  particles.render(ctx);
  texts.render(ctx);
  drawMallet(ctx, sprites, pointer, now, motionReduced);
  juice.renderFlash(ctx, W, H);
  ctx.restore();
}

export function WhackGame({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef<WhackState>(newWhack(1, whackLevels[0]));
  const levelRef = useRef<LevelDef>(whackLevels[0]!);
  const particlesRef = useRef(new ParticleSystem());
  const juiceRef = useRef(new Juice());
  const textsRef = useRef(new FloatingTextManager());
  const texturesRef = useRef<FxTextures | null>(null);
  const pointerRef = useRef<PointerState>({
    x: W / 2,
    y: H / 2,
    visible: false,
    swingAt: -1_000,
  });
  const reported = useRef(false);
  const bannerRef = useRef(true);
  const finishRef = useRef<(state: WhackState) => void>(() => undefined);
  const [phase, setPhase] = useState<"select" | "playing" | "result">("select");
  const [banner, setBanner] = useState(true);
  const [levelId, setLevelId] = useState(1);
  const viewRef = useRef<ViewState>(INITIAL_VIEW);
  const [view, setView] = useState<ViewState>(INITIAL_VIEW);
  const [result, setResult] = useState<ResultState | null>(null);
  const { progress, loading, saveResult } = useLevelProgress("local", "whack");

  const syncView = useCallback((state: WhackState) => {
    const next = viewFromState(state);
    const prev = viewRef.current;
    if (
      next.score !== prev.score ||
      next.lives !== prev.lives ||
      next.remaining !== prev.remaining ||
      next.combo !== prev.combo ||
      next.over !== prev.over
    ) {
      viewRef.current = next;
      setView(next);
    }
  }, []);

  const begin = useCallback(
    (def: LevelDef) => {
      const fresh = newWhack(Date.now(), def);
      levelRef.current = def;
      sim.current = fresh;
      particlesRef.current.clear();
      textsRef.current.clear();
      juiceRef.current = new Juice();
      pointerRef.current.visible = false;
      reported.current = false;
      bannerRef.current = true;
      setBanner(true);
      setResult(null);
      setLevelId(def.id);
      viewRef.current = viewFromState(fresh);
      setView(viewRef.current);
      setPhase("playing");
    },
    [],
  );

  const startById = useCallback(
    (id: number) => {
      const def = whackLevels.find((level) => level.id === id);
      if (def) begin(def);
    },
    [begin],
  );

  const finish = useCallback(
    (state: WhackState) => {
      if (reported.current) return;
      reported.current = true;
      const def = levelRef.current;
      const score = state.score ?? state.hits;
      const completed = state.completed === true;
      setResult({
        level: def.id,
        score,
        target: state.targetScore ?? 0,
        lives: state.lives ?? 0,
        hits: state.hits,
        bestCombo: state.bestCombo,
        completed,
        timeMs: state.elapsed,
        stars: 0,
      });
      setPhase("result");
      playSfx(completed ? "win" : "lose");
      onOver(
        score,
        completed
          ? `🏆 Qua màn ${def.id} · ${score} điểm`
          : `💥 Chưa qua màn ${def.id} · ${score} điểm`,
      );
      void saveResult(def, {
        completed,
        score,
        timeMs: state.elapsed,
      }).then(
        (saved) => {
          setResult((current) =>
            current?.level === def.id ? { ...current, stars: saved.stars } : current,
          );
        },
        () => undefined,
      );
    },
    [onOver, saveResult],
  );

  useEffect(() => {
    finishRef.current = finish;
  }, [finish]);

  const exitToSelect = useCallback(() => {
    bannerRef.current = false;
    setBanner(false);
    setResult(null);
    setPhase("select");
  }, []);

  const replay = useCallback(() => {
    const id = result?.level ?? levelRef.current.id;
    const def = whackLevels.find((level) => level.id === id);
    if (def) begin(def);
  }, [begin, result]);

  const next = useCallback(() => {
    if (!result?.completed) return;
    const id = nextLevelId(whackLevels, result.level);
    const def = whackLevels.find((level) => level.id === id);
    if (def) begin(def);
  }, [begin, result]);

  const dismissBanner = useCallback(() => {
    bannerRef.current = false;
    setBanner(false);
  }, []);

  const tap = useCallback(
    (cell: number) => {
      const prev = sim.current;
      if (bannerRef.current || prev.over) return;
      const target = activeEvent(prev, cell);
      const next = whackAt(prev, cell, prev.elapsed);
      sim.current = next;
      syncView(next);
      const hole = HOLES[cell] ?? { x: pointerRef.current.x, y: pointerRef.current.y };
      const particles = particlesRef.current;
      const texts = textsRef.current;
      const juice = juiceRef.current;
      const textures = texturesRef.current;

      if (target?.kind === "bomb" && (next.lives ?? 0) < (prev.lives ?? 0)) {
        particles.burst(hole.x, hole.y - 25, {
          count: 28,
          speed: 210,
          life: 0.62,
          size: 9,
          color: ["#fb7185", "#f97316", "#fbbf24"],
          gravity: 160,
          drag: 0.95,
          texture: textures?.flame,
        });
        particles.burst(hole.x, hole.y - 20, {
          count: 16,
          speed: 90,
          life: 0.85,
          size: 12,
          color: ["#475569", "#1e293b"],
          gravity: -35,
          texture: textures?.smoke,
        });
        texts.add("BOOM! −1 ❤", hole.x, hole.y - 62, {
          color: "#fecaca",
          size: 25,
          life: 1,
        });
        juice.shake(10);
        juice.flash(0.68, "#ff5b3d");
        playSfx("explosion");
        navigator.vibrate?.([35, 25, 45]);
      } else if (
        target?.kind === "armored" &&
        next.events[target.id]?.resolved === null &&
        (next.events[target.id]?.hp ?? 0) < (target.hp ?? 2)
      ) {
        particles.burst(hole.x, hole.y - 54, {
          count: 16,
          speed: 155,
          life: 0.48,
          size: 4,
          color: ["#e2e8f0", "#94a3b8", "#fbbf24"],
          gravity: 210,
          texture: textures?.spark,
          shape: "spark",
        });
        texts.add("CLANG!", hole.x, hole.y - 68, {
          color: "#e2e8f0",
          size: 25,
          life: 0.7,
        });
        juice.shake(2.5);
        playSfx("tap");
        navigator.vibrate?.(7);
      } else if ((next.score ?? 0) > (prev.score ?? 0)) {
        const gained = (next.score ?? 0) - (prev.score ?? 0);
        const golden = target?.kind === "golden";
        particles.burst(hole.x, hole.y - 38, {
          count: golden ? 30 : 20,
          speed: golden ? 220 : 175,
          life: golden ? 0.85 : 0.58,
          size: golden ? 6 : 5,
          color: golden
            ? ["#fde047", "#fbbf24", "#fff7ed", "#f9a8d4"]
            : ["#fef08a", "#ffffff", "#fdba74"],
          gravity: 190,
          drag: 0.95,
          texture: textures?.star,
        });
        if (golden) {
          particles.burst(hole.x, hole.y - 42, {
            count: 26,
            speed: 190,
            life: 0.95,
            size: 6,
            color: ["#fde047", "#fb7185", "#7dd3fc", "#c4b5fd"],
            gravity: 260,
            shape: "square",
          });
        }
        texts.add("BONK!", hole.x, hole.y - 73, {
          color: golden ? "#fde047" : "#fff7ed",
          size: 25,
          life: 0.72,
        });
        texts.add(String(gained), hole.x, hole.y - 43, {
          prefix: "+",
          color: golden ? "#fde047" : "#d9f99d",
          size: 23,
          life: 0.9,
          vy: -42,
        });
        juice.flash(golden ? 0.16 : 0.06, golden ? "#fde047" : "#ffffff");
        playSfx(golden ? "pickup" : "hit");
        navigator.vibrate?.(golden ? 18 : 10);
      } else {
        playSfx("error");
      }

      if (next.over && !prev.over) finishRef.current(next);
    },
    [syncView],
  );

  useEffect(() => {
    if (phase === "select") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gc = mountGameCanvas(canvas);
    const sprites = createWhackSprites();
    const motionReduced = reducedMotion();
    const animals = new Map<WhackAnimal, HTMLImageElement>();
    for (const animal of WHACK_ANIMALS) {
      animals.set(
        animal,
        ParticleSystem.loadTexture(assetUrl(`animals/${animal}.png`)),
      );
    }
    texturesRef.current = {
      star: ParticleSystem.loadTexture(assetUrl(PARTICLES.star)),
      spark: ParticleSystem.loadTexture(assetUrl(PARTICLES.spark)),
      flame: ParticleSystem.loadTexture(assetUrl(PARTICLES.flame)),
      smoke: ParticleSystem.loadTexture(assetUrl(PARTICLES.smoke)),
    };
    const particles = particlesRef.current;
    const juice = juiceRef.current;
    const texts = textsRef.current;

    gc.start((dt, now) => {
      const prev = sim.current;
      const effectiveDt = juice.update(dt);
      let next = prev;
      if (phase === "playing" && !bannerRef.current && !prev.over) {
        next = tickWhack(prev, prev.elapsed + effectiveDt * 1_000);
        sim.current = next;
        syncView(next);
        if (next.over && !prev.over) finishRef.current(next);
      }
      particles.update(dt);
      texts.update(dt);
      drawFrame(
        gc,
        canvas,
        next,
        sprites,
        animals,
        particles,
        juice,
        texts,
        pointerRef.current,
        now,
        motionReduced,
      );
    });
    return () => gc.stop();
  }, [phase, syncView]);

  const toLogical = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: W / 2, y: H / 2 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * W,
      y: ((clientY - rect.top) / Math.max(1, rect.height)) * H,
    };
  }, []);

  const movePointer = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      const point = toLogical(event.clientX, event.clientY);
      pointerRef.current.x = point.x;
      pointerRef.current.y = point.y;
      pointerRef.current.visible = true;
    },
    [toLogical],
  );

  const pointerDown = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      movePointer(event);
      pointerRef.current.swingAt = performance.now();
      let cell = -1;
      let best = Number.POSITIVE_INFINITY;
      for (let i = 0; i < HOLES.length; i += 1) {
        const hole = HOLES[i]!;
        const dx = (pointerRef.current.x - hole.x) / 61;
        const dy = (pointerRef.current.y - (hole.y - 25)) / 76;
        const distance = dx * dx + dy * dy;
        if (distance <= 1 && distance < best) {
          cell = i;
          best = distance;
        }
      }
      tap(cell);
    },
    [movePointer, tap],
  );

  if (phase === "select") {
    return (
      <LevelSelect
        title="Đập thú"
        subtitle={
          loading
            ? "Đang tải tiến độ…"
            : "12 wave · thú giáp 2 nhịp · tránh bom · săn thú vàng"
        }
        levels={whackLevels}
        progress={progress}
        onSelect={startById}
      />
    );
  }

  const currentDef = whackLevels.find((level) => level.id === levelId);
  const nextId = result ? nextLevelId(whackLevels, result.level) : null;

  return (
    <div className="flex w-full max-w-[440px] flex-col items-center gap-2.5 px-4">
      <div className="flex min-h-11 w-full items-center justify-between gap-2">
        <button
          type="button"
          onClick={exitToSelect}
          className="min-h-11 rounded-xl px-2 text-[13px] font-bold text-foreground/55 hover:bg-surface-2 hover:text-foreground"
        >
          ‹ Chọn màn
        </button>
        <span className="truncate text-right text-[12px] font-extrabold text-foreground/65">
          Màn {levelId} · {currentDef?.name}
        </span>
      </div>

      <div className="flex w-full items-center justify-between gap-2 text-[13px] font-extrabold">
        <span className="rounded-full bg-surface-2 px-3 py-1.5 whitespace-nowrap">
          🎯 {view.score}/{currentDef?.params?.targetScore ?? 0}
        </span>
        <span
          aria-label={`${view.lives} mạng`}
          className="rounded-full bg-surface-2 px-3 py-1.5 whitespace-nowrap"
        >
          {view.lives > 0 ? "❤️".repeat(view.lives) : "🖤"}
        </span>
        <span className="rounded-full bg-surface-2 px-3 py-1.5 whitespace-nowrap">
          ⏱️ {view.remaining}s
        </span>
        <span className="rounded-full bg-amber-400/15 px-3 py-1.5 whitespace-nowrap text-amber-300">
          🔥 {view.combo}
        </span>
      </div>

      <div
        className="relative w-full cursor-none touch-none overflow-hidden rounded-3xl border border-emerald-900/25 shadow-lg select-none"
        onPointerDown={pointerDown}
        onPointerMove={movePointer}
        onPointerLeave={() => {
          pointerRef.current.visible = false;
        }}
        onContextMenu={(event) => event.preventDefault()}
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="Vườn Đập thú 3 nhân 3: chạm thú để đánh, không chạm bom"
          className="block w-full"
          style={{ aspectRatio: `${W} / ${H}` }}
        />
      </div>

      <p className="text-center text-[11px] leading-relaxed font-semibold text-foreground/50">
        ⚡ Nhanh · 🪖 2 nhịp · 💣 Đừng đập (−1 mạng) · ⭐ Vàng +{WHACK_POINTS.golden}
        <br />
        Thú thoát chỉ mất combo. Đạt đủ điểm và còn mạng khi hết giờ để qua màn.
      </p>

      <LevelBanner
        level={levelId}
        title={currentDef?.name}
        show={phase === "playing" && banner}
        onDone={dismissBanner}
      />
      <LevelResultDialog
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title={result?.completed ? "Wave hoàn thành!" : "Chưa đạt mục tiêu!"}
        stats={[
          {
            label: "Điểm / mục tiêu",
            value: `${result?.score ?? 0} / ${result?.target ?? 0}`,
          },
          { label: "Mạng còn", value: String(result?.lives ?? 0) },
          { label: "Cú đập trúng", value: String(result?.hits ?? 0) },
          { label: "Combo tốt nhất", value: String(result?.bestCombo ?? 0) },
        ]}
        hasNext={result?.completed === true && nextId !== null}
        onReplay={replay}
        onNext={next}
        onExit={exitToSelect}
      />
    </div>
  );
}
