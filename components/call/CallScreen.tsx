"use client";

// Màn hình trong-cuộc-gọi — fullscreen dark, remote video + self PiP kéo được,
// tên + timer + pill E2E, CallControls dưới đáy (design ref: CallVideoScreen).

import { useCallback, useEffect, useRef, useState } from "react";
import { useCall, useCallStore } from "@/lib/stores/call";
import { callEngine } from "@/lib/call/use-call";
import { CALL_ENGINE_VERSION } from "@/lib/call/rtc";
import {
  applySpeakerPreference,
  canSelectOutput,
} from "@/lib/call/audio-route";
import { CallControls } from "./CallControls";
import { MicCamPrompt } from "./MicCamPrompt";
import { Icon } from "@/components/ui/Icon";
import { AvatarImage } from "@/components/ui/AvatarImage";
import { formatDuration } from "@/lib/utils/format";

interface CallScreenProps {
  /** Bấm nút thu nhỏ — page truyền router.back() (call vẫn chạy nền). */
  onMinimize?: () => void;
}

const AVATAR_BG: Record<string, string> = {
  peach: "from-orange-300 to-rose-300",
  sky: "from-sky-300 to-blue-300",
  mint: "from-emerald-300 to-teal-300",
  lavender: "from-violet-300 to-purple-300",
  pink: "from-pink-300 to-rose-300",
  sunshine: "from-amber-300 to-yellow-300",
};

export function useElapsed(activeSince: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!activeSince) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [activeSince]);
  return activeSince
    ? Math.max(0, Math.floor((now - activeSince) / 1000))
    : 0;
}

