// Hand-drawn SVG fruit, rasterized once into cached 2× canvas sprites.
// No remote assets or runtime dependencies; procedural art remains visible
// until each SVG Image has decoded (or if SVG decoding fails).

import type { FruitNinjaFruitKind } from "@/lib/games/solo/fruitninja";

const VIEW = 128;
const SCALE = 2;
const TAU = Math.PI * 2;

export type FruitNinjaHalf = "left" | "right";

export interface FruitNinjaSprite {
  whole: HTMLCanvasElement;
  left: HTMLCanvasElement;
  right: HTMLCanvasElement;
}

export interface FruitNinjaSprites {
  fruits: Readonly<Record<FruitNinjaFruitKind, FruitNinjaSprite>>;
  bomb: HTMLCanvasElement;
}

export const FRUIT_JUICE_COLORS: Readonly<Record<FruitNinjaFruitKind, string>> =
  {
    watermelon: "#fb3b62",
    orange: "#fb923c",
    apple: "#f43f5e",
    lemon: "#fde047",
    kiwi: "#a3e635",
    strawberry: "#fb7185",
  };

const FRUIT_KINDS: readonly FruitNinjaFruitKind[] = [
  "watermelon",
  "orange",
  "apple",
  "lemon",
  "kiwi",
  "strawberry",
];

function svgDocument(id: string, defs: string, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW} ${VIEW}"><defs><filter id="${id}-shadow" x="-35%" y="-35%" width="170%" height="185%"><feDropShadow dx="0" dy="5" stdDeviation="4" flood-color="#050304" flood-opacity=".48"/></filter>${defs}</defs><g filter="url(#${id}-shadow)">${body}</g></svg>`;
}

function watermelonSvg(): string {
  const defs = `<radialGradient id="wm-skin" cx="31%" cy="24%" r="76%"><stop offset="0" stop-color="#b8ec75"/><stop offset=".28" stop-color="#63bb4d"/><stop offset=".7" stop-color="#238544"/><stop offset="1" stop-color="#0b472e"/></radialGradient><linearGradient id="wm-leaf" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#84cc57"/><stop offset="1" stop-color="#176133"/></linearGradient><clipPath id="wm-clip"><ellipse cx="63" cy="68" rx="44" ry="42"/></clipPath>`;
  const stripes = [-28, -14, 0, 14, 28]
    .map(
      (offset) =>
        `<path d="M${63 + offset} 27 C${40 + offset} 45 ${43 + offset} 87 ${63 + offset} 109" fill="none" stroke="#155b35" stroke-width="7" stroke-linecap="round" opacity=".88"/>`,
    )
    .join("");
  const body = `<path d="M65 29 Q62 18 69 13" fill="none" stroke="#6f4927" stroke-width="5" stroke-linecap="round"/><path d="M68 20 Q82 8 94 18 Q83 31 68 20Z" fill="url(#wm-leaf)"/><path d="M70 20 Q81 18 89 17" fill="none" stroke="#b5e58a" stroke-width="1.2" opacity=".6"/><ellipse cx="63" cy="68" rx="44" ry="42" fill="url(#wm-skin)"/><g clip-path="url(#wm-clip)">${stripes}<ellipse cx="45" cy="43" rx="20" ry="12" fill="#e9ffd0" opacity=".2" transform="rotate(-30 45 43)"/><path d="M28 82 Q50 110 83 103" fill="none" stroke="#061f19" stroke-width="8" opacity=".16"/></g><path d="M34 43 Q43 31 54 30" fill="none" stroke="#f2ffdf" stroke-width="3" stroke-linecap="round" opacity=".55"/><ellipse cx="63" cy="68" rx="44" ry="42" fill="none" stroke="#b5e986" stroke-width="1.2" opacity=".35"/>`;
  return svgDocument("wm", defs, body);
}

