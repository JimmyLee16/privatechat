// Board-only palettes for ChessBoard. Piece gradients live in chess-pieces.ts.
// No framework or runtime dependencies.

export type ChessTheme = "classic" | "neon";

export interface ChessBoardTheme {
  label: string;
  lightSquare: string;
  darkSquare: string;
  frame: string;
  boardShadow: string;
  coordinateOnLight: string;
  coordinateOnDark: string;
  lastFrom: string;
  lastTo: string;
  selected: string;
  selectedRing: string;
  legalDot: string;
  legalRing: string;
  trayLabel: string;
}

export const CHESS_THEMES: Record<ChessTheme, ChessBoardTheme> = {
  classic: {
    label: "Gỗ",
    lightSquare: "linear-gradient(135deg, #f1e2c5 0%, #e2c89f 100%)",
    darkSquare: "linear-gradient(135deg, #b98960 0%, #956641 100%)",
    frame: "#65432e",
    boardShadow: "0 14px 34px rgba(48, 27, 15, .28), inset 0 0 0 1px rgba(255,255,255,.14)",
    coordinateOnLight: "#785538",
    coordinateOnDark: "#f8e9cd",
    lastFrom: "rgba(250, 204, 21, .22)",
    lastTo: "rgba(250, 204, 21, .38)",
    selected: "rgba(251, 191, 36, .34)",
    selectedRing: "#fbbf24",
    legalDot: "#14532d",
    legalRing: "rgba(20, 83, 45, .82)",
    trayLabel: "rgba(245, 240, 230, .62)",
  },
  neon: {
    label: "Neon",
    lightSquare: "linear-gradient(135deg, #26364a 0%, #1c293b 100%)",
    darkSquare: "linear-gradient(135deg, #151e2d 0%, #0d1420 100%)",
    frame: "#334155",
    boardShadow: "0 0 0 1px rgba(34,211,238,.12), 0 14px 38px rgba(0,0,0,.45), 0 0 26px rgba(217,70,239,.09)",
    coordinateOnLight: "#94a3b8",
    coordinateOnDark: "#64748b",
    lastFrom: "rgba(34, 211, 238, .16)",
    lastTo: "rgba(217, 70, 239, .25)",
    selected: "rgba(34, 211, 238, .26)",
    selectedRing: "#22d3ee",
    legalDot: "#5eead4",
    legalRing: "rgba(94, 234, 212, .9)",
    trayLabel: "rgba(148, 163, 184, .82)",
  },
};
