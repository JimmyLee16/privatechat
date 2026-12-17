// whack.ts — Đập chuột/thú solo. Legacy newWhack(seed) giữ nguyên ván 30 giây;
// truyền LevelDef để bật 5 loại mục tiêu, điểm, 3 mạng và mục tiêu từng màn.
// State JSON-serializable, lịch spawn deterministic bằng mulberry32 và mọi
// hàm cập nhật đều immutable. Thú thoát chỉ mất combo; đập bom mới mất mạng.

import type { LevelDef } from "../levels/types";
import { mulberry32 } from "../seed";

export const WHACK_DURATION = 30_000;
export const WHACK_CELLS = 9;
export const WHACK_LIVES = 3;
export const WHACK_ANIMALS = [
  "elephant",
  "giraffe",
  "hippo",
  "monkey",
  "panda",
  "parrot",
  "penguin",
  "rabbit",
] as const;

export const WHACK_TYPES = [
  "normal",
  "fast",
  "armored",
  "bomb",
  "golden",
] as const;

export const WHACK_POINTS: Readonly<Record<WhackType, number>> = {
  normal: 10,
  fast: 20,
  armored: 30,
  bomb: 0,
  golden: 50,
};

export type WhackAnimal = (typeof WHACK_ANIMALS)[number];
export type WhackType = (typeof WHACK_TYPES)[number];
export type WhackResolution = "hit" | "escaped" | null;

export interface WhackEvent {
  /** id ổn định theo thứ tự spawn — component dùng làm key để pop. */
  id: number;
  cell: number;
  animal: WhackAnimal;
  /** mốc xuất hiện, tương đối từ lúc bắt đầu (ms). */
  born: number;
  /** thời gian tồn tại (ms). */
  ttl: number;
  resolved: WhackResolution;
  /** Chỉ có ở chế độ level; event legacy không mang field bổ sung. */
  kind?: WhackType;
  hp?: number;
  maxHp?: number;
}

export interface WhackState {
  started: boolean;
  over: boolean;
  hits: number;
  /** số event đã tới born, khác với tổng lịch events.length. */
  spawns: number;
  combo: number;
  bestCombo: number;
  /** đồng hồ game (ms), trong khoảng 0..duration. */
  elapsed: number;
  /** toàn bộ lịch seeded; event chỉ hiện khi born <= elapsed. */
  events: WhackEvent[];
  level?: number;
  durationMs?: number;
  targetScore?: number;
  score?: number;
  lives?: number;
  escaped?: number;
  completed?: boolean;
}

function progressAt(elapsed: number): number {
  return Math.min(1, Math.max(0, elapsed / WHACK_DURATION));
}

function spawnIntervalAt(elapsed: number): number {
  return Math.round(900 - 450 * progressAt(elapsed));
}

function ttlAt(elapsed: number): number {
  return Math.round(1_000 - 550 * progressAt(elapsed));
}

