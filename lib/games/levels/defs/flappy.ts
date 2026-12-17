import type { LevelDef } from "../types";

const NAMES = [
  "Phố quen",
  "Ngõ xanh",
  "Trên mây",
  "Sao đêm",
  "Tòa nhà nhịp",
  "Rừng đu đưa",
  "Mây trôi nhanh",
  "Sao lắc lư",
  "Khe hẹp",
  "Bầu trời",
] as const;

/** 10 màn: khe hẹp dần, tốc độ tăng dần; ống bắt đầu dao động từ màn 4. */
function level(id: number): LevelDef {
  const step = id - 1;
  const gap = Math.round(132 - (step * 32) / 9);
  const speed = Math.round(130 + (step * 60) / 9);
  const pipeEvery = Number((1.9 - (step * 0.4) / 9).toFixed(2));
  const targetScore = Math.round(5 + (step * 10) / 9);
  return {
    id,
    name: NAMES[step]!,
    goal: `Vượt qua ${targetScore} ống${id >= 4 ? " đang chuyển động" : ""}`,
    params: {
      gap,
      speed,
      pipeEvery,
      movingPipes: id >= 4 ? 1 : 0,
      targetScore,
      theme: step % 4,
    },
    par: {
      score: targetScore,
      timeMs: Math.round((targetScore * pipeEvery + 4) * 1000),
    },
  };
}

export const flappyLevels: LevelDef[] = Array.from({ length: 10 }, (_, i) =>
  level(i + 1),
);