function orangeSvg(): string {
  const defs = `<radialGradient id="or-skin" cx="30%" cy="25%" r="75%"><stop offset="0" stop-color="#ffe29a"/><stop offset=".25" stop-color="#ffb52e"/><stop offset=".68" stop-color="#f57c13"/><stop offset="1" stop-color="#b83b08"/></radialGradient><pattern id="or-pores" width="11" height="13" patternUnits="userSpaceOnUse"><circle cx="2" cy="3" r="1" fill="#a53e08" opacity=".25"/><circle cx="8" cy="9" r=".8" fill="#fff2b3" opacity=".35"/></pattern><linearGradient id="or-leaf" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#8bd75a"/><stop offset="1" stop-color="#24703b"/></linearGradient><clipPath id="or-clip"><circle cx="63" cy="69" r="42"/></clipPath>`;
  const body = `<path d="M64 29 Q63 20 67 14" fill="none" stroke="#76502a" stroke-width="5" stroke-linecap="round"/><path d="M66 23 Q77 9 94 18 Q83 33 66 23Z" fill="url(#or-leaf)"/><path d="M69 23 L88 18" stroke="#c0ed8b" stroke-width="1.2" opacity=".55"/><circle cx="63" cy="69" r="42" fill="url(#or-skin)"/><g clip-path="url(#or-clip)"><rect x="20" y="26" width="86" height="86" fill="url(#or-pores)"/><ellipse cx="45" cy="46" rx="19" ry="12" fill="#fff8d5" opacity=".24" transform="rotate(-35 45 46)"/><path d="M29 86 Q57 111 88 98" fill="none" stroke="#8e2607" stroke-width="8" opacity=".13"/></g><path d="M35 44 Q43 34 54 32" fill="none" stroke="#fff7d1" stroke-width="3" stroke-linecap="round" opacity=".65"/><circle cx="63" cy="69" r="42" fill="none" stroke="#ffd277" stroke-width="1.2" opacity=".45"/>`;
  return svgDocument("or", defs, body);
}

function appleSvg(): string {
  const defs = `<radialGradient id="ap-skin" cx="29%" cy="25%" r="78%"><stop offset="0" stop-color="#ffb0a5"/><stop offset=".23" stop-color="#fb625c"/><stop offset=".62" stop-color="#db283d"/><stop offset="1" stop-color="#81172d"/></radialGradient><linearGradient id="ap-leaf" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#9bdd63"/><stop offset="1" stop-color="#237342"/></linearGradient><clipPath id="ap-clip"><path d="M63 37 C49 25 30 29 24 49 C15 77 35 105 55 108 C61 109 64 105 69 107 C90 110 108 77 101 51 C96 30 78 26 63 37Z"/></clipPath>`;
  const body = `<path d="M63 39 Q60 24 67 13" fill="none" stroke="#704326" stroke-width="6" stroke-linecap="round"/><path d="M66 25 Q78 9 96 19 Q84 35 66 25Z" fill="url(#ap-leaf)"/><path d="M70 25 Q81 20 90 19" fill="none" stroke="#d2efa0" stroke-width="1.3" opacity=".6"/><path d="M63 37 C49 25 30 29 24 49 C15 77 35 105 55 108 C61 109 64 105 69 107 C90 110 108 77 101 51 C96 30 78 26 63 37Z" fill="url(#ap-skin)"/><g clip-path="url(#ap-clip)"><ellipse cx="42" cy="48" rx="15" ry="23" fill="#fff4e8" opacity=".24" transform="rotate(28 42 48)"/><path d="M30 88 Q50 111 69 103" fill="none" stroke="#6d1028" stroke-width="9" opacity=".14"/><path d="M76 35 Q91 53 89 74" fill="none" stroke="#ff8990" stroke-width="3" opacity=".18"/></g><path d="M34 47 Q39 37 49 35" fill="none" stroke="#fff1e8" stroke-width="3.2" stroke-linecap="round" opacity=".68"/><path d="M63 37 C49 25 30 29 24 49 C15 77 35 105 55 108 C61 109 64 105 69 107 C90 110 108 77 101 51 C96 30 78 26 63 37Z" fill="none" stroke="#ff9b96" stroke-width="1.1" opacity=".35"/>`;
  return svgDocument("ap", defs, body);
}

