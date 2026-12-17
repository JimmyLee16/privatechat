// Remote-audio output routing — sở hữu element phát tiếng peer + chọn
// loa trong (receiver) / loa ngoài (speaker).
//
// iOS/iPadOS ≥ 26 (Speaker Selection API): `setSinkId` tồn tại nhưng bị
// silently ignore cho element phát WebRTC remote track — WebKit render qua
// pipeline riêng (bug 320087). Workaround chuẩn (LiveKit #1635, VideoSDK):
// mix remote audio qua AudioContext → MediaStreamAudioDestinationNode →
// relay <audio> (plain stream) → setSinkId hoạt động. Lần setSinkId đầu cần
// user gesture — toggleSpeaker click hợp lệ; gọi ngoài gesture có thể reject
// (bắt lỗi, lần sau trong gesture thành công).
//
// iOS < 26: không có API chọn output — WebKit hardcode DefaultToSpeaker khi
// mic capture → chỉ phát qua directEl, OS quyết route (loa ngoài). UI hiện
// nút disabled + toast.
//
// Element sống ngoài React tree (document.body) → CallScreen unmount khi
// minimize call KHÔNG mất tiếng. Teardown chỉ ở finalize().

"use client";

type SinkCapable = HTMLMediaElement & {
  setSinkId?: (id: string) => Promise<void>;
};

interface TrackBinding {
  src: MediaStreamAudioSourceNode;
  drop: () => void;
}

let audioCtx: AudioContext | null = null;
let relayDest: MediaStreamAudioDestinationNode | null = null;
let relayEl: HTMLAudioElement | null = null;
let directEl: HTMLAudioElement | null = null;
let boundStream: MediaStream | null = null;
const sources = new Map<MediaStreamTrack, TrackBinding>();
let lastSpeakerOn = true;
let devicesCache: MediaDeviceInfo[] | null = null;
let deviceListenerBound = false;

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

