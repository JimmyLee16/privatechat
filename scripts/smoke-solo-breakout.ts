// Smoke test Breakout levels/power-ups — chạy: npx tsx scripts/smoke-solo-breakout.ts

import assert from "node:assert/strict";
import { breakoutLevels } from "../lib/games/levels/defs/breakout";
import type { LevelDef } from "../lib/games/levels/types";
import {
  B_BALL_R,
  B_PADDLE_W,
  B_PADDLE_Y,
  B_POWERUP_H,
  B_SLOW_FACTOR,
  applyLevel,
  breakoutSpeed,
  launchBreakout,
  newBreakout,
  parseBreakoutLayout,
  tickBreakout,
  type BreakoutDrop,
  type BreakoutPowerUp,
  type BreakoutState,
} from "../lib/games/solo/breakout";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);
const testDef = (layout: string, id = 1): LevelDef => ({
  id,
  name: "Test",
  params: { layout, speedFactor: 1 },
});

assert.equal(breakoutLevels.length, 15);
assert.deepEqual(
  breakoutLevels.map((def) => def.id),
  Array.from({ length: 15 }, (_, i) => i + 1),
);
ok("15 defs, id liên tục 1–15");

let sawX = false;
let saw2 = false;
let saw3 = false;
let sawP = false;
for (const def of breakoutLevels) {
  const layout = def.params?.layout;
  const speedFactor = def.params?.speedFactor;
  if (typeof layout !== "string" || typeof speedFactor !== "number") {
    throw new Error(`Params màn ${def.id} không hợp lệ`);
  }
  assert.ok(/^[.123XP\n]+$/.test(layout!));
  for (const row of layout!.trim().split("\n")) assert.equal(row.length, 9);
  sawX ||= layout!.includes("X");
  saw2 ||= layout!.includes("2");
  saw3 ||= layout!.includes("3");
  sawP ||= layout!.includes("P");
  const bricks = parseBreakoutLayout(layout!);
  assert.ok(bricks.some((brick) => !brick.unbreakable), `màn ${def.id} thiếu gạch phá`);
  const state = newBreakout(42, def);
  assert.equal(state.level, def.id);
  assert.equal(state.speedFactor, speedFactor);
  assert.equal(state.bricks.length, bricks.length);
}
assert.ok(sawX && saw2 && saw3 && sawP);
ok("Mọi layout parse; đủ cơ chế HP 2/3, X và P");

const mappedHp = parseBreakoutLayout("12P", "1=2,2=3,P=1");
assert.deepEqual(mappedHp.map((brick) => brick.hp), [2, 3, 1]);
ok("hpMap string tuỳ chọn được parse và áp dụng");

const deterministicA = newBreakout(99, breakoutLevels[7]);
const deterministicB = newBreakout(99, breakoutLevels[7]);
assert.deepEqual(deterministicA, deterministicB);
assert.ok(deterministicA.bricks.some((brick) => brick.drop));
ok("Cùng seed + def → layout/drop deterministic");

const launched = launchBreakout(newBreakout(5, breakoutLevels[1]));
assert.ok(
  Math.abs(
    Math.hypot(launched.ball.vx, launched.ball.vy) -
      breakoutSpeed(2) * Number(breakoutLevels[1]!.params!.speedFactor),
  ) < 0.001,
);
ok("Launch áp dụng speedFactor và giữ ramp breakoutSpeed(level)");

function belowBrick(state: BreakoutState, brickIndex = 0): BreakoutState {
  const brick = state.bricks.filter((item) => !item.unbreakable)[brickIndex]!;
  return {
    ...state,
    launched: true,
    balls: undefined,
    ball: {
      id: 0,
      x: brick.x + brick.w / 2,
      y: brick.y + brick.h + B_BALL_R + 1,
      vx: 0,
      vy: -300,
    },
  };
}

let damaged = belowBrick(newBreakout(7, testDef("2")));
damaged = tickBreakout(damaged, 0.05);
assert.equal(damaged.bricks.length, 1);
assert.equal(damaged.bricks[0]!.hp, 1);
assert.equal(damaged.completed, false);
assert.ok(damaged.events.some((event) => event.type === "brick-hit"));
damaged = tickBreakout(belowBrick(damaged), 0.05);
assert.equal(damaged.bricks.length, 0);
assert.equal(damaged.completed, true);
assert.equal(damaged.over, true);
assert.ok(damaged.events.some((event) => event.type === "brick-break"));
ok("Gạch 2 HP nhận damage trước, vỡ sau và hoàn thành màn");

const steelDef = testDef("X1");
let steel = belowBrick(newBreakout(8, steelDef));
steel = tickBreakout(steel, 0.05);
assert.equal(steel.bricks.length, 1);
assert.equal(steel.bricks[0]!.unbreakable, true);
assert.equal(steel.completed, true);
ok("X không vỡ và không chặn điều kiện hoàn thành");