function lemonSvg(): string {
  const defs = `<radialGradient id="le-skin" cx="31%" cy="26%" r="78%"><stop offset="0" stop-color="#fff9ae"/><stop offset=".3" stop-color="#f9e84f"/><stop offset=".7" stop-color="#e6bd20"/><stop offset="1" stop-color="#a8750b"/></radialGradient><pattern id="le-pores" width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="3" cy="4" r=".85" fill="#a5780a" opacity=".24"/><circle cx="9" cy="9" r=".7" fill="#fffbc4" opacity=".5"/></pattern><clipPath id="le-clip"><path d="M17 65 Q26 60 28 50 Q37 28 65 28 Q94 29 101 54 L111 63 L102 71 Q96 96 67 100 Q38 101 28 78 Q26 70 17 65Z"/></clipPath>`;
  const body = `<path d="M17 65 Q26 60 28 50 Q37 28 65 28 Q94 29 101 54 L111 63 L102 71 Q96 96 67 100 Q38 101 28 78 Q26 70 17 65Z" fill="url(#le-skin)"/><g clip-path="url(#le-clip)"><rect x="16" y="27" width="96" height="75" fill="url(#le-pores)"/><ellipse cx="47" cy="44" rx="22" ry="11" fill="#ffffe4" opacity=".28" transform="rotate(-18 47 44)"/><path d="M32 82 Q63 105 94 84" fill="none" stroke="#9c6808" stroke-width="8" opacity=".12"/></g><path d="M36 46 Q45 35 59 33" fill="none" stroke="#ffffdf" stroke-width="3" stroke-linecap="round" opacity=".72"/><path d="M17 65 Q26 60 28 50 Q37 28 65 28 Q94 29 101 54 L111 63 L102 71 Q96 96 67 100 Q38 101 28 78 Q26 70 17 65Z" fill="none" stroke="#fff39a" stroke-width="1.2" opacity=".48"/>`;
  return svgDocument("le", defs, body);
}

function kiwiSvg(): string {
  const defs = `<radialGradient id="ki-skin" cx="30%" cy="24%" r="78%"><stop offset="0" stop-color="#d7b77a"/><stop offset=".32" stop-color="#a98048"/><stop offset=".72" stop-color="#765126"/><stop offset="1" stop-color="#3e2b18"/></radialGradient><pattern id="ki-fuzz" width="9" height="11" patternUnits="userSpaceOnUse"><path d="M2 3 l-1 -2 M7 9 l1 -2" stroke="#ead2a4" stroke-width=".7" opacity=".38"/><path d="M4 6 l1 2" stroke="#3c2917" stroke-width=".65" opacity=".4"/></pattern><clipPath id="ki-clip"><ellipse cx="63" cy="66" rx="38" ry="45" transform="rotate(14 63 66)"/></clipPath>`;
  const body = `<ellipse cx="63" cy="66" rx="38" ry="45" transform="rotate(14 63 66)" fill="url(#ki-skin)"/><g clip-path="url(#ki-clip)"><rect x="18" y="15" width="94" height="104" fill="url(#ki-fuzz)"/><ellipse cx="44" cy="42" rx="15" ry="22" fill="#ffe5b5" opacity=".17" transform="rotate(28 44 42)"/><path d="M39 93 Q66 113 88 89" fill="none" stroke="#2d1c10" stroke-width="8" opacity=".15"/></g><path d="M39 38 Q46 27 55 25" fill="none" stroke="#f5ddb3" stroke-width="2.6" stroke-linecap="round" opacity=".45"/><ellipse cx="63" cy="66" rx="38" ry="45" transform="rotate(14 63 66)" fill="none" stroke="#d5b67c" stroke-width="1" opacity=".35"/>`;
  return svgDocument("ki", defs, body);
}

