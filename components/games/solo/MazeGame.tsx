"use client";
// MazeGame — 15 màn canvas: tile đá, explorer SVG, fog, chìa/cửa và minimap.
// Logic thuần ở lib/games/solo/maze.ts; refs giữ simulation, tween và view-only FX.

import {
  FloatingTextManager,
  Juice,
  LevelBanner,
  ParticleSystem,
  playSfx,
} from "@/components/games/fx";
import { LevelResult as LevelResultDialog } from "@/components/games/levels/LevelResult";
import { LevelSelect } from "@/components/games/levels/LevelSelect";
import {
  createMazeSprites,
  type MazeSprites,
} from "@/components/games/solo/maze-sprites";
import { assetUrl, PARTICLES } from "@/lib/games/assets";
import {
  easeOutCubic,
  mountGameCanvas,
  reducedMotion,
  withAlpha,
} from "@/lib/games/canvas";
import {
  nextLevelId,
  useLevelProgress,
  type LevelDef,
  type LevelResult,
} from "@/lib/games/levels";
import { mazeLevels } from "@/lib/games/levels/defs/maze";
import {
  isMazeGoalOpen,
  MAZE_FOG_RADIUS,
  mazeScore,
  moveMaze,
  newMaze,
  tickMaze,
  type MazeDirection,
  type MazePoint,
  type MazeState,
} from "@/lib/games/solo/maze";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as RPointerEvent,
} from "react";

const TAU = Math.PI * 2;
const C_BG = "#100e18";
const C_GOLD = "#facc15";
const C_PLAYER = "#39d6cb";

const KEY_DIR: Record<string, MazeDirection> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  w: "up",
  W: "up",
  s: "down",
  S: "down",
  a: "left",
  A: "left",
  d: "right",
  D: "right",
};

const DIR_V: Record<MazeDirection, MazePoint> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

type Phase = "select" | "playing" | "result";

interface DragState {
  id: number;
  x: number;
  y: number;
  consumed: boolean;
}

interface ViewState {
  moves: number;
  elapsed: number;
  over: boolean;
  keysCollected: number;
  keysRequired: number;
}

interface ResultView {
  token: number;
  ready: boolean;
  stars: 0 | 1 | 2 | 3;
  score: number;
  moves: number;
  timeMs: number;
}

interface PlayerTween {
  from: { x: number; y: number };
  startedAt: number;
  duration: number;
}

interface BoardMetrics {
  w: number;
  h: number;
  cell: number;
  ox: number;
  oy: number;
  dpr: number;
}

interface FrameFx {
  sprites: MazeSprites;
  particles: ParticleSystem;
  juice: Juice;
  texts: FloatingTextManager;
}

function metricsFor(el: HTMLCanvasElement, state: MazeState): BoardMetrics {
  const w = Math.max(1, el.clientWidth);
  const h = Math.max(1, el.clientHeight);
  const rows = state.grid.length;
  const cols = state.grid[0]!.length;
  const cell = Math.min(w / cols, h / rows);
  return {
    w,
    h,
    cell,
    ox: (w - cols * cell) / 2,
    oy: (h - rows * cell) / 2,
    dpr: el.width / w,
  };
}

function centerFor(m: BoardMetrics, point: MazePoint) {
  return {
    x: m.ox + (point.x + 0.5) * m.cell,
    y: m.oy + (point.y + 0.5) * m.cell,
  };
}

function isVisible(state: MazeState, x: number, y: number): boolean {
  if (!state.fog) return true;
  const dx = x - state.pos.x;
  const dy = y - state.pos.y;
  return dx * dx + dy * dy <= MAZE_FOG_RADIUS * MAZE_FOG_RADIUS;
}

