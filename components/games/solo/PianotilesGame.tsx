"use client";
// PianotilesGame — 12 bài public-domain, canvas sân khấu + WebAudio piano.
// Pure logic/chart ở lib/games/solo/pianotiles.ts; FX và synth là view-only.

import {
  FloatingTextManager,
  Juice,
  LevelBanner,
  ParticleSystem,
  isMuted,
  playSfx,
} from "@/components/games/fx";
import { LevelResult as LevelResultDialog } from "@/components/games/levels/LevelResult";
import { LevelSelect } from "@/components/games/levels/LevelSelect";
import {
  createPianoSprites,
  type PianoSprites,
} from "@/components/games/solo/pianotiles-sprites";
import { assetUrl, PARTICLES } from "@/lib/games/assets";
import {
  mountGameCanvas,
  reducedMotion,
  withAlpha,
  type GameCanvas,
} from "@/lib/games/canvas";
import {
  nextLevelId,
  starsFor,
  useLevelProgress,
  type LevelDef,
} from "@/lib/games/levels";
import { pianotilesLevels } from "@/lib/games/levels/defs/pianotiles";
import {
  PIANO_HIT_WINDOW_MS,
  PIANO_LEAD_MS,
  newPianoTiles,
  pianoAccuracy,
  pianoLevelResult,
  startPianoTiles,
  tapLane,
  tickPianoTiles,
  type PianoChartOptions,
  type PianoTapResult,
  type PianoTilesState,
} from "@/lib/games/solo/pianotiles";
import { useCallback, useEffect, useRef, useState } from "react";

const W = 360;
const H = 520;
const HIT_Y = 438;
const NOTE_H = 42;
const FLASH_MS = 180;
const COLORS = ["#38bdf8", "#fb7185", "#fbbf24", "#34d399"] as const;
const TONES = [261.6, 329.6, 392, 523.3] as const;
const KEY_LANE: Record<string, number> = { d: 0, f: 1, j: 2, k: 3 };

type Phase = "select" | "playing" | "result";

/** Piano-ish synth dùng chung một context, hai oscillator lệch tune + lowpass. */
class PianoSynth {
  private ctx: AudioContext | null = null;