function strawberrySvg(): string {
  const defs = `<radialGradient id="st-skin" cx="30%" cy="24%" r="80%"><stop offset="0" stop-color="#ffb0ae"/><stop offset=".26" stop-color="#fb5966"/><stop offset=".65" stop-color="#df2648"/><stop offset="1" stop-color="#8d1535"/></radialGradient><linearGradient id="st-leaf" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#9bdc62"/><stop offset="1" stop-color="#22733c"/></linearGradient><clipPath id="st-clip"><path d="M26 47 Q27 29 46 31 Q57 32 63 39 Q72 30 85 32 Q103 35 101 53 Q97 80 65 108 Q32 82 26 47Z"/></clipPath>`;
  const seeds = [
    [43, 50, -25],
    [62, 49, 5],
    [81, 50, 25],
    [35, 64, -20],
    [53, 65, -8],
    [73, 65, 12],
    [91, 63, 24],
    [45, 79, -15],
    [65, 81, 5],
    [81, 78, 18],
    [57, 94, -5],
    [70, 94, 8],
  ]
    .map(
      ([x, y, rotation]) =>
        `<ellipse cx="${x}" cy="${y}" rx="1.8" ry="3" fill="#ffd77c" transform="rotate(${rotation} ${x} ${y})"/><path d="M${x! - 0.4} ${y! - 1.5} v1.2" stroke="#fff4bc" stroke-width=".7" opacity=".8"/>`,
    )
    .join("");
  const body = `<path d="M26 47 Q27 29 46 31 Q57 32 63 39 Q72 30 85 32 Q103 35 101 53 Q97 80 65 108 Q32 82 26 47Z" fill="url(#st-skin)"/><g clip-path="url(#st-clip)"><ellipse cx="43" cy="45" rx="15" ry="19" fill="#fff0e7" opacity=".22" transform="rotate(30 43 45)"/>${seeds}<path d="M41 88 Q57 107 68 103" fill="none" stroke="#78102d" stroke-width="7" opacity=".13"/></g><path d="M63 40 Q51 24 42 25 L47 35 Q33 27 27 35 L41 43 Q29 42 28 49 Q46 50 61 43 Q76 51 98 47 Q94 40 82 41 L96 32 Q83 27 72 36 Q76 24 67 21 Q61 27 63 40Z" fill="url(#st-leaf)"/><path d="M64 40 Q63 29 67 21" fill="none" stroke="#d0ec93" stroke-width="1.3" opacity=".65"/><path d="M34 45 Q40 36 49 37" fill="none" stroke="#fff0e8" stroke-width="2.8" stroke-linecap="round" opacity=".65"/>`;
  return svgDocument("st", defs, body);
}

const WHOLE_SVG: Readonly<Record<FruitNinjaFruitKind, string>> = {
  watermelon: watermelonSvg(),
  orange: orangeSvg(),
  apple: appleSvg(),
  lemon: lemonSvg(),
  kiwi: kiwiSvg(),
  strawberry: strawberrySvg(),
};

interface HalfPalette {
  skin: string;
  rind: string;
  flesh: string;
  fleshDark: string;
  core: string;
  seed: string;
}

const HALF_PALETTES: Readonly<Record<FruitNinjaFruitKind, HalfPalette>> = {
  watermelon: {
    skin: "#175c35",
    rind: "#d8ef9b",
    flesh: "#f34b64",
    fleshDark: "#c92349",
    core: "#ff7c86",
    seed: "#39221e",
  },
  orange: {
    skin: "#e86f10",
    rind: "#fff0b5",
    flesh: "#ff9e1b",
    fleshDark: "#e5720d",
    core: "#fff2c9",
    seed: "#f7e4bc",
  },
  apple: {
    skin: "#c7263d",
    rind: "#f9ddd0",
    flesh: "#fff1cf",
    fleshDark: "#e7c99f",
    core: "#e7b993",
    seed: "#633a25",
  },
  lemon: {
    skin: "#ddb71c",
    rind: "#fff8bd",
    flesh: "#f9df45",
    fleshDark: "#dbb91f",
    core: "#fff9d5",
    seed: "#fff4c1",
  },
  kiwi: {
    skin: "#765126",
    rind: "#b28a4c",
    flesh: "#83bd3c",
    fleshDark: "#4d8e2d",
    core: "#eef1b5",
    seed: "#26331b",
  },
  strawberry: {
    skin: "#c92345",
    rind: "#f26b78",
    flesh: "#f77c88",
    fleshDark: "#dd415c",
    core: "#ffd1c2",
    seed: "#ffd77c",
  },
};

