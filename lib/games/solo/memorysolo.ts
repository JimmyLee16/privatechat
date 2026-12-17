// memorysolo.ts — Lật thẻ solo; legacy 4×4 thú, level 3×4 → 6×6 nhiều theme.
// State JSON-serializable, mọi cập nhật đều immutable; component lo đồng hồ
// và hiển thị 3D. Hai thẻ sai vẫn ngửa tới lần lật hợp lệ kế tiếp.

import type { LevelDef } from "../levels/types";
import { mulberry32, shuffled } from "../seed";

export const FACES = [
  "elephant",
  "giraffe",
  "hippo",
  "monkey",
  "panda",
  "parrot",
  "penguin",
  "rabbit",
] as const;

export const SPACE_FACES = [
  "player",
  "alien1",
  "alien2",
  "alien3",
  "alien4",
  "boss",
  "laserBlue",
  "laserGreen",
  "laserRed",
] as const;

export const FOOD_FACES = [
  "apple",
  "banana",
  "orange",
  "strawberry",
  "grapes",
  "watermelon",
  "pineapple",
  "cherries",
  "lemon",
  "pear",
  "peach",
  "kiwi",
  "plum",
  "coconut",
  "avocado",
  "mango",
  "papaya",
  "blueberries",
] as const;

export const MEMORY_SOLO_THEMES = ["animals", "space", "food"] as const;
export type MemorySoloTheme = (typeof MEMORY_SOLO_THEMES)[number];
export type FoodFace = (typeof FOOD_FACES)[number];
/** `~n` phân biệt biến thể màu khi bàn lớn cần nhiều cặp hơn số sprite gốc. */
export type MemorySoloFace =
  | (typeof FACES)[number]
  | (typeof SPACE_FACES)[number]
  | FoodFace
  | `${string}~${number}`;

export interface MemorySoloState {
  deck: MemorySoloFace[];
  /** Tối đa 2 ô đang ngửa nhưng chưa ghép thành cặp. */
  flipped: number[];
  /** Các ô đã ghép, luôn ngửa cho tới hết ván. */
  matched: number[];
  /** Số cặp đã lật (tăng mỗi khi flipped đạt 2, kể cả cặp sai). */
  moves: number;
  /** Mốc Date.now() của ô đầu tiên; null = đồng hồ chưa chạy. */
  startedAt: number | null;
  /** Số mili-giây đã chơi. */
  elapsed: number;
  over: boolean;
}

function dimension(value: number | string | boolean | undefined): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? Math.min(6, value)
    : 4;
}

function isTheme(value: unknown): value is MemorySoloTheme {
  return MEMORY_SOLO_THEMES.includes(value as MemorySoloTheme);
}

function themeFaces(theme: MemorySoloTheme): readonly MemorySoloFace[] {
  if (theme === "space") return SPACE_FACES;
  if (theme === "food") return FOOD_FACES;
  return FACES;
}

/** Bàn mới deterministic. Không truyền def giữ nguyên deck 4×4 thú như trước. */
export function newMemorySolo(seed: number, def?: LevelDef): MemorySoloState {
  if (!def) {
    return {
      deck: shuffled([...FACES, ...FACES], mulberry32(seed)),
      flipped: [],
      matched: [],
      moves: 0,
      startedAt: null,
      elapsed: 0,
      over: false,
    };
  }

  let cols = dimension(def.params?.cols);
  let rows = dimension(def.params?.rows);
  if ((cols * rows) % 2 !== 0) {
    cols = 4;
    rows = 4;
  }
  const rawTheme = def.params?.theme;
  const theme = isTheme(rawTheme) ? rawTheme : "animals";
  const faces = themeFaces(theme);
  const pairCount = (cols * rows) / 2;
  const pairs: MemorySoloFace[] = Array.from(
    { length: pairCount },
    (_, i): MemorySoloFace => {
      const base = faces[i % faces.length]!;
      const variant = Math.floor(i / faces.length);
      return variant === 0
        ? base
        : (`${base}~${variant}` as `${string}~${number}`);
    },
  );

  return {
    deck: shuffled([...pairs, ...pairs], mulberry32(seed)),
    flipped: [],
    matched: [],
    moves: 0,
    startedAt: null,
    elapsed: 0,
    over: false,
  };
}

/** Lật một ô. Nếu đang có 2 ô sai thì chỉ úp chúng ngay trước lần lật này;
 * ô mới vẫn được mở, nên không mất lượt và chưa tăng moves cho tới cặp mới. */
export function flipCell(
  state: MemorySoloState,
  i: number,
  now: number,
): MemorySoloState {
  if (
    state.over ||
    !Number.isInteger(i) ||
    i < 0 ||
    i >= state.deck.length ||
    !Number.isFinite(now) ||
    state.matched.includes(i) ||
    state.flipped.includes(i)
  ) {
    return state;
  }

  const startedAt = state.startedAt ?? now;
  const elapsed =
    state.startedAt === null ? 0 : Math.max(0, now - state.startedAt);
  // Cặp đúng đã được chuyển vào matched ngay, nên 2 ô còn lại là cặp sai.
  let flipped = state.flipped.length === 2 ? [] : [...state.flipped];
  let matched = state.matched;
  let moves = state.moves;
  flipped.push(i);

  if (flipped.length === 2) {
    moves += 1;
    const [a, b] = flipped;
    if (state.deck[a] === state.deck[b]) {
      matched = [...matched, a, b];
      flipped = [];
    }
  }

  return {
    ...state,
    startedAt,
    elapsed,
    flipped,
    matched,
    moves,
    over: matched.length === state.deck.length,
  };
}

/** Cập nhật đồng hồ render; ván đã kết thúc giữ nguyên elapsed chốt ở nước cuối. */
export function tickMemorySolo(
  state: MemorySoloState,
  now: number,
): MemorySoloState {
  if (state.over || state.startedAt === null || !Number.isFinite(now)) {
    return state;
  }
  const elapsed = Math.max(0, now - state.startedAt);
  return elapsed === state.elapsed ? state : { ...state, elapsed };
}

/** Điểm leaderboard: 10000 / (số nước + số giây/2), làm tròn và tối thiểu 1.
 * Ít nước và hoàn thành nhanh hơn => điểm cao hơn. */
export function memorySoloScore(state: MemorySoloState): number {
  return Math.max(
    1,
    Math.round(10_000 / (state.moves + state.elapsed / 1000 / 2)),
  );
}
