// g2048.ts — logic thuần game 2048 (4×4), không phụ thuộc React.
//
// cells = flat 16 (row-major), 0 = ô trống. Spawn: ô trống ngẫu nhiên →
// 2 (90%) hoặc 4 (10%). won = đã chạm 2048. LevelDef là tuỳ chọn: classic
// vẫn chơi vô hạn; level dừng khi đạt targetTile hoặc hết maxMoves.

import type { LevelDef } from "../levels/types";

export interface G2048State {
  cells: number[];
  score: number;
  /** đã từng đạt 2048 (hiện 🏆 một lần) */
  won: boolean;
  /** hết nước đi → game over */
  over: boolean;
  /** số nước đã đi — UI animate spawn */
  moves: number;
  /** Các field level là optional để state classic giữ nguyên shape cũ. */
  completed?: boolean;
  targetTile?: number;
  maxMoves?: number;
  levelId?: number;
}

export type Dir2048 = "up" | "down" | "left" | "right";

const N = 4;

function spawn(cells: number[], rng: () => number): number[] {
  const empty = cells.flatMap((v, i) => (v === 0 ? [i] : []));
  if (empty.length === 0) return cells;
  const next = [...cells];
  next[empty[Math.floor(rng() * empty.length)]] = rng() < 0.9 ? 2 : 4;
  return next;
}

function positiveParam(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : undefined;
}

/** Gắn goal sau merge/spawn; không thêm field nào khi chạy classic. */
function settle2048(
  prev: G2048State,
  cells: number[],
  score: number,
  moves: number,
  boardOver: boolean,
): G2048State {
  const base: G2048State = {
    cells,
    score,
    won: prev.won || cells.some((v) => v >= 2048),
    over: boardOver,
    moves,
  };
  const hasLevel =
    prev.levelId !== undefined ||
    prev.targetTile !== undefined ||
    prev.maxMoves !== undefined ||
    prev.completed !== undefined;
  if (!hasLevel) return base;

  const completed =
    prev.completed === true ||
    (prev.targetTile !== undefined && cells.some((v) => v >= prev.targetTile!));
  const moveLimitReached = prev.maxMoves !== undefined && moves >= prev.maxMoves;
  return {
    ...base,
    ...(prev.levelId === undefined ? {} : { levelId: prev.levelId }),
    ...(prev.targetTile === undefined ? {} : { targetTile: prev.targetTile }),
    ...(prev.maxMoves === undefined ? {} : { maxMoves: prev.maxMoves }),
    completed,
    over: !completed && (boardOver || moveLimitReached),
  };
}

export function new2048(
  rng: () => number = Math.random,
  def?: LevelDef,
): G2048State {
  let cells = new Array<number>(N * N).fill(0);
  cells = spawn(cells, rng);
  cells = spawn(cells, rng);
  const targetTile = positiveParam(def?.params?.targetTile);
  const maxMoves = positiveParam(def?.params?.maxMoves);
  return {
    cells,
    score: 0,
    won: false,
    over: false,
    moves: 0,
    ...(def ? { levelId: def.id } : {}),
    ...(targetTile === undefined ? {} : { targetTile }),
    ...(maxMoves === undefined ? {} : { maxMoves }),
    ...(def || targetTile !== undefined || maxMoves !== undefined
      ? { completed: targetTile !== undefined && cells.some((v) => v >= targetTile) }
      : {}),
  };
}

/** Trượt+merge 1 dãy 4 ô về phía đầu mảng. Trả {line, gained}. */
function slide(line: number[]): { line: number[]; gained: number } {
  const v = line.filter((x) => x !== 0);
  let gained = 0;
  for (let i = 0; i + 1 < v.length; i++) {
    if (v[i] === v[i + 1]) {
      v[i] *= 2;
      gained += v[i];
      v.splice(i + 1, 1);
    }
  }
  while (v.length < N) v.push(0);
  return { line: v, gained };
}

/** Lấy 4 index của 1 hàng/cột theo hướng — thứ tự "gần đích trước". */
function lanes(dir: Dir2048): number[][] {
  const lanes: number[][] = [];
  for (let i = 0; i < N; i++) {
    const idx: number[] = [];
    for (let j = 0; j < N; j++) {
      const r = dir === "down" ? N - 1 - j : dir === "up" ? j : i;
      const c = dir === "right" ? N - 1 - j : dir === "left" ? j : i;
      idx.push(r * N + c);
    }
    lanes.push(idx);
  }
  return lanes;
}

