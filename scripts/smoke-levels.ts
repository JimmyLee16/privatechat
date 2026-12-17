// Smoke test LEVELS core thuần — chạy: npx tsx scripts/smoke-levels.ts

import assert from "node:assert/strict";
import {
  isUnlocked,
  mergeProgress,
  nextLevelId,
  starsFor,
} from "../lib/games/levels/progress";
import type { LevelDef, LevelProgress } from "../lib/games/levels/types";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);

const plain: LevelDef = { id: 1, name: "Khởi động" };
const withPar: LevelDef = {
  id: 1,
  name: "Đủ tiêu chí",
  par: { score: 100, moves: 10, timeMs: 5_000 },
};

// ── starsFor ────────────────────────────────────────────────────────────────
assert.equal(
  starsFor(withPar, { completed: false, score: 200, moves: 1, timeMs: 1 }),
  0,
);
ok("starsFor: chưa hoàn thành luôn 0 sao");

assert.equal(starsFor(plain, { completed: true }), 1);
ok("starsFor: hoàn thành cơ bản được 1 sao");

assert.equal(starsFor(withPar, { completed: true, score: 100 }), 2);
ok("starsFor: đạt par score +1");

assert.equal(starsFor(withPar, { completed: true, score: 99 }), 1);
ok("starsFor: hụt par score không cộng");

assert.equal(starsFor(withPar, { completed: true, moves: 10 }), 2);
ok("starsFor: đạt par moves +1");

assert.equal(starsFor(withPar, { completed: true, moves: 11 }), 1);
ok("starsFor: vượt par moves không cộng");

assert.equal(starsFor(withPar, { completed: true, timeMs: 5_000 }), 2);
ok("starsFor: đạt par timeMs +1");

assert.equal(starsFor(withPar, { completed: true, timeMs: 5_001 }), 1);
ok("starsFor: chậm hơn par timeMs không cộng");

assert.equal(
  starsFor(withPar, { completed: true, score: 150, moves: 8, timeMs: 4_000 }),
  3,
);
ok("starsFor: đủ mọi par vẫn cap 3 sao");

assert.equal(
  starsFor(withPar, { completed: true, score: 150, moves: 8 }),
  3,
);
ok("starsFor: hai par bonus → 3 sao");

// ── isUnlocked / nextLevelId ────────────────────────────────────────────────
const levels: LevelDef[] = [
  { id: 3, name: "Ba" },
  { id: 1, name: "Một" },
  { id: 2, name: "Hai" },
];
const done = (stars: 0 | 1 | 2 | 3 = 1): LevelProgress => ({
  completed: true,
  stars,
});

assert.equal(isUnlocked(levels, {}, 1), true);
ok("isUnlocked: màn id nhỏ nhất luôn mở");

assert.equal(isUnlocked(levels, {}, 2), false);
ok("isUnlocked: màn sau khoá khi màn trước chưa xong");

assert.equal(isUnlocked(levels, { 1: done() }, 2), true);
ok("isUnlocked: xong màn trước → mở màn sau");

assert.equal(isUnlocked(levels, { 1: done() }, 3), false);
ok("isUnlocked: phải mở tuần tự, không nhảy màn");

assert.equal(isUnlocked(levels, { 1: done(), 2: done() }, 3), true);
ok("isUnlocked: đủ chuỗi hoàn thành → mở màn cuối");

assert.equal(isUnlocked(levels, {}, 99), false);
ok("isUnlocked: id không tồn tại → khoá");

assert.equal(nextLevelId(levels, 1), 2);
assert.equal(nextLevelId(levels, 2), 3);
ok("nextLevelId: theo thứ tự id, không theo thứ tự mảng");

assert.equal(nextLevelId(levels, 3), null);
assert.equal(nextLevelId(levels, 99), null);
ok("nextLevelId: màn cuối/id lạ → null");

// ── mergeProgress ───────────────────────────────────────────────────────────
const old: LevelProgress = {
  completed: true,
  stars: 3,
  bestScore: 80,
  bestMoves: 20,
  bestTimeMs: 5_000,
};
const merged = mergeProgress(old, withPar, {
  completed: false,
  score: 100,
  moves: 25,
  timeMs: 4_000,
});
assert.equal(merged.completed, true);
assert.equal(merged.stars, 3);
assert.equal(merged.bestScore, 100);
assert.equal(merged.bestMoves, 20);
assert.equal(merged.bestTimeMs, 4_000);
ok("mergeProgress: completed/stars không lùi; score max, moves/time min");

const kept = mergeProgress(old, plain, { completed: true });
assert.equal(kept.bestScore, 80);
assert.equal(kept.bestMoves, 20);
assert.equal(kept.bestTimeMs, 5_000);
ok("mergeProgress: metric undefined không xoá kỷ lục cũ");

const first = mergeProgress(undefined, withPar, {
  completed: true,
  score: 120,
  moves: 9,
  timeMs: 4_500,
});
assert.equal(first.completed, true);
assert.equal(first.stars, 3);
assert.equal(first.bestScore, 120);
assert.equal(first.bestMoves, 9);
assert.equal(first.bestTimeMs, 4_500);
ok("mergeProgress: lượt đầu tạo đủ kỷ lục và sao");

console.log(`\n${n} smoke-levels checks passed ✅`);
