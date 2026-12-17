// Smoke test Xâm lăng levels/boss/power-ups — chạy: npx tsx scripts/smoke-solo-invaders.ts
import assert from "node:assert/strict";
import { invadersLevels } from "../lib/games/levels/defs/invaders";
import {
  I_PLAYER_FIRE_INTERVAL,
  I_RAPID_FIRE_INTERVAL,
  applyLevel,
  invadersSpeed,
  newInvaders,
  rollInvaderPowerUp,
  startInvaders,
  tickInvaders,
  type InvaderPowerUpKind,
  type InvadersState,
} from "../lib/games/solo/invaders";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);
const started = (state: InvadersState) => startInvaders(state);

assert.equal(invadersLevels.length, 10);
assert.deepEqual(
  invadersLevels.map((level) => level.id),
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
);
assert.equal(new Set(invadersLevels.map((level) => level.id)).size, 10);
ok("10 LevelDef, id duy nhất và liên tục 1..10");

for (const def of invadersLevels) {
  const p = def.params!;
  assert.ok(Number(p.speedFactor) > 0);
  assert.ok(Number(p.enemyFireRate) > 0);
  assert.ok(Number(p.enemyBulletSpeed) > 0);
  assert.ok(Number.isInteger(p.enemyHp) && Number(p.enemyHp) >= 1);
  if (p.boss === true) assert.ok(Number(p.bossHp) >= 20);
  else assert.ok(Number(p.rows) >= 3 && Number(p.rows) <= 4);
}
assert.deepEqual(
  invadersLevels.filter((level) => level.params?.boss === true).map((level) => level.id),
  [5, 10],
);
ok("params hợp lệ; boss đúng và chỉ ở màn 5/10");

for (let i = 1; i < invadersLevels.length; i++) {
  assert.ok(
    Number(invadersLevels[i]!.params!.speedFactor) >=
      Number(invadersLevels[i - 1]!.params!.speedFactor),
  );
  assert.ok(
    Number(invadersLevels[i]!.params!.enemyBulletSpeed) >=
      Number(invadersLevels[i - 1]!.params!.enemyBulletSpeed),
  );
}
assert.ok(invadersSpeed(2, 0) > invadersSpeed(1, 0));
assert.ok(invadersSpeed(1, 5) > invadersSpeed(1, 0));
ok("độ khó/tốc độ tăng theo level và số quái đã hạ");

const normal = newInvaders(42, invadersLevels[0]);
assert.equal(normal.enemies.length, 20);
assert.equal(normal.params.rows, 4);
assert.equal(normal.params.enemyHp, 1);
assert.equal(normal.boss, null);
assert.equal(normal.completed, false);
ok("LevelDef wave tạo 4 hàng/20 quái, không boss ở màn thường");

const boss5 = newInvaders(42, invadersLevels[4]);
const boss10 = newInvaders(42, invadersLevels[9]);
assert.equal(boss5.enemies.length, 0);
assert.equal(boss5.boss?.maxHp, 30);
assert.equal(boss10.boss?.maxHp, 60);
assert.equal(boss5.params.enemyBulletSpeed, 210);
assert.equal(boss10.params.enemyBulletSpeed, 270);
ok("boss thay wave và nạp HP/tốc độ đạn riêng ở màn 5/10");

const dropsA = Array.from({ length: 120 }, (_, i) => rollInvaderPowerUp(99, i));
const dropsB = Array.from({ length: 120 }, (_, i) => rollInvaderPowerUp(99, i));
assert.deepEqual(dropsA, dropsB);
assert.deepEqual(new Set(dropsA.filter(Boolean)), new Set(["double", "rapid", "shield"]));
assert.equal(rollInvaderPowerUp(99, 0, 0), null);
assert.notEqual(rollInvaderPowerUp(99, 0, 1), null);
ok("drop deterministic theo seed/killIndex; đủ 3 loại và chance clamp");

function collect(kind: InvaderPowerUpKind): InvadersState {
  const base = started(newInvaders(7, invadersLevels[0]));
  return tickInvaders(
    {
      ...base,
      powerUps: [{ id: 1, kind, x: base.ship.x, y: base.ship.y, vy: 0 }],
    },
    0.001,
  );
}
const double = collect("double");
assert.equal(double.doubleShot, true);
assert.ok(double.events.some((event) => event.type === "pickup" && event.kind === "double"));
const doubleShot = tickInvaders(
  { ...double, playerBullets: [], fireAcc: I_PLAYER_FIRE_INTERVAL },
  0.001,
);
assert.equal(doubleShot.playerBullets.length, 2);
ok("nhặt ×2 kích hoạt đạn đôi và phát pickup event");

