"use client";
// CheckersBoard — cờ đam quốc tế 10×10 (ô đen 1..50).
// FEN draughts "W:W31-50:B1-20" parse ra pieces; tap quân mình → legal moves
// highlight đích → tap đích → onMove(from, to). Logic multiplayer không đổi;
// capture/crowning chỉ được suy ra từ FEN để làm hiệu ứng trình bày.

import { cn } from "@/lib/utils/cn";
import { playSfx } from "@/components/games/fx";
import { reducedMotion } from "@/lib/games/canvas";
import {
  checkersLegalMoves,
  type CheckersState,
} from "@/lib/games/engines/checkers";
import { useEffect, useMemo, useRef, useState } from "react";
import { Draughts, type DraughtsMove } from "draughts";

interface Piece {
  sq: number;
  seat: number;
  king: boolean;
}

/** Parse side list "31-50" | "K5,12,20" | "5" → squares (+king flag). */
function parseSide(list: string, seat: number, acc: Piece[]) {
  for (const tok of list.split(",")) {
    if (!tok) continue;
    const king = tok.startsWith("K");
    const body = king ? tok.slice(1) : tok;
    if (body.includes("-")) {
      const [a, b] = body.split("-").map(Number);
      for (let sq = a; sq <= b; sq++) acc.push({ sq, seat, king });
    } else {
      acc.push({ sq: Number(body), seat, king });
    }
  }
}

export function parseCheckersFen(fen: string): Piece[] {
  const acc: Piece[] = [];
  for (const part of fen.split(":")) {
    if (part.startsWith("W") && part.length > 1) parseSide(part.slice(1), 0, acc);
    else if (part.startsWith("B") && part.length > 1) parseSide(part.slice(1), 1, acc);
  }
  return acc;
}

/** (from, to) của nước vừa đi; pure, không random/time/ref. */
function lastMove(prev: Piece[], cur: Piece[]): { from: number; to: number } | null {
  const prevMap = new Map(prev.map((p) => [p.sq, p.seat]));
  const curMap = new Map(cur.map((p) => [p.sq, p.seat]));
  for (const p of cur) {
    if (prevMap.has(p.sq)) continue;
    for (const q of prev) {
      if (!curMap.has(q.sq) && q.seat === p.seat) return { from: q.sq, to: p.sq };
    }
  }
  return null;
}

const sqRow = (sq: number) => Math.floor((sq - 1) / 5);
const sqCol = (sq: number) =>
  sqRow(sq) % 2 === 0 ? ((sq - 1) % 5) * 2 + 1 : ((sq - 1) % 5) * 2;

const CHECKERS_FX = `
@keyframes pc-checkers-capture {
  0% { opacity: 1; transform: translateY(-3px) rotateY(0) scale(1.05); }
  55% { opacity: .8; transform: translateY(-12px) rotateY(100deg) scale(.92); }
  100% { opacity: 0; transform: translateY(5px) rotateY(180deg) scale(.45); }
}
@keyframes pc-checkers-crown {
  0% { filter: brightness(1); }
  35% { filter: brightness(2) drop-shadow(0 0 13px #fbbf24); }
  100% { filter: brightness(1); }
}
@keyframes pc-checkers-target {
  0%,100% { opacity: .65; transform: scale(.82); }
  50% { opacity: 1; transform: scale(1.2); }
}
.pc-checkers-captured { animation: pc-checkers-capture .48s ease-in forwards; }
.pc-checkers-crown-flash { animation: pc-checkers-crown .62s ease-out; }
.pc-checkers-target { animation: pc-checkers-target 1.15s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .pc-checkers-captured { display: none; }
  .pc-checkers-crown-flash, .pc-checkers-target { animation: none !important; }
  .pc-checkers-piece { transition: none !important; }
}`;

/** SVG defs share — id cố định vì GameScreen chỉ mount một bàn. */
function PieceDefs() {
  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" className="absolute">
      <defs>
        <radialGradient id="pc-chk-w" cx="32%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#fecaca" />
          <stop offset="22%" stopColor="#f87171" />
          <stop offset="58%" stopColor="#dc2626" />
          <stop offset="86%" stopColor="#991b1b" />
          <stop offset="100%" stopColor="#450a0a" />
        </radialGradient>
        <radialGradient id="pc-chk-b" cx="32%" cy="24%" r="76%">
          <stop offset="0%" stopColor="#94a3b8" />
          <stop offset="20%" stopColor="#475569" />
          <stop offset="58%" stopColor="#1e293b" />
          <stop offset="88%" stopColor="#080d18" />
          <stop offset="100%" stopColor="#000000" />
        </radialGradient>
        <linearGradient id="pc-chk-crown" x1="0" y1="0" x2="0.8" y2="1">
          <stop offset="0%" stopColor="#fff7ae" />
          <stop offset="38%" stopColor="#fde047" />
          <stop offset="72%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
      </defs>
    </svg>
  );
}

