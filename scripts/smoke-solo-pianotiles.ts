// Smoke test chart Piano Tiles: npx tsx scripts/smoke-solo-pianotiles.ts
import assert from "node:assert";
import { starsFor, type LevelDef } from "../lib/games/levels";
import { pianotilesLevels } from "../lib/games/levels/defs/pianotiles";
import {
  PIANO_HIT_WINDOW_MS,
  PIANO_LEAD_MS,
  newPianoTiles,
  pianoAccuracy,
  pianoLaneForNote,
  pianoLevelResult,
  pianoNoteFrequency,
  startPianoTiles,
  tapLane,
  tickPianoTiles,
  type PianoChartOptions,
  type PianoTilesState,
} from "../lib/games/solo/pianotiles";

let n = 0;
const ok = (name: string) => console.log(`  ✓ ${++n}. ${name}`);

function options(def: LevelDef): PianoChartOptions {
  return {
    title: String(def.params?.title ?? def.name),
    notes: String(def.params?.notes ?? ""),
    bpm: Number(def.params?.bpm),
    speed: Number(def.params?.speed),
  };
}

function playPerfect(def: LevelDef): PianoTilesState {
  let state = startPianoTiles(newPianoTiles(123, options(def)));
  const total = state.notes.length;
  for (let id = 0; id < total; id += 1) {
    const note = state.notes[id]!;
    const hit = tapLane(state, note.lane, note.tickAt);
    assert.equal(hit.hit, true, `${def.name}: nốt ${id} phải hit`);
    assert.equal(hit.quality, "perfect");
    assert.equal(hit.note?.frequency, pianoNoteFrequency(note.pitch!));
    state = hit.state;
  }
  return state;
}

