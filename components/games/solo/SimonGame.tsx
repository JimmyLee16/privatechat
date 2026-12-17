"use client";
// SimonGame — 12 màn nhớ màu, playback tăng tốc và 3 màn nhập ngược.
// Canvas dùng sprite pre-render cho 4 pad glossy; logic deterministic nằm ở
// lib/games/solo/simon, còn view lo timer/WebAudio/FX và tiến độ local.

import {
  Confetti,
  FloatingTextManager,
  Juice,
  LevelBanner,
  ParticleSystem,
  playSfx,
} from "@/components/games/fx";
import { LevelResult } from "@/components/games/levels/LevelResult";
import { LevelSelect } from "@/components/games/levels/LevelSelect";
import { assetUrl, PARTICLES } from "@/lib/games/assets";
import {
  mountGameCanvas,
  reducedMotion,
  withAlpha,
} from "@/lib/games/canvas";
import {
  nextLevelId,
  useLevelProgress,
  type LevelDef,
} from "@/lib/games/levels";
import { simonLevels } from "@/lib/games/levels/defs/simon";
import {
  newSimon,
  simonAdd,
  simonInput,
  simonPlaybackMs,
  type SimonGame as SG,
} from "@/lib/games/solo/simon";
import { cn } from "@/lib/utils/cn";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  createSimonSprites,
  SIMON_PAD_STYLES,
  SIMON_QUADS,
  type SimonSprites,
} from "./simon-sprites";

const CENTER_ROUND = [
  "rounded-br-[3rem]",
  "rounded-bl-[3rem]",
  "rounded-tl-[3rem]",
  "rounded-tr-[3rem]",
] as const;
const TAU = Math.PI * 2;

interface SimonView {
  lit: number;
  round: number;
  combo: number;
  glow: number[];
  reduced: boolean;
  ink: string;
  font: string;
}

interface ResultView {
  level: number;
  completed: boolean;
  score: number;
  bestStreak: number;
  timeMs: number;
  stars: 0 | 1 | 2 | 3;
}

function goalRounds(def: LevelDef): number {
  return Math.max(1, Number(def.params?.goalRounds ?? 1));
}

/** Một oscillator có attack/decay mềm; pad gọi sine + triangle cùng tần số. */
function scheduleTone(
  ctx: AudioContext,
  frequency: number,
  durationMs: number,
  delay = 0,
  volume = 0.08,
  type: OscillatorType = "sine",
): void {
  const start = ctx.currentTime + delay;
  const duration = Math.max(0.07, durationMs / 1000);
  const end = start + duration;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + Math.min(0.018, duration * 0.2));
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(start);
  oscillator.stop(end + 0.025);
  oscillator.onended = () => {
    oscillator.disconnect();
    gain.disconnect();
  };
}

function padTone(ctx: AudioContext, pad: number, ms: number, delay = 0): void {
  const frequency = SIMON_PAD_STYLES[pad]?.frequency ?? 330;
  scheduleTone(ctx, frequency, ms, delay, 0.09, "sine");
  scheduleTone(ctx, frequency, ms, delay, 0.026, "triangle");
}

function clearArpeggio(ctx: AudioContext): void {
  [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
    scheduleTone(ctx, frequency, 180, index * 0.075, 0.055, "sine");
    scheduleTone(ctx, frequency, 180, index * 0.075, 0.016, "triangle");
  });
}

function wrongBuzz(ctx: AudioContext): void {
  scheduleTone(ctx, 92, 300, 0, 0.055, "sawtooth");
  scheduleTone(ctx, 97, 300, 0, 0.035, "triangle");
}

