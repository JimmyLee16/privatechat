"use client";
// ChessBoard — cờ vua 2P: SVG hand-drawn, tap chọn → legal dots → tap đích.
// Props giữ nguyên contract GameScreen. Animation suy ra từ prev/current state,
// nên nước local lẫn realtime của đối thủ đều slide và phát SFX giống nhau.

import { cn } from "@/lib/utils/cn";
import { playSfx } from "@/components/games/fx";
import {
  isInCheck,
  legalMoves,
  type ChessPromotion,
  type ChessState,
} from "@/lib/games/engines/chess";
import { useEffect, useState, type CSSProperties } from "react";
import { pieceSvg } from "./chess-pieces";
import { CHESS_THEMES, type ChessTheme } from "./chess-themes";

const FILES = "abcdefgh";
const PROMOTIONS: readonly ChessPromotion[] = ["q", "r", "b", "n"];
const PIECE_NAMES: Record<string, string> = {
  k: "vua",
  q: "hậu",
  r: "xe",
  b: "tượng",
  n: "mã",
  p: "tốt",
};

const squareName = (sq: number) =>
  `${FILES[sq % 8]}${8 - Math.floor(sq / 8)}`;
const seatOf = (piece: string | null): 0 | 1 | null =>
  piece ? (piece === piece.toUpperCase() ? 0 : 1) : null;

interface Slide {
  from: number;
  to: number;
}

interface MoveAnimation {
  id: string;
  slides: Slide[];
  capture: { piece: string; square: number } | null;
  special: boolean;
  check: boolean;
}

/** Pure state diff — không animate khi vừa load/re-sync cùng một vị trí. */
function moveAnimation(
  previous: ChessState,
  current: ChessState,
): MoveAnimation | null {
  const move = current.lastMove;
  if (!move || previous.board === current.board) return null;
  if (
    previous.lastMove?.from === move.from &&
    previous.lastMove?.to === move.to &&
    previous.history.length === current.history.length
  ) {
    return null;
  }

  const movedPiece = previous.board[move.from];
  const seat = seatOf(movedPiece);
  if (!movedPiece || seat === null) return null;
  const type = movedPiece.toLowerCase();
  const slides: Slide[] = [{ from: move.from, to: move.to }];

  const target = previous.board[move.to];
  let capture: MoveAnimation["capture"] = null;
  if (target && seatOf(target) !== seat) {
    capture = { piece: target, square: move.to };
  } else if (
    type === "p" &&
    !target &&
    move.from % 8 !== move.to % 8
  ) {
    // En-passant: quân bị ăn nằm sau ô đích, không phải trên ô đích.
    const captureSquare = move.to + (seat === 0 ? 8 : -8);
    const capturedPawn = previous.board[captureSquare];
    if (capturedPawn) capture = { piece: capturedPawn, square: captureSquare };
  }

  const castling = type === "k" && Math.abs(move.to - move.from) === 2;
  if (castling) {
    const rookFrom = move.to > move.from ? move.from + 3 : move.from - 4;
    const rookTo = move.to > move.from ? move.to - 1 : move.to + 1;
    if (previous.board[rookFrom]?.toLowerCase() === "r") {
      slides.push({ from: rookFrom, to: rookTo });
    }
  }
  const promotion =
    type === "p" && Math.floor(move.to / 8) === (seat === 0 ? 0 : 7);

  return {
    id: `${current.history.length}-${current.fullmove}-${move.from}-${move.to}`,
    slides,
    capture,
    special: castling || promotion,
    check: isInCheck(current, current.turn),
  };
}

function PieceArt({
  piece,
  theme,
  idPrefix,
  className,
  style,
}: {
  piece: string;
  theme: ChessTheme;
  idPrefix: string;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none relative flex select-none items-center justify-center [&>svg]:block [&>svg]:h-full [&>svg]:w-full",
        className,
      )}
      style={style}
      dangerouslySetInnerHTML={{ __html: pieceSvg(piece, theme, idPrefix) }}
    />
  );
}

