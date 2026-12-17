// Smoke test Snake levels + walls + food targets.
// Chạy: npx tsx scripts/smoke-solo-snake.ts

import assert from "node:assert/strict";
import { snakeLevels } from "../lib/games/levels/defs/snake";
import type { LevelDef } from "../lib/games/levels/types";
import {
  S_BASE_TICK,
  S_H,
  S_W,
  newSnake,
  parseSnakeWalls,
  tickSnake,
  type SnakeState,
} from "../lib/games/solo/snake";

let n = 0;
const ok = (name: string) => console.log(`  OK ${++n}. ${name}`);
const cellKey = (c: { x: number; y: number }) => `${c.x},${c.y}`;
const wallPattern = (def: LevelDef) => String(def.params?.walls ?? "");
const speedOf = (def: LevelDef) => Number(def.params?.speedFactor);
const targetOf = (def: LevelDef) => Number(def.params?.targetFood);

assert.equal(snakeLevels.length, 12);
assert.deepEqual(
  snakeLevels.map((def) => def.id),
  Array.from({ length: 12 }, (_, i) => i + 1),
);
assert.deepEqual(
  snakeLevels.map(targetOf),
  [5, 6, 6, 7, 7, 8, 8, 9, 10, 11, 12, 15],
);
ok("12 defs liên tiếp, targetFood tăng từ 5 đến 15");

for (const def of snakeLevels) {
  const pattern = wallPattern(def);
  const rows = pattern.split("\n");
  assert.equal(rows.length, S_H, `level ${def.id}: đủ số hàng`);
  for (const row of rows) {
    assert.equal(row.length, S_W, `level ${def.id}: đủ số cột`);
    assert.match(row, /^[.#]+$/);
  }
  const parsed = parseSnakeWalls(pattern);
  assert.equal(parsed.length, (pattern.match(/#/g) ?? []).length);
  const state = newSnake(100 + def.id, def);
  assert.deepEqual(state.walls, parsed);
  assert.equal(state.targetFood, targetOf(def));
  assert.equal(state.speedFactor, speedOf(def));
  assert.equal(state.tickMs, S_BASE_TICK / speedOf(def));
  assert.equal(state.completed, false);
  const walls = new Set(parsed.map(cellKey));
  for (const part of state.snake) assert.equal(walls.has(cellKey(part)), false);
  assert.equal(walls.has(cellKey(state.food)), false);
  assert.equal(state.snake.some((part) => cellKey(part) === cellKey(state.food)), false);
}
ok("walls parse đúng; spawn/food không đè tường ở mọi level");

for (const def of snakeLevels) {
  const state = newSnake(1, def);
  const walls = new Set(state.walls.map((c) => c.y * state.w + c.x));
  const start = state.snake[0]!;
  const queue = [start.y * state.w + start.x];
  const reached = new Set(queue);
  for (let i = 0; i < queue.length; i += 1) {
    const current = queue[i]!;
    const x = current % state.w;
    const y = Math.floor(current / state.w);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      const key = ny * state.w + nx;
      if (nx < 0 || nx >= state.w || ny < 0 || ny >= state.h) continue;
      if (walls.has(key) || reached.has(key)) continue;
      reached.add(key);
      queue.push(key);
    }
  }
  assert.equal(reached.size, state.w * state.h - walls.size, `level ${def.id}: ô trống bị cô lập`);
}
ok("food ở mọi ô trống đều có đường tới từ chỗ rắn xuất phát");

for (let i = 1; i < snakeLevels.length; i += 1) {
  const previous = newSnake(1, snakeLevels[i - 1]);
  const current = newSnake(1, snakeLevels[i]);
  assert.ok(current.tickMs < previous.tickMs, `level ${i + 1} phải nhanh hơn`);
}
ok("speedFactor làm tickMs giảm dần qua 12 màn");

const classic = newSnake(42);
assert.equal(classic.walls.length, 0);
assert.equal(classic.targetFood, undefined);
assert.equal(classic.speedFactor, 1);
assert.equal(classic.tickMs, S_BASE_TICK);
assert.equal(classic.completed, false);
assert.deepEqual(newSnake(42).food, classic.food);
ok("newSnake(seed) giữ nguyên classic deterministic");

// Ăn liên tiếp trong arena border; reset vị trí nhưng giữ RNG/score để kiểm
// mọi lần spawn đều tránh cả tường lẫn thân rắn.
const spawnDef: LevelDef = {
  id: 99,
  name: "Spawn test",
  params: {
    walls: wallPattern(snakeLevels[2]!),
    speedFactor: 1,
    targetFood: 80,
  },
};
let spawned: SnakeState = { ...newSnake(7, spawnDef), started: true };
for (let i = 0; i < 40; i += 1) {
  spawned = {
    ...spawned,
    snake: [
      { x: 7, y: 10 },
      { x: 6, y: 10 },
      { x: 5, y: 10 },
    ],
    dir: "right",
    pending: "right",
    food: { x: 8, y: 10 },
    acc: 0,
  };
  spawned = tickSnake(spawned, spawned.tickMs + 1);
  assert.equal(spawned.score, i + 1);
  assert.equal(spawned.over, false);
  const occupied = new Set([...spawned.walls, ...spawned.snake].map(cellKey));
  assert.equal(occupied.has(cellKey(spawned.food)), false);
}
ok("40 lần spawn liên tiếp không rơi vào wall/snake");

const collisionRows = Array.from({ length: S_H }, (_, y) =>
  y === 10 ? "........#......." : "...............",
);
const collisionDef: LevelDef = {
  id: 100,
  name: "Wall test",
  params: { walls: collisionRows.join("\n"), targetFood: 3, speedFactor: 1 },
};
const collision = tickSnake(
  { ...newSnake(3, collisionDef), started: true },
  S_BASE_TICK + 1,
);
assert.equal(collision.over, true);
assert.equal(collision.completed, false);
assert.equal(collision.score, 0);
ok("đâm wall trong layout → thua, không tính qua màn");

const targetDef: LevelDef = {
  id: 101,
  name: "Target test",
  params: { walls: wallPattern(snakeLevels[0]!), targetFood: 2, speedFactor: 1.2 },
};
const eatAhead = (state: SnakeState): SnakeState => {
  const head = state.snake[0]!;
  return tickSnake(
    { ...state, food: { x: head.x + 1, y: head.y }, acc: 0 },
    state.tickMs + 1,
  );
};
let won: SnakeState = { ...newSnake(11, targetDef), started: true };
won = eatAhead(won);
assert.equal(won.score, 1);
assert.equal(won.over, false);
assert.equal(won.completed, false);
won = eatAhead(won);
assert.equal(won.score, 2);
assert.equal(won.over, true);
assert.equal(won.completed, true);
assert.strictEqual(tickSnake(won, 1_000), won);
ok("đạt đúng targetFood → completed, tick sau đó no-op");

console.log(`\n${n} smoke-solo-snake checks passed`);