function halfShape(side: FruitNinjaHalf, inset = 0): string {
  const top = 21 + inset;
  const bottom = 107 - inset;
  const outer = 23 + inset;
  const edge = 64;
  if (side === "left") {
    return `M${edge} ${top} C${41 + inset} ${top} ${outer} 40 ${outer} 64 C${outer} 88 ${41 + inset} ${bottom} ${edge} ${bottom}Z`;
  }
  return `M${edge} ${top} C${87 - inset} ${top} ${128 - outer} 40 ${128 - outer} 64 C${128 - outer} 88 ${87 - inset} ${bottom} ${edge} ${bottom}Z`;
}

function halfDetails(kind: FruitNinjaFruitKind, side: FruitNinjaHalf): string {
  const sign = side === "left" ? -1 : 1;
  const cx = 64 + sign * 20;
  if (kind === "watermelon") {
    return [
      [-13, -17],
      [9, -20],
      [-17, 7],
      [8, 9],
      [0, 27],
    ]
      .map(
        ([x, y]) =>
          `<ellipse cx="${cx + x!}" cy="${66 + y!}" rx="2.2" ry="4" fill="#39221e" transform="rotate(${sign * (x! * 1.4)} ${cx + x!} ${66 + y!})"/>`,
      )
      .join("");
  }
  if (kind === "orange" || kind === "lemon") {
    const color = kind === "orange" ? "#fff0b5" : "#fff9c8";
    return `<path d="M64 28 L64 101 M64 64 L${64 + sign * 31} 39 M64 64 L${64 + sign * 35} 64 M64 64 L${64 + sign * 29} 91" fill="none" stroke="${color}" stroke-width="1.7" opacity=".8"/><circle cx="${cx}" cy="64" r="4" fill="${color}" opacity=".75"/><path d="M${64 + sign * 12} 43 Q${64 + sign * 23} 50 ${64 + sign * 29} 54 M${64 + sign * 13} 82 Q${64 + sign * 24} 76 ${64 + sign * 30} 72" fill="none" stroke="#fff" stroke-width="1" opacity=".28"/>`;
  }
  if (kind === "kiwi") {
    const seeds = Array.from({ length: 12 }, (_, index) => {
      const angle = (index / 12) * TAU;
      const x = cx + Math.cos(angle) * 14;
      const y = 64 + Math.sin(angle) * 22;
      return `<ellipse cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" rx="1.25" ry="2.6" fill="#26331b" transform="rotate(${(angle * 180) / Math.PI + 90} ${x.toFixed(2)} ${y.toFixed(2)})"/>`;
    }).join("");
    return `<ellipse cx="${cx}" cy="64" rx="8" ry="18" fill="#eef1b5" opacity=".95"/><path d="M${cx} 40 L${cx} 29 M${cx} 88 L${cx} 99 M${cx - 12} 48 L${64 + sign * 10} 36 M${cx + 12} 80 L${64 + sign * 31} 94" stroke="#d5e68a" stroke-width="1.2" opacity=".65"/>${seeds}`;
  }
  if (kind === "apple") {
    return `<path d="M64 35 Q${64 + sign * 15} 52 64 64 Q${64 + sign * 15} 79 64 96" fill="none" stroke="#dfae87" stroke-width="4" opacity=".55"/><ellipse cx="${64 + sign * 10}" cy="57" rx="2.6" ry="4.5" fill="#633a25" transform="rotate(${sign * 28} ${64 + sign * 10} 57)"/><ellipse cx="${64 + sign * 10}" cy="73" rx="2.6" ry="4.5" fill="#633a25" transform="rotate(${-sign * 28} ${64 + sign * 10} 73)"/><path d="M${64 + sign * 25} 42 Q${64 + sign * 33} 62 ${64 + sign * 24} 83" fill="none" stroke="#fff" stroke-width="2" opacity=".35"/>`;
  }
  return `<path d="M64 31 Q${64 + sign * 15} 50 64 64 Q${64 + sign * 15} 82 64 99" fill="none" stroke="#ffd1c2" stroke-width="8" opacity=".7"/><path d="M${64 + sign * 13} 41 L${64 + sign * 24} 48 M${64 + sign * 15} 85 L${64 + sign * 25} 78" stroke="#ffb0a6" stroke-width="2" opacity=".65"/><ellipse cx="${64 + sign * 28}" cy="60" rx="1.6" ry="2.8" fill="#ffd77c"/><ellipse cx="${64 + sign * 25}" cy="76" rx="1.5" ry="2.6" fill="#ffd77c"/>`;
}

