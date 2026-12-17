"use client";

// IncomingCall — self-mounting: A1 chỉ cần đặt <IncomingCall/> trong (app)/layout.
// Subscribe call inbox (call_logs insert + user:{me} broadcast) qua useCallInbox,
// render portal overlay khi ringing+incoming, null khi idle.
// Ringtone: /ringtone.mp3 nếu có — không có thì WebAudio beep (file mp3 chưa được
// tạo — xem report). + navigator.vibrate trên Android.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useCall, useCallStore } from "@/lib/stores/call";
import { useCallInbox } from "@/lib/call/use-call";
import { Icon } from "@/components/ui/Icon";
import { AvatarImage } from "@/components/ui/AvatarImage";

// ---------------------------------------------------------------------------
// Ringtone — Audio('/ringtone.mp3') nếu file tồn tại, fallback WebAudio beeps
// ---------------------------------------------------------------------------

function startRingtone(): () => void {
  let stopped = false;
  let audio: HTMLAudioElement | null = null;
  let audioCtx: AudioContext | null = null;
  let interval: ReturnType<typeof setInterval> | null = null;

  const beep = () => {
    if (!audioCtx) return;
    try {
      const t0 = audioCtx.currentTime;
      // dual-tone kiểu chuông điện thoại (440 + 480 Hz), 1s
      [440, 480].forEach((freq) => {
        const osc = audioCtx!.createOscillator();
        const gain = audioCtx!.createGain();
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0, t0);
        gain.gain.linearRampToValueAtTime(0.08, t0 + 0.05);
        gain.gain.setValueAtTime(0.08, t0 + 0.9);
        gain.gain.linearRampToValueAtTime(0, t0 + 1);
        osc.connect(gain).connect(audioCtx!.destination);
        osc.start(t0);
        osc.stop(t0 + 1);
      });
    } catch {
      /* noop */
    }
  };

  const startBeeps = () => {
    if (stopped) return;
    try {
      audioCtx = new AudioContext();
      beep();
      interval = setInterval(beep, 3000);
    } catch {
      /* WebAudio bị chặn → silent */
    }
  };

  try {
    audio = new Audio("/ringtone.mp3");
    audio.loop = true;
    audio
      .play()
      .catch(() => startBeeps()); // file thiếu/autoplay block → beep
  } catch {
    startBeeps();
  }

  return () => {
    stopped = true;
    try {
      audio?.pause();
    } catch {
      /* noop */
    }
    audio = null;
    if (interval) clearInterval(interval);
    audioCtx?.close().catch(() => {});
  };
}

function startVibrate(): () => void {
  if (!("vibrate" in navigator)) return () => {};
    navigator.vibrate([400, 200, 400, 200, 400]);
  const t = setInterval(() => navigator.vibrate([400, 200, 400, 200, 400]), 2500);
  return () => {
    clearInterval(t);
    navigator.vibrate(0);
  };
}

// ---------------------------------------------------------------------------