const rapid = collect("rapid");
assert.ok(rapid.rapidLeft > 7.9 && rapid.rapidLeft <= 8);
const rapidShot = tickInvaders(
  { ...rapid, playerBullets: [], fireAcc: I_RAPID_FIRE_INTERVAL },
  0.001,
);
assert.ok(rapidShot.playerBullets.length >= 1);
ok("nhặt N kích hoạt rapid-fire có thờ i hạn 8 giây");

const shield = collect("shield");
assert.equal(shield.shield, true);
const shieldHit = tickInvaders(
  {
    ...shield,
    enemyBullets: [{ x: shield.ship.x, y: shield.ship.y, vy: 0 }],
  },
  0.001,
);
assert.equal(shieldHit.lives, 3);
assert.equal(shieldHit.shield, false);
assert.ok(shieldHit.events.some((event) => event.type === "playerHit" && event.shielded));
const hullHit = tickInvaders(
  {
    ...shieldHit,
    enemyBullets: [{ x: shieldHit.ship.x, y: shieldHit.ship.y, vy: 0 }],
  },
  0.001,
);
assert.equal(hullHit.lives, 2);
ok("khiên hấp thụ đúng 1 hit; hit kế tiếp mới trừ mạng");

const clearBase = started(newInvaders(11, invadersLevels[0]));
const lastEnemy = clearBase.enemies[0]!;
const cleared = tickInvaders(
  {
    ...clearBase,
    enemies: [lastEnemy],
    playerBullets: [{ x: lastEnemy.x, y: lastEnemy.y, vy: 0 }],
  },
  0.001,
);
assert.equal(cleared.completed, true);
assert.equal(cleared.over, false);
assert.ok(cleared.events.some((event) => event.type === "levelComplete"));
assert.equal(tickInvaders(cleared, 1), cleared);
ok("dọn wave hoàn thành LevelDef và tick sau clear là no-op");

const legacyBase = started(newInvaders(11));
const legacyEnemy = legacyBase.enemies[0]!;
const legacyNext = tickInvaders(
  {
    ...legacyBase,
    enemies: [legacyEnemy],
    playerBullets: [{ x: legacyEnemy.x, y: legacyEnemy.y, vy: 0 }],
  },
  0.001,
);
assert.equal(legacyNext.level, 2);
assert.equal(legacyNext.completed, false);
assert.equal(legacyNext.enemies.length, 15);
ok("legacy newInvaders(seed) vẫn endless và tự tăng màn như cũ");

const spreadBase = started(newInvaders(15, invadersLevels[4]));
const spread = tickInvaders(
  { ...spreadBase, enemyFireAcc: 1 / spreadBase.params.enemyFireRate },
  0.001,
);
assert.equal(spread.enemyBullets.length, 3);
assert.ok(spread.enemyBullets.some((bullet) => (bullet.vx ?? 0) < 0));
assert.ok(spread.enemyBullets.some((bullet) => (bullet.vx ?? 0) > 0));
ok("boss bắn spread 3 tia có vận tốc ngang đối xứng");

const bossKillBase = started(newInvaders(16, invadersLevels[4]));
const boss = bossKillBase.boss!;
const bossKilled = tickInvaders(
  {
    ...bossKillBase,
    boss: { ...boss, hp: 1 },
    playerBullets: [{ x: boss.x, y: boss.y, vy: 0 }],
  },
  0.001,
);
assert.equal(bossKilled.boss, null);
assert.equal(bossKilled.completed, true);
assert.equal(bossKilled.score, 600);
assert.ok(bossKilled.events.some((event) => event.type === "kill" && event.boss));
ok("hạ boss phát kill event, cộng điểm và hoàn thành màn");

const carried = applyLevel(
  {
    ...cleared,
    score: 777,
    lives: 2,
    doubleShot: true,
    rapidLeft: 4,
    shield: true,
    elapsed: 30,
  },
  invadersLevels[5],
);
assert.equal(carried.level, 6);
assert.equal(carried.score, 777);
assert.equal(carried.levelStartScore, 777);
assert.equal(carried.lives, 2);
assert.equal(carried.doubleShot, true);
assert.equal(carried.rapidLeft, 4);
assert.equal(carried.shield, true);
assert.equal(carried.elapsed, 0);
assert.equal(carried.completed, false);
ok("applyLevel giữ score/lives/power-ups trong run, reset timer màn");

console.log(`\n${n} smoke-solo-invaders checks passed ✅`);
