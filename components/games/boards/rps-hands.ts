// Geometry SVG vẽ tay cho RpsBoard. Tách dữ liệu khỏi component để dễ chỉnh nét.
// Tất cả path dùng viewBox 0 0 160 160, nét bo tròn, phong cách flat có outline.

import type { RpsChoice } from "@/lib/games/engines/rps";

export interface RpsHandArt {
  silhouette: string;
  details: readonly string[];
}

export const RPS_HAND_ART: Record<RpsChoice, RpsHandArt> = {
  rock: {
    silhouette:
      "M52 139c-8-8-12-20-12-34V79c0-7 4-12 10-13-1-11 5-18 14-17 1-12 12-17 21-10 8-9 21-4 22 8 12-3 22 6 20 18l-4 38c-2 19-13 32-31 36Z",
    details: [
      "M50 67c12-5 24-2 31 7 8-6 20-5 27 2 7-4 14-3 18 1",
      "M49 88c16-7 36-5 49 4 8 5 15 5 23 1",
      "M63 105c11-5 25-3 32 5",
      "M81 74l-2 15M105 76l-2 14",
    ],
  },
  paper: {
    silhouette:
      "M55 140l-5-32-20-25c-6-7 3-17 11-11l17 14-5-46c-1-10 13-13 16-3l7 31V23c0-12 16-12 17 0l2 43 6-45c2-12 17-9 16 3l-6 45 11-34c4-11 18-5 14 6l-12 43 15-18c8-9 19 1 12 10l-22 31c-7 10-10 21-11 33Z",
    details: [
      "M69 68l3 20M94 66l-1 23M111 69l-5 23",
      "M58 87c12-8 28-8 39-1 7 5 12 13 13 22",
      "M59 107c13 5 25 14 30 26",
    ],
  },
  scissors: {
    silhouette:
      "M54 140l-5-32-18-20c-8-8 2-20 11-13l13 11-7-42-10-28c-4-11 11-17 16-7l17 49 7-43c2-12 18-9 17 3l-7 49 11-17c7-10 20-1 14 9l-8 15c13-7 24 5 15 15l-16 18c-7 9-9 20-8 33Z",
    details: [
      "M55 86l14 13M88 67l-4 28",
      "M91 84c-2 12 2 21 12 26",
      "M54 105c12-3 26 2 34 12",
      "M103 99c-7 2-12 7-14 14",
    ],
  },
};
