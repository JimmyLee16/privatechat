// RTCPeerConnection wrapper — WebRTC 1-1 (audio/video), E2E transport (DTLS-SRTP).
// Media đi P2P, không qua server (generalplan §Call signaling chi tiết).
//
// ICE servers:
//   - STUN mặc định: stun:stun.l.google.com:19302
//   - TURN: /api/call/ice trả iceServers (Metered env TURN_* + Cloudflare
//     ephemeral creds) — creds không nằm trong client bundle.

export type CallMedia = "audio" | "video";

/** Version engine call — hiện trên CallScreen diagnostic + console, chứng minh
 *  thiết bị (iOS PWA/SW cache) đang chạy bundle mới. Bump mỗi lần sửa engine. */
export const CALL_ENGINE_VERSION = "2026-11-24.1";

/** Chờ ICE gather tối đa (ms) trước khi gửi offer/answer bundled candidates.
 *  0 = không chờ, trickle thuần như bản cũ (bisect regression). */
export const ICE_GATHER_WAIT_MS = 4_000;

export interface CallRTCOptions {
  iceServers?: RTCIceServer[];
  onIceCandidate?: (candidate: RTCIceCandidate) => void;
  /** Candidate gather fail — diagnostic (NAT/UDP chặn). */
  onIceCandidateError?: (err: RTCPeerConnectionIceErrorEvent) => void;
  onTrack?: (remoteStream: MediaStream, track: MediaStreamTrack) => void;
  onConnectionState?: (state: RTCPeerConnectionState) => void;
  onIceConnectionState?: (state: RTCIceConnectionState) => void;
  onIceGatheringState?: (state: RTCIceGatheringState) => void;
}

export interface CallQuality {
  /** Round-trip time (giây) — từ candidate-pair stats */
  rttMs: number | null;
  packetsLost: number;
  packetsReceived: number;
  jitterMs: number | null;
  /** 'good' | 'ok' | 'poor' — heuristic đơn giản cho chip chất lượng */
  rating: "good" | "ok" | "poor" | "unknown";
}

/** STUN dự phòng — nhiều nguồn vì 1 server unreachable = không có srflx. */
const DEFAULT_STUN: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];

/** TURN creds lấy từ /api/call/ice (server-side — không lộ trong bundle).
 *  Cache tối đa 50min NHƯNG luôn hết hạn sớm hơn expiresAt do route trả.
 *  Development fail/offline → STUN-only. Production ném lỗi rõ ràng, không
 *  silently biến route 5xx/response STUN-only thành call không có TURN. */
const ICE_CACHE_MS = 50 * 60_000;
let iceCache: { servers: RTCIceServer[]; expiresAt: number } | null = null;

function hasTurnServer(servers: RTCIceServer[]): boolean {
  return servers.some((server) => {
    if (!server || typeof server !== "object") return false;
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    return urls.some(
      (url) => typeof url === "string" && /^turns?:/i.test(url),
    );
  });
}

