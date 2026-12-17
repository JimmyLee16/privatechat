import type { LevelDef } from "../types";

const NAMES = [
  "Nền móng",
  "Phố nhỏ",
  "Cao ốc",
  "Trên mái nhà",
  "Ranh giới xanh",
  "Đám mây đầu tiên",
  "Đường chân trờ i",
  "Thuỷ tinh",
  "Trên tầng mây",
  "Gió nhẹ",
  "Gió chéo",
  "Bầu trờ i xoáy",
  "Vệt nắng",
  "Tầng bình lưu",
  "Ánh sao",
  "Quỹ đạo",
  "Thiên hà",
  "Sao băng",
  "Vô cực",
  "Đỉnh vũ trụ",
] as const;

const HEIGHTS = [
  8, 10, 12, 14, 16, 18, 20, 21, 22, 24,
  26, 28, 29, 30, 32, 34, 36, 37, 38, 40,
] as const;

/**
 * 20 màn Stack. score trong LevelResult = số tầng đã chồng, nên par.score
 * chính là goalHeight (không phải số PERFECT); sao thứ ba thưởng cho par.timeMs.
 */
export const stackLevels: readonly LevelDef[] = HEIGHTS.map((goalHeight, index) => {
  const id = index + 1;
  const wind = id >= 10 ? 1 : 0;
  return {
    id,
    name: NAMES[index]!,
    goal: `Chồng ${goalHeight} tầng${wind ? " giữa gió dao động" : ""}`,
    params: {
      goalHeight,
      speedFactor: Number((0.82 + index * 0.035).toFixed(3)),
      wind,
      startWidth: 110 - Math.floor(index / 5) * 4,
    },
    par: {
      score: goalHeight,
      timeMs: Math.round(goalHeight * (4.2 - index * 0.06)) * 1000,
    },
  };
});