function halfSvg(kind: FruitNinjaFruitKind, side: FruitNinjaHalf): string {
  const id = `${kind.slice(0, 2)}-${side}`;
  const palette = HALF_PALETTES[kind];
  const defs = `<radialGradient id="${id}-flesh" cx="${side === "left" ? "70%" : "30%"}" cy="35%" r="78%"><stop offset="0" stop-color="${palette.core}"/><stop offset=".35" stop-color="${palette.flesh}"/><stop offset="1" stop-color="${palette.fleshDark}"/></radialGradient><clipPath id="${id}-clip"><path d="${halfShape(side, 5)}"/></clipPath>`;
  const body = `<path d="${halfShape(side)}" fill="${palette.skin}"/><path d="${halfShape(side, 2.5)}" fill="${palette.rind}"/><path d="${halfShape(side, 6)}" fill="url(#${id}-flesh)"/><g clip-path="url(#${id}-clip)">${halfDetails(kind, side)}<ellipse cx="${side === "left" ? 51 : 77}" cy="39" rx="13" ry="7" fill="#fff" opacity=".17" transform="rotate(${side === "left" ? 35 : -35} ${side === "left" ? 51 : 77} 39)"/></g><path d="M64 24 L64 104" stroke="#fff8df" stroke-width="1.3" opacity=".55"/><path d="${halfShape(side)}" fill="none" stroke="#fff4d0" stroke-width="1" opacity=".28"/>`;
  return svgDocument(id, defs, body);
}

function bombSvg(): string {
  const defs = `<radialGradient id="bo-body" cx="30%" cy="24%" r="78%"><stop offset="0" stop-color="#7b8290"/><stop offset=".18" stop-color="#343943"/><stop offset=".58" stop-color="#15181e"/><stop offset="1" stop-color="#030407"/></radialGradient><linearGradient id="bo-cap" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#a1a8b4"/><stop offset=".45" stop-color="#454b55"/><stop offset="1" stop-color="#16191e"/></linearGradient><radialGradient id="bo-spark"><stop offset="0" stop-color="#fffbd7"/><stop offset=".28" stop-color="#ffe46b"/><stop offset=".62" stop-color="#ff8a22" stop-opacity=".8"/><stop offset="1" stop-color="#ff5b18" stop-opacity="0"/></radialGradient>`;
  const body = `<path d="M74 36 Q79 24 88 26 Q96 28 91 18" fill="none" stroke="#a87942" stroke-width="4.5" stroke-linecap="round"/><path d="M74 35 Q80 25 87 27" fill="none" stroke="#e1b876" stroke-width="1.2" opacity=".7"/><circle cx="59" cy="70" r="39" fill="url(#bo-body)"/><path d="M68 35 L81 42 L75 51 L62 44Z" fill="url(#bo-cap)"/><path d="M65 36 L79 43" stroke="#d7dde5" stroke-width="1.2" opacity=".55"/><ellipse cx="43" cy="51" rx="12" ry="8" fill="#e8f1ff" opacity=".2" transform="rotate(-35 43 51)"/><path d="M30 85 Q50 108 77 100" fill="none" stroke="#000" stroke-width="8" opacity=".28"/><circle cx="59" cy="70" r="39" fill="none" stroke="#8f98a6" stroke-width="1.1" opacity=".38"/><circle cx="92" cy="18" r="15" fill="url(#bo-spark)"/><path d="M92 7 L94 14 L101 11 L97 18 L104 21 L96 22 L96 30 L91 24 L85 29 L87 21 L80 17 L88 16Z" fill="#ffb52e"/><circle cx="92" cy="18" r="3.2" fill="#fffbd7"/>`;
  return svgDocument("bo", defs, body);
}

function makeCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = VIEW * SCALE;
  canvas.height = VIEW * SCALE;
  return canvas;
}

function contextFor(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  ctx.clearRect(0, 0, VIEW, VIEW);
  return ctx;
}

