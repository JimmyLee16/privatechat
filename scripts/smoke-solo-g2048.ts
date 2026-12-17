// Smoke test goal/level 2048. Chạy: npx tsx scripts/smoke-solo-g2048.ts

import assert from "node:assert";
import { g2048Levels } from "../lib/games/levels/defs/g2048";
import {
  isOver,
  move2048,
  new2048,
  transitions2048,
  type G2048State,
} from "../lib/games/solo/g2048";

let n = 0;
const ok = (name: string) => console.log(`  ${++n}. ${name}`);
const rng = () => 0.05;
const blank = () => new Array<number>(16).fill(0);
const withCells = (state: G2048State, cells: number[]): G2048State => ({
  ...state,
  cells,
});

assert.equal(g2048Levels.length, 10);
assert.deepEqual(g2048Levels.map((def) => def.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
ok("10 defs với id liên tiếp 1..10");

assert.deepEqual(
  g2048Levels.slice(0, 5).map((def) => def.params?.targetTile),
  [128, 256, 512, 1024, 2048],
);
for (const def of g2048Levels) {
  assert.equal(def.params?.boardSize, 4);
  assert.equal(typeof def.par?.moves, "number");
  assert.equal(typeof def.par?.score, "number");
  assert.ok(def.par!.moves! > 0);
  assert.ok(def.par!.score! > 0);
}
ok("5 cột mốc đúng target; mọi màn đều boardSize=4 và có par.moves");

const challenges = g2048Levels.slice(5);
assert.deepEqual(
  challenges.map((def) => def.params?.maxMoves),
  [300, 250, 220, 180, 150],
);
for (const def of challenges) {
  assert.ok(def.params?.targetTile === 128 || def.params?.targetTile === 256);
  assert.ok(def.par!.moves! <= Number(def.params!.maxMoves));
}
ok("5 challenge target 128/256, maxMoves giảm 300→150 và par khả dụng");

const classic = new2048(rng);
assert.equal(classic.cells.filter((value) => value > 0).length, 2);
assert.equal("completed" in classic, false);
assert.equal("targetTile" in classic, false);
assert.equal("maxMoves" in classic, false);
ok("new2048(rng) giữ classic state và spawn hai ô");

const classicMove = move2048(
  withCells(classic, [2, 2, 4, 0, ...blank().slice(4)]),
  "left",
  rng,
);
assert.ok(classicMove);
assert.deepEqual(classicMove.cells.slice(0, 4), [4, 4, 2, 0]);
assert.equal(classicMove.score, 4);
assert.equal("completed" in classicMove, false);
ok("classic merge/spawn/score không đổi sau khi thêm goal");

for (const def of g2048Levels.slice(0, 5)) {
  const target = Number(def.params!.targetTile);
  const initial = withCells(new2048(rng, def), [target / 2, target / 2, ...blank().slice(2)]);
  const reached = move2048(initial, "left", rng);
  assert.ok(reached, `màn ${def.id} phải đi được`);
  assert.equal(reached.completed, true);
  assert.equal(reached.over, false);
  assert.equal(reached.targetTile, target);
  assert.ok(reached.cells.includes(target));
  assert.equal(move2048(reached, "left", rng), null);
}
ok("move2048 nhận diện đúng cả 5 goal và completed chặn nước tiếp theo");

const finalChallenge = challenges[4]!;
const lastMoveWin = move2048(
  {
    ...withCells(new2048(rng, finalChallenge), [128, 128, ...blank().slice(2)]),
    moves: Number(finalChallenge.params!.maxMoves) - 1,
  },
  "left",
  rng,
);
assert.ok(lastMoveWin);
assert.equal(lastMoveWin.completed, true);
assert.equal(lastMoveWin.over, false);
assert.equal(lastMoveWin.moves, 150);
ok("đạt target ở đúng nước cuối vẫn tính thắng, không bị maxMoves ghi đè");

const firstChallenge = challenges[0]!;
const exhaustedState: G2048State = {
  ...withCells(new2048(rng, firstChallenge), [0, 2, ...blank().slice(2)]),
  moves: Number(firstChallenge.params!.maxMoves) - 1,
};
const exhausted = move2048(exhaustedState, "left", rng);
assert.ok(exhausted);
assert.equal(exhausted.moves, 300);
assert.equal(exhausted.completed, false);
assert.equal(exhausted.over, true);
assert.equal(move2048(exhausted, "right", rng), null);
ok("challenge hết maxMoves mà chưa đạt target → over và kết thúc lượt");

const noSpawn = transitions2048(exhaustedState, "left");
assert.ok(noSpawn);
assert.equal(noSpawn.state.moves, 300);
assert.equal(noSpawn.state.over, true);
assert.equal(noSpawn.state.completed, false);
assert.equal(noSpawn.state.cells.filter((value) => value > 0).length, 1);
ok("transitions2048 dùng cùng move limit nhưng vẫn không spawn");

const stuck = withCells(classic, [4, 8, 4, 8, 8, 4, 8, 4, 4, 8, 4, 8, 8, 4, 8, 4]);
assert.equal(move2048(stuck, "left", rng), null);
assert.equal(isOver(stuck.cells), true);
ok("nước vô ích không spawn và bàn kín vẫn phát hiện game over");

console.log(`\n${n} smoke-solo-g2048 checks passed`);
