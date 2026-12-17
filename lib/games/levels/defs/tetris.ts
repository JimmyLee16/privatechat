import type { LevelDef } from "@/lib/games/levels/types";

const marathonLevels: LevelDef[] = Array.from({ length: 15 }, (_, index) => {
  const id = index + 1;
  return {
    id,
    name: `Marathon ${id}`,
    goal: "Xoá 20 hàng ở tốc độ khởi đầu tương ứng",
    params: { mode: "marathon", startLevel: id, goalLines: 20 },
    par: {
      score: 1500 + id * 250,
      timeMs: Math.max(120000, 300000 - index * 12000),
    },
  };
});

/** 15 màn Marathon, Sprint 40 hàng và Ultra hai phút. */
export const tetrisLevels: readonly LevelDef[] = [
  ...marathonLevels,
  {
    id: 16,
    name: "Sprint · 40 hàng",
    goal: "Xoá 40 hàng nhanh nhất có thể",
    params: { mode: "sprint", goalLines: 40 },
    par: { timeMs: 120000 },
  },
  {
    id: 17,
    name: "Ultra · 2 phút",
    goal: "Ghi nhiều điểm nhất trong hai phút",
    params: { mode: "ultra", durationSec: 120 },
    par: { score: 10000 },
  },
];