function drawSimon(
  ctx: CanvasRenderingContext2D,
  el: HTMLCanvasElement,
  dt: number,
  view: SimonView,
  sprites: SimonSprites,
  particles: ParticleSystem,
  texts: FloatingTextManager,
  juice: Juice,
): void {
  const w = el.clientWidth;
  const h = el.clientHeight;
  if (w < 10 || h < 10) return;
  ctx.clearRect(0, 0, w, h);
  const cx = w / 2;
  const cy = h / 2;
  const radius = Math.min(w, h) / 2;

  ctx.save();
  juice.applyShake(ctx);
  ctx.drawImage(sprites.background, 0, 0, w, h);

  for (let i = 0; i < SIMON_PAD_STYLES.length; i += 1) {
    const target = view.lit === i ? 1 : 0;
    let glow = view.glow[i] ?? 0;
    if (view.reduced) {
      glow = target;
    } else {
      const rate = target > glow ? 20 : 9;
      glow += (target - glow) * (1 - Math.exp(-rate * dt));
      if (Math.abs(target - glow) < 0.004) glow = target;
    }
    view.glow[i] = glow;
    ctx.drawImage(sprites.idle[i]!, 0, 0, w, h);

    if (glow > 0.005) {
      const q = SIMON_QUADS[i]!;
      const angle = (q.a0 + q.a1) / 2;
      const x = cx + Math.cos(angle) * radius * 0.595;
      const y = cy + Math.sin(angle) * radius * 0.595;
      const scale = view.reduced ? 1 : 1 + glow * 0.035;
      ctx.save();
      ctx.globalAlpha = glow;
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      ctx.translate(-x, -y);
      ctx.drawImage(sprites.lit[i]!, 0, 0, w, h);
      ctx.restore();
    }
  }

  // Hub tối: vòng hiện tại và combo đang giữ.
  const hubRadius = radius * 0.225;
  const hub = ctx.createRadialGradient(
    cx - hubRadius * 0.35,
    cy - hubRadius * 0.45,
    hubRadius * 0.1,
    cx,
    cy,
    hubRadius,
  );
  hub.addColorStop(0, "#393048");
  hub.addColorStop(0.58, "#1b1726");
  hub.addColorStop(1, "#0b0911");
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.65)";
  ctx.shadowBlur = radius * 0.08;
  ctx.beginPath();
  ctx.arc(cx, cy, hubRadius, 0, TAU);
  ctx.fillStyle = hub;
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, hubRadius, 0, TAU);
  ctx.strokeStyle = withAlpha(view.ink, 0.18);
  ctx.lineWidth = Math.max(1.5, radius * 0.012);
  ctx.stroke();

  ctx.fillStyle = withAlpha(view.ink, 0.58);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 ${Math.round(hubRadius * 0.22)}px ${view.font}`;
  ctx.fillText("VÒNG", cx, cy - hubRadius * 0.53);
  ctx.fillStyle = view.ink;
  ctx.font = `900 ${Math.round(hubRadius * (view.round >= 10 ? 0.57 : 0.68))}px ${view.font}`;
  ctx.fillText(String(view.round), cx, cy - hubRadius * 0.02);
  ctx.fillStyle = view.combo >= 5 ? "#fde047" : withAlpha(view.ink, 0.68);
  ctx.font = `900 ${Math.round(hubRadius * 0.28)}px ${view.font}`;
  ctx.fillText(`×${view.combo}`, cx, cy + hubRadius * 0.53);

  particles.render(ctx);
  texts.render(ctx);
  ctx.restore();
  juice.renderFlash(ctx, w, h);
}

export function SimonGame({
  onOver,
}: {
  onOver: (score: number, detail: string) => void;
}) {
  const [phase, setPhase] = useState<"select" | "playing" | "result">("select");
  const [currentDef, setCurrentDef] = useState<LevelDef>(simonLevels[0]!);
  const [game, setGame] = useState<SG | null>(null);
  const [banner, setBanner] = useState(false);
  const [roundLocked, setRoundLocked] = useState(false);
  const [combo, setCombo] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [result, setResult] = useState<ResultView | null>(null);
  const gameRef = useRef<SG | null>(null);
  const rndRef = useRef<() => number>(() => 0);
  const reported = useRef(false);
  const runId = useRef(0);
  const bannerRef = useRef(false);
  const roundLockRef = useRef(false);
  const comboRef = useRef(0);
  const bestRef = useRef(0);
  const startedAtRef = useRef(0);
  const timers = useRef<number[]>([]);
  const litToken = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const spritesRef = useRef<SimonSprites | null>(null);
  const particlesRef = useRef(new ParticleSystem());
  const juiceRef = useRef(new Juice());
  const textsRef = useRef(new FloatingTextManager());
  const textureRef = useRef<HTMLImageElement | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const view = useRef<SimonView>({
    lit: -1,
    round: 1,
    combo: 0,
    glow: [0, 0, 0, 0],
    reduced: false,
    ink: "#f1f5f9",
    font: "system-ui, sans-serif",
  });
  const { progress, loading, saveResult } = useLevelProgress("local", "simon");

  const clearTimers = useCallback(() => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [];
  }, []);

  const schedule = useCallback((callback: () => void, ms: number) => {
    const thisRun = runId.current;
    const timer = window.setTimeout(() => {
      timers.current = timers.current.filter((item) => item !== timer);
      if (thisRun === runId.current) callback();
    }, ms);
    timers.current.push(timer);
  }, []);

  const commit = useCallback((next: SG | null) => {
    gameRef.current = next;
    setGame(next);
  }, []);

  const ensureAudio = useCallback((): AudioContext | null => {
    try {
      const Context =
        window.AudioContext ??
        (window as Window & { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Context) return null;
      audioRef.current ??= new Context();
      const ctx = audioRef.current;
      if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
      return ctx;
    } catch {
      return null;
    }
  }, []);

  const playPad = useCallback(
    (pad: number, ms = 150) => {
      const ctx = ensureAudio();
      if (ctx) padTone(ctx, pad, ms);
    },
    [ensureAudio],
  );

  const playRoundClear = useCallback(() => {
    const ctx = ensureAudio();
    if (ctx) clearArpeggio(ctx);
    playSfx("levelup");
  }, [ensureAudio]);

  const begin = useCallback(
    (def: LevelDef) => {
      clearTimers();
      runId.current += 1;
      const seed = Math.floor(Math.random() * 2_147_483_647);
      const { game: initial, rnd } = newSimon(seed, def);
      const next = simonAdd(initial, rnd);
      rndRef.current = rnd;
      reported.current = false;
      bannerRef.current = true;
      roundLockRef.current = false;
      comboRef.current = 0;
      bestRef.current = 0;
      startedAtRef.current = 0;
      litToken.current += 1;
      view.current.lit = -1;
      view.current.round = 1;
      view.current.combo = 0;
      view.current.glow = [0, 0, 0, 0];
      particlesRef.current.clear();
      textsRef.current.clear();
      juiceRef.current = new Juice();
      gameRef.current = next;
      setCurrentDef(def);
      setGame(next);
      setResult(null);
      setCombo(0);
      setBestStreak(0);
      setRoundLocked(false);
      setBanner(true);
      setPhase("playing");
      ensureAudio();
    },
    [clearTimers, ensureAudio],
  );

  const beginById = useCallback(
    (id: number) => {
      const def = simonLevels.find((level) => level.id === id);
      if (def) begin(def);
    },
    [begin],
  );

  const dismissBanner = useCallback(() => {
    bannerRef.current = false;
    startedAtRef.current = Date.now();
    setBanner(false);
  }, []);

  const exitToSelect = useCallback(() => {
    clearTimers();
    runId.current += 1;
    bannerRef.current = false;
    roundLockRef.current = true;
    particlesRef.current.clear();
    textsRef.current.clear();
    commit(null);
    setBanner(false);
    setResult(null);
    setPhase("select");
  }, [clearTimers, commit]);

  const finish = useCallback(
    (finalGame: SG, completed: boolean) => {
      if (reported.current) return;
      reported.current = true;
      roundLockRef.current = true;
      setRoundLocked(true);
      bannerRef.current = false;
      setBanner(false);
      const def = currentDef;
      const goal = goalRounds(def);
      const score = completed ? goal : Math.max(0, finalGame.seq.length - 1);
      const timeMs = Math.max(
        0,
        Date.now() - (startedAtRef.current || Date.now()),
      );
      const thisRun = runId.current;
      setResult({
        level: def.id,
        completed,
        score,
        bestStreak: bestRef.current,
        timeMs,
        stars: completed ? 1 : 0,
      });
      onOver(
        score,
        `Màn ${def.id} • ${score}/${goal} vòng • chuỗi đúng ${bestRef.current}`,
      );
      void saveResult(def, { completed, score, timeMs }).then(
        (saved) => {
          if (thisRun !== runId.current) return;
          setResult((current) =>
            current?.level === def.id ? { ...current, stars: saved.stars } : current,
          );
        },
        () => undefined,
      );
      schedule(() => setPhase("result"), completed ? 900 : 650);
    },
    [currentDef, onOver, saveResult, schedule],
  );

  // Playback chỉ bắt đầu sau LevelBanner; speed giảm dần theo level + round.
  useEffect(() => {
    if (!game || game.phase !== "show" || banner || phase !== "playing") return;
    clearTimers();
    const speed = simonPlaybackMs(game);
    const gap = Math.max(75, Math.round(speed * 0.34));
    const step = speed + gap;
    const sequenceLength = game.seq.length;
    game.seq.forEach((pad, index) => {
      schedule(() => {
        litToken.current += 1;
        view.current.lit = pad;
        playPad(pad, Math.min(360, Math.max(110, speed * 0.84)));
      }, index * step);
      schedule(() => {
        litToken.current += 1;
        view.current.lit = -1;
      }, index * step + speed);
    });
    schedule(() => {
      const current = gameRef.current;
      if (current?.phase !== "show" || current.seq.length !== sequenceLength) return;
      view.current.lit = -1;
      roundLockRef.current = false;
      setRoundLocked(false);
      commit({ ...current, phase: "input" });
    }, sequenceLength * step + gap);
  }, [banner, clearTimers, commit, game, phase, playPad, schedule]);

  useEffect(() => {
    view.current.round = Math.max(1, game?.seq.length ?? 1);
    view.current.combo = combo;
  }, [combo, game]);

  const burstAtPad = useCallback((pad: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const q = SIMON_QUADS[pad]!;
    const angle = (q.a0 + q.a1) / 2;
    const radius = Math.min(w, h) / 2;
    particlesRef.current.burst(
      w / 2 + Math.cos(angle) * radius * 0.595,
      h / 2 + Math.sin(angle) * radius * 0.595,
      {
        count: 14,
        speed: 95,
        life: 0.48,
        size: 4,
        color: [SIMON_PAD_STYLES[pad]!.on, SIMON_PAD_STYLES[pad]!.light],
        gravity: 65,
        drag: 0.95,
        texture: textureRef.current ?? undefined,
        shape: "spark",
      },
    );
  }, []);

  const tap = useCallback(
    (pad: number) => {
      const current = gameRef.current;
      if (
        !current ||
        current.phase !== "input" ||
        phase !== "playing" ||
        bannerRef.current ||
        roundLockRef.current
      ) {
        return;
      }
      const { game: next, ok, roundClear } = simonInput(current, pad);
      commit(next);
      if (!ok) {
        litToken.current += 1;
        view.current.lit = -1;
        comboRef.current = 0;
        setCombo(0);
        clearTimers();
        juiceRef.current.shake(11);
        juiceRef.current.flash(0.34, "#ef4444");
        const ctx = ensureAudio();
        if (ctx) wrongBuzz(ctx);
        playSfx("error");
        navigator.vibrate?.([80, 45, 90]);
        finish(next, false);
        return;
      }

      litToken.current += 1;
      const thisLight = litToken.current;
      view.current.lit = pad;
      schedule(() => {
        if (litToken.current === thisLight) view.current.lit = -1;
      }, 145);
      playPad(pad, 145);
      burstAtPad(pad);
      navigator.vibrate?.(9);

      const nextCombo = comboRef.current + 1;
      comboRef.current = nextCombo;
      bestRef.current = Math.max(bestRef.current, nextCombo);
      setCombo(nextCombo);
      setBestStreak(bestRef.current);
      if (nextCombo >= 5 && nextCombo % 5 === 0 && canvasRef.current) {
        textsRef.current.add(
          `COMBO ×${nextCombo}`,
          canvasRef.current.clientWidth / 2,
          canvasRef.current.clientHeight * 0.16,
          { color: "#fef08a", size: 22, life: 0.95, vy: -38 },
        );
      }

      if (!roundClear) return;
      roundLockRef.current = true;
      setRoundLocked(true);
      playRoundClear();
      if (next.completed) {
        playSfx("win");
        juiceRef.current.flash(0.18, "#fef3c7");
        navigator.vibrate?.([25, 35, 25]);
        finish(next, true);
        return;
      }
      schedule(() => {
        const latest = gameRef.current;
        if (latest?.phase === "input") commit(simonAdd(latest, rndRef.current));
      }, 720);
    },
    [
      burstAtPad,
      clearTimers,
      commit,
      ensureAudio,
      finish,
      phase,
      playPad,
      playRoundClear,
      schedule,
    ],
  );

  const inRun = phase !== "select";
  useEffect(() => {
    if (!inRun) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    spritesRef.current ??= createSimonSprites();
    textureRef.current ??= ParticleSystem.loadTexture(assetUrl(PARTICLES.spark));
    const styles = getComputedStyle(canvas);
    view.current.ink = styles.getPropertyValue("--foreground").trim() || view.current.ink;
    view.current.font = styles.fontFamily || view.current.font;
    view.current.reduced = reducedMotion();
    const gc = mountGameCanvas(canvas);
    gc.start((dt) => {
      const juice = juiceRef.current;
      const fxDt = juice.update(dt);
      particlesRef.current.update(fxDt);
      textsRef.current.update(fxDt);
      drawSimon(
        gc.ctx,
        canvas,
        dt,
        view.current,
        spritesRef.current!,
        particlesRef.current,
        textsRef.current,
        juice,
      );
    });
    return () => gc.stop();
  }, [inRun]);

  useEffect(
    () => () => {
      runId.current += 1;
      clearTimers();
      const ctx = audioRef.current;
      audioRef.current = null;
      if (ctx) void ctx.close().catch(() => undefined);
    },
    [clearTimers],
  );

  if (phase === "select") {
    return (
      <LevelSelect
        title="Simon nhớ màu"
        subtitle={
          loading
            ? "Đang tải tiến độ…"
            : "12 màn • đèn & nhạc tăng tốc • 3 màn ngược cuối"
        }
        levels={simonLevels}
        progress={progress}
        onSelect={beginById}
      />
    );
  }

  const goal = goalRounds(currentDef);
  const round = Math.min(goal, Math.max(1, game?.seq.length ?? 1));
  const reverse = currentDef.params?.mode === "reverse";
  const upcomingId = nextLevelId(simonLevels, result?.level ?? currentDef.id);
  const upcomingDef = result?.completed
    ? simonLevels.find((level) => level.id === upcomingId)
    : undefined;
  const status = game?.completed
    ? "🏆 Đạt mục tiêu!"
    : game?.phase === "over"
      ? "Sai một nhịp rồi!"
      : roundLocked
        ? "✨ Vòng đúng!"
        : game?.phase === "show"
          ? "👀 Xem và nhớ…"
          : reverse
            ? "↩️ Bấm NGƯỢC!"
            : "✋ Tới bạn!";

  return (
    <div className="flex w-full max-w-[440px] flex-col items-center gap-3 px-4 text-foreground">
      <div className="flex min-h-11 w-full flex-wrap items-center justify-center gap-2 px-1">
        <span className="rounded-full bg-surface-2 px-3 py-1.5 text-[13px] font-extrabold">
          Vòng <span className="text-cyan-300">{round}/{goal}</span>
        </span>
        <span className="rounded-full bg-surface-2 px-3 py-1.5 text-[12px] font-extrabold">
          🔥 {combo} · Tốt nhất <span className="text-amber-300">{bestStreak}</span>
        </span>
        {reverse ? (
          <span className="rounded-full border border-fuchsia-300/25 bg-fuchsia-400/10 px-3 py-1.5 text-[11px] font-black text-fuchsia-200">
            CHẾ ĐỘ NGƯỢC
          </span>
        ) : null}
      </div>

      <div
        className={cn(
          "rounded-full px-3.5 py-1.5 text-[12px] font-extrabold",
          game?.completed
            ? "bg-amber-400/15 text-amber-300"
            : game?.phase === "over"
              ? "bg-rose-400/15 text-rose-300"
              : game?.phase === "show" || roundLocked
                ? "bg-amber-400/15 text-amber-300"
                : "bg-emerald-400/15 text-emerald-300",
        )}
      >
        {status}
      </div>

      <div
        className="relative mx-auto aspect-square w-full max-w-[380px] touch-manipulation overflow-hidden rounded-[2rem] border border-white/10 bg-[#14121c] shadow-2xl shadow-black/35 select-none"
        role="group"
        aria-label={`Simon màn ${currentDef.id}, vòng ${round} trên ${goal}${reverse ? ", chế độ ngược" : ""}`}
      >
        <canvas ref={canvasRef} aria-hidden="true" className="block h-full w-full" />
        <div className="absolute inset-0 grid grid-cols-2 grid-rows-2">
          {SIMON_PAD_STYLES.map((pad, index) => (
            <button
              key={pad.label}
              type="button"
              aria-label={`${pad.label}${reverse ? ", nhập theo thứ tự ngược" : ""}`}
              disabled={
                game?.phase !== "input" || roundLocked || banner || phase !== "playing"
              }
              onClick={() => tap(index)}
              onPointerDown={() => {
                if (game?.phase === "input" && !roundLocked && !banner) {
                  litToken.current += 1;
                  view.current.lit = index;
                }
              }}
              onPointerUp={() => {
                litToken.current += 1;
                view.current.lit = -1;
              }}
              onPointerLeave={() => {
                litToken.current += 1;
                view.current.lit = -1;
              }}
              onPointerCancel={() => {
                litToken.current += 1;
                view.current.lit = -1;
              }}
              className={cn(
                "min-h-11 min-w-11 bg-transparent tap-highlight-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset",
                CENTER_ROUND[index],
                game?.phase === "input" && !roundLocked && !banner
                  ? "cursor-pointer"
                  : "cursor-default",
              )}
            />
          ))}
        </div>
      </div>

      <p className="text-center text-[12px] font-semibold text-foreground/50">
        {reverse
          ? "Xem chuỗi sáng, rồi bấm lại từ CUỐI về ĐẦU."
          : "Xem đèn sáng và nghe nốt nhạc, rồi lặp lại đúng thứ tự."}
      </p>

      <Confetti active={game?.completed === true} />
      <LevelBanner
        level={currentDef.id}
        title={currentDef.name}
        show={phase === "playing" && banner}
        onDone={dismissBanner}
      />
      <LevelResult
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title={result?.completed ? "Trí nhớ rực rỡ!" : "Sai một nhịp rồi!"}
        stats={[
          { label: "Vòng hoàn thành", value: `${result?.score ?? 0}/${goal}` },
          { label: "Chuỗi đúng tốt nhất", value: String(result?.bestStreak ?? 0) },
          { label: "Thờ i gian", value: `${Math.floor((result?.timeMs ?? 0) / 1000)}s` },
        ]}
        hasNext={upcomingDef !== undefined}
        onReplay={() => begin(currentDef)}
        onNext={() => {
          if (upcomingDef) begin(upcomingDef);
        }}
        onExit={exitToSelect}
      />
    </div>
  );
}