function fallbackBodyPath(
  ctx: CanvasRenderingContext2D,
  kind: FruitNinjaFruitKind,
): void {
  ctx.beginPath();
  if (kind === "apple") {
    ctx.moveTo(64, 37);
    ctx.bezierCurveTo(43, 22, 20, 39, 25, 66);
    ctx.bezierCurveTo(29, 94, 51, 112, 64, 105);
    ctx.bezierCurveTo(82, 112, 105, 80, 101, 54);
    ctx.bezierCurveTo(97, 29, 78, 27, 64, 37);
  } else if (kind === "lemon") {
    ctx.moveTo(18, 65);
    ctx.quadraticCurveTo(30, 58, 30, 48);
    ctx.quadraticCurveTo(43, 25, 69, 29);
    ctx.quadraticCurveTo(98, 33, 102, 55);
    ctx.lineTo(111, 64);
    ctx.lineTo(101, 72);
    ctx.quadraticCurveTo(91, 102, 60, 99);
    ctx.quadraticCurveTo(31, 96, 27, 75);
    ctx.quadraticCurveTo(25, 68, 18, 65);
  } else if (kind === "strawberry") {
    ctx.moveTo(27, 46);
    ctx.quadraticCurveTo(30, 26, 63, 39);
    ctx.quadraticCurveTo(96, 24, 101, 49);
    ctx.quadraticCurveTo(96, 81, 65, 108);
    ctx.quadraticCurveTo(31, 80, 27, 46);
  } else if (kind === "kiwi") {
    ctx.ellipse(63, 66, 38, 45, 0.24, 0, TAU);
  } else if (kind === "watermelon") {
    ctx.ellipse(63, 68, 44, 42, 0, 0, TAU);
  } else {
    ctx.arc(63, 69, 42, 0, TAU);
  }
  ctx.closePath();
}

