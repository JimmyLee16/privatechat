// Smoke test Mines level params + campaign/classic definitions.
// Chạy: npx tsx scripts/smoke-solo-mines.ts

import assert from "node:assert/strict";
import { minesLevels } from "../lib/games/levels/defs/mines";
import {
  MINES_PRESET,
  newMines,
  revealMines,
  toggleFlag,
  type MinesLevelParams,
} from "../lib/games/solo/mines";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);
const paramsOf = (index: number): MinesLevelParams => {
  const params = minesLevels[index]!.params;
  return {
    cols: Number(params?.cols),
    rows: Number(params?.rows),
    mines: Number(params?.mines),
  };
};
const neighbors = (cols: number, rows: number, cell: number) => {
  const row = Math.floor(cell / cols);
  const col = cell % cols;
  const result: number[] = [];
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      const r = row + dr;
      const c = col + dc;
      if (r >= 0 && r < rows && c >= 0 && c < cols) result.push(r * cols + c);
    }
  }
  return result;
};

assert.equal(minesLevels.length, 15);
assert.deepEqual(minesLevels.map((def) => def.id), Array.from({ length: 15 }, (_, i) => i + 1));
ok("12 màn campaign + 3 classic, id liên tục 1–15");

assert.deepEqual(paramsOf(0), { cols: 9, rows: 9, mines: 10 });
assert.deepEqual(paramsOf(8), { cols: 16, rows: 16, mines: 40 });
assert.deepEqual(paramsOf(11), { cols: 20, rows: 20, mines: 60 });
ok("campaign tăng 9×9/10 → 16×16/40 → 20×20/60");

assert.deepEqual(paramsOf(12), { cols: 9, rows: 9, mines: 10 });
assert.deepEqual(paramsOf(13), { cols: 16, rows: 16, mines: 40 });
assert.deepEqual(paramsOf(14), { cols: 24, rows: 24, mines: 99 });
ok("classic Beginner / Intermediate / Expert đúng preset");

for (const def of minesLevels) {
  const cols = Number(def.params?.cols);
  const rows = Number(def.params?.rows);
  const mines = Number(def.params?.mines);
  assert.ok(Number.isInteger(cols) && Number.isInteger(rows) && cols >= 9 && rows >= 9);
  assert.ok(mines > 0 && mines <= cols * rows - 9, `level ${def.id}: đủ vùng an toàn 3×3`);
  assert.ok(mines / (cols * rows) <= 0.2, `level ${def.id}: mật độ mìn hợp lý`);
  assert.ok((def.par?.timeMs ?? 0) > 0, `level ${def.id}: có par timeMs`);
  assert.equal(def.par?.score, cols * rows - mines);
}
ok("mọi def có kích thước/mật độ sane và par score + timeMs");

const legacy = newMines();
assert.equal(legacy.w, MINES_PRESET.w);
assert.equal(legacy.h, MINES_PRESET.h);
assert.equal(legacy.mineCount, MINES_PRESET.mines);
assert.equal(newMines(12, 10, 20).revealed.length, 120);
assert.equal(newMines({ rows: 11 }).h, 11);
ok("newMines giữ tương thích preset/positional và nhận partial level params");

for (const def of minesLevels) {
  const params = paramsOf(def.id - 1);
  const cols = params.cols!;
  const rows = params.rows!;
  const total = cols * rows;
  for (const first of [0, Math.floor(total / 2), total - 1]) {
    const state = revealMines(newMines(params), first, () => 0.417);
    assert.ok(state.mines);
    assert.equal(state.mines.filter(Boolean).length, params.mines);
    assert.equal(state.dead, false);
    assert.ok(state.opened > 0);
    for (const cell of neighbors(cols, rows, first)) {
      assert.equal(state.mines[cell], false, `level ${def.id}: vùng click đầu phải an toàn`);
    }
  }
}
ok("45 lượt click đầu ở góc/giữa đều an toàn và đủ số mìn");

let flagged = revealMines(newMines(9, 9, 30), 40, () => 0.5);
const hidden = flagged.revealed.findIndex((opened) => !opened);
flagged = toggleFlag(flagged, hidden);
assert.equal(revealMines(flagged, hidden).revealed[hidden], false);
flagged = toggleFlag(flagged, hidden);
const mineCell = flagged.mines!.findIndex((mine, i) => mine && !flagged.revealed[i]);
const lost = revealMines(flagged, mineCell);
assert.ok(lost.dead && lost.hitCell === mineCell);
assert.ok(lost.mines!.every((mine, i) => !mine || lost.revealed[i]));
ok("flag chặn reveal; đạp mìn thua và lộ toàn bộ mìn");

const flood = revealMines(newMines({ cols: 9, rows: 9, mines: 10 }), 40, () => 0.25);
assert.ok(flood.opened > 1 && !flood.dead);
ok("level params vẫn kích hoạt flood reveal");

console.log(`\n${n} smoke-solo-mines checks passed ✅`);
