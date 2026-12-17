import type { LevelDef } from "../types";

const WIDTH = 15;
const HEIGHT = 20;
type Grid = string[][];

/** Tạo pattern 15×20; mỗi level vẫn nhận walls là chuỗi nhiều dòng #/. */
function pattern(build: (grid: Grid) => void): string {
  const grid = Array.from({ length: HEIGHT }, () =>
    Array.from({ length: WIDTH }, () => "."),
  );
  build(grid);
  return grid.map((row) => row.join("")).join("\n");
}

function h(grid: Grid, y: number, from: number, to: number, gaps: number[] = []) {
  for (let x = from; x <= to; x += 1) {
    if (!gaps.includes(x) && grid[y]) grid[y]![x] = "#";
  }
}

function v(grid: Grid, x: number, from: number, to: number, gaps: number[] = []) {
  for (let y = from; y <= to; y += 1) {
    if (!gaps.includes(y) && grid[y]) grid[y]![x] = "#";
  }
}

function block(grid: Grid, x: number, y: number, w: number, height: number) {
  for (let row = y; row < y + height; row += 1) {
    for (let col = x; col < x + w; col += 1) {
      if (grid[row]) grid[row]![col] = "#";
    }
  }
}

function border(grid: Grid) {
  h(grid, 0, 0, WIDTH - 1);
  h(grid, HEIGHT - 1, 0, WIDTH - 1);
  v(grid, 0, 0, HEIGHT - 1);
  v(grid, WIDTH - 1, 0, HEIGHT - 1);
}

const walls = {
  empty: pattern(() => undefined),
  pillars: pattern((g) => {
    block(g, 2, 3, 1, 3);
    block(g, 12, 3, 1, 3);
    block(g, 4, 9, 1, 1);
    block(g, 10, 9, 1, 2);
    block(g, 4, 11, 1, 1);
    block(g, 2, 14, 1, 3);
    block(g, 12, 14, 1, 3);
  }),
  border: pattern(border),
  vertical: pattern((g) => {
    for (const x of [2, 12]) {
      v(g, x, 2, 4);
      v(g, x, 6, 8);
      v(g, x, 11, 13);
      v(g, x, 15, 17);
    }
  }),
  horizontal: pattern((g) => {
    h(g, 3, 4, 8);
    h(g, 5, 6, 10);
    h(g, 8, 2, 6);
    h(g, 12, 6, 10);
    h(g, 14, 2, 6);
    h(g, 16, 4, 8);
  }),
  maze: pattern((g) => {
    h(g, 2, 1, 6);
    v(g, 6, 2, 7);
    h(g, 7, 6, 12);
    v(g, 12, 7, 11);
    h(g, 5, 9, 14);
    v(g, 9, 3, 5);
    v(g, 2, 5, 14, [9, 10]);
    h(g, 14, 2, 8);
    v(g, 8, 14, 18);
    h(g, 18, 8, 13);
    v(g, 13, 14, 18);
  }),
  donut: pattern((g) => {
    h(g, 4, 2, 10);
    h(g, 14, 2, 10);
    v(g, 2, 4, 14);
    v(g, 10, 4, 14, [8]);
  }),
  cross: pattern((g) => {
    v(g, 7, 2, 14, [6, 10]);
    h(g, 6, 2, 12);
  }),
  zigzag: pattern((g) => {
    for (const y of [1, 5, 9, 13, 17]) h(g, y, 0, 5);
    for (const y of [3, 7, 11, 15]) h(g, y, 9, 14);
  }),
  spiral: pattern((g) => {
    h(g, 2, 2, 12);
    v(g, 12, 2, 16);
    h(g, 16, 2, 12);
    v(g, 2, 6, 16);
    h(g, 6, 2, 9);
    v(g, 9, 6, 12);
    h(g, 12, 4, 9);
    v(g, 4, 9, 12);
  }),
  tight: pattern((g) => {
    v(g, 2, 1, 18, [5, 6, 12]);
    v(g, 5, 1, 18, [3, 10, 11, 16]);
    v(g, 8, 1, 18, [5, 6, 10, 13]);
    v(g, 11, 1, 18, [3, 9, 10, 15]);
    h(g, 7, 5, 8, [6]);
    h(g, 14, 8, 13, [11]);
  }),
  gauntlet: pattern((g) => {
    border(g);
    v(g, 3, 1, 18, [4, 10, 15]);
    v(g, 7, 1, 18, [5, 10, 11, 16]);
    v(g, 11, 1, 18, [3, 9, 10, 14]);
    block(g, 5, 4, 1, 2);
    block(g, 9, 4, 1, 2);
    block(g, 5, 8, 1, 2);
    block(g, 9, 8, 1, 2);
    block(g, 5, 12, 1, 2);
    block(g, 9, 12, 1, 2);
    block(g, 5, 16, 1, 1);
    block(g, 9, 16, 1, 1);
  }),
} as const;

function level(
  id: number,
  name: string,
  layout: keyof typeof walls,
  speedFactor: number,
  targetFood: number,
): LevelDef {
  return {
    id,
    name,
    goal: `Ăn ${targetFood} mồi, tránh tường và thân rắn`,
    params: { walls: walls[layout], speedFactor, targetFood },
    par: { score: targetFood, timeMs: targetFood * 8_000 },
  };
}

/** 12 màn tăng dần mật độ tường, tốc độ và mục tiêu mồi. */
export const snakeLevels: LevelDef[] = [
  level(1, "Sân trống", "empty", 0.9, 5),
  level(2, "Bốn trụ", "pillars", 0.94, 6),
  level(3, "Vành đai", "border", 0.98, 6),
  level(4, "Hành lang dọc", "vertical", 1.02, 7),
  level(5, "Hành lang ngang", "horizontal", 1.06, 7),
  level(6, "Mê cung nhỏ", "maze", 1.1, 8),
  level(7, "Vòng tròn", "donut", 1.13, 8),
  level(8, "Ngã tư", "cross", 1.16, 9),
  level(9, "Đường zíc-zắc", "zigzag", 1.19, 10),
  level(10, "Xoắn ốc", "spiral", 1.22, 11),
  level(11, "Mê cung chật", "tight", 1.25, 12),
  level(12, "Thử thách tối thượng", "gauntlet", 1.28, 15),
];
