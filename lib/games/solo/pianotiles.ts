// pianotiles.ts — Đàn nhạc 4 lane: nốt rơi theo nhịp, tap đúng cửa sổ ±150ms.
// Pure logic, immutable và JSON-serializable. Timestamps are relative ms from
// the start; `now` of tick/tap shares one clock with `elapsed`.
// Không truyền chart giữ nguyên chế độ endless cũ. Chart có nốt thật, đếm
// perfect/good/miss và kết thúc sau khi toàn bộ nốt đã được hit hoặc bỏ lỡ.

import { mulberry32 } from "../seed";

export const PIANO_LANES = 4;
export const PIANO_TICK_MS = 450;
export const PIANO_HIT_WINDOW_MS = 150;
export const PIANO_PERFECT_WINDOW_MS = 60;
/** Khoảng nhìn trước để canvas có nốt rơi từ trần xuống vạch. */
export const PIANO_LEAD_MS = 1_800;
export const PIANO_INITIAL_SCHEDULE_MS = 90_000;

export type PianoHitQuality = "perfect" | "good";

export interface PianoNote {
  id: number;
  lane: number;
  tickAt: number;
  hit: boolean;
  /** Chỉ có ở chart: tên nốt, tần số và cờ bỏ lỡ (không phá state cũ). */
  pitch?: string;
  frequency?: number;
  missed?: boolean;
}

export interface PianoChartOptions {
  title?: string;
  /** Ví dụ: "C4 D4 E4 G4" hoặc mảng các token tương đương. */
  notes: string | readonly string[];
  bpm?: number;
  /** Hệ số tốc độ chơi/scroll; 1 là đúng BPM của chart. */
  speed?: number;
}

export interface PianoChartState {
  title?: string;
  bpm: number;
  speed: number;
  beatMs: number;
  leadMs: number;
  total: number;
}

export interface PianoTilesState {
  seed: number;
  notes: PianoNote[];
  score: number;
  combo: number;
  bestCombo: number;
  over: boolean;
  started: boolean;
  /** Đồng hồ game hiện tại (ms), không phải performance.now tuyệt đối. */
  elapsed: number;
  /** Optional để các state literal theo contract cũ vẫn type-check. */
  perfect?: number;
  good?: number;
  misses?: number;
  completed?: boolean;
  chart?: PianoChartState;
}

export interface PianoTapResult {
  state: PianoTilesState;
  /** true chỉ khi một nốt trong cửa sổ nhịp được ghi nhận. */
  hit: boolean;
  note?: PianoNote;
  quality?: PianoHitQuality;
}

const BASE_PITCH: Readonly<Record<string, number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

function parsePitch(name: string): { pitchClass: number; midi: number } {
  const match = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(name.trim());
  if (!match) throw new Error(`Nốt piano không hợp lệ: ${name}`);
  const letter = match[1]!.toUpperCase();
  const accidental = match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0;
  const octave = Number(match[3]);
  const pitchClass = (BASE_PITCH[letter]! + accidental + 12) % 12;
  const midi = (octave + 1) * 12 + pitchClass;
  if (!Number.isInteger(octave) || midi < 0 || midi > 127) {
    throw new Error(`Quãng tám nốt piano không hợp lệ: ${name}`);
  }
  return { pitchClass, midi };
}

/** Lane deterministic = pitch class % 4 (C=0 … B=11), không phụ thuộc seed. */
export function pianoLaneForNote(name: string): number {
  return parsePitch(name).pitchClass % PIANO_LANES;
}

/** Twelve-tone equal temperament, A4 = 440Hz. */
export function pianoNoteFrequency(name: string): number {
  return 440 * 2 ** ((parsePitch(name).midi - 69) / 12);
}

function positive(value: number | undefined, fallback: number, label: string): number {
  const resolved = value ?? fallback;
  if (!Number.isFinite(resolved) || resolved <= 0) {
    throw new Error(`${label} chart phải là số dương`);
  }
  return resolved;
}

