// Game metadata — UI-only, KHÔNG import engines để các màn picker/lobby nhẹ.
//
// THỨ TỰ trong list = thứ tự hiển thị (game đơn giản/quen thuộc trước).

import type { GameType } from "./types";

export interface GameMeta {
  type: GameType;
  /** tên tiếng Việt hiển thị */
  name: string;
  emoji: string;
  /** 1 dòng mô tả cho picker/lobby */
  hint: string;
  /** solo = chơi 1 mình share điểm; false = 2 người trong conv */
  solo: boolean;
  /** đã có engine + board UI chạy được */
  implemented: boolean;
  /** accent bg cho icon (Tailwind class — khớp palette pastel của app) */
  bg: string;
  /** nền wrapper quanh board (gradient nhẹ theo chủ đề game, dark-first) */
  theme?: string;
}

export const GAME_META: readonly GameMeta[] = [
  // ── 2 người ──
  { type: "caro3",     name: "Cờ caro",      emoji: "⭕", hint: "3 ô thắng — nhanh gọn",   solo: false, implemented: true,  bg: "bg-sky-500/15 text-sky-400", theme: "bg-gradient-to-b from-stone-500/15 to-transparent" },
  { type: "gomoku",    name: "Caro 5",       emoji: "✖️", hint: "5 ô thắng trên bàn 13×13", solo: false, implemented: true,  bg: "bg-indigo-500/15 text-indigo-400", theme: "bg-gradient-to-b from-indigo-500/15 to-transparent" },
  { type: "connect4",  name: "Xếp 4",        emoji: "🔴", hint: "Thả xuống, nối 4 quân",    solo: false, implemented: true,  bg: "bg-rose-500/15 text-rose-400", theme: "bg-gradient-to-b from-blue-800/30 to-transparent" },
  { type: "memory",    name: "Trí nhớ",      emoji: "🃏", hint: "Lật thẻ tìm cặp giống",    solo: false, implemented: true,  bg: "bg-violet-500/15 text-violet-400", theme: "bg-gradient-to-b from-violet-600/20 to-transparent" },
  { type: "mathrace",  name: "Toán nhanh",   emoji: "⚡", hint: "Ai giải nhanh hơn?",       solo: false, implemented: true,  bg: "bg-amber-500/15 text-amber-400" },
  { type: "rps",       name: "Oẳn tù tì",    emoji: "✊", hint: "Kéo búa bao — 3 hiệp",     solo: false, implemented: true,  bg: "bg-emerald-500/15 text-emerald-400" },
  { type: "battleship",name: "Bắn tàu",      emoji: "🚢", hint: "Đặt tàu, đoán vị trí",     solo: false, implemented: true,  bg: "bg-cyan-500/15 text-cyan-400", theme: "bg-gradient-to-b from-cyan-950/70 to-sky-900/20" },
  { type: "checkers",  name: "Cờ đam",       emoji: "⚫", hint: "Ăn quân chéo, phong đam",  solo: false, implemented: true,  bg: "bg-slate-500/15 text-slate-300", theme: "bg-gradient-to-b from-amber-900/25 to-transparent" },
  { type: "mancala",   name: "Ô ăn quan",    emoji: "🥜", hint: "Rải quân, ăn khoảng",      solo: false, implemented: true,  bg: "bg-orange-500/15 text-orange-400", theme: "bg-gradient-to-b from-amber-900/30 to-transparent" },
  { type: "quiz",      name: "Quiz tri thức", emoji: "🧠", hint: "Trắc nghiệm đua đúng nhanh", solo: false, implemented: true,  bg: "bg-fuchsia-500/15 text-fuchsia-400" },
  { type: "wordchain", name: "Nối chữ",      emoji: "🔤", hint: "Nối từ tiếng Việt 60s/lượt", solo: false, implemented: true,  bg: "bg-lime-500/15 text-lime-400" },
  { type: "chess",     name: "Cờ vua",       emoji: "♟️", hint: "Đủ luật — 2 người cùng chơi", solo: false, implemented: true,  bg: "bg-emerald-500/15 text-emerald-400", theme: "bg-gradient-to-b from-emerald-950/30 to-transparent" },
  // ── solo ──
  { type: "g2048",     name: "2048",         emoji: "🔢", hint: "Gộp số tới 2048",          solo: true,  implemented: true,  bg: "bg-yellow-500/15 text-yellow-400" },
  { type: "mines",     name: "Dò mìn",       emoji: "💣", hint: "Quét mìn không nổ",        solo: true,  implemented: true,  bg: "bg-stone-500/15 text-stone-300" },
  { type: "flappy",    name: "Chim vỗ cánh", emoji: "🐤", hint: "Bay qua cột, né va chạm",  solo: true,  implemented: true,  bg: "bg-teal-500/15 text-teal-400" },
  { type: "sudoku",    name: "Sudoku",       emoji: "🧩", hint: "Điền số 1-9 đủ hàng cột",  solo: true,  implemented: true,  bg: "bg-blue-500/15 text-blue-400" },
  { type: "simon",     name: "Nhớ màu",      emoji: "🎨", hint: "Lặp lại chuỗi màu sáng",   solo: true,  implemented: true,  bg: "bg-pink-500/15 text-pink-400" },
  // — canvas 2D mới (W3-N1/N2) — flipped implemented:true sau smoke pass —
  { type: "snake",    name: "Rắn neon",  emoji: "🐍", hint: "Ăn mồi lớn lên, né tường và đuôi", solo: true, implemented: true, bg: "bg-cyan-500/15 text-cyan-300" },
  { type: "breakout", name: "Phá gạch",  emoji: "🧱", hint: "Đập bóng phá gạch",               solo: true, implemented: true, bg: "bg-orange-500/15 text-orange-400" },
  // — W7 batch 1: 5 game solo mới (lib + component đã verify throwaway) —
  { type: "tetris",   name: "Xếp khối",   emoji: "🧩", hint: "Xếp hình đầy hàng, xóa hàng ăn điểm", solo: true, implemented: true, bg: "bg-indigo-500/15 text-indigo-400" },
  { type: "pong",     name: "Bóng bàn",   emoji: "🏓", hint: "Kéo paddle đỡ bóng, AI đấu tốc",        solo: true, implemented: true, bg: "bg-sky-500/15 text-sky-400" },
  { type: "whack",    name: "Đập chuột",  emoji: "🔨", hint: "Thú hiện lên — đập trước khi nó chạy",  solo: true, implemented: true, bg: "bg-amber-500/15 text-amber-400" },
  { type: "stack",    name: "Tháp chồng", emoji: "🗼", hint: "Chốt khối đúng chồng — tháp càng cao",   solo: true, implemented: true, bg: "bg-violet-500/15 text-violet-400" },
  { type: "invaders", name: "Xâm lăng",   emoji: "👾", hint: "Kéo tàu tự bắn — né đạn quái",          solo: true, implemented: true, bg: "bg-cyan-500/15 text-cyan-300" },
  // — W7 batch 2: 5 game solo nữa (lib + component đã verify throwaway) —
  { type: "fruitninja", name: "Chém hoa quả", emoji: "🍉", hint: "Vuốt chém trái — né bom",             solo: true, implemented: true, bg: "bg-rose-500/15 text-rose-400" },
  { type: "memorysolo", name: "Lật thẻ",      emoji: "🃏", hint: "Tìm cặp giống — ít nước điểm cao",  solo: true, implemented: true, bg: "bg-violet-500/15 text-violet-400" },
  { type: "maze",       name: "Mê cung",      emoji: "🌀", hint: "Vuốt tới sao — ít nước điểm cao",   solo: true, implemented: true, bg: "bg-indigo-500/15 text-indigo-400" },
  { type: "pianotiles", name: "Đàn nhạc",     emoji: "🎹", hint: "Tap đúng nhịp — giữ combo",         solo: true, implemented: true, bg: "bg-pink-500/15 text-pink-400" },
  { type: "slide15",    name: "Trượt ô 1-15", emoji: "🔢", hint: "Xếp số về thứ tự — ít nước thắng", solo: true, implemented: true, bg: "bg-blue-500/15 text-blue-400" },
] as const;

export const gameMeta = (type: GameType): GameMeta =>
  GAME_META.find((g) => g.type === type)!;

/** 2P games đã implement → hiện trong picker [+]. */
export const pickerGames = (): GameMeta[] =>
  GAME_META.filter((g) => !g.solo && g.implemented);
