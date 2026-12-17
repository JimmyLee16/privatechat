"use client";

// Dò mìn canvas: bevel cổ điển, cascade theo khoảng cách, SVG sprites và
// campaign/classic dùng chung level kit. Giữ 380ms long-press để cắm cờ.

import {
  Confetti,
  Juice,
  LevelBanner,
  ParticleSystem,
  playSfx,
} from "@/components/games/fx";
import { LevelResult } from "@/components/games/levels/LevelResult";
import { LevelSelect } from "@/components/games/levels/LevelSelect";
import { assetUrl, PARTICLES } from "@/lib/games/assets";
import {
  easeOutBack,
  easeOutCubic,
  mountGameCanvas,
  reducedMotion,
  type GameCanvas,
} from "@/lib/games/canvas";
import {
  nextLevelId,
  starsFor,
  useLevelProgress,
  type LevelDef,
} from "@/lib/games/levels";
import { minesLevels } from "@/lib/games/levels/defs/mines";
import {
  adjCount,
  chordMines,
  newMines,
  revealMines,
  toggleFlag,
  type MinesLevelParams,
  type MinesState,
} from "@/lib/games/solo/mines";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  MouseEvent as RMouseEvent,
  PointerEvent as RPointerEvent,
} from "react";
import {
  drawFlagSprite,
  drawMineSprite,
  MINES_FLAG_SPRITE_URL,
  MINES_MINE_SPRITE_URL,
} from "./mines-sprites";

const BOARD_BG = "#17151f";
const CELL_OPEN_A = "#211e2a";
const CELL_OPEN_B = "#24212d";
const CELL_CLOSED = "#484354";
const HIT_BG = "#dc2626";
const NUM_COLORS = [
  "",
  "#60a5fa",
  "#4ade80",
  "#fb7185",
  "#a78bfa",
  "#fbbf24",
  "#22d3ee",
  "#f8fafc",
  "#94a3b8",
] as const;
const EXPLOSION_COLORS = ["#ef4444", "#f97316", "#fbbf24", "#fde68a"] as const;
const CONFETTI_COLORS = ["#facc15", "#4ade80", "#60a5fa", "#fb7185", "#c4b5fd"] as const;
const PRESS_MS = 380;
const SLOP_PX = 10;
const RIPPLE_STEP_MS = 36;
const POP_MS = 140;
const MINE_FADE_MS = 150;
const MINE_STEP_MS = 18;
const TAU = Math.PI * 2;

type Phase = "select" | "playing" | "result";
type Face = "normal" | "revealing" | "win" | "dead";

interface ResultState {
  level: number;
  completed: boolean;
  opened: number;
  timeMs: number;
  stars: 0 | 1 | 2 | 3;
}

interface Metrics {
  w: number;
  h: number;
  cell: number;
  ox: number;
  oy: number;
}

interface Textures {
  flag: HTMLImageElement;
  mine: HTMLImageElement;
  spark: HTMLImageElement;
  flame: HTMLImageElement;
  smoke: HTMLImageElement;
  star: HTMLImageElement;
}

