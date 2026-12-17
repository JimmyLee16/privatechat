"use client";

import { useCallback, useEffect, useState } from "react";
import {
  loadProgress as loadStoredProgress,
  mergeProgress,
  saveResult as saveStoredResult,
} from "./progress";
import type { LevelDef, LevelProgress, LevelResult } from "./types";

const EMPTY_PROGRESS: Record<number, LevelProgress> = {};

type ProgressSnapshot = {
  scope: string;
  progress: Record<number, LevelProgress>;
};

/** Tiến độ local theo user/game. userKey rỗng: vẫn chơi được, chỉ giữ trong memory. */
export function useLevelProgress(
  userKey: string | null | undefined,
  game: string,
): {
  progress: Record<number, LevelProgress>;
  loading: boolean;
  saveResult: (def: LevelDef, r: LevelResult) => Promise<LevelProgress>;
} {
  const scope = JSON.stringify([userKey ?? null, game]);
  const [snapshot, setSnapshot] = useState<ProgressSnapshot>({
    scope: "",
    progress: EMPTY_PROGRESS,
  });
  const current = snapshot.scope === scope;
  const progress = current ? snapshot.progress : EMPTY_PROGRESS;

  useEffect(() => {
    if (!userKey) return;
    let active = true;
    void loadStoredProgress(userKey, game).then(
      (loaded) => {
        if (active) setSnapshot({ scope, progress: loaded });
      },
      () => {
        if (active) setSnapshot({ scope, progress: EMPTY_PROGRESS });
      },
    );
    return () => {
      active = false;
    };
  }, [userKey, game, scope]);

  const saveResult = useCallback(
    async (def: LevelDef, r: LevelResult): Promise<LevelProgress> => {
      const merged = userKey
        ? await saveStoredResult(userKey, game, def, r)
        : mergeProgress(progress[def.id], def, r);
      setSnapshot((latest) => {
        const latestProgress =
          latest.scope === scope ? latest.progress : EMPTY_PROGRESS;
        const next = userKey
          ? merged
          : mergeProgress(latestProgress[def.id], def, r);
        return {
          scope,
          progress: { ...latestProgress, [def.id]: next },
        };
      });
      return merged;
    },
    [userKey, game, scope, progress],
  );

  return { progress, loading: Boolean(userKey) && !current, saveResult };
}
