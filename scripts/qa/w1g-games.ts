// W1-G QA thuần local — chạy: npx tsx scripts/qa/w1g-games.ts
// Không đọc env, không gọi remote DB. SQL/RLS negative thật chạy ở local/staging
// theo checklist cuối migration 0051; ở đây kiểm contract + replay/seq behavior.

import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  GAME_SEQ_MAX,
  nextGameMoveSeq,
  replayGameMovesDelta,
} from "../../lib/games/api";
import type {
  EngineCtx,
  GameEngine,
  GameMove,
} from "../../lib/games/types";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);

// ── Seq helper: max+1 và int-safe boundary ─────────────────────────────────
assert.equal(nextGameMoveSeq([]), 1);
assert.equal(nextGameMoveSeq([{ seq: 11 }, { seq: 3 }, { seq: 7 }]), 12);
ok("seq: empty=1, max+1 độc lập thứ tự/số lượng moves");
assert.throws(() => nextGameMoveSeq([{ seq: GAME_SEQ_MAX }]), /seq_exhausted/);
assert.throws(() => nextGameMoveSeq([{ seq: 2_147_483_647 }]), /seq_exhausted/);
ok("seq: INT_MAX và INT_MAX-1 đều reject, không overflow");

// ── Incremental replay: N append = N apply, init đúng 1 lần ────────────────
const ctx: EngineCtx = { players: ["u1", "u2"], seed: 1 };
let initCalls = 0;
let applyCalls = 0;
const engine: GameEngine<unknown> = {
  init: () => {
    initCalls++;
    return { total: 0 };
  },
  apply: (state, move) => {
    applyCalls++;
    if (move.kind === "resign") throw new Error("invalid test move");
    return { total: (state as { total: number }).total + move.seq };
  },
  outcome: () => null,
  turnSeat: () => null,
};
const move = (seq: number): GameMove => ({
  session_id: "s1",
  seq,
  conversation_id: null,
  player_id: "u1",
  kind: seq === 50 ? "resign" : "move",
  payload: {},
  created_at: `2026-01-01T00:00:${String(seq % 60).padStart(2, "0")}Z`,
});

const moves = [move(1), move(2), move(3)];
let snapshot = replayGameMovesDelta(engine, ctx, moves, null);
assert.equal(initCalls, 1, "initial load phải full replay");
assert.equal(applyCalls, 3);
for (let seq = 4; seq <= 100; seq++) {
  moves.push(move(seq));
  snapshot = replayGameMovesDelta(engine, ctx, moves, snapshot);
}
assert.equal(initCalls, 1, "append KHÔNG được init lại engine");
assert.equal(applyCalls, 100, "100 append chỉ được apply đúng 100 delta");
assert.equal(snapshot.invalidCount, 1, "invalid delta được giữ trong cache");
assert.equal((snapshot.state as { total: number }).total, 5000);
ok("replay: initial full + 97 append = 100 apply (không O(N²))");

snapshot = replayGameMovesDelta(engine, ctx, moves, snapshot);
assert.equal(applyCalls, 100, "cùng log không apply lại");
ok("replay: render lại cùng confirmed log = 0 apply");

const changedPrefix = [...moves];
changedPrefix.splice(50, 0, move(25)); // backfill làm lệch boundary đã cache
snapshot = replayGameMovesDelta(engine, ctx, changedPrefix, snapshot);
assert.equal(initCalls, 2, "prefix đổi mới full replay");
assert.equal(applyCalls, 201);
assert.equal(snapshot.invalidCount, 1);
ok("replay: prefix/backfill đổi → full replay đúng một lần");

// ── Contract statics (không giả lập kết quả RLS/DB remote) ──────────────────
const migration = readFileSync(
  new URL("../../supabase/migrations/0051_game_authz_moves.sql", import.meta.url),
  "utf8",
);
for (const marker of [
  "for update",
  "payload_too_large",
  "move_cap_exceeded",
  "seq_exhausted",
  "cancel_host_only",
  "release_actor_only",
  "invalid_initial_session",
  "visibility_immutable",
]) {
  assert.ok(migration.includes(marker), `0051 thiếu ${marker}`);
}
ok("0051: lock/caps/int-safe/actor/initial/visibility markers đầy đủ");
assert.ok(/when 'battleship' then 512/.test(migration));
ok("0051: Battleship cap 512 đủ 404 moves của ván dài hợp lệ");

assert.ok(migration.includes("revoke insert on public.game_moves from authenticated, anon"));
assert.ok(!/grant update \([^)]*visibility/i.test(migration));
ok("0051: direct move insert đóng + visibility không có column grant");

const api = readFileSync(new URL("../../lib/games/api.ts", import.meta.url), "utf8");
assert.ok(api.includes('.rpc("append_game_move"'));
assert.ok(!api.includes('.from("game_moves")\n    .insert('));
ok("client: submitGameMove qua RPC, không còn direct insert");

const hook = readFileSync(
  new URL("../../lib/hooks/use-game-session.ts", import.meta.url),
  "utf8",
);
assert.ok(hook.includes("replayGameMovesDelta(engine, ctx, moves, previous)"));
assert.ok(hook.includes("res.move.seq"));
ok("hook: dùng incremental cache và merge seq thật từ RPC");

console.log(`\n${n} W1-G QA checks passed ✅`);