  private getContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (this.ctx && this.ctx.state !== "closed") return this.ctx;
    const Context =
      window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Context) return null;
    try {
      this.ctx = new Context();
      return this.ctx;
    } catch {
      return null;
    }
  }

  playNote(frequency: number, duration = 0.62): void {
    if (isMuted()) return;
    const ctx = this.getContext();
    if (!ctx) return;
    try {
      if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
      const now = ctx.currentTime;
      const end = now + Math.max(0.4, Math.min(0.8, duration));
      const filter = ctx.createBiquadFilter();
      const envelope = ctx.createGain();
      const first = ctx.createOscillator();
      const second = ctx.createOscillator();
      first.type = "triangle";
      second.type = "sine";
      first.frequency.setValueAtTime(frequency, now);
      second.frequency.setValueAtTime(frequency, now);
      first.detune.setValueAtTime(-4, now);
      second.detune.setValueAtTime(4, now);
      filter.type = "lowpass";
      filter.Q.value = 0.7;
      filter.frequency.setValueAtTime(Math.min(4_200, Math.max(1_200, frequency * 7)), now);
      filter.frequency.exponentialRampToValueAtTime(Math.max(520, frequency * 1.8), end);
      envelope.gain.setValueAtTime(0.0001, now);
      envelope.gain.exponentialRampToValueAtTime(0.16, now + 0.008);
      envelope.gain.exponentialRampToValueAtTime(0.0001, end);
      first.connect(envelope);
      second.connect(envelope);
      envelope.connect(filter);
      filter.connect(ctx.destination);
      first.start(now);
      second.start(now);
      first.stop(end + 0.03);
      second.stop(end + 0.03);
      first.onended = () => {
        first.disconnect();
        second.disconnect();
        envelope.disconnect();
        filter.disconnect();
      };
    } catch {
      // Autoplay/WebAudio không khả dụng không được làm hỏng input.
    }
  }

  buzz(): void {
    if (isMuted()) return;
    const ctx = this.getContext();
    if (!ctx) return;
    try {
      if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
      const now = ctx.currentTime;
      const end = now + 0.28;
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      const first = ctx.createOscillator();
      const second = ctx.createOscillator();
      first.type = "sawtooth";
      second.type = "square";
      first.frequency.value = 92;
      second.frequency.value = 97;
      filter.type = "lowpass";
      filter.frequency.value = 430;
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      first.connect(gain);
      second.connect(gain);
      gain.connect(filter);
      filter.connect(ctx.destination);
      first.start(now);
      second.start(now);
      first.stop(end);
      second.stop(end);
      first.onended = () => {
        first.disconnect();
        second.disconnect();
        gain.disconnect();
        filter.disconnect();
      };
    } catch {
      // Bỏ qua audio bị chặn.
    }
  }

  dispose(): void {
    if (this.ctx && this.ctx.state !== "closed") {
      void this.ctx.close().catch(() => undefined);
    }
    this.ctx = null;
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

interface StageFx {
  sprites: PianoSprites;
  particles: ParticleSystem;
  juice: Juice;
  texts: FloatingTextManager;
}

function drawFrame(
  gc: GameCanvas,
  el: HTMLCanvasElement,
  state: PianoTilesState,
  now: number,
  motionReduced: boolean,
  flashUntil: readonly number[],
  fx: StageFx,
): void {
  const width = el.clientWidth;
  const height = el.clientHeight;
  if (width < 10 || height < 10) return;
  const ctx = gc.ctx;
  const laneWidth = W / COLORS.length;
  const leadMs = state.chart?.leadMs ?? PIANO_LEAD_MS;
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.scale(width / W, height / H);
  fx.juice.applyShake(ctx);
  ctx.drawImage(fx.sprites.stage, 0, 0, W, H);

  for (let lane = 0; lane < COLORS.length; lane += 1) {
    const active = state.notes.some(
      (note) =>
        !note.hit &&
        !note.missed &&
        note.lane === lane &&
        note.tickAt >= state.elapsed - PIANO_HIT_WINDOW_MS &&
        note.tickAt <= state.elapsed + leadMs,
    );
    const flash = Math.max(0, Math.min(1, ((flashUntil[lane] ?? 0) - now) / FLASH_MS));
    ctx.save();
    ctx.globalAlpha = Math.min(1, (active ? 0.38 : 0.1) + flash * 0.85);
    ctx.drawImage(fx.sprites.laneGlows[lane]!, lane * laneWidth, 0, laneWidth, H);
    ctx.restore();
  }

  for (const note of state.notes) {
    if (note.hit || note.missed) continue;
    const delta = note.tickAt - state.elapsed;
    if (delta > leadMs || delta < -PIANO_HIT_WINDOW_MS) continue;
    const centerY = HIT_Y - (delta / leadMs) * (HIT_Y + NOTE_H);
    const x = note.lane * laneWidth + 7;
    const y = centerY - NOTE_H / 2;
    const near = Math.max(0, 1 - Math.abs(delta) / 420);
    ctx.save();
    ctx.shadowColor = COLORS[note.lane] ?? COLORS[0];
    ctx.shadowBlur = motionReduced ? 0 : near * 12;
    ctx.drawImage(
      fx.sprites.tiles[note.lane]!,
      x,
      y,
      fx.sprites.tileWidth,
      NOTE_H + 5,
    );
    ctx.restore();
    if (note.pitch && y > -20 && y < H - 12) {
      ctx.fillStyle = "rgba(255,255,255,0.52)";
      ctx.font = "700 10px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(note.pitch, x + fx.sprites.tileWidth / 2, centerY + 5);
    }
  }

  for (let lane = 0; lane < COLORS.length; lane += 1) {
    const color = COLORS[lane];
    const flash = Math.max(0, Math.min(1, ((flashUntil[lane] ?? 0) - now) / FLASH_MS));
    if (flash > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, flash * 1.5);
      ctx.drawImage(
        fx.sprites.pressedTiles[lane]!,
        lane * laneWidth + 7,
        HIT_Y - NOTE_H / 2,
        fx.sprites.tileWidth,
        NOTE_H + 5,
      );
      ctx.restore();
    }
    ctx.save();
    ctx.fillStyle = withAlpha(color, 0.58 + flash * 0.42);
    ctx.shadowColor = color;
    ctx.shadowBlur = motionReduced ? 0 : 8 + flash * 18;
    roundRect(ctx, lane * laneWidth + 5, HIT_Y - 2.5, laneWidth - 10, 5, 2.5);
    ctx.fill();
    ctx.restore();
  }

  fx.particles.render(ctx);
  fx.texts.render(ctx);
  fx.juice.renderFlash(ctx, W, H);
  ctx.restore();
}

