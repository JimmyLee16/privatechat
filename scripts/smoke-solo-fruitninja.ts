// Smoke test Fruit Ninja levels + pure frenzy/level rules.
// Run: npx tsx scripts/smoke-solo-fruitninja.ts

import assert from "node:assert/strict";
import { fruitninjaLevels } from "../lib/games/levels/defs/fruitninja";
import type { LevelDef } from "../lib/games/levels/types";
import {
  FN_COMBO_WINDOW,
  FN_FRENZY_COMBO,
  FN_FRENZY_DURATION,
  FN_FRENZY_SPAWN_FACTOR,
  FN_FRENZY_TIME_SCALE,
  FN_SPAWN_MIN,
  FN_SPAWN_START,
  fruitNinjaSpawnInterval,
  newFruitNinja,
  registerFruitNinjaCombo,
  slashFruitNinja,
  tickFruitNinja,
  type FruitNinjaFruit,
  type FruitNinjaState,
} from "../lib/games/solo/fruitninja";

let n = 0;
const ok = (name: string) => console.log(`  ok ${++n}. ${name}`);
const numberParam = (def: LevelDef, key: string): number => {
  const value = def.params?.[key];
  assert.equal(typeof value, "number", `Màn ${def.id}: ${key} phải là number`);
  return value as number;
};

assert.equal(fruitninjaLevels.length, 12);
assert.deepEqual(
  fruitninjaLevels.map((def) => def.id),
  Array.from({ length: 12 }, (_, i) => i + 1),
);
assert.equal(new Set(fruitninjaLevels.map((def) => def.id)).size, 12);
ok("12 defs với id duy nhất, liên tục 1–12");

const validFruit = new Set([
  "watermelon",
  "orange",
  "apple",
  "lemon",
  "kiwi",
  "strawberry",
]);
for (let i = 0; i < fruitninjaLevels.length; i += 1) {
  const def = fruitninjaLevels[i]!;
  const duration = numberParam(def, "durationSec");
  const interval = numberParam(def, "spawnInterval");
  const bombs = numberParam(def, "bombChance");
  const target = numberParam(def, "targetScore");
  assert.ok(duration > 0 && interval > 0 && target > 0);
  assert.ok(bombs >= 0 && bombs < 1);
  assert.ok(
    (duration / interval) * (1 - bombs) > target,
    `Màn ${def.id}: target vượt lượng trái ước tính`,
  );
  assert.equal(def.par?.score, target);
  assert.ok((def.par?.timeMs ?? 0) < duration * 1000);
  const mix = String(def.params?.fruitMix ?? "").split(",");
  assert.ok(mix.length >= 3 && mix.every((kind) => validFruit.has(kind)));
  if (i > 0) {
    const previous = fruitninjaLevels[i - 1]!;
    assert.ok(duration >= numberParam(previous, "durationSec"));
    assert.ok(interval < numberParam(previous, "spawnInterval"));
    assert.ok(bombs > numberParam(previous, "bombChance"));
    assert.ok(target > numberParam(previous, "targetScore"));
  }
}
ok(
  "duration/target/bombs tăng, spawn interval giảm; target khả thi và fruit mix hợp lệ",
);

for (const def of fruitninjaLevels) {
  const state = newFruitNinja(123, def);
  assert.equal(state.levelId, def.id);
  assert.equal(state.durationSec, numberParam(def, "durationSec"));
  assert.equal(state.spawnInterval, numberParam(def, "spawnInterval"));
  assert.equal(state.bombChance, numberParam(def, "bombChance"));
  assert.equal(state.targetScore, numberParam(def, "targetScore"));
  assert.equal(state.nextSpawn, state.spawnInterval);
}
ok("Mọi LevelDef được resolve vào state, nhịp spawn đầu đúng params");

assert.deepEqual(newFruitNinja(42), newFruitNinja(42));
assert.equal(newFruitNinja(42).durationSec, 0);
assert.equal(newFruitNinja(42).targetScore, 0);
assert.equal(fruitNinjaSpawnInterval(0), FN_SPAWN_START);
assert.equal(fruitNinjaSpawnInterval(60), FN_SPAWN_MIN);
assert.equal(fruitNinjaSpawnInterval(600), FN_SPAWN_MIN);
ok("Legacy endless deterministic và spawn ramp 0.9s → 0.55s không đổi");

