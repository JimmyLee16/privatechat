// Smoke test Sudoku levels + optional givens generator.
// Chạy: npx tsx scripts/smoke-solo-sudoku.ts

import assert from "node:assert";
import { sudokuLevels } from "../lib/games/levels/defs/sudoku";
import {
  conflictCells,
  generateSudoku,
  isComplete,
  sudokuScore,
  type SudokuDifficulty,
} from "../lib/games/solo/sudoku";

let checks = 0;
const ok = (name: string) => console.log(`  ✓ ${++checks}. ${name}`);
const givenCount = (grid: number[]) => grid.filter((value) => value !== 0).length;
const validUnit = (values: number[]) =>
  values.length === 9 &&
  new Set(values).size === 9 &&
  values.every((value) => value >= 1 && value <= 9);

function assertValidSolution(solution: number[]): void {
  assert.equal(solution.length, 81);
  for (let row = 0; row < 9; row += 1) {
    assert.ok(validUnit(solution.slice(row * 9, row * 9 + 9)), `row ${row}`);
  }
  for (let col = 0; col < 9; col += 1) {
    assert.ok(validUnit(Array.from({ length: 9 }, (_, row) => solution[row * 9 + col]!)));
  }
  for (let boxRow = 0; boxRow < 3; boxRow += 1) {
    for (let boxCol = 0; boxCol < 3; boxCol += 1) {
      const unit = Array.from({ length: 9 }, (_, k) =>
        solution[(boxRow * 3 + Math.floor(k / 3)) * 9 + boxCol * 3 + (k % 3)]!,
      );
      assert.ok(validUnit(unit));
    }
  }
  assert.ok(isComplete(solution));
  assert.equal(conflictCells(solution).size, 0);
}

{
  const legacy = generateSudoku(99, "easy");
  assert.deepEqual(generateSudoku(99, "easy", {}), legacy);
  assert.equal(givenCount(legacy.puzzle), 43);
  assertValidSolution(legacy.solution);
  ok("API cũ giữ deterministic + 43 givens easy + solution hợp lệ");
}

{
  const full = generateSudoku(7, "medium", { givens: 81 });
  assert.equal(givenCount(full.puzzle), 81);
  assert.ok(isComplete(full.puzzle));
  assert.throws(() => generateSudoku(7, "easy", { givens: 16 }), RangeError);
  assert.throws(() => generateSudoku(7, "easy", { givens: 82 }), RangeError);
  assert.throws(() => generateSudoku(7, "easy", { givens: 40.5 }), RangeError);
  ok("options.givens tùy chọn + validate 17–81, số nguyên");
}

assert.equal(sudokuLevels.length, 12);
assert.deepEqual(sudokuLevels.map((level) => level.id), Array.from({ length: 12 }, (_, i) => i + 1));
ok("đủ 12 level defs, id 1–12 liên tiếp");

const generated = sudokuLevels.map((def) => {
  const difficulty = def.params?.difficulty as SudokuDifficulty;
  const givens = Number(def.params?.givens);
  const seed = Number(def.params?.seed);
  const hintsAllowed = Number(def.params?.hintsAllowed);
  assert.ok(["easy", "medium", "hard"].includes(difficulty));
  assert.ok(Number.isInteger(givens) && givens >= 17 && givens <= 81);
  assert.ok(Number.isFinite(seed));
  assert.ok(def.params?.theme === "dark" || def.params?.theme === "paper");
  assert.ok(Number.isInteger(hintsAllowed) && hintsAllowed >= 0);
  assert.ok(Number(def.par?.timeMs) > 0);
  assert.ok(Number.isInteger(def.par?.moves) && Number(def.par?.moves) >= 0);
  assert.ok(Number(def.par?.moves) <= hintsAllowed);

  const state = generateSudoku(seed, difficulty, { givens });
  assert.equal(state.difficulty, difficulty);
  assert.equal(state.puzzle.length, 81);
  assert.equal(givenCount(state.puzzle), givens, `Màn ${def.id}: sai givens`);
  state.puzzle.forEach((value, index) => {
    assert.ok(value === 0 || value === state.solution[index]);
  });
  assertValidSolution(state.solution);
  ok(`màn ${def.id}: ${difficulty}, ${givens} givens, ${def.params?.theme}, par ${Number(def.par?.timeMs) / 60000}ph/${def.par?.moves} hints`);
  return { def, state };
});

const difficultyWeight = { easy: 1, medium: 2, hard: 3 } as const;
for (let index = 1; index < generated.length; index += 1) {
  const previous = generated[index - 1]!.def;
  const current = generated[index]!.def;
  assert.ok(
    difficultyWeight[current.params?.difficulty as SudokuDifficulty] >=
      difficultyWeight[previous.params?.difficulty as SudokuDifficulty],
  );
  assert.ok(Number(current.params?.givens) < Number(previous.params?.givens));
  assert.ok(Number(current.par?.timeMs) > Number(previous.par?.timeMs));
  assert.ok(Number(current.params?.hintsAllowed) <= Number(previous.params?.hintsAllowed));
}
assert.equal(generated[0]?.def.params?.difficulty, "easy");
assert.equal(generated.at(-1)?.def.params?.difficulty, "hard");
ok("difficulty/givens/time/hints ramp đúng easy → hard");

assert.ok(sudokuLevels.every((def) => def.par?.moves !== undefined && def.par.timeMs !== undefined));
assert.ok(sudokuLevels.every((def) => Number(def.par?.moves) <= Number(def.params?.hintsAllowed)));
ok("mọi level có par; moves = hints used, par.moves = ngưỡng sao gợi ý");

const first = generated[0]!;
assert.deepEqual(
  generateSudoku(
    Number(first.def.params?.seed),
    first.def.params?.difficulty as SudokuDifficulty,
    { givens: Number(first.def.params?.givens) },
  ),
  first.state,
);
ok("level seed deterministic khi dùng options");

assert.ok(sudokuScore("hard", 300_000) > sudokuScore("easy", 300_000));
assert.ok(sudokuScore("hard", 100_000) > sudokuScore("hard", 300_000));
ok("score vẫn thưởng độ khó và tốc độ");

console.log(`\n${checks} smoke-solo-sudoku checks passed ✅`);
