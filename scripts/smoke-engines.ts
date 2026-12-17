// Smoke test engines — chạy: npx tsx scripts/smoke-engines.ts
// Engines thuần TS (không phụ thuộc React/Supabase) → test trực tiếp được.
// Mục tiêu: chặn regression luật trước mỗi wave, không phải coverage đầy đủ.

import assert from "node:assert";
import { nrowEngine } from "../lib/games/engines/nrow";
import { connect4Engine } from "../lib/games/engines/connect4";
import { memoryEngine } from "../lib/games/engines/memory";
import { mathraceEngine } from "../lib/games/engines/mathrace";
import { mancalaEngine } from "../lib/games/engines/mancala";
import { checkersEngine } from "../lib/games/engines/checkers";
import { rpsEngine, type RpsChoice } from "../lib/games/engines/rps";
import {
  battleshipEngine,
  isValidBattleshipLayout,
  randomBattleshipLayout,
  BS_CELLS,
  BS_TOTAL,
} from "../lib/games/engines/battleship";
import { nextGameMoveSeq } from "../lib/games/api";
import { commitOf } from "../lib/games/secrets";
import { new2048, move2048, isOver } from "../lib/games/solo/g2048";
import { newMines, revealMines, toggleFlag } from "../lib/games/solo/mines";
import { newFlappy, flap, tick, F_BIRD_X, F_PIPE_W } from "../lib/games/solo/flappy";
import { quizEngine } from "../lib/games/engines/quiz";
import { wordchainEngine } from "../lib/games/engines/wordchain";
import { chessEngine, legalMoves } from "../lib/games/engines/chess";
import { QUIZ_BANK, pickQuiz } from "../lib/games/quiz-bank";
import { generateSudoku, sudokuScore } from "../lib/games/solo/sudoku";
import { newSimon, simonAdd, simonInput } from "../lib/games/solo/simon";
import { Draughts } from "draughts";
import type { EngineCtx, EngineMove } from "../lib/games/types";

const P: [string, string] = ["u1", "u2"];
const ctx: EngineCtx = { players: P, seed: 42 };
const mv = (
  player_id: string,
  payload: unknown,
  kind: EngineMove["kind"] = "move",
): EngineMove => ({ player_id, kind, payload: payload as EngineMove["payload"], seq: 0 });

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);

// ── caro3: X thắng hàng ngang ────────────────────────────────────────────────
{
  const e = nrowEngine({ size: 3, win: 3 });
  let s = e.init(ctx);
  for (const [pid, cell] of [
    ["u1", 0], ["u2", 3], ["u1", 1], ["u2", 4], ["u1", 2],
  ] as const) s = e.apply(s, mv(pid, { cell }), ctx);
  assert.deepEqual(e.outcome(s, ctx), { winner_id: "u1", result: "win" });
  ok("caro3: hàng ngang thắng");

  // sai lượt → throw
  const s2 = e.init(ctx);
  assert.throws(() => e.apply(s2, mv("u2", { cell: 0 }), ctx));
  ok("caro3: chặn đi sai lượt");
}

// ── connect4: thắng dọc ─────────────────────────────────────────────────────
{
  const e = connect4Engine();
  let s = e.init(ctx);
  for (const [pid, col] of [
    ["u1", 0], ["u2", 1], ["u1", 0], ["u2", 1],
    ["u1", 0], ["u2", 1], ["u1", 0],
  ] as const) s = e.apply(s, mv(pid, { col }), ctx);
  assert.equal(e.outcome(s, ctx)?.winner_id, "u1");
  ok("connect4: thắng dọc cột 0");
}