let capsule = belowBrick(newBreakout(11, testDef("P1")));
const forcedKind = capsule.bricks[0]!.drop;
assert.ok(forcedKind);
capsule = tickBreakout(capsule, 0.01);
assert.equal(capsule.powerUps.length, 1);
assert.equal(capsule.powerUps[0]!.kind, forcedKind);
ok("P vỡ → capsule đúng loại seeded bắt đầu rơi");

function withDrop(state: BreakoutState, kind: BreakoutPowerUp): BreakoutState {
  const drop: BreakoutDrop = {
    id: 500,
    kind,
    x: state.paddle.x + state.paddle.w / 2,
    y: B_PADDLE_Y - B_POWERUP_H / 2,
    vy: 110,
  };
  return {
    ...state,
    launched: true,
    over: false,
    completed: false,
    balls: undefined,
    ball: { id: 0, x: 180, y: 300, vx: 100, vy: 0 },
    powerUps: [drop],
  };
}

let wide = tickBreakout(withDrop(newBreakout(1, testDef("1")), "wide"), 0.02);
assert.ok(Math.abs(wide.paddle.w - B_PADDLE_W * 1.4) < 0.001);
assert.ok(wide.wideFor > 11.9 && wide.wideFor <= 12);
wide = tickBreakout({ ...wide, wideFor: 0.005, powerUps: [] }, 0.02);
assert.equal(wide.paddle.w, B_PADDLE_W);
assert.equal(wide.wideFor, 0);
ok("WIDE +40% trong 12s rồi tự khôi phục paddle");

let slow = tickBreakout(withDrop(newBreakout(1, testDef("1")), "slow"), 0.01);
assert.ok(Math.abs(slow.ball.vx - 100 * B_SLOW_FACTOR) < 0.001);
assert.ok(slow.slowFor > 9.9 && slow.slowFor <= 10);
slow = tickBreakout({ ...slow, slowFor: 0.005, powerUps: [] }, 0.01);
assert.ok(Math.abs(slow.ball.vx - 100) < 0.001);
assert.equal(slow.slowFor, 0);
ok("SLOW nhân vận tốc ×0.7 trong 10s rồi khôi phục");

const life = tickBreakout(withDrop(newBreakout(1, testDef("1")), "life"), 0.02);
assert.equal(life.lives, 4);
assert.equal(life.powerUps.length, 0);
ok("LIFE +1 mạng và capsule được thu");

let multi = tickBreakout(withDrop(newBreakout(1, testDef("1")), "multi"), 0.02);
assert.equal(multi.balls?.length, 3);
assert.equal(multi.ball, multi.balls![0]);
for (const ball of multi.balls!) {
  assert.ok(Math.abs(Math.hypot(ball.vx, ball.vy) - 100) < 0.001);
}
multi = tickBreakout(multi, 0.02);
assert.equal(multi.balls?.length, 3);
ok("MULTI tạo 3 bóng, giữ tốc độ và tick multi-ball ổn định");

const oneDropped = tickBreakout(
  {
    ...multi,
    balls: multi.balls!.map((ball, index) =>
      index === 0 ? { ...ball, y: 530, vy: 100 } : { ...ball, y: 300, vx: 0, vy: 0 },
    ),
  },
  0.01,
);
assert.equal(oneDropped.lives, 3);
assert.equal(oneDropped.balls?.length, 2);
assert.equal(oneDropped.launched, true);
ok("Một bóng rơi trong MULTI không trừ mạng");

const allDropped = tickBreakout(
  {
    ...multi,
    balls: multi.balls!.map((ball) => ({ ...ball, y: 530, vy: 100 })),
  },
  0.01,
);
assert.equal(allDropped.lives, 2);
assert.equal(allDropped.launched, false);
assert.equal(allDropped.balls, undefined);
ok("Bóng cuối rơi mới trừ mạng và glue một bóng");

const carried = applyLevel(
  { ...life, score: 456, lives: 2, completed: true, over: true },
  breakoutLevels[5]!,
);
assert.equal(carried.score, 456);
assert.equal(carried.lives, 2);
assert.equal(carried.level, 6);
assert.equal(carried.completed, false);
assert.equal(carried.over, false);
assert.equal(carried.launched, false);
ok("applyLevel giữ score/lives trong run, reset trạng thái màn");

const jsonRoundTrip = JSON.parse(JSON.stringify(multi)) as BreakoutState;
assert.equal(jsonRoundTrip.balls?.length, 3);
assert.ok(Number.isFinite(jsonRoundTrip.bricks[0]!.hp));
ok("State multi-ball/layout JSON-serializable");

console.log(`\n${n} smoke-solo-breakout checks passed ✅`);
