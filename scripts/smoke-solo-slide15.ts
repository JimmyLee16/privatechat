// Smoke test slide15: legacy, 12 level defs, ramp size/shuffle và solvability.
// Chạy: npx tsx scripts/smoke-solo-slide15.ts

import assert from "node:assert";
import { slide15Levels } from "../lib/games/levels/defs/slide15";
import {
  dailySlide15Seed,
  isSlide15Solved,
  moveCell,
  newSlide15,
  SLIDE15_SHUFFLE_MOVES,
} from "../lib/games/solo/slide15";

let checks = 0;
const ok = (name: string) => console.log(`  ✓ ${++checks}. ${name}`);

function solvable(board: readonly number[], size: number): boolean {
  const values = board.filter((value) => value !== 0);
  let inversions = 0;
  for (let i = 0; i < values.length; i += 1) {
    for (let j = i + 1; j < values.length; j += 1) {
      if (values[i]! > values[j]!) inversions += 1;
    }
  }
  if (size % 2 === 1) return inversions % 2 === 0;
  const blankRowFromBottom = size - Math.floor(board.indexOf(0) / size);
  return (inversions + blankRowFromBottom) % 2 === 1;
}

{
  const legacy = newSlide15(3);
  assert.equal(legacy.board.length, 16);
  assert.deepEqual(
    legacy,
    newSlide15(3, {
      params: { size: 4, shuffleMoves: SLIDE15_SHUFFLE_MOVES },
    }),
  );
  assert.equal(isSlide15Solved(legacy.board), false);
  assert.equal(solvable(legacy.board, 4), true);
  ok("legacy 4×4/200 giữ deterministic và giải được");
}

assert.equal(slide15Levels.length, 12);
assert.deepEqual(
  slide15Levels.map((level) => level.id),
  Array.from({ length: 12 }, (_, index) => index + 1),
);
ok("đủ 12 defs, id liên tục 1→12");

let previousSize = 0;
let previousShuffle = 0;
const skins = new Set<string>();
for (const def of slide15Levels) {
  const size = Number(def.params?.size);
  const shuffleMoves = Number(def.params?.shuffleMoves);
  const skin = String(def.params?.skin);
  assert.ok([3, 4, 5].includes(size) && size >= previousSize);
  assert.ok(shuffleMoves > previousShuffle);
  assert.ok(skin === "wood" || skin === "metal");
  assert.ok(Number(def.par?.moves) > 0);
  assert.ok(Number(def.par?.timeMs) > 0);
  assert.equal(Number(def.params?.daily ?? 0), def.id === 12 ? 1 : 0);
  previousSize = size;
  previousShuffle = shuffleMoves;
  skins.add(skin);

  for (const seed of [101 + def.id, 9_991 + def.id, 781_237 + def.id]) {
    const initial = newSlide15(seed, def);
    assert.deepEqual(newSlide15(seed, def), initial);
    assert.equal(initial.board.length, size * size);
    assert.deepEqual(
      [...initial.board].sort((a, b) => a - b),
      Array.from({ length: size * size }, (_, index) => index),
    );
    assert.equal(isSlide15Solved(initial.board), false);
    assert.equal(solvable(initial.board, size), true);
  }
  ok(`màn ${def.id}: ${size}×${size}, ${shuffleMoves} xáo, ${skin}, par đủ + solvable`);
}

assert.equal(slide15Levels[0]?.params?.size, 3);
assert.equal(slide15Levels.at(-1)?.params?.size, 5);
assert.equal(skins.size, 2);
ok("size ramp 3×3 → 5×5 và có đủ hai skin");

for (const size of [3, 4, 5]) {
  const count = size * size;
  const board = Array.from({ length: count }, (_, index) => (index + 1) % count);
  board[count - 2] = 0;
  board[count - 1] = count - 1;
  const near = {
    ...newSlide15(7, { params: { size, shuffleMoves: 1 } }),
    board,
  };
  const won = moveCell(near, count - 1, 1_000);
  assert.equal(won.over, true);
  assert.equal(won.moves, 1);
}
ok("nước cuối phát hiện thắng đúng ở 3×3, 4×4 và 5×5");

assert.equal(
  dailySlide15Seed(new Date("2026-12-10T01:00:00Z")),
  dailySlide15Seed(new Date("2026-12-10T23:00:00Z")),
);
assert.notEqual(
  dailySlide15Seed(new Date("2026-12-10T12:00:00Z")),
  dailySlide15Seed(new Date("2026-12-11T12:00:00Z")),
);
assert.deepEqual(
  newSlide15(dailySlide15Seed(new Date("2026-12-10T12:00:00Z")), slide15Levels[11]).board,
  newSlide15(dailySlide15Seed(new Date("2026-12-10T12:00:00Z")), slide15Levels[11]).board,
);
ok("daily seed ổn định theo ngày UTC và đổi sang ngày mới");

console.log(`\n${checks} smoke-solo-slide15 checks passed ✅`);
