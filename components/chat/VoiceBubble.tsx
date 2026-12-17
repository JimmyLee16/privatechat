"use client";
import { Icon } from "@/components/ui/Icon";
import {
  attachmentUrl,
  MAX_VOICE_DURATION_MS,
  validateAttachmentBatch,
} from "@/lib/chat/attachments";
import { showToast } from "@/lib/push/toast";
import { cn } from "@/lib/utils/cn";
import type { MessageAttachment, Msg } from "@/lib/stores/chat";
import { useEffect, useRef, useState } from "react";

const DURATION_TOLERANCE_MS = 2000;

/** Voice message bubble — decrypt blob on first play → bounded objectURL cache. */
export function VoiceBubble({ msg, own }: { msg: Msg; own: boolean }) {
  const att: MessageAttachment | undefined = msg.attachments?.[0];
  const [url, setUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [curMs, setCurMs] = useState(0);
  const [durMs, setDurMs] = useState(
    att?.duration_ms && att.duration_ms <= MAX_VOICE_DURATION_MS
      ? att.duration_ms
      : 0,
  );
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mountedRef = useRef(true);
  const loadGeneration = useRef(0);

  const fmt = (ms: number) => {
    const s = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };

  const toggle = async () => {
    if (!att || busy) return;
    if (playing) {
      audioRef.current?.pause();
      return;
    }
    if (audioRef.current && url) {
      try {
        await audioRef.current.play();
      } catch {
        setFailed(true);
        showToast("Không phát được tin nhắn thoại — chạm để thử lại");
      }
      return;
    }

    const generation = ++loadGeneration.current;
    setBusy(true);
    setFailed(false);
    try {
      validateAttachmentBatch(msg.attachments);
      const u = await attachmentUrl(att);
      if (!mountedRef.current || generation !== loadGeneration.current) return;

      const a = new Audio();
      a.preload = "metadata";
      audioRef.current = a;
      a.ontimeupdate = () => setCurMs(a.currentTime * 1000);
      a.onended = () => {
        setPlaying(false);
        setCurMs(0);
      };
      a.onpause = () => setPlaying(false);
      a.onplay = () => setPlaying(true);

      // Kiểm tra duration THẬT trước play, không chỉ tin duration_ms trong
      // descriptor. Cho 2s tolerance vì làm tròn/container muxing.
      const actualDuration = await new Promise<number>((resolve, reject) => {
        a.onloadedmetadata = () => resolve(a.duration);
        a.onerror = () => reject(new Error("voice_decode_failed"));
        a.src = u;
        a.load();
      });
      if (!mountedRef.current || generation !== loadGeneration.current) return;
      if (
        Number.isFinite(actualDuration) &&
        actualDuration * 1000 > MAX_VOICE_DURATION_MS + DURATION_TOLERANCE_MS
      ) {
        throw new Error("voice_too_long");
      }
      if (Number.isFinite(actualDuration) && actualDuration > 0) {
        setDurMs(Math.round(actualDuration * 1000));
      }
      a.onerror = () => {
        if (!mountedRef.current) return;
        setPlaying(false);
        setFailed(true);
      };
      setUrl(u);
      await a.play();
      if (mountedRef.current) setBusy(false);
    } catch (error) {
      if (!mountedRef.current || generation !== loadGeneration.current) return;
      audioRef.current?.pause();
      audioRef.current = null;
      setUrl(null);
      setPlaying(false);
      setBusy(false);
      setFailed(true);
      showToast(
        error instanceof Error && error.message === "voice_too_long"
          ? "Tin nhắn thoại vượt quá 5 phút"
          : "Không tải được tin nhắn thoại — chạm để thử lại",
      );
    }
  };

  // cleanup element + invalidate completion khi unmount; object URL do LRU
  // quản lý và có thể đang được component khác dùng nên không revoke trực tiếp.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadGeneration.current += 1;
      audioRef.current?.pause();
      if (audioRef.current) {
        audioRef.current.onplay = null;
        audioRef.current.onpause = null;
        audioRef.current.ontimeupdate = null;
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
      }
      audioRef.current = null;
    };
  }, []);

  if (!att) return null;

  const pct = durMs > 0 ? Math.min(1, curMs / durMs) : 0;
  // waveform giả deterministic theo msg id — chỉ visual
  const bars = [0.5, 0.9, 0.65, 1, 0.7, 0.45, 0.85, 0.6, 0.95, 0.55, 0.75, 0.4];

  return (
    <div className="flex min-w-44 items-center gap-2.5 py-0.5">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={busy}
        aria-label={
          failed
            ? "Thử lại tin nhắn thoại"
            : playing
              ? "Tạm dừng"
              : "Phát tin nhắn thoại"
        }
        className={cn(
          "flex h-10 w-10 shrink-0 items-center justify-center rounded-full shadow-inner transition-all active:scale-90",
          own ? "bg-white/25 text-white" : "conv-accent text-white",
          busy && "animate-pulse opacity-70",
        )}
      >
        <Icon
          name={failed ? "alert" : playing ? "pause" : "play"}
          size={18}
          filled
        />
      </button>
      <div className="flex flex-1 flex-col gap-1">
        <div className="flex h-5 items-center gap-[3px]">
          {bars.map((h, i) => {
            const filledBar = pct * bars.length > i;
            return (
              <span
                key={i}
                className={cn(
                  "w-[3px] rounded-full transition-colors",
                  own
                    ? filledBar
                      ? "bg-white"
                      : "bg-white/40"
                    : filledBar
                      ? "conv-accent-bg"
                      : "bg-foreground/25",
                )}
                style={{ height: `${Math.round(h * 20)}px` }}
              />
            );
          })}
        </div>
        <span
          className={cn(
            "text-[10px] font-bold tabular-nums",
            own ? "text-white/75" : "text-foreground/50",
          )}
        >
          {fmt(playing || curMs > 0 ? curMs : durMs)}
        </span>
      </div>
    </div>
  );
}
