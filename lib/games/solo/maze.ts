// maze.ts — Mê cung solo recursive-backtracker có seed, fog và chìa khóa tuỳ chọn.
// Pure logic, state JSON-serializable; component lo canvas, input và đồng hồ.
// grid[y][x] === true là TƯỜNG; false là đường đi.

import type { LevelDef } from "@/lib/games/levels/types";
import { mulberry32 } from "../seed";

export const MAZE_WIDTH = 12;
export const MAZE_HEIGHT = 16;
export const MAZE_FOG_RADIUS = 3;

export interface MazePoint {
  x: number;
  y: number;
}

export type MazeDirection = "up" | "down" | "left" | "right";

export interface MazeKey extends MazePoint {
  id: number;
  collected: boolean;
}

export interface MazeState {
  grid: boolean[][];
  start: MazePoint;
  goal: MazePoint;
  pos: MazePoint;
  moves: number;
  startedAt: number | null;
  elapsed: number;
  over: boolean;
  /** Các ô từng lộ diện; khi fog tắt toàn bộ bản đồ được mở sẵn. */
  explored: boolean[][];
  /** Các ô đường đi đã ghé, dùng vẽ breadcrumb. */
  visited: MazePoint[];
  fog: boolean;
  /** Danh sách cố định để HUD/minimap biết tổng số chìa và trạng thái nhặt. */
  keys: MazeKey[];
  keysCollected: number;
}

export type MazeLevelDef = Pick<LevelDef, "params">;

const BACKTRACKER_DIRS = [
  { x: 0, y: -2 },
  { x: 2, y: 0 },
  { x: 0, y: 2 },
  { x: -2, y: 0 },
] as const;

const MOVE_DIRS: Record<MazeDirection, MazePoint> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const pointKey = (p: MazePoint) => `${p.x},${p.y}`;

/** Recursive-backtracker (stack tường minh) trên các nút cách nhau 2 ô.
 * Với kích thước chẵn, phần dư được nối vào góc goal để goal luôn đúng
 * { x: w - 1, y: h - 1 } và có đường tới từ mê cung chính. */
export function generateMaze(
  seed: number,
  w = MAZE_WIDTH,
  h = MAZE_HEIGHT,
): boolean[][] {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 3 || h < 3) {
    throw new RangeError("Mê cung cần kích thước nguyên tối thiểu 3×3");
  }

  const rnd = mulberry32(seed);
  const grid = Array.from({ length: h }, () => Array<boolean>(w).fill(true));
  const visited = Array.from({ length: h }, () =>
    Array<boolean>(w).fill(false),
  );

  const mazeW = w % 2 === 0 ? w - 1 : w;
  const mazeH = h % 2 === 0 ? h - 1 : h;
  const stack: MazePoint[] = [{ x: 0, y: 0 }];
  grid[0]![0] = false;
  visited[0]![0] = true;

  while (stack.length > 0) {
    const current = stack[stack.length - 1]!;
    const choices = BACKTRACKER_DIRS.flatMap((d) => {
      const x = current.x + d.x;
      const y = current.y + d.y;
      return x >= 0 && x < mazeW && y >= 0 && y < mazeH && !visited[y]![x]
        ? [{ x, y, betweenX: current.x + d.x / 2, betweenY: current.y + d.y / 2 }]
        : [];
    });

    if (choices.length === 0) {
      stack.pop();
      continue;
    }

    const next = choices[Math.floor(rnd() * choices.length)]!;
    grid[next.betweenY]![next.betweenX] = false;
    grid[next.y]![next.x] = false;
    visited[next.y]![next.x] = true;
    stack.push({ x: next.x, y: next.y });
  }

  let x = mazeW - 1;
  let y = mazeH - 1;
  while (x < w - 1) {
    x += 1;
    grid[y]![x] = false;
  }
  while (y < h - 1) {
    y += 1;
    grid[y]![x] = false;
  }
  grid[0]![0] = false;
  grid[h - 1]![w - 1] = false;
  return grid;
}

function revealAround(
  explored: boolean[][],
  pos: MazePoint,
  fog: boolean,
): boolean[][] {
  if (!fog) return explored;
  let next: boolean[][] | null = null;
  for (let y = Math.max(0, pos.y - MAZE_FOG_RADIUS); y <= Math.min(explored.length - 1, pos.y + MAZE_FOG_RADIUS); y += 1) {
    for (let x = Math.max(0, pos.x - MAZE_FOG_RADIUS); x <= Math.min(explored[0]!.length - 1, pos.x + MAZE_FOG_RADIUS); x += 1) {
      if (explored[y]![x]) continue;
      const dx = x - pos.x;
      const dy = y - pos.y;
      if (dx * dx + dy * dy > MAZE_FOG_RADIUS * MAZE_FOG_RADIUS) continue;
      next ??= explored.map((row) => [...row]);
      next[y]![x] = true;
    }
  }
  return next ?? explored;
}