const combo2 = registerFruitNinjaCombo(
  { combo: 0, lastCutAt: -1000, frenzyUntil: 0 },
  0,
  2,
);
assert.equal(combo2.combo, 2);
assert.equal(combo2.frenzyStarted, false);
const combo5 = registerFruitNinjaCombo(combo2, FN_COMBO_WINDOW / 2, 3);
assert.equal(combo5.combo, FN_FRENZY_COMBO);
assert.equal(combo5.frenzyStarted, true);
assert.equal(combo5.frenzyUntil, FN_COMBO_WINDOW / 2 + FN_FRENZY_DURATION);
const combo6 = registerFruitNinjaCombo(combo5, 1, 1);
assert.equal(combo6.combo, 6);
assert.equal(combo6.frenzyStarted, false);
assert.equal(combo6.frenzyUntil, combo5.frenzyUntil);
ok("Combo cộng dồn trong window; mốc 5 mở đúng 3s và không tự gia hạn");

const expired = registerFruitNinjaCombo(combo6, 5, 0);
assert.equal(expired.combo, 0);
const retriggered = registerFruitNinjaCombo(
  { ...expired, frenzyUntil: 0 },
  10,
  5,
);
assert.equal(retriggered.frenzyStarted, true);
assert.equal(retriggered.frenzyUntil, 13);
ok("Combo hết hạn reset; chuỗi mới có thể mở frenzy mới");

const testDef: LevelDef = {
  id: 99,
  name: "Test",
  params: { durationSec: 30, spawnInterval: 1, bombChance: 0, targetScore: 50 },
};
const fruitAt = (id: number, x: number, y = 250): FruitNinjaFruit => ({
  id,
  x,
  y,
  vx: 0,
  vy: -100,
  r: 20,
  color: "#f43f5e",
  kind: "fruit",
  fruitKind: "watermelon",
  alive: true,
});
const fiveFruit: FruitNinjaState = {
  ...newFruitNinja(7, testDef),
  started: true,
  fruits: [0, 1, 2, 3, 4].map((index) => fruitAt(index + 1, 140 + index * 20)),
};
const frenzy = slashFruitNinja(fiveFruit, [
  { x: 100, y: 250 },
  { x: 260, y: 250 },
]);
assert.equal(frenzy.cutFruits.length, 5);
assert.equal(frenzy.state.combo, 5);
assert.equal(frenzy.state.frenzyUntil, 3);
assert.equal(frenzy.state.nextSpawn, FN_FRENZY_SPAWN_FACTOR);
ok("Một nhát 5 trái kích frenzy và đẩy spawn burst ngay");

const flying: FruitNinjaState = {
  ...frenzy.state,
  fruits: [{ ...fruitAt(50, 180, 220), vy: -400 }],
  nextSpawn: 999,
};
const normal = tickFruitNinja(flying, 0.5, 1);
const slowed = tickFruitNinja(flying, 0.5, FN_FRENZY_TIME_SCALE);
assert.equal(normal.elapsed, slowed.elapsed);
assert.ok(slowed.fruits[0]!.y > normal.fruits[0]!.y);
assert.ok(Math.abs(slowed.fruits[0]!.vy - normal.fruits[0]!.vy) > 0);
ok("Slow-mo chỉ làm chậm physics, không làm chậm đồng hồ màn");

const targetDef: LevelDef = {
  ...testDef,
  params: { ...testDef.params, targetScore: 2 },
};
const target = slashFruitNinja(
  {
    ...newFruitNinja(9, targetDef),
    started: true,
    fruits: [fruitAt(1, 160), fruitAt(2, 200)],
  },
  [
    { x: 140, y: 250 },
    { x: 220, y: 250 },
  ],
).state;
assert.equal(target.over, true);
assert.equal(target.completed, true);
assert.equal(target.finishReason, "target");
ok("Đạt targetScore hoàn thành ngay, không chờ hết giờ");

const timedWin = tickFruitNinja(
  { ...newFruitNinja(11, targetDef), started: true, score: 2, nextSpawn: 999 },
  30,
);
assert.equal(timedWin.over, true);
assert.equal(timedWin.completed, true);
assert.equal(timedWin.finishReason, "target");
const timedOut = tickFruitNinja(
  { ...newFruitNinja(11, targetDef), started: true, nextSpawn: 999 },
  30,
);
assert.equal(timedOut.over, true);
assert.equal(timedOut.completed, false);
assert.equal(timedOut.finishReason, "time");
ok("Hết giờ: đủ target + còn mạng thắng, thiếu target thua");

const bomb = slashFruitNinja(
  {
    ...newFruitNinja(13, testDef),
    started: true,
    fruits: [{ ...fruitAt(1, 180), kind: "bomb", fruitKind: undefined }],
  },
  [{ x: 180, y: 250 }],
).state;
assert.equal(bomb.over, true);
assert.equal(bomb.completed, false);
assert.equal(bomb.finishReason, "bomb");
ok("Chém bom luôn fail, kể cả trong level không có target gần");

assert.doesNotThrow(() => JSON.stringify(frenzy.state));
assert.ok(Number.isFinite(frenzy.state.rngState));
ok("State level/frenzy vẫn JSON-serializable và deterministic");

console.log(`\n${n} smoke-solo-fruitninja checks passed`);