interface PianoView {
  started: boolean;
  over: boolean;
  score: number;
  combo: number;
  bestCombo: number;
  perfect: number;
  good: number;
  misses: number;
  accuracy: number;
  resolved: number;
  total: number;
}

function viewOf(state: PianoTilesState): PianoView {
  const resolved = state.chart
    ? state.notes.reduce((count, note) => count + (note.hit || note.missed ? 1 : 0), 0)
    : state.score;
  return {
    started: state.started,
    over: state.over,
    score: state.score,
    combo: state.combo,
    bestCombo: state.bestCombo,
    perfect: state.perfect ?? 0,
    good: state.good ?? 0,
    misses: state.misses ?? 0,
    accuracy: pianoAccuracy(state),
    resolved,
    total: state.chart?.total ?? 0,
  };
}

const INITIAL_VIEW: PianoView = {
  started: false,
  over: false,
  score: 0,
  combo: 0,
  bestCombo: 0,
  perfect: 0,
  good: 0,
  misses: 0,
  accuracy: 100,
  resolved: 0,
  total: 0,
};

interface ResultState {
  completed: boolean;
  stars: 0 | 1 | 2 | 3;
  accuracy: number;
  maxCombo: number;
  perfect: number;
  good: number;
  misses: number;
}

function chartOptions(def: LevelDef): PianoChartOptions {
  return {
    title: String(def.params?.title ?? def.name),
    notes: String(def.params?.notes ?? ""),
    bpm: Number(def.params?.bpm ?? 100),
    speed: Number(def.params?.speed ?? 1),
  };
}

