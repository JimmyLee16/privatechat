// Smoke test solo libs canvas mới (snake, breakout) — W3-INT.
// Chạy: npx tsx scripts/smoke-solo.ts
// Pattern giống smoke-engines.ts — chặn regression luật chơi sau mỗi lần
// sửa lib, không phải coverage đầy đủ (test tương đương nằm ở throwaway
// N1/N2 đã chạy khi implement).

import assert from "node:assert";
import {
  newSnake,
  startSnake,
  turnSnake,
  tickSnake,
  S_BASE_TICK,
  S_TICK_STEP,
  type SnakeState,
} from "../lib/games/solo/snake";
import {
  newBreakout,
  setPaddle,
  launchBreakout,
  tickBreakout,
  B_W,
  B_PADDLE_W,
  B_BALL_R,
  B_PADDLE_Y,
  breakoutSpeed,
  type BreakoutState,
} from "../lib/games/solo/breakout";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);

// ── snake ────────────────────────────────────────────────────────────────────
{
  const s = newSnake(42);
  assert.equal(s.started, false);
  assert.equal(s.over, false);
  assert.equal(s.score, 0);
  assert.equal(s.snake.length, 3);
  ok("snake: state mở màn đúng (3 đốt, chưa start)");

  const body = new Set(s.snake.map((c) => `${c.x},${c.y}`));
  assert.ok(!body.has(`${s.food.x},${s.food.y}`));
  ok("snake: mồi không nằm trên thân");

  assert.deepEqual(newSnake(42).food, s.food);
  ok("snake: cùng seed → cùng vị trí mồi");

  const st = startSnake(s);
  assert.equal(st.started, true);
  assert.equal(startSnake(st).started, true);
  ok("snake: start idempotent");

  // chặn 180°: đang "right" → "left" bị bỏ (pending giữ), vẫn mở màn
  const t1 = turnSnake(st, "left");
  assert.equal(t1.pending, "right");
  assert.equal(t1.started, true);
  ok("snake: chặn quay 180° (pending giữ nguyên)");

  const t2 = turnSnake(t1, "up");
  assert.equal(t2.pending, "up");
  ok("snake: turn hợp lệ commit vào pending");

  assert.equal(tickSnake(newSnake(7), 999).score, 0);
  ok("snake: tick khi chưa start → no-op");

  // ăn mồi: forge mồi ngay ô kế phía trước (đang hướng phải) — mỗi lần ăn
  // +1 đốt +1 điểm; 5 mồi → 8 đốt; floor(5/3)=1 bậc → tickMs −6ms
  let g: SnakeState = { ...newSnake(9), started: true };
  const eatOne = (cur: SnakeState): SnakeState => {
    const h = cur.snake[0]!;
    return tickSnake({ ...cur, food: { x: h.x + 1, y: h.y } }, cur.tickMs + 1);
  };
  for (let i = 0; i < 5; i++) g = eatOne(g);
  assert.equal(g.score, 5);
  assert.equal(g.snake.length, 8);
  ok("snake: ăn 5 mồi → 8 đốt, score 5");
  assert.equal(g.tickMs, S_BASE_TICK - S_TICK_STEP);
  ok("snake: tốc tăng theo mồi (−6ms mỗi 3 mồi)");

  // đâm tường: đầu ở hàng 0 đi lên
  const wall: SnakeState = {
    ...newSnake(3),
    started: true,
    dir: "up",
    pending: "up",
    snake: [
      { x: 7, y: 0 },
      { x: 7, y: 1 },
      { x: 7, y: 2 },
    ],
  };
  assert.equal(tickSnake(wall, wall.tickMs + 1).over, true);
  ok("snake: đâm tường → over");

  // tự đâm: ô kế trùng đốt thân
  const selfBite: SnakeState = {
    ...newSnake(3),
    started: true,
    dir: "up",
    pending: "up",
    snake: [
      { x: 7, y: 10 },
      { x: 7, y: 9 },
      { x: 7, y: 8 },
    ],
  };
  const dead = tickSnake(selfBite, selfBite.tickMs + 1);
  assert.equal(dead.over, true);
  assert.equal(tickSnake(dead, 999).over, true);
  assert.equal(turnSnake(dead, "left").pending, "up");
  ok("snake: tự đâm → over; over → tick/turn no-op");
}