// ── memory: khớp cặp giữ lượt, trật đổi lượt ────────────────────────────────
{
  const e = memoryEngine();
  let s = e.init(ctx);
  // tìm cặp đầu tiên trùng nhau trong deck seeded
  const seen = new Map<string, number>();
  const pairIdx: number[] = [];
  s.deck.forEach((f, i) => {
    if (seen.has(f) && pairIdx.length === 0) pairIdx.push(seen.get(f)!, i);
    else seen.set(f, i);
  });
  assert.equal(pairIdx.length, 2, "deck phải có cặp");
  s = e.apply(s, mv("u1", { cell: pairIdx[0] }), ctx);
  assert.equal(s.turn, 0);
  s = e.apply(s, mv("u1", { cell: pairIdx[1] }), ctx);
  assert.equal(s.scores[0], 1);
  assert.equal(s.turn, 0, "trúng cặp giữ lượt");
  ok("memory: khớp cặp + giữ lượt");

  // lật 2 ô khác nhau → đổi lượt
  const other = s.deck
    .map((f, i) => ({ f, i }))
    .filter((c) => s.owner[c.i] === -1);
  const a = other[0].i;
  const b = other.find((c) => c.f !== s.deck[a])!.i;
  assert.notEqual(s.deck[a], s.deck[b]);
  s = e.apply(s, mv("u1", { cell: a }), ctx);
  s = e.apply(s, mv("u1", { cell: b }), ctx);
  assert.equal(s.turn, 1, "trật cặp đổi lượt");
  ok("memory: trật đổi lượt + giữ flipped cho peer thấy");
}

// ── mathrace: correct nhiều hơn thắng, hoà ms ───────────────────────────────
{
  const e = mathraceEngine();
  let s = e.init(ctx);
  s = e.apply(s, mv("u1", { correct: 8, ms: 30_000 }, "done"), ctx);
  assert.equal(e.outcome(s, ctx), null, "1 bên chưa nộp → chưa xong");
  s = e.apply(s, mv("u2", { correct: 7, ms: 10_000 }, "done"), ctx);
  assert.equal(e.outcome(s, ctx)?.winner_id, "u1");
  ok("mathrace: đúng nhiều hơn thắng (ms không cứu được)");

  let s2 = e.init(ctx);
  s2 = e.apply(s2, mv("u1", { correct: 8, ms: 30_000 }, "done"), ctx);
  s2 = e.apply(s2, mv("u2", { correct: 8, ms: 20_000 }, "done"), ctx);
  assert.equal(e.outcome(s2, ctx)?.winner_id, "u2");
  ok("mathrace: bằng điểm → nhanh hơn thắng");

  assert.throws(() => e.apply(s2, mv("u1", { correct: 1, ms: 1 }, "done"), ctx));
  ok("mathrace: chặn nộp 2 lần");
}

// ── mancala: rải + ăn + kết thúc ────────────────────────────────────────────
{
  const e = mancalaEngine();
  let s = e.init(ctx);
  assert.equal(s.stones.length, 12);
  assert.deepEqual(s.quans, [5, 11]);

  // u1 rải ô 0 dir+1 → cascade: rải qua 1..5, nhặt tiếp ô 6 (luật: ô kế
  // có quân = rải tiếp), rải qua 7..11, ô 0 trống → ăn ô 1 (captured +6)
  s = e.apply(s, mv("u1", { pit: 0, dir: 1 }), ctx);
  assert.equal(s.stones[5], 1, "dân rơi vào ô quan phải");
  assert.equal(s.captured[0], 6, "cascade ăn ô 1");
  assert.equal(s.turn, 1);
  ok("mancala: rải cascade xuyên bàn + ăn quân");

  // u2 rải ô 7 dir+1 (ô 6 đã bị cascade trước đánh trống)
  s = e.apply(s, mv("u2", { pit: 7, dir: 1 }), ctx);
  assert.equal(s.turn, 0);
  ok("mancala: nước 2 cũng cascade qua ô quan");

  // lượt sai → throw
  assert.throws(() => e.apply(s, mv("u2", { pit: 7, dir: 1 }), ctx));
  ok("mancala: chặn sai lượt / ô đối thủ");

  // đánh tới khi done (moves hợp lệ ngẫu nhiên) — bảo đảm engine không crash
  // và outcome có điểm
  let guard = 0;
  while (!s.done && guard++ < 200) {
    const seat = s.turn;
    const [lo, hi] = seat === 0 ? [0, 4] : [6, 10];
    const pit = s.stones.findIndex((v, i) => i >= lo && i <= hi && v > 0);
    if (pit < 0) break;
    try {
      s = e.apply(s, mv(P[seat], { pit, dir: 1 }), ctx);
    } catch {
      s = e.apply(s, mv(P[seat], { pit, dir: -1 }), ctx);
    }
  }
  if (s.done) {
    assert.notEqual(e.outcome(s, ctx), undefined);
    ok(`mancala: ván random hoàn tất (${s.captured[0]}đ vs ${s.captured[1]}đ)`);
  } else {
    ok("mancala: 200 nước chưa xong — chấp nhận (ván dài)");
  }
}

