"use client";
// TetrisGame — Xếp khối canvas 2D: sprite bevel, FX và 17 màn/chế độ.
// Logic thuần ở lib/games/solo/tetris.ts; refs chỉ giữ simulation và FX.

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
  createTetrisSprites,
  TETRIS_COLORS,
  type TetrisSprites,
} from "@/components/games/solo/tetris-sprites";
import { assetUrl, PARTICLES } from "@/lib/games/assets";
import { mountGameCanvas, reducedMotion, withAlpha } from "@/lib/games/canvas";
import {
  nextLevelId,
  useLevelProgress,
  type LevelDef,
  type LevelResult,
} from "@/lib/games/levels";
import { tetrisLevels } from "@/lib/games/levels/defs/tetris";
import {
  T_H,
  T_W,
  ghostY,
  moveTetris,
  newTetris,
  tetrisCells,
  tickTetris,
  type TetrisMove,
  type TetrisState,
  type Tetromino,
} from "@/lib/games/solo/tetris";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as RPointerEvent,
} from "react";

const VIEW_W = 380;
const VIEW_H = 574;
const CELL = 24;
const BOARD_X = 16;
const BOARD_Y = 64;
const BOARD_W = T_W * CELL;
const BOARD_H = T_H * CELL;
const SIDE_X = 268;
const SIDE_W = 96;
const PREVIEW_CELL = 10;

const KEYS: Record<string, TetrisMove> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowDown: "softdrop",
  ArrowUp: "rotate",
  " ": "harddrop",
  c: "hold",
  C: "hold",
};

type Phase = "select" | "playing" | "result";

interface ViewState {
  started: boolean;
  over: boolean;
  score: number;
  lines: number;
  level: number;
  elapsedMs: number;
}

interface DropTrail {
  x: number;
  fromY: number;
  toY: number;
  age: number;
  life: number;
  color: string;
}

interface RowFlash {
  row: number;
  age: number;
  life: number;
}

interface ResultView {
  token: number;
  ready: boolean;
  stars: 0 | 1 | 2 | 3;
  completed: boolean;
  score: number;
  lines: number;
  level: number;
  timeMs: number;
}

function rr(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function formatClock(ms: number, roundUp = false): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const adjusted = roundUp && ms % 1000 > 0 ? seconds + 1 : seconds;
  const minutes = Math.floor(adjusted / 60);
  return `${minutes}:${String(adjusted % 60).padStart(2, "0")}`;
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
): void {
  ctx.fillStyle = withAlpha("#080811", 0.72);
  rr(ctx, x, y, w, h, 12);
  ctx.fill();
  ctx.strokeStyle = withAlpha("#ffffff", 0.09);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = withAlpha("#ffffff", 0.46);
  ctx.font = "800 9px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(title, x + w / 2, y + 16);
}

function drawPreview(
  ctx: CanvasRenderingContext2D,
  type: Tetromino,
  cx: number,
  cy: number,
  sprites: TetrisSprites,
): void {
  const cells = tetrisCells({ type, rot: 0, x: 0, y: 0 });
  const xs = cells.map((p) => p.x);
  const ys = cells.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const w = (maxX - minX + 1) * PREVIEW_CELL;
  const h = (maxY - minY + 1) * PREVIEW_CELL;
  for (const p of cells) {
    ctx.drawImage(
      sprites.blocks[type],
      cx - w / 2 + (p.x - minX) * PREVIEW_CELL,
      cy - h / 2 + (p.y - minY) * PREVIEW_CELL,
      PREVIEW_CELL,
      PREVIEW_CELL,
    );
  }
}

