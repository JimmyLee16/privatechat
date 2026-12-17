const MUTE_KEY = "pc:sfx-muted";
const AUDIO_POOL_LIMIT = 8;

interface Tone {
  frequency: number;
  endFrequency?: number;
  duration: number;
  delay?: number;
  gain?: number;
  type?: OscillatorType;
}

type SfxFamily =
  | "slash"
  | "explosion"
  | "hit"
  | "pickup"
  | "flap"
  | "tap"
  | "win"
  | "lose"
  | "levelup"
  | "pop"
  | "drop"
  | "merge"
  | "error"
  | "notify";

const SYNTH_PRESETS: Record<SfxFamily, readonly Tone[]> = {
  slash: [
    {
      frequency: 900,
      endFrequency: 180,
      duration: 0.11,
      type: "sawtooth",
      gain: 0.1,
    },
  ],
  explosion: [
    {
      frequency: 150,
      endFrequency: 42,
      duration: 0.28,
      type: "sawtooth",
      gain: 0.16,
    },
  ],
  hit: [
    {
      frequency: 190,
      endFrequency: 85,
      duration: 0.09,
      type: "square",
      gain: 0.12,
    },
  ],
  pickup: [
    { frequency: 660, duration: 0.09, type: "sine" },
    { frequency: 990, duration: 0.13, delay: 0.07, type: "sine" },
  ],
  flap: [
    {
      frequency: 380,
      endFrequency: 720,
      duration: 0.09,
      type: "triangle",
      gain: 0.09,
    },
  ],
  tap: [{ frequency: 600, duration: 0.05, type: "sine", gain: 0.07 }],
  win: [
    { frequency: 523.3, duration: 0.13, type: "sine" },
    { frequency: 659.3, duration: 0.13, delay: 0.1, type: "sine" },
    { frequency: 784, duration: 0.18, delay: 0.2, type: "sine" },
  ],
  lose: [
    { frequency: 330, duration: 0.15, type: "triangle" },
    { frequency: 247, duration: 0.22, delay: 0.12, type: "triangle" },
  ],
  levelup: [
    { frequency: 523.3, duration: 0.1, type: "triangle" },
    { frequency: 659.3, duration: 0.1, delay: 0.08, type: "triangle" },
    { frequency: 783.9, duration: 0.1, delay: 0.16, type: "triangle" },
    { frequency: 1046.5, duration: 0.2, delay: 0.24, type: "triangle" },
  ],
  pop: [{ frequency: 880, duration: 0.09, type: "sine", gain: 0.1 }],
  drop: [
    {
      frequency: 260,
      endFrequency: 110,
      duration: 0.13,
      type: "triangle",
      gain: 0.1,
    },
  ],
  merge: [
    { frequency: 440, duration: 0.1, type: "sine" },
    { frequency: 660, duration: 0.15, delay: 0.08, type: "sine" },
  ],
  error: [
    { frequency: 180, duration: 0.1, type: "square", gain: 0.08 },
    { frequency: 140, duration: 0.15, delay: 0.08, type: "square", gain: 0.08 },
  ],
  notify: [
    { frequency: 660, duration: 0.1, type: "sine", gain: 0.08 },
    { frequency: 880, duration: 0.14, delay: 0.09, type: "sine", gain: 0.08 },
  ],
};

const audioPool = new Map<string, HTMLAudioElement>();
let audioContext: AudioContext | null = null;
let muted: boolean | null = null;
let unlockRegistered = false;

function readMuted(): boolean {
  if (muted !== null) return muted;
  if (typeof window === "undefined") return false;
  try {
    muted = window.localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    muted = false;
  }
  return muted;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (audioContext) return audioContext;
  const Context =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Context) return null;
  try {
    audioContext = new Context();
    return audioContext;
  } catch {
    return null;
  }
}

function resumeContext(context: AudioContext): void {
  if (context.state !== "suspended") return;
  try {
    void context.resume().catch(() => undefined);
  } catch {
    // Autoplay bị chặn; lần pointerdown tiếp theo có thể thử lại.
  }
}

