"use client";
// battleship-sea.tsx — SeaCanvas: grid biển 10×10 canvas 2D cho battleship
// (stream C5 — docs/games-polish-plan.md §4.C5, containment §2).
// (.tsx thay vì .ts như plan §4.C5: react-hooks v7 rule `refs` chặn truyền
// ref qua createElement trong .ts; JSX `ref=` là pattern chuẩn của repo —
// xem FlappyGame.tsx:142.)
//
// Module THUẦN RENDER — không biết engine/state của ván: board truyền
// `paint(ctx, i, rect)` vẽ từng ô + `onTap(i)`; hit-test pointerdown tự
// tính i = cột + 10*hàng. SeaCanvas tự vẽ khung: nền biển gradient
// #0c2d48→#071b2e (kiểu sky-950), gradient dọc nhẹ mỗi ô, sóng sin mờ trôi
// chậm, viền ô mảnh, hover crosshair khi có onTap (pointer chuột).
//
// rAF kỷ luật (plan §2.5): loop sóng chỉ chạy khi `animated` (battle) —
// mountGameCanvas tự pause khi document.hidden. Khi `animated` vừa lật
// true→false (battle kết thúc) chạy đúng 1 fade ngắn SEA_FADE_MS cho
// reveal/done rồi dừng hẳn — ngoài 2 case đó chỉ vẽ frame tĩnh khi state
// đổi (paint closure mới mỗi render) hoặc element resize.
// reducedMotion() → không sóng/ripple/fade, chỉ frame tĩnh.
// Marker không emoji (plan §2.7) — shape tự vẽ: drawShipShape (W6-A3 —
// hạm đội 5 tàu silhouette có nhận diện) / paintHitMark (cháy cam + vòng
// nổ ~350ms) / paintMissMark (chấm trắng + ripple ~400ms). Vẽ không rAF
// dùng instance 1-lần: mount → vẽ → stop ngay (contract lib/games/canvas.ts:
// stop() terminal, session sau mount mới).