export function CallScreen({ onMinimize }: CallScreenProps) {
  const { state, media, peer, hangup } = useCall();
  const direction = useCallStore((s) => s.direction);
  const activeSince = useCallStore((s) => s.activeSince);
  const localStream = useCallStore((s) => s.localStream);
  const remoteStream = useCallStore((s) => s.remoteStream);
  const remoteTick = useCallStore((s) => s.remoteTick);
  const camOn = useCallStore((s) => s.camOn);
  const mediaError = useCallStore((s) => s.mediaError);
  const speakerOn = useCallStore((s) => s.speakerOn);
  const iceState = useCallStore((s) => s.iceState);
  const iceGatheringState = useCallStore((s) => s.iceGatheringState);
  const signalPhase = useCallStore((s) => s.signalPhase);
  const pathType = useCallStore((s) => s.pathType);
  const elapsed = useElapsed(activeSince);

  // Quality probe — poll stats 4s/lần khi active; chip "Kết nối yếu" giúp
  // user/chẩn đoán biết khi RTT/loss cao (trước đây getQuality dead code).
  const [qualityPoor, setQualityPoor] = useState(false);
  useEffect(() => {
    if (state !== "active") return;
    let alive = true;
    const probe = () =>
      void callEngine.getQuality().then((q) => {
        if (alive) setQualityPoor(q?.rating === "poor");
      });
    probe();
    const t = setInterval(probe, 4_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [state]);

  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const pipVideoRef = useRef<HTMLVideoElement>(null);

  const hasRemoteVideo =
    media === "video" &&
    !!remoteStream &&
    remoteStream.getVideoTracks().length > 0;
  const hasLocalVideo = !!localStream && localStream.getVideoTracks().length > 0;

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream)
      remoteVideoRef.current.srcObject = remoteStream;
    // Remote AUDIO do lib/call/audio-route.ts phát qua element body-level —
    // sống ngoài React tree nên minimize call không mất tiếng; video element
    // muted (dưới) để audio không render 2 lần.
  }, [remoteStream, remoteTick, hasRemoteVideo]);

  useEffect(() => {
    if (pipVideoRef.current && localStream)
      pipVideoRef.current.srcObject = localStream;
  }, [localStream, camOn]);

  // Speakerphone — audio-route lo sink selection (relay trên iOS ≥26, direct
  // setSinkId trên Chrome); detect support để CallControls dim nút khi platform
  // không có API (iOS <26, Firefox).
  useEffect(() => {
    void canSelectOutput().then((v) =>
      useCallStore.getState()._patch({ outputSwitchable: v }),
    );
  }, []);

  useEffect(() => {
    void applySpeakerPreference(speakerOn);
  }, [speakerOn]);

  // ---- Draggable self PiP --------------------------------------------------
  const [pipPos, setPipPos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);

  const onPipPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    dragRef.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top, moved: false };
    el.setPointerCapture(e.pointerId);
  }, []);

  const onPipPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current.moved = true;
    const el = e.currentTarget;
    const x = Math.min(
      Math.max(e.clientX - dragRef.current.dx, 8),
      window.innerWidth - el.offsetWidth - 8,
    );
    const y = Math.min(
      Math.max(e.clientY - dragRef.current.dy, 8),
      window.innerHeight - el.offsetHeight - 8,
    );
    setPipPos({ x, y });
  }, []);

  const onPipPointerUp = useCallback(() => {
    dragRef.current = null;
  }, []);

  const statusText =
    state === "ringing"
      ? direction === "outgoing"
        ? "Đang gọi…"
        : "Đang kết nối…"
      : state === "connecting"
        ? "Đang kết nối…"
        : formatDuration(elapsed);

  const peerName = peer?.display_name || peer?.username || "…";
  const peerEmoji = peer?.avatar_emoji || "🙂";
  const diagnostic = `${
    signalPhase === "answer-applied" || signalPhase === "answer-sent"
      ? `SDP OK · ICE ${iceState ?? iceGatheringState ?? "new"}`
      : signalPhase === "offer-received"
        ? `Đã nhận offer · ICE ${iceGatheringState ?? "new"}`
        : signalPhase === "offer-sent"
          ? `Đã gửi offer · ICE ${iceGatheringState ?? "new"}`
          : `Đang chuẩn bị media · ICE ${iceGatheringState ?? "new"}`
  }${pathType ? ` · ${pathType}` : ""} · v${CALL_ENGINE_VERSION}`;
  const peerGradient = AVATAR_BG[peer?.avatar_bg ?? ""] ?? "from-sky-300 to-violet-300";

  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#14121C] text-slate-100">
      {/* Remote video fullscreen (video call) */}
      {hasRemoteVideo && (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          muted
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      {/* Remote audio phát qua body-level element (lib/call/audio-route.ts),
          không nằm trong React tree → minimize call không mất tiếng */}

      {/* Ambient glow */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -top-16 left-1/4 h-80 w-80 rounded-full bg-sky-400/10 blur-3xl" />
        <div className="absolute top-1/3 -right-20 h-96 w-96 rounded-full bg-violet-400/10 blur-3xl" />
      </div>

      {/* Top bar */}
      <header className="safe-top relative z-30 flex items-start justify-between px-4 pt-4">
        <button
          type="button"
          aria-label="Thu nhỏ cuộc gọi"
          onClick={onMinimize}
          className="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-white/10 text-slate-100 shadow-lg backdrop-blur-md transition-all hover:bg-white/20 active:scale-95"
        >
          <Icon name="chevron-down" size={24} />
        </button>
        <div className="mt-0.5 flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/10 px-3.5 py-1.5 shadow-lg backdrop-blur-md">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            <span className="text-sm font-semibold tracking-wide">
              {peerName} · {statusText}
            </span>
            <Icon name="lock" size={14} className="text-emerald-300" />
          </div>
          {state === "active" && (
            <div className="rounded-full border border-white/10 bg-black/30 px-2.5 py-0.5 text-[11px] text-slate-300 backdrop-blur-sm">
              Mã hoá đầu-cuối E2EE
            </div>
          )}
          {state === "active" && qualityPoor && (
            <div className="flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-300 backdrop-blur-sm">
              <Icon name="wifi" size={12} />
              Kết nối yếu
            </div>
          )}
        </div>
        {/* Spacer cân layout — PiP tự do trôi */}
        <div className="w-11" />
      </header>

      {/* Center: avatar khi audio-only / chưa có remote video */}
      {!hasRemoteVideo && (
        <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-6">
          <div className="relative flex flex-col items-center">
            <div className="absolute -inset-8 animate-pulse rounded-full bg-sky-400/15 blur-xl" />
            <div
              className={`relative flex h-36 w-36 items-center justify-center rounded-full bg-gradient-to-b p-1.5 shadow-2xl md:h-44 md:w-44 ${peerGradient}`}
            >
              <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-[#272336]">
                {peer?.avatar_url ? (
                  // L8: avatar_url = storage path user-controlled — qua
                  // AvatarImage (validate + storage SDK), không render URL thô.
                  <AvatarImage
                    path={peer.avatar_url}
                    size={144}
                    emoji={peerEmoji}
                    className="h-full w-full"
                  />
                ) : (
                  <span className="text-6xl select-none md:text-7xl">
                    {peerEmoji}
                  </span>
                )}
              </div>
            </div>
            <h2 className="mt-6 text-2xl font-bold tracking-tight">{peerName}</h2>
            <p className="mt-1 text-sm text-slate-300">
              {state === "ringing"
                ? direction === "outgoing"
                  ? "Đang đổ chuông…"
                  : "Đang kết nối…"
                : state === "connecting"
                  ? "Đang kết nối P2P…"
                  : `${media === "video" ? "Gọi video" : "Gọi thoại"} · ${formatDuration(elapsed)}`}
            </p>
            {state === "connecting" ? (
              <p className="mt-2 rounded-full border border-white/10 bg-black/20 px-3 py-1 text-[11px] font-medium text-slate-400">
                {diagnostic}
              </p>
            ) : null}
          </div>
        </main>
      )}
      {hasRemoteVideo && <main className="flex-1" />}

      {/* Self PiP — kéo thả được */}
      {hasLocalVideo && (
        <div
          role="presentation"
          onPointerDown={onPipPointerDown}
          onPointerMove={onPipPointerMove}
          onPointerUp={onPipPointerUp}
          className="absolute z-40 cursor-grab touch-none active:cursor-grabbing"
          style={
            pipPos
              ? { left: pipPos.x, top: pipPos.y }
              : { right: 16, top: 96 }
          }
        >
          <div className="h-32 w-24 overflow-hidden rounded-2xl border-2 border-white/20 bg-[#1E1B29] shadow-2xl">
            {camOn ? (
              <video
                ref={pipVideoRef}
                autoPlay
                playsInline
                muted
                className="h-full w-full -scale-x-100 object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-3xl">
                🙂
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom controls */}
      <footer className="safe-bottom relative z-30 flex w-full flex-col items-center px-4 pb-4">
        <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-3xl border border-white/10 bg-[#1E1B29]/95 p-4 shadow-2xl backdrop-blur-xl">
          <CallControls />
        </div>
        <p className="mt-3 flex items-center gap-1.5 px-4 text-center text-[11px] leading-tight text-slate-400">
          <Icon name="shield" size={14} className="text-sky-300" />
          Cuộc gọi được mã hoá đầu-cuối — ba mẹ không nghe được
        </p>
      </footer>

      {/* Media permission prompt */}
      <MicCamPrompt
        open={mediaError}
        media={media}
        kind="denied"
        onRetry={callEngine.retryMedia}
        onClose={() => {
          hangup();
          onMinimize?.();
        }}
      />
    </div>
  );
}