function paintFallback(
  canvas: HTMLCanvasElement,
  kind: FruitNinjaFruitKind | "bomb",
  side?: FruitNinjaHalf,
): void {
  const ctx = contextFor(canvas);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.48)";
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 5;

  if (kind === "bomb") {
    const gradient = ctx.createRadialGradient(42, 45, 3, 60, 70, 44);
    gradient.addColorStop(0, "#7b8290");
    gradient.addColorStop(0.25, "#30353e");
    gradient.addColorStop(1, "#030407");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(59, 70, 39, 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "#b0834e";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(72, 37);
    ctx.quadraticCurveTo(84, 20, 91, 19);
    ctx.stroke();
    ctx.fillStyle = "#ffd44d";
    ctx.beginPath();
    ctx.arc(92, 18, 5, 0, TAU);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (side) {
    const palette = HALF_PALETTES[kind];
    const sign = side === "left" ? -1 : 1;
    ctx.fillStyle = palette.skin;
    ctx.beginPath();
    ctx.moveTo(64, 21);
    ctx.bezierCurveTo(64 + sign * 42, 21, 64 + sign * 42, 107, 64, 107);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = palette.rind;
    ctx.beginPath();
    ctx.moveTo(64, 25);
    ctx.bezierCurveTo(64 + sign * 35, 25, 64 + sign * 35, 103, 64, 103);
    ctx.closePath();
    ctx.fill();
    const flesh = ctx.createRadialGradient(64, 45, 2, 64, 66, 50);
    flesh.addColorStop(0, palette.core);
    flesh.addColorStop(0.45, palette.flesh);
    flesh.addColorStop(1, palette.fleshDark);
    ctx.fillStyle = flesh;
    ctx.beginPath();
    ctx.moveTo(64, 30);
    ctx.bezierCurveTo(64 + sign * 29, 30, 64 + sign * 29, 98, 64, 98);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = palette.seed;
    for (let index = 0; index < 5; index += 1) {
      const angle = (index / 5) * TAU;
      ctx.beginPath();
      ctx.ellipse(
        64 + sign * 17 + Math.cos(angle) * 7,
        64 + Math.sin(angle) * 22,
        1.8,
        3.2,
        angle,
        0,
        TAU,
      );
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  const colors: Record<FruitNinjaFruitKind, [string, string, string]> = {
    watermelon: ["#b8ec75", "#4fa746", "#0b472e"],
    orange: ["#ffe29a", "#f98b18", "#b83b08"],
    apple: ["#ffb0a5", "#e83b4a", "#81172d"],
    lemon: ["#fff9ae", "#f2d83d", "#a8750b"],
    kiwi: ["#d7b77a", "#96703e", "#3e2b18"],
    strawberry: ["#ffb0ae", "#ed4158", "#8d1535"],
  };
  const [light, middle, dark] = colors[kind];
  const gradient = ctx.createRadialGradient(42, 40, 3, 65, 70, 58);
  gradient.addColorStop(0, light);
  gradient.addColorStop(0.42, middle);
  gradient.addColorStop(1, dark);
  fallbackBodyPath(ctx, kind);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.save();
  fallbackBodyPath(ctx, kind);
  ctx.clip();
  ctx.fillStyle = "rgba(255,255,255,.22)";
  ctx.beginPath();
  ctx.ellipse(43, 43, 13, 21, 0.6, 0, TAU);
  ctx.fill();
  if (kind === "watermelon") {
    ctx.strokeStyle = "rgba(21,91,53,.85)";
    ctx.lineWidth = 6;
    for (const offset of [-24, 0, 24]) {
      ctx.beginPath();
      ctx.moveTo(63 + offset, 28);
      ctx.bezierCurveTo(45 + offset, 50, 47 + offset, 85, 63 + offset, 108);
      ctx.stroke();
    }
  } else if (kind === "strawberry") {
    ctx.fillStyle = "#ffd77c";
    for (const [x, y] of [
      [43, 54],
      [63, 52],
      [82, 55],
      [51, 72],
      [73, 73],
      [61, 90],
    ]) {
      ctx.beginPath();
      ctx.ellipse(x!, y!, 1.7, 3, 0, 0, TAU);
      ctx.fill();
    }
  } else if (kind === "orange" || kind === "lemon" || kind === "kiwi") {
    ctx.fillStyle = "rgba(70,35,5,.16)";
    for (let index = 0; index < 24; index += 1) {
      const angle = index * 2.39996;
      const radius = 7 + (index % 6) * 5;
      ctx.beginPath();
      ctx.arc(
        63 + Math.cos(angle) * radius,
        66 + Math.sin(angle) * radius,
        0.9,
        0,
        TAU,
      );
      ctx.fill();
    }
  }
  ctx.restore();
  if (kind !== "kiwi" && kind !== "lemon") {
    ctx.strokeStyle = "#754626";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(63, 36);
    ctx.quadraticCurveTo(61, 23, 68, 16);
    ctx.stroke();
    ctx.fillStyle = "#4c9a45";
    ctx.beginPath();
    ctx.ellipse(79, 22, 13, 6, -0.35, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function rasterize(
  svg: string,
  fallback: (canvas: HTMLCanvasElement) => void,
): HTMLCanvasElement {
  const canvas = makeCanvas();
  fallback(canvas);
  if (typeof Image === "undefined") return canvas;
  const image = new Image();
  image.decoding = "async";
  image.onload = () => {
    const ctx = contextFor(canvas);
    ctx.drawImage(image, 0, 0, VIEW, VIEW);
  };
  image.onerror = () => {
    // Keep the fully drawn procedural sprite if a browser rejects inline SVG.
  };
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return canvas;
}

let cached: FruitNinjaSprites | null = null;

/** Cached by identity: SVG completion replaces pixels, never the canvas object. */
export function getFruitSprites(): FruitNinjaSprites {
  if (cached) return cached;
  const fruits = Object.fromEntries(
    FRUIT_KINDS.map((kind) => [
      kind,
      {
        whole: rasterize(WHOLE_SVG[kind], (canvas) =>
          paintFallback(canvas, kind),
        ),
        left: rasterize(halfSvg(kind, "left"), (canvas) =>
          paintFallback(canvas, kind, "left"),
        ),
        right: rasterize(halfSvg(kind, "right"), (canvas) =>
          paintFallback(canvas, kind, "right"),
        ),
      },
    ]),
  ) as unknown as Record<FruitNinjaFruitKind, FruitNinjaSprite>;
  cached = {
    fruits,
    bomb: rasterize(bombSvg(), (canvas) => paintFallback(canvas, "bomb")),
  };
  return cached;
}