interface FrameFx {
  sprites: TetrisSprites;
  particles: ParticleSystem;
  juice: Juice;
  texts: FloatingTextManager;
  trails: DropTrail[];
  flashes: RowFlash[];
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  el: HTMLCanvasElement,
  s: TetrisState,
  now: number,
  rm: boolean,
  fx: FrameFx,
): void {
  const sx = (el.clientWidth || VIEW_W) / VIEW_W;
  const sy = (el.clientHeight || VIEW_H) / VIEW_H;
  ctx.save();
  ctx.scale(sx, sy);
  fx.juice.applyShake(ctx);

  const drift = rm ? 0.5 : (Math.sin(now / 2600) + 1) / 2;
  const bg = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  bg.addColorStop(0, "#191625");
  bg.addColorStop(1, "#111019");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const aura = ctx.createRadialGradient(
    60 + drift * 260,
    80,
    10,
    60 + drift * 260,
    80,
    310,
  );
  aura.addColorStop(0, withAlpha("#7c3aed", 0.1));
  aura.addColorStop(1, withAlpha("#7c3aed", 0));
  ctx.fillStyle = aura;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  ctx.fillStyle = "#090911";
  rr(ctx, BOARD_X - 5, BOARD_Y - 5, BOARD_W + 10, BOARD_H + 10, 14);
  ctx.fill();
  ctx.strokeStyle = withAlpha("#c084fc", 0.2);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.strokeStyle = withAlpha("#ffffff", 0.045);
  ctx.beginPath();
  for (let x = 1; x < T_W; x += 1) {
    const px = BOARD_X + x * CELL + 0.5;
    ctx.moveTo(px, BOARD_Y);
    ctx.lineTo(px, BOARD_Y + BOARD_H);
  }
  for (let y = 1; y < T_H; y += 1) {
    const py = BOARD_Y + y * CELL + 0.5;
    ctx.moveTo(BOARD_X, py);
    ctx.lineTo(BOARD_X + BOARD_W, py);
  }
  ctx.stroke();

  if (!rm) {
    for (const trail of fx.trails) {
      const alpha = Math.max(0, 1 - trail.age / trail.life);
      const x = BOARD_X + trail.x * CELL + CELL * 0.34;
      const y1 = BOARD_Y + trail.fromY * CELL + CELL / 2;
      const y2 = BOARD_Y + trail.toY * CELL + CELL / 2;
      const gradient = ctx.createLinearGradient(0, y1, 0, y2);
      gradient.addColorStop(0, withAlpha(trail.color, 0));
      gradient.addColorStop(1, withAlpha(trail.color, alpha * 0.58));
      ctx.fillStyle = gradient;
      ctx.fillRect(x, Math.min(y1, y2), CELL * 0.32, Math.abs(y2 - y1));
    }
  }

  for (let y = 0; y < T_H; y += 1) {
    for (let x = 0; x < T_W; x += 1) {
      const type = s.grid[y]![x];
      if (!type) continue;
      ctx.drawImage(
        fx.sprites.blocks[type],
        BOARD_X + x * CELL,
        BOARD_Y + y * CELL,
        CELL,
        CELL,
      );
    }
  }

  if (!s.over) {
    const landingY = ghostY(s);
    if (landingY !== s.active.y) {
      const ghost = { ...s.active, y: landingY };
      for (const p of tetrisCells(ghost)) {
        if (p.y < 0) continue;
        ctx.drawImage(
          fx.sprites.ghosts[s.active.type],
          BOARD_X + p.x * CELL,
          BOARD_Y + p.y * CELL,
          CELL,
          CELL,
        );
      }
    }
    for (const p of tetrisCells(s.active)) {
      if (p.y < 0) continue;
      ctx.drawImage(
        fx.sprites.blocks[s.active.type],
        BOARD_X + p.x * CELL,
        BOARD_Y + p.y * CELL,
        CELL,
        CELL,
      );
    }
  }

  for (const flash of fx.flashes) {
    const alpha = Math.max(0, 1 - flash.age / flash.life);
    const y = BOARD_Y + flash.row * CELL;
    const gradient = ctx.createLinearGradient(BOARD_X, 0, BOARD_X + BOARD_W, 0);
    gradient.addColorStop(0, withAlpha("#ffffff", 0));
    gradient.addColorStop(0.5, withAlpha("#ffffff", alpha * 0.9));
    gradient.addColorStop(1, withAlpha("#ffffff", 0));
    ctx.fillStyle = gradient;
    ctx.fillRect(BOARD_X, y, BOARD_W, CELL);
  }

  drawCard(ctx, SIDE_X, BOARD_Y, SIDE_W, 180, "TIẾP THEO");
  const queue = [s.next, ...s.bag.slice(0, 2)];
  for (let i = 0; i < 3; i += 1) {
    const type = queue[i];
    if (type) {
      drawPreview(ctx, type, SIDE_X + SIDE_W / 2, BOARD_Y + 43 + i * 51, fx.sprites);
    }
  }

  drawCard(ctx, SIDE_X, BOARD_Y + 190, SIDE_W, 82, "GIỮ (C)");
  if (s.hold) {
    drawPreview(ctx, s.hold, SIDE_X + SIDE_W / 2, BOARD_Y + 239, fx.sprites);
  } else {
    ctx.fillStyle = withAlpha("#ffffff", 0.18);
    ctx.font = "800 20px system-ui, sans-serif";
    ctx.fillText("—", SIDE_X + SIDE_W / 2, BOARD_Y + 247);
  }

  drawCard(ctx, SIDE_X, BOARD_Y + 282, SIDE_W, 96, "ĐIỂM");
  ctx.fillStyle = "#f8fafc";
  ctx.font = "900 16px system-ui, sans-serif";
  ctx.fillText(String(s.score), SIDE_X + SIDE_W / 2, BOARD_Y + 323);
  ctx.fillStyle = "#86efac";
  ctx.font = "800 11px system-ui, sans-serif";
  ctx.fillText(`${s.lines} hàng`, SIDE_X + SIDE_W / 2, BOARD_Y + 349);

  drawCard(ctx, SIDE_X, BOARD_Y + 388, SIDE_W, 92, s.mode.toUpperCase());
  ctx.fillStyle = "#e9d5ff";
  ctx.font = "800 12px system-ui, sans-serif";
  const goal = s.goalLines
    ? `${Math.min(s.lines, s.goalLines)}/${s.goalLines} hàng`
    : `Tốc độ ${s.level}`;
  ctx.fillText(goal, SIDE_X + SIDE_W / 2, BOARD_Y + 430);
  ctx.fillStyle = withAlpha("#ffffff", 0.55);
  ctx.font = "700 11px system-ui, sans-serif";
  const subline =
    s.mode === "ultra" && s.durationMs !== null
      ? formatClock(s.durationMs - s.elapsedMs, true)
      : s.goalLines
        ? `Tốc độ ${s.level}`
        : "Không giới hạn";
  ctx.fillText(subline, SIDE_X + SIDE_W / 2, BOARD_Y + 454);

  ctx.save();
  ctx.beginPath();
  ctx.rect(BOARD_X - 8, BOARD_Y - 8, BOARD_W + 16, BOARD_H + 16);
  ctx.clip();
  fx.particles.render(ctx);
  ctx.restore();
  fx.texts.render(ctx);
  fx.juice.renderFlash(ctx, VIEW_W, VIEW_H);
  ctx.restore();
}