function chartTokens(notes: string | readonly string[]): string[] {
  const tokens = typeof notes === "string" ? notes.trim().split(/\s+/) : [...notes];
  const clean = tokens.map((note) => note.trim()).filter(Boolean);
  if (clean.length === 0) throw new Error("Chart piano cần ít nhất một nốt");
  return clean;
}

function makeChart(options: PianoChartOptions): {
  state: PianoChartState;
  notes: PianoNote[];
} {
  const tokens = chartTokens(options.notes);
  const bpm = positive(options.bpm, 100, "BPM");
  const speed = positive(options.speed, 1, "Speed");
  const beatMs = 60_000 / (bpm * speed);
  const state: PianoChartState = {
    ...(options.title ? { title: options.title } : {}),
    bpm,
    speed,
    beatMs,
    leadMs: PIANO_LEAD_MS / speed,
    total: tokens.length,
  };
  const notes = tokens.map((pitch, id) => {
    // Parse cả hai helper để chart sai nốt bị từ chối ngay khi tạo state.
    pianoNoteFrequency(pitch);
    return {
      id,
      lane: pianoLaneForNote(pitch),
      tickAt: (id + 2) * beatMs,
      hit: false,
      pitch,
      frequency: pianoNoteFrequency(pitch),
      missed: false,
    };
  });
  return { state, notes };
}

/** Mỗi id derive độc lập để có thể nối lịch mà vẫn giữ state JSON thuần. */
function makeNote(seed: number, id: number): PianoNote {
  const rnd = mulberry32((seed ^ Math.imul(id + 1, 0x9e3779b9)) >>> 0);
  return {
    id,
    lane: Math.floor(rnd() * PIANO_LANES),
    // Chờ 2 tick đầu để nhìn thấy nốt trước khi phải tap.
    tickAt: (id + 2) * PIANO_TICK_MS,
    hit: false,
  };
}

function initialNotes(seed: number): PianoNote[] {
  const notes: PianoNote[] = [];
  for (let id = 0; ; id++) {
    const note = makeNote(seed, id);
    if (note.tickAt > PIANO_INITIAL_SCHEDULE_MS) break;
    notes.push(note);
  }
  return notes;
}

/** Nối lịch phía trước `now`; chart có độ dài cố định nên không nối thêm. */
function withSchedule(state: PianoTilesState, now: number): PianoTilesState {
  if (state.chart || !Number.isFinite(now)) return state;
  const until = Math.max(0, now) + PIANO_LEAD_MS;
  const last = state.notes[state.notes.length - 1];
  let nextId = last ? last.id + 1 : 0;
  let nextTick = last ? last.tickAt + PIANO_TICK_MS : PIANO_TICK_MS * 2;
  if (nextTick >= until) return state;

  const notes = state.notes.slice();
  while (nextTick < until) {
    notes.push(makeNote(state.seed, nextId));
    nextId++;
    nextTick += PIANO_TICK_MS;
  }
  return { ...state, notes };
}

export function newPianoTiles(
  seed: number,
  chart?: PianoChartOptions,
): PianoTilesState {
  const normalized = seed >>> 0;
  const made = chart ? makeChart(chart) : null;
  return {
    seed: normalized,
    notes: made ? made.notes : initialNotes(normalized),
    score: 0,
    combo: 0,
    bestCombo: 0,
    over: false,
    started: false,
    elapsed: 0,
    perfect: 0,
    good: 0,
    misses: 0,
    completed: false,
    ...(made ? { chart: made.state } : {}),
  };
}

/** Mở màn mà không tính một cú tap/miss; component dùng sau LevelBanner. */
export function startPianoTiles(state: PianoTilesState): PianoTilesState {
  if (state.over || state.started) return state;
  return { ...state, started: true };
}

function tickChart(state: PianoTilesState, elapsed: number): PianoTilesState {
  let newMisses = 0;
  const notes = state.notes.map((note) => {
    if (note.hit || note.missed || note.tickAt + PIANO_HIT_WINDOW_MS >= elapsed) {
      return note;
    }
    newMisses += 1;
    return { ...note, missed: true };
  });
  const completed = notes.every((note) => note.hit || note.missed);
  if (newMisses === 0 && elapsed === state.elapsed && completed === state.completed) {
    return state;
  }
  return {
    ...state,
    notes,
    elapsed,
    misses: (state.misses ?? 0) + newMisses,
    combo: newMisses > 0 ? 0 : state.combo,
    over: completed,
    completed,
  };
}