/** Quân sơn bóng: lõi radial, vành trong, rim sáng và vệt phản quang. */
function PieceSvg({ seat, king }: { seat: number; king: boolean }) {
  const red = seat === 0;
  return (
    <svg viewBox="0 0 44 44" aria-hidden="true" focusable="false" className="h-[82%] w-[82%]">
      <circle cx="22" cy="23" r="17.2" fill="rgba(0,0,0,.38)" />
      <circle cx="22" cy="20.5" r="17" fill={`url(#pc-chk-${red ? "w" : "b"})`} />
      <circle
        cx="22" cy="20.5" r="16.4" fill="none"
        stroke={red ? "#fca5a5" : "#64748b"} strokeOpacity=".7" strokeWidth="1.1"
      />
      <circle
        cx="22" cy="20.5" r="12.2" fill="none"
        stroke={red ? "#7f1d1d" : "#020617"} strokeOpacity=".72" strokeWidth="1.6"
      />
      <circle
        cx="22" cy="20.5" r="10.7" fill="none"
        stroke={red ? "#fca5a5" : "#94a3b8"} strokeOpacity=".24" strokeWidth=".8"
      />
      <ellipse cx="17.2" cy="13.3" rx="6.4" ry="3.1" fill="#fff" opacity=".24" transform="rotate(-24 17.2 13.3)" />
      {king ? (
        <g>
          <path
            d="M12.2 27.4 L13.7 14.2 L18.6 19.5 L22 12.4 L25.4 19.5 L30.3 14.2 L31.8 27.4 Z"
            fill="url(#pc-chk-crown)" stroke="#78350f" strokeWidth=".9" strokeLinejoin="round"
          />
          <path d="M13.1 24.2 H30.9 M14 27.2 H30" fill="none" stroke="#fff3a3" strokeOpacity=".8" strokeWidth="1" />
          <circle cx="22" cy="23" r="1.6" fill={red ? "#7f1d1d" : "#1e293b"} stroke="#fff7ae" strokeWidth=".55" />
        </g>
      ) : null}
    </svg>
  );
}