function distancesFrom(
  grid: boolean[][],
  start: MazePoint,
  blocked?: MazePoint,
): number[][] {
  const distances = grid.map((row) => row.map(() => -1));
  const queue = [{ ...start }];
  distances[start.y]![start.x] = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!;
    const distance = distances[current.y]![current.x]!;
    for (const d of Object.values(MOVE_DIRS)) {
      const x = current.x + d.x;
      const y = current.y + d.y;
      if (y < 0 || y >= grid.length || x < 0 || x >= grid[0]!.length) continue;
      if (blocked && x === blocked.x && y === blocked.y) continue;
      if (grid[y]![x] || distances[y]![x] >= 0) continue;
      distances[y]![x] = distance + 1;
      queue.push({ x, y });
    }
  }
  return distances;
}

function openDegree(grid: boolean[][], p: MazePoint): number {
  let degree = 0;
  for (const d of Object.values(MOVE_DIRS)) {
    const x = p.x + d.x;
    const y = p.y + d.y;
    if (y >= 0 && y < grid.length && x >= 0 && x < grid[0]!.length && !grid[y]![x]) {
      degree += 1;
    }
  }
  return degree;
}

/** Chìa nằm ở dead-end xa và luôn thuộc component liên thông với start. */
function placeKeys(grid: boolean[][], seed: number, count: number, start: MazePoint, goal: MazePoint): MazeKey[] {
  if (count <= 0) return [];
  // Không đặt chìa sau cánh cửa đang khóa: BFS loại goal khỏi đồ thị.
  const distances = distancesFrom(grid, start, goal);
  const rnd = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const candidates: { point: MazePoint; distance: number; tie: number }[] = [];
  for (let y = 0; y < grid.length; y += 1) {
    for (let x = 0; x < grid[0]!.length; x += 1) {
      const point = { x, y };
      if (grid[y]![x] || openDegree(grid, point) !== 1) continue;
      if (pointKey(point) === pointKey(start) || pointKey(point) === pointKey(goal)) continue;
      const distance = distances[y]![x]!;
      if (distance < 0) continue;
      candidates.push({ point, distance, tie: rnd() });
    }
  }
  candidates.sort((a, b) => b.distance - a.distance || a.tie - b.tie);
  return candidates.slice(0, count).map(({ point }, id) => ({
    id,
    ...point,
    collected: false,
  }));
}

/** Không truyền def giữ nguyên mê cung 12×16 và luật chơi cũ. */
export function newMaze(seed: number, def?: MazeLevelDef): MazeState {
  const hasSize = def?.params?.size !== undefined;
  const size = Number(def?.params?.size ?? MAZE_WIDTH);
  const width = hasSize ? size : MAZE_WIDTH;
  const height = hasSize ? size : MAZE_HEIGHT;
  const grid = generateMaze(seed, width, height);
  const start = { x: 0, y: 0 };
  const goal = { x: width - 1, y: height - 1 };
  const fog = def?.params?.fog === 1 || def?.params?.fog === true;
  const requestedKeys = Math.max(0, Math.floor(Number(def?.params?.keys ?? 0) || 0));
  const keys = placeKeys(grid, seed, requestedKeys, start, goal);
  const explored = grid.map((row) => row.map(() => !fog));

  return {
    grid,
    start,
    goal,
    pos: { ...start },
    moves: 0,
    startedAt: null,
    elapsed: 0,
    over: false,
    explored: revealAround(explored, start, fog),
    visited: [{ ...start }],
    fog,
    keys,
    keysCollected: 0,
  };
}

export function isMazeGoalOpen(state: MazeState): boolean {
  return state.keysCollected >= state.keys.length;
}

/** Đi đúng 1 ô; tường hoặc cửa đích còn khóa trả nguyên state. */
export function moveMaze(
  state: MazeState,
  dir: MazeDirection,
  now: number,
): MazeState {
  if (state.over) return state;
  const d = MOVE_DIRS[dir];
  const x = state.pos.x + d.x;
  const y = state.pos.y + d.y;
  if (y < 0 || y >= state.grid.length || x < 0 || x >= state.grid[0]!.length) {
    return state;
  }
  if (state.grid[y]![x]) return state;
  if (x === state.goal.x && y === state.goal.y && !isMazeGoalOpen(state)) {
    return state;
  }

  const pickedKey = state.keys.some(
    (key) => !key.collected && key.x === x && key.y === y,
  );
  const keys = pickedKey
    ? state.keys.map((key) =>
        !key.collected && key.x === x && key.y === y
          ? { ...key, collected: true }
          : key,
      )
    : state.keys;
  const pos = { x, y };
  const visited = state.visited.some((point) => point.x === x && point.y === y)
    ? state.visited
    : [...state.visited, pos];

  return {
    ...state,
    pos,
    moves: state.moves + 1,
    startedAt: state.startedAt ?? now,
    over: x === state.goal.x && y === state.goal.y,
    explored: revealAround(state.explored, pos, state.fog),
    visited,
    keys,
    keysCollected: state.keysCollected + (pickedKey ? 1 : 0),
  };
}

export function tickMaze(state: MazeState, now: number): MazeState {
  const elapsed =
    state.startedAt === null ? 0 : Math.max(0, now - state.startedAt);
  return elapsed === state.elapsed ? state : { ...state, elapsed };
}

/** Điểm càng cao càng tốt: ít nước đi và hoàn thành nhanh nhận điểm cao hơn. */
export function mazeScore(state: MazeState): number {
  return Math.max(
    1,
    Math.round(5000 / (state.moves + state.elapsed / 1000 / 2)),
  );
}