/** Endless giữ luật cũ: bỏ qua một nốt là over; chart cho chơi tiếp để chấm sao. */
export function tickPianoTiles(
  state: PianoTilesState,
  now: number,
): PianoTilesState {
  if (state.over || !Number.isFinite(now)) return state;
  const target = Math.max(0, now);
  const dt = Math.max(0, target - state.elapsed);
  const elapsed = state.elapsed + dt;
  const scheduled = withSchedule(state, elapsed);
  if (scheduled.chart) return tickChart(scheduled, elapsed);

  const missed = scheduled.notes.some(
    (note) => !note.hit && note.tickAt + PIANO_HIT_WINDOW_MS < elapsed,
  );
  if (missed) return { ...scheduled, elapsed, combo: 0, over: true };
  if (scheduled === state && elapsed === state.elapsed) return state;
  return { ...scheduled, elapsed };
}

/** Tap lane; ≤60ms = perfect, 61–150ms = good. Wrong tap ở chart tính 1 miss. */
export function tapLane(
  state: PianoTilesState,
  lane: number,
  now: number,
): PianoTapResult {
  if (
    state.over ||
    !Number.isInteger(lane) ||
    lane < 0 ||
    lane >= PIANO_LANES ||
    !Number.isFinite(now) ||
    now < 0
  ) {
    return { state, hit: false };
  }

  const scheduled = withSchedule(state, now);
  const started = scheduled.started
    ? scheduled
    : { ...scheduled, started: true };
  let target: PianoNote | undefined;
  let distance = Number.POSITIVE_INFINITY;
  for (const note of started.notes) {
    if (note.lane !== lane || note.hit || note.missed) continue;
    const d = Math.abs(note.tickAt - now);
    if (d < distance) {
      target = note;
      distance = d;
    }
  }

  if (!target || distance > PIANO_HIT_WINDOW_MS) {
    if (!started.chart && started.combo === 0) return { state: started, hit: false };
    return {
      state: {
        ...started,
        combo: 0,
        misses: started.chart ? (started.misses ?? 0) + 1 : started.misses,
      },
      hit: false,
    };
  }

  const quality: PianoHitQuality =
    distance <= PIANO_PERFECT_WINDOW_MS ? "perfect" : "good";
  const combo = started.combo + 1;
  const hitNote = { ...target, hit: true };
  const notes = started.notes.map((note) => (note.id === target.id ? hitNote : note));
  const completed = started.chart
    ? notes.every((note) => note.hit || note.missed)
    : false;
  return {
    state: {
      ...started,
      notes,
      score: started.score + 1,
      combo,
      bestCombo: Math.max(started.bestCombo, combo),
      perfect: (started.perfect ?? 0) + (quality === "perfect" ? 1 : 0),
      good: (started.good ?? 0) + (quality === "good" ? 1 : 0),
      over: started.chart ? completed : started.over,
      completed: started.chart ? completed : started.completed,
    },
    hit: true,
    note: hitNote,
    quality,
  };
}

/** 100% trước input đầu; sau đó = (perfect + good) / mọi hit + miss. */
export function pianoAccuracy(state: PianoTilesState): number {
  const hits = (state.perfect ?? 0) + (state.good ?? 0);
  const judged = hits + (state.misses ?? 0);
  return judged === 0 ? 100 : (hits / judged) * 100;
}

/**
 * Mapping cho starsFor: score = accuracy%; moves = error% = 100 − accuracy.
 * Vì vậy par {score:85,moves:5} = 1 sao hoàn thành, +1 ở 85%, +1 ở 95%.
 */
export function pianoLevelResult(state: PianoTilesState) {
  const accuracy = pianoAccuracy(state);
  return {
    completed: Boolean(state.chart && state.completed),
    score: accuracy,
    moves: 100 - accuracy,
    timeMs: Math.round(state.elapsed),
  };
}