export function IncomingCall() {
  const router = useRouter();
  // SSR-guard cho createPortal — lazy init (không setState trong effect)
  const [mounted] = useState(() => typeof document !== "undefined");
  const state = useCallStore((s) => s.state);
  const direction = useCallStore((s) => s.direction);
  const peer = useCallStore((s) => s.peer);
  const media = useCallStore((s) => s.media);
  const convId = useCallStore((s) => s.convId);
  const { accept, decline } = useCall();

  useCallInbox(); // subscribe incoming triggers — luôn active khi mounted

  const ringing = state === "ringing" && direction === "incoming";
  const stopRef = useRef<(() => void) | null>(null);
  const vibRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (ringing) {
      stopRef.current = startRingtone();
      vibRef.current = startVibrate();
    }
    return () => {
      stopRef.current?.();
      vibRef.current?.();
      stopRef.current = vibRef.current = null;
    };
  }, [ringing]);

  if (!mounted || !ringing) return null;

  const name = peer?.display_name || peer?.username || "…";
  const emoji = peer?.avatar_emoji || "🙂";
  const label = media === "video" ? "Cuộc gọi video đến" : "Cuộc gọi đến";

  const onAccept = () => {
    accept();
    if (convId) router.push(`/call/${convId}`);
  };

  return createPortal(
    <div className="fixed inset-0 z-[90] flex flex-col justify-between overflow-hidden bg-[#14121C] text-slate-100">
      {/* Ambient glow */}
      <div className="pointer-events-none absolute -top-16 -left-16 h-80 w-80 rounded-full bg-sky-400/15 blur-[85px]" />
      <div className="pointer-events-none absolute top-1/3 -right-20 h-80 w-80 rounded-full bg-violet-400/15 blur-[95px]" />

      {/* Header pill */}
      <header className="safe-top relative z-10 flex items-center justify-center px-4 pt-5">
        <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/10 px-4 py-1.5 backdrop-blur-md">
          <span className="h-2 w-2 animate-pulse rounded-full bg-sky-300" />
          <span className="font-semibold">{label}…</span>
          <Icon name="lock" size={14} className="text-emerald-300" />
        </div>
      </header>

      {/* Caller hero */}
      <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-6">
        <div className="relative mb-6 flex items-center justify-center">
          <div className="absolute h-36 w-36 animate-ping rounded-full border-2 border-sky-300/30" />
          <div className="absolute h-44 w-44 animate-pulse rounded-full border border-sky-200/15" />
          <div className="relative flex h-28 w-28 items-center justify-center rounded-full bg-gradient-to-tr from-violet-400/40 to-sky-300/40 p-[3px] shadow-lg md:h-32 md:w-32">
            <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-[#272336]">
              {peer?.avatar_url ? (
                // L8: avatar_url = storage path user-controlled — AvatarImage
                // validate path + download qua storage SDK (không render URL
                // thô → không tracking-pixel/IP leak). Fallback emoji tự lo.
                <AvatarImage
                  path={peer.avatar_url}
                  size={112}
                  emoji={emoji}
                  className="h-full w-full"
                />
              ) : (
                <span className="text-5xl select-none md:text-6xl">{emoji}</span>
              )}
            </div>
          </div>
        </div>
        <h1 className="text-2xl font-bold tracking-tight">{name}</h1>
        <div className="mt-3 flex items-center gap-1.5 text-sm text-sky-300">
          <span>{label}</span>
          <span className="inline-flex gap-1">
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-sky-300 [animation-delay:0ms]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-sky-300 [animation-delay:150ms]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-sky-300 [animation-delay:300ms]" />
          </span>
        </div>
      </main>

      {/* Decline / Accept */}
      <footer className="safe-bottom relative z-10 flex w-full flex-col items-center gap-5 px-6 pb-8">
        <div className="flex w-full max-w-xs items-center justify-around">
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              aria-label="Từ chối cuộc gọi"
              onClick={decline}
              className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-rose-400/50 bg-gradient-to-b from-rose-500/30 to-[#1E1B29] text-rose-400 shadow-lg shadow-rose-500/20 transition-all hover:opacity-95 active:scale-90"
            >
              <Icon name="phone-off" size={30} />
            </button>
            <span className="text-sm font-medium text-slate-300">Từ chối</span>
          </div>
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              aria-label="Nghe cuộc gọi"
              onClick={onAccept}
              className="relative flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-tr from-emerald-400 to-sky-400 text-slate-900 shadow-xl shadow-sky-400/30 transition-all hover:opacity-95 active:scale-90"
            >
              <Icon name={media === "video" ? "video" : "phone"} size={30} />
              <span className="absolute inset-0 animate-ping rounded-full border border-emerald-300 opacity-25" />
            </button>
            <span className="text-sm font-bold text-emerald-300">
              {media === "video" ? "Trả lời video" : "Nghe"}
            </span>
          </div>
        </div>
        <p className="flex items-center gap-1.5 border-t border-white/10 pt-3 text-center text-[11px] text-slate-400">
          Mã hoá đầu-cuối — ba mẹ không nghe được cuộc gọi
        </p>
      </footer>
    </div>,
    document.body,
  );
}
