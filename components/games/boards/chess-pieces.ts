// Hand-drawn chess set: six original silhouettes, each with white/black art.
// Dependency-free by design — returns trusted inline SVG markup, not Unicode text.
// ChessBoard supplies a unique idPrefix per mounted piece to keep gradient ids unique.

export type ChessPieceTheme = "classic" | "neon";

interface PiecePalette {
  top: string;
  middle: string;
  bottom: string;
  outline: string;
  detail: string;
  shadow: string;
  glow: string;
}

const CLASSIC_WHITE: PiecePalette = {
  top: "#fffdf7",
  middle: "#f5f0e6",
  bottom: "#d9cbb3",
  outline: "#9a6b42",
  detail: "#b68b5f",
  shadow: "#2b1b12",
  glow: "transparent",
};

const CLASSIC_BLACK: PiecePalette = {
  top: "#555560",
  middle: "#2b2b33",
  bottom: "#17171d",
  outline: "#d0aa68",
  detail: "#e2c58e",
  shadow: "#09090c",
  glow: "transparent",
};

const NEON_WHITE: PiecePalette = {
  top: "#e5ffff",
  middle: "#67e8f9",
  bottom: "#0891b2",
  outline: "#a5f3fc",
  detail: "#ecfeff",
  shadow: "#062b36",
  glow: "rgba(34, 211, 238, 0.65)",
};

const NEON_BLACK: PiecePalette = {
  top: "#ffe0f5",
  middle: "#f472b6",
  bottom: "#a21caf",
  outline: "#f0abfc",
  detail: "#fdf4ff",
  shadow: "#3b0a3f",
  glow: "rgba(232, 121, 249, 0.65)",
};

const PALETTES = {
  classic: { white: CLASSIC_WHITE, black: CLASSIC_BLACK },
  neon: { white: NEON_WHITE, black: NEON_BLACK },
} as const;

function commonBase(gradientId: string, palette: PiecePalette): string {
  return `
    <path d="M29 72 H71 L76 79 H24 Z" fill="url(#${gradientId})" stroke="${palette.outline}" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M24 79 H76 L80 87 Q81 91 75 91 H25 Q19 91 20 87 Z" fill="url(#${gradientId})" stroke="${palette.outline}" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M27 82 H73" fill="none" stroke="${palette.detail}" stroke-opacity=".55" stroke-width="2" stroke-linecap="round"/>
  `;
}

function king(gradientId: string, palette: PiecePalette): string {
  return `
    <path d="M45 8 H55 V17 H64 V27 H55 V36 H45 V27 H36 V17 H45 Z" fill="url(#${gradientId})" stroke="${palette.outline}" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M31 42 L41 48 L50 36 L59 48 L69 42 L64 60 L69 74 H31 L36 60 Z" fill="url(#${gradientId})" stroke="${palette.outline}" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M37 57 Q50 62 63 57 M36 65 H64" fill="none" stroke="${palette.detail}" stroke-opacity=".7" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="50" cy="49" r="3.2" fill="${palette.detail}" opacity=".8"/>
    ${commonBase(gradientId, palette)}
  `;
}

function queen(gradientId: string, palette: PiecePalette): string {
  return `
    <circle cx="50" cy="16" r="5" fill="url(#${gradientId})" stroke="${palette.outline}" stroke-width="2.2"/>
    <path d="M27 31 L38 43 L50 24 L62 43 L73 31 L66 59 L70 74 H30 L34 59 Z" fill="url(#${gradientId})" stroke="${palette.outline}" stroke-width="2.4" stroke-linejoin="round"/>
    <circle cx="27" cy="29" r="4" fill="${palette.detail}" stroke="${palette.outline}" stroke-width="1.8"/>
    <circle cx="73" cy="29" r="4" fill="${palette.detail}" stroke="${palette.outline}" stroke-width="1.8"/>
    <path d="M35 58 Q50 64 65 58 M34 67 H66" fill="none" stroke="${palette.detail}" stroke-opacity=".7" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="50" cy="47" r="3.4" fill="${palette.detail}" opacity=".85"/>
    ${commonBase(gradientId, palette)}
  `;
}

function rook(gradientId: string, palette: PiecePalette): string {
  return `
    <path d="M28 17 H38 V26 H45 V17 H55 V26 H62 V17 H72 V39 L66 45 L68 70 L73 76 H27 L32 70 L34 45 L28 39 Z" fill="url(#${gradientId})" stroke="${palette.outline}" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M33 39 H67 M34 47 H66 M33 67 H67" fill="none" stroke="${palette.detail}" stroke-opacity=".65" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M39 51 V63 M50 51 V63 M61 51 V63" fill="none" stroke="${palette.detail}" stroke-opacity=".35" stroke-width="2" stroke-linecap="round"/>
    ${commonBase(gradientId, palette)}
  `;
}

