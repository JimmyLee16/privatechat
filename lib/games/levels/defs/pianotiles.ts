import type { LevelDef } from "@/lib/games/levels/types";

/**
 * Giai điệu public-domain, mỗi token là một beat. Lane = pitch class % 4.
 * LevelResult.score = accuracy%; LevelResult.moves = error% (100 − accuracy).
 * Do đó par score=85 + moves=5 cho đúng 1 sao hoàn thành, 2 sao từ 85%,
 * 3 sao từ 95% theo starsFor (score cao hơn / moves thấp hơn là tốt hơn).
 */
function song(
  id: number,
  title: string,
  notes: string,
  bpm: number,
  speed: number,
): LevelDef {
  return {
    id,
    name: title,
    goal: "Chơi hết bài · 85% được 2 sao · 95% được 3 sao.",
    params: { title, notes, bpm, speed },
    par: { score: 85, moves: 5 },
  };
}

export const pianotilesLevels: readonly LevelDef[] = [
  song(
    1,
    "Ngôi sao lấp lánh",
    "C4 C4 G4 G4 A4 A4 G4 F4 F4 E4 E4 D4 D4 C4 G4 G4 F4 F4 E4 E4 D4 G4 G4 F4 F4 E4 E4 D4 C4 C4 G4 G4 A4 A4 G4 F4 F4 E4 E4 D4 D4 C4",
    96,
    0.9,
  ),
  song(
    2,
    "Khúc khải hoàn vui",
    "E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 E4 D4 D4 E4 E4 F4 G4 G4 F4 E4 D4 C4 C4 D4 E4 D4 C4 C4",
    112,
    0.95,
  ),
  song(
    3,
    "Chuông ngân vang",
    "E4 E4 E4 E4 E4 E4 E4 G4 C4 D4 E4 F4 F4 F4 F4 F4 E4 E4 E4 E4 D4 D4 E4 D4 G4",
    120,
    1,
  ),
  song(
    4,
    "Cừu con của Mary",
    "E4 D4 C4 D4 E4 E4 E4 D4 D4 D4 E4 G4 G4 E4 D4 C4 D4 E4 E4 E4 E4 D4 D4 E4 D4 C4",
    104,
    0.95,
  ),
  song(
    5,
    "Chú Jacques",
    "C4 D4 E4 C4 C4 D4 E4 C4 E4 F4 G4 E4 F4 G4 G4 A4 G4 F4 E4 C4 G4 A4 G4 F4 E4 C4 C4 G3 C4 C4 G3 C4",
    108,
    0.95,
  ),
  song(
    6,
    "Chúc mừng sinh nhật",
    "G3 G3 A3 G3 C4 B3 G3 G3 A3 G3 D4 C4 G3 G3 G4 E4 C4 B3 A3 F4 F4 E4 C4 D4 C4",
    110,
    0.95,
  ),
  song(
    7,
    "Gửi Elise",
    "E5 D#5 E5 D#5 E5 B4 D5 C5 A4 C4 E4 A4 B4 E4 G#4 B4 C5 E4 E5 D#5 E5 D#5 E5 B4 D5 C5 A4 C4 E4 A4 B4 E4 C5 B4 A4",
    96,
    1,
  ),
  song(
    8,
    "Canon cung Rê trưởng",
    "F#4 E4 D4 C#4 B3 A3 B3 C#4 D4 C#4 B3 A3 G3 F#3 G3 E3 D4 F#4 A4 B4 F#4 D4 B3 A3",
    100,
    1,
  ),
  song(
    9,
    "Hành khúc Thổ Nhĩ Kỳ",
    "B4 C5 D5 C5 B4 A4 G#4 A4 B4 C5 D5 C5 B4 A4 G#4 A4 E5 D5 C5 B4 C5 D5 E5 F#5 G5 F#5 E5 D#5 E5",
    126,
    1.05,
  ),
  song(
    10,
    "Sông Đa nuýp xanh",
    "D4 F#4 A4 C#5 D5 F#5 A5 C#6 D6 A5 F#5 D5 F#5 A5 D6 C#6 B5 A5 G5 F#5 E5 D5",
    120,
    0.9,
  ),
  song(
    11,
    "Hồ thiên nga",
    "A3 E4 A4 B4 C5 B4 A4 E4 F4 A4 G4 F4 E4 D4 C4 D4 E4 C4 A3 E4 A4 C5 B4 A4",
    92,
    0.95,
  ),
  song(
    12,
    "Tay áo xanh",
    "A3 C4 D4 E4 F4 E4 D4 B3 G3 A3 B3 C4 A3 A3 G#3 A3 B3 G#3 E3 A3 C4 D4 E4 F4 E4 D4 B3 G3 A3 B3 C4 B3 A3 G#3 E3 A3",
    104,
    1,
  ),
];
