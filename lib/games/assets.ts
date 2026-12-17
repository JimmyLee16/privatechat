// W9 asset manifest — edit when adding packs.

export const assetUrl = (path: string) => `/games/${path}`;

export const SPACE = {
  player: "space/player.png",
  alien1: "space/alien1.png",
  alien2: "space/alien2.png",
  alien3: "space/alien3.png",
  alien4: "space/alien4.png",
  boss: "space/boss.png",
  laserBlue: "space/laser-blue.png",
  laserGreen: "space/laser-green.png",
  laserRed: "space/laser-red.png",
} as const;

export const PARTICLES = {
  spark: "particles/spark.png",
  star: "particles/star.png",
  smoke: "particles/smoke.png",
  flame: "particles/flame.png",
  circle: "particles/circle.png",
  twirl: "particles/twirl.png",
} as const;

export const UI = {
  button: "ui/button.png",
  buttonAlt: "ui/button-alt.png",
  panel: "ui/panel.png",
  star: "ui/star.png",
  starEmpty: "ui/star-empty.png",
  lock: "ui/lock.png",
} as const;

export const BG = {
  cloud: "bg/cloud.png",
  cloudAlt: "bg/cloud-alt.png",
  tree: "bg/tree.png",
  building: "bg/building.png",
  star: "bg/star.png",
} as const;

export const FOOD = {} as const;

export const SFX = [
  "slash",
  "explosion",
  "hit",
  "pickup",
  "flap",
  "tap",
  "win",
  "lose",
  "levelup",
  "pop",
  "drop",
  "merge",
  "error",
  "notify",
] as const;

export type SfxName = (typeof SFX)[number];

export const sfxUrl = (name: SfxName) => `/games/sfx/${name}.ogg`;