function bishop(gradientId: string, palette: PiecePalette): string {
  return `
    <circle cx="50" cy="15" r="4.5" fill="url(#${gradientId})" stroke="${palette.outline}" stroke-width="2.2"/>
    <path d="M50 20 C39 29 35 38 38 47 C40 53 45 55 44 60 L36 70 L31 76 H69 L64 70 L56 60 C55 55 60 53 62 47 C65 38 61 29 50 20 Z" fill="url(#${gradientId})" stroke="${palette.outline}" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M55 29 L43 48" fill="none" stroke="${palette.detail}" stroke-width="3.2" stroke-linecap="round"/>
    <path d="M39 61 Q50 65 61 61 M36 69 H64" fill="none" stroke="${palette.detail}" stroke-opacity=".65" stroke-width="2.2" stroke-linecap="round"/>
    ${commonBase(gradientId, palette)}
  `;
}

function knight(gradientId: string, palette: PiecePalette): string {
  return `
    <path d="M30 75 C32 62 40 55 49 47 L41 48 L47 37 L42 24 L53 29 L59 17 L64 31 C73 35 78 45 76 55 L67 52 L61 59 L66 75 Z" fill="url(#${gradientId})" stroke="${palette.outline}" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M48 38 C52 43 53 51 49 57 C45 63 42 67 42 73" fill="none" stroke="${palette.detail}" stroke-opacity=".65" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M65 43 L72 47" fill="none" stroke="${palette.detail}" stroke-opacity=".65" stroke-width="2" stroke-linecap="round"/>
    <circle cx="61" cy="36" r="2.6" fill="${palette.detail}"/>
    <circle cx="61" cy="36" r="1.1" fill="${palette.shadow}"/>
    ${commonBase(gradientId, palette)}
  `;
}

function pawn(gradientId: string, palette: PiecePalette): string {
  return `
    <circle cx="50" cy="29" r="14" fill="url(#${gradientId})" stroke="${palette.outline}" stroke-width="2.4"/>
    <path d="M42 43 H58 C58 49 62 53 64 58 C66 63 65 68 70 75 H30 C35 68 34 63 36 58 C38 53 42 49 42 43 Z" fill="url(#${gradientId})" stroke="${palette.outline}" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M40 46 H60 M37 65 Q50 69 63 65" fill="none" stroke="${palette.detail}" stroke-opacity=".65" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M43 23 Q47 19 52 20" fill="none" stroke="#ffffff" stroke-opacity=".42" stroke-width="2.4" stroke-linecap="round"/>
    ${commonBase(gradientId, palette)}
  `;
}

const SHAPES = { k: king, q: queen, r: rook, b: bishop, n: knight, p: pawn };

/**
 * Return a complete, scalable SVG for K Q R B N P / k q r b n p.
 * `idPrefix` is optional for standalone use; boards should pass a per-instance
 * value so repeated pawns never duplicate gradient ids in the document.
 */
export function pieceSvg(
  piece: string,
  theme: ChessPieceTheme,
  idPrefix = `chess-${theme}-${piece}`,
): string {
  if (piece.length !== 1 || !/^[KQRBNPkqrbnp]$/.test(piece)) return "";
  const isWhite = piece === piece.toUpperCase();
  const palette = PALETTES[theme][isWhite ? "white" : "black"];
  const safeId = idPrefix.replace(/[^a-zA-Z0-9_-]/g, "-");
  const gradientId = `${safeId}-body`;
  const shape = SHAPES[piece.toLowerCase() as keyof typeof SHAPES];
  const glow = theme === "neon"
    ? `style="filter:drop-shadow(0 0 3px ${palette.glow}) drop-shadow(0 2px 2px ${palette.shadow})"`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true" focusable="false" ${glow}>
    <defs>
      <linearGradient id="${gradientId}" x1="18%" y1="4%" x2="82%" y2="96%">
        <stop offset="0%" stop-color="${palette.top}"/>
        <stop offset="48%" stop-color="${palette.middle}"/>
        <stop offset="100%" stop-color="${palette.bottom}"/>
      </linearGradient>
    </defs>
    <ellipse cx="50" cy="89" rx="29" ry="5" fill="${palette.shadow}" opacity=".24"/>
    ${shape(gradientId, palette)}
  </svg>`;
}
