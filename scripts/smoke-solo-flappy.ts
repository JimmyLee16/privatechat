import assert from "node:assert";
import { flappyLevels } from "../lib/games/levels/defs/flappy";
import {
  F_BIRD_R,
  F_BIRD_X,
  F_GAP,
  F_GROUND,
  F_H,
  F_PIPE_EVERY,
  F_PIPE_MOVE,
  F_PIPE_W,
  F_SPEED,
  F_W,
  flap,
  newFlappy,
  tick,
  type FlappyState,
} from "../lib/games/solo/flappy";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);
const num = (index: number, key: string): number =>
  Number(flappyLevels[index]!.params![key]);

assert.equal(flappyLevels.length, 10);
assert.deepEqual(flappyLevels.map((level) => level.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
ok("10 level defs, id liên tục 1..10");

assert.equal(num(0, "gap"), 132);
assert.equal(num(9, "gap"), 100);
assert.equal(num(0, "speed"), 130);
assert.equal(num(9, "speed"), 190);
assert.equal(num(0, "pipeEvery"), 1.9);
assert.equal(num(9, "pipeEvery"), 1.5);
assert.equal(num(0, "targetScore"), 5);
assert.equal(num(9, "targetScore"), 15);
ok("gap/speed/spawn/target đạt đúng hai đầu ramp");

for (let i = 1; i < flappyLevels.length; i += 1) {
  assert.ok(num(i, "gap") <= num(i - 1, "gap"));
  assert.ok(num(i, "speed") >= num(i - 1, "speed"));
  assert.ok(num(i, "pipeEvery") <= num(i - 1, "pipeEvery"));
  assert.ok(num(i, "targetScore") >= num(i - 1, "targetScore"));
}
ok("độ khó tăng đơn điệu qua toàn bộ 10 màn");

for (let i = 0; i < flappyLevels.length; i += 1) {
  assert.equal(num(i, "movingPipes"), i >= 3 ? 1 : 0);
  assert.ok(num(i, "theme") >= 0 && num(i, "theme") <= 3);
  const state = newFlappy(flappyLevels[i]);
  assert.equal(state.gap, num(i, "gap"));
  assert.equal(state.speed, num(i, "speed"));
  assert.equal(state.pipeEvery, num(i, "pipeEvery"));
  assert.equal(state.targetScore, num(i, "targetScore"));
  assert.equal(state.movingPipes, i >= 3);
}
ok("params được nạp vào state; ống chuyển động bắt đầu từ màn 4");

const classic = newFlappy();
assert.equal(classic.gap, F_GAP);
assert.equal(classic.speed, F_SPEED);
assert.equal(classic.pipeEvery, F_PIPE_EVERY);
assert.equal(classic.targetScore, 0);
assert.equal(classic.completed, false);
ok("newFlappy() không tham số giữ nguyên endless mặc định");

for (let i = 0; i < flappyLevels.length; i += 1) {
  const started = { ...flap(newFlappy(flappyLevels[i])), t: 0.39, y: 210 };
  const spawned = tick(started, 0.02, () => 0.5);
  const pipe = spawned.pipes[0]!;
  const gap = spawned.gap;
  assert.ok(pipe, `màn ${i + 1} phải spawn ống`);
  assert.ok(pipe.gapY - gap / 2 >= 36);
  assert.ok(pipe.gapY + gap / 2 <= F_H - F_GROUND - 36);
}
ok("mọi khe ống sinh ra đều nằm trong biên an toàn");

let moving: FlappyState = {
  ...flap(newFlappy(flappyLevels[3])),
  y: 210,
  pipes: [{ x: F_W + 80, gapY: 220, baseGapY: 220, movePhase: 0, scored: false }],
};
const positions: number[] = [];
for (let i = 0; i < 8; i += 1) {
  moving = tick(moving, 0.05, () => 0.5);
  positions.push(moving.pipes[0]!.gapY);
  assert.ok(Math.abs(moving.pipes[0]!.gapY - 220) <= F_PIPE_MOVE + 0.0001);
}
assert.ok(Math.max(...positions) - Math.min(...positions) > 5);
ok("ống màn 4 dao động sin và biên độ không vượt ±20px");

const stationary = tick({
  ...flap(newFlappy(flappyLevels[0])),
  y: 210,
  pipes: [{ x: F_W + 80, gapY: 220, scored: false }],
}, 0.05, () => 0.5);
assert.equal(stationary.pipes[0]!.gapY, 220);
ok("màn 1–3 giữ tâm khe ống cố định");

const first = flappyLevels[0]!;
let winning = {
  ...flap(newFlappy(first)),
  y: 220,
  vy: 0,
  score: num(0, "targetScore") - 1,
  pipes: [{
    x: F_BIRD_X - F_BIRD_R - F_PIPE_W + 1,
    gapY: 220,
    scored: false,
  }],
};
winning = tick(winning, 0.05, () => 0.5);
assert.equal(winning.score, num(0, "targetScore"));
assert.equal(winning.completed, true);
assert.equal(winning.over, false);
assert.strictEqual(tick(winning, 1), winning);
assert.strictEqual(flap(winning), winning);
ok("đạt targetScore → completed, không tính là chết và physics dừng");

let endless = {
  ...flap(newFlappy()),
  y: 220,
  vy: 0,
  pipes: [{
    x: F_BIRD_X - F_BIRD_R - F_PIPE_W + 1,
    gapY: 220,
    scored: false,
  }],
};
endless = tick(endless, 0.05, () => 0.5);
assert.equal(endless.score, 1);
assert.equal(endless.completed, false);
ok("state endless cũ ghi điểm nhưng không tự qua màn");

console.log(`\n${n} smoke-solo-flappy checks passed ✅`);