function positiveParam(def: LevelDef, key: string, fallback: number): number {
  const value = def.params?.[key];
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

/** Parse "normal:70,fast:15,armored:10,bomb:5". Input hỏng/rỗng an toàn
 * về normal:100; trọng số không cần cộng đúng 100. */
export function parseWhackTypeWeights(
  raw: string | undefined,
): Record<WhackType, number> {
  const weights: Record<WhackType, number> = {
    normal: 0,
    fast: 0,
    armored: 0,
    bomb: 0,
    golden: 0,
  };
  if (raw) {
    for (const pair of raw.split(/[,;\n]/)) {
      const match = /^\s*([a-z]+)\s*:\s*(\d+(?:\.\d+)?)\s*$/i.exec(pair);
      if (!match) continue;
      const kind = match[1]!.toLowerCase() as WhackType;
      if (!WHACK_TYPES.includes(kind)) continue;
      weights[kind] = Number(match[2]);
    }
  }
  const total = WHACK_TYPES.reduce((sum, kind) => sum + weights[kind], 0);
  if (total <= 0) weights.normal = 100;
  return weights;
}

function pickType(
  rnd: () => number,
  weights: Readonly<Record<WhackType, number>>,
): WhackType {
  const total = WHACK_TYPES.reduce((sum, kind) => sum + weights[kind], 0);
  let roll = rnd() * total;
  for (const kind of WHACK_TYPES) {
    roll -= weights[kind];
    if (roll < 0 && weights[kind] > 0) return kind;
  }
  return "normal";
}

function ttlForType(base: number, kind: WhackType): number {
  const factor =
    kind === "fast"
      ? 0.52
      : kind === "armored"
        ? 1.35
        : kind === "golden"
          ? 0.8
          : 1;
  return Math.max(180, Math.round(base * factor));
}

function durationOf(state: WhackState): number {
  return state.durationMs ?? WHACK_DURATION;
}

/** Tạo một ván đã bắt đầu. Không có def: giữ đúng lịch và shape legacy. */
export function newWhack(seed: number, def?: LevelDef): WhackState {
  const rnd = mulberry32(seed);
  const events: WhackEvent[] = [];
  const durationMs = def
    ? Math.round(positiveParam(def, "durationSec", 30) * 1_000)
    : WHACK_DURATION;
  // spawnInterval của level được tính bằng ms (khác durationSec).
  const spawnInterval = def
    ? Math.max(80, Math.round(positiveParam(def, "spawnInterval", 800)))
    : 0;
  const upTimeMs = def
    ? Math.max(180, Math.round(positiveParam(def, "upTimeMs", 1_000)))
    : 0;
  const weights = def
    ? parseWhackTypeWeights(
        typeof def.params?.typeWeights === "string"
          ? def.params.typeWeights
          : undefined,
      )
    : null;
  let born = 0;

  while (born < durationMs) {
    const kind = weights ? pickType(rnd, weights) : undefined;
    const ttl = kind ? ttlForType(upTimeMs, kind) : ttlAt(born);
    // Không xếp hai con chưa hết TTL vào cùng một ô — tránh ảnh đè nhau và
    // làm cú tap trở nên mơ hồ. RNG vẫn hoàn toàn xác định theo seed.
    const occupied = new Set(
      events
        .filter((event) => event.born + event.ttl > born)
        .map((event) => event.cell),
    );
    const available: number[] = [];
    for (let cell = 0; cell < WHACK_CELLS; cell++) {
      if (!occupied.has(cell)) available.push(cell);
    }
    const cell = available[Math.floor(rnd() * available.length)] ?? 0;
    const animal = WHACK_ANIMALS[Math.floor(rnd() * WHACK_ANIMALS.length)]!;
    events.push({
      id: events.length,
      cell,
      animal,
      born,
      ttl,
      resolved: null,
      ...(kind
        ? {
            kind,
            hp: kind === "armored" ? 2 : 1,
            maxHp: kind === "armored" ? 2 : 1,
          }
        : {}),
    });
    born += def ? spawnInterval : spawnIntervalAt(born);
  }

  const state: WhackState = {
    started: true,
    over: false,
    hits: 0,
    spawns: 0,
    combo: 0,
    bestCombo: 0,
    elapsed: 0,
    events,
  };
  if (!def) return state;

  const requestedTarget = def.params?.targetScore;
  return {
    ...state,
    level: def.id,
    durationMs,
    targetScore:
      typeof requestedTarget === "number" &&
      Number.isFinite(requestedTarget) &&
      requestedTarget >= 0
        ? requestedTarget
        : 0,
    score: 0,
    lives: WHACK_LIVES,
    escaped: 0,
    completed: false,
  };
}

/** Tap một ô tại mốc `now` trên cùng đồng hồ với born/elapsed. Armored cần
 * hai cú: cú đầu phá mũ, cú sau ghi 30 điểm. Bomb resolve ngay và trừ 1 mạng. */
export function whackAt(
  state: WhackState,
  cell: number,
  now: number,
): WhackState {
  if (
    state.over ||
    !state.started ||
    !Number.isFinite(now) ||
    now < 0 ||
    now >= durationOf(state)
  ) {
    return state;
  }

  const target = state.events.find(
    (event) =>
      event.cell === cell &&
      event.resolved === null &&
      event.born <= now &&
      now - event.born < event.ttl,
  );
  if (!target) return { ...state, combo: 0 };

  const combo = state.combo + 1;
  if (state.durationMs === undefined || !target.kind) {
    return {
      ...state,
      hits: state.hits + 1,
      combo,
      bestCombo: Math.max(state.bestCombo, combo),
      events: state.events.map((event) =>
        event.id === target.id ? { ...event, resolved: "hit" } : event,
      ),
    };
  }

  if (target.kind === "bomb") {
    const lives = Math.max(0, (state.lives ?? WHACK_LIVES) - 1);
    return {
      ...state,
      combo: 0,
      lives,
      over: lives === 0,
      completed: false,
      events: state.events.map((event) =>
        event.id === target.id ? { ...event, resolved: "hit" } : event,
      ),
    };
  }

  if (target.kind === "armored" && (target.hp ?? 2) > 1) {
    return {
      ...state,
      hits: state.hits + 1,
      combo,
      bestCombo: Math.max(state.bestCombo, combo),
      events: state.events.map((event) =>
        event.id === target.id ? { ...event, hp: (event.hp ?? 2) - 1 } : event,
      ),
    };
  }

  return {
    ...state,
    hits: state.hits + 1,
    score: (state.score ?? 0) + WHACK_POINTS[target.kind],
    combo,
    bestCombo: Math.max(state.bestCombo, combo),
    events: state.events.map((event) =>
      event.id === target.id ? { ...event, resolved: "hit" } : event,
    ),
  };
}

/** Tiến đồng hồ tới `now`; tick lớn xử lý đủ mọi TTL bị bỏ qua. Level chỉ
 * hoàn thành khi hết giờ, còn mạng và score đạt targetScore. */
export function tickWhack(state: WhackState, now: number): WhackState {
  if (state.over || !state.started || !Number.isFinite(now)) return state;
  const duration = durationOf(state);
  const elapsed = Math.min(
    duration,
    Math.max(state.elapsed, Math.max(0, now)),
  );

  let escaped = false;
  let escapedCount = 0;
  const events = state.events.map((event) => {
    if (
      event.resolved !== null ||
      event.born > elapsed ||
      elapsed - event.born < event.ttl
    ) {
      return event;
    }
    // Tránh bom thành công không phạt combo/mạng.
    if (event.kind !== "bomb") {
      escaped = true;
      escapedCount += 1;
    }
    return { ...event, resolved: "escaped" as const };
  });
  const spawns = state.events.reduce(
    (count, event) => count + (event.born <= elapsed ? 1 : 0),
    0,
  );
  const over =
    elapsed >= duration ||
    (state.lives !== undefined && state.lives <= 0);

  const next: WhackState = {
    ...state,
    elapsed,
    spawns,
    events,
    combo: escaped ? 0 : state.combo,
    over,
  };
  if (state.durationMs === undefined) return next;

  return {
    ...next,
    escaped: (state.escaped ?? 0) + escapedCount,
    completed:
      elapsed >= duration &&
      (state.lives ?? 0) > 0 &&
      (state.score ?? 0) >= (state.targetScore ?? 0),
  };
}