export function TetrisGame({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef<TetrisState | null>(null);
  const selectedRef = useRef<LevelDef>(tetrisLevels[0]!);
  const reported = useRef(false);
  const runToken = useRef(0);
  const gesture = useRef<{ id: number; x: number; y: number } | null>(null);
  const phaseRef = useRef<Phase>("select");
  const bannerVisible = useRef(false);
  const sparkTexture = useRef<HTMLImageElement | null>(null);
  const trails = useRef<DropTrail[]>([]);
  const flashes = useRef<RowFlash[]>([]);
  const [fx] = useState(() => ({
    particles: new ParticleSystem(),
    juice: new Juice(),
    texts: new FloatingTextManager(),
  }));
  const [phase, setPhase] = useState<Phase>("select");
  const [runId, setRunId] = useState(0);
  const [selected, setSelected] = useState<LevelDef>(tetrisLevels[0]!);
  const [banner, setBanner] = useState({ show: false, level: 1, title: "" });
  const [result, setResult] = useState<ResultView | null>(null);
  const [view, setView] = useState<ViewState>({
    started: false,
    over: false,
    score: 0,
    lines: 0,
    level: 1,
    elapsedMs: 0,
  });
  const { progress, loading, saveResult } = useLevelProgress("local", "tetris");

  const get = useCallback(() => {
    sim.current ??= newTetris(
      (Math.random() * 0xffffffff) >>> 0,
      selectedRef.current,
    );
    return sim.current;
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
      sim.current = newTetris((Math.random() * 0xffffffff) >>> 0, def);
      reported.current = false;
      gesture.current = null;
      runToken.current += 1;
      trails.current = [];
      flashes.current = [];
      fx.particles.clear();
      fx.texts.clear();
      setResult(null);
      setView({
        started: false,
        over: false,
        score: 0,
        lines: 0,
        level: sim.current.level,
        elapsedMs: 0,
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
    setPhase("select");
  }, []);

  /** Một cửa cập nhật cho tick/input, đồng thời chuyển state delta thành FX. */
  const commit = useCallback(
    (prev: TetrisState, next: TetrisState) => {
      sim.current = next;
      const secondChanged =
        Math.floor(prev.elapsedMs / 1000) !== Math.floor(next.elapsedMs / 1000);
      if (
        prev.started !== next.started ||
        prev.over !== next.over ||
        prev.score !== next.score ||
        prev.lines !== next.lines ||
        prev.level !== next.level ||
        secondChanged
      ) {
        setView({
          started: next.started,
          over: next.over,
          score: next.score,
          lines: next.lines,
          level: next.level,
          elapsedMs: next.elapsedMs,
        });
      }

      const cleared = next.lines - prev.lines;
      if (next.locks > prev.locks) {
        playSfx("tap");
        if (cleared > 0) {
          const rows = next.lastClearRows;
          const life = cleared === 4 ? 0.46 : 0.3;
          for (const row of rows) {
            flashes.current.push({ row, age: 0, life });
            for (let x = 0; x < T_W; x += 2) {
              fx.particles.burst(
                BOARD_X + (x + 0.5) * CELL,
                BOARD_Y + (row + 0.5) * CELL,
                {
                  count: cleared === 4 ? 8 : 5,
                  speed: cleared === 4 ? 190 : 130,
                  spread: Math.PI * 2,
                  life: cleared === 4 ? 0.75 : 0.52,
                  size: cleared === 4 ? 4 : 3,
                  color: ["#ffffff", TETRIS_COLORS[prev.active.type].light],
                  gravity: 190,
                  drag: 0.97,
                  texture: sparkTexture.current ?? undefined,
                  shape: "spark",
                },
              );
            }
          }
          playSfx("merge");
          if (cleared === 4) {
            const middle = rows.length
              ? rows.reduce((sum, row) => sum + row, 0) / rows.length
              : T_H - 2;
            fx.texts.add("TETRIS!", BOARD_X + BOARD_W / 2, BOARD_Y + middle * CELL, {
              color: "#fef08a",
              size: 30,
              life: 1.1,
              vy: -34,
            });
            fx.juice.shake(3);
            fx.juice.flash(0.16);
            playSfx("win");
          }
        }
      }

      if (next.level > prev.level && !next.over) {
        showBanner(next.level, `Tốc độ ${next.level}`);
        playSfx("levelup");
      }

      if (next.over && !prev.over) {
        phaseRef.current = "result";
        setPhase("result");
        bannerVisible.current = false;
        setBanner((current) => ({ ...current, show: false }));
        if (next.completed) playSfx("win");
        else playSfx("lose");
        navigator.vibrate?.(next.completed ? 35 : [70, 35, 70]);
        if (!reported.current) {
          reported.current = true;
          const def = selectedRef.current;
          const token = runToken.current;
          const detail = `🧩 ${def.name} · ${next.lines} hàng · ${formatClock(next.elapsedMs)}`;
          onOver(next.score, detail);
          const levelResult: LevelResult = {
            completed: next.completed,
            score: next.score,
            timeMs: Math.round(next.elapsedMs),
          };
          setResult({
            token,
            ready: false,
            stars: 0,
            completed: next.completed,
            score: next.score,
            lines: next.lines,
            level: next.level,
            timeMs: next.elapsedMs,
          });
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
        }
      }
    },
    [fx, onOver, saveResult, showBanner],
  );

  const apply = useCallback(
    (move: TetrisMove) => {
      if (phaseRef.current !== "playing" || bannerVisible.current) return;
      const prev = get();
      if (prev.over) return;
      if (move === "harddrop") {
        const landing = ghostY(prev);
        const distance = landing - prev.active.y;
        if (distance > 0 && !reducedMotion()) {
          for (const p of tetrisCells(prev.active)) {
            trails.current.push({
              x: p.x,
              fromY: p.y,
              toY: p.y + distance,
              age: 0,
              life: 0.24,
              color: TETRIS_COLORS[prev.active.type].light,
            });
          }
        }
        playSfx("drop");
      }
      commit(prev, moveTetris(prev, move));
    },
    [commit, get],
  );

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const move = KEYS[event.key];
      if (!move || phaseRef.current !== "playing" || bannerVisible.current) return;
      event.preventDefault();
      if (
        event.repeat &&
        (move === "rotate" || move === "harddrop" || move === "hold")
      ) {
        return;
      }
      apply(move);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [apply]);

  const pointerDown = useCallback((event: RPointerEvent<HTMLDivElement>) => {
    if (phaseRef.current !== "playing" || bannerVisible.current) return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer đã rời — pointerup vẫn có thể được xử lý như một tap.
    }
  }, []);

  const pointerUp = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      const start = gesture.current;
      gesture.current = null;
      if (!start || start.id !== event.pointerId || get().over) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      if (ax >= 24 && ax >= ay) apply(dx > 0 ? "right" : "left");
      else if (dy >= 24 && ay > ax) apply("harddrop");
      else if (Math.max(ax, ay) < 24) apply("rotate");
    },
    [apply, get],
  );

  const inGame = phase !== "select";
  useEffect(() => {
    if (!inGame) return;
    const el = canvasRef.current;
    if (!el) return;
    const gc = mountGameCanvas(el);
    const rm = reducedMotion();
    const sprites = createTetrisSprites(CELL * 2);
    sparkTexture.current = ParticleSystem.loadTexture(assetUrl(PARTICLES.spark));
    gc.start((dt, now) => {
      const effectiveDt = fx.juice.update(dt);
      fx.particles.update(effectiveDt);
      fx.texts.update(effectiveDt);
      trails.current = trails.current.filter((trail) => {
        trail.age += effectiveDt;
        return trail.age < trail.life;
      });
      flashes.current = flashes.current.filter((flash) => {
        flash.age += effectiveDt;
        return flash.age < flash.life;
      });
      const prev = get();
      const paused = phaseRef.current !== "playing" || bannerVisible.current;
      const next = paused ? prev : tickTetris(prev, effectiveDt * 1000);
      if (next !== prev) commit(prev, next);
      drawFrame(gc.ctx, el, sim.current ?? next, now, rm, {
        sprites,
        particles: fx.particles,
        juice: fx.juice,
        texts: fx.texts,
        trails: trails.current,
        flashes: flashes.current,
      });
    });
    return () => gc.stop();
  }, [commit, fx, get, inGame, runId]);

  if (phase === "select") {
    return (
      <>
        {loading ? (
          <p className="pt-4 text-center text-[12px] font-semibold text-foreground/45">
            Đang tải tiến độ…
          </p>
        ) : null}
        <LevelSelect
          title="Xếp khối"
          subtitle="15 màn Marathon · Sprint 40 hàng · Ultra 2 phút"
          levels={tetrisLevels}
          progress={progress}
          onSelect={(id) => {
            const def = tetrisLevels.find((level) => level.id === id);
            if (def) startLevel(def);
          }}
        />
      </>
    );
  }

  const mode = selected.params?.mode;
  const isTimed = mode === "sprint" || mode === "ultra";
  const durationMs =
    mode === "ultra" ? Number(selected.params?.durationSec ?? 120) * 1000 : null;
  const timerMs =
    durationMs !== null ? Math.max(0, durationMs - view.elapsedMs) : view.elapsedMs;
  const nextId = nextLevelId(tetrisLevels, selected.id);
  const resultStats = result
    ? [
        { label: "Điểm", value: String(result.score) },
        { label: "Hàng", value: String(result.lines) },
        { label: "Tốc độ", value: String(result.level) },
        { label: "Tổng giờ", value: formatClock(result.timeMs) },
      ]
    : [];

  return (
    <div className="flex w-full max-w-[440px] flex-col items-center gap-3 px-3">
      <div className="flex w-full flex-wrap items-center justify-center gap-2 px-1">
        <span className="rounded-full bg-surface px-3 py-1.5 text-[13px] font-extrabold text-foreground/80">
          Điểm <span className="text-cyan-300">{view.score}</span>
        </span>
        <span className="rounded-full bg-surface px-3 py-1.5 text-[13px] font-extrabold text-foreground/80">
          Hàng <span className="text-emerald-300">{view.lines}</span>
        </span>
        <span className="rounded-full bg-surface px-3 py-1.5 text-[13px] font-extrabold text-foreground/80">
          Tốc độ <span className="text-amber-300">{view.level}</span>
        </span>
        {isTimed ? (
          <span className="rounded-full bg-surface px-3 py-1.5 text-[13px] font-extrabold text-foreground/80">
            {mode === "ultra" ? "Còn" : "Giờ"}{" "}
            <span className="text-fuchsia-300">
              {formatClock(timerMs, mode === "ultra")}
            </span>
          </span>
        ) : null}
      </div>

      <div
        className="relative w-full touch-none overflow-hidden rounded-3xl border border-fuchsia-500/20 bg-[#14121c] select-none"
        onPointerDown={pointerDown}
        onPointerUp={pointerUp}
        onPointerCancel={() => {
          gesture.current = null;
        }}
      >
        <canvas
          ref={canvasRef}
          aria-label={`Bàn Xếp khối 10 nhân 20 — ${selected.name}`}
          className="block w-full"
          style={{ aspectRatio: `${VIEW_W} / ${VIEW_H}` }}
        />

        {phase === "playing" && !view.started && !view.over ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/45 px-6 text-center">
            <span className="text-[20px] font-black tracking-[0.16em] text-fuchsia-200">
              {selected.name}
            </span>
            <span className="rounded-full bg-white/15 px-6 py-3 text-[15px] font-extrabold backdrop-blur">
              Chạm để xoay — vuốt di chuyển
            </span>
            <span className="text-[12px] font-semibold text-foreground/60">
              {selected.goal ?? "Vuốt xuống để thả khối ngay"}
            </span>
          </div>
        ) : null}

        {phase === "result" && result && !result.ready ? (
          <div className="absolute inset-0 flex items-center justify-center bg-black/55">
            <span className="rounded-full bg-white/10 px-5 py-3 text-[14px] font-bold">
              Đang lưu kết quả…
            </span>
          </div>
        ) : null}
      </div>

      <button
        type="button"
        onClick={() => apply("hold")}
        disabled={phase !== "playing"}
        className="min-h-11 rounded-full border border-white/10 bg-surface px-6 text-[13px] font-extrabold text-foreground/75 transition-all active:scale-95 disabled:opacity-40"
      >
        Giữ khối (C)
      </button>
      <p className="text-center text-[12px] font-semibold text-foreground/40">
        Vuốt ngang để di chuyển · vuốt xuống để thả · chạm hoặc ↑ để xoay ·
        Space thả nhanh · C giữ khối.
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
        title={
          result?.completed
            ? mode === "ultra"
              ? "Hết 2 phút!"
              : "Hoàn thành!"
            : "Hết lượt"
        }
        stats={resultStats}
        hasNext={result?.completed === true && nextId !== null}
        onReplay={() => startLevel(selected)}
        onNext={() => {
          const def = tetrisLevels.find((level) => level.id === nextId);
          if (def) startLevel(def);
        }}
        onExit={exitToSelect}
      />
    </div>
  );
}