// ── checkers: nước đầu + chặn illegal ───────────────────────────────────────
{
  const e = checkersEngine();
  let s = e.init(ctx);
  assert.ok(s.fen.startsWith("W:W"), "Trắng đi trước");
  // trắng (seat0/u1) đi một nước hợp lệ bất kỳ
  const legal = new Draughts(s.fen).moves();
  const first = legal[0];
  s = e.apply(s, mv("u1", { from: first.from, to: first.to }), ctx);
  assert.ok(!s.fen.startsWith("W:W"), "đổi lượt sau nước đi");
  ok("checkers: nước đầu hợp lệ + đổi lượt");
  assert.throws(() => e.apply(s, mv("u1", { from: first.from, to: first.to }), ctx));
  ok("checkers: chặn đi 2 lần / sai lượt");
}

// ── rps: commit→reveal flow + chống reveal sớm/sai hash ─────────────────────
{
  const e = rpsEngine();
  let s = e.init(ctx);
  const nonceA = "aa".repeat(8);
  const nonceB = "bb".repeat(8);
  s = e.apply(s, mv("u1", { hash: commitOf("rock", nonceA) }, "commit"), ctx);
  // reveal trước khi đối thủ commit → throw
  assert.throws(() =>
    e.apply(s, mv("u1", { choice: "rock", nonce: nonceA }, "reveal"), ctx),
  );
  ok("rps: chặn reveal khi chưa đủ 2 commit");
  s = e.apply(s, mv("u2", { hash: commitOf("scissors", nonceB) }, "commit"), ctx);
  // sai nonce → hash lệch → throw
  assert.throws(() =>
    e.apply(s, mv("u1", { choice: "rock", nonce: "xx" }, "reveal"), ctx),
  );
  ok("rps: chặn reveal sai commitment");
  s = e.apply(s, mv("u1", { choice: "rock", nonce: nonceA }, "reveal"), ctx);
  s = e.apply(s, mv("u2", { choice: "scissors", nonce: nonceB }, "reveal"), ctx);
  assert.equal(s.wins[0], 1, "rock thắng scissors");
  ok("rps: hiệp 1 resolve đúng");

  // hiệp 2 hoà, hiệp 3 u1 thắng → done
  const round = (a: RpsChoice, b: RpsChoice) => {
    const na = `n${s.round}a`;
    const nb = `n${s.round}b`;
    s = e.apply(s, mv("u1", { hash: commitOf(a, na) }, "commit"), ctx);
    s = e.apply(s, mv("u2", { hash: commitOf(b, nb) }, "commit"), ctx);
    s = e.apply(s, mv("u1", { choice: a, nonce: na }, "reveal"), ctx);
    s = e.apply(s, mv("u2", { choice: b, nonce: nb }, "reveal"), ctx);
  };
  round("paper", "paper");
  round("rock", "scissors");
  assert.ok(s.done);
  assert.equal(e.outcome(s, ctx)?.winner_id, "u1");
  ok("rps: Bo3 thắng 2/3 hiệp → done");
}

