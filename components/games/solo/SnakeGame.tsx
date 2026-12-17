"use client";

// Snake 12 màn: pure simulation trong lib/games/solo/snake, canvas chỉ render,
// input và view-only FX. Tiến độ/sao lưu local qua shared level kit.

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
import { mountGameCanvas, reducedMotion, withAlpha } from "@/lib/games/canvas";
import {
  nextLevelId,
  starsFor,
  useLevelProgress,
  type LevelDef,
} from "@/lib/games/levels";
import { snakeLevels } from "@/lib/games/levels/defs/snake";
import {
  S_H,
  S_W,
  newSnake,
  startSnake,
  tickSnake,
  turnSnake,
  type Cell,
  type SnakeDir,
  type SnakeState,
} from "@/lib/games/solo/snake";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  SNAKE_FOOD_COLORS,
  drawSnakeFood,
  drawSnakeWall,
  snakeFoodKind,
} from "./snake-sprites";

const C_BG = "#0c1117";
const C_BOARD = "#121b22";
const C_HEAD = "#4ade80";
const C_BODY = ["#24bd63", "#1fad58"] as const;
const TAU = Math.PI * 2;

const KEY_DIR: Record<string, SnakeDir> = {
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

const DIR_V: Record<SnakeDir, Cell> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

type Phase = "select" | "playing" | "result";
type View = { started: boolean; over: boolean; completed: boolean; score: number };
type ResultView = {
  completed: boolean;
  score: number;
  timeMs: number;
  stars: 0 | 1 | 2 | 3;
};

const INITIAL_VIEW: View = {
  started: false,
  over: false,
  completed: false,
  score: 0,
};

interface BoardMetrics {
  w: number;
  h: number;
  cell: number;
  ox: number;
  oy: number;
  dpr: number;
}

function metricsFor(el: HTMLCanvasElement, s: SnakeState): BoardMetrics {
  const w = Math.max(1, el.clientWidth);
  const h = Math.max(1, el.clientHeight);
  const cell = Math.min(w / s.w, h / s.h);
  return {
    w,
    h,
    cell,
    ox: (w - cell * s.w) / 2,
    oy: (h - cell * s.h) / 2,
    dpr: el.width / w,
  };
}

function centerFor(m: BoardMetrics, c: Cell) {
  return {
    x: m.ox + (c.x + 0.5) * m.cell,
    y: m.oy + (c.y + 0.5) * m.cell,
  };
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  radius: number,
) {
  const r = Math.min(radius, size / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + size, y, x + size, y + size, r);
  ctx.arcTo(x + size, y + size, x, y + size, r);
  ctx.arcTo(x, y + size, x, y, r);
  ctx.arcTo(x, y, x + size, y, r);
  ctx.closePath();
}

function drawSnake(
  ctx: CanvasRenderingContext2D,
  s: SnakeState,
  m: BoardMetrics,
  now: number,
  motionReduced: boolean,
) {
  const { cell } = m;
  const n = s.snake.length;

  // Glow chung dưới thân; đốt bo tròn và tail taper vẽ phía trên.
  if (!motionReduced && n > 1) {
    ctx.save();
    ctx.globalAlpha = 0.34;
    ctx.strokeStyle = C_HEAD;
    ctx.lineWidth = cell * 0.72;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.shadowColor = withAlpha(C_HEAD, 0.75);
    ctx.shadowBlur = cell * 0.58 * m.dpr;
    ctx.beginPath();
    const tail = centerFor(m, s.snake[n - 1]!);
    ctx.moveTo(tail.x, tail.y);
    for (let i = n - 2; i >= 0; i -= 1) {
      const p = centerFor(m, s.snake[i]!);
      ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  for (let i = n - 1; i >= 1; i -= 1) {
    const p = centerFor(m, s.snake[i]!);
    const previous = centerFor(m, s.snake[i - 1]!);
    const t = n <= 1 ? 0 : i / (n - 1);
    const taper = 1 - 0.52 * t * t;
    const diameter = cell * 0.84 * taper;
    const color = C_BODY[i % C_BODY.length]!;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, diameter * 0.68);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(previous.x, previous.y);
    ctx.stroke();
    ctx.fillStyle = color;
    roundedRect(ctx, p.x - diameter / 2, p.y - diameter / 2, diameter, diameter * 0.42);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.13)";
    circle(ctx, p.x - diameter * 0.17, p.y - diameter * 0.18, diameter * 0.085);
  }

  const headCell = s.snake[0]!;
  const head = centerFor(m, headCell);
  const v = DIR_V[s.dir];
  const px = -v.y;
  const py = v.x;
  const hx = head.x + v.x * cell * 0.045;
  const hy = head.y + v.y * cell * 0.045;

  // Lưỡi thè ngắn theo chu kỳ, tắt khi reduced-motion.
  if (!motionReduced && s.started && !s.over && now % 1700 < 230) {
    const startX = hx + v.x * cell * 0.36;
    const startY = hy + v.y * cell * 0.36;
    const endX = hx + v.x * cell * 0.68;
    const endY = hy + v.y * cell * 0.68;
    ctx.strokeStyle = "#fb7185";
    ctx.lineWidth = Math.max(1.2, cell * 0.055);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.moveTo(endX, endY);
    ctx.lineTo(endX + v.x * cell * 0.12 + px * cell * 0.09, endY + v.y * cell * 0.12 + py * cell * 0.09);
    ctx.moveTo(endX, endY);
    ctx.lineTo(endX + v.x * cell * 0.12 - px * cell * 0.09, endY + v.y * cell * 0.12 - py * cell * 0.09);
    ctx.stroke();
  }

  const headGradient = ctx.createRadialGradient(
    hx - cell * 0.17,
    hy - cell * 0.2,
    cell * 0.05,
    hx,
    hy,
    cell * 0.5,
  );
  headGradient.addColorStop(0, "#bbf7d0");
  headGradient.addColorStop(0.3, C_HEAD);
  headGradient.addColorStop(1, "#16a34a");
  ctx.fillStyle = headGradient;
  if (!motionReduced) {
    ctx.shadowColor = withAlpha(C_HEAD, 0.9);
    ctx.shadowBlur = cell * 0.72 * m.dpr;
  }
  circle(ctx, hx, hy, cell * 0.47);
  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";

  // Hai mắt nhìn theo hướng di chuyển, pupil đen tăng biểu cảm.
  for (const side of [-1, 1]) {
    const ex = hx + v.x * cell * 0.17 + px * side * cell * 0.19;
    const ey = hy + v.y * cell * 0.17 + py * side * cell * 0.19;
    ctx.fillStyle = "#f8fafc";
    circle(ctx, ex, ey, cell * 0.105);
    ctx.fillStyle = "#0f172a";
    circle(ctx, ex + v.x * cell * 0.038, ey + v.y * cell * 0.038, cell * 0.047);
    ctx.fillStyle = "rgba(255,255,255,.85)";
    circle(ctx, ex + v.x * cell * 0.02 - cell * 0.018, ey + v.y * cell * 0.02 - cell * 0.018, cell * 0.014);
  }
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  el: HTMLCanvasElement,
  s: SnakeState,
  now: number,
  motionReduced: boolean,
  particles: ParticleSystem,
  floating: FloatingTextManager,
  juice: Juice,
  levelId: number,
) {
  const m = metricsFor(el, s);
  const { w, h, cell, ox, oy } = m;
  if (w < 10 || h < 10) return;

  ctx.save();
  juice.applyShake(ctx);
  ctx.fillStyle = C_BG;
  ctx.fillRect(-16, -16, w + 32, h + 32);
  ctx.fillStyle = C_BOARD;
  ctx.fillRect(ox, oy, cell * s.w, cell * s.h);

  // Checker rất nhẹ + grid mờ giúp đọc ô mà không lấn sprite.
  for (let y = 0; y < s.h; y += 1) {
    for (let x = 0; x < s.w; x += 1) {
      if ((x + y) % 2 === 0) {
        ctx.fillStyle = "rgba(255,255,255,.014)";
        ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);
      }
    }
  }
  ctx.strokeStyle = "rgba(255,255,255,.035)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 1; x < s.w; x += 1) {
    ctx.moveTo(ox + x * cell, oy);
    ctx.lineTo(ox + x * cell, oy + s.h * cell);
  }
  for (let y = 1; y < s.h; y += 1) {
    ctx.moveTo(ox, oy + y * cell);
    ctx.lineTo(ox + s.w * cell, oy + y * cell);
  }
  ctx.stroke();

  const vignette = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.72);
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(0,0,0,.52)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < s.walls.length; i += 1) {
    const wall = s.walls[i]!;
    drawSnakeWall(ctx, ox + wall.x * cell, oy + wall.y * cell, cell, wall.x * 3 + wall.y);
  }

  if (!s.completed) {
    const food = centerFor(m, s.food);
    const kind = snakeFoodKind(s.score, levelId);
    drawSnakeFood(ctx, kind, food.x, food.y, cell, now, motionReduced);
  }
  drawSnake(ctx, s, m, now, motionReduced);
  particles.render(ctx);
  floating.render(ctx);
  ctx.restore();
  juice.renderFlash(ctx, w, h);
}