function formatClock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function starPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outer: number,
): void {
  const inner = outer * 0.45;
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const radius = i % 2 === 0 ? outer : inner;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function interpolatedPlayer(
  state: MazeState,
  tween: PlayerTween | null,
  now: number,
  motionReduced: boolean,
): { x: number; y: number } {
  if (!tween || motionReduced) return state.pos;
  const progress = Math.min(1, Math.max(0, (now - tween.startedAt) / tween.duration));
  const eased = easeOutCubic(progress);
  return {
    x: tween.from.x + (state.pos.x - tween.from.x) * eased,
    y: tween.from.y + (state.pos.y - tween.from.y) * eased,
  };
}

function drawMinimap(
  ctx: CanvasRenderingContext2D,
  state: MazeState,
  m: BoardMetrics,
): void {
  const rows = state.grid.length;
  const cols = state.grid[0]!.length;
  const side = Math.min(88, m.w * 0.26);
  const x0 = m.w - side - 9;
  const y0 = 9;
  const cell = side / Math.max(rows, cols);
  ctx.save();
  ctx.globalAlpha = 0.94;
  ctx.fillStyle = withAlpha("#080711", 0.88);
  roundedRect(ctx, x0 - 5, y0 - 5, side + 10, side + 10, 10);
  ctx.fill();
  ctx.strokeStyle = withAlpha("#d8b4fe", 0.24);
  ctx.lineWidth = 1;
  ctx.stroke();

  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      if (!state.explored[y]![x]) continue;
      ctx.fillStyle = state.grid[y]![x] ? "#575064" : "#211d2d";
      ctx.fillRect(x0 + x * cell, y0 + y * cell, Math.ceil(cell), Math.ceil(cell));
    }
  }
  if (state.explored[state.goal.y]![state.goal.x]) {
    ctx.fillStyle = C_GOLD;
    ctx.fillRect(x0 + state.goal.x * cell, y0 + state.goal.y * cell, Math.max(2, cell), Math.max(2, cell));
  }
  for (const key of state.keys) {
    if (key.collected || !state.explored[key.y]![key.x]) continue;
    ctx.fillStyle = "#fde68a";
    ctx.beginPath();
    ctx.arc(x0 + (key.x + 0.5) * cell, y0 + (key.y + 0.5) * cell, Math.max(1.2, cell * 0.34), 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = C_PLAYER;
  ctx.shadowColor = C_PLAYER;
  ctx.shadowBlur = 4;
  ctx.beginPath();
  ctx.arc(x0 + (state.pos.x + 0.5) * cell, y0 + (state.pos.y + 0.5) * cell, Math.max(2, cell * 0.42), 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  el: HTMLCanvasElement,
  state: MazeState,
  now: number,
  motionReduced: boolean,
  fx: FrameFx,
  tween: PlayerTween | null,
  facing: MazeDirection,
): void {
  const m = metricsFor(el, state);
  const rows = state.grid.length;
  const cols = state.grid[0]!.length;
  const { cell, ox, oy } = m;
  const background = ctx.createLinearGradient(0, 0, 0, m.h);
  background.addColorStop(0, "#191522");
  background.addColorStop(1, C_BG);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, m.w, m.h);

  ctx.save();
  fx.juice.applyShake(ctx);
  ctx.fillStyle = "#0a0910";
  ctx.fillRect(ox - 2, oy - 2, cols * cell + 4, rows * cell + 4);

  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      if (!state.explored[y]![x]) continue;
      const dim = state.fog && !isVisible(state, x, y);
      const variant = (x * 17 + y * 31) & 3;
      const tile = state.grid[y]![x]
        ? fx.sprites.walls[variant]!
        : fx.sprites.floors[variant]!;
      ctx.globalAlpha = dim ? 0.27 : 1;
      ctx.drawImage(tile, ox + x * cell, oy + y * cell, Math.ceil(cell) + 0.25, Math.ceil(cell) + 0.25);
    }
  }
  ctx.globalAlpha = 1;

  // Breadcrumb mảnh, chỉ hiện trên phần bản đồ đã khám phá.
  for (const point of state.visited) {
    if (!state.explored[point.y]![point.x]) continue;
    const center = centerFor(m, point);
    ctx.fillStyle = withAlpha(C_PLAYER, isVisible(state, point.x, point.y) ? 0.2 : 0.08);
    ctx.beginPath();
    ctx.arc(center.x, center.y, Math.max(0.8, cell * 0.055), 0, TAU);
    ctx.fill();
  }

  for (const key of state.keys) {
    if (key.collected || !state.explored[key.y]![key.x]) continue;
    const center = centerFor(m, key);
    const bob = motionReduced ? 0 : Math.sin(now / 230 + key.id * 1.7) * cell * 0.07;
    ctx.save();
    ctx.globalAlpha = isVisible(state, key.x, key.y) ? 1 : 0.35;
    ctx.shadowColor = withAlpha(C_GOLD, 0.65);
    ctx.shadowBlur = motionReduced ? 0 : cell * 0.3 * m.dpr;
    ctx.drawImage(fx.sprites.key, center.x - cell * 0.43, center.y - cell * 0.43 + bob, cell * 0.86, cell * 0.86);
    ctx.restore();
  }

  if (state.explored[state.goal.y]![state.goal.x]) {
    const goal = centerFor(m, state.goal);
    const open = isMazeGoalOpen(state);
    const pulse = motionReduced ? 0.5 : (Math.sin(now / 260) + 1) / 2;
    ctx.save();
    ctx.globalAlpha = isVisible(state, state.goal.x, state.goal.y) ? 1 : 0.38;
    ctx.drawImage(open ? fx.sprites.openDoor : fx.sprites.door, goal.x - cell / 2, goal.y - cell / 2, cell, cell);
    const glow = ctx.createRadialGradient(goal.x, goal.y, 0, goal.x, goal.y, cell * 0.7);
    glow.addColorStop(0, withAlpha(C_GOLD, open ? 0.25 + pulse * 0.16 : 0.1));
    glow.addColorStop(1, withAlpha(C_GOLD, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(goal.x - cell * 0.7, goal.y - cell * 0.7, cell * 1.4, cell * 1.4);
    ctx.globalAlpha *= open ? 1 : 0.38;
    ctx.shadowColor = withAlpha(C_GOLD, 0.9);
    ctx.shadowBlur = motionReduced ? 0 : cell * (0.25 + pulse * 0.3) * m.dpr;
    ctx.fillStyle = "#fde047";
    starPath(ctx, goal.x, goal.y, cell * (0.25 + pulse * 0.035));
    ctx.fill();
    ctx.restore();
  }

  const playerGrid = interpolatedPlayer(state, tween, now, motionReduced);
  const player = centerFor(m, playerGrid);
  const playerSize = cell * 0.94;
  ctx.save();
  if (!motionReduced) {
    ctx.shadowColor = withAlpha(C_PLAYER, 0.35);
    ctx.shadowBlur = cell * 0.25 * m.dpr;
  }
  ctx.drawImage(fx.sprites.explorer[facing], player.x - playerSize / 2, player.y - playerSize / 2, playerSize, playerSize);
  ctx.restore();

  fx.particles.render(ctx);
  fx.texts.render(ctx);
  ctx.strokeStyle = withAlpha("#a78bfa", 0.2);
  ctx.lineWidth = 1;
  ctx.strokeRect(ox + 0.5, oy + 0.5, cols * cell - 1, rows * cell - 1);
  ctx.restore();

  drawMinimap(ctx, state, m);
  fx.juice.renderFlash(ctx, m.w, m.h);
}

export function MazeGame({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef<MazeState | null>(null);
  const selectedRef = useRef<LevelDef>(mazeLevels[0]!);
  const reported = useRef(false);
  const runToken = useRef(0);
  const phaseRef = useRef<Phase>("select");
  const bannerVisible = useRef(false);
  const drag = useRef<DragState | null>(null);
  const facing = useRef<MazeDirection>("down");
  const tween = useRef<PlayerTween | null>(null);
  const lastTap = useRef(0);
  const lastError = useRef(0);
  const lastLockedText = useRef(0);
  const nextSparkle = useRef(0);
  const sparkTexture = useRef<HTMLImageElement | null>(null);
  const starTexture = useRef<HTMLImageElement | null>(null);
  const [fx] = useState(() => ({
    particles: new ParticleSystem(),
    juice: new Juice(),
    texts: new FloatingTextManager(),
  }));
  const [phase, setPhase] = useState<Phase>("select");
  const [runId, setRunId] = useState(0);
  const [selected, setSelected] = useState<LevelDef>(mazeLevels[0]!);
  const [banner, setBanner] = useState({ show: false, level: 1, title: "" });
  const [result, setResult] = useState<ResultView | null>(null);
  const [view, setView] = useState<ViewState>({
    moves: 0,
    elapsed: 0,
    over: false,
    keysCollected: 0,
    keysRequired: 0,
  });
  const { progress, loading, saveResult } = useLevelProgress("local", "maze");

  const get = useCallback(() => {
    sim.current ??= newMaze(
      Number(selectedRef.current.params?.seed ?? 71_103),
      selectedRef.current,
    );
    return sim.current;
  }, []);

  const sync = useCallback((prev: MazeState, next: MazeState) => {
    if (
      prev.moves === next.moves &&
      Math.floor(prev.elapsed / 1000) === Math.floor(next.elapsed / 1000) &&
      prev.over === next.over &&
      prev.keysCollected === next.keysCollected
    ) {
      return;
    }
    setView({
      moves: next.moves,
      elapsed: next.elapsed,
      over: next.over,
      keysCollected: next.keysCollected,
      keysRequired: next.keys.length,
    });
  }, []);

  const showBanner = useCallback((level: number, title: string) => {
    bannerVisible.current = true;
    setBanner({ show: true, level, title });
  }, []);

  const dismissBanner = useCallback(() => {
    bannerVisible.current = false;
    setBanner((current) => ({ ...current, show: false }));
  }, []);

  const startLevel = useCallback(
    (def: LevelDef) => {
      selectedRef.current = def;
      setSelected(def);
      sim.current = newMaze(Number(def.params?.seed ?? 71_103), def);
      reported.current = false;
      runToken.current += 1;
      drag.current = null;
      facing.current = "down";
      tween.current = null;
      nextSparkle.current = 0;
      fx.particles.clear();
      fx.texts.clear();
      setResult(null);
      setView({
        moves: 0,
        elapsed: 0,
        over: false,
        keysCollected: 0,
        keysRequired: sim.current.keys.length,
      });
      phaseRef.current = "playing";
      setPhase("playing");
      setRunId((id) => id + 1);
      showBanner(def.id, def.name);
    },
    [fx, showBanner],
  );

  const exitToSelect = useCallback(() => {
    phaseRef.current = "select";
    bannerVisible.current = false;
    setBanner((current) => ({ ...current, show: false }));
    setResult(null);
    sim.current = null;
    setPhase("select");
  }, []);

  const finish = useCallback(
    (state: MazeState) => {
      if (reported.current) return;
      reported.current = true;
      phaseRef.current = "result";
      setPhase("result");
      bannerVisible.current = false;
      setBanner((current) => ({ ...current, show: false }));
      const def = selectedRef.current;
      const token = runToken.current;
      const score = mazeScore(state);
      const timeMs = Math.round(state.elapsed);
      onOver(score, `⭐ Màn ${def.id} · ${state.moves} nước · ${formatClock(timeMs)}`);
      setResult({
        token,
        ready: false,
        stars: 0,
        score,
        moves: state.moves,
        timeMs,
      });
      const levelResult: LevelResult = {
        completed: true,
        score,
        moves: state.moves,
        timeMs,
      };
      void saveResult(def, levelResult).then(
        (saved) => {
          setResult((current) =>
            current?.token === token
              ? { ...current, ready: true, stars: saved.stars }
              : current,
          );
        },
        () => {
          setResult((current) =>
            current?.token === token ? { ...current, ready: true } : current,
          );
        },
      );
    },
    [onOver, saveResult],
  );

  const move = useCallback(
    (dir: MazeDirection) => {
      if (phaseRef.current !== "playing" || bannerVisible.current) return;
      const prev = get();
      if (prev.over) return;
      const now = performance.now();
      facing.current = dir;
      let next = moveMaze(prev, dir, now);

      if (next === prev) {
        fx.juice.shake(1.35);
        if (now - lastError.current > 240) {
          lastError.current = now;
          playSfx("error");
        }
        const d = DIR_V[dir];
        const target = { x: prev.pos.x + d.x, y: prev.pos.y + d.y };
        if (
          target.x === prev.goal.x &&
          target.y === prev.goal.y &&
          !isMazeGoalOpen(prev) &&
          now - lastLockedText.current > 900
        ) {
          lastLockedText.current = now;
          const el = canvasRef.current;
          if (el) {
            const point = centerFor(metricsFor(el, prev), prev.pos);
            fx.texts.add("Cửa còn khóa!", point.x, point.y - 12, {
              color: "#fde68a",
              size: 15,
              life: 0.8,
              vy: -28,
            });
          }
        }
        return;
      }

      const from = interpolatedPlayer(prev, tween.current, now, reducedMotion());
      tween.current = reducedMotion()
        ? null
        : { from, startedAt: now, duration: 115 };
      if (now - lastTap.current > 70) {
        lastTap.current = now;
        playSfx("tap");
      }
      if (next.over) next = tickMaze(next, now);
      sim.current = next;
      sync(prev, next);

      const el = canvasRef.current;
      const metrics = el ? metricsFor(el, next) : null;
      if (next.keysCollected > prev.keysCollected) {
        playSfx("pickup");
        if (metrics) {
          const point = centerFor(metrics, next.pos);
          fx.particles.burst(point.x, point.y, {
            count: 24,
            speed: 105,
            spread: TAU,
            life: 0.7,
            size: 4,
            color: ["#fff7ae", "#facc15", "#fb923c"],
            gravity: 90,
            drag: 0.96,
            texture: sparkTexture.current ?? undefined,
            shape: "spark",
          });
          fx.texts.add("Chìa khóa!", point.x, point.y - metrics.cell * 0.35, {
            color: "#fef08a",
            size: 18,
            life: 0.95,
            vy: -38,
          });
        }
        if (isMazeGoalOpen(next)) {
          playSfx("levelup");
          fx.juice.flash(0.1, "#fde047");
        }
      }

      if (next.over && !prev.over) {
        playSfx("win");
        fx.juice.flash(0.16, "#fef3c7");
        navigator.vibrate?.([45, 30, 65]);
        if (metrics) {
          const goal = centerFor(metrics, next.goal);
          fx.particles.burst(goal.x, goal.y, {
            count: 48,
            speed: 165,
            spread: TAU,
            life: 1.05,
            size: 5,
            color: ["#ffffff", "#fde047", "#f59e0b"],
            gravity: 115,
            drag: 0.97,
            texture: starTexture.current ?? undefined,
            shape: "spark",
          });
        }
        finish(next);
      }
    },
    [finish, fx, get, sync],
  );

  const swipe = useCallback(
    (dx: number, dy: number): boolean => {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return false;
      move(
        Math.abs(dx) > Math.abs(dy)
          ? dx > 0
            ? "right"
            : "left"
          : dy > 0
            ? "down"
            : "up",
      );
      return true;
    },
    [move],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const dir = KEY_DIR[event.key];
      if (!dir || phaseRef.current !== "playing" || bannerVisible.current) return;
      event.preventDefault();
      move(dir);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move]);

  const pointerDown = useCallback((event: RPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || phaseRef.current !== "playing" || bannerVisible.current) return;
    drag.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      consumed: false,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer đã rời — vẫn có thể nhận swipe tiếp theo.
    }
  }, []);

  const pointerMove = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      const current = drag.current;
      if (!current || current.id !== event.pointerId || current.consumed) return;
      if (swipe(event.clientX - current.x, event.clientY - current.y)) {
        current.consumed = true;
      }
    },
    [swipe],
  );

  const pointerEnd = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      const current = drag.current;
      drag.current = null;
      if (!current || current.id !== event.pointerId || current.consumed) return;
      swipe(event.clientX - current.x, event.clientY - current.y);
    },
    [swipe],
  );

  const inGame = phase !== "select";
  useEffect(() => {
    if (!inGame) return;
    const el = canvasRef.current;
    if (!el) return;
    const gc = mountGameCanvas(el);
    const motionReduced = reducedMotion();
    const sprites = createMazeSprites(72);
    sparkTexture.current = ParticleSystem.loadTexture(assetUrl(PARTICLES.spark));
    starTexture.current = ParticleSystem.loadTexture(assetUrl(PARTICLES.star));
    gc.start((dt, now) => {
      const effectiveDt = fx.juice.update(dt);
      fx.particles.update(effectiveDt);
      fx.texts.update(effectiveDt);
      const prev = get();
      const paused = phaseRef.current !== "playing" || bannerVisible.current;
      const next = paused || prev.over ? prev : tickMaze(prev, now);
      sim.current = next;
      sync(prev, next);

      if (
        !motionReduced &&
        !paused &&
        now >= nextSparkle.current &&
        next.explored[next.goal.y]![next.goal.x] &&
        isVisible(next, next.goal.x, next.goal.y)
      ) {
        nextSparkle.current = now + 620 + Math.random() * 700;
        const goal = centerFor(metricsFor(el, next), next.goal);
        fx.particles.burst(goal.x, goal.y, {
          count: 2,
          speed: 32,
          spread: TAU,
          life: 0.65,
          size: 3,
          color: ["#ffffff", "#fde047"],
          gravity: -12,
          drag: 0.98,
          texture: sparkTexture.current ?? undefined,
          shape: "spark",
        });
      }
      drawFrame(gc.ctx, el, next, now, motionReduced, {
        sprites,
        particles: fx.particles,
        juice: fx.juice,
        texts: fx.texts,
      }, tween.current, facing.current);
    });
    return () => gc.stop();
  }, [fx, get, inGame, runId, sync]);

  if (phase === "select") {
    return (
      <>
        {loading ? (
          <p className="pt-4 text-center text-[12px] font-semibold text-foreground/45">
            Đang tải tiến độ…
          </p>
        ) : null}
        <LevelSelect
          title="Mê cung"
          subtitle="15 màn · Sương mờ từ màn 5 · Chìa khóa từ màn 8"
          levels={mazeLevels}
          progress={progress}
          onSelect={(id) => {
            const def = mazeLevels.find((level) => level.id === id);
            if (def) startLevel(def);
          }}
        />
      </>
    );
  }

  const nextId = nextLevelId(mazeLevels, selected.id);
  const resultStats = result
    ? [
        { label: "Nước đi", value: String(result.moves) },
        { label: "Giờ", value: formatClock(result.timeMs) },
        { label: "Điểm", value: String(result.score) },
      ]
    : [];

  return (
    <div className="flex w-full max-w-[440px] flex-col items-center gap-3 px-3">
      <div className="flex w-full flex-wrap items-center justify-center gap-2 px-1">
        <span className="rounded-full bg-surface px-3 py-2 text-[13px] font-extrabold text-foreground/80">
          Màn <span className="text-fuchsia-300">{selected.id}</span>
        </span>
        <span className="rounded-full bg-surface px-3 py-2 text-[13px] font-extrabold text-foreground/80">
          Nước <span className="text-cyan-300">{view.moves}</span>
        </span>
        <span className="rounded-full bg-surface px-3 py-2 text-[13px] font-extrabold text-foreground/80">
          ⏱️ <span className="text-amber-300">{formatClock(view.elapsed)}</span>
        </span>
        {view.keysRequired > 0 ? (
          <span className="rounded-full bg-surface px-3 py-2 text-[13px] font-extrabold text-foreground/80">
            🔑 <span className="text-yellow-300">{view.keysCollected}/{view.keysRequired}</span>
          </span>
        ) : null}
      </div>

      <div
        className="relative w-full max-w-[400px] touch-none overflow-hidden rounded-3xl border border-fuchsia-400/20 bg-[#100e18] select-none"
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerEnd}
        onPointerCancel={pointerEnd}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
      >
        <canvas
          ref={canvasRef}
          aria-label={`Mê cung màn ${selected.id}: đưa nhà thám hiểm tới ngôi sao`}
          className="block w-full"
          style={{ aspectRatio: "1 / 1" }}
        />
        {phase === "result" && result && !result.ready ? (
          <div className="absolute inset-0 flex items-center justify-center bg-black/55">
            <span className="rounded-full bg-white/10 px-5 py-3 text-[14px] font-bold">
              Đang lưu kết quả…
            </span>
          </div>
        ) : null}
      </div>

      <p className="text-center text-[12px] font-semibold text-foreground/45">
        {selected.goal}
      </p>
      <p className="text-center text-[12px] font-semibold text-foreground/35">
        Vuốt/kéo 4 hướng hoặc dùng phím mũi tên — mỗi lần đi một ô.
      </p>

      <LevelBanner
        level={banner.level}
        title={banner.title}
        show={banner.show}
        onDone={dismissBanner}
      />
      <LevelResultDialog
        open={phase === "result" && result?.ready === true}
        stars={result?.stars ?? 0}
        title="Hoàn thành!"
        stats={resultStats}
        hasNext={nextId !== null}
        onReplay={() => startLevel(selected)}
        onNext={() => {
          const def = mazeLevels.find((level) => level.id === nextId);
          if (def) startLevel(def);
        }}
        onExit={exitToSelect}
      />
    </div>
  );
}
