import type { LevelDef } from "../types";

/** 10 màn Lật thẻ: bàn lớn dần, thời gian xem trước ngắn dần. */
export const memorysoloLevels = [
  {
    id: 1,
    name: "Bạn thú đáng yêu",
    goal: "Ghép 6 cặp thú",
    params: { cols: 3, rows: 4, theme: "animals", previewMs: 5000 },
    par: { moves: 9, timeMs: 45_000 },
  },
  {
    id: 2,
    name: "Du hành vũ trụ",
    goal: "Ghép 6 cặp ngoài hành tinh",
    params: { cols: 3, rows: 4, theme: "space", previewMs: 4600 },
    par: { moves: 10, timeMs: 48_000 },
  },
  {
    id: 3,
    name: "Vườn trái cây",
    goal: "Ghép 8 cặp trái cây",
    params: { cols: 4, rows: 4, theme: "food", previewMs: 4200 },
    par: { moves: 13, timeMs: 65_000 },
  },
  {
    id: 4,
    name: "Dạo chơi đồng xanh",
    goal: "Ghép 8 cặp thú",
    params: { cols: 4, rows: 4, theme: "animals", previewMs: 3800 },
    par: { moves: 14, timeMs: 68_000 },
  },
  {
    id: 5,
    name: "Đội hình người máy",
    goal: "Ghép 10 cặp vũ trụ",
    params: { cols: 4, rows: 5, theme: "space", previewMs: 3400 },
    par: { moves: 18, timeMs: 85_000 },
  },
  {
    id: 6,
    name: "Mùa trái chín",
    goal: "Ghép 10 cặp trái cây",
    params: { cols: 4, rows: 5, theme: "food", previewMs: 3000 },
    par: { moves: 19, timeMs: 90_000 },
  },
  {
    id: 7,
    name: "Đại gia đình thú",
    goal: "Ghép 15 cặp thú và biến thể màu",
    params: { cols: 5, rows: 6, theme: "animals", previewMs: 2600 },
    par: { moves: 28, timeMs: 125_000 },
  },
  {
    id: 8,
    name: "Chiến đấu thiên hà",
    goal: "Ghép 15 cặp vũ trụ và biến thể màu",
    params: { cols: 5, rows: 6, theme: "space", previewMs: 2200 },
    par: { moves: 30, timeMs: 130_000 },
  },
  {
    id: 9,
    name: "Lễ hội trái cây",
    goal: "Ghép 18 cặp trái cây",
    params: { cols: 6, rows: 6, theme: "food", previewMs: 1800 },
    par: { moves: 36, timeMs: 165_000 },
  },
  {
    id: 10,
    name: "Siêu trí nhớ vũ trụ",
    goal: "Ghép 18 cặp vũ trụ và biến thể màu",
    params: { cols: 6, rows: 6, theme: "space", previewMs: 1400 },
    par: { moves: 38, timeMs: 170_000 },
  },
] as const satisfies readonly LevelDef[];
