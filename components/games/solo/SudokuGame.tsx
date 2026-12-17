"use client";
// SudokuGame — 12 màn seeded, hai giao diện dark/paper, notes, hints và FX.
// moves trong LevelResult = số gợi ý đã dùng (đối chiếu par.moves để sao).

import {
  FloatingTextManager,
  LevelBanner,
  ParticleSystem,
  playSfx,
} from "@/components/games/fx";
import { LevelResult as LevelResultDialog } from "@/components/games/levels/LevelResult";
import { LevelSelect } from "@/components/games/levels/LevelSelect";
import { assetUrl, PARTICLES } from "@/lib/games/assets";
import {
  nextLevelId,
  starsFor,
  useLevelProgress,
  type LevelDef,
  type LevelResult,
} from "@/lib/games/levels";
import { sudokuLevels } from "@/lib/games/levels/defs/sudoku";
import {
  conflictCells,
  conflictsAt,
  generateSudoku,
  isComplete,
  sudokuScore,
  type SudokuDifficulty,
  type SudokuPuzzle,
} from "@/lib/games/solo/sudoku";
import { cn } from "@/lib/utils/cn";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const TAU = Math.PI * 2;
const ALL_CELLS = Array.from({ length: 81 }, (_, index) => index);
const DIFF_LABEL: Record<SudokuDifficulty, string> = {
  easy: "Dễ",
  medium: "Vừa",
  hard: "Khó",
};

type Phase = "select" | "playing" | "result";
type SudokuTheme = "dark" | "paper";

interface LevelConfig {
  seed: number;
  difficulty: SudokuDifficulty;
  givens?: number;
  theme: SudokuTheme;
  hintsAllowed: number;
}

interface ResultView {
  token: number;
  ready: boolean;
  stars: 0 | 1 | 2 | 3;
  timeMs: number;
  hints: number;
  score: number;
}

interface ThemePalette {
  page: string;
  board: string;
  line: string;
  box: string;
  given: string;
  user: string;
  notes: string;
  text: string;
  muted: string;
  selected: string;
  related: string;
  same: string;
  error: string;
  errorBg: string;
  hud: string;
  pad: string;
  badge: string;
}

const PALETTES: Record<SudokuTheme, ThemePalette> = {
  dark: {
    page: "#14121c",
    board: "#171c29",
    line: "rgba(148, 163, 184, 0.2)",
    box: "#71809b",
    given: "#f8fafc",
    user: "#2dd4bf",
    notes: "#8b98ad",
    text: "#f1f5f9",
    muted: "#94a3b8",
    selected: "rgba(251, 191, 36, 0.28)",
    related: "rgba(148, 163, 184, 0.09)",
    same: "#fbbf24",
    error: "#fb7185",
    errorBg: "rgba(244, 63, 94, 0.18)",
    hud: "#202535",
    pad: "#242b3b",
    badge: "#3b465c",
  },
  paper: {
    page: "#e9dfc9",
    board: "#f8f1df",
    line: "#d8cdb7",
    box: "#756c60",
    given: "#172554",
    user: "#0f766e",
    notes: "#78716c",
    text: "#44403c",
    muted: "#78716c",
    selected: "rgba(245, 158, 11, 0.25)",
    related: "rgba(120, 113, 108, 0.09)",
    same: "#b45309",
    error: "#b91c1c",
    errorBg: "rgba(239, 68, 68, 0.12)",
    hud: "#f2ead8",
    pad: "#f5eddc",
    badge: "#ded3bd",
  },
};

function levelConfig(def: LevelDef): LevelConfig {
  const rawDifficulty = def.params?.difficulty;
  const difficulty: SudokuDifficulty =
    rawDifficulty === "easy" || rawDifficulty === "hard" ? rawDifficulty : "medium";
  const rawGivens = Number(def.params?.givens);
  return {
    seed: Number(def.params?.seed ?? 310_007),
    difficulty,
    givens:
      Number.isInteger(rawGivens) && rawGivens >= 17 && rawGivens <= 81
        ? rawGivens
        : undefined,
    theme: def.params?.theme === "paper" ? "paper" : "dark",
    hintsAllowed: Math.max(0, Math.floor(Number(def.params?.hintsAllowed ?? 3))),
  };
}

