// chess.ts — cờ vua 2P, engine thuần TS (không phụ thuộc thư viện ngoài).
// Ô 0 = a8 … 7 = h8, 56 = a1 … 63 = h1. seat0 = Trắng, seat1 = Đen.
// State JSON-serializable; apply() tạo state mới để replay deterministic.

import type {
  EngineCtx,
  EngineMove,
  GameEngine,
  GameOutcome,
} from "../types";

export type ChessPromotion = "q" | "r" | "b" | "n";

export interface ChessState {
  /** Trắng = PNBRQK, Đen = pnbrqk; null = ô trống. */
  board: (string | null)[];
  turn: 0 | 1;
  castling: { K: boolean; Q: boolean; k: boolean; q: boolean };
  /** Ô đích en-passant ngay sau double-step, không phải ô quân bị ăn. */
  epSquare: number | null;
  halfmoveClock: number;
  fullmove: number;
  /** compactState sau mỗi ply, gồm vị trí khởi đầu — phục vụ threefold. */
  history: string[];
  /** Quân BỊ ĂN theo màu: [quân Trắng đã mất, quân Đen đã mất]. */
  captured: [string[], string[]];
  done: boolean;
  /** Nước gần nhất để board highlight; null ở vị trí khởi đầu. */
  lastMove: { from: number; to: number } | null;
}

interface ChessMove {
  from: number;
  to: number;
}

interface Terminal {
  winnerSeat: number | null;
  result: "win" | "draw";
}

