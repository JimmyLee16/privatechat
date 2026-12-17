// Bộ trái cây SVG vẽ tay, nhỏ gọn và không phụ thuộc asset bên ngoài.

import type { FoodFace } from "@/lib/games/solo/memorysolo";

const FRUIT_BODY: Record<FoodFace, string> = {
  apple: `<path d="M32 19c-4-6-12-7-17-2-8 8-4 29 5 35 5 3 9 1 12 1s7 2 12-1c9-6 13-27 5-35-5-5-13-4-17 2Z" fill="#ef5350"/><path d="M32 20c0-8 4-12 10-14M34 12c5-5 11-3 13 0-4 5-9 6-13 0Z" fill="#66bb6a"/><path d="M20 25c-3 5-3 11-2 15" fill="none" stroke="#ffc1bd"/>`,
  banana: `<path d="M13 17c4 2 7 1 9-2 1 17 12 25 28 20-3 13-15 20-26 14C12 44 7 29 13 17Z" fill="#ffd54f"/><path d="M13 17c4 2 7 1 9-2M24 49c12 4 23-3 26-14" fill="none"/><path d="m47 35 5-2 2 3-4 2" fill="#8d6e63"/>`,
  orange: `<circle cx="32" cy="34" r="21" fill="#fb923c"/><path d="M32 14v40M13 32h38M18 20l28 28M46 20 18 48" fill="none" stroke="#ffcc80"/><path d="M31 13c1-6 6-9 12-7-1 6-6 9-12 7Z" fill="#66bb6a"/>`,
  strawberry: `<path d="M14 22c3-7 11-9 18-5 7-4 15-2 18 5 4 12-8 28-18 33-10-5-22-21-18-33Z" fill="#f05252"/><path d="m18 18 8 1 6-7 6 7 8-1-4 8H22Z" fill="#65a30d"/><g fill="#fde68a"><circle cx="24" cy="29" r="1.3"/><circle cx="38" cy="28" r="1.3"/><circle cx="31" cy="37" r="1.3"/><circle cx="25" cy="42" r="1.3"/><circle cx="38" cy="41" r="1.3"/></g>`,
  grapes: `<path d="M33 17c0-7 4-11 10-12M34 12c-6-5-12-3-14 1 5 5 10 5 14-1Z" fill="#65a30d"/><g fill="#8b5cf6"><circle cx="25" cy="23" r="7"/><circle cx="38" cy="23" r="7"/><circle cx="19" cy="34" r="7"/><circle cx="32" cy="34" r="7"/><circle cx="45" cy="34" r="7"/><circle cx="26" cy="45" r="7"/><circle cx="39" cy="45" r="7"/><circle cx="32" cy="53" r="6"/></g><path d="M21 20c2-2 4-2 6-1" fill="none" stroke="#d8b4fe"/>`,
  watermelon: `<path d="M8 24c2 20 12 30 24 30s22-10 24-30Z" fill="#2f9e62"/><path d="M13 25c2 16 10 24 19 24s17-8 19-24Z" fill="#f8fafc"/><path d="M17 25c2 12 8 19 15 19s13-7 15-19Z" fill="#fb7185"/><g fill="#422006"><path d="m25 30 2 5 2-5ZM37 30l2 5 2-5ZM31 37l2 5 2-5Z"/></g><path d="M8 24h48" fill="none"/>`,
  pineapple: `<path d="M20 25c-3 9-2 23 4 28 5 4 11 4 16 0 6-5 7-19 4-28Z" fill="#f6c945"/><path d="m25 25-7-14 10 8-1-15 6 13 6-13-1 15 10-8-7 14" fill="#4d9b57"/><path d="m21 31 22 16M20 41l14 13M43 31 21 47M44 41 32 54" fill="none" stroke="#b45309"/>`,
  cherries: `<path d="M20 38C21 23 29 15 39 10M45 38C43 24 41 17 39 10" fill="none" stroke="#567a38"/><path d="M38 11c5-6 12-5 15-1-5 6-10 7-15 1Z" fill="#65a30d"/><circle cx="19" cy="43" r="11" fill="#dc3650"/><circle cx="45" cy="43" r="11" fill="#ef4459"/><path d="M13 38c2-3 5-4 7-3M40 38c2-3 4-3 6-2" fill="none" stroke="#fda4af"/>`,
  lemon: `<path d="M10 35c0-13 11-24 24-24 5 0 9 2 12 0 1 3 0 5 2 8 4 5 6 10 5 17-2 12-13 20-25 18-5-1-8 0-11 2 0-4-2-6-4-9-2-4-3-8-3-12Z" fill="#f7d64a"/><path d="M19 29c3-7 9-11 16-12" fill="none" stroke="#fff3a3"/><path d="M33 12c2-5 7-7 12-5-2 5-7 7-12 5Z" fill="#65a30d"/>`,
  pear: `<path d="M34 15c-5 0-7 6-8 11-1 6-6 8-9 13-5 9 1 17 15 17s21-8 16-17c-3-5-8-7-9-13-1-5-1-11-5-11Z" fill="#a4c948"/><path d="M34 16c0-6 2-10 6-13M36 10c5-4 11-2 13 2-5 4-10 4-13-2Z" fill="#5d913f"/><path d="M24 39c-3 5-1 9 3 11" fill="none" stroke="#d9ed92"/>`,
  peach: `<path d="M32 18c-7-8-20-4-22 8-3 15 7 27 21 28 14 1 25-10 24-25-1-13-14-19-23-11Z" fill="#fb9278"/><path d="M32 18c5 11 4 25 0 36" fill="none" stroke="#e86f66"/><path d="M32 18c0-7 3-11 8-14M35 11c5-5 12-3 14 1-5 5-10 6-14-1Z" fill="#6aa84f"/><path d="M16 27c1-5 4-7 8-8" fill="none" stroke="#ffc4b5"/>`,
  kiwi: `<circle cx="32" cy="33" r="23" fill="#9a6b43"/><circle cx="32" cy="33" r="19" fill="#8ebc45"/><circle cx="32" cy="33" r="6" fill="#e5e7b6"/><g fill="#3f3826"><circle cx="32" cy="20" r="1.4"/><circle cx="42" cy="25" r="1.4"/><circle cx="45" cy="36" r="1.4"/><circle cx="39" cy="45" r="1.4"/><circle cx="26" cy="45" r="1.4"/><circle cx="19" cy="36" r="1.4"/><circle cx="22" cy="25" r="1.4"/></g>`,
  plum: `<path d="M32 14c13-2 22 8 21 21-1 14-10 21-22 20-13-1-21-10-20-23 1-11 9-17 21-18Z" fill="#8d5aa8"/><path d="M33 15c-4 11-4 26 0 39" fill="none" stroke="#714288"/><path d="M20 24c3-4 6-5 9-5" fill="none" stroke="#c79bd7"/><path d="M33 15c1-6 5-9 10-9-1 6-5 9-10 9Z" fill="#659344"/>`,
  coconut: `<circle cx="32" cy="33" r="22" fill="#8a5a3b"/><path d="M17 20c8 3 20 2 29-3M15 42c10-3 23-2 34 3" fill="none" stroke="#654126"/><g fill="#3f2b21"><circle cx="25" cy="27" r="2.5"/><circle cx="38" cy="25" r="2.5"/><circle cx="32" cy="36" r="2.5"/></g><path d="M23 14c-2-5 0-9 4-11M37 13c3-5 7-6 11-5" fill="none" stroke="#567a38"/>`,
  avocado: `<path d="M32 8c-9 0-11 12-14 20-3 7-8 12-7 18 2 10 12 12 21 11 10-1 19-5 20-15 1-6-5-11-8-17C41 18 40 8 32 8Z" fill="#376f45"/><path d="M32 13c-6 0-8 11-11 18-3 6-6 10-5 15 1 6 8 8 16 7 8-1 15-4 15-11 0-5-4-9-7-15-3-7-3-14-8-14Z" fill="#a4c94f"/><circle cx="32" cy="40" r="10" fill="#9a6037"/><path d="M27 35c2-3 5-4 8-3" fill="none" stroke="#c18a5d"/>`,
  mango: `<path d="M39 12c12 4 15 17 8 29-7 13-22 17-32 9-9-7-5-19 3-27 7-8 13-14 21-11Z" fill="#f4a83b"/><path d="M39 12c8 4 10 12 7 20-6-4-15-5-25-3 6-9 12-15 18-17Z" fill="#ef6a52"/><path d="M37 13c1-6 6-10 12-9-1 6-6 10-12 9Z" fill="#659344"/><path d="M18 34c-3 5-3 10 0 13" fill="none" stroke="#ffd18a"/>`,
  papaya: `<path d="M35 8c12 2 18 14 14 28-4 15-15 23-27 19C10 52 7 39 12 25 17 12 25 6 35 8Z" fill="#78a94d"/><path d="M34 13c9 1 13 11 10 22-3 12-11 18-20 15-9-3-11-12-7-22 4-10 10-16 17-15Z" fill="#f39a45"/><path d="M32 22c6 1 9 6 7 12-2 7-7 10-12 8-5-1-7-6-5-12 2-6 6-9 10-8Z" fill="#563b32"/><g fill="#1f2937"><circle cx="29" cy="28" r="1.4"/><circle cx="35" cy="29" r="1.4"/><circle cx="27" cy="34" r="1.4"/><circle cx="33" cy="36" r="1.4"/></g>`,
  blueberries: `<path d="M31 19c0-8 5-12 11-14M32 14c-6-5-12-3-14 1 5 5 10 5 14-1Z" fill="#65a30d"/><g fill="#5576c9"><circle cx="22" cy="29" r="11"/><circle cx="40" cy="27" r="11"/><circle cx="34" cy="43" r="12"/></g><path d="m18 24 4 2 4-2-2 4 2 4-4-2-4 2 2-4ZM36 22l4 2 4-2-2 4 2 4-4-2-4 2 2-4ZM30 38l4 2 4-2-2 4 2 4-4-2-4 2 2-4Z" fill="#394f91"/>`,
};

