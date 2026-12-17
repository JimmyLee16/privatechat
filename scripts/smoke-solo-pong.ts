import assert from "node:assert/strict";
import { pongLevels } from "../lib/games/levels/defs/pong";
import {
  P_BALL_R,
  P_H,
  P_SPEED,
  P_W,
  launchPong,
  newPong,
  tickPong,
  type PongState,
} from "../lib/games/solo/pong";

let count = 0;
const ok = (name: string) => console.log(`  PASS ${++count}. ${name}`);
const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 0.000_001, `${actual} != ${expected}`);

function advance(state: PongState, seconds: number): PongState {
  let current = state;
  const steps = Math.ceil(seconds / 0.02);
  for (let i = 0; i < steps; i += 1) current = tickPong(current, 0.02);
  return current;
}

assert.equal(pongLevels.length, 10);
assert.equal(pongLevels[0]?.name, "Tập sự");
assert.equal(pongLevels[9]?.name, "Huyền thoại");
ok("10 màn từ Tập sự tới Huyền thoại");

for (let i = 0; i < pongLevels.length; i += 1) {
  assert.equal(pongLevels[i]?.id, i + 1);
  assert.equal(pongLevels[i]?.params?.theme, i % 3);
}
ok("id liên tục và 3 arena theme xoay vòng");

assert.deepEqual(
  pongLevels.map((def) => def.params.target),
  [5, 5, 5, 7, 7, 7, 7, 11, 11, 11],
);
ok("target tăng theo nhóm 5 / 7 / 11");

for (let i = 1; i < pongLevels.length; i += 1) {
  const prev = pongLevels[i - 1]!.params;
  const current = pongLevels[i]!.params;
  assert.ok(current.aiReactionMs < prev.aiReactionMs);
  assert.ok(current.aiMaxSpeed > prev.aiMaxSpeed);
  assert.ok(current.aiErrorPx < prev.aiErrorPx);
  assert.ok(current.ballSpeed > prev.ballSpeed);
}
ok("reaction giảm, tốc paddle/bóng tăng và sai số giảm theo màn");

const legacy = launchPong(newPong(5));
assert.equal(legacy.level, null);
near(Math.hypot(legacy.ball.vx, legacy.ball.vy), P_SPEED);
ok("newPong(seed) giữ chế độ và tốc bóng legacy");

const rookie = pongLevels[0]!;
const legend = pongLevels[9]!;
const initial = newPong(42, rookie);
assert.equal(initial.level?.target, 5);
assert.ok(Math.abs(initial.aiError) <= rookie.params.aiErrorPx);
near(Math.hypot(launchPong(initial).ball.vx, launchPong(initial).ball.vy), 270);
ok("level params đi vào serve và giới hạn seeded aim error");

let waiting: PongState = {
  ...launchPong(newPong(7, rookie)),
  ball: { x: 140, y: 410, vx: 100, vy: 0 },
  aiAimY: P_H / 2,
  aiReactionLeft: rookie.params.aiReactionMs / 1000,
};
waiting = { ...waiting, ai: { ...waiting.ai, y: P_H / 2 } };
const beforeReaction = advance(waiting, 0.2);
assert.equal(beforeReaction.aiAimY, P_H / 2);
assert.equal(beforeReaction.ai.y, P_H / 2);
const reacted = advance(beforeReaction, 0.3);
assert.notEqual(reacted.aiAimY, P_H / 2);
assert.ok(reacted.ai.y > P_H / 2);
ok("AI giữ mục tiêu cũ trước reaction delay rồi mới tracking");

const aimState: PongState = {
  ...newPong(9, legend),
  started: true,
  ball: { x: 150, y: 400, vx: 100, vy: 0 },
  aiError: 20,
  aiReactionLeft: 0,
  aiAimY: P_H / 2,
};
const aimed = tickPong(aimState, 0.01);
near(aimed.aiAimY, 420);
ok("reaction update áp dụng đúng aim error vào mục tiêu AI");

const speedState = (def: typeof rookie | typeof legend): PongState => ({
  ...newPong(11, def),
  started: true,
  ball: { x: 150, y: 400, vx: 100, vy: 0 },
  aiError: 0,
  aiReactionLeft: 0,
  aiAimY: P_H / 2,
});
const slow = tickPong(speedState(rookie), 0.01);
const fast = tickPong(speedState(legend), 0.01);
near(slow.ai.y - P_H / 2, rookie.params.aiMaxSpeed * 0.01);
near(fast.ai.y - P_H / 2, legend.params.aiMaxSpeed * 0.01);
assert.ok(fast.ai.y > slow.ai.y);
ok("max paddle speed được giữ đúng cap và tăng theo cấp");

const target = rookie.params.target;
const matchPoint: PongState = {
  ...newPong(3, rookie),
  started: true,
  playerScore: target - 1,
  ball: { x: P_W + P_BALL_R + 1, y: P_H / 2, vx: 300, vy: 0 },
};
const won = tickPong(matchPoint, 0.01);
assert.equal(won.playerScore, target);
assert.equal(won.over, true);
assert.equal(won.winner, "player");
assert.ok(won.events.some((event) => event.type === "score" && event.side === "player"));
ok("player đạt target → thắng và phát score event");

const aiMatchPoint: PongState = {
  ...newPong(3, rookie),
  started: true,
  aiScore: target - 1,
  ball: { x: -P_BALL_R - 1, y: 200, vx: -300, vy: 0 },
};
const lost = tickPong(aiMatchPoint, 0.01);
assert.equal(lost.aiScore, target);
assert.equal(lost.over, true);
assert.equal(lost.winner, "ai");
ok("AI đạt target → player thua");

const continued = tickPong(
  { ...matchPoint, playerScore: 0 },
  0.01,
);
assert.equal(continued.playerScore, 1);
assert.equal(continued.over, false);
assert.equal(continued.ball.x, P_W / 2);
assert.equal(continued.ball.y, P_H / 2);
ok("điểm chưa chạm target → phát lại giữa sân, trận tiếp tục");

assert.deepEqual(newPong(99, legend), newPong(99, legend));
assert.deepEqual(
  JSON.parse(JSON.stringify(reacted)) as PongState,
  reacted,
);
ok("state deterministic và JSON-serializable");

console.log(`\n${count} smoke-solo-pong checks passed`);
