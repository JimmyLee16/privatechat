import { create } from "zustand";
import type { CallMedia } from "@/lib/call/rtc";

// Frozen interface (work-plan §Contracts): A1 gọi useCall() từ ChatHeader.
//   useCall(): { state; media; peer?; start(convId, media); accept(); decline();
//               hangup(); toggleMute(); toggleCam() }
// Engine (pc/streams/timers — non-serializable) sống trong lib/call/use-call.ts;
// store này chỉ giữ reactive state. Engine được lazy-import lần đầu tiên khi 1
// action được gọi — không cần caller phải import use-call.ts tay.

export type CallState = "idle" | "ringing" | "connecting" | "active";
export type CallDirection = "outgoing" | "incoming";
export type CallEndReason =
  | "answered" // kết thúc bình thường sau khi đã connected
  | "hangup"
  | "declined"
  | "answered_elsewhere" // sibling device đã nghe — teardown im lặng
  | "declined_elsewhere" // sibling device đã từ chối — teardown im lặng
  | "busy"
  | "disabled"
  | "quiet" // callee auto-decline vì giờ nghỉ (H4 hygiene — bỏ cast workaround)
  | "missed"
  | "failed"
  | "media_denied";

// TODO(types): khi A3 ship types/database.ts → alias sang Profiles row type.
export interface CallPeerProfile {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_emoji: string | null;
  avatar_bg: string | null;
  avatar_url: string | null;
  identity_public_key?: JsonWebKey | null;
}

interface CallStoreState {
  state: CallState;
  media: CallMedia;
  direction: CallDirection | null;
  callId: string | null;
  convId: string | null;
  peer: CallPeerProfile | null;
  /** ms timestamp lúc state → active (timer UI) */
  activeSince: number | null;
  muted: boolean;
  camOn: boolean;
  speakerOn: boolean;
  /** Platform có API chọn output audio không (iOS ≥26 / Chrome) — CallControls
   *  dim nút loa khi false (iOS <26, Firefox). */
  outputSwitchable: boolean;
  /** local/remote MediaStream refs — non-serializable, giữ trong store cho tiện */
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  /** bump mỗi khi remote track mới đến (MediaStream ref stable → cần tick để re-render video) */
  remoteTick: number;
  /** getUserMedia bị từ chối/fail → CallScreen render MicCamPrompt, retry resume flow */
  mediaError: boolean;
  /** lý do kết thúc gần nhất — UI đọc để toast/đóng CallScreen */
  endReason: CallEndReason | null;
  /** Diagnostic không nhạy cảm — không chứa SDP/IP/candidate address. */
  connectionState: RTCPeerConnectionState | null;
  iceState: RTCIceConnectionState | null;
  iceGatheringState: RTCIceGatheringState | null;
  signalPhase: "idle" | "offer-sent" | "offer-received" | "answer-sent" | "answer-applied";
  /** Đường truyền thật — "srflx-relay" = mình P2P, đối phương TURN. */
  pathType: string | null;

  _patch: (p: Partial<CallStoreState>) => void;
  _reset: (endReason?: CallEndReason | null) => void;
}

const initialSlice = {
  state: "idle" as CallState,
  media: "audio" as CallMedia,
  direction: null as CallDirection | null,
  callId: null,
  convId: null,
  peer: null as CallPeerProfile | null,
  activeSince: null,
  muted: false,
  camOn: true,
  speakerOn: true,
  outputSwitchable: false,
  localStream: null as MediaStream | null,
  remoteStream: null as MediaStream | null,
  remoteTick: 0,
  mediaError: false,
  endReason: null as CallEndReason | null,
  connectionState: null as RTCPeerConnectionState | null,
  iceState: null as RTCIceConnectionState | null,
  iceGatheringState: null as RTCIceGatheringState | null,
  signalPhase: "idle" as const,
  pathType: null as string | null,
};

export const useCallStore = create<CallStoreState>((set) => ({
  ...initialSlice,
  _patch: (p) => set(p),
  _reset: (endReason = null) =>
    set({
      ...initialSlice,
      endReason,
    }),
}));

// ---------------------------------------------------------------------------
// Frozen hook — UI (ChatHeader của A1, IncomingCall, CallScreen) dùng cái này.
// ---------------------------------------------------------------------------

export interface UseCallReturn {
  state: CallState;
  media: CallMedia;
  peer?: CallPeerProfile;
  /** Bắt đầu cuộc gọi trong conv (1-1). Contract: ChatHeader chỉ cần
   *  router.push(`/call/${convId}?media=video`) — page tự gọi start(). */
  start: (convId: string, media: CallMedia) => void;
  accept: () => void;
  decline: () => void;
  hangup: () => void;
  toggleMute: () => void;
  toggleCam: () => void;
}

type Engine = Omit<UseCallReturn, "state" | "media" | "peer">;

let engineImpl: Engine | null = null;
let enginePromise: Promise<Engine | null> | null = null;

/**
 * Lazy-load engine (lib/call/use-call.ts) — tránh circular import + đảm bảo
 * actions hoạt động kể cả khi caller chỉ import file này. Module use-call.ts
 * tự gọi _bindCallEngine() lúc eval xong.
 */
function ensureEngine(): Promise<Engine | null> {
  if (engineImpl) return Promise.resolve(engineImpl);
  enginePromise ??= import("@/lib/call/use-call")
    .then(() => engineImpl)
    .catch((err) => {
      console.warn("call engine load failed:", err);
      return null;
    });
  return enginePromise;
}

/** Gọi bởi lib/call/use-call.ts lúc module init — bind actions thật. */
export function _bindCallEngine(impl: Engine) {
  engineImpl = impl;
}

const actions: Engine = {
  start: (convId, media) =>
    void ensureEngine().then((e) => e?.start(convId, media)),
  accept: () => void ensureEngine().then((e) => e?.accept()),
  decline: () => void ensureEngine().then((e) => e?.decline()),
  hangup: () => void ensureEngine().then((e) => e?.hangup()),
  toggleMute: () => void ensureEngine().then((e) => e?.toggleMute()),
  toggleCam: () => void ensureEngine().then((e) => e?.toggleCam()),
};

export function useCall(): UseCallReturn {
  const state = useCallStore((s) => s.state);
  const media = useCallStore((s) => s.media);
  const peer = useCallStore((s) => s.peer);

  return {
    state,
    media,
    peer: peer ?? undefined,
    ...actions,
  };
}
