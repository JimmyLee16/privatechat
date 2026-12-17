// slide15.ts — Trượt ô số: pure logic, immutable và JSON-serializable.
// Xáo bằng các nước hợp lệ từ board solved nên mọi kích thước đều giải được.

import type { LevelDef } from "../levels/types";
import { mulberry32 } from "../seed";

export const SLIDE15_SIZE = 4;
export const SLIDE15_SHUFFLE_MOVES = 200;

export type Slide15LevelDef = Pick<LevelDef, "params">;

export interface Slide15State {
  /** Các ô theo thứ tự đọc; 0 là ô trống. */
  board: number[];
  moves: number;
  /** performance.now() tại nước hợp lệ đầu tiên; null khi chưa chơi. */
  startedAt: number | null;
  /** Thởi gian đã chơi, tính bằng ms. */
  elapsed: number;
  over: boolean;
}

function boardSize(board: readonly number[]): number {
  const size = Math.sqrt(board.length);
  return Number.isInteger(size) && size >= 2 ? size : SLIDE15_SIZE;
}

export function isSlide15Solved(board: readonly number[]): boolean {
  const size = Math.sqrt(board.length);
  return (
    Number.isInteger(size) &&
    size >= 2 &&
    board.every((value, index) => value === (index + 1) % board.length)
  );
}

function adjacentIndices(blank: number, size = SLIDE15_SIZE): number[] {
  const row = Math.floor(blank / size);
  const col = blank % size;
  const cells: number[] = [];
  if (row > 0) cells.push(blank - size);
  if (col > 0) cells.push(blank - 1);
  if (col < size - 1) cells.push(blank + 1);
  if (row < size - 1) cells.push(blank + size);
  return cells;
}

function canMove(board: readonly number[], idx: number, blank: number): boolean {
  if (!Number.isInteger(idx) || idx < 0 || idx >= board.length || idx === blank)
    return false;
  return adjacentIndices(blank, boardSize(board)).includes(idx);
}

function levelSize(value: number | string | boolean | undefined): number {
  return value === 3 || value === 4 || value === 5 ? value : SLIDE15_SIZE;
}

function levelShuffleMoves(
  value: number | string | boolean | undefined,
): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : SLIDE15_SHUFFLE_MOVES;
}

/** Seed UTC theo ngày: cùng ngày cho cùng bàn daily trên mọi thiết bị. */
export function dailySlide15Seed(date = new Date()): number {
  return Number(date.toISOString().slice(0, 10).replace(/-/g, ""));
}

/** Tạo board bằng các swap hợp lệ; không truyền def giữ nguyên legacy 4×4/200. */
export function newSlide15(
  seed: number,
  def?: Slide15LevelDef,
): Slide15State {
  const rnd = mulberry32(seed);
  const size = levelSize(def?.params?.size);
  const shuffleMoves = levelShuffleMoves(def?.params?.shuffleMoves);
  const cellCount = size * size;
  const board = Array.from(
    { length: cellCount },
    (_, index) => (index + 1) % cellCount,
  );
  let blank = cellCount - 1;

  for (let step = 0; step < shuffleMoves; step += 1) {
    let choices = adjacentIndices(blank, size);
    if (step === shuffleMoves - 1) {
      // Nước cuối không được trả board về trạng thái đã giải.
      const unsolvedChoices = choices.filter((idx) => {
        const candidate = [...board];
        [candidate[blank], candidate[idx]] = [candidate[idx], candidate[blank]];
        return !isSlide15Solved(candidate);
      });
      if (unsolvedChoices.length > 0) choices = unsolvedChoices;
    }
    const idx = choices[Math.floor(rnd() * choices.length)]!;
    [board[blank], board[idx]] = [board[idx], board[blank]];
    blank = idx;
  }

  return { board, moves: 0, startedAt: null, elapsed: 0, over: false };
}

/** Swap ô idx vào ô trống khi hai ô kề nhau; input không hợp lệ là no-op. */
export function moveCell(
  state: Slide15State,
  idx: number,
  now: number,
): Slide15State {
  if (state.over) return state;
  const blank = state.board.indexOf(0);
  if (!canMove(state.board, idx, blank)) return state;

  const board = [...state.board];
  [board[blank], board[idx]] = [board[idx], board[blank]];
  return {
    ...state,
    board,
    moves: state.moves + 1,
    startedAt: state.startedAt ?? now,
    over: isSlide15Solved(board),
  };
}

export function tickSlide15(state: Slide15State, now: number): Slide15State {
  const elapsed =
    state.startedAt === null ? 0 : Math.max(0, now - state.startedAt);
  return elapsed === state.elapsed ? state : { ...state, elapsed };
}

/** Ít nước và giải nhanh cho điểm cao hơn: mỗi 2 giây tương đương 1 nước. */
export function slide15Score(
  state: Pick<Slide15State, "moves" | "elapsed">,
): number {
  return Math.max(
    1,
    Math.round(8000 / (state.moves + state.elapsed / 1000 / 2)),
  );
}