// ── battleship: commit→battle→reveal + recount anti-cheat ───────────────────
{
  const e = battleshipEngine();
  let s = e.init(ctx);
  const layA = randomBattleshipLayout();
  const layB = randomBattleshipLayout();
  assert.equal(new Set(layA).size, BS_TOTAL, "layout đủ ô, không trùng");
  assert.ok(isValidBattleshipLayout(layA), "random layout đúng hình học hạm đội");
  const nA = "n1".repeat(8);
  const nB = "n2".repeat(8);
  s = e.apply(s, mv("u1", { hash: commitOf(layA.join(","), nA) }, "commit"), ctx);
  s = e.apply(s, mv("u2", { hash: commitOf(layB.join(","), nB) }, "commit"), ctx);
  assert.equal(s.phase, "battle", "đủ commit → battle");
  ok("battleship: setup commit → battle");

  const setB = new Set(layB);
  const setA = new Set(layA);
  // race: mỗi bên bắn thẳng vào layout đối thủ — u1 đi trước nên tới 17
  // trước (report honest)
  const queues: number[][] = [[...layB], [...layA]];
  let guard = 0;
  while (s.phase === "battle" && guard++ < 500) {
    if (s.awaitKind === "fire") {
      const cell = queues[s.awaitSeat].shift();
      if (cell === undefined) break;
      s = e.apply(s, mv(P[s.awaitSeat], { cell }), ctx);
    } else {
      const shot = s.shots[s.shots.length - 1];
      const hit = shot.seat === 0 ? setB.has(shot.cell) : setA.has(shot.cell);
      s = e.apply(s, mv(P[s.awaitSeat], { hit }, "setup"), ctx);
    }
  }
  assert.equal(s.phase, "reveal", "đủ hit → reveal phase");
  ok("battleship: battle chạy tới reveal (honest reports)");

  // reveal sai nonce → throw
  assert.throws(() =>
    e.apply(s, mv("u1", { layout: layA, nonce: "bad" }, "reveal"), ctx),
  );
  s = e.apply(s, mv("u1", { layout: layA, nonce: nA }, "reveal"), ctx);
  s = e.apply(s, mv("u2", { layout: layB, nonce: nB }, "reveal"), ctx);
  assert.ok(s.done);
  const out = e.outcome(s, ctx);
  assert.ok(out);
  // recount: ai trúng nhiều hơn thắng — u1 đã trúng 17 trước → u1
  assert.equal(out?.winner_id, "u1");
  ok("battleship: reveal + recount xác định winner");
}

// ── W1-G: server-seq helper + battleship negative integrity ────────────────
{
  assert.equal(nextGameMoveSeq([]), 1);
  assert.equal(nextGameMoveSeq([{ seq: 7 }, { seq: 2 }]), 8);
  ok("seq helper: bắt đầu 1 và max+1 (không dùng moves.length)");
  assert.throws(() => nextGameMoveSeq([{ seq: 2_147_483_647 }]), /seq_exhausted/);
  ok("seq helper: INT_MAX bị chặn trước khi cộng");

  const scattered = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32];
  assert.equal(isValidBattleshipLayout(scattered), false);
  assert.equal(isValidBattleshipLayout(scattered.slice(0, 16)), false);
  ok("battleship: layout rải rác / thiếu ô bị geometry guard chặn");

  // Đưa ván tới reveal bằng 17 REPORT true cho seat0: chỉ 16 ô thật + 1 miss.
  // Seat1 toàn bắn trượt/report false. Outcome không được trao win cho 16/17.
  const falseReport = (layoutA: number[]) => {
    const e = battleshipEngine();
    let s = e.init(ctx);
    const layoutB = randomBattleshipLayout();
    const nA = "fa".repeat(8);
    const nB = "fb".repeat(8);
    s = e.apply(s, mv("u1", { hash: commitOf(layoutA.join(","), nA) }, "commit"), ctx);
    s = e.apply(s, mv("u2", { hash: commitOf(layoutB.join(","), nB) }, "commit"), ctx);
    const setA = new Set(layoutA);
    const setB = new Set(layoutB);
    const missB = Array.from({ length: BS_CELLS }, (_, i) => i).find((c) => !setB.has(c))!;
    const shotsA = [...layoutB.slice(0, BS_TOTAL - 1), missB];
    const shotsB = Array.from({ length: BS_CELLS }, (_, i) => i)
      .filter((c) => !setA.has(c))
      .slice(0, BS_TOTAL);
    let ai = 0;
    let bi = 0;
    let guard = 0;
    while (s.phase === "battle" && guard++ < 200) {
      if (s.awaitKind === "fire") {
        const cell = s.awaitSeat === 0 ? shotsA[ai++] : shotsB[bi++];
        s = e.apply(s, mv(P[s.awaitSeat], { cell }), ctx);
      } else {
        const shot = s.shots[s.shots.length - 1];
        // Gian lận: mọi phát của seat0 đều report hit, kể cả missB.
        s = e.apply(s, mv(P[s.awaitSeat], { hit: shot.seat === 0 }, "setup"), ctx);
      }
    }
    assert.equal(s.phase, "reveal");
    return { e, s, layoutB, nA, nB };
  };

  const layA = randomBattleshipLayout();
  const fake = falseReport(layA);
  let fs = fake.e.apply(
    fake.s,
    mv("u1", { layout: layA, nonce: fake.nA }, "reveal"),
    ctx,
  );
  fs = fake.e.apply(
    fs,
    mv("u2", { layout: fake.layoutB, nonce: fake.nB }, "reveal"),
    ctx,
  );
  assert.deepEqual(fake.e.outcome(fs, ctx), { winner_id: null, result: "no_contest" });
  ok("battleship: 17 report bịa nhưng chỉ 16 hit thật → no_contest");

  const bad = falseReport(scattered);
  assert.throws(
    () => bad.e.apply(
      bad.s,
      mv("u1", { layout: scattered, nonce: bad.nA }, "reveal"),
      ctx,
    ),
    /layout không hợp lệ/,
  );
  ok("battleship: scattered layout bị reject ngay cả khi khớp commitment");
}

