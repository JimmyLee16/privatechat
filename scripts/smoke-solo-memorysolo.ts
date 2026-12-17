// Smoke test level Memory solo. Chạy: npx tsx scripts/smoke-solo-memorysolo.ts

import assert from "node:assert";
import { memorysoloLevels } from "../lib/games/levels/defs/memorysolo";
import {
  FACES,
  MEMORY_SOLO_THEMES,
  flipCell,
  newMemorySolo,
  type MemorySoloState,
} from "../lib/games/solo/memorysolo";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);

assert.equal(memorysoloLevels.length, 10);
assert.deepEqual(
  memorysoloLevels.map((level) => level.id),
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
);
ok("10 level, id liên tục 1–10");

let previousCells = 0;
let previousPreview = Number.POSITIVE_INFINITY;
for (const level of memorysoloLevels) {
  const { cols, rows, theme, previewMs } = level.params;
  assert.ok(Number.isInteger(cols) && cols >= 3 && cols <= 6);
  assert.ok(Number.isInteger(rows) && rows >= 4 && rows <= 6);
  assert.equal((cols * rows) % 2, 0);
  assert.ok(cols * rows >= previousCells);
  assert.ok(MEMORY_SOLO_THEMES.includes(theme));
  assert.ok(previewMs >= 0 && previewMs <= previousPreview);
  assert.ok(level.par.moves >= (cols * rows) / 2);
  assert.ok(level.par.timeMs > 0);
  previousCells = cols * rows;
  previousPreview = previewMs;
}
assert.equal(memorysoloLevels[0].params.cols, 3);
assert.equal(memorysoloLevels[0].params.rows, 4);
assert.equal(memorysoloLevels[9].params.cols, 6);
assert.equal(memorysoloLevels[9].params.rows, 6);
ok("grid chẵn, không nhỏ dần 3×4 → 6×6; theme/par/preview hợp lệ");

const legacy = newMemorySolo(7);
assert.equal(legacy.deck.length, 16);
assert.deepEqual(legacy.deck, newMemorySolo(7).deck);
assert.ok(legacy.deck.every((face) => FACES.includes(face as (typeof FACES)[number])));
ok("legacy newMemorySolo(seed) giữ deck thú 4×4 deterministic");

for (const level of memorysoloLevels) {
  const state = newMemorySolo(100 + level.id, level);
  const cells = level.params.cols * level.params.rows;
  assert.equal(state.deck.length, cells);
  assert.deepEqual(state.deck, newMemorySolo(100 + level.id, level).deck);
  const counts = new Map<string, number>();
  for (const face of state.deck) counts.set(face, (counts.get(face) ?? 0) + 1);
  assert.equal(counts.size, cells / 2);
  assert.ok([...counts.values()].every((count) => count === 2));
}
ok("mọi level deterministic, đủ ô và mỗi pair id xuất hiện đúng 2 lần");

const mismatchStart = newMemorySolo(22, memorysoloLevels[0]);
const wrong = mismatchStart.deck.findIndex(
  (face, index) => index > 0 && face !== mismatchStart.deck[0],
);
assert.ok(wrong > 0);
let mismatch = flipCell(mismatchStart, 0, 1_000);
mismatch = flipCell(mismatch, wrong, 1_100);
assert.equal(mismatch.moves, 1);
assert.equal(mismatch.matched.length, 0);
assert.equal(mismatch.flipped.length, 2);
const third = mismatchStart.deck.findIndex(
  (_, index) => index !== 0 && index !== wrong,
);
mismatch = flipCell(mismatch, third, 1_200);
assert.equal(mismatch.moves, 1);
assert.deepEqual(mismatch.flipped, [third]);
ok("level params: sai cặp giữ 2 thẻ, lần lật sau úp cặp sai không tăng moves");

const finalLevel = memorysoloLevels[9];
let solved: MemorySoloState = newMemorySolo(99, finalLevel);
const pairs = new Map<string, number[]>();
solved.deck.forEach((face, index) => {
  const indexes = pairs.get(face) ?? [];
  indexes.push(index);
  pairs.set(face, indexes);
});
let now = 2_000;
let expectedMatched = 0;
for (const indexes of pairs.values()) {
  const [a, b] = indexes;
  assert.notEqual(a, b);
  solved = flipCell(solved, a!, now);
  solved = flipCell(solved, b!, now + 50);
  now += 100;
  expectedMatched += 2;
  assert.equal(solved.matched.length, expectedMatched);
  assert.equal(solved.flipped.length, 0);
}
assert.equal(solved.moves, finalLevel.params.cols * finalLevel.params.rows / 2);
assert.equal(solved.over, true);
assert.equal(solved.matched.length, 36);
ok("level 6×6: ghép đủ 18 cặp → over, moves/matched chính xác");

console.log(`\n${n} smoke-solo-memorysolo checks passed ✅`);
