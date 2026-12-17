// Game engine registry — chỉ map GameType sang engine.
// Metadata UI nằm ở meta.ts; re-export dưới đây giữ compat cho các import cũ.
// GameScreen/useGameSession tra engine qua ENGINES — game chưa implement →
// placeholder "sắp ra mắt" (picker không cho tạo session của game đó).

import type { GameType, GameEngine } from "./types";
import { nrowEngine } from "./engines/nrow";
import { connect4Engine } from "./engines/connect4";
import { memoryEngine } from "./engines/memory";
import { mathraceEngine } from "./engines/mathrace";
import { mancalaEngine } from "./engines/mancala";
import { checkersEngine } from "./engines/checkers";
import { rpsEngine } from "./engines/rps";
import { battleshipEngine } from "./engines/battleship";
import { quizEngine } from "./engines/quiz";
import { wordchainEngine } from "./engines/wordchain";
import { chessEngine } from "./engines/chess";

export { GAME_META, gameMeta, pickerGames } from "./meta";
export type { GameMeta } from "./meta";

// ── Engines (game nào chưa có → missing → GameScreen placeholder) ───────────

/** Erase state type để store chung map — boards/hook cast lại kiểu riêng. */
const wrap = <S,>(e: GameEngine<S>): GameEngine<unknown> => ({
  init: (ctx) => e.init(ctx),
  apply: (s, m, ctx) => e.apply(s as S, m, ctx),
  outcome: (s, ctx) => e.outcome(s as S, ctx),
  turnSeat: (s) => e.turnSeat(s as S),
});

const ENGINES: Partial<Record<GameType, GameEngine<unknown>>> = {
  caro3: wrap(nrowEngine({ size: 3, win: 3 })),
  gomoku: wrap(nrowEngine({ size: 13, win: 5 })),
  connect4: wrap(connect4Engine()),
  memory: wrap(memoryEngine()),
  mathrace: wrap(mathraceEngine()),
  mancala: wrap(mancalaEngine()),
  checkers: wrap(checkersEngine()),
  rps: wrap(rpsEngine()),
  battleship: wrap(battleshipEngine()),
  quiz: wrap(quizEngine()),
  wordchain: wrap(wordchainEngine()),
  chess: wrap(chessEngine()),
};

export const getEngine = (type: GameType): GameEngine<unknown> | null =>
  ENGINES[type] ?? null;