// ── breakout ────────────────────────────────────────────────────────────────
{
  const s = newBreakout(123);
  assert.equal(s.bricks.length, 35);
  assert.equal(s.lives, 3);
  assert.equal(s.level, 1);
  assert.equal(s.launched, false);
  assert.equal(s.ball.x, s.paddle.x + s.paddle.w / 2);
  assert.equal(s.ball.y, B_PADDLE_Y - B_BALL_R - 2);
  ok("breakout: state mở màn đúng (35 gạch, bóng dính paddle)");

  const p1 = setPaddle(s, -50);
  assert.equal(p1.paddle.x, 0);
  const p2 = setPaddle(s, 999);
  assert.equal(p2.paddle.x, B_W - B_PADDLE_W);
  assert.equal(p2.ball.x, p2.paddle.x + p2.paddle.w / 2);
  ok("breakout: setPaddle clamp + bóng theo paddle khi chưa thả");

  const l1 = launchBreakout(s);
  assert.equal(l1.launched, true);
  assert.ok(l1.ball.vy < 0);
  assert.ok(Math.abs(Math.hypot(l1.ball.vx, l1.ball.vy) - breakoutSpeed(1)) < 0.001);
  assert.equal(launchBreakout(l1).launches, 1);
  ok("breakout: launch đúng tốc màn 1 + idempotent");

  const a = launchBreakout(newBreakout(77));
  const b = launchBreakout(newBreakout(77));
  assert.equal(a.ball.vx, b.ball.vx);
  assert.equal(a.ball.vy, b.ball.vy);
  ok("breakout: cùng seed → cùng góc thả");

  // nảy tường trái: vx đổi dấu, y giữ (y=300 ngoài vùng gạch + paddle)
  const wl: BreakoutState = {
    ...s,
    launched: true,
    ball: { x: 7, y: 300, vx: -100, vy: 0 },
  };
  const wl2 = tickBreakout(wl, 0.02);
  assert.ok(wl2.ball.vx > 0);
  assert.equal(wl2.ball.y, 300);
  ok("breakout: nảy tường trái (vx đổi dấu, y giữ)");

  // hứng giữa paddle → gần thẳng đứng
  const mid: BreakoutState = {
    ...s,
    launched: true,
    ball: { x: s.paddle.x + s.paddle.w / 2, y: B_PADDLE_Y - 6, vx: 0, vy: 300 },
  };
  const mid2 = tickBreakout(mid, 0.02);
  assert.ok(mid2.ball.vy < 0);
  assert.ok(Math.abs(mid2.ball.vx) < 1);
  ok("breakout: hứng giữa paddle → bóng đi gần thẳng đứng");

  // hứng mép paddle → góc lệch lớn (±60°)
  const edge: BreakoutState = {
    ...s,
    launched: true,
    ball: { x: s.paddle.x + 2, y: B_PADDLE_Y - 6, vx: 0, vy: 300 },
  };
  const edge2 = tickBreakout(edge, 0.02);
  assert.ok(edge2.ball.vy < 0);
  assert.ok(Math.abs(edge2.ball.vx) > 0.7 * breakoutSpeed(1));
  ok("breakout: hứng mép paddle → góc lệch lớn");

  // rơi đáy → mất mạng + bóng dính lại paddle
  const drop: BreakoutState = {
    ...s,
    launched: true,
    ball: { x: 30, y: 530, vx: 0, vy: 100 },
  };
  const drop2 = tickBreakout(drop, 0.01);
  assert.equal(drop2.lives, 2);
  assert.equal(drop2.launched, false);
  ok("breakout: rơi đáy → lives 3→2, bóng lên paddle");

  // phá hết gạch → màn mới (tường full lại, tốc +8%)
  const one = s.bricks[0]!;
  const clear: BreakoutState = {
    ...s,
    launched: true,
    bricks: [one],
    ball: { x: one.x + one.w / 2, y: one.y + one.h + B_BALL_R + 1, vx: 0, vy: -300 },
  };
  const clear2 = tickBreakout(clear, 0.05);
  assert.equal(clear2.level, 2);
  assert.equal(clear2.bricks.length, 35);
  assert.equal(clear2.launched, false);
  ok("breakout: phá hết gạch → màn 2, tường full lại");

  // rơi hết 3 mạng → over
  let lives: BreakoutState = newBreakout(5);
  for (let i = 0; i < 3; i++) {
    lives = tickBreakout(
      { ...lives, launched: true, ball: { x: 30, y: 530, vx: 0, vy: 100 } },
      0.01,
    );
  }
  assert.equal(lives.lives, 0);
  assert.equal(lives.over, true);
  ok("breakout: rơi 3 lần → lives 0 → over");
}

// ── W7 batch 1: tetris / pong / whack / stack / invaders ─────────────────────
import { newTetris, moveTetris, tickTetris, T_H, T_W } from "../lib/games/solo/tetris";
import {
  newPong,
  launchPong,
  tickPong,
  P_PLAYER_X,
  P_PADDLE_W,
  P_BALL_R,
} from "../lib/games/solo/pong";
import { newWhack, whackAt, tickWhack } from "../lib/games/solo/whack";
import { newStack, dropStack } from "../lib/games/solo/stack";
import {
  newInvaders,
  startInvaders,
  setShip,
  I_W,
  I_SHIP_W,
} from "../lib/games/solo/invaders";