export async function fetchIceServers(): Promise<RTCIceServer[]> {
  if (iceCache && iceCache.expiresAt > Date.now()) return iceCache.servers;
  iceCache = null;
  const production = process.env.NODE_ENV === "production";
  try {
    const res = await fetch("/api/call/ice", {
      method: "POST",
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`[call/ice] route returned HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      iceServers?: RTCIceServer[];
      expiresAt?: number;
    };
    if (!Array.isArray(data.iceServers) || !data.iceServers.length) {
      throw new Error("[call/ice] route returned no ICE servers");
    }
    if (production && !hasTurnServer(data.iceServers)) {
      throw new Error("[call/ice] production response has no TURN server");
    }
    const now = Date.now();
    // Tương thích route cũ chưa trả expiresAt: vẫn cap 50min. Route mới
    // trả epoch-ms; không bao giờ giữ credential quá TTL server cấp.
    const serverExpiry = data.expiresAt ?? now + ICE_CACHE_MS;
    if (!Number.isFinite(serverExpiry) || serverExpiry <= now) {
      throw new Error("[call/ice] route returned an invalid expiry");
    }
    iceCache = {
      servers: data.iceServers,
      expiresAt: Math.min(serverExpiry, now + ICE_CACHE_MS),
    };
    return iceCache.servers;
  } catch (err) {
    if (production) {
      // Không nuốt lỗi thành STUN-only; caller phải dừng call rõ ràng.
      throw err instanceof Error
        ? err
        : new Error("[call/ice] route unavailable");
    }
    /* development offline → STUN-only */
  }
  return defaultIceServers();
}

export function defaultIceServers(): RTCIceServer[] {
  return [...DEFAULT_STUN];
}

export function getMediaConstraints(media: CallMedia): MediaStreamConstraints {
  return {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video:
      media === "video"
        ? {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            // Cap fps — 30fps trên 4G thổi băng thông → loss/đứng hình.
            frameRate: { ideal: 24, max: 30 },
            facingMode: "user",
          }
        : false,
  };
}

export class CallRTC {
  readonly pc: RTCPeerConnection;
  /** Stream local (mic/cam) — gán qua initLocalMedia() */
  localStream: MediaStream | null = null;
  /** Stream remote — stable reference, tracks được add khi ontrack */
  readonly remoteStream = new MediaStream();

  private pendingIce: RTCIceCandidateInit[] = [];
  private remoteReady = false;

  constructor(private opts: CallRTCOptions = {}) {
    this.pc = new RTCPeerConnection({
      iceServers: opts.iceServers ?? defaultIceServers(),
      bundlePolicy: "max-bundle",
      // 0 = cấu hình bản gọi được iOS↔browser; pool>0 là nghi can regression
      // Safari (chưa xác nhận) — giữ 0 cho tới khi test chứng minh ngược lại.
      iceCandidatePoolSize: 0,
    });
    console.info("[call] engine", CALL_ENGINE_VERSION);

    this.pc.onicecandidate = (e) => {
      if (e.candidate) this.opts.onIceCandidate?.(e.candidate);
    };
    this.pc.onicecandidateerror = (e) => this.opts.onIceCandidateError?.(e);
    // KHÔNG handle negotiationneeded: Safari dispatch sự kiện (từ addTrack
    // lúc accept) SAU setRemoteDescription → callee tự tạo offer mới, đè
    // localDescription rồi gửi nhầm SDP offer dưới nhãn call.answer → ICE
    // fail (regression iOS↔browser). Offer chỉ do engine tạo chủ động.
    this.pc.ontrack = (e) => {
      e.streams[0]?.getTracks().forEach((t) => this.remoteStream.addTrack(t));
      // Fallback nếu streams rỗng (một số client cũ)
      if (e.streams.length === 0) this.remoteStream.addTrack(e.track);
      this.opts.onTrack?.(this.remoteStream, e.track);
    };
    this.pc.onconnectionstatechange = () =>
      this.opts.onConnectionState?.(this.pc.connectionState);
    this.pc.oniceconnectionstatechange = () =>
      this.opts.onIceConnectionState?.(this.pc.iceConnectionState);
    this.pc.onicegatheringstatechange = () =>
      this.opts.onIceGatheringState?.(this.pc.iceGatheringState);
  }

  /** Xin mic/cam + add tracks vào PC. Gọi trước createOffer/acceptOffer. */
  async initLocalMedia(media: CallMedia): Promise<MediaStream> {
    const stream = await navigator.mediaDevices.getUserMedia(
      getMediaConstraints(media),
    );
    this.localStream = stream;
    stream.getTracks().forEach((t) => this.pc.addTrack(t, stream));
    // Cap bitrate video ~1.2Mbps — 720p30 không cap thổi ~2.5Mbps+ trên 4G.
    // Adaptive congestion control vẫn tự giảm thêm khi mạng xấu; cap chỉ
    // chặn trần lạm phát (Safari setParameters quirks → best-effort).
    if (media === "video") {
      const sender = this.pc
        .getSenders()
        .find((s) => s.track?.kind === "video");
      try {
        const params = sender?.getParameters();
        if (sender && params) {
          params.encodings ??= [{}];
          params.encodings.forEach((e) => {
            e.maxBitrate = 1_200_000;
          });
          void sender.setParameters(params).catch(() => {});
        }
      } catch {
        /* getParameters không hỗ trợ → bỏ qua */
      }
    }
    return stream;
  }

  /** Đợi ICE gather để SDP localDescription chứa host/srflx candidates.
   *  Trickle broadcast là ephemeral (peer chưa subscribe → mất candidate),
   *  nên bundled candidates trong SDP là fallback bắt buộc. Timeout tránh
   *  Safari/network lỗi làm treo màn gọi vô hạn. */
  private waitForIceGatheringComplete(
    timeoutMs = ICE_GATHER_WAIT_MS,
  ): Promise<void> {
    if (timeoutMs <= 0 || this.pc.iceGatheringState === "complete")
      return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.pc.removeEventListener("icegatheringstatechange", onState);
        resolve();
      };
      const onState = () => {
        if (this.pc.iceGatheringState === "complete") finish();
      };
      const timer = setTimeout(finish, timeoutMs);
      this.pc.addEventListener("icegatheringstatechange", onState);
    });
  }

  /** Snapshot localDescription SAU gathering (có bundled candidates) — CHỈ khi
   *  cùng type với SDP vừa tạo; khác type (bị thay giữa chừng) → fallback
   *  SDP gốc. Không bao giờ gửi nhầm offer làm answer hay ngược lại. */
  private localDescription(
    created: RTCSessionDescriptionInit,
  ): RTCSessionDescriptionInit {
    const desc = this.pc.localDescription;
    if (desc && desc.type === created.type && desc.sdp) {
      return { type: desc.type, sdp: desc.sdp };
    }
    console.warn("[call] localDescription type mismatch — dùng SDP gốc");
    return { type: created.type, sdp: created.sdp ?? "" };
  }

  /** Caller: tạo offer; trả SDP đã bundled candidates (trickle vẫn chạy).
   *  iceRestart=true → ufrag/pwd mới (đổi mạng giữa call). */
  async createOffer(
    opts: { iceRestart?: boolean } = {},
  ): Promise<RTCSessionDescriptionInit> {
    const offer = await this.pc.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: true,
      iceRestart: opts.iceRestart,
    });
    await this.pc.setLocalDescription(offer);
    await this.waitForIceGatheringComplete();
    const desc = this.localDescription(offer);
    console.info("[call] offer-candidates", (desc.sdp?.match(/^a=candidate:/gm) ?? []).length);
    return desc;
  }

  /** Callee: apply offer → tạo answer đã bundled candidates. */
  async acceptOffer(
    offer: RTCSessionDescriptionInit,
  ): Promise<RTCSessionDescriptionInit> {
    await this.pc.setRemoteDescription(offer);
    this.remoteReady = true;
    await this.flushPendingIce();
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await this.waitForIceGatheringComplete();
    const desc = this.localDescription(answer);
    console.info("[call] answer-candidates", (desc.sdp?.match(/^a=candidate:/gm) ?? []).length);
    return desc;
  }

  /** Apply answer. false = duplicate/stale answer, caller không được chuyển
   *  Connecting giả rồi stop retry. */
  async setAnswer(answer: RTCSessionDescriptionInit): Promise<boolean> {
    if (this.pc.signalingState !== "have-local-offer") return false;
    await this.pc.setRemoteDescription(answer);
    this.remoteReady = true;
    await this.flushPendingIce();
    return true;
  }

  /** ICE candidate từ peer — queue nếu remote description chưa set. */
  async addIce(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.remoteReady) {
      this.pendingIce.push(candidate);
      return;
    }
    try {
      await this.pc.addIceCandidate(candidate);
    } catch (err) {
      console.warn("addIceCandidate failed:", err);
    }
  }

  private async flushPendingIce() {
    const queued = this.pendingIce.splice(0);
    for (const c of queued) {
      try {
        await this.pc.addIceCandidate(c);
      } catch (err) {
        console.warn("addIceCandidate (queued) failed:", err);
      }
    }
  }

  /** ICE restart chỉ hợp lệ khi session đã thiết lập + stable (engine tự
   *  createOffer({iceRestart:true}) — không dùng pc.restartIce() vì nó đi
   *  qua negotiationneeded, đường đã bỏ ở trên). */
  get canRestartIce(): boolean {
    return this.remoteReady && this.pc.signalingState === "stable";
  }

  setMuted(muted: boolean) {
    this.localStream?.getAudioTracks().forEach((t) => (t.enabled = !muted));
  }

  setCameraOn(on: boolean) {
    this.localStream?.getVideoTracks().forEach((t) => (t.enabled = on));
  }

  /** Candidate pair đang dùng — log "[call] path srflx-relay" để biết
   *  thực tế đi STUN (host/srflx/prflx) hay TURN (relay). */
  async describeSelectedPath(): Promise<string> {
    try {
      const stats = await this.pc.getStats();
      let pairId: string | null = null;
      stats.forEach((r) => {
        const p = r as {
          type?: string;
          nominated?: boolean;
          state?: string;
        };
        if (p.type === "candidate-pair" && (p.nominated || p.state === "succeeded"))
          pairId ??= r.id;
      });
      if (!pairId) return "no-pair";
      const pair = stats.get(pairId) as unknown as {
        localCandidateId?: string;
        remoteCandidateId?: string;
      };
      const typeOf = (id?: string) => {
        if (!id) return "?";
        const c = stats.get(id) as unknown as { candidateType?: string };
        return c?.candidateType ?? "?";
      };
      return `${typeOf(pair.localCandidateId)}-${typeOf(pair.remoteCandidateId)}`;
    } catch {
      return "error";
    }
  }

  /** Stats → CallQuality (chip "Kết nối HD" trên UI). */
  async getQuality(): Promise<CallQuality> {
    try {
      const stats = await this.pc.getStats();
      let rttMs: number | null = null;
      let packetsLost = 0;
      let packetsReceived = 0;
      let jitterMs: number | null = null;

      stats.forEach((report) => {
        if (
          report.type === "candidate-pair" &&
          (report as { nominated?: boolean }).nominated &&
          typeof (report as { currentRoundTripTime?: number })
            .currentRoundTripTime === "number"
        ) {
          rttMs =
            ((report as { currentRoundTripTime: number })
              .currentRoundTripTime ?? 0) * 1000;
        }
        if (report.type === "inbound-rtp") {
          const r = report as {
            packetsLost?: number;
            packetsReceived?: number;
            jitter?: number;
          };
          packetsLost += r.packetsLost ?? 0;
          packetsReceived += r.packetsReceived ?? 0;
          if (typeof r.jitter === "number") jitterMs = r.jitter * 1000;
        }
      });

      const lossRatio =
        packetsReceived + packetsLost > 0
          ? packetsLost / (packetsReceived + packetsLost)
          : 0;
      const rating: CallQuality["rating"] =
        rttMs === null
          ? "unknown"
          : rttMs < 150 && lossRatio < 0.02
            ? "good"
            : rttMs < 400 && lossRatio < 0.08
              ? "ok"
              : "poor";
      return { rttMs, packetsLost, packetsReceived, jitterMs, rating };
    } catch {
      return {
        rttMs: null,
        packetsLost: 0,
        packetsReceived: 0,
        jitterMs: null,
        rating: "unknown",
      };
    }
  }

  /** Dọn sạch: stop tracks, đóng PC. Idempotent. */
  destroy() {
    try {
      this.localStream?.getTracks().forEach((t) => t.stop());
    } catch {
      /* noop */
    }
    this.localStream = null;
    this.remoteStream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        /* noop */
      }
      this.remoteStream.removeTrack(t);
    });
    try {
      this.pc.onicecandidate = null;
      this.pc.ontrack = null;
      this.pc.onconnectionstatechange = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.close();
    } catch {
      /* noop */
    }
  }
}
