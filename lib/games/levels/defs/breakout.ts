import type { LevelDef } from "../types";

/** 15 màn Breakout 9 cột: . trống, 1/2/3 HP, X thép, P rơi capsule. */
export const breakoutLevels: readonly LevelDef[] = [
  {
    id: 1,
    name: "Khởi động",
    goal: "Làm quen bóng và capsule",
    params: {
      layout: `
111111111
111111111
11P111P11
111111111`,
      speedFactor: 0.72,
    },
    par: { score: 380, timeMs: 90_000 },
  },
  {
    id: 2,
    name: "Kim tự tháp",
    goal: "Phá từ đỉnh xuống chân",
    params: {
      layout: `
....1....
...111...
..12221..
.112P211.
111111111`,
      speedFactor: 0.74,
    },
    par: { score: 450, timeMs: 100_000 },
  },
  {
    id: 3,
    name: "Trái tim",
    goal: "Gạch dày ở giữa tim",
    params: {
      layout: `
.11...11.
122222221
123333321
12P222P21
.1222221.
..12221..
...121...
....1....`,
      speedFactor: 0.75,
    },
    par: { score: 700, timeMs: 125_000 },
  },
  {
    id: 4,
    name: "Mũi tên",
    goal: "Xuyên qua mũi tên giáp",
    params: {
      layout: `
....3....
...333...
..33233..
.3321233.
333P1P333
....1....
....1....
....1....`,
      speedFactor: 0.76,
    },
    par: { score: 720, timeMs: 130_000 },
  },
  {
    id: 5,
    name: "Bàn cờ",
    goal: "Nhịp so le và capsule",
    params: {
      layout: `
1.2.3.2.1
.2.P.2.1.
2.3.1.3.2
.1.2.P.2.
3.2.1.2.3
.P.3.2.1.
1.2.3.2.1`,
      speedFactor: 0.77,
    },
    par: { score: 760, timeMs: 135_000 },
  },
  {
    id: 6,
    name: "Pháo đài",
    goal: "Thép không vỡ — phá phần lõi",
    params: {
      layout: `
XXXXXXXXX
X3333333X
X3222223X
X32P1P23X
X3211123X
...222...
...1P1...`,
      speedFactor: 0.78,
    },
    par: { score: 900, timeMs: 150_000 },
  },
  {
    id: 7,
    name: "Cột thép",
    goal: "Tìm khe giữa các cột",
    params: {
      layout: `
2.X.3.X.2
2.X.3.X.2
1.X.P.X.1
2.X.3.X.2
1.X.2.X.1
P.X.1.X.P
1.1.2.1.1`,
      speedFactor: 0.79,
    },
    par: { score: 820, timeMs: 145_000 },
  },
  {
    id: 8,
    name: "Kim cương",
    goal: "Phá lớp vỏ nhiều HP",
    params: {
      layout: `
....2....
...222...
..22322..
.223P322.
223333322
.223P322.
..22322..
...222...
....2....`,
      speedFactor: 0.8,
    },
    par: { score: 1_000, timeMs: 165_000 },
  },
  {
    id: 9,
    name: "Zigzag",
    goal: "Đổi hướng liên tục",
    params: {
      layout: `
111......
.222.....
..333....
...PPP...
....333..
.....222.
......111
.....X...
....P....`,
      speedFactor: 0.81,
    },
    par: { score: 850, timeMs: 150_000 },
  },
  {
    id: 10,
    name: "Song tháp",
    goal: "Hai tháp và cổng thép",
    params: {
      layout: `
33.....33
32.....23
32.XXX.23
32.X.X.23
PP.X.X.PP
22.....22
11.333.11
...3P3...`,
      speedFactor: 0.82,
    },
    par: { score: 980, timeMs: 165_000 },
  },
  {
    id: 11,
    name: "Mê cung",
    goal: "Đi bóng qua từng ngách",
    params: {
      layout: `
X111X222X
X1P1X2P2X
X111X222X
XXX.XXX.X
333.X.222
3P3.X.2P2
333...222
.XXX.XXX.
....P....`,
      speedFactor: 0.83,
    },
    par: { score: 1_050, timeMs: 175_000 },
  },
  {
    id: 12,
    name: "Vòng giáp",
    goal: "Mở lõi trong vòng thép",
    params: {
      layout: `
..XXXXX..
.X33333X.
X32...23X
X32.P.23X
X32...23X
.X33333X.
..X...X..
...1P1...`,
      speedFactor: 0.84,
    },
    par: { score: 1_000, timeMs: 170_000 },
  },
  {
    id: 13,
    name: "Xâm lược",
    goal: "Đội hình nhiều tầng HP",
    params: {
      layout: `
1..1.1..1
.1.111.1.
..12221..
.223P322.
333333333
3.33333.3
..P...P..
.11...11.`,
      speedFactor: 0.86,
    },
    par: { score: 1_100, timeMs: 175_000 },
  },
  {
    id: 14,
    name: "Pháo đài sắt",
    goal: "Giáp dày và tường chắn",
    params: {
      layout: `
X3X3X3X3X
333333333
2X2X2X2X2
222P2P222
X.X.X.X.X
33.3P3.33
222222222
1.1.1.1.1`,
      speedFactor: 0.88,
    },
    par: { score: 1_300, timeMs: 195_000 },
  },
  {
    id: 15,
    name: "Cầu vồng tận cùng",
    goal: "Tổng hợp mọi cơ chế",
    params: {
      layout: `
....X....
...333...
..33233..
.332P233.
333222333
.222P222.
..11111..
.P.1.1.P.
2.2.2.2.2`,
      speedFactor: 0.9,
    },
    par: { score: 1_250, timeMs: 190_000 },
  },
];