import { cn } from "@/lib/utils/cn";
import {
  easeOutCubic,
  mountGameCanvas,
  reducedMotion,
  withAlpha,
  type GameCanvas,
} from "@/lib/games/canvas";
import { BS_CELLS, BS_FLEET, BS_SIZE, BS_TOTAL } from "@/lib/games/engines/battleship";
import { assetUrl, PARTICLES } from "@/lib/games/assets";
import { ParticleSystem } from "@/components/games/fx";
import {
  useCallback,
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from "react";

/** fade tàu reveal/done (ms) — board dùng chung cho tính alpha */
export const SEA_FADE_MS = 1400;
/** alpha tàu trong battle / setup */
export const SHIP_ALPHA = 0.9;
/** alpha tàu sau khi fade reveal/done xong */
export const SHIP_DIM_ALPHA = 0.35;
const HIT_RING_MS = 350;
const MISS_RIPPLE_MS = 400;

const SEA_TOP = "#0c2d48";
const SEA_BOT = "#071b2e";
const CELL_LINE = "#38bdf8"; // sky-400 — viền ô mảnh
const WAVE = "#7dd3fc"; // sky-300 — sóng + jitter ô
const CROSSHAIR = "#22d3ee"; // cyan-400

export interface SeaRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SeaCanvasProps {
  label: string;
  dim?: boolean;
  className?: string;
  onTap?: (i: number) => void;
  paint: (ctx: CanvasRenderingContext2D, i: number, rect: SeaRect) => void;
  /** sóng ambient + FX time-based chạy liên tục — chỉ truyền khi phase battle */
  animated?: boolean;
}

/** pseudo-random ổn định 0..1 — jitter ô không nhấp nháy theo frame */
function hash01(n: number): number {
  const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** path bo góc (không lệ thuộc ctx.roundRect — compat Safari cũ) */
function rrPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/** layout grid — chia sẻ giữa drawSea (vẽ) và hit-test (pointer) */
function seaLayout(w: number, h: number): {
  pad: number;
  cw: number;
  ch: number;
} {
  const pad = Math.max(4, Math.round(Math.min(w, h) * 0.02));
  return {
    pad,
    cw: (w - pad * 2) / BS_SIZE,
    ch: (h - pad * 2) / BS_SIZE,
  };
}

// ---- W6-A3: hạm đội procedural (docs/games-polish-plan.md §13 W6-A3) ----
// clusterShips gom 17 ô flat (Dexie layout / state.reveals — engine read-only,
// chỉ import) thành 5 tàu liền {cells, horiz, len, kind}; drawShipShape vẽ
// silhouette theo kind: bow nhọn phía ô neo (min cell), stern bo, highlight
// mép trên #b8c4d4, thân #94a3b8, viền #0f172a, cabin/ống khói/radar tự chế.
// Tàu dọc = khung local ngang quay +90° quanh tâm (bow lên trên). Chi tiết
// luôn nằm trong rect span của tàu (≤0.48H local) → tàu chạm nhau không lo
// chi tiết chảy sang tàu cạnh.

export type ShipKind =
  | "carrier" // len 5 — hàng không mẫu: deck dài + 2 ống khói + cao ốc/radar cuối
  | "battleship" // len 4 — thiết giáp: cabin lớn + 1 ống khói
  | "cruiser" // len 3 (con 1) — tuần dương: cabin nhỏ
  | "submarine" // len 3 (con 2) — tàu ngầm: capsule mỏng 2 đầu bo + tháp mảnh
  | "patrol"; // len 2 — cano tuần tra: thuyền nhỏ đơn giản

export interface Ship {
  /** các ô của tàu, tăng dần — cells[0] là ô neo (trái nhất / trên nhất) */
  cells: number[];
  /** true = nằm ngang (cột tăng), false = dọc (hàng tăng) */
  horiz: boolean;
  len: number;
  kind: ShipKind;
}

/** Chạy ngang từ ô `c` — dừng khi hết hàng hoặc hết ô trong layout. */
function horizRun(set: Set<number>, c: number): number[] {
  const out = [c];
  for (let x = c + 1; x % BS_SIZE !== 0 && set.has(x); x++) out.push(x);
  return out;
}

/** Chạy dọc từ ô `c` — dừng khi hết bàn hoặc hết ô trong layout. */
function vertRun(set: Set<number>, c: number): number[] {
  const out = [c];
  for (let y = c + BS_SIZE; y < BS_CELLS && set.has(y); y += BS_SIZE)
    out.push(y);
  return out;
}

/**
 * Hiếm (tàu chạm nhau): run greedy dính 2 tàu liền → exhaustive chia 17 ô
 * thành đúng [5,4,3,3,2]. Đi theo ô neo nhỏ nhất chưa dùng, thử tàu dài
 * trước — với layout hợp lệ luôn tìm được ít nhất 1 cách chia (chính cách
 * chia đúng của engine), backtrack nếu ngõ cụt.
 */
function solveFleet(
  cells: number[],
  set: Set<number>,
): { cells: number[]; horiz: boolean }[] | null {
  const taken = new Set<number>();
  const left = [...BS_FLEET].sort((a, b) => b - a);
  const out: { cells: number[]; horiz: boolean }[] = [];
  const dfs = (): boolean => {
    const anchor = cells.find((c) => !taken.has(c));
    if (anchor === undefined) return left.length === 0;
    for (const len of [...new Set(left)].sort((a, b) => b - a)) {
      for (const horiz of [true, false]) {
        const col = anchor % BS_SIZE;
        const row = Math.floor(anchor / BS_SIZE);
        if (horiz ? col + len > BS_SIZE : row + len > BS_SIZE) continue;
        const run = Array.from(
          { length: len },
          (_, k) => anchor + (horiz ? k : k * BS_SIZE),
        );
        if (run.some((c) => !set.has(c) || taken.has(c))) continue;
        for (const c of run) taken.add(c);
        left.splice(left.indexOf(len), 1);
        out.push({ cells: run, horiz });
        if (dfs()) return true;
        out.pop();
        left.push(len);
        left.sort((a, b) => b - a);
        for (const c of run) taken.delete(c);
      }
    }
    return false;
  };
  return dfs() ? out : null;
}

/**
 * Gom 17 ô flat thành hạm đội 5 tàu. Nhanh: ô tăng dần, nhóm run liên tiếp
 * cùng hàng/cột (run dài hơn thắng, hòa thì ngang) → đúng khi tàu không
 * chạm nhau. Quận đếm lens ≠ [5,4,3,3,2] → exhaustive solveFleet. THUẦN —
 * render only, không đụng commit/reveal của engine.
 */
export function clusterShips(layout: number[]): Ship[] {
  const cells = [...new Set(layout)]
    .filter((c) => Number.isInteger(c) && c >= 0 && c < BS_CELLS)
    .sort((a, b) => a - b);
  const set = new Set(cells);

  const visited = new Set<number>();
  const raw: { cells: number[]; horiz: boolean }[] = [];
  for (const c of cells) {
    if (visited.has(c)) continue;
    const h = horizRun(set, c);
    const v = vertRun(set, c);
    const horiz = h.length >= 2 && h.length >= v.length;
    const run = horiz ? h : v;
    for (const x of run) visited.add(x);
    raw.push({ cells: run, horiz });
  }

  const lens = raw.map((s) => s.cells.length).sort((a, b) => a - b);
  const fleet = [...BS_FLEET].sort((a, b) => a - b);
  const ok =
    cells.length === BS_TOTAL &&
    lens.length === fleet.length &&
    lens.every((l, k) => l === fleet[k]);
  let ships = raw;
  if (!ok && cells.length === BS_TOTAL) ships = solveFleet(cells, set) ?? raw;

  let seen3 = 0;
  return ships.map(({ cells: cs, horiz }) => {
    const len = cs.length;
    let kind: ShipKind;
    if (len === 5) kind = "carrier";
    else if (len === 4) kind = "battleship";
    else if (len === 3) kind = ++seen3 === 1 ? "cruiser" : "submarine";
    else kind = "patrol";
    return { cells: cs, horiz, len, kind };
  });
}

/** mode vẽ tàu: setup sáng rõ · battle mờ nhẹ dưới đạn · sinking chìm mờ */
export type ShipMode = "setup" | "battle" | "sinking";

/** alpha tàu mình trong battle — mờ nhẹ dưới đạn nhưng vẫn thấy rõ */
export const SHIP_BATTLE_ALPHA = 0.66;

const HULL = "#94a3b8";
const HULL_HI = "#b8c4d4"; // highlight mép trên
const HULL_LO = "#7c8aa3";
const SHIP_LINE = "#0f172a"; // viền tối
const CABIN = "#64748b";
const DECK_HI = "#cbd5e1";
const STACK = "#3f4d63";

/**
 * Vẽ 1 tàu liền trên rect Ô NEO (cells[0] — trái nhất nếu ngang, trên nhất
 * nếu dọc; board gọi khi paint tới đúng ô neo). mode "setup" = SHIP_ALPHA,
 * "battle" = SHIP_BATTLE_ALPHA; "sinking" nhận `alpha` từ fade shipAlpha
 * sẵn có của C5 (0.9→0.35) và tự suy progress để chìm nhẹ vài px xuống.
 */
export function drawShipShape(
  ctx: CanvasRenderingContext2D,
  ship: Ship,
  cellRect: SeaRect,
  mode: ShipMode,
  alpha?: number,
  sunk = false,
): void {
  const a = alpha ?? (mode === "battle" ? SHIP_BATTLE_ALPHA : SHIP_ALPHA);
  const w = ship.horiz ? cellRect.w * ship.len : cellRect.w;
  const h = ship.horiz ? cellRect.h : cellRect.h * ship.len;
  const fade =
    mode === "sinking"
      ? Math.max(
          0,
          Math.min(1, (SHIP_ALPHA - a) / (SHIP_ALPHA - SHIP_DIM_ALPHA)),
        )
      : 0;
  ctx.save();
  ctx.translate(
    cellRect.x + w / 2,
    cellRect.y + h / 2 + fade * Math.min(w, h) * 0.14,
  );
  if (!ship.horiz) ctx.rotate(Math.PI / 2);
  drawShipLocal(ctx, ship.kind, ship.horiz ? w : h, ship.horiz ? h : w, a, sunk);
  ctx.restore();
}

/** thân tàu: mũi nhọn (bow trái) + đuôi bo phải — path chưa fill/stroke. */
function hullPath(
  ctx: CanvasRenderingContext2D,
  xa: number,
  xb: number,
  hw: number,
  bow: number,
  stern: number,
): void {
  ctx.beginPath();
  ctx.moveTo(xa + bow, -hw);
  ctx.lineTo(xa, 0);
  ctx.lineTo(xa + bow, hw);
  ctx.lineTo(xb - stern, hw);
  ctx.quadraticCurveTo(xb, hw, xb, 0);
  ctx.quadraticCurveTo(xb, -hw, xb - stern, -hw);
  ctx.closePath();
}

/** fill gradient thân (trên sáng → dưới tối) + viền + line mép trên. */
function paintHull(
  ctx: CanvasRenderingContext2D,
  xTop0: number,
  xTop1: number,
  hw: number,
  a: number,
  sunk: boolean,
): void {
  const g = ctx.createLinearGradient(0, -hw, 0, hw);
  g.addColorStop(0, withAlpha("#f1f5f9", a));
  g.addColorStop(0.18, withAlpha(HULL_HI, a));
  g.addColorStop(0.43, withAlpha(HULL, a));
  g.addColorStop(0.64, withAlpha("#526176", a));
  g.addColorStop(0.82, withAlpha("#a8b5c6", a));
  g.addColorStop(1, withAlpha(HULL_LO, a));
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = withAlpha(sunk ? "#ef4444" : SHIP_LINE, Math.min(1, a * 1.25));
  ctx.lineWidth = Math.max(sunk ? 2 : 1, hw * (sunk ? 0.24 : 0.16));
  if (sunk) {
    ctx.shadowColor = "rgba(239,68,68,.85)";
    ctx.shadowBlur = 8;
  }
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = withAlpha(HULL_HI, a * 0.9);
  ctx.lineWidth = Math.max(1, hw * 0.1);
  ctx.beginPath();
  ctx.moveTo(xTop0, -hw * 0.7);
  ctx.lineTo(xTop1, -hw * 0.7);
  ctx.stroke();

  // Đường boong kim loại + đinh tán: chi tiết nhỏ nhưng đọc rõ cả trên mobile.
  ctx.strokeStyle = withAlpha("#e2e8f0", a * 0.42);
  ctx.lineWidth = Math.max(0.6, hw * 0.055);
  ctx.beginPath();
  ctx.moveTo(xTop0, hw * 0.42);
  ctx.lineTo(xTop1, hw * 0.42);
  ctx.stroke();
  const rivets = Math.max(2, Math.min(7, Math.floor((xTop1 - xTop0) / Math.max(8, hw))));
  ctx.fillStyle = withAlpha("#f8fafc", a * 0.62);
  for (let i = 0; i < rivets; i++) {
    const x = xTop0 + ((i + 0.5) * (xTop1 - xTop0)) / rivets;
    ctx.beginPath();
    ctx.arc(x, hw * 0.42, Math.max(0.55, hw * 0.045), 0, Math.PI * 2);
    ctx.fill();
  }
}

/** fill + viền mảnh cho cabin/ống khói/radar/deck — path đã build. */
function paintBox(
  ctx: CanvasRenderingContext2D,
  a: number,
  color: string,
  H: number,
): void {
  ctx.fillStyle = withAlpha(color, a);
  ctx.fill();
  ctx.strokeStyle = withAlpha(SHIP_LINE, a * 0.85);
  ctx.lineWidth = Math.max(1, H * 0.035);
  ctx.stroke();
}

/** vẽ tàu trong khung local: tâm (0,0), dài L theo x, cao H, bow tại −L/2. */
function drawShipLocal(
  ctx: CanvasRenderingContext2D,
  kind: ShipKind,
  L: number,
  H: number,
  a: number,
  sunk: boolean,
): void {
  const x0 = -L / 2;
  const x1 = L / 2;

  if (kind === "submarine") {
    // capsule mỏng hai đầu bo + tháp mảnh nhỏ — khác hẳn tuần dương len 3
    const hw = H * 0.2;
    ctx.beginPath();
    ctx.moveTo(x0 + hw, -hw);
    ctx.lineTo(x1 - hw, -hw);
    ctx.arc(x1 - hw, 0, hw, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(x0 + hw, hw);
    ctx.arc(x0 + hw, 0, hw, Math.PI / 2, Math.PI * 1.5);
    ctx.closePath();
    paintHull(ctx, x0 + hw, x1 - hw, hw, a, sunk);
    rrPath(ctx, -H * 0.15, -H * 0.38, H * 0.3, H * 0.28, H * 0.06);
    paintBox(ctx, a, CABIN, H);
    return;
  }

  if (kind === "patrol") {
    // thuyền nhỏ: thân ngắn hơn ô span, mũi nhọn, 1 cabin nhỏ
    const hw = H * 0.22;
    const xa = x0 + H * 0.08;
    const xb = x1 - H * 0.08;
    const b = Math.min(H * 0.5, L * 0.24);
    hullPath(ctx, xa, xb, hw, b, H * 0.2);
    paintHull(ctx, xa + b, xb - H * 0.2, hw, a, sunk);
    rrPath(ctx, -H * 0.2, -H * 0.32, H * 0.4, H * 0.24, H * 0.06);
    paintBox(ctx, a, CABIN, H);
    return;
  }

  const hw = H * 0.3;
  const b = Math.min(H * 0.72, L * 0.2);
  const st = H * 0.26;
  hullPath(ctx, x0, x1, hw, b, st);
  paintHull(ctx, x0 + b, x1 - st, hw, a, sunk);

  if (kind === "carrier") {
    // deck dài nhạt + 2 ống khói giữa tàu + cao ốc lái & radar thanh cuối
    const dx = x0 + b + H * 0.04;
    rrPath(ctx, dx, -H * 0.16, x1 - H * 0.95 - dx, H * 0.32, H * 0.06);
    paintBox(ctx, a * 0.55, DECK_HI, H);
    for (const sx of [-0.38, 0.1]) {
      rrPath(ctx, H * sx - H * 0.1, -H * 0.38, H * 0.2, H * 0.24, H * 0.05);
      paintBox(ctx, a, STACK, H);
    }
    rrPath(ctx, x1 - H * 0.84, -H * 0.42, H * 0.5, H * 0.26, H * 0.07);
    paintBox(ctx, a, CABIN, H);
    rrPath(ctx, x1 - H * 0.7, -H * 0.47, H * 0.3, H * 0.05, H * 0.02);
    paintBox(ctx, a, DECK_HI, H);
  } else if (kind === "battleship") {
    // cabin lớn giữa tàu + 1 ống khói sau cabin
    rrPath(ctx, -H * 0.55, -H * 0.48, H * 0.85, H * 0.3, H * 0.08);
    paintBox(ctx, a, CABIN, H);
    rrPath(ctx, H * 0.42, -H * 0.42, H * 0.22, H * 0.26, H * 0.05);
    paintBox(ctx, a, STACK, H);
  } else {
    // tuần dương: chỉ 1 cabin nhỏ, không ống khói
    rrPath(ctx, -H * 0.36, -H * 0.46, H * 0.62, H * 0.26, H * 0.07);
    paintBox(ctx, a, CABIN, H);
  }
}

interface SeaParticles {
  system: ParticleSystem;
  hitAges: Map<number, number>;
}

/** Pool theo canvas context — WeakMap tự giải phóng khi canvas unmount. */
const seaParticles = new WeakMap<CanvasRenderingContext2D, SeaParticles>();

function particlesFor(ctx: CanvasRenderingContext2D): SeaParticles {
  let fx = seaParticles.get(ctx);
  if (!fx) {
    fx = { system: new ParticleSystem(), hitAges: new Map() };
    seaParticles.set(ctx, fx);
  }
  return fx;
}

/** trúng — ParticleSystem + vòng nổ; ngọn lửa procedural mờ dần. */
export function paintHitMark(
  ctx: CanvasRenderingContext2D,
  r: SeaRect,
  age: number | null,
  markKey = 0,
): void {
  const m = Math.min(r.w, r.h);
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const p = m * 0.12;
  rrPath(ctx, r.x + p, r.y + p, r.w - p * 2, r.h - p * 2, m * 0.16);
  ctx.fillStyle = withAlpha("#c2410c", 0.68);
  ctx.fill();
  ctx.strokeStyle = withAlpha("#fb923c", 0.7);
  ctx.lineWidth = Math.max(1, m * 0.045);
  ctx.stroke();
  ctx.fillStyle = withAlpha("#fdba74", 0.85);
  ctx.beginPath();
  ctx.arc(cx, cy, m * 0.11, 0, Math.PI * 2);
  ctx.fill();

  if (age !== null && age >= 0) {
    const fx = particlesFor(ctx);
    if (!fx.hitAges.has(markKey) && age < 250) {
      fx.hitAges.set(markKey, age);
      fx.system.burst(cx, cy, {
        count: 26,
        speed: Math.max(90, m * 4.4),
        life: 0.62,
        size: Math.max(3, m * 0.11),
        gravity: 90,
        drag: 0.94,
        color: ["#fff7ed", "#fdba74", "#f97316", "#ef4444"],
        texture: ParticleSystem.loadTexture(assetUrl(PARTICLES.flame)),
      });
    }
    if (age < HIT_RING_MS) {
      const k = easeOutCubic(age / HIT_RING_MS);
      ctx.strokeStyle = withAlpha("#fb923c", 0.95 * (1 - k));
      ctx.lineWidth = 2 + k * 3;
      ctx.beginPath();
      ctx.arc(cx, cy, m * (0.18 + 0.55 * k), 0, Math.PI * 2);
      ctx.stroke();
    }
    if (age < 900) {
      const fade = 1 - easeOutCubic(age / 900);
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(cx, cy - m * 0.04);
      ctx.fillStyle = "#f97316";
      ctx.beginPath();
      ctx.moveTo(0, -m * 0.28);
      ctx.bezierCurveTo(m * 0.2, -m * 0.08, m * 0.22, m * 0.1, 0, m * 0.24);
      ctx.bezierCurveTo(-m * 0.24, m * 0.08, -m * 0.14, -m * 0.1, 0, -m * 0.28);
      ctx.fill();
      ctx.fillStyle = "#fde68a";
      ctx.beginPath();
      ctx.moveTo(0, -m * 0.08);
      ctx.quadraticCurveTo(m * 0.1, m * 0.08, 0, m * 0.16);
      ctx.quadraticCurveTo(-m * 0.1, m * 0.08, 0, -m * 0.08);
      ctx.fill();
      ctx.restore();
    }
  }
}

/** trượt — chấm trắng + hai vòng nước và tia bắn nhỏ. */
export function paintMissMark(
  ctx: CanvasRenderingContext2D,
  r: SeaRect,
  age: number | null,
): void {
  const m = Math.min(r.w, r.h);
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  ctx.fillStyle = withAlpha("#e0f2fe", 0.85);
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(1.2, m * 0.1), 0, Math.PI * 2);
  ctx.fill();
  if (age !== null && age >= 0 && age < MISS_RIPPLE_MS) {
    const k = easeOutCubic(age / MISS_RIPPLE_MS);
    for (const offset of [0, 0.22]) {
      const ring = Math.max(0, k - offset);
      ctx.strokeStyle = withAlpha("#7dd3fc", 0.72 * (1 - k) * (offset ? 0.6 : 1));
      ctx.lineWidth = offset ? 1 : 1.8;
      ctx.beginPath();
      ctx.arc(cx, cy, m * (0.12 + 0.58 * ring), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = withAlpha("#bae6fd", 0.75 * (1 - k));
    ctx.lineWidth = 1.3;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const r0 = m * (0.16 + k * 0.2);
      const r1 = r0 + m * 0.12 * (1 - k);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }
  }
}

interface SeaFrame {
  now: number;
  dt: number;
  waves: boolean;
  hover: number;
  paint: SeaCanvasProps["paint"];
  onTap?: (i: number) => void;
}

/** vẽ 1 frame trọn vẹn: biển → jitter ô → sóng → viền → crosshair → paint. */
function drawSea(gc: GameCanvas, f: SeaFrame): void {
  const { w, h } = gc.resize();
  const ctx = gc.ctx;
  if (w <= 1 || h <= 1) return;
  const { pad, cw, ch } = seaLayout(w, h);
  const gw = w - pad * 2;
  const gh = h - pad * 2;

  ctx.clearRect(0, 0, w, h);
  const drift = f.waves ? Math.sin(f.now * 0.00035) * h * 0.1 : 0;
  const sea = ctx.createLinearGradient(w * 0.12, -h * 0.15 + drift, w * 0.88, h + drift);
  sea.addColorStop(0, "#155276");
  sea.addColorStop(0.38, SEA_TOP);
  sea.addColorStop(0.72, "#092a45");
  sea.addColorStop(1, SEA_BOT);
  ctx.fillStyle = sea;
  ctx.fillRect(0, 0, w, h);

  // "shader giả": mỗi ô gradient dọc nhẹ (1 gradient mỗi hàng — alpha jitter
  // ổn định theo ô qua hash01, không nhấp nháy theo frame)
  for (let row = 0; row < BS_SIZE; row++) {
    const y = pad + row * ch;
    const g = ctx.createLinearGradient(0, y, 0, y + ch);
    g.addColorStop(0, withAlpha(WAVE, 0.07));
    g.addColorStop(1, withAlpha(WAVE, 0));
    ctx.fillStyle = g;
    for (let col = 0; col < BS_SIZE; col++) {
      ctx.globalAlpha = 0.5 + hash01(row * BS_SIZE + col);
      ctx.fillRect(pad + col * cw, y, cw + 0.5, ch + 0.5);
    }
    ctx.globalAlpha = 1;
  }

  // sóng sin mờ trôi chậm — chỉ khi animated (battle), clip trong grid
  if (f.waves) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad, pad, gw, gh);
    ctx.clip();
    ctx.lineWidth = 1.2;
    const t = f.now * 0.0005;
    for (let k = 0; k < 8; k++) {
      const baseY = pad + ((k + 0.5) * gh) / 8;
      ctx.strokeStyle = withAlpha(WAVE, 0.05 + 0.04 * hash01(k * 31 + 7));
      ctx.beginPath();
      for (let x = 0; x <= gw; x += 6) {
        const y =
          baseY +
          Math.sin((x / gw) * Math.PI * 2.2 + t + k * 1.9) * ch * 0.22;
        if (x === 0) ctx.moveTo(pad + x, y);
        else ctx.lineTo(pad + x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Bọt sóng mềm ở hai mép lưới; pha trôi cùng nước, tắt chuyển động vẫn
  // giữ một lớp foam tĩnh rất nhạt để bàn không bị phẳng.
  ctx.save();
  ctx.beginPath();
  ctx.rect(pad, pad, gw, gh);
  ctx.clip();
  const foamPhase = f.waves ? f.now * 0.0007 : 0;
  for (const edge of [0, 1]) {
    const baseY = edge === 0 ? pad + ch * 0.1 : pad + gh - ch * 0.1;
    ctx.strokeStyle = withAlpha("#dff8ff", f.waves ? 0.2 : 0.09);
    ctx.lineWidth = Math.max(0.8, ch * 0.045);
    for (let x = -cw; x < gw + cw; x += cw * 0.72) {
      const px = pad + x + Math.sin(foamPhase + x * 0.03) * cw * 0.16;
      ctx.beginPath();
      ctx.arc(px, baseY, cw * 0.2, Math.PI * 0.08, Math.PI * 0.92);
      ctx.stroke();
    }
  }
  ctx.restore();

  // viền ô mảnh (đường trong, khung ngoài do CSS border của canvas giữ)
  ctx.strokeStyle = withAlpha(CELL_LINE, 0.12);
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let c = 1; c < BS_SIZE; c++) {
    const x = pad + c * cw;
    ctx.moveTo(x, pad);
    ctx.lineTo(x, pad + gh);
  }
  for (let row = 1; row < BS_SIZE; row++) {
    const y = pad + row * ch;
    ctx.moveTo(pad, y);
    ctx.lineTo(pad + gw, y);
  }
  ctx.stroke();

  // hover crosshair — chỉ khi có onTap (đến lượt bắn), pointer chuột
  if (f.onTap && f.hover >= 0 && f.hover < BS_CELLS) {
    const hr = Math.floor(f.hover / BS_SIZE);
    const hc = f.hover % BS_SIZE;
    const x = pad + hc * cw;
    const y = pad + hr * ch;
    ctx.fillStyle = withAlpha(CROSSHAIR, 0.06);
    ctx.fillRect(pad, y, gw, ch);
    ctx.fillRect(x, pad, cw, gh);
    ctx.fillStyle = withAlpha(CROSSHAIR, 0.16);
    ctx.fillRect(x, y, cw, ch);
    ctx.strokeStyle = withAlpha(CROSSHAIR, 0.55);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 0.75, y + 0.75, cw - 1.5, ch - 1.5);
  }

  // nội dung ô (tàu/đạn/reveal overlay) — callback từ board
  const rect: SeaRect = { x: 0, y: 0, w: cw, h: ch };
  for (let row = 0; row < BS_SIZE; row++) {
    rect.y = pad + row * ch;
    for (let col = 0; col < BS_SIZE; col++) {
      rect.x = pad + col * cw;
      f.paint(ctx, row * BS_SIZE + col, rect);
    }
  }

  const fx = seaParticles.get(ctx);
  if (fx) {
    fx.system.update(f.dt);
    fx.system.render(ctx);
  }
}

export function SeaCanvas({
  label,
  dim,
  className,
  onTap,
  paint,
  animated = false,
}: SeaCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const gcRef = useRef<GameCanvas | null>(null);
  const liveRef = useRef({ paint, onTap });
  const hoverRef = useRef(-1);
  const loopRef = useRef(false); // rAF sóng (battle) đang chạy
  const burstRef = useRef(false); // rAF fade (battle vừa kết thúc) đang chạy
  const wasAnimatedRef = useRef(false); // animated ở effect chạy trước

  const killSession = useCallback(() => {
    gcRef.current?.stop();
    gcRef.current = null;
  }, []);

  /** frame tĩnh — mount instance 1-lần, vẽ xong stop ngay (không rAF). */
  const repaint = useCallback(() => {
    if (loopRef.current || burstRef.current) return;
    const el = canvasRef.current;
    if (!el) return;
    const gc = mountGameCanvas(el);
    drawSea(gc, {
      now: performance.now(),
      dt: 0,
      waves: false,
      hover: hoverRef.current,
      paint: liveRef.current.paint,
      onTap: liveRef.current.onTap,
    });
    gc.stop();
  }, []);

  // 1) props mới nhất cho draw closure — loop không restart mỗi render
  useEffect(() => {
    liveRef.current = { paint, onTap };
  });

  // 2) frame tĩnh mỗi khi state đổi (board render → paint closure mới)
  useEffect(() => {
    repaint();
  });

  // 3) loop sóng — chỉ khi animated (battle) && !reducedMotion.
  //    Instance là của session; cleanup stop (terminal) → session sau
  //    mount instance mới theo contract lib/games/canvas.ts.
  useEffect(() => {
    if (!animated || reducedMotion()) return;
    const el = canvasRef.current;
    if (!el) return;
    killSession();
    const gc = mountGameCanvas(el);
    gcRef.current = gc;
    loopRef.current = true;
    gc.start((dt, now) => {
      const g = gcRef.current;
      if (!g) return;
      drawSea(g, {
        now,
        dt,
        waves: true,
        hover: hoverRef.current,
        paint: liveRef.current.paint,
        onTap: liveRef.current.onTap,
      });
    });
    return () => {
      loopRef.current = false;
      killSession();
    };
  }, [animated, killSession]);

  // 4) battle vừa kết thúc (animated lật true→false) → fade ngắn đúng
  //    SEA_FADE_MS rồi dừng hẳn — không loop vô hạn ngoài battle
  useEffect(() => {
    const was = wasAnimatedRef.current;
    wasAnimatedRef.current = animated;
    if (!was || animated || reducedMotion()) return;
    const el = canvasRef.current;
    if (!el) return;
    killSession();
    const gc = mountGameCanvas(el);
    gcRef.current = gc;
    burstRef.current = true;
    gc.start((dt, now) => {
      const g = gcRef.current;
      if (!g) return;
      drawSea(g, {
        now,
        dt,
        waves: false,
        hover: hoverRef.current,
        paint: liveRef.current.paint,
        onTap: liveRef.current.onTap,
      });
    });
    const t = window.setTimeout(() => {
      burstRef.current = false;
      killSession();
    }, SEA_FADE_MS + 80);
    return () => {
      window.clearTimeout(t);
      burstRef.current = false;
      killSession();
    };
  }, [animated, killSession]);

  // 5) resize (xoay màn, tab mobile hiện lại) → vẽ lại frame tĩnh
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => repaint());
    ro.observe(el);
    return () => ro.disconnect();
  }, [repaint]);

  /** hit-test: i = cột + 10*hàng (đồng bộ geometry với drawSea). */
  const cellAt = (clientX: number, clientY: number): number => {
    const el = canvasRef.current;
    if (!el) return -1;
    const rect = el.getBoundingClientRect();
    // gBCR gồm border (1px mỗi bên) — trừ về content box như khi vẽ
    const bw = (rect.width - el.clientWidth) / 2;
    const bh = (rect.height - el.clientHeight) / 2;
    const { pad, cw, ch } = seaLayout(el.clientWidth, el.clientHeight);
    const c = Math.floor((clientX - rect.left - bw - pad) / cw);
    const r = Math.floor((clientY - rect.top - bh - pad) / ch);
    if (c < 0 || c >= BS_SIZE || r < 0 || r >= BS_SIZE) return -1;
    return r * BS_SIZE + c;
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const tap = liveRef.current.onTap;
    if (!tap) return;
    const i = cellAt(e.clientX, e.clientY);
    if (i >= 0) tap(i);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!liveRef.current.onTap || e.pointerType !== "mouse") return;
    const i = cellAt(e.clientX, e.clientY);
    if (i === hoverRef.current) return;
    hoverRef.current = i;
    repaint();
  };

  const onPointerLeave = () => {
    if (hoverRef.current === -1) return;
    hoverRef.current = -1;
    repaint();
  };

  return (
    <div className={cn("min-w-0 flex-1", dim && "opacity-85", className)}>
      <div className="mb-1.5 text-center text-[12px] font-extrabold tracking-wide text-sky-200/80">
        {label}
      </div>
      <canvas
        ref={canvasRef}
        className={cn(
          "block aspect-square w-full touch-manipulation rounded-2xl border border-cyan-300/25 bg-sky-950/50 shadow-[inset_0_0_28px_rgba(34,211,238,.1),0_12px_30px_rgba(0,0,0,.25)]",
          onTap && "min-w-[460px] cursor-crosshair md:min-w-0",
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
      />
    </div>
  );
}
