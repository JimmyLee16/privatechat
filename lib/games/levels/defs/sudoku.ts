import type { LevelDef } from "@/lib/games/levels/types";
import type { SudokuDifficulty } from "@/lib/games/solo/sudoku";

interface SudokuLevelBlueprint {
  name: string;
  difficulty: SudokuDifficulty;
  givens: number;
  theme: "dark" | "paper";
  hintsAllowed: number;
  hintPar: number;
  timeMs: number;
}

const BLUEPRINTS: readonly SudokuLevelBlueprint[] = [
  { name: "Nét chì đầu tiên", difficulty: "easy", givens: 45, theme: "paper", hintsAllowed: 5, hintPar: 3, timeMs: 300_000 },
  { name: "Ô sáng nhỏ", difficulty: "easy", givens: 43, theme: "dark", hintsAllowed: 5, hintPar: 3, timeMs: 330_000 },
  { name: "Trang giấy kem", difficulty: "easy", givens: 41, theme: "paper", hintsAllowed: 4, hintPar: 2, timeMs: 360_000 },
  { name: "Đường kẻ quen", difficulty: "easy", givens: 39, theme: "dark", hintsAllowed: 4, hintPar: 2, timeMs: 420_000 },
  { name: "Bút chì thanh", difficulty: "medium", givens: 37, theme: "paper", hintsAllowed: 3, hintPar: 2, timeMs: 480_000 },
  { name: "Chín ô tinh tế", difficulty: "medium", givens: 35, theme: "dark", hintsAllowed: 3, hintPar: 2, timeMs: 540_000 },
  { name: "Dấu nháp mờ", difficulty: "medium", givens: 33, theme: "paper", hintsAllowed: 2, hintPar: 1, timeMs: 600_000 },
  { name: "Ma trận đêm", difficulty: "medium", givens: 32, theme: "dark", hintsAllowed: 2, hintPar: 1, timeMs: 720_000 },
  { name: "Trang giấy khó", difficulty: "hard", givens: 31, theme: "paper", hintsAllowed: 2, hintPar: 1, timeMs: 840_000 },
  { name: "Ít dấu vết", difficulty: "hard", givens: 30, theme: "dark", hintsAllowed: 1, hintPar: 0, timeMs: 960_000 },
  { name: "Nét cuối trang", difficulty: "hard", givens: 28, theme: "paper", hintsAllowed: 1, hintPar: 0, timeMs: 1_080_000 },
  { name: "Bậc thầy Sudoku", difficulty: "hard", givens: 27, theme: "dark", hintsAllowed: 0, hintPar: 0, timeMs: 1_200_000 },
];

/**
 * 12 màn tăng độ khó bằng số givens. LevelResult.moves = số gợi ý đã dùng;
 * par.moves = ngưỡng gợi ý để nhận sao, còn hintsAllowed = giới hạn nút gợi ý.
 */
export const sudokuLevels: readonly LevelDef[] = BLUEPRINTS.map((level, index) => {
  const id = index + 1;
  return {
    id,
    name: level.name,
    goal: `Điền đủ 1–9 không trùng hàng, cột hay khung 3×3 · Tối đa ${level.hintsAllowed} gợi ý`,
    params: {
      seed: 310_007 + id * 9_973,
      difficulty: level.difficulty,
      givens: level.givens,
      theme: level.theme,
      hintsAllowed: level.hintsAllowed,
    },
    par: {
      moves: level.hintPar,
      timeMs: level.timeMs,
    },
  };
});