export function CheckersBoard({
  state,
  mySeat,
  canPlay,
  onMove,
}: {
  state: CheckersState;
  mySeat: number;
  canPlay: boolean;
  onMove: (from: number, to: number) => void;
}) {
  const pieces = useMemo(() => parseCheckersFen(state.fen), [state.fen]);
  const bySq = useMemo(() => {
    const m = new Map<number, Piece>();
    for (const p of pieces) m.set(p.sq, p);
    return m;
  }, [pieces]);

  const [sel, setSel] = useState<number | null>(null);
  const [zoom, setZoom] = useState(true);
  const targets: DraughtsMove[] = useMemo(
    () => (sel && canPlay ? checkersLegalMoves(state.fen, sel) : []),
    [sel, canPlay, state.fen],
  );
  const targetSet = new Map(targets.map((m) => [m.to, m]));

  // FLIP-lite + capture/crown snapshots: tính cùng lúc khi FEN đổi để không
  // chớp một frame. Không suy đoán hay sửa nước đi gửi lên engine.
  const [prevFen, setPrevFen] = useState(state.fen);
  const [slide, setSlide] = useState<{ from: number; to: number } | null>(null);
  const [slideBack, setSlideBack] = useState(false);
  const [captures, setCaptures] = useState<Piece[]>([]);
  const [crowning, setCrowning] = useState<Piece | null>(null);
  if (prevFen !== state.fen) {
    const previous = parseCheckersFen(prevFen);
    const actualMove = lastMove(previous, pieces);
    const currentSquares = new Set(pieces.map((p) => p.sq));
    const lost = previous.filter((p) => {
      if (currentSquares.has(p.sq)) return false;
      const before = previous.filter((q) => q.seat === p.seat).length;
      const after = pieces.filter((q) => q.seat === p.seat).length;
      return after < before;
    });
    let crowned: Piece | null = null;
    if (actualMove) {
      const source = previous.find((p) => p.sq === actualMove.from);
      const destination = pieces.find((p) => p.sq === actualMove.to);
      if (source && !source.king && destination?.king) crowned = destination;
    }
    setCaptures(lost);
    setCrowning(crowned);
    setPrevFen(state.fen);
    const mv = reducedMotion() ? null : actualMove;
    setSlide(mv);
    setSlideBack(mv !== null);
  }

  useEffect(() => {
    if (!slide) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => {
        setSlideBack(false);
        t = setTimeout(() => setSlide(null), 300);
      });
    });
    return () => {
      cancelAnimationFrame(r1);
      if (r2) cancelAnimationFrame(r2);
      if (t) clearTimeout(t);
    };
  }, [slide]);

  useEffect(() => {
    if (captures.length === 0) return;
    playSfx("hit");
    const t = setTimeout(() => setCaptures([]), 520);
    return () => clearTimeout(t);
  }, [captures]);

  useEffect(() => {
    if (!crowning) return;
    playSfx("levelup");
    const t = setTimeout(() => setCrowning(null), 660);
    return () => clearTimeout(t);
  }, [crowning]);

  const gameInfo = useMemo(() => {
    try {
      const d = new Draughts(state.fen);
      return { over: d.gameOver(), turn: d.turn() === "w" ? 0 : 1 };
    } catch {
      return { over: false, turn: 0 };
    }
  }, [state.fen]);
  const winHandled = useRef(gameInfo.over);
  useEffect(() => {
    if (!gameInfo.over) {
      winHandled.current = false;
      return;
    }
    if (!winHandled.current) {
      if (mySeat >= 0 && gameInfo.turn !== mySeat) playSfx("win");
      winHandled.current = true;
    }
  }, [gameInfo, mySeat]);

  const capturedBySq = new Map(captures.map((p) => [p.sq, p]));
  const tap = (sq: number) => {
    const t = targetSet.get(sq);
    if (sel !== null && t) {
      onMove(sel, t.to);
      setSel(null);
      return;
    }
    const p = bySq.get(sq);
    if (canPlay && p?.seat === mySeat) setSel(sel === sq ? null : sq);
    else setSel(null);
  };

  return (
    <div className="relative w-full">
      <style>{CHECKERS_FX}</style>
      <PieceDefs />
      <div className="mb-2 flex items-center justify-between gap-3">
        <span className="hidden text-[11px] font-bold tracking-wide text-amber-100/45 min-[390px]:inline">
          ĐỎ — ĐEN · ĂN HẾT QUÂN ĐỂ THẮNG
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => !z)}
          aria-label={zoom ? "Thu nhỏ bàn cờ" : "Phóng to bàn cờ"}
          className="ml-auto flex h-11 items-center gap-1 rounded-full border border-amber-200/20 bg-[#2a1b18] px-4 text-[12px] font-bold text-amber-100/80 shadow-md transition-all hover:bg-[#3a241e] active:scale-95 sm:hidden"
        >
          {zoom ? "🔍− Vừa khung" : "🔍+ Phóng to"}
        </button>
      </div>
      <div className="overflow-x-auto rounded-[22px] bg-gradient-to-br from-[#4a2c20] to-[#1d1212] p-1.5 shadow-[0_18px_45px_rgba(0,0,0,.35)]">
        <div
          className="mx-auto grid w-full max-w-[560px] grid-cols-10 overflow-hidden rounded-2xl border border-amber-200/20"
          style={{ minWidth: zoom ? 10 * 46 : undefined }}
          role="grid"
          aria-label="Bàn cờ đam"
        >
          {Array.from({ length: 100 }, (_, i) => {
            const r = Math.floor(i / 10);
            const c = i % 10;
            const dark = (r + c) % 2 === 1;
            if (!dark) return <span key={i} className="aspect-square bg-[#ead9b8]/[0.12]" />;
            const sq = r % 2 === 0 ? r * 5 + (c - 1) / 2 + 1 : r * 5 + c / 2 + 1;
            const p = bySq.get(sq);
            const captured = capturedBySq.get(sq);
            const isSel = sel === sq;
            const isTarget = targetSet.has(sq);
            const sliding =
              slide && slide.to === sq && slideBack
                ? `translate(${(sqCol(slide.from) - c) * 100}%, ${(sqRow(slide.from) - r) * 100}%)`
                : undefined;
            return (
              <button
                key={i}
                type="button"
                role="gridcell"
                onClick={() => tap(sq)}
                aria-label={`Ô ${sq}${isTarget ? ", nước đi hợp lệ" : ""}`}
                className={cn(
                  "relative flex aspect-square items-center justify-center",
                  isTarget ? "bg-emerald-500/30" : "bg-[#67462f]/65",
                  isSel && "z-10 ring-2 ring-amber-300 ring-inset",
                )}
              >
                {isTarget && !p ? (
                  <span className="relative flex h-4 w-4 items-center justify-center">
                    <span className="pc-checkers-target absolute h-3 w-3 rounded-full bg-emerald-300 shadow-[0_0_12px_#6ee7b7]" />
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-100" />
                  </span>
                ) : null}
                {captured ? (
                  <span className="pc-checkers-captured pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
                    <PieceSvg seat={captured.seat} king={captured.king} />
                  </span>
                ) : null}
                {p ? (
                  <span
                    className={cn(
                      "pc-checkers-piece relative flex h-full w-full items-center justify-center rounded-full transition-all duration-200 select-none",
                      isSel && "-translate-y-1 scale-110 drop-shadow-[0_9px_5px_rgba(0,0,0,.65)]",
                      crowning?.sq === sq && "pc-checkers-crown-flash",
                    )}
                    style={sliding ? { transform: sliding } : undefined}
                  >
                    <PieceSvg seat={p.seat} king={p.king} />
                    {crowning?.sq === sq ? (
                      <span className="pointer-events-none absolute inset-[8%] rounded-full border-2 border-amber-300/80 shadow-[0_0_18px_#fbbf24]" />
                    ) : null}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
