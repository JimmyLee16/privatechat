// Tạo app icons PNG (không cần deps — PNG encode tay qua zlib + CRC32).
// Chạy: `node scripts/generate-icons.mjs` → ghi public/icons/*.png
//
// Design: rounded-square gradient (sky→violet, pastel cute) + padlock glyph
// dark #14121C. Supersample 4x → downscale box → anti-alias mượt.
//   - icon-192/512.png         purpose "any"      (rounded, nền trong suốt ngoài bo)
//   - icon-maskable-192/512    purpose "maskable" (full-bleed bg, glyph trong safe zone 80%)
//   - apple-touch-icon.png     180px              (full-bleed — Apple tự bo góc)

import zlib from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");

// ---- PNG encode ------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++)
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const tag = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])));
  return Buffer.concat([len, tag, data, crc]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(height * stride);
  const src = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter: none
    src.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- Vẽ icon (supersample 4x) ------------------------------------------------

const C1 = [56, 189, 248]; // sky-400
const C2 = [167, 139, 250]; // violet-400
const LOCK = [20, 18, 28]; // #14121C
const KEYHOLE = [224, 242, 254]; // sky-100

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * @param {number} size   px output
 * @param {object} opts   {maskable:boolean, opaque:boolean}
 */
function renderIcon(size, { maskable = false, opaque = false } = {}) {
  const SS = 4;
  const S = size * SS;
  const px = new Uint8Array(S * S * 4);

  const radius = maskable || opaque ? 0 : S * 0.22; // rounded corners (non-maskable)
  const safe = maskable ? 0.66 : 1.0; // glyph scale — maskable safe zone ~80%

  // lock geometry (relative to S)
  const bodyW = S * 0.44 * safe;
  const bodyH = S * 0.34 * safe;
  const bodyX = (S - bodyW) / 2;
  const bodyY = S * 0.5 - bodyH * 0.1;
  const bodyR = S * 0.07 * safe;
  const shackleCX = S * 0.5;
  const shackleCY = bodyY + S * 0.01 * safe;
  const shackleOuter = S * 0.165 * safe;
  const shackleInner = S * 0.105 * safe;
  const keyCX = S * 0.5;
  const keyCY = bodyY + bodyH * 0.42;
  const keyR = S * 0.048 * safe;
  const stemW = S * 0.05 * safe;
  const stemTop = keyCY;
  const stemBot = bodyY + bodyH * 0.8;

  const inRoundRect = (x, y, bx, by, bw, bh, r) => {
    if (x < bx || x > bx + bw || y < by || y > by + bh) return false;
    const cx = Math.max(bx + r, Math.min(x, bx + bw - r));
    const cy = Math.max(by + r, Math.min(y, by + bh - r));
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const inside =
        maskable || opaque ? true : inRoundRect(x, y, 0, 0, S, S, radius);
      if (!inside) {
        px[i + 3] = 0; // transparent
        continue;
      }
      // diagonal gradient C1 → C2
      const t = (x + y) / (2 * S);
      px[i] = lerp(C1[0], C2[0], t);
      px[i + 1] = lerp(C1[1], C2[1], t);
      px[i + 2] = lerp(C1[2], C2[2], t);
      px[i + 3] = 255;

      // shackle: ring upper half (+ đuôi chạm body)
      const dx = x - shackleCX;
      const dy = y - shackleCY;
      const d = Math.sqrt(dx * dx + dy * dy);
      const inShackle =
        d <= shackleOuter && d >= shackleInner && y <= shackleCY + S * 0.02;
      // body rounded rect
      const inBody = inRoundRect(x, y, bodyX, bodyY, bodyW, bodyH, bodyR);
      if (inShackle || inBody) {
        px[i] = LOCK[0];
        px[i + 1] = LOCK[1];
        px[i + 2] = LOCK[2];
      }

      // keyhole (circle + stem)
      const kdx = x - keyCX;
      const kdy = y - keyCY;
      const inKeyHole = kdx * kdx + kdy * kdy <= keyR * keyR;
      const inStem =
        Math.abs(kdx) <= stemW / 2 && y >= stemTop && y <= stemBot;
      if (inKeyHole || inStem) {
        px[i] = KEYHOLE[0];
        px[i + 1] = KEYHOLE[1];
        px[i + 2] = KEYHOLE[2];
      }
    }
  }

  // downscale box SS×SS → size×size
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * S + (x * SS + sx)) * 4;
          r += px[i];
          g += px[i + 1];
          b += px[i + 2];
          a += px[i + 3];
        }
      }
      const n = SS * SS;
      const o = (y * size + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = a / n;
    }
  }
  return encodePNG(size, size, out);
}

// ---- Generate ----------------------------------------------------------------

mkdirSync(OUT, { recursive: true });

const jobs = [
  ["icon-192.png", 192, {}],
  ["icon-512.png", 512, {}],
  ["icon-maskable-192.png", 192, { maskable: true }],
  ["icon-maskable-512.png", 512, { maskable: true }],
  ["apple-touch-icon.png", 180, { opaque: true }],
];

for (const [name, size, opts] of jobs) {
  const png = renderIcon(size, opts);
  writeFileSync(join(OUT, name), png);
  console.log(`✓ ${name} (${size}px, ${png.length}B)`);
}