function CapturedTray({
  pieces,
  label,
  idPrefix,
  theme,
}: {
  pieces: string[];
  label: string;
  idPrefix: string;
  theme: ChessTheme;
}) {
  return (
    <div className="flex min-h-8 flex-wrap items-center justify-center gap-x-1 gap-y-0.5 py-0.5">
      <span
        className="mr-1 text-[10px] font-bold"
        style={{ color: CHESS_THEMES[theme].trayLabel }}
      >
        {label}
      </span>
      {pieces.length === 0 ? (
        <span className="text-xs text-foreground/25">—</span>
      ) : (
        pieces.map((piece, i) => (
          <PieceArt
            key={`${i}-${piece}`}
            piece={piece}
            theme={theme}
            idPrefix={`${idPrefix}-${i}`}
            className="h-6 w-6 opacity-85"
          />
        ))
      )}
    </div>
  );
}

function slideStyle(slide: Slide | undefined): CSSProperties | undefined {
  if (!slide) return undefined;
  const dx = (slide.from % 8) - (slide.to % 8);
  const dy = Math.floor(slide.from / 8) - Math.floor(slide.to / 8);
  return {
    "--chess-from-x": `${dx * 100}%`,
    "--chess-from-y": `${dy * 100}%`,
  } as CSSProperties;
}