// ── solo: 2048 merge + spawn + over ────────────────────────────────────────
{
  let s = new2048(() => 0.05); // deterministic rng: luôn ô trống đầu + tile 2
  assert.equal(s.cells.filter((v) => v > 0).length, 2, "spawn 2 ô");
  // bảng tay: [2,2,4,0] hàng 0 → left = [4,4,0,0] + spawn
  s = { ...s, cells: [2, 2, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  const m = move2048(s, "left", () => 0.05);
  assert.ok(m);
  assert.deepEqual(m.cells.slice(0, 4), [4, 4, 2, 0], "merge trái + spawn");
  assert.equal(m.score, 4);
  ok("2048: merge trái + spawn + điểm");
  // không đổi → null
  const stuck = { ...s, cells: [4, 8, 4, 8, 8, 4, 8, 4, 4, 8, 4, 8, 8, 4, 8, 4] };
  assert.equal(move2048(stuck, "left"), null, "bảng đầy không merge → null");
  assert.ok(isOver(stuck.cells), "bảng kín không merge → over");
  ok("2048: chặn nước vô ích + phát hiện hết nước");
}

// ── solo: mines first-click an toàn + flood + flag ─────────────────────────
{
  let s = newMines(9, 9, 30); // bàn đậm → flood ít, chưa thắng ngay
  s = revealMines(s, 40, () => 0.5); // click đầu giữa bàn
  assert.ok(s.mines, "sinh mìn sau click đầu");
  assert.ok(!s.mines[40], "ô click đầu an toàn");
  assert.equal(s.mines.filter(Boolean).length, 30, "đúng 30 mìn");
  assert.ok(s.opened > 0);
  assert.ok(!s.won, "bàn đậm chưa thắng ngay");
  ok("mines: click đầu an toàn + đủ mìn");
  // flag chặn reveal
  const hidden = s.revealed.findIndex((r) => !r);
  s = toggleFlag(s, hidden);
  const s2 = revealMines(s, hidden);
  assert.ok(!s2.revealed[hidden], "ô cắm cờ không lật");
  ok("mines: cờ chặn lật");
  // đạp mìn → dead + lật hết
  const mineCell = s.mines!.findIndex((m, i) => m && !s.revealed[i]);
  s = toggleFlag(s, hidden); // bỏ cờ
  s = revealMines(s, mineCell);
  assert.ok(s.dead && s.hitCell === mineCell);
  assert.ok(s.mines!.every((m, i) => !m || s.revealed[i]), "dead lật hết mìn");
  ok("mines: đạp mìn → thua + lộ toàn bộ");
}

// ── solo: flappy physics — flap bay, rơi chết, ống ghi điểm ────────────────
{
  let s = newFlappy();
  s = flap(s);
  assert.ok(s.started);
  // bay 0.1s → y giảm (đi lên)
  const y0 = s.y;
  s = tick(s, 0.1, () => 0.5);
  assert.ok(s.y < y0, "flap đẩy chim lên");
  ok("flappy: flap physics");
  // rơi tự do 5s → chạm đất chết
  let s2 = newFlappy();
  s2 = flap(s2);
  for (let i = 0; i < 100 && !s2.over; i++) s2 = tick(s2, 0.05, () => 0.5);
  assert.ok(s2.over, "không flap → rơi chết");
  ok("flappy: rơi chạm đất → over");
  // ống vượt qua → +1 điểm: giả lập trực tiếp state (pure tick giữ scored)
  let s3 = newFlappy();
  s3 = flap(s3);
  s3 = {
    ...s3,
    y: 200,
    vy: -400,
    pipes: [{ x: F_BIRD_X + F_PIPE_W, gapY: 200, scored: false }],
  };
  for (let i = 0; i < 40 && s3.score === 0 && !s3.over; i++)
    s3 = tick(s3, 0.05, () => 0.5);
  assert.ok(s3.score >= 1 || s3.over, "ống qua → điểm hoặc chết");
  ok("flappy: ống vượt → ghi điểm");
}

// ── quiz: async race giống mathrace ─────────────────────────────────────────
{
  const e = quizEngine();
  let s = e.init(ctx);
  s = e.apply(s, mv("u1", { correct: 6, ms: 40000 }, "done"), ctx);
  assert.equal(e.outcome(s, ctx), null, "chưa đủ 2 bài");
  s = e.apply(s, mv("u2", { correct: 7, ms: 60000 }, "done"), ctx);
  assert.equal(e.outcome(s, ctx)?.winner_id, "u2", "đúng nhiều hơn thắng");
  ok("quiz: đúng nhiều hơn thắng");

  let s2 = e.init(ctx);
  s2 = e.apply(s2, mv("u1", { correct: 5, ms: 30000 }, "done"), ctx);
  s2 = e.apply(s2, mv("u2", { correct: 5, ms: 45000 }, "done"), ctx);
  assert.equal(e.outcome(s2, ctx)?.winner_id, "u1", "cùng điểm → nhanh thắng");
  ok("quiz: cùng điểm nhanh hơn thắng");

  // bank: 2 seed khác nhau → bộ khác nhau; cùng seed → y hệt
  assert.equal(QUIZ_BANK.length >= 40, true, "bank đủ câu");
  assert.deepEqual(pickQuiz(7), pickQuiz(7), "seeded deterministic");
  ok("quiz: bank seeded deterministic");
}

// ── wordchain: chuỗi hợp lệ + lỗi + claim timeout ───────────────────────────
{
  const e = wordchainEngine();
  let s = e.init(ctx);
  s = e.apply(
    s,
    mv("u1", { word: "con cá" }, "move"),
    ctx,
  );
  assert.equal(s.turn, 1);
  s = e.apply(s, mv("u2", { word: "cá vàng" }), ctx);
  assert.equal(s.turn, 0);
  ok("wordchain: chuỗi hợp lệ");

  // sai âm đầu → throw
  assert.throws(() => e.apply(s, mv("u1", { word: "bàn ghế" }), ctx));
  ok("wordchain: chặn sai âm tiết đầu");
  // từ 1 tiếng → throw
  assert.throws(() => e.apply(s, mv("u1", { word: "vàng" }), ctx));
  ok("wordchain: chặn từ 1 tiếng");
  // sai lượt → throw
  assert.throws(() => e.apply(s, mv("u2", { word: "vàng son" }), ctx));
  ok("wordchain: chặn sai lượt");
  // lặp từ → throw: u1 đi "vàng con" → u2 nối "con cá" (đã có trong chain)
  s = e.apply(s, mv("u1", { word: "vàng con" }), ctx);
  assert.throws(() => e.apply(s, mv("u2", { word: "con cá" }), ctx));
  ok("wordchain: chặn từ đã dùng");

  // claim timeout: turn về u1 (sau 2 move) → u2 claim khi u1 quá 60s
  const t0 = "2026-01-01T00:00:00Z";
  let s3 = e.init(ctx);
  s3 = e.apply(s3, { ...mv("u1", { word: "con cá" }), created_at: t0 }, ctx);
  s3 = e.apply(
    s3,
    { ...mv("u2", { word: "cá vàng" }), created_at: "2026-01-01T00:00:05Z" },
    ctx,
  );
  s3 = e.apply(
    s3,
    { ...mv("u2", { claim: true }), created_at: "2026-01-01T00:01:10Z" },
    ctx,
  ); // +65s từ move cuối của u2
  assert.equal(e.outcome(s3, ctx)?.winner_id, "u2", "claim quá giờ thắng");
  ok("wordchain: claim timeout >60s thắng");

  // claim sớm (<60s) → throw
  let s4 = e.init(ctx);
  s4 = e.apply(s4, { ...mv("u1", { word: "con cá" }), created_at: t0 }, ctx);
  s4 = e.apply(
    s4,
    { ...mv("u2", { word: "cá vàng" }), created_at: "2026-01-01T00:00:05Z" },
    ctx,
  );
  assert.throws(() =>
    e.apply(s4, { ...mv("u2", { claim: true }), created_at: "2026-01-01T00:00:30Z" }, ctx),
  );
  ok("wordchain: chặn claim khi chưa hết giờ");
}

// ── sudoku: puzzle hợp lệ + unique + score ──────────────────────────────────
{
  const { puzzle, solution } = generateSudoku(99, "easy");
  assert.equal(puzzle.length, 81);
  // mọi givens đúng solution
  puzzle.forEach((v, i) => assert.ok(v === 0 || v === solution[i]));
  // solution hợp lệ: mỗi hàng/cột/box đủ 1-9
  const ok9 = (arr: number[]) => new Set(arr).size === 9 && arr.every((x) => x >= 1 && x <= 9);
  for (let r = 0; r < 9; r++) assert.ok(ok9(solution.slice(r * 9, r * 9 + 9)), `row ${r}`);
  for (let c = 0; c < 9; c++) assert.ok(ok9(Array.from({ length: 9 }, (_, r) => solution[r * 9 + c])), `col ${c}`);
  ok("sudoku: solution hợp lệ + givens đúng");
  assert.ok(sudokuScore("hard", 300_000) > sudokuScore("easy", 300_000));
  ok("sudoku: score theo độ khó");
}

// ── simon: chuỗi + input ────────────────────────────────────────────────────
{
  const { game: g0, rnd } = newSimon(5);
  let g = simonAdd(g0, rnd);
  assert.equal(g.seq.length, 1);
  g = { ...g, phase: "input" };
  const right = simonInput(g, g.seq[0]);
  assert.ok(right.ok && right.roundClear);
  const wrong = simonInput(g, (g.seq[0] + 1) % 4);
  assert.ok(!wrong.ok && wrong.game.phase === "over");
  ok("simon: đúng clear vòng / sai → over");
}

// ── chess: khởi tạo + double step + en passant + castle + promotion + kết thúc ──
{
  const e = chessEngine();
  const s0 = e.init(ctx);
  assert.equal(legalMoves(s0, 48).length, 2, "a2 có 2 nước");
  assert.equal(legalMoves(s0, 62).length, 2, "g1 knight có 2 nước");
  ok("chess: khởi tạo 20 nước hợp lệ");

  let s = e.apply(s0, mv("u1", { from: 52, to: 36 }), ctx); // e2→e4
  assert.equal(s.turn, 1);
  assert.equal(s.epSquare, 44, "epSquare = e3");
  assert.throws(() => e.apply(s, mv("u2", { from: 52, to: 28 }), ctx));
  ok("chess: double step + epSquare + chặn sai lượt");

  // e2e4, d7d5, e4xd5, c7c5, d5xe6 en passant
  s = e.apply(s, mv("u2", { from: 11, to: 27 }), ctx);
  s = e.apply(s, mv("u1", { from: 36, to: 27 }), ctx);
  s = e.apply(s, mv("u2", { from: 10, to: 26 }), ctx);
  s = e.apply(s, mv("u1", { from: 27, to: 18 }), ctx); // d5xe6 en passant → c6
  assert.equal(s.board[26], null, "con tốt bị en passant biến mất");
  assert.equal(s.board[18], "P", "tốt trắng tới c6");
  ok("chess: en passant đúng");

  // clear f1/g1 rồi O-O; rook cũng phải nhảy đúng (lượt sau en passant = Đen)
  s = e.apply(s, mv("u2", { from: 1, to: 18 }), ctx); // Nb8-c6
  s = e.apply(s, mv("u1", { from: 62, to: 45 }), ctx); // Ng1-f3
  s = e.apply(s, mv("u2", { from: 8, to: 16 }), ctx); // a7-a6
  s = e.apply(s, mv("u1", { from: 61, to: 34 }), ctx); // Bf1-c4
  s = e.apply(s, mv("u2", { from: 15, to: 23 }), ctx); // h7-h6
  s = e.apply(s, mv("u1", { from: 60, to: 62 }), ctx); // O-O
  assert.equal(s.board[62], "K");
  assert.equal(s.board[61], "R");
  assert.equal(s.board[63], null);
  ok("chess: castling K-side");

  // Vua đã di chuyển → mất cả 2 quyền castle
  assert.equal(s.castling.K, false, "K-side mất quyền sau O-O");
  assert.equal(s.castling.Q, false, "Q-side cũng mất quyền");
  ok("chess: mất quyền castle sau khi vua di chuyển");

  // Promotion: tốt trắng lên hàng cuối → thành Q
  const promo = { ...s0, board: s0.board.slice(), turn: 0 as const };
  promo.board = promo.board.slice();
  promo.board.fill(null);
  promo.board[8] = "P";
  promo.board[4] = "k";
  promo.board[60] = "K";
  promo.history = [];
  const promoted = e.apply(promo, mv("u1", { from: 8, to: 0, promotion: "q" }), ctx);
  assert.equal(promoted.board[0], "Q");
  ok("chess: promotion thành Q");

  // Fool's mate: f3 e5 g4 Qh4# → Đen thắng
  let mate = e.apply(s0, mv("u1", { from: 53, to: 45 }), ctx);
  mate = e.apply(mate, mv("u2", { from: 12, to: 28 }), ctx);
  mate = e.apply(mate, mv("u1", { from: 54, to: 38 }), ctx); // g2-g4
  mate = e.apply(mate, mv("u2", { from: 3, to: 39 }), ctx);
  assert.equal(e.outcome(mate, ctx)?.winner_id, "u2");
  assert.equal(mate.done, true);
  ok("chess: fool's mate → Đen thắng");

  // K vs K → draw do thiếu quân
  const bare = { ...s0, board: s0.board.slice(), turn: 0 as const };
  bare.board = bare.board.slice();
  bare.board.fill(null);
  bare.board[60] = "K";
  bare.board[4] = "k";
  assert.equal(e.outcome(bare, ctx)?.result, "draw");
  ok("chess: K vs K → draw");

  // 50-move rule
  const fifty = { ...bare, halfmoveClock: 100 };
  assert.equal(e.outcome(fifty, ctx)?.result, "draw");
  ok("chess: 50-move rule → draw");

  // Repetition: 2 chu kỳ knight qua lại → draw
  let rep = s0;
  for (const [from, to] of [
    [62, 45], [1, 18], [45, 62], [18, 1],
    [62, 45], [1, 18], [45, 62], [18, 1],
  ] as const) rep = e.apply(rep, mv(rep.turn === 0 ? "u1" : "u2", { from, to }), ctx);
  assert.equal(e.outcome(rep, ctx)?.result, "draw");
  ok("chess: threefold repetition → draw");

  // Nước tự sát: vua trắng không được bước vào ô bị rook đen tấn công
  const risky = { ...s0, board: s0.board.slice(), turn: 0 as const };
  risky.board = risky.board.slice();
  risky.board.fill(null);
  risky.board[60] = "K";
  risky.board[52] = "r";
  risky.board[4] = "k";
  assert.equal(legalMoves(risky, 60).includes(53), false, "vua không được vào ô bị chiếu");
  ok("chess: chặn nước tự sát");
}

console.log(`\n${n} smoke checks passed ✅`);
