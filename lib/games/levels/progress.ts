import type {
  GameProgressRow,
  LevelDef,
  LevelProgress,
  LevelResult,
} from "./types";

/** Sao của lượt vừa chơi: hoàn thành = 1, mỗi par đạt +1, tối đa 3. */
export function starsFor(def: LevelDef, r: LevelResult): 0 | 1 | 2 | 3 {
  if (!r.completed) return 0;
  const par = def.par;
  let stars = 1;
  if (par?.score !== undefined && r.score !== undefined && r.score >= par.score) {
    stars += 1;
  }
  if (par?.moves !== undefined && r.moves !== undefined && r.moves <= par.moves) {
    stars += 1;
  }
  if (
    par?.timeMs !== undefined &&
    r.timeMs !== undefined &&
    r.timeMs <= par.timeMs
  ) {
    stars += 1;
  }
  return Math.min(3, stars) as LevelProgress["stars"];
}

/** Màn nhỏ nhất luôn mở; màn sau cần hoàn thành màn liền trước theo id. */
export function isUnlocked(
  levels: readonly LevelDef[],
  progress: Readonly<Record<number, LevelProgress>>,
  id: number,
): boolean {
  const ordered = [...levels].sort((a, b) => a.id - b.id);
  const index = ordered.findIndex((level) => level.id === id);
  if (index < 0) return false;
  if (index === 0) return true;
  return ordered[index - 1]!.id in progress
    ? progress[ordered[index - 1]!.id]?.completed === true
    : false;
}

function maxDefined(a: number | undefined, b: number | undefined) {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

function minDefined(a: number | undefined, b: number | undefined) {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

/** Gộp lượt mới với kỷ lục cũ; sao/completed không bao giờ lùi. */
export function mergeProgress(
  old: LevelProgress | undefined,
  def: LevelDef,
  r: LevelResult,
): LevelProgress {
  return {
    completed: old?.completed === true || r.completed,
    stars: Math.max(old?.stars ?? 0, starsFor(def, r)) as LevelProgress["stars"],
    bestScore: maxDefined(old?.bestScore, r.score),
    bestMoves: minDefined(old?.bestMoves, r.moves),
    bestTimeMs: minDefined(old?.bestTimeMs, r.timeMs),
  };
}

export function nextLevelId(
  levels: readonly LevelDef[],
  currentId: number,
): number | null {
  const ordered = [...levels].sort((a, b) => a.id - b.id);
  const index = ordered.findIndex((level) => level.id === currentId);
  return index >= 0 && index + 1 < ordered.length
    ? ordered[index + 1]!.id
    : null;
}

function rowToProgress(row: GameProgressRow): LevelProgress {
  return {
    completed: row.completed,
    stars: row.stars as LevelProgress["stars"],
    bestScore: row.bestScore,
    bestMoves: row.bestMoves,
    bestTimeMs: row.bestTimeMs,
  };
}

/** Chỉ đọc IndexedDB máy này — tiến độ không rồi device/không cần auth. */
export async function loadProgress(
  userKey: string,
  game: string,
): Promise<Record<number, LevelProgress>> {
  if (typeof indexedDB === "undefined") return {};
  const { db } = await import("@/lib/db");
  const prefix = `${userKey}:${game}:`;
  const rows = await db.game_progress
    .where("key")
    .startsWith(prefix)
    .and((row) => row.game === game)
    .toArray();
  const progress: Record<number, LevelProgress> = {};
  for (const row of rows) progress[row.level] = rowToProgress(row);
  return progress;
}

/** Merge rồi upsert local; trả snapshot đã lưu để UI mở màn tiếp ngay. */
export async function saveResult(
  userKey: string,
  game: string,
  def: LevelDef,
  r: LevelResult,
): Promise<LevelProgress> {
  if (typeof indexedDB === "undefined") return mergeProgress(undefined, def, r);
  const { db } = await import("@/lib/db");
  const key = `${userKey}:${game}:${def.id}`;
  const oldRow = await db.game_progress.get(key);
  const merged = mergeProgress(oldRow ? rowToProgress(oldRow) : undefined, def, r);
  const row: GameProgressRow = {
    key,
    game,
    level: def.id,
    ...merged,
    updatedAt: Date.now(),
  };
  await db.game_progress.put(row);
  return merged;
}
