// Smoke test Whack levels/types — chạy: npx tsx scripts/smoke-solo-whack.ts

import assert from "node:assert/strict";
import { whackLevels } from "../lib/games/levels/defs/whack";
import type { LevelDef } from "../lib/games/levels/types";
import {
  newWhack,
  parseWhackTypeWeights,
  tickWhack,
  WHACK_LIVES,
  WHACK_POINTS,
  whackAt,
} from "../lib/games/solo/whack";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);

function testDef(typeWeights: string, targetScore = 30): LevelDef {
  return {
    id: 99,
    name: "Test",
    params: {
      durationSec: 2,
      spawnInterval: 400,
      upTimeMs: 1_000,
      typeWeights,
      targetScore,
    },
  };
}

assert.equal(whackLevels.length, 12);
assert.deepEqual(
  whackLevels.map((def) => def.id),
  Array.from({ length: 12 }, (_, index) => index + 1),
);
ok("12 wave, id liên tục 1–12");

for (const def of whackLevels) {
  const params = def.params!;
  assert.equal(typeof params.durationSec, "number");
  assert.equal(typeof params.spawnInterval, "number");
  assert.equal(typeof params.upTimeMs, "number");
  assert.equal(typeof params.targetScore, "number");
  assert.equal(typeof params.typeWeights, "string");
  const weights = parseWhackTypeWeights(params.typeWeights as string);
  assert.equal(
    Object.values(weights).reduce((sum, value) => sum + value, 0),
    100,
    `weights màn ${def.id}`,
  );
  assert.ok(weights.golden > 0 && weights.golden <= 2);
  const state = newWhack(42, def);
  assert.equal(state.level, def.id);
  assert.equal(state.durationMs, Number(params.durationSec) * 1_000);
  assert.equal(state.targetScore, params.targetScore);
  assert.equal(state.lives, WHACK_LIVES);
  assert.ok(state.events.every((event) => event.kind && event.ttl >= 180));
  assert.deepEqual(newWhack(42, def), state);
}
ok("Mọi def parse, deterministic, có 3 mạng và golden luôn hiếm");

for (let i = 1; i < whackLevels.length; i += 1) {
  const prev = whackLevels[i - 1]!;
  const curr = whackLevels[i]!;
  assert.ok(Number(curr.params!.targetScore) > Number(prev.params!.targetScore));
  assert.ok(Number(curr.params!.spawnInterval) < Number(prev.params!.spawnInterval));
  assert.ok(Number(curr.params!.upTimeMs) < Number(prev.params!.upTimeMs));
  const before = parseWhackTypeWeights(prev.params!.typeWeights as string);
  const after = parseWhackTypeWeights(curr.params!.typeWeights as string);
  assert.ok(after.fast > before.fast);
  assert.ok(after.armored > before.armored);
  assert.ok(after.bomb > before.bomb);
}
ok("Target tăng, spawn/up-time và fast/armored/bomb ramp đúng");

assert.deepEqual(parseWhackTypeWeights("normal:70,fast:15,armored:10,bomb:5"), {
  normal: 70,
  fast: 15,
  armored: 10,
  bomb: 5,
  golden: 0,
});
assert.equal(parseWhackTypeWeights("không-hợp-lệ").normal, 100);
ok("Type weights parse đúng và fallback an toàn");

const normal = newWhack(5, testDef("normal:100"));
const fast = newWhack(5, testDef("fast:100"));
assert.equal(normal.events[0]!.ttl, 1_000);
assert.equal(fast.events[0]!.ttl, 520);
ok("Fast có up-time ngắn hơn nhiều so với normal");

const armorStart = newWhack(7, testDef("armored:100"));
const armorEvent = armorStart.events[0]!;
assert.equal(armorEvent.hp, 2);
const clang = whackAt(armorStart, armorEvent.cell, armorEvent.born + 1);
assert.equal(clang.events[0]!.hp, 1);
assert.equal(clang.events[0]!.resolved, null);
assert.equal(clang.score, 0);
assert.equal(clang.hits, 1);
const armorHit = whackAt(clang, armorEvent.cell, armorEvent.born + 2);
assert.equal(armorHit.events[0]!.resolved, "hit");
assert.equal(armorHit.score, WHACK_POINTS.armored);
assert.equal(armorHit.hits, 2);
assert.equal(armorHit.lives, 3);
ok("Armored: hit 1 phá mũ chưa điểm, hit 2 resolve và +30");

const bombStart = newWhack(8, testDef("bomb:100"));
const bombEvent = bombStart.events[0]!;
const bombed = whackAt(bombStart, bombEvent.cell, bombEvent.born + 1);
assert.equal(bombed.lives, 2);
assert.equal(bombed.score, 0);
assert.equal(bombed.hits, 0);
assert.equal(bombed.over, false);
const lethal = whackAt(
  { ...bombStart, lives: 1 },
  bombEvent.cell,
  bombEvent.born + 1,
);
assert.equal(lethal.lives, 0);
assert.equal(lethal.over, true);
assert.equal(lethal.completed, false);
ok("Bomb không cộng điểm/hit, mất 1 mạng và hết mạng thì thua");

const goldenStart = newWhack(9, testDef("golden:100"));
const goldenEvent = goldenStart.events[0]!;
const goldenHit = whackAt(goldenStart, goldenEvent.cell, goldenEvent.born + 1);
assert.equal(goldenHit.score, WHACK_POINTS.golden);
assert.equal(goldenHit.lives, 3);
ok("Golden cho bonus 50 và không đổi mạng");

const escapeStart = newWhack(10, testDef("normal:100"));
const firstNormal = escapeStart.events[0]!;
const escaped = tickWhack(
  { ...escapeStart, combo: 4 },
  firstNormal.born + firstNormal.ttl + 1,
);
assert.equal(escaped.events[0]!.resolved, "escaped");
assert.equal(escaped.lives, 3);
assert.equal(escaped.combo, 0);
assert.equal(escaped.escaped, 1);
ok("Normal thoát: mất combo nhưng không mất mạng");

const safeBombStart = newWhack(11, testDef("bomb:100"));
const firstBomb = safeBombStart.events[0]!;
const safeBomb = tickWhack(
  { ...safeBombStart, combo: 4 },
  firstBomb.born + firstBomb.ttl + 1,
);
assert.equal(safeBomb.events[0]!.resolved, "escaped");
assert.equal(safeBomb.combo, 4);
assert.equal(safeBomb.lives, 3);
ok("Tránh bom thành công không phạt combo/mạng");

const shortDef: LevelDef = {
  ...testDef("normal:100", 30),
  params: { ...testDef("normal:100", 30).params, durationSec: 1 },
};
const underTarget = tickWhack(
  { ...newWhack(12, shortDef), score: 29, lives: 2 },
  1_000,
);
assert.equal(underTarget.over, true);
assert.equal(underTarget.completed, false);
const completed = tickWhack(
  { ...newWhack(12, shortDef), score: 30, lives: 1 },
  1_000,
);
assert.equal(completed.over, true);
assert.equal(completed.completed, true);
ok("Chỉ qua màn khi hết giờ + còn mạng + đạt target");

const legacy = newWhack(11);
assert.equal(legacy.score, undefined);
assert.equal(legacy.lives, undefined);
assert.equal(legacy.events[0]!.kind, undefined);
assert.deepEqual(newWhack(11), legacy);
assert.equal(JSON.parse(JSON.stringify(legacy)).events.length, legacy.events.length);
ok("API/state legacy vẫn tương thích và JSON-serializable");

console.log(`\n${n} smoke-solo-whack checks passed ✅`);
