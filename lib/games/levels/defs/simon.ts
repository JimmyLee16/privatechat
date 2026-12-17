import type { LevelDef } from "../types";

const GOALS = [5, 6, 7, 8, 10, 11, 12, 14, 15, 16, 18, 20] as const;
const PLAYBACK = [560, 540, 520, 500, 480, 460, 440, 420, 400, 380, 360, 340] as const;
const NAMES = [
  "Tia sáng đầu tiên",
  "Nhịp cầu vồng",
  "Bốn sắc màu",
  "Dải đèn nhấp nháy",
  "Nhịp tăng tốc",
  "Bản giao hưởng nhỏ",
  "Đuổi theo ánh sáng",
  "Chuỗi sắc màu dài",
  "Bậc thầy ghi nhớ",
  "Đảo ngược đầu tiên",
  "Gương ngược sáng",
  "Simon ngược huyền thoại",
] as const;

/**
 * 12 màn Simon: mục tiêu 5→20 vòng, playback nhanh dần theo màn và theo
 * từng vòng trong engine; màn 10–12 yêu cầu nhập chuỗi NGƯỢC.
 *
 * LevelResult.score = số vòng đã clear, nên par.score = goalRounds (hoàn
 * thành màn đảm bảo sao thứ hai). Sao thứ ba đạt khi tổng thờ i gian chơi,
 * gồm cả playback, không vượt par.timeMs.
 */
export const simonLevels: readonly LevelDef[] = GOALS.map((goalRounds, index) => {
  const mode = index >= GOALS.length - 3 ? "reverse" : "classic";
  const playbackMs = PLAYBACK[index]!;
  const timeMs = Math.round(
    (goalRounds * goalRounds * 190 + goalRounds * 1_800 + 12_000) / 1_000,
  ) * 1_000;
  return {
    id: index + 1,
    name: NAMES[index]!,
    goal: `Hoàn thành ${goalRounds} vòng${mode === "reverse" ? " theo thứ tự ngược" : ""}`,
    params: { goalRounds, playbackMs, mode },
    par: { score: goalRounds, timeMs },
  };
});
