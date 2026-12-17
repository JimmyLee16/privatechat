// Smoke test Simon levels/reverse/speed. Chạy: npx tsx scripts/smoke-solo-simon.ts

import assert from "node:assert";
import { simonLevels } from "../lib/games/levels/defs/simon";
import {
  SIMON_MIN_PLAYBACK_MS,
  newSimon,
  simonAdd,
  simonExpectedPad,
  simonInput,
  simonPlaybackMs,
  type SimonGame,
} from "../lib/games/solo/simon";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);
const param = (index: number, key: string) => simonLevels[index]!.params?.[key];

// Signature classic không đổi: không def vẫn đúng state vô hạn nguyên bản.
{
  const { game, rnd } = newSimon(5);
  assert.deepEqual(game, { seq: [], inputPos: 0, phase: "show" });
  const added = simonAdd(game, rnd);
  assert.equal(added.seq.length, 1);
  assert.equal(added.goalRounds, undefined);
  assert.equal(added.mode, undefined);
  ok("newSimon(seed) giữ nguyên classic state và không có goal");
}

assert.equal(simonLevels.length, 12);
simonLevels.forEach((def, index) => {
  assert.equal(def.id, index + 1);
  assert.equal(def.par?.score, param(index, "goalRounds"));
  assert.ok(Number(def.par?.timeMs) > 0);
});
assert.equal(param(0, "goalRounds"), 5);
assert.equal(param(11, "goalRounds"), 20);
ok("12 defs liên tiếp; goal 5→20; par.score=goalRounds và có par time");

for (let i = 1; i < simonLevels.length; i += 1) {
  assert.ok(Number(param(i, "goalRounds")) > Number(param(i - 1, "goalRounds")));
  assert.ok(Number(param(i, "playbackMs")) < Number(param(i - 1, "playbackMs")));
}
ok("goalRounds tăng và playbackMs giảm qua từng màn (speed ramp)");

assert.ok(simonLevels.slice(0, 9).every((def) => def.params?.mode === "classic"));
assert.ok(simonLevels.slice(9).every((def) => def.params?.mode === "reverse"));
ok("9 màn classic đầu + đúng 3 màn reverse cuối");

{
  const def = simonLevels[9]!;
  const { game } = newSimon(42, def);
  assert.equal(game.mode, "reverse");
  assert.equal(game.goalRounds, 16);
  assert.equal(game.playbackMs, 380);
  assert.equal(game.completed, false);
  ok("newSimon(seed, def) áp dụng goal/playback/mode/completed");
}

{
  const { game } = newSimon(7, simonLevels[0]!);
  let previous = simonPlaybackMs({ ...game, seq: [0] });
  for (let round = 2; round <= 12; round += 1) {
    const current = simonPlaybackMs({ ...game, seq: Array(round).fill(0) });
    assert.ok(current < previous);
    previous = current;
  }
  assert.equal(
    simonPlaybackMs({ ...game, seq: Array(100).fill(0) }),
    SIMON_MIN_PLAYBACK_MS,
  );
  ok("playback nhanh dần theo round và clamp ở mức sàn an toàn");
}

// Classic clear/over tương thích smoke-engines.
{
  const { game: initial, rnd } = newSimon(5);
  const game = { ...simonAdd(initial, rnd), phase: "input" as const };
  const expected = simonExpectedPad(game)!;
  const right = simonInput(game, expected);
  assert.ok(right.ok && right.roundClear);
  const wrong = simonInput(game, (expected + 1) % 4);
  assert.ok(!wrong.ok && !wrong.roundClear && wrong.game.phase === "over");
  assert.equal(simonInput({ ...game, phase: "show" }, expected).game.phase, "show");
  ok("classic: đúng clear vòng / sai over / input ngoài phase no-op");
}

// Reverse phải nhập [2,1,0], không chấp nhận thứ tự classic [0,1,2].
{
  const base = newSimon(8, simonLevels[9]!).game;
  const reverse: SimonGame = {
    ...base,
    seq: [0, 1, 2],
    inputPos: 0,
    goalRounds: 3,
    phase: "input",
  };
  assert.equal(simonExpectedPad(reverse), 2);
  assert.equal(simonInput(reverse, 0).game.phase, "over");
  let state = reverse;
  for (const pad of [2, 1, 0]) {
    const result = simonInput(state, pad);
    assert.equal(result.ok, true);
    state = result.game;
  }
  assert.equal(state.completed, true);
  assert.equal(state.phase, "over");
  ok("reverse validate đúng thứ tự ngược và classic-order bị loại");
}

// Chơi hoàn hảo cả 12 màn: dừng đúng goal, không sinh thêm round sau complete.
for (const def of simonLevels) {
  const goal = Number(def.params?.goalRounds);
  const { game: initial, rnd } = newSimon(1_000 + def.id, def);
  let game = simonAdd(initial, rnd);
  while (!game.completed) {
    game = { ...game, phase: "input" };
    const expected = game.mode === "reverse" ? [...game.seq].reverse() : game.seq;
    expected.forEach((pad, index) => {
      const result = simonInput(game, pad);
      assert.equal(result.ok, true, `level ${def.id}, pad ${index}`);
      assert.equal(result.roundClear, index === expected.length - 1);
      game = result.game;
    });
    assert.ok(game.seq.length <= goal);
    if (!game.completed) game = simonAdd(game, rnd);
  }
  assert.equal(game.seq.length, goal);
  assert.equal(game.phase, "over");
  assert.equal(simonAdd(game, rnd), game);
}
ok("cả 12 màn completed đúng goal; completed không thể add/input tiếp");

console.log(`\n${n} smoke-solo-simon checks passed ✅`);