assert.equal(pianotilesLevels.length, 12);
assert.deepEqual(pianotilesLevels.map((level) => level.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
assert.equal(new Set(pianotilesLevels.map((level) => level.name)).size, 12);
ok("12 bài, id liên tục và tên không trùng");

for (const def of pianotilesLevels) {
  const tokens = String(def.params?.notes).trim().split(/\s+/);
  assert.ok(tokens.length >= 16, `${def.name}: chart đủ dài để chơi`);
  for (const token of tokens) assert.match(token, /^[A-G][#b]?\d+$/);
  assert.ok(Number(def.params?.bpm) > 0);
  assert.ok(Number(def.params?.speed) > 0);
  assert.deepEqual(def.par, { score: 85, moves: 5 });

  const a = newPianoTiles(77, options(def));
  const b = newPianoTiles(999, options(def));
  assert.deepEqual(a.notes, b.notes, `${def.name}: chart không phụ thuộc seed`);
  assert.equal(a.chart?.total, tokens.length);
  a.notes.forEach((note, index) => {
    assert.equal(note.pitch, tokens[index]);
    assert.equal(note.lane, pianoLaneForNote(tokens[index]!));
    if (index > 0) assert.ok(note.tickAt > a.notes[index - 1]!.tickAt);
  });

  const finished = playPerfect(def);
  assert.equal(finished.over, true);
  assert.equal(finished.completed, true);
  assert.equal(finished.score, tokens.length);
  assert.equal(pianoAccuracy(finished), 100);
  assert.equal(starsFor(def, pianoLevelResult(finished)), 3);
  ok(`${def.id}. ${def.name}: nốt hợp lệ, lane deterministic, hoàn thành 3 sao`);
}

assert.equal(pianoLaneForNote("C4"), 0);
assert.equal(pianoLaneForNote("D4"), 2);
assert.equal(pianoLaneForNote("E4"), 0);
assert.equal(pianoLaneForNote("F4"), 1);
assert.equal(pianoLaneForNote("G4"), 3);
assert.equal(pianoLaneForNote("C#4"), 1);
assert.equal(pianoLaneForNote("Db4"), 1);
assert.equal(pianoLaneForNote("B3"), pianoLaneForNote("B5"));
ok("pitch class % 4 giữ lane qua quãng tám và hỗ trợ #/b");

assert.ok(Math.abs(pianoNoteFrequency("A4") - 440) < 1e-9);
assert.ok(Math.abs(pianoNoteFrequency("C4") - 261.6255653) < 1e-6);
assert.ok(Math.abs(pianoNoteFrequency("A5") - 880) < 1e-9);
ok("tần số equal temperament A4=440Hz và quãng tám đúng");

for (const invalid of ["H4", "C", "C#", "C4.5", "C10", ""]) {
  assert.throws(() => pianoLaneForNote(invalid));
}
assert.throws(() => newPianoTiles(1, { notes: "   " }));
assert.throws(() => newPianoTiles(1, { notes: "C4", bpm: 0 }));
ok("chart rỗng, nốt/BPM sai bị từ chối");

{
  const slow = newPianoTiles(1, { notes: "C4 D4", bpm: 100, speed: 1 });
  const fast = newPianoTiles(1, { notes: "C4 D4", bpm: 100, speed: 2 });
  assert.equal(fast.notes[0]!.tickAt, slow.notes[0]!.tickAt / 2);
  assert.equal(fast.chart?.leadMs, PIANO_LEAD_MS / 2);
  ok("speed điều khiển cả nhịp và tốc độ rơi deterministic");
}

{
  let state = newPianoTiles(5, { notes: "C4 D4", bpm: 120, speed: 1 });
  const first = state.notes[0]!;
  const perfect = tapLane(state, first.lane, first.tickAt);
  assert.equal(perfect.quality, "perfect");
  assert.equal(perfect.state.perfect, 1);
  assert.equal(perfect.note?.pitch, "C4");
  state = perfect.state;
  const second = state.notes[1]!;
  const good = tapLane(state, second.lane, second.tickAt + 100);
  assert.equal(good.quality, "good");
  assert.equal(good.state.good, 1);
  assert.equal(good.state.completed, true);
  assert.equal(pianoAccuracy(good.state), 100);
  ok("≤60ms perfect, 100ms good, nốt cuối hoàn thành bài");
}

{
  const state = newPianoTiles(5, { notes: "C4 D4 E4" });
  const wrong = tapLane(state, 0, 0);
  assert.equal(wrong.hit, false);
  assert.equal(wrong.state.misses, 1);
  assert.equal(wrong.state.combo, 0);
  assert.equal(wrong.state.over, false);
  assert.equal(pianoAccuracy(wrong.state), 0);
  ok("wrong tap tính miss nhưng không làm chart dừng sớm");
}

{
  const initial = startPianoTiles(newPianoTiles(5, { notes: "C4 D4", bpm: 120 }));
  const first = initial.notes[0]!;
  const second = initial.notes[1]!;
  const oneMiss = tickPianoTiles(initial, first.tickAt + PIANO_HIT_WINDOW_MS + 1);
  assert.equal(oneMiss.notes[0]?.missed, true);
  assert.equal(oneMiss.misses, 1);
  assert.equal(oneMiss.over, false);
  const allMiss = tickPianoTiles(oneMiss, second.tickAt + PIANO_HIT_WINDOW_MS + 1);
  assert.equal(allMiss.misses, 2);
  assert.equal(allMiss.over, true);
  assert.equal(allMiss.completed, true);
  assert.equal(pianoAccuracy(allMiss), 0);
  ok("bỏ lỡ từng nốt một lần; hết chart mới completed");
}

{
  let state = startPianoTiles(newPianoTiles(5, { notes: "C4 D4 E4 G4" }));
  for (let id = 0; id < 3; id += 1) {
    const note = state.notes[id]!;
    state = tapLane(state, note.lane, note.tickAt).state;
  }
  const last = state.notes[3]!;
  state = tickPianoTiles(state, last.tickAt + PIANO_HIT_WINDOW_MS + 1);
  const result = pianoLevelResult(state);
  assert.equal(result.completed, true);
  assert.equal(result.score, 75);
  assert.equal(result.moves, 25);
  assert.equal(starsFor(pianotilesLevels[0]!, result), 1);
  ok("3 hit + 1 miss = 75%; result score=accuracy, moves=error%");
}

{
  const def = pianotilesLevels[0]!;
  assert.equal(starsFor(def, { completed: false, score: 100, moves: 0 }), 0);
  assert.equal(starsFor(def, { completed: true, score: 84.9, moves: 15.1 }), 1);
  assert.equal(starsFor(def, { completed: true, score: 85, moves: 15 }), 2);
  assert.equal(starsFor(def, { completed: true, score: 94.9, moves: 5.1 }), 2);
  assert.equal(starsFor(def, { completed: true, score: 95, moves: 5 }), 3);
  ok("sao: completion=1, accuracy≥85%=2, accuracy≥95%=3");
}

{
  const legacy = newPianoTiles(5);
  assert.equal(legacy.chart, undefined);
  assert.equal(legacy.notes[0]!.pitch, undefined);
  const first = legacy.notes[0]!;
  assert.equal(tickPianoTiles(legacy, first.tickAt + 1_000).over, true);
  ok("signature một tham số và luật endless cũ vẫn giữ nguyên");
}

console.log(`\n${n} smoke-solo-pianotiles checks passed ✅`);