// tetris: harddrop lock quân vào grid
{
  const tb = newTetris(42);
  const t1 = moveTetris(tb, "harddrop");
  assert.equal(t1.over, false);
  assert.ok(t1.grid.flat().some((c) => c !== null));
  assert.ok(t1.active);
  ok("tetris: harddrop lock 4 ô vào grid + spawn quân mới");

  // gravity tự rơi và lock sau nhiều tick (tick no-op khi !started)
  const tg = tickTetris({ ...newTetris(42), started: true }, 20000);
  assert.ok(tg.grid.flat().some((c) => c !== null));
  ok("tetris: gravity lock vào grid sau 20 bước");

  // spawn va chạm khi đè chỗ → over (fill 2 hàng đỉnh KHÔNG đầy — nếu fill
  // cả bàn thì clearFullLines xóa sạch và over=false là đúng luật)
  const topGrid = Array.from({ length: T_H }, (_, r) =>
    Array.from({ length: T_W }, (_, c) => (r < 2 && c < 8 ? ("I" as const) : null),
  ));
  const tf = { ...tb, grid: topGrid, started: true };
  assert.equal(tickTetris(tf, 2000).over, true);
  ok("tetris: spawn va chạm khi đè chỗ → over");
}

// pong: launch + đỡ paddle + bóng qua trái
{
  const pg = newPong(5);
  const pl = launchPong(pg);
  assert.equal(pl.started, true);
  assert.ok(pl.ball.vy !== 0 || pl.ball.vx !== 0);
  ok("pong: launch có vận tốc (started)");

  const hit = {
    ...pg,
    started: true,
    ball: {
      x: P_PLAYER_X + P_PADDLE_W + P_BALL_R + 1,
      y: pg.player.y,
      vx: -300,
      vy: 0,
    },
  };
  const hit2 = tickPong(hit, 0.02);
  assert.equal(hit2.score, 1);
  assert.ok(hit2.ball.vx > 0);
  ok("pong: đỡ paddle trái → +1 điểm + đổi vx");

  const miss = {
    ...pg,
    started: true,
    ball: { x: -10, y: 200, vx: -300, vy: 0 },
  };
  assert.equal(tickPong(miss, 0.01).over, true);
  ok("pong: bóng qua mép trái → over");
}

// whack: deterministic + hit/combo + TTL + over 30s
{
  const w1 = newWhack(11);
  const w2 = newWhack(11);
  assert.deepEqual(
    w1.events.map((e) => [e.cell, e.animal, e.born, e.ttl]),
    w2.events.map((e) => [e.cell, e.animal, e.born, e.ttl]),
  );
  ok("whack: cùng seed → cùng events");

  const ev = w1.events[0]!;
  const hitW = whackAt(w1, ev.cell, ev.born + 1);
  assert.equal(hitW.hits, 1);
  assert.equal(hitW.combo, 1);
  ok("whack: đập đúng event → hits+1 + combo");

  const late = whackAt(w1, ev.cell, ev.born + ev.ttl + 100);
  assert.equal(late.hits, 0);
  assert.equal(late.combo, 0);
  ok("whack: đập sau TTL → không điểm + combo reset");

  assert.equal(tickWhack({ ...w1, started: true }, 31_000).over, true);
  ok("whack: hết 30s → over");
}

// stack: overlap 50% → +1 + w=55 + cutPart; không chồng → over
{
  const st = newStack(7);
  const base = st.blocks[st.blocks.length - 1]!;
  const half = {
    ...st,
    current: { ...st.current, x: base.x + base.w / 2 },
  };
  const d1 = dropStack(half);
  assert.equal(d1.state.over, false);
  assert.equal(d1.state.score, 1);
  assert.ok(d1.cutPart !== null);
  const nb = d1.state.blocks[d1.state.blocks.length - 1]!;
  assert.equal(Math.round(nb.w), Math.round(base.w / 2));
  ok("stack: overlap 50% → +1 điểm, khối mới w=55, cutPart đúng");

  const off = {
    ...st,
    current: { ...st.current, x: base.x + base.w + 200 },
  };
  assert.equal(dropStack(off).state.over, true);
  ok("stack: không chồng → over");
}

// invaders: start + clamp ship
{
  const iv = newInvaders(3);
  assert.equal(iv.lives, 3);
  assert.equal(iv.level, 1);
  assert.equal(iv.over, false);
  assert.equal(startInvaders(iv).started, true);
  // clamp theo TÂM tàu: [I_SHIP_W/2, I_W - I_SHIP_W/2]
  assert.equal(setShip(iv, -50).ship.x, I_SHIP_W / 2);
  assert.equal(setShip(iv, 9999).ship.x, I_W - I_SHIP_W / 2);
  ok("invaders: state mở màn + start + setShip clamp 2 mép");
}