function svgDataUrl(body: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><g stroke="#49353b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const FOOD_SPRITES: Record<FoodFace, string> = {
  apple: svgDataUrl(FRUIT_BODY.apple),
  banana: svgDataUrl(FRUIT_BODY.banana),
  orange: svgDataUrl(FRUIT_BODY.orange),
  strawberry: svgDataUrl(FRUIT_BODY.strawberry),
  grapes: svgDataUrl(FRUIT_BODY.grapes),
  watermelon: svgDataUrl(FRUIT_BODY.watermelon),
  pineapple: svgDataUrl(FRUIT_BODY.pineapple),
  cherries: svgDataUrl(FRUIT_BODY.cherries),
  lemon: svgDataUrl(FRUIT_BODY.lemon),
  pear: svgDataUrl(FRUIT_BODY.pear),
  peach: svgDataUrl(FRUIT_BODY.peach),
  kiwi: svgDataUrl(FRUIT_BODY.kiwi),
  plum: svgDataUrl(FRUIT_BODY.plum),
  coconut: svgDataUrl(FRUIT_BODY.coconut),
  avocado: svgDataUrl(FRUIT_BODY.avocado),
  mango: svgDataUrl(FRUIT_BODY.mango),
  papaya: svgDataUrl(FRUIT_BODY.papaya),
  blueberries: svgDataUrl(FRUIT_BODY.blueberries),
};

export function foodSpriteUrl(face: string): string {
  return FOOD_SPRITES[face as FoodFace] ?? FOOD_SPRITES.apple;
}