function formatClock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function unitsForCell(index: number): number[][] {
  const row = Math.floor(index / 9);
  const col = index % 9;
  const boxRow = Math.floor(row / 3) * 3;
  const boxCol = Math.floor(col / 3) * 3;
  return [
    Array.from({ length: 9 }, (_, c) => row * 9 + c),
    Array.from({ length: 9 }, (_, r) => r * 9 + col),
    Array.from({ length: 9 }, (_, k) =>
      (boxRow + Math.floor(k / 3)) * 9 + boxCol + (k % 3),
    ),
  ];
}

const UNITS_BY_CELL = ALL_CELLS.map(unitsForCell);

function unitComplete(grid: number[], unit: number[]): boolean {
  const values = new Set<number>();
  for (const index of unit) {
    const value = grid[index] ?? 0;
    if (value === 0 || values.has(value)) return false;
    values.add(value);
  }
  return values.size === 9;
}

function newlyCompletedUnits(before: number[], after: number[], index: number) {
  return (UNITS_BY_CELL[index] ?? []).filter(
    (unit) => !unitComplete(before, unit) && unitComplete(after, unit),
  );
}

export function SudokuGame({
  onOver,
}: {
  onOver: (score: number, detail: string) => void;
}) {
  const boardRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sparkTexture = useRef<HTMLImageElement | null>(null);
  const phaseRef = useRef<Phase>("select");
  const bannerRef = useRef(false);
  const reported = useRef(false);
  const runToken = useRef(0);
  const startedAt = useRef(0);
  const [fx] = useState(() => ({
    particles: new ParticleSystem(),
    texts: new FloatingTextManager(),
  }));
  const [phase, setPhase] = useState<Phase>("select");
  const [selected, setSelected] = useState<LevelDef>(sudokuLevels[0]!);
  const [puzzle, setPuzzle] = useState<SudokuPuzzle | null>(null);
  const [grid, setGrid] = useState<number[]>([]);
  const [notes, setNotes] = useState<Record<number, number[]>>({});
  const [noteMode, setNoteMode] = useState(false);
  const [sel, setSel] = useState(-1);
  const [shake, setShake] = useState({ cell: -1, token: 0 });
  const [elapsedMs, setElapsedMs] = useState(0);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [banner, setBanner] = useState({ show: false, level: 1, title: "" });
  const [result, setResult] = useState<ResultView | null>(null);
  const { progress, loading, saveResult } = useLevelProgress("local", "sudoku");

  const givens = useMemo(
    () => (puzzle ? puzzle.puzzle.map((value) => value !== 0) : []),
    [puzzle],
  );
  const bad = useMemo(
    () => (grid.length === 81 ? conflictCells(grid) : new Set<number>()),
    [grid],
  );
  const won = useMemo(() => grid.length === 81 && isComplete(grid), [grid]);

  const startLevel = useCallback(
    (def: LevelDef) => {
      const config = levelConfig(def);
      const next = generateSudoku(config.seed, config.difficulty, {
        givens: config.givens,
      });
      runToken.current += 1;
      reported.current = false;
      phaseRef.current = "playing";
      bannerRef.current = true;
      startedAt.current = 0;
      fx.particles.clear();
      fx.texts.clear();
      setSelected(def);
      setPuzzle(next);
      setGrid(next.puzzle.slice());
      setNotes({});
      setNoteMode(false);
      setSel(next.puzzle.findIndex((value) => value === 0));
      setShake({ cell: -1, token: 0 });
      setElapsedMs(0);
      setHintsUsed(0);
      setResult(null);
      setBanner({ show: true, level: def.id, title: def.name });
      setPhase("playing");
    },
    [fx],
  );

  const dismissBanner = useCallback(() => {
    bannerRef.current = false;
    if (phaseRef.current === "playing" && startedAt.current === 0) {
      startedAt.current = Date.now();
    }
    setBanner((current) => ({ ...current, show: false }));
  }, []);

  useEffect(() => {
    if (phase !== "playing" || banner.show || !puzzle) return;
    const timer = window.setInterval(() => {
      if (startedAt.current > 0) setElapsedMs(Date.now() - startedAt.current);
    }, 250);
    return () => window.clearInterval(timer);
  }, [banner.show, phase, puzzle]);

  useEffect(() => {
    if (phase === "select") return;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    sparkTexture.current = ParticleSystem.loadTexture(assetUrl(PARTICLES.spark));

    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);
    let animation = 0;
    let previous = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
      previous = now;
      fx.particles.update(dt);
      fx.texts.update(dt);
      context.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
      fx.particles.render(context);
      fx.texts.render(context);
      animation = requestAnimationFrame(frame);
    };
    animation = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(animation);
      window.removeEventListener("resize", resize);
    };
  }, [fx, phase]);

  const burstAtCells = useCallback(
    (cells: number[], celebration: "sparkle" | "win" = "sparkle") => {
      const board = boardRef.current;
      if (!board || cells.length === 0) return;
      const rect = board.getBoundingClientRect();
      const cellSize = rect.width / 9;
      const x = cells.reduce((sum, index) => sum + (index % 9) + 0.5, 0) /
        cells.length * cellSize;
      const y = cells.reduce((sum, index) => sum + Math.floor(index / 9) + 0.5, 0) /
        cells.length * cellSize;
      fx.particles.burst(x, y, {
        count: celebration === "win" ? 140 : 14,
        speed: celebration === "win" ? 220 : 75,
        spread: TAU,
        life: celebration === "win" ? 1.7 : 0.65,
        size: celebration === "win" ? 6 : 3,
        color: celebration === "win"
          ? ["#fbbf24", "#2dd4bf", "#fb7185", "#f8fafc", "#a78bfa"]
          : ["#fef3c7", "#fbbf24", "#ffffff"],
        gravity: celebration === "win" ? 170 : 35,
        drag: 0.97,
        texture: celebration === "win" ? undefined : sparkTexture.current ?? undefined,
        shape: celebration === "win" ? "square" : "spark",
      });
    },
    [fx],
  );

  const finish = useCallback(
    (hints: number) => {
      if (reported.current || !puzzle) return;
      reported.current = true;
      phaseRef.current = "result";
      bannerRef.current = false;
      const config = levelConfig(selected);
      const timeMs = Math.max(
        0,
        startedAt.current > 0 ? Date.now() - startedAt.current : elapsedMs,
      );
      const score = sudokuScore(config.difficulty, timeMs);
      const previousBest = progress[selected.id]?.bestTimeMs;
      const isNewBest = previousBest === undefined || timeMs < previousBest;
      const token = runToken.current;
      const levelResult: LevelResult = {
        completed: true,
        score,
        moves: hints,
        timeMs,
      };
      setElapsedMs(timeMs);
      setBanner((current) => ({ ...current, show: false }));
      setResult({
        token,
        ready: false,
        stars: starsFor(selected, levelResult),
        timeMs,
        hints,
        score,
      });
      setPhase("result");
      playSfx("win");
      navigator.vibrate?.([45, 30, 65]);
      burstAtCells(ALL_CELLS, "win");
      if (isNewBest) {
        const board = boardRef.current;
        if (board) {
          fx.texts.add("Kỷ lục!", board.clientWidth / 2, 38, {
            color: config.theme === "paper" ? "#b45309" : "#fde047",
            size: 25,
            life: 1.5,
            vy: -32,
          });
        }
      }
      onOver(
        score,
        `⭐ Màn ${selected.id} · ${DIFF_LABEL[config.difficulty]} · ${formatClock(timeMs)} · ${hints} gợi ý`,
      );
      void saveResult(selected, levelResult).then(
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
    [burstAtCells, elapsedMs, fx, onOver, progress, puzzle, saveResult, selected],
  );

  const exitToSelect = useCallback(() => {
    runToken.current += 1;
    phaseRef.current = "select";
    bannerRef.current = false;
    reported.current = false;
    startedAt.current = 0;
    fx.particles.clear();
    fx.texts.clear();
    setBanner((current) => ({ ...current, show: false }));
    setResult(null);
    setPuzzle(null);
    setGrid([]);
    setPhase("select");
  }, [fx]);

  if (phase === "select") {
    return (
      <>
        {loading ? (
          <p className="pt-4 text-center text-[12px] font-semibold text-foreground/45">
            Đang tải tiến độ…
          </p>
        ) : null}
        <LevelSelect
          title="Sudoku"
          subtitle="12 màn · Giấy & bút chì hoặc ban đêm · Sao theo giờ và gợi ý"
          levels={sudokuLevels}
          progress={progress}
          onSelect={(id) => {
            const def = sudokuLevels.find((level) => level.id === id);
            if (def) startLevel(def);
          }}
        />
      </>
    );
  }

  const config = levelConfig(selected);
  const theme = PALETTES[config.theme];
  const selRow = sel >= 0 ? Math.floor(sel / 9) : -1;
  const selCol = sel >= 0 ? sel % 9 : -1;
  const errorCount = [...bad].filter((index) => !givens[index]).length;

  const placeValue = (index: number, value: number, nextHints: number, hint = false) => {
    if (
      phaseRef.current !== "playing" ||
      bannerRef.current ||
      reported.current ||
      givens[index]
    ) {
      return;
    }
    const before = grid;
    const next = before.slice();
    next[index] = value;
    setGrid(next);
    setNotes((current) => {
      const updated = { ...current };
      delete updated[index];
      return updated;
    });
    const clash = conflictsAt(next, index);
    if (clash && !hint) {
      setShake((current) => ({ cell: index, token: current.token + 1 }));
      setSel(index);
      playSfx("error");
      navigator.vibrate?.([35, 35, 35]);
    } else {
      playSfx(hint ? "pickup" : "tap");
      navigator.vibrate?.(8);
      if (!hint) {
        const following = next.findIndex((v, i) => i > index && v === 0);
        const wrapped = following >= 0 ? following : next.findIndex((v) => v === 0);
        setSel(wrapped >= 0 ? wrapped : index);
      } else {
        setSel(index);
      }
    }
    const completed = newlyCompletedUnits(before, next, index);
    if (completed.length > 0) {
      playSfx("pop");
      for (const unit of completed) burstAtCells(unit);
    }
    if (isComplete(next)) finish(nextHints);
  };

  const enter = (value: number) => {
    if (sel < 0 || givens[sel] || won || bannerRef.current) return;
    if (noteMode) {
      if (grid[sel] !== 0 || phaseRef.current !== "playing") return;
      setNotes((current) => {
        const existing = current[sel] ?? [];
        const updated = existing.includes(value)
          ? existing.filter((n) => n !== value)
          : [...existing, value].sort((a, b) => a - b);
        return { ...current, [sel]: updated };
      });
      playSfx("tap");
      navigator.vibrate?.(6);
      return;
    }
    placeValue(sel, value, hintsUsed);
  };

  const erase = () => {
    if (sel < 0 || givens[sel] || won || phaseRef.current !== "playing" || bannerRef.current) {
      return;
    }
    const next = grid.slice();
    next[sel] = 0;
    setGrid(next);
    setNotes((current) => {
      const updated = { ...current };
      delete updated[sel];
      return updated;
    });
    playSfx("drop");
  };

  const useHint = () => {
    if (
      phaseRef.current !== "playing" ||
      bannerRef.current ||
      won ||
      !puzzle ||
      hintsUsed >= config.hintsAllowed
    ) {
      return;
    }
    const selectedNeedsHelp =
      sel >= 0 && !givens[sel] && grid[sel] !== puzzle.solution[sel];
    const index = selectedNeedsHelp
      ? sel
      : grid.findIndex((value, i) => !givens[i] && value !== puzzle.solution[i]);
    if (index < 0) return;
    const nextHints = hintsUsed + 1;
    setHintsUsed(nextHints);
    placeValue(index, puzzle.solution[index]!, nextHints, true);
  };

  const nextId = nextLevelId(sudokuLevels, selected.id);
  const resultStats = result
    ? [
        { label: "Giờ", value: formatClock(result.timeMs) },
        { label: "Gợi ý đã dùng", value: `${result.hints}/${config.hintsAllowed}` },
        { label: "Điểm", value: String(result.score) },
      ]
    : [];

  return (
    <div
      className="flex w-full max-w-[540px] flex-col items-center gap-3 rounded-[28px] p-2 sm:p-4"
      style={{ backgroundColor: theme.page, color: theme.text }}
    >
      <div className="flex w-full flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={exitToSelect}
          className="flex min-h-11 items-center rounded-xl border px-3 text-[12px] font-bold transition-transform active:scale-95"
          style={{ borderColor: theme.line, backgroundColor: theme.hud, color: theme.muted }}
        >
          ‹ Chọn màn
        </button>
        <span
          className="rounded-xl px-3 py-2 text-[12px] font-extrabold"
          style={{ backgroundColor: theme.hud }}
        >
          Màn {selected.id} · {DIFF_LABEL[config.difficulty]}
        </span>
        <span
          className="rounded-xl px-3 py-2 text-[13px] font-extrabold tabular-nums"
          style={{ backgroundColor: theme.hud, color: theme.user }}
          aria-label={`Giờ ${formatClock(elapsedMs)}`}
        >
          ◷ {formatClock(elapsedMs)}
        </span>
        <span
          className="rounded-xl px-3 py-2 text-[12px] font-extrabold"
          style={{ backgroundColor: theme.hud }}
        >
          💡 {hintsUsed}/{config.hintsAllowed}
        </span>
      </div>

      <div
        ref={boardRef}
        className="relative w-full max-w-[468px] overflow-hidden rounded-xl border-[3px] shadow-sm select-none"
        style={{ borderColor: theme.box, backgroundColor: theme.board }}
        aria-label={`Lưới Sudoku màn ${selected.id}`}
      >
        <div className="grid grid-cols-9">
          {grid.map((value, index) => {
            const row = Math.floor(index / 9);
            const col = index % 9;
            const related =
              sel >= 0 &&
              index !== sel &&
              (row === selRow ||
                col === selCol ||
                (Math.floor(row / 3) === Math.floor(selRow / 3) &&
                  Math.floor(col / 3) === Math.floor(selCol / 3)));
            const isBad = bad.has(index) && !givens[index];
            const sameNumber =
              index !== sel && value !== 0 && sel >= 0 && grid[sel] === value;
            const cellNotes = notes[index];
            const backgroundColor =
              index === sel
                ? theme.selected
                : isBad
                  ? theme.errorBg
                  : related
                    ? theme.related
                    : theme.board;
            const noteLabel = cellNotes?.length ? `, ghi chú ${cellNotes.join(", ")}` : "";
            return (
              <button
                key={index}
                type="button"
                disabled={phase === "result"}
                onClick={() => setSel(index)}
                aria-pressed={index === sel}
                aria-label={`Hàng ${row + 1}, cột ${col + 1}${value ? `, số ${value}` : ", trống"}${isBad ? ", bị trùng" : ""}${noteLabel}`}
                className="relative flex aspect-square min-w-0 items-center justify-center p-0 font-sans text-[clamp(15px,4.8vw,25px)] leading-none font-extrabold tabular-nums transition-colors focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-amber-400 disabled:cursor-default"
                style={{
                  backgroundColor,
                  color: isBad ? theme.error : givens[index] ? theme.given : theme.user,
                  borderRight:
                    col < 8
                      ? `${col % 3 === 2 ? 3 : 1}px solid ${col % 3 === 2 ? theme.box : theme.line}`
                      : undefined,
                  borderBottom:
                    row < 8
                      ? `${row % 3 === 2 ? 3 : 1}px solid ${row % 3 === 2 ? theme.box : theme.line}`
                      : undefined,
                  boxShadow: sameNumber ? `inset 0 0 0 2px ${theme.same}` : undefined,
                }}
              >
                {value !== 0 ? (
                  <span
                    key={`${index}:${value}:${shake.cell === index ? shake.token : 0}`}
                    className={cn(
                      !givens[index] && (isBad ? "sudoku-cell-shake" : "pc-anim-pop"),
                    )}
                  >
                    <span className={isBad ? "sudoku-error-pulse" : undefined}>{value}</span>
                  </span>
                ) : cellNotes?.length ? (
                  <span aria-hidden="true" className="grid w-full grid-cols-3 p-[2px]">
                    {ALL_CELLS.slice(0, 9).map((n) => (
                      <span
                        key={n + 1}
                        className="text-center text-[clamp(6px,1.8vw,9px)] leading-[1.1] font-semibold"
                        style={{ color: theme.notes }}
                      >
                        {cellNotes.includes(n + 1) ? n + 1 : ""}
                      </span>
                    ))}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
        />
      </div>

      <div className="grid w-full grid-cols-5 gap-2 sm:grid-cols-9">
        {ALL_CELLS.slice(0, 9).map((offset) => {
          const value = offset + 1;
          const left = Math.max(0, 9 - grid.filter((cell) => cell === value).length);
          return (
            <button
              key={value}
              type="button"
              disabled={phase === "result" || left === 0}
              onClick={() => enter(value)}
              aria-label={`Điền số ${value}, còn ${left} số`}
              className="relative flex min-h-12 min-w-11 items-center justify-center rounded-xl border text-[22px] font-extrabold tabular-nums shadow-sm transition-transform active:scale-95 disabled:opacity-35 disabled:active:scale-100"
              style={{ borderColor: theme.line, backgroundColor: theme.pad, color: theme.user }}
            >
              {value}
              <span
                className="absolute top-1 right-1 flex min-w-4 justify-center rounded-full px-1 text-[9px] leading-4 font-bold"
                style={{ backgroundColor: theme.badge, color: theme.muted }}
              >
                {left}
              </span>
            </button>
          );
        })}
      </div>

      <div className="grid w-full grid-cols-3 gap-2">
        <button
          type="button"
          disabled={phase === "result"}
          onClick={() => setNoteMode((mode) => !mode)}
          aria-pressed={noteMode}
          className="min-h-11 rounded-xl border px-2 text-[12px] font-extrabold transition-transform active:scale-95"
          style={{
            borderColor: noteMode ? theme.same : theme.line,
            backgroundColor: noteMode ? theme.selected : theme.hud,
            color: noteMode ? theme.same : theme.muted,
          }}
        >
          ✏️ Nháp{noteMode ? " · Bật" : ""}
        </button>
        <button
          type="button"
          disabled={phase === "result"}
          onClick={erase}
          className="min-h-11 rounded-xl border px-2 text-[12px] font-extrabold transition-transform active:scale-95"
          style={{ borderColor: theme.line, backgroundColor: theme.hud, color: theme.muted }}
        >
          ⌫ Xoá ô
        </button>
        <button
          type="button"
          disabled={phase === "result" || hintsUsed >= config.hintsAllowed}
          onClick={useHint}
          className="min-h-11 rounded-xl border px-2 text-[12px] font-extrabold transition-transform active:scale-95 disabled:opacity-40"
          style={{ borderColor: theme.line, backgroundColor: theme.hud, color: theme.user }}
        >
          💡 Gợi ý
        </button>
      </div>

      <p className="text-center text-[11px] leading-relaxed font-semibold" style={{ color: theme.muted }}>
        {errorCount > 0
          ? "Số đỏ đang trùng hàng, cột hoặc khung 3×3."
          : `Sao gợi ý: dùng tối đa ${selected.par?.moves ?? 0} lần · Mục tiêu ${formatClock(selected.par?.timeMs ?? 0)}`}
      </p>
      {won && !result?.ready ? (
        <p className="text-[13px] font-extrabold" style={{ color: theme.user }}>
          🎉 Hoàn thành! Đang lưu kết quả…
        </p>
      ) : null}

      <LevelBanner
        level={banner.level}
        title={banner.title}
        show={banner.show}
        onDone={dismissBanner}
      />
      <LevelResultDialog
        open={phase === "result" && result?.ready === true}
        stars={result?.stars ?? 0}
        title={`Hoàn thành màn ${selected.id}!`}
        stats={resultStats}
        hasNext={nextId !== null}
        onReplay={() => startLevel(selected)}
        onNext={() => {
          const def = sudokuLevels.find((level) => level.id === nextId);
          if (def) startLevel(def);
        }}
        onExit={exitToSelect}
      />
      <style>{`
        .sudoku-error-pulse { animation: sudoku-error-pulse 1.8s ease-in-out infinite; }
        .sudoku-cell-shake { display: inline-block; animation: sudoku-cell-shake .28s ease-in-out; }
        @keyframes sudoku-error-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .62; } }
        @keyframes sudoku-cell-shake {
          0%, 100% { transform: translateX(0); }
          25% { transform: translateX(-3px); }
          75% { transform: translateX(3px); }
        }
        @media (prefers-reduced-motion: reduce) {
          .sudoku-error-pulse, .sudoku-cell-shake { animation: none; }
        }
      `}</style>
    </div>
  );
}
