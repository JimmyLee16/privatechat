import type { LevelDef } from "@/lib/games/levels/types";

const SIZES = [8, 9, 10, 11, 12, 13, 14, 14, 15, 15, 16, 17, 18, 19, 20] as const;
const NAMES = [
  "Bước chân đầu",
  "Hành lang đá",
  "Lối rẽ nhỏ",
  "Ngã tư cổ",
  "Sương mờ",
  "Trong bóng tối",
  "Dấu chân mờ",
  "Chìa khóa đầu tiên",
  "Cánh cổng gỗ",
  "Đường vòng",
  "Ngước nhìn sao",
  "Hai chìa khóa",
  "Hầm sâu",
  "Mê cung cổ đại",
  "Thử thách tối thượng",
] as const;

/** 15 màn tăng kích thước; fog từ màn 5, một/hai chìa từ màn 8/12. */
export const mazeLevels: readonly LevelDef[] = SIZES.map((size, index) => {
  const id = index + 1;
  const fog = id >= 5 ? 1 : 0;
  const keys = id >= 12 ? 2 : id >= 8 ? 1 : 0;
  return {
    id,
    name: NAMES[index]!,
    goal:
      keys > 0
        ? `Tìm đủ ${keys} chìa khóa rồi mở cửa ở ngôi sao`
        : fog
          ? "Dò đường trong sương để tới ngôi sao"
          : "Đưa nhà thám hiểm tới ngôi sao",
    params: {
      size,
      fog,
      keys,
      seed: 71_103 + id * 7_919,
    },
    par: {
      moves: Math.round(size * size * (1.1 + keys * 0.55)),
      timeMs: 25_000 + size * 3_500 + fog * 20_000 + keys * 20_000,
    },
  };
});
