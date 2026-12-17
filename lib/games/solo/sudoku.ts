// sudoku.ts — generator + solver thuần TS, seeded deterministic.
//
// generateSolved: backtracking + ứng viên xáo theo seed → lời giải đầy đủ.
// dig: gỡ ô, sau mỗi lần gỡ kiểm nghiệm duy nhất (countSolutions cap 2 —
// tìm thấy 2 nghiệm là đủ kết luận không unique). Độ khó = số ô gỡ.
// Score leaderboard: diff*10000 - elapsedSec (≥1) — khó hơn & nhanh hơn = cao.

import { mulberry32, shuffled } from "../seed";

export type SudokuDifficulty = "easy" | "medium" | "hard";
export const SUDOKU_DIG: Record<SudokuDifficulty, number> = {
  easy: 38,
  medium: 48,
  hard: 54,
};

export interface SudokuPuzzle {
  /** 0 = ô trống, 1..9 = givens */
  puzzle: number[];
  solution: number[];
  difficulty: SudokuDifficulty;
}

export interface SudokuGenerationOptions {
  /** Số givens mong muốn (17–81); mặc định theo difficulty như bản cũ. */
  givens?: number;
}

const peers = (i: number): number[] => {
  const r = Math.floor(i / 9);
  const c = i % 9;
  const out = new Set<number>();
  for (let k = 0; k < 9; k++) {
    out.add(r * 9 + k); // hàng
    out.add(k * 9 + c); // cột
  }
  const br = Math.floor(r / 3) * 3;
  const bc = Math.floor(c / 3) * 3;
  for (let dr = 0; dr < 3; dr++)
    for (let dc = 0; dc < 3; dc++) out.add((br + dr) * 9 + bc + dc);
  out.delete(i);
  return [...out];
};
const PEERS = Array.from({ length: 81 }, (_, i) => peers(i));

/** MRV backtracking — trả board solved hoặc null. rnd để xáo ứng viên. */
function solve(board: number[], rnd: () => number): number[] | null {
  let best = -1;
  let bestCands: number[] | null = null;
  for (let i = 0; i < 81; i++) {
    if (board[i] !== 0) continue;
    const used = new Set(PEERS[i].map((j) => board[j]));
    const cands: number[] = [];
    for (let n = 1; n <= 9; n++) if (!used.has(n)) cands.push(n);
    if (cands.length === 0) return null;
    if (!bestCands || cands.length < bestCands.length) {
      best = i;
      bestCands = cands;
      if (cands.length === 1) break;
    }
  }
  if (best < 0) return board; // đầy
  for (const n of shuffled(bestCands!, rnd)) {
    board[best] = n;
    const r = solve(board, rnd);
    if (r) return r;
    board[best] = 0;
  }
  return null;
}

/** Đếm nghiệm (dừng sớm ở `cap`) — kiểm tra tính duy nhất. */
function countSolutions(board: number[], cap: number): number {
  let count = 0;
  const walk = (): void => {
    if (count >= cap) return;
    let best = -1;
    let bestCands: number[] | null = null;
    for (let i = 0; i < 81; i++) {
      if (board[i] !== 0) continue;
      const used = new Set(PEERS[i].map((j) => board[j]));
      const cands: number[] = [];
      for (let n = 1; n <= 9; n++) if (!used.has(n)) cands.push(n);
      if (cands.length === 0) return;
      if (!bestCands || cands.length < bestCands.length) {
        best = i;
        bestCands = cands;
        if (cands.length === 1) break;
      }
    }
    if (best < 0) {
      count++;
      return;
    }
    for (const n of bestCands!) {
      board[best] = n;
      walk();
      board[best] = 0;
      if (count >= cap) return;
    }
  };
  walk();
  return count;
}

/**
 * Sinh puzzle unique-solution theo seed + độ khó. `options.givens` là tham số
 * level tùy chọn; bỏ qua nó giữ nguyên seed sequence và số givens của bản cũ.
 * Với mục tiêu cực thấp, digger có thể dừng ở nhiều givens hơn để giữ unique.
 */
export function generateSudoku(
  seed: number,
  difficulty: SudokuDifficulty = "medium",
  options: SudokuGenerationOptions = {},
): SudokuPuzzle {
  const givens = options.givens ?? 81 - SUDOKU_DIG[difficulty];
  if (!Number.isInteger(givens) || givens < 17 || givens > 81) {
    throw new RangeError("Sudoku givens phải là số nguyên trong khoảng 17–81");
  }
  const rnd = mulberry32(seed);
  const solution = solve(Array(81).fill(0), rnd)!;
  const puzzle = solution.slice();
  let removed = 0;
  const target = 81 - givens;
  for (const i of shuffled(
    Array.from({ length: 81 }, (_, k) => k),
    rnd,
  )) {
    if (removed >= target) break;
    const backup = puzzle[i];
    puzzle[i] = 0;
    if (countSolutions(puzzle, 2) === 1) removed++;
    else puzzle[i] = backup;
  }
  return { puzzle, solution, difficulty };
}

/** Ô i có trùng số với peer nào không (grid có thể chưa đầy). */
export function conflictsAt(grid: number[], i: number): boolean {
  const v = grid[i];
  if (v === 0) return false;
  return PEERS[i].some((j) => grid[j] === v);
}

/** Tất cả ô đang conflict — tô đỏ trong UI. */
export function conflictCells(grid: number[]): Set<number> {
  const bad = new Set<number>();
  for (let i = 0; i < 81; i++) if (conflictsAt(grid, i)) bad.add(i);
  return bad;
}

/** Đầy đủ + không conflict = thắng theo LUẬT (không so solution). */
export function isComplete(grid: number[]): boolean {
  if (grid.length !== 81 || grid.some((v) => v === 0)) return false;
  for (let i = 0; i < 81; i++) if (conflictsAt(grid, i)) return false;
  return true;
}

/** Điểm leaderboard: độ khó nặng + nhanh = cao. max(1, diff×10000 − s). */
export function sudokuScore(
  difficulty: SudokuDifficulty,
  elapsedMs: number,
): number {
  const diffW = difficulty === "hard" ? 3 : difficulty === "medium" ? 2 : 1;
  return Math.max(1, diffW * 10000 - Math.floor(elapsedMs / 1000));
}
