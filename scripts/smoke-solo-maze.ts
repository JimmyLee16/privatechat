// Smoke test maze levels + fog/key metadata và lời giải deterministic.
// Chạy: npx tsx scripts/smoke-solo-maze.ts

import assert from "node:assert";
import { mazeLevels } from "../lib/games/levels/defs/maze";
import {
  isMazeGoalOpen,
  MAZE_HEIGHT,
  MAZE_WIDTH,
  moveMaze,
  newMaze,
  type MazeDirection,
  type MazePoint,
  type MazeState,
} from "../lib/games/solo/maze";

const DIRS: Record<MazeDirection, MazePoint> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

let checks = 0;
const ok = (name: string) => console.log(`  ✓ ${++checks}. ${name}`);
const keyOf = (p: MazePoint) => `${p.x},${p.y}`;

function reachable(state: MazeState): Set<string> {
  const seen = new Set<string>([keyOf(state.start)]);
  const queue = [{ ...state.start }];
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!;
    for (const d of Object.values(DIRS)) {
      const point = { x: current.x + d.x, y: current.y + d.y };
      if (
        point.y < 0 ||
        point.y >= state.grid.length ||
        point.x < 0 ||
        point.x >= state.grid[0]!.length ||
        state.grid[point.y]![point.x] ||
        seen.has(keyOf(point))
      ) {
        continue;
      }
      seen.add(keyOf(point));
      queue.push(point);
    }
  }
  return seen;
}

function openDegree(state: MazeState, point: MazePoint): number {
  return Object.values(DIRS).filter((d) => {
    const x = point.x + d.x;
    const y = point.y + d.y;
    return (
      y >= 0 &&
      y < state.grid.length &&
      x >= 0 &&
      x < state.grid[0]!.length &&
      !state.grid[y]![x]
    );
  }).length;
}

/** BFS trên (ô, bitmask chìa) — cửa đích chỉ mở ở full mask. */
function solve(state: MazeState): MazeDirection[] {
  const fullMask = (1 << state.keys.length) - 1;
  const queue: { point: MazePoint; mask: number; path: MazeDirection[] }[] = [
    { point: { ...state.start }, mask: 0, path: [] },
  ];
  const seen = new Set([`${keyOf(state.start)}:0`]);
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!;
    for (const [dir, d] of Object.entries(DIRS) as [MazeDirection, MazePoint][]) {
      const point = { x: current.point.x + d.x, y: current.point.y + d.y };
      if (
        point.y < 0 ||
        point.y >= state.grid.length ||
        point.x < 0 ||
        point.x >= state.grid[0]!.length ||
        state.grid[point.y]![point.x]
      ) {
        continue;
      }
      let mask = current.mask;
      const keyIndex = state.keys.findIndex(
        (key) => key.x === point.x && key.y === point.y,
      );
      if (keyIndex >= 0) mask |= 1 << keyIndex;
      const atGoal = keyOf(point) === keyOf(state.goal);
      if (atGoal && mask !== fullMask) continue;
      const path = [...current.path, dir];
      if (atGoal) return path;
      const visitKey = `${keyOf(point)}:${mask}`;
      if (seen.has(visitKey)) continue;
      seen.add(visitKey);
      queue.push({ point, mask, path });
    }
  }
  throw new Error("Mê cung không có lời giải");
}

{
  const legacy = newMaze(9);
  assert.equal(legacy.grid[0]!.length, MAZE_WIDTH);
  assert.equal(legacy.grid.length, MAZE_HEIGHT);
  assert.equal(legacy.fog, false);
  assert.equal(legacy.keys.length, 0);
  assert.deepEqual(legacy.grid, newMaze(9).grid);
  ok("legacy 12×16 + deterministic grid không đổi");
}

assert.equal(mazeLevels.length, 15);
ok("đủ 15 level defs");

let previousSize = 0;
for (const def of mazeLevels) {
  const size = Number(def.params?.size);
  const fog = Number(def.params?.fog);
  const requestedKeys = Number(def.params?.keys);
  const seed = Number(def.params?.seed);
  assert.ok(size >= 8 && size <= 20 && size >= previousSize);
  previousSize = size;
  assert.equal(fog, def.id >= 5 ? 1 : 0);
  assert.equal(requestedKeys, def.id >= 8 ? (def.id >= 12 ? 2 : 1) : 0);
  assert.ok(Number(def.par?.moves) > 0);
  assert.ok(Number(def.par?.timeMs) > 0);

  const initial = newMaze(seed, def);
  assert.deepEqual(newMaze(seed, def), initial);
  assert.equal(initial.grid.length, size);
  assert.ok(initial.grid.every((row) => row.length === size));
  assert.equal(initial.fog, fog === 1);
  assert.equal(initial.keys.length, requestedKeys);
  assert.equal(initial.keysCollected, 0);
  assert.equal(isMazeGoalOpen(initial), requestedKeys === 0);

  const reached = reachable(initial);
  for (const key of initial.keys) {
    assert.ok(reached.has(keyOf(key)), `Màn ${def.id}: chìa ${key.id} unreachable`);
    assert.equal(openDegree(initial, key), 1, `Màn ${def.id}: chìa không ở dead-end`);
    assert.notEqual(keyOf(key), keyOf(initial.start));
    assert.notEqual(keyOf(key), keyOf(initial.goal));
  }

  if (requestedKeys > 0) {
    const neighbor = Object.values(DIRS)
      .map((d) => ({ x: initial.goal.x - d.x, y: initial.goal.y - d.y, d }))
      .find(({ x, y }) =>
        y >= 0 && y < size && x >= 0 && x < size && !initial.grid[y]![x],
      );
    assert.ok(neighbor);
    const nearGoal = { ...initial, pos: { x: neighbor.x, y: neighbor.y } };
    const dir = (Object.entries(DIRS) as [MazeDirection, MazePoint][]).find(
      ([, d]) => d.x === neighbor.d.x && d.y === neighbor.d.y,
    )![0];
    assert.strictEqual(moveMaze(nearGoal, dir, 1000), nearGoal);
  }

  const solution = solve(initial);
  let played = initial;
  for (const dir of solution) {
    const before = played;
    played = moveMaze(played, dir, 1000 + played.moves * 10);
    assert.notStrictEqual(played, before, `Màn ${def.id}: nước ${dir} bị chặn ngoài cửa`);
    if (played.keysCollected < played.keys.length) assert.equal(played.over, false);
  }
  assert.equal(played.over, true);
  assert.equal(played.keysCollected, requestedKeys);
  assert.equal(isMazeGoalOpen(played), true);
  assert.ok(solution.length <= Number(def.par?.moves), `Màn ${def.id}: par moves khó hơn lời giải tối ưu`);
  ok(`màn ${def.id}: ${size}×${size}, fog=${fog}, keys=${requestedKeys}, đi được ${solution.length}/${def.par?.moves} nước`);
}

assert.equal(mazeLevels[0]?.params?.size, 8);
assert.equal(mazeLevels.at(-1)?.params?.size, 20);
ok("size ramp liên tục 8×8 → 20×20");

console.log(`\n${checks} smoke-solo-maze checks passed ✅`);
