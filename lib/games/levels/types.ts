export interface LevelDef {
  id: number;
  name: string;
  goal?: string;
  params?: Record<string, number | string | boolean>;
  par?: { score?: number; moves?: number; timeMs?: number };
}

export interface LevelResult {
  completed: boolean;
  score?: number;
  moves?: number;
  timeMs?: number;
}

export interface LevelProgress {
  completed: boolean;
  stars: 0 | 1 | 2 | 3;
  bestScore?: number;
  bestMoves?: number;
  bestTimeMs?: number;
}

export interface GameProgressRow {
  /** `${userKey}:${game}:${level}` */
  key: string;
  game: string;
  level: number;
  completed: boolean;
  stars: number;
  bestScore?: number;
  bestMoves?: number;
  bestTimeMs?: number;
  updatedAt: number;
}