function registerUnlock(): void {
  if (typeof window === "undefined" || unlockRegistered) return;
  unlockRegistered = true;
  const unlock = () => {
    const context = getAudioContext();
    if (context) resumeContext(context);
  };
  window.addEventListener("pointerdown", unlock, {
    once: true,
    passive: true,
  });
}

function familyFor(name: string): SfxFamily {
  const normalized = name.toLowerCase().replace(/[\s_-]/g, "");
  if (normalized.includes("levelup")) return "levelup";
  if (normalized.includes("explosion") || normalized.includes("explode")) {
    return "explosion";
  }
  if (normalized.includes("slash")) return "slash";
  if (normalized.includes("pickup") || normalized.includes("collect")) {
    return "pickup";
  }
  if (normalized.includes("flap")) return "flap";
  if (normalized.includes("notify") || normalized.includes("notification")) {
    return "notify";
  }
  if (normalized.includes("merge")) return "merge";
  if (normalized.includes("error") || normalized.includes("wrong")) {
    return "error";
  }
  if (normalized.includes("lose") || normalized.includes("loss")) return "lose";
  if (normalized.includes("win") || normalized.includes("success")) return "win";
  if (normalized.includes("drop")) return "drop";
  if (normalized.includes("hit") || normalized.includes("damage")) return "hit";
  if (normalized.includes("pop")) return "pop";
  return "tap";
}

function playSynth(name: string): void {
  if (readMuted()) return;
  const context = getAudioContext();
  if (!context) return;
  resumeContext(context);
  try {
    const tones = SYNTH_PRESETS[familyFor(name)];
    for (const tone of tones) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + (tone.delay ?? 0);
      const end = start + tone.duration;
      oscillator.type = tone.type ?? "sine";
      oscillator.frequency.setValueAtTime(tone.frequency, start);
      if (tone.endFrequency !== undefined) {
        oscillator.frequency.exponentialRampToValueAtTime(
          Math.max(1, tone.endFrequency),
          end,
        );
      }
      gain.gain.setValueAtTime(tone.gain ?? 0.12, start);
      gain.gain.exponentialRampToValueAtTime(0.001, end);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(end + 0.01);
    }
  } catch {
    // Thiết bị không hỗ trợ WebAudio thì im lặng, không làm hỏng game.
  }
}

function getBaseAudio(url: string): HTMLAudioElement {
  const cached = audioPool.get(url);
  if (cached) return cached;
  const base = new Audio();
  base.preload = "auto";
  base.volume = 0.5;
  base.src = url;
  audioPool.set(url, base);
  if (audioPool.size > AUDIO_POOL_LIMIT) {
    const oldest = audioPool.keys().next().value as string | undefined;
    if (oldest) audioPool.delete(oldest);
  }
  return base;
}

/** Phát file SFX; lỗi tải/decode/autoplay tự chuyển sang synth theo tên. */
export function playSfx(name: string): void {
  if (readMuted() || typeof window === "undefined") return;
  registerUnlock();
  if (typeof Audio === "undefined") {
    playSynth(name);
    return;
  }

  let failed = false;
  let started = false;
  const fail = () => {
    if (failed || started) return;
    failed = true;
    playSynth(name);
  };

  try {
    const url = `/games/sfx/${encodeURIComponent(name)}.ogg`;
    const instance = getBaseAudio(url).cloneNode(true) as HTMLAudioElement;
    instance.volume = 0.5;
    instance.addEventListener("error", fail, { once: true });
    const playResult = instance.play();
    if (playResult) {
      void playResult
        .then(() => {
          started = true;
          instance.removeEventListener("error", fail);
        })
        .catch(fail);
    }
  } catch {
    fail();
  }
}

export function setMuted(value: boolean): void {
  muted = value;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MUTE_KEY, value ? "1" : "0");
  } catch {
    // Private mode/quota: mute vẫn có tác dụng trong phiên hiện tại.
  }
}

export function isMuted(): boolean {
  return readMuted();
}

// Đăng ký một lần ở client; không đụng window khi module được SSR import.
if (typeof window !== "undefined") registerUnlock();
