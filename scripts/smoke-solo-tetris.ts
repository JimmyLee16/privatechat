import assert from "node:assert";
import { tetrisLevels } from "../lib/games/levels/defs/tetris";
import {
  T_BASE_TICK,
  T_H,
  T_MIN_TICK,
  T_TICK_STEP,
  T_W,
  moveTetris,
  newTetris,
  tickTetris,
  type TetrisState,
} from "../lib/games/solo/tetris";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);

function singleLineState(state: TetrisState, lines: number): TetrisState {
  const grid = Array.from({ length: T_H }, (_, row) =>
    Array.from({ length: T_W }, (_, column) =>
      row === T_H - 1 && column >= 4 ? ("J" as const) : null,
    ),
  );
  return {
    ...state,
    started: true,
    lines,
    grid,
    active: { type: "I", rot: 0, x: 0, y: T_H - 2 },
  };
}

assert.equal(tetrisLevels.length, 17);
assert.deepEqual(
  tetrisLevels.map((level) => level.id),
  Array.from({ length: 17 }, (_, index) => index + 1),
);
ok("17 defs với id liên tục 1–17");

for (let id = 1; id <= 15; id += 1) {
  const def = tetrisLevels[id - 1]!;
  assert.deepEqual(def.params, {
    mode: "marathon",
    startLevel: id,
    goalLines: 20,
  });
  const state = newTetris(100 + id, def);
  assert.equal(state.mode, "marathon");
  assert.equal(state.level, id);
  assert.equal(state.startLevel, id);
  assert.equal(state.goalLines, 20);
  assert.equal(
    state.tickMs,
    Math.max(T_MIN_TICK, T_BASE_TICK - (id - 1) * T_TICK_STEP),
  );
}
ok("Marathon 1–15: startLevel, goal 20 và speed mapping đúng");

const sprint = tetrisLevels[15]!;
assert.deepEqual(sprint.params, { mode: "sprint", goalLines: 40 });
assert.equal(sprint.par?.timeMs, 120000);
const ultra = tetrisLevels[16]!;
assert.deepEqual(ultra.params, { mode: "ultra", durationSec: 120 });
assert.ok(ultra.par?.score);
ok("Sprint 40 hàng/par 120s và Ultra 120s/par score");

const classicA = newTetris(42);
const classicB = newTetris(42);
assert.deepEqual(classicA, classicB);
assert.equal(classicA.level, 1);
assert.equal(classicA.goalLines, null);
assert.equal(classicA.durationMs, null);
assert.equal(classicA.elapsedMs, 0);
ok("newTetris(seed) giữ deterministic và mặc định classic tương thích");

const marathonDef = tetrisLevels[0]!;
const marathonBefore = singleLineState(newTetris(7, marathonDef), 19);
const marathonAfter = moveTetris(marathonBefore, "harddrop");
assert.equal(marathonAfter.lines, 20);
assert.equal(marathonAfter.completed, true);
assert.equal(marathonAfter.over, true);
assert.deepEqual(marathonAfter.lastClearRows, [T_H - 1]);
assert.equal(marathonAfter.locks, marathonBefore.locks + 1);
assert.deepEqual(marathonBefore.grid[T_H - 1]!.slice(0, 4), [null, null, null, null]);
ok("Marathon xoá hàng thứ 20 → completed + over, không mutate state cũ");

const speedBefore = singleLineState(newTetris(8, tetrisLevels[7]!), 9);
const speedAfter = moveTetris(speedBefore, "harddrop");
assert.equal(speedAfter.level, 9);
assert.equal(
  speedAfter.tickMs,
  Math.max(T_MIN_TICK, T_BASE_TICK - 8 * T_TICK_STEP),
);
assert.equal(speedAfter.over, false);
ok("Mỗi 10 hàng tăng một speed level từ startLevel của màn");

const sprintBefore = singleLineState(newTetris(9, sprint), 39);
const sprintAfter = moveTetris(sprintBefore, "harddrop");
assert.equal(sprintAfter.lines, 40);
assert.equal(sprintAfter.completed, true);
assert.equal(sprintAfter.over, true);
ok("Sprint xoá đủ 40 hàng → kết thúc thắng");

const sprintClock: TetrisState = {
  ...newTetris(10, sprint),
  started: true,
  tickMs: 1_000_000,
};
const sprintPastPar = tickTetris(sprintClock, 121_000);
assert.equal(sprintPastPar.over, false);
assert.equal(sprintPastPar.elapsedMs, 121_000);
ok("Sprint par.timeMs không phải giới hạn — vẫn chơi sau 120s");

const ultraClock: TetrisState = {
  ...newTetris(11, ultra),
  started: true,
  tickMs: 1_000_000,
};
assert.equal(tickTetris(ultraClock, 119_999).over, false);
const ultraAlmost = tickTetris(ultraClock, 119_999);
const ultraDone = tickTetris(ultraAlmost, 1);
assert.equal(ultraDone.elapsedMs, 120_000);
assert.equal(ultraDone.completed, true);
assert.equal(ultraDone.over, true);
assert.equal(tickTetris(ultraDone, 1000), ultraDone);
ok("Ultra dừng chính xác ở 120000ms, completed và over là no-op sau đó");

const ultraIdle = newTetris(12, ultra);
assert.equal(tickTetris(ultraIdle, 120_000), ultraIdle);
assert.equal(ultraIdle.elapsedMs, 0);
ok("Ultra chưa có input đầu thì timer chưa chạy");

const fourRows = Array.from({ length: T_H }, (_, row) =>
  Array.from({ length: T_W }, (_, column) =>
    row >= T_H - 4 && column >= 1 ? ("L" as const) : null,
  ),
);
const tetrisBefore: TetrisState = {
  ...newTetris(13),
  started: true,
  grid: fourRows,
  active: { type: "I", rot: 1, x: -2, y: T_H - 4 },
};
const tetrisAfter = moveTetris(tetrisBefore, "harddrop");
assert.equal(tetrisAfter.lines, 4);
assert.equal(tetrisAfter.score, 1200);
assert.deepEqual(tetrisAfter.lastClearRows, [16, 17, 18, 19]);
assert.ok(tetrisAfter.grid.flat().every((cell) => cell === null));
ok("I dựng xoá TETRIS 4 hàng: score 1200 + metadata FX đúng");

const holdStart = newTetris(14);
const first = holdStart.active.type;
const second = holdStart.next;
const held = moveTetris(holdStart, "hold");
assert.equal(held.hold, first);
assert.equal(held.active.type, second);
assert.equal(held.canHold, false);
assert.equal(moveTetris(held, "hold"), held);
const afterLock = moveTetris(held, "harddrop");
assert.equal(afterLock.canHold, true);
ok("Hold một lần mỗi quân, đổi quân đúng và mở lại sau lock");

assert.deepEqual(JSON.parse(JSON.stringify(afterLock)), afterLock);
ok("State mở rộng vẫn JSON-serializable");

console.log(`\n${n} smoke-solo-tetris checks passed ✅`);
