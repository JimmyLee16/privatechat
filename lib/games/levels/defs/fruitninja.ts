import type { LevelDef } from "@/lib/games/levels/types";

const EARLY_MIX = "watermelon,orange,apple";
const LEMON_MIX = `${EARLY_MIX},lemon`;
const KIWI_MIX = `${LEMON_MIX},kiwi`;
const FULL_MIX = `${KIWI_MIX},strawberry`;

function fruitLevel(
  id: number,
  name: string,
  durationSec: number,
  spawnInterval: number,
  bombChance: number,
  targetScore: number,
  fruitMix: string,
  parTimeSec: number,
): LevelDef {
  return {
    id,
    name,
    goal: `Đạt ${targetScore} điểm trước khi hết giờ; chém bom hoặc rơi 3 trái sẽ thua.`,
    params: { durationSec, spawnInterval, bombChance, targetScore, fruitMix },
    // Đạt target đã có 2 sao; sao thứ ba thưởng cho nhát chém nhanh.
    par: { score: targetScore, timeMs: parTimeSec * 1000 },
  };
}

/** Mục tiêu đạt là thắng ngay; không cần chờ đồng hồ màn chạy hết. */
export const fruitninjaLevels: readonly LevelDef[] = [
  fruitLevel(1, "Nhịp đầu", 35, 0.9, 0.06, 12, EARLY_MIX, 22),
  fruitLevel(2, "Chanh tươi", 35, 0.84, 0.08, 16, LEMON_MIX, 24),
  fruitLevel(3, "Kiwi xoay", 40, 0.78, 0.09, 20, KIWI_MIX, 25),
  fruitLevel(4, "Dâu đỏ", 40, 0.72, 0.1, 24, FULL_MIX, 26),
  fruitLevel(5, "Vườn rộn", 45, 0.66, 0.12, 28, FULL_MIX, 28),
  fruitLevel(6, "Mưa trái", 45, 0.6, 0.13, 32, FULL_MIX, 29),
  fruitLevel(7, "Ngòi cháy", 50, 0.55, 0.15, 37, FULL_MIX, 30),
  fruitLevel(8, "Tay nhanh", 50, 0.5, 0.16, 42, FULL_MIX, 31),
  fruitLevel(9, "Bão vườn", 55, 0.46, 0.18, 47, FULL_MIX, 32),
  fruitLevel(10, "Lưỡi liềm", 55, 0.42, 0.2, 52, FULL_MIX, 33),
  fruitLevel(11, "Bom rải", 60, 0.38, 0.22, 58, FULL_MIX, 34),
  fruitLevel(12, "Đại kiếm sư", 60, 0.34, 0.24, 65, FULL_MIX, 35),
];