function levelParams(def: LevelDef): MinesLevelParams {
  return {
    cols: Number(def.params?.cols ?? 9),
    rows: Number(def.params?.rows ?? 9),
    mines: Number(def.params?.mines ?? 10),
  };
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

function metricsFor(el: HTMLCanvasElement, s: MinesState): Metrics {
  const w = Math.max(1, el.clientWidth);
  const h = Math.max(1, el.clientHeight);
  const cell = Math.min(w / s.w, h / s.h);
  return { w, h, cell, ox: (w - cell * s.w) / 2, oy: (h - cell * s.h) / 2 };
}

function centerFor(m: Metrics, s: MinesState, cell: number) {
  return {
    x: m.ox + ((cell % s.w) + 0.5) * m.cell,
    y: m.oy + (Math.floor(cell / s.w) + 0.5) * m.cell,
  };
}

function SmileyFace({ face }: { face: Face }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="h-8 w-8">
      <circle cx="24" cy="24" r="20" fill="#facc15" stroke="#a16207" strokeWidth="2" />
      <path d="M10 17c5-7 23-9 29 0" fill="none" stroke="#fde68a" strokeWidth="3" strokeLinecap="round" opacity=".8" />
      {face === "dead" ? (
        <>
          <path d="M14 17l7 7m0-7l-7 7M27 17l7 7m0-7l-7 7" stroke="#422006" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M16 35c4-5 12-5 16 0" fill="none" stroke="#422006" strokeWidth="2.5" strokeLinecap="round" />
        </>
      ) : face === "win" ? (
        <>
          <path d="M10 18h12v7c0 4-9 4-9 0v-4c0-2-1-3-3-3zm28 0H26v7c0 4 9 4 9 0v-4c0-2 1-3 3-3z" fill="#1e293b" />
          <path d="M17 32c4 6 12 6 16-1" fill="none" stroke="#422006" strokeWidth="2.5" strokeLinecap="round" />
        </>
      ) : face === "revealing" ? (
        <>
          <circle cx="17" cy="20" r="2.4" fill="#422006" />
          <circle cx="31" cy="20" r="2.4" fill="#422006" />
          <circle cx="24" cy="31" r="5" fill="#422006" />
          <circle cx="22.5" cy="29.5" r="1.4" fill="#fff" opacity=".35" />
        </>
      ) : (
        <>
          <circle cx="17" cy="20" r="2.3" fill="#422006" />
          <circle cx="31" cy="20" r="2.3" fill="#422006" />
          <path d="M15 29c4 8 14 9 19 0" fill="none" stroke="#422006" strokeWidth="2.6" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

export function MinesGame({
  onOver,
}: {
  onOver: (score: number, detail: string) => void;
}) {
  const [phase, setPhase] = useState<Phase>("select");
  const [levelId, setLevelId] = useState(minesLevels[0]!.id);
  const [state, setState] = useState<MinesState>(() => newMines());
  const [secs, setSecs] = useState(0);
  const [banner, setBanner] = useState(false);
  const [pressing, setPressing] = useState(false);
  const [result, setResult] = useState<ResultState | null>(null);
  const { progress, loading, saveResult } = useLevelProgress("local", "mines");

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gcRef = useRef<GameCanvas | null>(null);
  const stateRef = useRef(state);
  const particlesRef = useRef(new ParticleSystem());
  const juiceRef = useRef(new Juice());
  const texturesRef = useRef<Textures | null>(null);
  const prevRevealed = useRef<boolean[] | null>(null);
  const ripple = useRef(new Map<number, number>());
  const cascadeBursts = useRef<{ at: number; cell: number }[]>([]);
  const mineReveal = useRef(new Map<number, number>());
  const lastTap = useRef<number | null>(null);
  const wasDead = useRef(false);
  const wasWon = useRef(false);
  const bannerRef = useRef(false);
  const reported = useRef(false);
  const runId = useRef(0);
  const elapsedMs = useRef(0);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resultTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressed = useRef(false);
  const down = useRef<{ cell: number; x: number; y: number } | null>(null);

  const level = minesLevels.find((item) => item.id === levelId) ?? minesLevels[0]!;

  const clearGesture = useCallback(() => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
    down.current = null;
    setPressing(false);
  }, []);

  const beginLevel = useCallback(
    (id: number) => {
      const def = minesLevels.find((item) => item.id === id);
      if (!def) return;
      runId.current += 1;
      if (resultTimer.current) clearTimeout(resultTimer.current);
      resultTimer.current = null;
      clearGesture();
      const next = newMines(levelParams(def));
      stateRef.current = next;
      prevRevealed.current = null;
      ripple.current.clear();
      cascadeBursts.current = [];
      mineReveal.current.clear();
      particlesRef.current.clear();
      juiceRef.current = new Juice();
      lastTap.current = null;
      wasDead.current = false;
      wasWon.current = false;
      reported.current = false;
      elapsedMs.current = 0;
      bannerRef.current = true;
      setLevelId(id);
      setState(next);
      setSecs(0);
      setResult(null);
      setBanner(true);
      setPhase("playing");
      playSfx("levelup");
    },
    [clearGesture],
  );

  const finish = useCallback(
    (finalState: MinesState) => {
      if (reported.current) return;
      reported.current = true;
      const run = runId.current;
      const def = level;
      const completed = finalState.won;
      const timeMs = Math.round(elapsedMs.current);
      const data = { completed, score: finalState.opened, timeMs };
      const delay = completed ? 650 : 1_100;
      resultTimer.current = setTimeout(() => {
        if (run !== runId.current) return;
        setResult({
          level: def.id,
          completed,
          opened: finalState.opened,
          timeMs,
          stars: completed ? starsFor(def, data) : 0,
        });
        setBanner(false);
        bannerRef.current = false;
        setPhase("result");
        onOver(
          completed ? Math.floor(timeMs / 1000) : finalState.opened,
          completed
            ? `Màn ${def.id} • ${Math.floor(timeMs / 1000)} giây`
            : `Màn ${def.id} • ${finalState.opened} ô an toàn`,
        );
        void saveResult(def, data).then(
          (saved) => {
            if (run !== runId.current) return;
            setResult((current) =>
              current?.level === def.id ? { ...current, stars: saved.stars } : current,
            );
          },
          () => undefined,
        );
      }, delay);
    },
    [level, onOver, saveResult],
  );

  const draw = useCallback((now: number) => {
    const gc = gcRef.current;
    const el = canvasRef.current;
    const s = stateRef.current;
    if (!gc || !el) return;
    const m = metricsFor(el, s);
    const { ctx } = gc;
    const { cell } = m;
    const gap = Math.max(1, cell * 0.055);
    const radius = Math.max(2, cell * 0.13);
    const textures = texturesRef.current;

    ctx.save();
    juiceRef.current.applyShake(ctx);
    ctx.fillStyle = BOARD_BG;
    ctx.fillRect(-20, -20, m.w + 40, m.h + 40);

    for (let i = 0; i < s.w * s.h; i += 1) {
      const col = i % s.w;
      const row = Math.floor(i / s.w);
      const center = centerFor(m, s, i);
      let open = s.revealed[i];
      let scale = 1;
      let alpha = 1;

      const revealAt = ripple.current.get(i);
      if (revealAt !== undefined) {
        if (now < revealAt) open = false;
        else {
          const progress = (now - revealAt) / POP_MS;
          if (progress < 1) scale = 0.72 + 0.28 * easeOutBack(progress);
          else ripple.current.delete(i);
        }
      }

      if (open && s.dead && s.mines?.[i] && i !== s.hitCell) {
        const mineAt = mineReveal.current.get(i);
        if (mineAt !== undefined) {
          const progress = (now - mineAt) / MINE_FADE_MS;
          if (progress < 0) open = false;
          else if (progress < 1) {
            alpha = easeOutCubic(progress);
            scale = 0.55 + 0.45 * alpha;
          } else mineReveal.current.delete(i);
        }
      }

      const x = m.ox + col * cell + gap / 2;
      const y = m.oy + row * cell + gap / 2;
      const size = cell - gap;
      ctx.save();
      ctx.globalAlpha = alpha;
      if (scale !== 1) {
        ctx.translate(center.x, center.y);
        ctx.scale(scale, scale);
        ctx.translate(-center.x, -center.y);
      }

      if (open) {
        ctx.fillStyle = s.dead && i === s.hitCell ? HIT_BG : (col + row) % 2 === 0 ? CELL_OPEN_A : CELL_OPEN_B;
        roundedRect(ctx, x, y, size, Math.max(1, radius * 0.35));
        ctx.fill();
        ctx.strokeStyle = "rgba(0,0,0,.34)";
        ctx.lineWidth = Math.max(1, cell * 0.035);
        ctx.beginPath();
        ctx.moveTo(x + size, y + size);
        ctx.lineTo(x, y + size);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,.045)";
        ctx.beginPath();
        ctx.moveTo(x + 1, y + 1);
        ctx.lineTo(x + size - 1, y + 1);
        ctx.lineTo(x + size - 1, y + size - 1);
        ctx.stroke();

        if (s.mines?.[i]) {
          drawMineSprite(ctx, textures?.mine, center.x, center.y, cell);
        } else {
          const count = adjCount(s, i);
          const color = NUM_COLORS[count] ?? "";
          if (color) {
            ctx.fillStyle = color;
            ctx.shadowColor = color;
            ctx.shadowBlur = cell * 0.2;
            ctx.font = `900 ${Math.max(9, Math.round(cell * 0.5))}px ui-rounded, "Segoe UI", system-ui, sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(String(count), center.x, center.y + cell * 0.025);
          }
        }
      } else {
        ctx.fillStyle = CELL_CLOSED;
        roundedRect(ctx, x, y, size, radius);
        ctx.fill();
        ctx.lineWidth = Math.max(1.2, cell * 0.07);
        ctx.strokeStyle = "rgba(255,255,255,.25)";
        ctx.beginPath();
        ctx.moveTo(x + size * 0.12, y + size * 0.88);
        ctx.lineTo(x + size * 0.12, y + size * 0.12);
        ctx.lineTo(x + size * 0.88, y + size * 0.12);
        ctx.stroke();
        ctx.strokeStyle = "rgba(0,0,0,.42)";
        ctx.beginPath();
        ctx.moveTo(x + size * 0.12, y + size * 0.88);
        ctx.lineTo(x + size * 0.88, y + size * 0.88);
        ctx.lineTo(x + size * 0.88, y + size * 0.12);
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,.055)";
        ctx.lineWidth = 1;
        roundedRect(ctx, x + 2, y + 2, size - 4, Math.max(1, radius - 2));
        ctx.stroke();
        if (s.flagged[i]) drawFlagSprite(ctx, textures?.flag, center.x, center.y, cell);
      }
      ctx.restore();
    }

    particlesRef.current.render(ctx);
    ctx.restore();
    juiceRef.current.renderFlash(ctx, m.w, m.h);
  }, []);

  useEffect(() => {
    if (phase === "select") return;
    const el = canvasRef.current;
    if (!el) return;
    const gc = mountGameCanvas(el);
    gcRef.current = gc;
    texturesRef.current = {
      flag: ParticleSystem.loadTexture(MINES_FLAG_SPRITE_URL),
      mine: ParticleSystem.loadTexture(MINES_MINE_SPRITE_URL),
      spark: ParticleSystem.loadTexture(assetUrl(PARTICLES.spark)),
      flame: ParticleSystem.loadTexture(assetUrl(PARTICLES.flame)),
      smoke: ParticleSystem.loadTexture(assetUrl(PARTICLES.smoke)),
      star: ParticleSystem.loadTexture(assetUrl(PARTICLES.star)),
    };
    let shownSecond = -1;
    gc.start((dt, now) => {
      const particles = particlesRef.current;
      const juice = juiceRef.current;
      const effectiveDt = juice.update(dt);
      particles.update(effectiveDt);
      const current = stateRef.current;
      if (phase === "playing" && !bannerRef.current && current.mines && !current.dead && !current.won) {
        elapsedMs.current += dt * 1000;
        const second = Math.floor(elapsedMs.current / 1000);
        if (second !== shownSecond) {
          shownSecond = second;
          setSecs(second);
        }
      }
      if (cascadeBursts.current.length) {
        const m = metricsFor(el, current);
        const textures = texturesRef.current;
        cascadeBursts.current = cascadeBursts.current.filter((burst) => {
          if (burst.at > now) return true;
          const center = centerFor(m, current, burst.cell);
          particles.burst(center.x, center.y, {
            count: 2,
            speed: Math.max(18, m.cell * 1.1),
            spread: TAU,
            life: 0.3,
            size: Math.max(1.2, m.cell * 0.055),
            color: ["#cbd5e1", "#818cf8"],
            gravity: 30,
            drag: 0.93,
            texture: textures?.spark,
            shape: "spark",
          });
          return false;
        });
      }
      draw(now);
    });
    return () => {
      if (pressTimer.current) clearTimeout(pressTimer.current);
      pressTimer.current = null;
      gc.stop();
      gcRef.current = null;
    };
  }, [draw, phase]);

  useEffect(() => {
    stateRef.current = state;
    const previous = prevRevealed.current;
    prevRevealed.current = state.revealed;
    if (!previous || previous === state.revealed) return;
    const now = performance.now();

    if (!state.dead && !reducedMotion()) {
      const newly: number[] = [];
      for (let i = 0; i < state.revealed.length; i += 1) {
        if (!previous[i] && state.revealed[i]) newly.push(i);
      }
      if (newly.length) {
        const origin = lastTap.current ?? newly[0]!;
        const originRow = Math.floor(origin / state.w);
        const originCol = origin % state.w;
        for (const cell of newly) {
          const distance = Math.hypot(Math.floor(cell / state.w) - originRow, (cell % state.w) - originCol);
          const at = now + distance * RIPPLE_STEP_MS;
          ripple.current.set(cell, at);
          cascadeBursts.current.push({ at, cell });
        }
      }
    }

    if (state.dead && !wasDead.current) {
      wasDead.current = true;
      ripple.current.clear();
      cascadeBursts.current = [];
      const hit = state.hitCell ?? 0;
      const hitRow = Math.floor(hit / state.w);
      const hitCol = hit % state.w;
      for (let i = 0; i < state.revealed.length; i += 1) {
        if (!state.mines?.[i] || i === hit) continue;
        const distance = Math.abs(Math.floor(i / state.w) - hitRow) + Math.abs((i % state.w) - hitCol);
        mineReveal.current.set(i, now + distance * MINE_STEP_MS + Math.random() * 35);
      }
      const el = canvasRef.current;
      if (el) {
        const m = metricsFor(el, state);
        const center = centerFor(m, state, hit);
        const textures = texturesRef.current;
        particlesRef.current.burst(center.x, center.y, {
          count: 56,
          speed: 190,
          spread: TAU,
          life: 0.9,
          size: 5.5,
          color: [...EXPLOSION_COLORS],
          gravity: 240,
          drag: 0.95,
          texture: textures?.flame,
          shape: "spark",
        });
        particlesRef.current.burst(center.x, center.y, {
          count: 18,
          speed: 55,
          spread: TAU,
          life: 1.05,
          size: 9,
          color: ["#57534e", "#78716c"],
          gravity: -20,
          drag: 0.97,
          texture: textures?.smoke,
        });
      }
      juiceRef.current.shake(9);
      juiceRef.current.flash(0.38, "#ef4444");
      playSfx("explosion");
      navigator.vibrate?.([70, 45, 70]);
    }

    if (state.won && !wasWon.current) {
      wasWon.current = true;
      const el = canvasRef.current;
      if (el) {
        const m = metricsFor(el, state);
        particlesRef.current.burst(m.w / 2, m.h / 2, {
          count: 90,
          speed: 210,
          spread: TAU,
          life: 1.25,
          size: 5,
          color: [...CONFETTI_COLORS],
          gravity: 180,
          drag: 0.97,
          texture: texturesRef.current?.star,
          shape: "square",
        });
      }
      juiceRef.current.flash(0.2, "#fde047");
      playSfx("win");
      navigator.vibrate?.([25, 35, 25]);
    }
  }, [state]);

  useEffect(
    () => () => {
      if (resultTimer.current) clearTimeout(resultTimer.current);
      if (pressTimer.current) clearTimeout(pressTimer.current);
    },
    [],
  );

  const cellFromEvent = (event: { clientX: number; clientY: number }) => {
    const el = canvasRef.current;
    const s = stateRef.current;
    if (!el) return -1;
    const rect = el.getBoundingClientRect();
    const cell = Math.min(rect.width / s.w, rect.height / s.h);
    if (cell <= 0) return -1;
    const ox = (rect.width - cell * s.w) / 2;
    const oy = (rect.height - cell * s.h) / 2;
    const col = Math.floor((event.clientX - rect.left - ox) / cell);
    const row = Math.floor((event.clientY - rect.top - oy) / cell);
    if (col < 0 || row < 0 || col >= s.w || row >= s.h) return -1;
    return row * s.w + col;
  };

  const tap = (cell: number) => {
    if (pressed.current) {
      pressed.current = false;
      return;
    }
    const previous = stateRef.current;
    if (phase !== "playing" || bannerRef.current || previous.dead || previous.won) return;
    lastTap.current = cell;
    const next = previous.revealed[cell]
      ? chordMines(previous, cell)
      : revealMines(previous, cell);
    if (next === previous) return;
    stateRef.current = next;
    setState(next);
    if (!next.dead) {
      playSfx("tap");
      navigator.vibrate?.(8);
    }
    if (next.dead || next.won) finish(next);
  };

  const flag = (cell: number) => {
    const previous = stateRef.current;
    if (phase !== "playing" || bannerRef.current || previous.dead || previous.won) return;
    const next = toggleFlag(previous, cell);
    if (next === previous) return;
    stateRef.current = next;
    setState(next);
    playSfx("pop");
    navigator.vibrate?.(15);
  };

  const onDown = (event: RPointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary) return;
    pressed.current = false;
    if (event.button !== 0 || phase !== "playing" || bannerRef.current) return;
    const cell = cellFromEvent(event);
    down.current = cell < 0 ? null : { cell, x: event.clientX, y: event.clientY };
    if (cell < 0) return;
    setPressing(true);
    pressTimer.current = setTimeout(() => {
      if (down.current?.cell === cell) {
        pressed.current = true;
        down.current = null;
        setPressing(false);
        flag(cell);
      }
    }, PRESS_MS);
  };

  const onMove = (event: RPointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || !down.current) return;
    const dx = event.clientX - down.current.x;
    const dy = event.clientY - down.current.y;
    if (dx * dx + dy * dy > SLOP_PX * SLOP_PX) clearGesture();
  };

  const onUp = (event: RPointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
    const gesture = down.current;
    down.current = null;
    setPressing(false);
    if (gesture) tap(gesture.cell);
  };

  const onContext = (event: RMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (pressed.current) return;
    const cell = cellFromEvent(event);
    if (cell >= 0) flag(cell);
  };

  const exitToSelect = () => {
    runId.current += 1;
    if (resultTimer.current) clearTimeout(resultTimer.current);
    resultTimer.current = null;
    clearGesture();
    bannerRef.current = false;
    setBanner(false);
    setResult(null);
    setPhase("select");
  };

  if (phase === "select") {
    return (
      <LevelSelect
        title="Dò mìn"
        subtitle={loading ? "Đang tải tiến độ…" : "12 màn campaign • 3 độ khó kinh điển"}
        levels={minesLevels}
        progress={progress}
        onSelect={beginLevel}
      />
    );
  }

  const flagsUsed = state.flagged.filter(Boolean).length;
  const face: Face = state.dead ? "dead" : state.won ? "win" : pressing ? "revealing" : "normal";
  const nextId = nextLevelId(minesLevels, result?.level ?? levelId);

  return (
    <div className="flex w-full max-w-[560px] flex-col items-center gap-3 px-4">
      <div className="w-full text-center">
        <span className="text-[12px] font-extrabold text-amber-300">MÀN {levelId}</span>
        <span className="ml-2 text-[12px] font-bold text-foreground/50">{level.name}</span>
      </div>
      <div className="flex w-full items-center justify-between gap-2">
        <div className="min-w-[76px] rounded-2xl border border-line bg-surface px-4 py-1.5 text-center shadow-inner">
          <div className="text-[10px] font-extrabold tracking-wide text-foreground/45 uppercase">Mìn còn</div>
          <div className="font-mono text-[20px] leading-none font-black text-rose-300">{state.mineCount - flagsUsed}</div>
        </div>
        <button
          type="button"
          onClick={() => beginLevel(levelId)}
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-white/20 border-r-black/40 border-b-black/40 bg-[#484354] shadow-[0_4px_0_#211e2a] transition-transform active:translate-y-0.5 active:scale-95 active:shadow-none"
          aria-label={`Chơi lại màn ${levelId}`}
        >
          <SmileyFace face={face} />
        </button>
        <div className="min-w-[76px] rounded-2xl border border-line bg-surface px-4 py-1.5 text-center shadow-inner">
          <div className="text-[10px] font-extrabold tracking-wide text-foreground/45 uppercase">Giây</div>
          <div className="font-mono text-[20px] leading-none font-black text-cyan-300">{secs}</div>
        </div>
      </div>

      <div
        className="w-full touch-manipulation select-none rounded-2xl border-2 border-white/10 bg-[#17151f] p-2 shadow-[0_16px_50px_rgba(0,0,0,.4)]"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={clearGesture}
        onPointerLeave={clearGesture}
        onContextMenu={onContext}
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Bàn dò mìn ${state.w}×${state.h}, màn ${levelId}`}
          className="block w-full"
          style={{ aspectRatio: `${state.w} / ${state.h}` }}
        />
      </div>
      <p className="text-center text-[12px] font-semibold text-foreground/40">
        Chạm = lật ô · <b>Giữ</b> hoặc chuột phải = cắm cờ · Chạm số đã mở = lật quanh
      </p>

      <Confetti active={state.won} />
      <LevelBanner
        level={levelId}
        title={level.name}
        show={phase === "playing" && banner}
        onDone={() => {
          bannerRef.current = false;
          setBanner(false);
        }}
      />
      <LevelResult
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title={result?.completed ? "Dọn sạch trường mìn!" : "Bùm! Thử lại nhé"}
        stats={[
          { label: "Màn", value: `${result?.level ?? levelId} • ${level.name}` },
          { label: "Ô an toàn", value: String(result?.opened ?? 0) },
          { label: "Th\u1eddi gian", value: `${((result?.timeMs ?? 0) / 1000).toFixed(1)}s` },
        ]}
        hasNext={result?.completed === true && nextId !== null}
        onReplay={() => beginLevel(result?.level ?? levelId)}
        onNext={() => {
          if (result?.completed && nextId !== null) beginLevel(nextId);
        }}
        onExit={exitToSelect}
      />
    </div>
  );
}
