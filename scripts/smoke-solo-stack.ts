// Smoke test level/physics Stack. Chạy: npx tsx scripts/smoke-solo-stack.ts

import assert from "node:assert";
import type { LevelDef } from "../lib/games/levels/types";
import { stackLevels } from "../lib/games/levels/defs/stack";
import {
  STACK_MAX_SPEED,
  STACK_PERFECT_TOLERANCE,
  STACK_START_SPEED,
  STACK_W,
  dropStack,
  newStack,
  tickStack,
  type StackState,
} from "../lib/games/solo/stack";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);

function param(def: LevelDef, key: string): number {
  const value = def.params?.[key];
  assert.equal(typeof value, "number");
  return value as number;
}

function perfectDrop(state: StackState) {
  const below = state.blocks[state.blocks.length - 1]!;
  return dropStack({
    ...state,
    current: { ...state.current, x: below.x },
  });
}

// 20 defs: id/goal/speed tăng đều, đúng ngưỡng 8→40 và gió từ màn 10.
assert.equal(stackLevels.length, 20);
assert.equal(param(stackLevels[0]!, "goalHeight"), 8);
assert.equal(param(stackLevels[19]!, "goalHeight"), 40);
ok("20 level defs, goalHeight chạy 8→40");

for (let i = 0; i < stackLevels.length; i += 1) {
  const def = stackLevels[i]!;
  assert.equal(def.id, i + 1);
  assert.equal(def.par?.score, param(def, "goalHeight"));
  assert.equal(param(def, "wind"), def.id >= 10 ? 1 : 0);
  assert.ok(param(def, "startWidth") > 0);
  if (i > 0) {
    const previous = stackLevels[i - 1]!;
    assert.ok(param(def, "goalHeight") > param(previous, "goalHeight"));
    assert.ok(param(def, "speedFactor") > param(previous, "speedFactor"));
  }
}
ok("id/goal/speed ramp tăng dần; par.score=goalHeight; wind chỉ từ màn 10");

const first = newStack(42, stackLevels[0]!);
assert.equal(first.goalHeight, 8);
assert.equal(first.current.speed, STACK_START_SPEED * 0.82);
assert.equal(first.current.w, 110);
assert.equal(first.wind, false);
ok("newStack(seed, def) áp dụng goal/speed/startWidth/wind");

const classic = newStack(7);
assert.equal(classic.goalHeight, undefined);
assert.equal(classic.current.speed, STACK_START_SPEED);
assert.equal(classic.completed, false);
ok("newStack(seed) giữ chế độ classic vô hạn");

// PERFECT snap theo tầng dưới, không cắt và tăng combo.
let accurate = newStack(3, {
  id: 90,
  name: "Test",
  params: { goalHeight: 5, speedFactor: 1, wind: 0 },
});
const base = accurate.blocks[0]!;
accurate = {
  ...accurate,
  current: { ...accurate.current, x: base.x + STACK_PERFECT_TOLERANCE / 2 },
};
const perfect = dropStack(accurate);
assert.equal(perfect.perfect, true);
assert.equal(perfect.cutPart, null);
assert.equal(perfect.state.blocks[1]!.w, base.w);
assert.equal(perfect.state.blocks[1]!.x, base.x);
assert.equal(perfect.state.combo, 1);
assert.equal(perfect.state.perfects, 1);
ok("drop trong tolerance → PERFECT, snap full width, không debris");

const secondPerfect = perfectDrop(perfect.state);
assert.equal(secondPerfect.state.combo, 2);
assert.equal(secondPerfect.state.perfects, 2);
ok("PERFECT liên tiếp tăng combo và tổng perfect");

// Ngoài tolerance vẫn cắt như classic và reset combo.
const belowForCut = secondPerfect.state.blocks.at(-1)!;
const imperfect = dropStack({
  ...secondPerfect.state,
  current: {
    ...secondPerfect.state.current,
    x: belowForCut.x + STACK_PERFECT_TOLERANCE * 4,
  },
});
assert.equal(imperfect.perfect, false);
assert.ok(imperfect.cutPart);
assert.ok(imperfect.state.blocks.at(-1)!.w < belowForCut.w);
assert.equal(imperfect.state.combo, 0);
ok("drop lệch → mất width, có cutPart, combo reset");

const calmDef: LevelDef = {
  id: 91,
  name: "Calm",
  params: { goalHeight: 8, speedFactor: 1, wind: 0 },
};
const windDef: LevelDef = {
  ...calmDef,
  id: 92,
  params: { ...calmDef.params, wind: 1 },
};
const calm = newStack(11, calmDef);
const windy = newStack(11, windDef);
const calmTick = tickStack(calm, 0.2);
const windyTick = tickStack(windy, 0.2);
assert.notEqual(windyTick.current.x, calmTick.current.x);
assert.equal(windyTick.elapsed, 0.2);
ok("wind=1 tạo drift khác wind=0 và elapsed deterministic");

let bounded = windy;
for (let i = 0; i < 600; i += 1) bounded = tickStack(bounded, 1 / 60);
assert.ok(bounded.current.x >= 0);
assert.ok(bounded.current.x + bounded.current.w <= STACK_W + 1e-8);
ok("drift gió vẫn phản xạ và nằm trong biên sau 600 tick");

assert.equal(tickStack(bounded, 0), bounded);
assert.equal(tickStack(bounded, Number.NaN), bounded);
ok("dt không hợp lệ là no-op");

// Mọi level đều kết thúc đúng tại goal bằng chuỗi PERFECT.
for (const def of stackLevels) {
  let state = newStack(123, def);
  const goal = param(def, "goalHeight");
  while (!state.completed && !state.over) {
    const dropped = perfectDrop(state);
    assert.equal(dropped.perfect, true);
    state = dropped.state;
  }
  assert.equal(state.score, goal);
  assert.equal(state.completed, true);
  assert.equal(state.over, false);
  assert.equal(tickStack(state, 1), state);
  assert.equal(dropStack(state).state, state);
}
ok("cả 20 màn completed đúng tại goal; completed → tick/drop no-op");

const missed = dropStack({
  ...newStack(5, calmDef),
  current: { ...newStack(5, calmDef).current, x: STACK_W + 20 },
});
assert.equal(missed.state.over, true);
assert.equal(missed.state.completed, false);
assert.equal(missed.perfect, false);
assert.equal(missed.cutPart?.w, missed.state.current.w);
ok("miss hoàn toàn → game over và toàn bộ khối thành debris");

const maxed = newStack(8, {
  id: 93,
  name: "Max",
  params: { goalHeight: 100, speedFactor: 2, wind: 0 },
});
let speedState = maxed;
for (let i = 0; i < 50; i += 1) speedState = perfectDrop(speedState).state;
assert.equal(speedState.current.speed, STACK_MAX_SPEED * 2);
ok("tốc độ tăng theo drop nhưng clamp theo speedFactor");

console.log(`\n${n} smoke-solo-stack checks passed ✅`);
