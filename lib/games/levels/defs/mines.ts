import type { LevelDef } from "../types";

function level(
  id: number,
  name: string,
  cols: number,
  rows: number,
  mines: number,
  timeMs: number,
): LevelDef {
  return {
    id,
    name,
    goal: `Mở hết ô an toàn trên bàn ${cols}×${rows}, tránh ${mines} quả mìn`,
    params: { cols, rows, mines },
    par: { score: cols * rows - mines, timeMs },
  };
}

/** 12 màn campaign + 3 độ khó Minesweeper kinh điển (id 13–15). */
export const minesLevels: readonly LevelDef[] = [
  level(1, "Bước đầu", 9, 9, 10, 60_000),
  level(2, "Cẩn thận", 9, 9, 12, 70_000),
  level(3, "Sườn đồi", 10, 10, 15, 80_000),
  level(4, "Đường hầm", 10, 10, 18, 90_000),
  level(5, "Cánh đồng", 12, 12, 22, 110_000),
  level(6, "Rặng đá", 12, 12, 26, 125_000),
  level(7, "Thung lũng", 14, 14, 30, 150_000),
  level(8, "Mê cung", 14, 14, 35, 170_000),
  level(9, "Trung cấp", 16, 16, 40, 200_000),
  level(10, "Vùng sâu", 16, 16, 45, 220_000),
  level(11, "Đáy vực", 18, 18, 50, 260_000),
  level(12, "Trường mìn", 20, 20, 60, 320_000),
  level(13, "Kinh điển · Mới bắt đầu", 9, 9, 10, 90_000),
  level(14, "Kinh điển · Trung cấp", 16, 16, 40, 240_000),
  level(15, "Kinh điển · Chuyên gia", 24, 24, 99, 480_000),
];
