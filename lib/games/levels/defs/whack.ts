import type { LevelDef } from "@/lib/games/levels/types";

function whackLevel(
  id: number,
  name: string,
  durationSec: number,
  spawnInterval: number,
  upTimeMs: number,
  typeWeights: string,
  targetScore: number,
): LevelDef {
  return {
    id,
    name,
    goal: `Đạt ${targetScore} điểm khi hết giờ · đập bom mất 1 mạng · thú thoát chỉ mất combo.`,
    // spawnInterval/upTimeMs đều là ms; durationSec là giây.
    params: { durationSec, spawnInterval, upTimeMs, typeWeights, targetScore },
    // Qua màn luôn được 2 sao (completed + time par); vượt 150% target để lấy sao 3.
    par: { score: Math.ceil(targetScore * 1.5), timeMs: durationSec * 1_000 },
  };
}

/** 12 wave tăng nhịp spawn, rút up-time và trộn nhiều fast/armored/bomb hơn. */
export const whackLevels: readonly LevelDef[] = [
  whackLevel(1, "Vườn mới", 30, 900, 1_100, "normal:84,fast:8,armored:5,bomb:2,golden:1", 120),
  whackLevel(2, "Bước nhanh", 30, 850, 1_050, "normal:78,fast:10,armored:7,bomb:4,golden:1", 150),
  whackLevel(3, "Mũ sắt", 32, 800, 1_000, "normal:72,fast:13,armored:9,bomb:5,golden:1", 190),
  whackLevel(4, "Cỏ xào xạc", 32, 750, 950, "normal:65,fast:16,armored:12,bomb:6,golden:1", 230),
  whackLevel(5, "Bụi rậm", 35, 700, 900, "normal:58,fast:19,armored:15,bomb:7,golden:1", 280),
  whackLevel(6, "Nắng gắt", 35, 650, 850, "normal:51,fast:22,armored:18,bomb:8,golden:1", 330),
  whackLevel(7, "Đất rung", 38, 600, 800, "normal:45,fast:25,armored:20,bomb:9,golden:1", 390),
  whackLevel(8, "Mưa búa", 38, 550, 760, "normal:39,fast:28,armored:22,bomb:10,golden:1", 450),
  whackLevel(9, "Hang ồn ào", 40, 510, 720, "normal:33,fast:31,armored:24,bomb:11,golden:1", 520),
  whackLevel(10, "Vườn hỗn loạn", 40, 470, 680, "normal:27,fast:33,armored:26,bomb:13,golden:1", 590),
  whackLevel(11, "Bom rải", 42, 440, 640, "normal:21,fast:35,armored:28,bomb:15,golden:1", 670),
  whackLevel(12, "Chúa tể vườn", 45, 400, 600, "normal:15,fast:36,armored:30,bomb:17,golden:2", 750),
];
