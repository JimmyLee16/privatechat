// mines.ts — logic thuần dò mìn, không phụ thuộc React.
//
// Lần click đầu mới sinh mìn (đảm bảo ô đầu + 8 ô quanh an toàn — không bao
// giờ chết ngay, thân thiện trẻ em). Reveal ô 0 → flood-fill; win khi mọi
// ô không-mìn đã lật.

export interface MinesState {
  w: number;
  h: number;
  mineCount: number;
  /** null = chưa click lần đầu (chưa sinh mìn) */
  mines: boolean[] | null;
  revealed: boolean[];
  flagged: boolean[];
  /** đạp mìn → thua */
  dead: boolean;
  /** lật hết ô an toàn → thắng */
  won: boolean;
  /** ô mìn đạp phải (để UI tô đỏ) */
  hitCell: number | null;
  /** số ô đã lật — UI đếm điểm */
  opened: number;
}

export const MINES_PRESET = { w: 9, h: 9, mines: 10 };

/** Tham số dạng level; mọi field đều optional để giữ preset 9×9/10 mặc định. */
export interface MinesLevelParams {
  cols?: number;
  rows?: number;
  mines?: number;
}

export function newMines(params?: MinesLevelParams): MinesState;
export function newMines(w?: number, h?: number, mineCount?: number): MinesState;
export function newMines(
  wOrParams: number | MinesLevelParams = MINES_PRESET.w,
  h = MINES_PRESET.h,
  mineCount = MINES_PRESET.mines,
): MinesState {
  const params = typeof wOrParams === "number" ? null : wOrParams;
  const w = typeof wOrParams === "number" ? wOrParams : (params?.cols ?? MINES_PRESET.w);
  const height = params?.rows ?? h;
  const mines = params?.mines ?? mineCount;
  return {
    w,
    h: height,
    mineCount: mines,
    mines: null,
    revealed: new Array(w * height).fill(false),
    flagged: new Array(w * height).fill(false),
    dead: false,
    won: false,
    hitCell: null,
    opened: 0,
  };
}

const nbrs = (s: MinesState, i: number): number[] => {
  const r = Math.floor(i / s.w);
  const c = i % s.w;
  const out: number[] = [];
  for (let dr = -1; dr <= 1; dr++)
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const rr = r + dr;
      const cc = c + dc;
      if (rr >= 0 && rr < s.h && cc >= 0 && cc < s.w) out.push(rr * s.w + cc);
    }
  return out;
};

/** Số mìn quanh ô (0..8). */
export function adjCount(s: MinesState, i: number): number {
  const mines = s.mines;
  if (!mines) return 0;
  return nbrs(s, i).reduce((acc, j) => acc + (mines[j] ? 1 : 0), 0);
}

/** Sinh mìn sau click đầu — cấm vùng 3×3 quanh `safe`. */
function plant(s: MinesState, safe: number, rng: () => number): boolean[] {
  const ban = new Set([safe, ...nbrs(s, safe)]);
  const avail = Array.from({ length: s.w * s.h }, (_, i) => i).filter(
    (i) => !ban.has(i),
  );
  const mines = new Array(s.w * s.h).fill(false);
  for (let k = 0; k < s.mineCount && avail.length; k++) {
    mines[avail.splice(Math.floor(rng() * avail.length), 1)[0]] = true;
  }
  return mines;
}

/** Lật ô — click thường. Lần đầu sinh mìn tránh ô này. */
export function revealMines(
  state: MinesState,
  cell: number,
  rng: () => number = Math.random,
): MinesState {
  if (state.dead || state.won) return state;
  const mines = state.mines ?? plant(state, cell, rng);
  if (state.flagged[cell] || state.revealed[cell]) return { ...state, mines };

  if (mines[cell]) {
    // thua — lật hết mìn
    return {
      ...state,
      mines,
      revealed: state.revealed.map((r, i) => r || mines[i]),
      dead: true,
      hitCell: cell,
    };
  }

  // flood-fill ô 0
  const revealed = [...state.revealed];
  const queue = [cell];
  let opened = state.opened;
  while (queue.length) {
    const i = queue.pop()!;
    if (revealed[i] || mines[i]) continue;
    revealed[i] = true;
    opened++;
    if (adjCount({ ...state, mines }, i) === 0)
      for (const j of nbrs(state, i))
        if (!revealed[j] && !state.flagged[j]) queue.push(j);
  }

  const total = state.w * state.h - state.mineCount;
  return { ...state, mines, revealed, opened, won: opened >= total };
}

/** Cắm/bỏ cờ — long-press / right-click. */
export function toggleFlag(state: MinesState, cell: number): MinesState {
  if (state.dead || state.won || state.revealed[cell]) return state;
  const flagged = [...state.flagged];
  flagged[cell] = !flagged[cell];
  return { ...state, flagged };
}

/** Chord: lật các ô quanh khi số cờ quanh = số mìn (tap ô đã mở). */
export function chordMines(
  state: MinesState,
  cell: number,
  rng: () => number = Math.random,
): MinesState {
  if (!state.mines || !state.revealed[cell] || state.dead || state.won)
    return state;
  const around = nbrs(state, cell);
  const flags = around.filter((j) => state.flagged[j]).length;
  if (flags !== adjCount(state, cell)) return state;
  let s = state;
  for (const j of around) {
    if (!s.flagged[j] && !s.revealed[j]) s = revealMines(s, j, rng);
  }
  return s;
}