export function ChessBoard({
  state,
  mySeat,
  canPlay,
  onMove,
}: {
  state: ChessState;
  mySeat: number;
  canPlay: boolean;
  onMove: (from: number, to: number, promotion?: ChessPromotion) => void;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const [theme, setTheme] = useState<ChessTheme>("classic");
  const [pendingPromotion, setPendingPromotion] = useState<{
    from: number;
    to: number;
  } | null>(null);
  const [previousState, setPreviousState] = useState(state);
  const [animation, setAnimation] = useState<MoveAnimation | null>(null);

  // React adjust-during-render: tính slide trước commit để không flash ô đích.
  if (previousState !== state) {
    setPreviousState(state);
    setAnimation(moveAnimation(previousState, state));
  }

  useEffect(() => {
    if (!animation) return;
    if (animation.capture) playSfx("hit");
    if (animation.special) playSfx("levelup");
    else if (!animation.capture) playSfx("tap");
    if (animation.check) playSfx("notify");

    const timer = window.setTimeout(() => {
      setAnimation((current) =>
        current?.id === animation.id ? null : current,
      );
    }, 340);
    return () => window.clearTimeout(timer);
  }, [animation]);

  const targets = new Set(
    selected !== null && canPlay ? legalMoves(state, selected) : [],
  );
  const checkSeat = state.turn;
  const kingSq = state.board.indexOf(checkSeat === 0 ? "K" : "k");
  const showCheck = isInCheck(state, checkSeat);
  const palette = CHESS_THEMES[theme];

  const tap = (sq: number) => {
    if (!canPlay || pendingPromotion) return;
    if (selected !== null && targets.has(sq)) {
      const piece = state.board[selected];
      const isPromotion =
        piece?.toLowerCase() === "p" &&
        Math.floor(sq / 8) === (seatOf(piece) === 0 ? 0 : 7);
      if (isPromotion) setPendingPromotion({ from: selected, to: sq });
      else onMove(selected, sq);
      setSelected(null);
      return;
    }
    const piece = state.board[sq];
    if (piece && seatOf(piece) === mySeat && state.turn === mySeat) {
      setSelected(selected === sq ? null : sq);
    } else {
      setSelected(null);
    }
  };

  return (
    <div
      className="relative mx-auto w-full max-w-[560px]"
      data-chess-board
      data-chess-theme={theme}
    >
      <div className="mb-1 flex min-h-11 items-center justify-between gap-2">
        <span
          className={cn(
            "text-[11px] font-black tracking-[0.18em] uppercase",
            showCheck ? "text-rose-400" : "text-foreground/45",
          )}
          aria-live="polite"
        >
          {showCheck ? "Chiếu!" : "Cờ vua"}
        </span>
        <div
          className="flex rounded-full border border-line bg-surface-2 p-0.5"
          aria-label="Màu bàn cờ"
        >
          {(["classic", "neon"] as const).map((choice) => (
            <button
              key={choice}
              type="button"
              aria-pressed={theme === choice}
              aria-label={`Dùng giao diện ${CHESS_THEMES[choice].label}`}
              onClick={() => setTheme(choice)}
              className={cn(
                "h-11 rounded-full px-3.5 text-[11px] font-extrabold transition-colors active:scale-95",
                theme === choice
                  ? choice === "neon"
                    ? "bg-slate-950 text-cyan-300 shadow-[0_0_12px_rgba(34,211,238,.2)]"
                    : "bg-[#e2c89f] text-[#513622] shadow-sm"
                  : "text-foreground/50 hover:text-foreground",
              )}
            >
              {CHESS_THEMES[choice].label}
            </button>
          ))}
        </div>
      </div>

      <CapturedTray
        pieces={state.captured[1]}
        label="Đen đã mất"
        idPrefix="captured-black"
        theme={theme}
      />

      {/* min-width 352px = 8 ô × 44px; màn hẹp cuộn ngang thay vì ô nhỏ. */}
      <div className="my-1 overflow-x-auto overscroll-x-contain rounded-2xl">
        <div
          className="grid w-full min-w-[352px] grid-cols-8 overflow-hidden rounded-2xl border-2"
          style={{ borderColor: palette.frame, boxShadow: palette.boardShadow }}
          role="grid"
          aria-label="Bàn cờ vua"
          aria-rowcount={8}
          aria-colcount={8}
        >
          {state.board.map((piece, sq) => {
            const row = Math.floor(sq / 8);
            const col = sq % 8;
            const dark = (row + col) % 2 === 1;
            const isTarget = targets.has(sq);
            const isSelected = selected === sq;
            const isLastFrom = state.lastMove?.from === sq;
            const isLastTo = state.lastMove?.to === sq;
            const isCheckedKing = showCheck && sq === kingSq;
            const slide = animation?.slides.find((item) => item.to === sq);
            const captured =
              animation?.capture?.square === sq ? animation.capture : null;
            const pieceName = piece
              ? `${PIECE_NAMES[piece.toLowerCase()]} ${seatOf(piece) === 0 ? "trắng" : "đen"}`
              : "trống";

            return (
              <button
                key={sq}
                type="button"
                role="gridcell"
                aria-label={`Ô ${squareName(sq)}, ${pieceName}${isTarget ? ", nước đi hợp lệ" : ""}`}
                disabled={!canPlay || pendingPromotion !== null}
                onClick={() => tap(sq)}
                className="relative flex aspect-square min-h-11 min-w-11 touch-manipulation items-center justify-center transition-[filter,transform] duration-150 hover:brightness-110 focus-visible:z-40 focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-cyan-300 active:scale-[0.97] disabled:cursor-default disabled:active:scale-100"
                style={{ background: dark ? palette.darkSquare : palette.lightSquare }}
              >
                {isLastFrom || isLastTo ? (
                  <span
                    className="pointer-events-none absolute inset-0"
                    style={{
                      backgroundColor: isLastTo
                        ? palette.lastTo
                        : palette.lastFrom,
                    }}
                  />
                ) : null}
                {isSelected ? (
                  <span
                    className="pointer-events-none absolute inset-0"
                    style={{
                      backgroundColor: palette.selected,
                      boxShadow: `inset 0 0 0 3px ${palette.selectedRing}`,
                    }}
                  />
                ) : null}

                {captured && animation ? (
                  <PieceArt
                    key={`capture-${animation.id}`}
                    piece={captured.piece}
                    theme={theme}
                    idPrefix={`capture-${animation.id}`}
                    className="pc-chess-capture absolute z-[5] h-[88%] w-[88%]"
                  />
                ) : null}

                {piece ? (
                  <PieceArt
                    key={
                      slide && animation
                        ? `${animation.id}-${slide.from}-${slide.to}`
                        : piece
                    }
                    piece={piece}
                    theme={theme}
                    idPrefix={`square-${sq}-${piece}`}
                    className={cn(
                      "h-[92%] w-[92%]",
                      slide ? "pc-chess-slide z-20" : "z-10",
                      isSelected && "scale-110 -translate-y-0.5",
                    )}
                    style={slideStyle(slide)}
                  />
                ) : null}

                {isTarget && !piece ? (
                  <span
                    className="pointer-events-none absolute z-20 h-[22%] w-[22%] rounded-full opacity-85"
                    style={{
                      backgroundColor: palette.legalDot,
                      boxShadow: `0 0 8px ${palette.legalDot}`,
                    }}
                  />
                ) : null}
                {isTarget && piece ? (
                  <span
                    className="pointer-events-none absolute inset-[4px] z-30 rounded-[18%] border-[3px]"
                    style={{ borderColor: palette.legalRing }}
                  />
                ) : null}
                {isCheckedKing ? (
                  <span className="pc-chess-check-ring pointer-events-none absolute inset-[3px] z-30 rounded-[22%] border-[3px] border-rose-500" />
                ) : null}

                {col === 0 ? (
                  <span
                    className="pointer-events-none absolute top-0.5 left-1 z-30 text-[9px] font-black opacity-70"
                    style={{
                      color: dark
                        ? palette.coordinateOnDark
                        : palette.coordinateOnLight,
                    }}
                  >
                    {8 - row}
                  </span>
                ) : null}
                {row === 7 ? (
                  <span
                    className="pointer-events-none absolute right-1 bottom-0.5 z-30 text-[9px] font-black uppercase opacity-70"
                    style={{
                      color: dark
                        ? palette.coordinateOnDark
                        : palette.coordinateOnLight,
                    }}
                  >
                    {FILES[col]}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <CapturedTray
        pieces={state.captured[0]}
        label="Trắng đã mất"
        idPrefix="captured-white"
        theme={theme}
      />

      {pendingPromotion ? (
        <div
          className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 rounded-2xl bg-[#100e18]/90 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label="Chọn quân phong cấp"
        >
          <p className="text-[15px] font-extrabold text-white">Phong cấp thành?</p>
          <div className="flex flex-wrap justify-center gap-2.5">
            {PROMOTIONS.map((promotion) => {
              const piece = mySeat === 0 ? promotion.toUpperCase() : promotion;
              return (
                <button
                  key={promotion}
                  type="button"
                  aria-label={`Phong cấp ${PIECE_NAMES[promotion]}`}
                  onClick={() => {
                    onMove(pendingPromotion.from, pendingPromotion.to, promotion);
                    setPendingPromotion(null);
                  }}
                  className="flex h-16 w-16 items-center justify-center rounded-2xl border border-white/15 bg-white/10 p-1.5 shadow-lg transition-all hover:border-cyan-300/70 hover:bg-white/15 active:scale-95"
                >
                  <PieceArt
                    piece={piece}
                    theme={theme}
                    idPrefix={`promotion-${promotion}`}
                    className="h-full w-full"
                  />
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setPendingPromotion(null)}
            className="min-h-11 rounded-full px-5 text-[12px] font-bold text-white/65 transition-colors hover:text-white"
          >
            Huỷ
          </button>
        </div>
      ) : null}

      <style>{`
        @keyframes pc-chess-slide {
          from { transform: translate(var(--chess-from-x), var(--chess-from-y)) scale(1.04); }
          to { transform: translate(0, 0) scale(1); }
        }
        @keyframes pc-chess-capture {
          0% { opacity: .95; transform: scale(1); }
          55% { opacity: .7; transform: scale(.82) rotate(-5deg); }
          100% { opacity: 0; transform: scale(.35) rotate(10deg); }
        }
        @keyframes pc-chess-check {
          0%, 100% { opacity: .65; box-shadow: inset 0 0 0 0 rgba(244,63,94,.18), 0 0 0 0 rgba(244,63,94,.12); }
          50% { opacity: 1; box-shadow: inset 0 0 14px 2px rgba(244,63,94,.42), 0 0 12px 2px rgba(244,63,94,.3); }
        }
        [data-chess-board] .pc-chess-slide {
          animation: pc-chess-slide 180ms cubic-bezier(.22, .8, .3, 1) both;
          will-change: transform;
        }
        [data-chess-board] .pc-chess-capture {
          animation: pc-chess-capture 230ms ease-out both;
        }
        [data-chess-board] .pc-chess-check-ring {
          animation: pc-chess-check 900ms ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          [data-chess-board] .pc-chess-slide,
          [data-chess-board] .pc-chess-capture { animation-duration: 1ms; }
          [data-chess-board] .pc-chess-check-ring { animation: none; }
        }
      `}</style>
    </div>
  );
}