/** Đi 1 nước — null nếu không ô nào đổi (không spawn). */
export function move2048(
  state: G2048State,
  dir: Dir2048,
  rng: () => number = Math.random,
): G2048State | null {
  if (state.over || state.completed) return null;
  const next = [...state.cells];
  let gained = 0;
  for (const idxs of lanes(dir)) {
    const { line, gained: g } = slide(idxs.map((i) => state.cells[i]));
    gained += g;
    idxs.forEach((cell, k) => {
      next[cell] = line[k];
    });
  }
  if (next.every((v, i) => v === state.cells[i])) return null;
  const spawned = spawn(next, rng);
  return settle2048(
    state,
    spawned,
    state.score + gained,
    state.moves + 1,
    isOver(spawned),
  );
}

/** Hết ô trống và không còn cặp kề bằng nhau → over. */
export function isOver(cells: number[]): boolean {
  if (cells.some((v) => v === 0)) return false;
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      const v = cells[r * N + c];
      if (c + 1 < N && cells[r * N + c + 1] === v) return false;
      if (r + 1 < N && cells[(r + 1) * N + c] === v) return false;
    }
  return true;
}

// ── C2 (canvas 2048) — transitions cho render ───────────────────────────────
// Dùng chung slide/lanes/settle với move2048 để luật classic và level đồng nhất.

/** 1 tile nguồn trượt tới ô đích. Cặp gộp = 2 records chung `to`;
 *  value = giá trị tile TẠI ĐÍCH sau khi gộp (bằng đôi khi merged=true). */
export interface MoveRecord2048 {
  from: number;
  to: number;
  merged: boolean;
  value: number;
}

/**
 * Trượt + gộp 1 nước KHÔNG spawn — trả board sau gộp + records cho animation.
 *
 * - Board/score/won/moves replicate đúng move2048: dùng lại đúng slide() +
 *   lanes() (không viết lại rule gộp) — khác duy nhất: KHÔNG gọi spawn().
 * - Classic: over luôn false vì component tự spawn rồi tính isOver. Level có
 *   maxMoves có thể over ngay sau nước cuối; completed luôn được giữ thắng.
 * - Trả null khi prev.over/completed hoặc board không đổi — giống move2048.
 */
export function transitions2048(
  prev: G2048State,
  dir: Dir2048,
): { state: G2048State; moves: MoveRecord2048[] } | null {
  if (prev.over || prev.completed) return null;
  const next = [...prev.cells];
  const records: MoveRecord2048[] = [];
  let gained = 0;
  for (const idxs of lanes(dir)) {
    const line = idxs.map((i) => prev.cells[i]);
    // board + điểm: đúng hàm slide() của move2048 — equivalence tuyệt đối
    const { line: mergedLine, gained: g } = slide(line);
    gained += g;
    idxs.forEach((cell, k) => {
      next[cell] = mergedLine[k];
    });
    // trace song song slide() để sinh records — 1 slot = {value sau gộp, ô nguồn}
    const slots: Array<{ value: number; srcs: number[] }> = [];
    line.forEach((v, j) => {
      if (v !== 0) slots.push({ value: v, srcs: [idxs[j]] });
    });
    for (let i = 0; i + 1 < slots.length; i++) {
      if (slots[i].value === slots[i + 1].value) {
        slots[i].value *= 2;
        slots[i].srcs.push(...slots[i + 1].srcs);
        slots.splice(i + 1, 1);
      }
    }
    slots.forEach((slot, k) => {
      const dest = idxs[k];
      if (slot.srcs.length === 2) {
        // cặp gộp: cả 2 ô nguồn trượt về dest (kể cả src đứng yên tại dest)
        records.push({ from: slot.srcs[0], to: dest, merged: true, value: slot.value });
        records.push({ from: slot.srcs[1], to: dest, merged: true, value: slot.value });
      } else if (slot.srcs[0] !== dest) {
        records.push({ from: slot.srcs[0], to: dest, merged: false, value: slot.value });
      }
      // srcs[0] === dest && không gộp: tile đứng yên → không record (vẽ tĩnh)
    });
  }
  if (next.every((v, i) => v === prev.cells[i])) return null;
  return {
    state: settle2048(prev, next, prev.score + gained, prev.moves + 1, false),
    moves: records,
  };
}