// ── W7 batch 2: fruitninja / memorysolo / maze / pianotiles / slide15 ────────
import { newFruitNinja, slashFruitNinja } from "../lib/games/solo/fruitninja";
import { newMemorySolo, flipCell } from "../lib/games/solo/memorysolo";
import { newMaze, moveMaze } from "../lib/games/solo/maze";
import {
  newPianoTiles,
  tapLane,
  tickPianoTiles,
} from "../lib/games/solo/pianotiles";
import {
  newSlide15,
  moveCell,
  isSlide15Solved,
  slide15Score,
} from "../lib/games/solo/slide15";

// fruitninja: deterministic + chém bom → over
{
  const a = newFruitNinja(42);
  const b = newFruitNinja(42);
  assert.deepEqual(a, b);
  ok("fruitninja: cùng seed → cùng state ban đầu (deterministic)");

  const bomb = {
    ...a,
    started: true,
    fruits: [
      {
        id: 1,
        x: 180,
        y: 250,
        vx: 0,
        vy: 0,
        r: 20,
        color: "#333",
        kind: "bomb" as const,
        alive: true,
      },
    ],
  };
  assert.equal(slashFruitNinja(bomb, [{ x: 180, y: 250 }]).state.over, true);
  ok("fruitninja: chém bom → over");
}

// memorysolo: cùng deck + lật đúng cặp / sai
{
  const s = newMemorySolo(7);
  assert.deepEqual(s.deck, newMemorySolo(7).deck);
  ok("memorysolo: cùng seed → cùng deck");

  const b = s.deck.findIndex((v, i) => i > 0 && v === s.deck[0]);
  let m = flipCell(s, 0, 1000);
  m = flipCell(m, b, 1100);
  assert.equal(m.matched.length, 2);
  assert.equal(m.moves, 1);
  ok("memorysolo: lật đúng cặp → matched + moves+1");

  const wrong1 = s.deck.findIndex((v, i) => i > 0 && v !== s.deck[0]);
  const w = flipCell(flipCell(s, 0, 1000), wrong1, 1100);
  assert.equal(w.matched.length, 0);
  ok("memorysolo: lật sai → chưa matched");
}

// maze: cùng grid + tường chặn + tới đích
{
  const m = newMaze(9);
  assert.deepEqual(m.grid, newMaze(9).grid);
  ok("maze: cùng seed → cùng grid");

  const wallMove = moveMaze(m, "left", 1000);
  assert.equal(wallMove.pos.x, m.pos.x);
  assert.equal(wallMove.moves, 0);
  ok("maze: đi ra ngoài biên → no-op");

  const nearGoal = { ...m, pos: { x: m.goal.x - 1, y: m.goal.y } };
  const won = moveMaze(nearGoal, "right", 2000);
  assert.equal(won.over, true);
  ok("maze: tới đích → over");
}

// pianotiles: tap đúng nhịp + trật nhịp + bỏ qua nốt
{
  const p = newPianoTiles(5);
  const note = p.notes[0]!;
  const hit = tapLane(p, note.lane, note.tickAt);
  assert.equal(hit.hit, true);
  assert.equal(hit.state.score, 1);
  assert.equal(hit.state.combo, 1);
  ok("pianotiles: tap đúng nhịp → +1 + combo");

  const miss = tapLane(p, note.lane, note.tickAt + 10000);
  assert.equal(miss.hit, false);
  assert.equal(miss.state.combo, 0);
  ok("pianotiles: tap trật nhịp → combo 0");

  assert.equal(tickPianoTiles(p, note.tickAt + 1000).over, true);
  ok("pianotiles: bỏ qua nốt → over");
}

// slide15: xáo không solved + kề trống + không kề + nước cuối
{
  const s = newSlide15(3);
  assert.equal(isSlide15Solved(s.board), false);
  ok("slide15: board xáo không phải solved");

  const empty = s.board.indexOf(0);
  const neighbor = empty % 4 !== 3 ? empty + 1 : empty - 1;
  const moved = moveCell(s, neighbor, 1000);
  assert.equal(moved.moves, 1);
  ok("slide15: move ô kề trống → moves+1");

  const farIdx = empty === 0 ? 15 : 0;
  assert.equal(moveCell(s, farIdx, 1100).moves, 0);
  ok("slide15: move ô không kề → no-op");

  const near = { ...s, board: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 0, 15] };
  const won = moveCell(near, 15, 1200);
  assert.equal(won.over, true);
  assert.ok(slide15Score(won) > 0);
  ok("slide15: nước cuối → over + score>0");
}

console.log(`\n${n} smoke-solo checks passed ✅`);