export function isIOSLike(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

export function supportsSinkId(): boolean {
  return (
    typeof HTMLMediaElement !== "undefined" &&
    typeof (HTMLMediaElement.prototype as SinkCapable).setSinkId === "function"
  );
}

/** Relay path — iOS ≥26 nơi setSinkId tồn tại nhưng ignore WebRTC tracks. */
function shouldUseRelay(): boolean {
  return isIOSLike() && supportsSinkId();
}

/** UI hỏi có cho đổi loa không — cần sinkId + ≥1 audiooutput enumerate được. */
export async function canSelectOutput(): Promise<boolean> {
  if (!supportsSinkId() || !navigator.mediaDevices?.enumerateDevices)
    return false;
  try {
    const outs = (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === "audiooutput",
    );
    console.info(
      "[call] audio-route outputs:",
      outs.map((d) => `${d.label || "?"}(${d.deviceId || "default"})`),
    );
    return outs.length > 0;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Relay path (iOS ≥26) — AudioContext mix → relay <audio>
// ---------------------------------------------------------------------------

function resumeRelay() {
  if (audioCtx && audioCtx.state !== "running") {
    void audioCtx.resume().catch(() => {});
  }
  if (relayEl?.paused) void relayEl.play().catch(() => {});
}

/** false nếu AudioContext không tạo được → caller fallback directEl. */
function ensureRelay(): boolean {
  if (audioCtx) return true;
  const Ctor =
    window.AudioContext ??
    (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return false;
  audioCtx = new Ctor();
  relayDest = audioCtx.createMediaStreamDestination();
  relayEl = document.createElement("audio");
  relayEl.autoplay = true;
  relayEl.style.display = "none";
  relayEl.srcObject = relayDest.stream;
  document.body.appendChild(relayEl);
  // iOS suspend AudioContext tới khi có gesture + sau audio-session
  // interruptions — revive ở mọi tap.
  document.addEventListener("touchend", resumeRelay, {
    capture: true,
    passive: true,
  });
  document.addEventListener("click", resumeRelay, {
    capture: true,
    passive: true,
  });
  document.addEventListener("visibilitychange", resumeRelay);
  return true;
}

function connectAudioTrack(track: MediaStreamTrack) {
  if (!audioCtx || !relayDest || sources.has(track)) return;
  const src = audioCtx.createMediaStreamSource(new MediaStream([track]));
  src.connect(relayDest);
  const drop = () => {
    try {
      src.disconnect();
    } catch {
      /* noop */
    }
    track.removeEventListener("ended", drop);
    sources.delete(track);
  };
  track.addEventListener("ended", drop);
  sources.set(track, { src, drop });
}

const onAddTrack = (e: MediaStreamTrackEvent) => {
  if (e.track.kind === "audio") connectAudioTrack(e.track);
};

const onRemoveTrack = (e: MediaStreamTrackEvent) => {
  sources.get(e.track)?.drop();
};

// ---------------------------------------------------------------------------
// Attach / detach
// ---------------------------------------------------------------------------

/** Engine gọi khi remote audio track đầu tiên đến. Dedupe theo boundStream. */
export function attachRemoteAudio(stream: MediaStream) {
  if (boundStream === stream) {
    resumeRelay();
    return;
  }
  detachRemoteAudio(); // defensive — 1 call tại 1 thời điểm
  boundStream = stream;

  if (shouldUseRelay() && ensureRelay()) {
    stream.getAudioTracks().forEach(connectAudioTrack);
    stream.addEventListener("addtrack", onAddTrack);
    stream.addEventListener("removetrack", onRemoveTrack);
    resumeRelay();
    console.info("[call] audio-route: relay attached");
  } else {
    directEl = document.createElement("audio");
    directEl.autoplay = true;
    directEl.style.display = "none";
    directEl.srcObject = stream;
    document.body.appendChild(directEl);
    void directEl.play().catch(() => {});
    console.info("[call] audio-route: direct attached");
  }

  void applySpeakerPreference(lastSpeakerOn);
  bindDeviceListener();
}

/** Engine gọi trong finalize(). Idempotent. */
export function detachRemoteAudio() {
  if (boundStream) {
    boundStream.removeEventListener("addtrack", onAddTrack);
    boundStream.removeEventListener("removetrack", onRemoveTrack);
    boundStream = null;
  }
  for (const b of [...sources.values()]) b.drop();
  if (deviceListenerBound) {
    deviceListenerBound = false;
    navigator.mediaDevices?.removeEventListener(
      "devicechange",
      onDeviceChange,
    );
  }
  if (directEl) {
    try {
      directEl.pause();
    } catch {
      /* noop */
    }
    directEl.srcObject = null;
    directEl.remove();
    directEl = null;
  }
  if (audioCtx) {
    document.removeEventListener("touchend", resumeRelay, { capture: true });
    document.removeEventListener("click", resumeRelay, { capture: true });
    document.removeEventListener("visibilitychange", resumeRelay);
    if (relayEl) {
      try {
        relayEl.pause();
      } catch {
        /* noop */
      }
      relayEl.srcObject = null;
      relayEl.remove();
      relayEl = null;
    }
    relayDest = null;
    void audioCtx.close().catch(() => {});
    audioCtx = null;
  }
  devicesCache = null;
}

// ---------------------------------------------------------------------------
// Sink selection
// ---------------------------------------------------------------------------

const RE_EXTERNAL = /bluetooth|airpods|headphone|headset|wired|usb/i;
const RE_RECEIVER = /receiver|earpiece|tai nghe|loa trong/i;
const RE_SPEAKER = /speaker|loa(?! ?trong)|lautsprecher|altavoz|haut-parleur/i;

async function audioOutputs(): Promise<MediaDeviceInfo[]> {
  if (devicesCache) return devicesCache;
  try {
    devicesCache = (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === "audiooutput",
    );
  } catch {
    devicesCache = [];
  }
  return devicesCache;
}

/** Resolve deviceId cho preference. null = không đổi route (external active
 *  hoặc không tìm thấy target). */
async function resolveSinkId(on: boolean): Promise<string | null> {
  const outs = await audioOutputs();
  if (!outs.length) {
    // enumerate rỗng (iOS <26 / permission thiếu) — giữ behavior cũ non-iOS
    return isIOSLike() ? null : on ? "" : "communications";
  }
  // Tai nghe ngoài đang kết nối → iOS couple input/output, OS đã route đúng.
  if (outs.some((d) => RE_EXTERNAL.test(d.label))) return null;
  if (on) {
    const spk = outs.find(
      (d) => RE_SPEAKER.test(d.label) && !RE_RECEIVER.test(d.label),
    );
    return spk?.deviceId ?? "";
  }
  const recv =
    outs.find((d) => RE_RECEIVER.test(d.label)) ??
    outs.find((d) => d.deviceId === "communications") ??
    outs.find(
      (d) =>
        d.deviceId !== "" &&
        d.deviceId !== "default" &&
        !RE_SPEAKER.test(d.label),
    );
  return recv?.deviceId ?? null;
}

/** Áp preference loa lên element đang phát. Gọi từ toggleSpeaker (gesture)
 *  và effect [speakerOn]. */
export async function applySpeakerPreference(on: boolean): Promise<void> {
  lastSpeakerOn = on;
  const el = (relayEl ?? directEl) as SinkCapable | null;
  if (!el?.setSinkId) return;
  const sinkId = await resolveSinkId(on);
  if (sinkId === null) return;
  try {
    await el.setSinkId(sinkId);
    console.info(
      "[call] audio-route sink:",
      on ? "speaker" : "receiver",
      sinkId || "(default)",
    );
  } catch {
    /* pre-gesture reject / unsupported — giữ route hiện tại */
  }
}

function bindDeviceListener() {
  if (deviceListenerBound || !navigator.mediaDevices?.addEventListener) return;
  deviceListenerBound = true;
  navigator.mediaDevices.addEventListener("devicechange", onDeviceChange);
}

const onDeviceChange = () => {
  devicesCache = null;
  void applySpeakerPreference(lastSpeakerOn);
};
