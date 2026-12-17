import type { LevelDef } from "../types";

/** 12 màn: 3×3 → 5×5, lượt xáo tăng dần; màn 12 dùng seed ngày UTC. */
export const slide15Levels = [
  {
    id: 1,
    name: "Khởi động gỗ",
    goal: "Xếp các số 1→8",
    params: { size: 3, shuffleMoves: 20, skin: "wood", daily: 0 },
    par: { moves: 18, timeMs: 30_000 },
  },
  {
    id: 2,
    name: "Vân gỗ nhanh",
    goal: "Xếp các số 1→8",
    params: { size: 3, shuffleMoves: 32, skin: "wood", daily: 0 },
    par: { moves: 26, timeMs: 40_000 },
  },
  {
    id: 3,
    name: "Thép nhỏ gọn",
    goal: "Xếp các số 1→8",
    params: { size: 3, shuffleMoves: 48, skin: "metal", daily: 0 },
    par: { moves: 36, timeMs: 50_000 },
  },
  {
    id: 4,
    name: "Bàn cổ điển",
    goal: "Xếp các số 1→15",
    params: { size: 4, shuffleMoves: 64, skin: "wood", daily: 0 },
    par: { moves: 52, timeMs: 75_000 },
  },
  {
    id: 5,
    name: "Bánh răng bạc",
    goal: "Xếp các số 1→15",
    params: { size: 4, shuffleMoves: 80, skin: "metal", daily: 0 },
    par: { moves: 64, timeMs: 90_000 },
  },
  {
    id: 6,
    name: "Gỗ sồi khéo léo",
    goal: "Xếp các số 1→15",
    params: { size: 4, shuffleMoves: 100, skin: "wood", daily: 0 },
    par: { moves: 78, timeMs: 105_000 },
  },
  {
    id: 7,
    name: "Nhịp kim loại",
    goal: "Xếp các số 1→15",
    params: { size: 4, shuffleMoves: 120, skin: "metal", daily: 0 },
    par: { moves: 92, timeMs: 120_000 },
  },
  {
    id: 8,
    name: "Bậc thầy 15",
    goal: "Xếp các số 1→15",
    params: { size: 4, shuffleMoves: 140, skin: "wood", daily: 0 },
    par: { moves: 106, timeMs: 140_000 },
  },
  {
    id: 9,
    name: "Đại bàn thép",
    goal: "Xếp các số 1→24",
    params: { size: 5, shuffleMoves: 160, skin: "metal", daily: 0 },
    par: { moves: 125, timeMs: 170_000 },
  },
  {
    id: 10,
    name: "Ma trận gỗ",
    goal: "Xếp các số 1→24",
    params: { size: 5, shuffleMoves: 180, skin: "wood", daily: 0 },
    par: { moves: 145, timeMs: 200_000 },
  },
  {
    id: 11,
    name: "Thử thách titan",
    goal: "Xếp các số 1→24",
    params: { size: 5, shuffleMoves: 200, skin: "metal", daily: 0 },
    par: { moves: 165, timeMs: 230_000 },
  },
  {
    id: 12,
    name: "Bàn mới mỗi ngày",
    goal: "Xếp các số 1→24 · seed đổi theo ngày",
    params: { size: 5, shuffleMoves: 220, skin: "wood", daily: 1 },
    par: { moves: 185, timeMs: 260_000 },
  },
] as const satisfies readonly LevelDef[];
