import type { LevelDef } from "../types";

const MILESTONES = [128, 256, 512, 1024, 2048] as const;
const MILESTONE_PARS = [120, 240, 480, 960, 1800] as const;
const MILESTONE_SCORE_PARS = [900, 2200, 5000, 11000, 24000] as const;
const CHALLENGES = [
  { targetTile: 128, maxMoves: 300, parMoves: 100, parScore: 900 },
  { targetTile: 128, maxMoves: 250, parMoves: 90, parScore: 900 },
  { targetTile: 256, maxMoves: 220, parMoves: 180, parScore: 2200 },
  { targetTile: 256, maxMoves: 180, parMoves: 160, parScore: 2200 },
  { targetTile: 256, maxMoves: 150, parMoves: 140, parScore: 2200 },
] as const;

/** 5 màn cột mốc + 5 thử thách giới hạn nước trên bàn 4×4. */
export const g2048Levels: readonly LevelDef[] = [
  ...MILESTONES.map((targetTile, index) => ({
    id: index + 1,
    name: `Cột mốc ${targetTile}`,
    goal: `đạt ${targetTile}`,
    params: { targetTile, boardSize: 4 },
    par: { moves: MILESTONE_PARS[index]!, score: MILESTONE_SCORE_PARS[index]! },
  })),
  ...CHALLENGES.map(({ targetTile, maxMoves, parMoves, parScore }, index) => ({
    id: index + 6,
    name: `Thử thách ${maxMoves} nước`,
    goal: `đạt ${targetTile} trong ${maxMoves} nước`,
    params: { targetTile, maxMoves, boardSize: 4 },
    par: { moves: parMoves, score: parScore },
  })),
];