const PROMOTIONS: readonly ChessPromotion[] = ["q", "r", "b", "n"];
const KNIGHT_STEPS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
] as const;
const KING_STEPS = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1],
  [0, 1], [1, -1], [1, 0], [1, 1],
] as const;
const ROOK_RAYS = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;
const BISHOP_RAYS = [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const;

const rowOf = (sq: number) => Math.floor(sq / 8);
const colOf = (sq: number) => sq % 8;
const indexOf = (row: number, col: number) => row * 8 + col;
const onBoard = (row: number, col: number) =>
  row >= 0 && row < 8 && col >= 0 && col < 8;
const pawnDirection = (seat: number) => (seat === 0 ? -1 : 1);

function squareName(sq: number): string {
  return `${"abcdefgh"[colOf(sq)]}${8 - rowOf(sq)}`;
}

function seatOfPiece(piece: string | null): 0 | 1 | null {
  if (!piece) return null;
  return piece === piece.toUpperCase() ? 0 : 1;
}

/** Vị trí tương đương FEN rút gọn: bàn + lượt + quyền castle + ep. */
export function compactState(s: ChessState): string {
  const board = s.board.map((piece) => piece ?? ".").join("");
  const rights = (["K", "Q", "k", "q"] as const)
    .filter((key) => s.castling[key])
    .join("") || "-";
  const ep = s.epSquare === null ? "-" : squareName(s.epSquare);
  return `${board}|${s.turn}|${rights}|${ep}`;
}

/** Attack map riêng, không dùng legalMoves nên tránh đệ quy castle/check. */
function isSquareAttacked(
  board: (string | null)[],
  square: number,
  bySeat: number,
): boolean {
  const row = rowOf(square);
  const col = colOf(square);
  const pawn = bySeat === 0 ? "P" : "p";
  const pawnRow = row - pawnDirection(bySeat);
  for (const dc of [-1, 1]) {
    const pawnCol = col + dc;
    if (onBoard(pawnRow, pawnCol) && board[indexOf(pawnRow, pawnCol)] === pawn)
      return true;
  }

  const knight = bySeat === 0 ? "N" : "n";
  for (const [dr, dc] of KNIGHT_STEPS) {
    const r = row + dr;
    const c = col + dc;
    if (onBoard(r, c) && board[indexOf(r, c)] === knight) return true;
  }

  const king = bySeat === 0 ? "K" : "k";
  for (const [dr, dc] of KING_STEPS) {
    const r = row + dr;
    const c = col + dc;
    if (onBoard(r, c) && board[indexOf(r, c)] === king) return true;
  }

  const rays: Array<{
    directions: readonly (readonly [number, number])[];
    pieces: string;
  }> = [
    { directions: ROOK_RAYS, pieces: bySeat === 0 ? "RQ" : "rq" },
    { directions: BISHOP_RAYS, pieces: bySeat === 0 ? "BQ" : "bq" },
  ];
  for (const { directions, pieces } of rays) {
    for (const [dr, dc] of directions) {
      let r = row + dr;
      let c = col + dc;
      while (onBoard(r, c)) {
        const piece = board[indexOf(r, c)];
        if (piece) {
          if (seatOfPiece(piece) === bySeat && pieces.includes(piece)) return true;
          break;
        }
        r += dr;
        c += dc;
      }
    }
  }
  return false;
}

export function isInCheck(state: ChessState, seat: number): boolean {
  const king = state.board.indexOf(seat === 0 ? "K" : "k");
  return king >= 0 && isSquareAttacked(state.board, king, 1 - seat);
}

function castlingMoves(state: ChessState, from: number): ChessMove[] {
  const seat = state.turn;
  const home = seat === 0 ? 60 : 4;
  if (from !== home || isInCheck(state, seat)) return [];

  const king = seat === 0 ? "K" : "k";
  const rook = seat === 0 ? "R" : "r";
  if (state.board[from] !== king) return [];

  const specs = [
    {
      right: seat === 0 ? "K" as const : "k" as const,
      rookFrom: home + 3,
      empty: [home + 1, home + 2],
      through: home + 1,
      to: home + 2,
    },
    {
      right: seat === 0 ? "Q" as const : "q" as const,
      rookFrom: home - 4,
      empty: [home - 1, home - 2, home - 3],
      through: home - 1,
      to: home - 2,
    },
  ];
  const moves: ChessMove[] = [];
  for (const spec of specs) {
    if (!state.castling[spec.right] || state.board[spec.rookFrom] !== rook)
      continue;
    if (spec.empty.some((sq) => state.board[sq] !== null)) continue;

    // Vua phải an toàn cả ở ô đi QUA; bỏ vua khỏi ô gốc để lộ attack map.
    const transit = state.board.slice();
    transit[from] = null;
    transit[spec.through] = king;
    if (isSquareAttacked(transit, spec.through, 1 - seat)) continue;

    // Ô đích được kiểm lại sau khi dựng đủ nước castle trong generateLegal.
    moves.push({ from, to: spec.to });
  }
  return moves;
}

/** Nước pseudo-legal của đúng bên state.turn, chưa lọc tự chiếu. */
function pseudoMoves(state: ChessState, from: number): ChessMove[] {
  if (!Number.isInteger(from) || from < 0 || from >= 64) return [];
  const piece = state.board[from];
  const seat = seatOfPiece(piece);
  if (!piece || seat !== state.turn) return [];

  const row = rowOf(from);
  const col = colOf(from);
  const type = piece.toLowerCase();
  const moves: ChessMove[] = [];
  const addStep = (r: number, c: number) => {
    if (!onBoard(r, c)) return;
    const to = indexOf(r, c);
    const target = state.board[to];
    // Vua không bao giờ là quân bị ăn; thắng bằng checkmate.
    if (target?.toLowerCase() === "k" || seatOfPiece(target) === seat) return;
    moves.push({ from, to });
  };

  if (type === "p") {
    const dir = pawnDirection(seat);
    const oneRow = row + dir;
    if (onBoard(oneRow, col) && state.board[indexOf(oneRow, col)] === null) {
      moves.push({ from, to: indexOf(oneRow, col) });
      const startRow = seat === 0 ? 6 : 1;
      const twoRow = row + dir * 2;
      if (startRow === row && state.board[indexOf(twoRow, col)] === null)
        moves.push({ from, to: indexOf(twoRow, col) });
    }
    for (const dc of [-1, 1]) {
      const r = row + dir;
      const c = col + dc;
      if (!onBoard(r, c)) continue;
      const to = indexOf(r, c);
      const target = state.board[to];
      if (target && seatOfPiece(target) !== seat && target.toLowerCase() !== "k")
        moves.push({ from, to });
      if (to === state.epSquare && target === null) {
        const capturedSq = to - dir * 8;
        const capturedPawn = state.board[capturedSq];
        if (capturedPawn === (seat === 0 ? "p" : "P"))
          moves.push({ from, to });
      }
    }
    return moves;
  }

  if (type === "n") {
    for (const [dr, dc] of KNIGHT_STEPS) addStep(row + dr, col + dc);
    return moves;
  }

  if (type === "b" || type === "r" || type === "q") {
    const rays = type === "b" ? BISHOP_RAYS : type === "r" ? ROOK_RAYS : [...ROOK_RAYS, ...BISHOP_RAYS];
    for (const [dr, dc] of rays) {
      let r = row + dr;
      let c = col + dc;
      while (onBoard(r, c)) {
        const to = indexOf(r, c);
        const target = state.board[to];
        if (!target) {
          moves.push({ from, to });
        } else {
          if (seatOfPiece(target) !== seat && target.toLowerCase() !== "k")
            moves.push({ from, to });
          break;
        }
        r += dr;
        c += dc;
      }
    }
    return moves;
  }

  if (type === "k") {
    for (const [dr, dc] of KING_STEPS) addStep(row + dr, col + dc);
    moves.push(...castlingMoves(state, from));
  }
  return moves;
}

/** Dựng nước đã biết pseudo-legal; recordHistory=false cho mô phỏng check. */
function advance(
  state: ChessState,
  from: number,
  to: number,
  promotion: ChessPromotion,
  recordHistory: boolean,
): ChessState {
  const board = state.board.slice();
  const piece = board[from] as string;
  const seat = state.turn;
  const dir = pawnDirection(seat);
  const target = board[to];
  const type = piece.toLowerCase();
  const enPassant =
    type === "p" && to === state.epSquare && colOf(from) !== colOf(to) && !target;
  const captureSq = enPassant ? to - dir * 8 : to;
  const capturedPiece = enPassant ? board[captureSq] : target;

  board[from] = null;
  if (enPassant) board[captureSq] = null;

  const castling = type === "k" && Math.abs(to - from) === 2;
  if (castling) {
    const rookFrom = to > from ? from + 3 : from - 4;
    const rookTo = to > from ? to - 1 : to + 1;
    board[rookTo] = board[rookFrom];
    board[rookFrom] = null;
  }

  const reachesLastRank = type === "p" && rowOf(to) === (seat === 0 ? 0 : 7);
  board[to] = reachesLastRank
    ? seat === 0 ? promotion.toUpperCase() : promotion
    : piece;

  const rights = { ...state.castling };
  if (piece === "K") rights.K = rights.Q = false;
  if (piece === "k") rights.k = rights.q = false;
  if (piece === "R" && from === 63) rights.K = false;
  if (piece === "R" && from === 56) rights.Q = false;
  if (piece === "r" && from === 7) rights.k = false;
  if (piece === "r" && from === 0) rights.q = false;
  if (capturedPiece === "R" && captureSq === 63) rights.K = false;
  if (capturedPiece === "R" && captureSq === 56) rights.Q = false;
  if (capturedPiece === "r" && captureSq === 7) rights.k = false;
  if (capturedPiece === "r" && captureSq === 0) rights.q = false;

  const captured: [string[], string[]] = [
    state.captured[0].slice(),
    state.captured[1].slice(),
  ];
  const victimSeat = seatOfPiece(capturedPiece);
  if (capturedPiece && victimSeat !== null) captured[victimSeat].push(capturedPiece);

  const next: ChessState = {
    board,
    turn: (1 - state.turn) as 0 | 1,
    castling: rights,
    epSquare: type === "p" && Math.abs(to - from) === 16 ? (from + to) / 2 : null,
    halfmoveClock: type === "p" || capturedPiece ? 0 : state.halfmoveClock + 1,
    fullmove: state.fullmove + (state.turn === 1 ? 1 : 0),
    history: state.history,
    captured,
    done: false,
    lastMove: { from, to },
  };
  if (recordHistory) next.history = [...state.history, compactState(next)];
  return next;
}

function generateLegal(state: ChessState, from: number): ChessMove[] {
  const seat = state.turn;
  return pseudoMoves(state, from).filter(({ to }) => {
    const next = advance(state, from, to, "q", false);
    return !isInCheck(next, seat);
  });
}

/** Đích hợp lệ từ một ô của bên đang tới lượt (đã lọc tự chiếu). */
export function legalMoves(state: ChessState, from: number): number[] {
  return generateLegal(state, from).map((move) => move.to);
}

function hasLegalMove(state: ChessState): boolean {
  for (let from = 0; from < 64; from++) {
    if (seatOfPiece(state.board[from]) === state.turn && generateLegal(state, from).length > 0)
      return true;
  }
  return false;
}

function insufficientMaterial(state: ChessState): boolean {
  const remaining = state.board
    .map((piece, square) => ({ piece, square }))
    .filter((entry): entry is { piece: string; square: number } => entry.piece !== null);
  const nonKings = remaining.filter(({ piece }) => piece.toLowerCase() !== "k");
  if (nonKings.length === 0) return true;
  if (nonKings.some(({ piece }) => ["p", "r", "q"].includes(piece.toLowerCase())))
    return false;
  if (nonKings.length === 1) return true; // K+B hoặc K+N vs K

  // Chỉ đúng K+B vs K+B, hai tượng cùng màu ô (không phải 2 tượng cùng bên).
  const white = nonKings.filter(({ piece }) => seatOfPiece(piece) === 0);
  const black = nonKings.filter(({ piece }) => seatOfPiece(piece) === 1);
  if (white.length !== 1 || black.length !== 1) return false;
  if (white[0].piece.toLowerCase() !== "b" || black[0].piece.toLowerCase() !== "b")
    return false;
  const bishopColor = (sq: number) => (rowOf(sq) + colOf(sq)) % 2;
  return bishopColor(white[0].square) === bishopColor(black[0].square);
}

function terminal(state: ChessState): Terminal | null {
  if (!hasLegalMove(state)) {
    if (isInCheck(state, state.turn))
      return { winnerSeat: 1 - state.turn, result: "win" };
    return { winnerSeat: null, result: "draw" }; // stalemate
  }
  if (state.halfmoveClock >= 100 || insufficientMaterial(state))
    return { winnerSeat: null, result: "draw" };
  const current = compactState(state);
  const repetitions = state.history.reduce(
    (count, position) => count + (position === current ? 1 : 0),
    0,
  );
  return repetitions >= 3 ? { winnerSeat: null, result: "draw" } : null;
}

export function chessEngine(): GameEngine<ChessState> {
  return {
    init(): ChessState {
      const board = new Array<string | null>(64).fill(null);
      const backRank = ["r", "n", "b", "q", "k", "b", "n", "r"];
      for (let col = 0; col < 8; col++) {
        board[col] = backRank[col];
        board[8 + col] = "p";
        board[48 + col] = "P";
        board[56 + col] = backRank[col].toUpperCase();
      }
      const state: ChessState = {
        board,
        turn: 0,
        castling: { K: true, Q: true, k: true, q: true },
        epSquare: null,
        halfmoveClock: 0,
        fullmove: 1,
        history: [],
        captured: [[], []],
        done: false,
        lastMove: null,
      };
      state.history = [compactState(state)];
      return state;
    },

    apply(state, move: EngineMove, ctx: EngineCtx): ChessState {
      if (move.kind !== "move") return state;
      if (state.done) throw new Error("ván đã kết thúc");
      const seat = ctx.players.indexOf(move.player_id);
      if (seat !== state.turn) throw new Error("chưa tới lượt");

      const p = move.payload as {
        from?: number;
        to?: number;
        promotion?: ChessPromotion;
      };
      if (
        typeof p.from !== "number" || !Number.isInteger(p.from) ||
        typeof p.to !== "number" || !Number.isInteger(p.to) ||
        !generateLegal(state, p.from).some((candidate) => candidate.to === p.to)
      )
        throw new Error("nước đi không hợp lệ");

      const piece = state.board[p.from] as string;
      const isPromotion =
        piece.toLowerCase() === "p" && rowOf(p.to) === (seat === 0 ? 0 : 7);
      if (p.promotion !== undefined && (!isPromotion || !PROMOTIONS.includes(p.promotion)))
        throw new Error("nước đi không hợp lệ");
      const promotion = isPromotion ? p.promotion ?? "q" : "q";

      const next = advance(state, p.from, p.to, promotion, true);
      next.done = terminal(next) !== null;
      return next;
    },

    outcome(state, ctx): GameOutcome | null {
      const end = terminal(state);
      if (!end) return null;
      return {
        winner_id: end.winnerSeat === null ? null : ctx.players[end.winnerSeat] ?? null,
        result: end.result,
      };
    },

    turnSeat(state): number | null {
      return state.done ? null : state.turn;
    },
  };
}