export function PianotilesGame({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const { progress, loading, saveResult } = useLevelProgress("local", "pianotiles");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef<PianoTilesState | null>(null);
  const levelRef = useRef<LevelDef | null>(null);
  const clockRef = useRef<number | null>(null);
  const reported = useRef(false);
  const bannerRef = useRef(true);
  const runRef = useRef(0);
  const flashRef = useRef<number[]>([0, 0, 0, 0]);
  const particlesRef = useRef(new ParticleSystem());
  const juiceRef = useRef(new Juice());
  const textsRef = useRef(new FloatingTextManager());
  const sparkRef = useRef<HTMLImageElement | null>(null);
  const synthRef = useRef<PianoSynth | null>(null);
  const onOverRef = useRef(onOver);
  const finishRef = useRef<(state: PianoTilesState) => void>(() => undefined);
  const [phase, setPhase] = useState<Phase>("select");
  const [level, setLevel] = useState<LevelDef | null>(null);
  const [session, setSession] = useState(0);
  const [banner, setBanner] = useState(false);
  const [result, setResult] = useState<ResultState | null>(null);
  const [view, setView] = useState<PianoView>(INITIAL_VIEW);
  const arenaVisible = phase !== "select";

  useEffect(() => {
    onOverRef.current = onOver;
  }, [onOver]);

  useEffect(
    () => () => {
      synthRef.current?.dispose();
    },
    [],
  );

  const getSynth = useCallback(() => {
    synthRef.current ??= new PianoSynth();
    return synthRef.current;
  }, []);

  const get = useCallback(() => {
    const def = levelRef.current ?? pianotilesLevels[0]!;
    sim.current ??= newPianoTiles((Math.random() * 0x7fffffff) | 0, chartOptions(def));
    return sim.current;
  }, []);

  const gameNow = useCallback(
    () => (clockRef.current === null ? 0 : Math.max(0, performance.now() - clockRef.current)),
    [],
  );

  const commit = useCallback((prev: PianoTilesState, next: PianoTilesState) => {
    sim.current = next;
    if (
      prev.started !== next.started ||
      prev.over !== next.over ||
      prev.score !== next.score ||
      prev.combo !== next.combo ||
      prev.bestCombo !== next.bestCombo ||
      prev.perfect !== next.perfect ||
      prev.good !== next.good ||
      prev.misses !== next.misses
    ) {
      setView(viewOf(next));
    }
    if (next.over && !prev.over) finishRef.current(next);
  }, []);

  const startLevel = useCallback((levelId: number) => {
    const def = pianotilesLevels.find((candidate) => candidate.id === levelId);
    if (!def) return;
    const fresh = newPianoTiles((Math.random() * 0x7fffffff) | 0, chartOptions(def));
    levelRef.current = def;
    sim.current = fresh;
    clockRef.current = null;
    reported.current = false;
    bannerRef.current = true;
    flashRef.current = [0, 0, 0, 0];
    particlesRef.current.clear();
    textsRef.current.clear();
    juiceRef.current = new Juice();
    runRef.current += 1;
    setSession(runRef.current);
    setLevel(def);
    setResult(null);
    setBanner(true);
    setView(viewOf(fresh));
    setPhase("playing");
  }, []);

  const exitToLevels = useCallback(() => {
    runRef.current += 1;
    sim.current = null;
    levelRef.current = null;
    clockRef.current = null;
    bannerRef.current = false;
    setLevel(null);
    setResult(null);
    setBanner(false);
    setPhase("select");
  }, []);

  const dismissBanner = useCallback(() => {
    bannerRef.current = false;
    setBanner(false);
    const prev = sim.current;
    if (!prev || prev.started || prev.over) return;
    clockRef.current = performance.now();
    commit(prev, startPianoTiles(prev));
  }, [commit]);

  const finish = useCallback(
    (state: PianoTilesState) => {
      const def = levelRef.current;
      if (!def || reported.current) return;
      reported.current = true;
      const run = runRef.current;
      const levelResult = pianoLevelResult(state);
      const accuracy = levelResult.score;
      const summary = {
        completed: levelResult.completed,
        accuracy,
        maxCombo: state.bestCombo,
        perfect: state.perfect ?? 0,
        good: state.good ?? 0,
        misses: state.misses ?? 0,
      };
      playSfx(levelResult.completed ? "win" : "lose");
      navigator.vibrate?.(levelResult.completed ? [30, 35, 65] : [80, 40, 80]);
      onOverRef.current(
        Math.round(accuracy),
        `Màn ${def.id}: ${accuracy.toFixed(1)}% · Combo ${state.bestCombo}`,
      );
      const show = (stars: 0 | 1 | 2 | 3) => {
        if (run !== runRef.current) return;
        setResult({ ...summary, stars });
        setPhase("result");
      };
      void saveResult(def, levelResult)
        .then((saved) => show(levelResult.completed ? saved.stars : 0))
        .catch(() => show(starsFor(def, levelResult)));
    },
    [saveResult],
  );

  useEffect(() => {
    finishRef.current = finish;
  }, [finish]);

  const wrongFeedback = useCallback(() => {
    getSynth().buzz();
    playSfx("error");
    juiceRef.current.shake(2.4);
    juiceRef.current.flash(0.075, "#fb7185");
    navigator.vibrate?.([18, 24, 18]);
  }, [getSynth]);

  const hitFeedback = useCallback(
    (result: PianoTapResult) => {
      const note = result.note;
      if (!note) return;
      const lane = note.lane;
      const color = COLORS[lane] ?? COLORS[0];
      const perfect = result.quality === "perfect";
      getSynth().playNote(note.frequency ?? TONES[lane] ?? TONES[0], perfect ? 0.68 : 0.52);
      flashRef.current[lane] = performance.now() + FLASH_MS;
      particlesRef.current.burst(lane * (W / COLORS.length) + W / COLORS.length / 2, HIT_Y, {
        count: perfect ? 24 : 16,
        speed: perfect ? 185 : 135,
        spread: Math.PI * 1.8,
        life: perfect ? 0.62 : 0.45,
        size: perfect ? 4 : 3.2,
        color: [color, "#ffffff", "#fef3c7"],
        gravity: 170,
        drag: 0.95,
        texture: sparkRef.current ?? undefined,
        shape: "spark",
      });
      textsRef.current.add(perfect ? "HOÀN HẢO" : "TỐT", lane * (W / COLORS.length) + W / COLORS.length / 2, HIT_Y - 42, {
        color,
        size: perfect ? 17 : 14,
        life: 0.72,
        vy: -42,
      });
      juiceRef.current.flash(perfect ? 0.035 : 0.02, color);
      navigator.vibrate?.(perfect ? 10 : 6);
    },
    [getSynth],
  );

  const tap = useCallback(
    (lane: number) => {
      const prev = get();
      if (prev.over || !prev.started || bannerRef.current) return;
      const ticked = tickPianoTiles(prev, gameNow());
      const missedBeforeTap = (ticked.misses ?? 0) > (prev.misses ?? 0);
      if (missedBeforeTap) wrongFeedback();
      if (ticked.over) {
        commit(prev, ticked);
        return;
      }
      const tapped = tapLane(ticked, lane, ticked.elapsed);
      commit(prev, tapped.state);
      if (tapped.hit) hitFeedback(tapped);
      else if (!missedBeforeTap) wrongFeedback();
    },
    [commit, gameNow, get, hitFeedback, wrongFeedback],
  );

  useEffect(() => {
    if (phase !== "playing") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      const lane = KEY_LANE[event.key.toLowerCase()];
      if (lane === undefined) return;
      event.preventDefault();
      tap(lane);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phase, tap]);

  useEffect(() => {
    if (!arenaVisible) return;
    const el = canvasRef.current;
    if (!el) return;
    const gc = mountGameCanvas(el);
    const motionReduced = reducedMotion();
    const sprites = createPianoSprites(COLORS, W, H, HIT_Y, motionReduced);
    const particles = particlesRef.current;
    const juice = juiceRef.current;
    const texts = textsRef.current;
    sparkRef.current = ParticleSystem.loadTexture(assetUrl(PARTICLES.spark));
    const fx: StageFx = { sprites, particles, juice, texts };
    get();

    gc.start((dt, now) => {
      juice.update(dt);
      const prev = get();
      let next = prev;
      if (prev.started && !prev.over && !bannerRef.current) {
        next = tickPianoTiles(prev, gameNow());
        if ((next.misses ?? 0) > (prev.misses ?? 0)) wrongFeedback();
        commit(prev, next);
      }
      particles.update(dt);
      texts.update(dt);
      drawFrame(gc, el, next, now, motionReduced, flashRef.current, fx);
    });
    return () => {
      particles.clear();
      texts.clear();
      gc.stop();
    };
  }, [arenaVisible, commit, gameNow, get, session, wrongFeedback]);

  if (phase === "select") {
    return loading ? (
      <div className="flex min-h-56 items-center justify-center text-[14px] font-bold text-foreground/50">
        Đang tải tiến độ...
      </div>
    ) : (
      <LevelSelect
        title="Piano Tiles — Sân khấu giai điệu"
        subtitle="12 bài nhạc cổ điển · Chơi hết bài để mở bài tiếp theo."
        levels={pianotilesLevels}
        progress={progress}
        onSelect={startLevel}
      />
    );
  }

  const nextId = level ? nextLevelId(pianotilesLevels, level.id) : null;
  return (
    <div className="flex w-full max-w-[440px] flex-col items-center gap-3 px-4">
      <div className="flex min-h-11 w-full items-center justify-between gap-3">
        <button
          type="button"
          onClick={exitToLevels}
          className="min-h-11 rounded-xl px-2 text-[13px] font-bold text-foreground/55 transition-colors hover:bg-surface-2 hover:text-foreground"
        >
          ‹ Chọn bài
        </button>
        <span className="text-right text-[12px] font-extrabold text-foreground/65">
          Màn {level?.id} · {level?.name}
        </span>
      </div>

      <div className="grid w-full grid-cols-3 gap-2 text-center text-[12px] font-extrabold" aria-live="polite">
        <span className="rounded-full bg-surface-2 px-2 py-2 whitespace-nowrap">
          Nốt <span className="text-sky-300">{view.resolved}/{view.total}</span>
        </span>
        <span className="rounded-full bg-surface-2 px-2 py-2 whitespace-nowrap">
          Chuẩn <span className="text-emerald-300">{view.accuracy.toFixed(0)}%</span>
        </span>
        <span className="rounded-full bg-amber-400/15 px-2 py-2 whitespace-nowrap text-amber-300">
          Combo {view.combo}
        </span>
      </div>

      <div className="relative w-full min-w-[320px] max-w-[360px] touch-none select-none overflow-hidden rounded-3xl border border-violet-300/20 bg-[#080810] shadow-2xl shadow-violet-950/30">
        <canvas
          ref={canvasRef}
          aria-label={`Sân khấu Piano Tiles: ${level?.name ?? "4 lane"}`}
          className="block w-full"
          style={{ aspectRatio: `${W} / ${H}` }}
        />

        {view.started && !view.over && view.combo >= 2 ? (
          <div className="pointer-events-none absolute left-1/2 top-4 z-[2] flex -translate-x-1/2 items-center justify-center px-5 py-2">
            {view.combo >= 10 ? (
              <span aria-hidden="true" className="absolute -inset-5 animate-pulse motion-reduce:animate-none">
                <span className="absolute inset-0 rounded-full bg-orange-500/25 blur-xl" />
                <span
                  className="absolute -left-1 top-0 h-10 w-10 bg-contain bg-no-repeat opacity-90"
                  style={{ backgroundImage: `url(${assetUrl(PARTICLES.flame)})` }}
                />
                <span
                  className="absolute -right-1 top-0 h-10 w-10 -scale-x-100 bg-contain bg-no-repeat opacity-90"
                  style={{ backgroundImage: `url(${assetUrl(PARTICLES.flame)})` }}
                />
              </span>
            ) : null}
            <span className="relative rounded-full border border-amber-200/20 bg-black/55 px-4 py-1 text-center shadow-lg backdrop-blur-sm">
              <span className="block text-2xl leading-none font-black text-amber-300">{view.combo}</span>
              <span className="mt-1 block text-[8px] font-black tracking-[0.25em] text-amber-100/65">COMBO</span>
            </span>
          </div>
        ) : null}

        <div className="absolute inset-0 z-[1] grid min-w-[320px] grid-cols-4">
          {COLORS.map((color, lane) => (
            <button
              key={color}
              type="button"
              aria-label={`Phím ${lane + 1}`}
              aria-keyshortcuts={["d", "f", "j", "k"][lane]}
              disabled={view.over || !view.started || banner}
              onPointerDown={(event) => {
                event.preventDefault();
                tap(lane);
              }}
              onClick={(event) => {
                if (event.detail === 0) tap(lane);
              }}
              className="min-h-11 min-w-[80px] cursor-pointer bg-transparent tap-highlight-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/80 disabled:cursor-default"
            />
          ))}
        </div>
      </div>

      <p className="text-center text-[12px] font-semibold text-foreground/45">
        Chạm 4 lane hoặc nhấn D F J K đúng lúc nốt chạm vạch. ≤60ms: hoàn hảo; ≤150ms: tốt.
      </p>

      {level ? (
        <LevelBanner
          level={level.id}
          title={level.name}
          show={phase === "playing" && banner}
          onDone={dismissBanner}
        />
      ) : null}

      <LevelResultDialog
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title={result?.completed ? "Hoàn thành bài nhạc!" : "Bài nhạc đã dừng"}
        stats={[
          { label: "Độ chính xác", value: `${(result?.accuracy ?? 0).toFixed(1)}%` },
          { label: "Combo cao nhất", value: String(result?.maxCombo ?? 0) },
          { label: "Hoàn hảo / Tốt", value: `${result?.perfect ?? 0} / ${result?.good ?? 0}` },
          { label: "Lỗi", value: String(result?.misses ?? 0) },
        ]}
        hasNext={result?.completed === true && nextId !== null}
        onReplay={() => level && startLevel(level.id)}
        onNext={() => nextId !== null && startLevel(nextId)}
        onExit={exitToLevels}
      />
    </div>
  );
}