function targetOf(def: LevelDef): number {
  return Number(def.params?.targetFood ?? 0);
}

export function SnakeGame({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef<SnakeState | null>(null);
  const reported = useRef(false);
  const elapsed = useRef(0);
  const runId = useRef(0);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [phase, setPhase] = useState<Phase>("select");
  const [levelId, setLevelId] = useState(snakeLevels[0]!.id);
  const [banner, setBanner] = useState(false);
  const [view, setView] = useState<View>(INITIAL_VIEW);
  const [result, setResult] = useState<ResultView | null>(null);
  const { progress, loading, saveResult } = useLevelProgress("local", "snake");
  const level = snakeLevels.find((item) => item.id === levelId) ?? snakeLevels[0]!;

  const get = useCallback(() => {
    sim.current ??= newSnake((Math.random() * 0x7fffffff) | 0, level);
    return sim.current;
  }, [level]);

  const sync = useCallback((prev: SnakeState, next: SnakeState) => {
    if (
      prev.started !== next.started ||
      prev.score !== next.score ||
      prev.over !== next.over ||
      prev.completed !== next.completed
    ) {
      setView({
        started: next.started,
        over: next.over,
        completed: next.completed,
        score: next.score,
      });
    }
  }, []);

  const beginLevel = useCallback((id: number) => {
    const def = snakeLevels.find((item) => item.id === id);
    if (!def) return;
    runId.current += 1;
    sim.current = newSnake((Math.random() * 0x7fffffff) | 0, def);
    reported.current = false;
    elapsed.current = 0;
    touch.current = null;
    setLevelId(id);
    setView({ ...INITIAL_VIEW });
    setResult(null);
    setBanner(true);
    setPhase("playing");
    playSfx("levelup");
  }, []);

  const finish = useCallback(
    async (s: SnakeState) => {
      if (reported.current) return;
      reported.current = true;
      const run = runId.current;
      const completed = s.completed;
      const timeMs = Math.round(elapsed.current);
      const data = { completed, score: s.score, timeMs };
      let stars = starsFor(level, data);
      onOver(s.score, `Màn ${level.id} • ${s.score}/${targetOf(level)} mồi`);
      try {
        const saved = await saveResult(level, data);
        if (completed) stars = saved.stars;
      } catch {
        // IndexedDB lỗi vẫn hiển thị kết quả của lượt hiện tại.
      }
      if (run !== runId.current) return;
      setResult({ ...data, stars: completed ? stars : 0 });
      setBanner(false);
      setPhase("result");
    },
    [level, onOver, saveResult],
  );
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  }, [finish]);

  const turn = useCallback(
    (dir: SnakeDir) => {
      if (phase !== "playing" || banner) return;
      const prev = get();
      const next = turnSnake(prev, dir);
      sim.current = next;
      sync(prev, next);
    },
    [banner, get, phase, sync],
  );

  const tapStart = useCallback(() => {
    if (phase !== "playing" || banner) return;
    const prev = get();
    if (prev.started || prev.over) return;
    const next = startSnake(prev);
    sim.current = next;
    sync(prev, next);
    playSfx("tap");
  }, [banner, get, phase, sync]);

  useEffect(() => {
    if (phase !== "playing") return;
    const handler = (event: KeyboardEvent) => {
      if (event.repeat) return;
      const dir = KEY_DIR[event.key];
      if (!dir) return;
      const s = get();
      if (s.started && !s.over) event.preventDefault();
      turn(dir);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [get, phase, turn]);

  useEffect(() => {
    if (phase !== "playing") return;
    const el = canvasRef.current;
    if (!el) return;
    const gc = mountGameCanvas(el);
    const motionReduced = reducedMotion();
    const particles = new ParticleSystem();
    const floating = new FloatingTextManager();
    const juice = new Juice();
    const spark = ParticleSystem.loadTexture(assetUrl(PARTICLES.spark));
    const flame = ParticleSystem.loadTexture(assetUrl(PARTICLES.flame));
    get();

    gc.start((dt, now) => {
      const effectiveDt = juice.update(dt);
      particles.update(dt);
      floating.update(dt);
      const prev = get();
      if (prev.started && !prev.over) elapsed.current += effectiveDt * 1000;
      const next = tickSnake(prev, effectiveDt * 1000);
      sim.current = next;

      if (next !== prev) {
        if (next.score > prev.score) {
          const m = metricsFor(el, prev);
          const food = centerFor(m, prev.food);
          const kind = snakeFoodKind(prev.score, levelId);
          const color = SNAKE_FOOD_COLORS[kind];
          particles.burst(food.x, food.y, {
            count: 20,
            speed: 105,
            spread: TAU,
            life: 0.58,
            size: 3.5,
            color: [color, "#fde68a", "#ffffff"],
            gravity: 90,
            drag: 0.94,
            texture: spark,
            shape: "spark",
          });
          floating.add("+1", food.x, food.y - m.cell * 0.35, {
            color: "#fef3c7",
            size: Math.max(17, m.cell * 0.65),
            life: 0.75,
            vy: -42,
          });
          juice.flash(0.08, color);
          juice.freezeFor(0.025);
          playSfx("pickup");
          navigator.vibrate?.(8);
        }

        if (next.over && !prev.over) {
          const m = metricsFor(el, next);
          const head = centerFor(m, next.snake[0]!);
          if (next.completed) {
            particles.burst(head.x, head.y, {
              count: 42,
              speed: 150,
              spread: TAU,
              life: 0.9,
              size: 4.5,
              color: ["#fde047", "#4ade80", "#ffffff"],
              gravity: 110,
              drag: 0.95,
              texture: spark,
            });
            juice.flash(0.2, "#fde047");
            playSfx("win");
          } else {
            particles.burst(head.x, head.y, {
              count: 44,
              speed: 180,
              spread: TAU,
              life: 0.8,
              size: 5,
              color: ["#fb7185", "#f97316", "#fde047"],
              gravity: 150,
              drag: 0.93,
              texture: flame,
              shape: "spark",
            });
            juice.shake(8);
            juice.flash(0.28, "#fb7185");
            playSfx("explosion");
            navigator.vibrate?.([80, 40, 80]);
          }
          void finishRef.current(next);
        }
        sync(prev, next);
      }
      drawFrame(
        gc.ctx,
        el,
        next,
        now,
        motionReduced,
        particles,
        floating,
        juice,
        levelId,
      );
    });
    return () => gc.stop();
  }, [get, levelId, phase, sync]);

  if (phase === "select") {
    return (
      <div className="w-full">
        <LevelSelect
          title="Rắn săn mồi"
          subtitle="12 màn • Ăn đủ mồi để mở đường đi mới"
          levels={snakeLevels}
          progress={progress}
          onSelect={beginLevel}
        />
        {loading ? (
          <p className="text-center text-[12px] font-semibold text-foreground/40">
            Đang tải tiến độ…
          </p>
        ) : null}
      </div>
    );
  }

  const nextId = nextLevelId(snakeLevels, levelId);
  const target = targetOf(level);
  return (
    <div className="flex w-full max-w-[440px] flex-col items-center gap-3 px-4">
      <div className="flex w-full items-center justify-between gap-2 text-[13px] font-extrabold">
        <span className="rounded-xl border border-emerald-400/20 bg-emerald-400/10 px-3 py-2 text-emerald-300">
          Màn {levelId}
        </span>
        <span className="rounded-xl border border-white/10 bg-white/5 px-3 py-2">
          Điểm {view.score}
        </span>
        <span className="rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-amber-300">
          Mồi {view.score}/{target}
        </span>
      </div>
      <p className="-mt-1 text-[12px] font-bold text-foreground/45">{level.name}</p>

      <div
        className="relative w-full touch-none select-none overflow-hidden rounded-3xl border border-emerald-400/20 bg-[#0c1117] shadow-[0_18px_60px_rgba(0,0,0,.35)]"
        onPointerDown={tapStart}
        onTouchStart={(event) => {
          const point = event.touches[0];
          if (point) touch.current = { x: point.clientX, y: point.clientY };
        }}
        onTouchEnd={(event) => {
          const start = touch.current;
          touch.current = null;
          if (!start) return;
          const point = event.changedTouches[0];
          if (!point) return;
          const dx = point.clientX - start.x;
          const dy = point.clientY - start.y;
          if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
          turn(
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
          aria-label={`Bàn Rắn săn mồi, màn ${levelId}`}
          className="block w-full"
          style={{ aspectRatio: `${S_W} / ${S_H}` }}
        />

        {!view.started && !view.over ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/45 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-400/15 text-3xl font-black text-emerald-300 shadow-[0_0_35px_rgba(74,222,128,.2)]">
              S
            </span>
            <span className="rounded-full bg-white/15 px-6 py-3 text-[16px] font-extrabold backdrop-blur">
              Chạm để bắt đầu
            </span>
            <span className="px-6 text-[12px] font-semibold text-white/55">
              Ăn {target} mồi để qua màn
            </span>
          </div>
        ) : null}

        {view.over && phase === "playing" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/45 backdrop-blur-[2px]">
            <span className="text-[22px] font-extrabold">
              {view.completed ? "Hoàn thành màn!" : "Rắn mất rồi"}
            </span>
            <span className="animate-pulse text-[12px] font-semibold text-white/55">
              Đang tổng kết…
            </span>
          </div>
        ) : null}
      </div>

      <p className="text-center text-[12px] font-semibold text-foreground/40">
        Vuốt 4 hướng hoặc dùng phím mũi tên/WASD. Tránh tường đá và thân rắn.
      </p>

      <LevelBanner
        level={levelId}
        title={level.name}
        show={phase === "playing" && banner}
        onDone={() => setBanner(false)}
      />
      <LevelResult
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title={result?.completed ? "Qua màn rồi!" : "Thử lại nhé!"}
        stats={[
          { label: "Màn", value: `${levelId} • ${level.name}` },
          { label: "Mồi", value: `${result?.score ?? 0}/${target}` },
          { label: "Số giây", value: `${((result?.timeMs ?? 0) / 1000).toFixed(1)}s` },
        ]}
        hasNext={result?.completed === true && nextId !== null}
        onReplay={() => beginLevel(levelId)}
        onNext={() => {
          if (nextId !== null) beginLevel(nextId);
        }}
        onExit={() => {
          runId.current += 1;
          sim.current = null;
          setBanner(false);
          setResult(null);
          setPhase("select");
        }}
      />
    </div>
  );
}
