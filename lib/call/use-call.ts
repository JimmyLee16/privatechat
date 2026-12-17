// Call engine — state machine idle → ringing → connecting → active → (end) idle.
// Side-effect module: giữ RTCPeerConnection/MediaStream/timers/wakeLock ngoài
// zustand (non-serializable), store chỉ giữ reactive state (lib/stores/call.ts).
//
// Flow (generalplan §Call signaling chi tiết):
//   caller: start → insert call_logs(ringing) → offer HMAC-signed → broadcast
//           callsig:{call_id} (+ ping user:{callee}) → answer → P2P → active →
//           hangup → update call_logs(status, answered_at, ended_at)
//   callee: call_logs INSERT (postgres_changes) hoặc user:{id} broadcast
//           (MAC-signed + cross-check call_logs 'ringing' — H4) → ringing
//           overlay → accept → answer → active
//   ring timeout 120s → 'missed'; decline/busy/calls_enabled=false → 'declined'.
//
// H4 invariant: MỌI call signal phải có mac HMAC hợp lệ (HKDF(ECDH) giữa 2
// peer) — gửi lẫn nhận đều fail-closed khi thiếu signer/mac. Không gửi mac='',
// không accept unsigned, không ring khi không cross-check được call_logs row.

"use client";

import { useEffect } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  callsigTopic,
  getSupabase,
  onResumed,
  PRIVATE_CHANNELS,
  registerChannel,
} from "@/lib/realtime/channels";
import {
  _bindCallEngine,
  useCallStore,
  type CallEndReason,
  type CallPeerProfile,
} from "@/lib/stores/call";
import { useUnlockStore } from "@/lib/stores/unlock";
import {
  CallSignalingChannel,
  createCallSigner,
  sendIncomingPing,
  stripMac,
  subscribeCallInbox,
  type CallSignal,
  type SignalSigner,
} from "./signaling";
import { CallRTC, fetchIceServers, type CallMedia } from "./rtc";
import {
  applySpeakerPreference,
  attachRemoteAudio,
  detachRemoteAudio,
} from "./audio-route";
import { showToast } from "@/lib/push/toast";
import { quietStateNow } from "@/lib/utils/quiet";
import { getCallDeviceId } from "./device-id";

const RING_TIMEOUT_MS = 120_000; // 120s không nghe → missed
const OFFER_RETRY_MS = 4_000;
const OFFER_RETRY_MAX = 3;
const OFFER_WAIT_MS = 12_000; // callee chờ offer sau khi accept qua call_logs
const CONNECT_WATCHDOG_MS = 30_000; // connecting mãi (ICE disconnected) → failed
const RECONNECT_TIMEOUT_MS = 15_000; // ICE failed → restart + chờ hồi tối đa

// ---------------------------------------------------------------------------
// Engine internals (module-level singleton — 1 call tại 1 thời điểm)
// ---------------------------------------------------------------------------

let rtc: CallRTC | null = null;
let sig: CallSignalingChannel | null = null;
let signer: SignalSigner | null = null; // HMAC signer cho call hiện tại
let peerPubJwk: JsonWebKey | null = null;
let pendingOffer: CallSignal | null = null; // offer đến trước khi subscribe xong
const stashedOffers = new Map<string, CallSignal>(); // call_id → offer (inbox ping)
/** ICE tới khi rtc chưa tạo (callee đang ringing) — flush vào addIce sau initMedia. */
const earlyIce: RTCIceCandidateInit[] = [];
/** auth.uid() cache per-call — sendSignal/onSignal tránh getUser() mỗi signal. */
let cachedMe: string | null = null;
let ringTimer: ReturnType<typeof setTimeout> | null = null;
let offerTimer: ReturnType<typeof setInterval> | null = null;
let offerRetries = 0;
let offerWaitTimer: ReturnType<typeof setTimeout> | null = null;
let connectTimer: ReturnType<typeof setTimeout> | null = null;
/** Answer SDP đã gửi — cache để resend khi caller ping (answer-loss recovery). */
let lastAnswerSdp: string | null = null;
/** Session key (ice-ufrag) của offer đã/đang answer — retry cùng session
 *  (SDP drift vì candidate append) trùng key; iceRestart → ufrag mới. */
let appliedOfferKey: string | null = null;
/** acceptOffer đang chạy — offer khác đến giữa chừng xếp hàng, không song song. */
let answerInflight = false;
/** Offer SDP caller đã gửi — retry/resend gửi lại ĐÚNG chuỗi này (không đọc
 *  localDescription drift → callee tưởng offer mới, apply lại giữa ICE check). */
let sentOfferSdp: string | null = null;
/** Grace timer cho ICE disconnected — đổi mạng → restartIce thay vì chết. */
let disconnectTimer: ReturnType<typeof setTimeout> | null = null;
/** Hạn cuối chờ ICE restart hồi sau 'failed' — hết hạn → finalize. */
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
/** Re-entry guard — 2 lần start() song song tạo 2 call_logs + 2 channel. */
let startInflight = false;
let wakeLock: { release: () => Promise<void> } | null = null;
let visibilityHandler: (() => void) | null = null;
/** Callee device mà caller đã apply answer — arbitration cho decline/hangup/ICE. */
let answeredDev: string | null = null;
/** Lưới call_logs UPDATE cho incoming ringing; teardown cùng finalize. */
let unsubscribeCallLogStatus: (() => void) | null = null;

/** Shared supabase client (1 socket duy nhất — scaling §1, A4's manager). */
function client(): SupabaseClient {
  return getSupabase() as unknown as SupabaseClient;
}

const store = () => useCallStore.getState();

/** Chỉ log candidate TYPE, không log SDP/IP/address (metadata riêng tư). */
function candidateType(candidate?: RTCIceCandidateInit): string {
  return candidate?.candidate?.match(/\btyp\s+(host|srflx|prflx|relay)\b/)?.[1] ?? "unknown";
}

/** Session key của offer = ice-ufrag đầu tiên (fallback full SDP). */
function offerKey(sdp: string): string {
  return sdp.match(/^a=ice-ufrag:(\S+)/m)?.[1] ?? sdp;
}

// ---------------------------------------------------------------------------
// DB helpers (untyped — types/database.ts của A3 chưa land, fields theo db-schema)
// ---------------------------------------------------------------------------

async function myUserId(): Promise<string | null> {
  const { data } = await client().auth.getUser();
  return data.user?.id ?? null;
}

async function fetchProfile(userId: string): Promise<CallPeerProfile | null> {
  const { data } = await client()
    .from("profiles")
    .select(
      "id, username, display_name, avatar_emoji, avatar_bg, avatar_url, identity_public_key",
    )
    .eq("id", userId)
    .maybeSingle();
  return (data as CallPeerProfile | null) ?? null;
}

/** child_controls.calls_enabled của uid — true mặc định khi không có row. */
async function callsEnabled(uid: string): Promise<boolean> {
  const { data } = await client()
    .from("child_controls")
    .select("calls_enabled")
    .eq("child_id", uid)
    .maybeSingle();
  return (data as { calls_enabled: boolean } | null)?.calls_enabled !== false;
}

/** Check calls_enabled của peer qua helper server — cc_select chỉ cho self/parent
 *  đọc child_controls nên query trực tiếp row của peer sẽ cho kết quả sai. */
async function peerCallsAllowed(uid: string): Promise<boolean> {
  const { data, error } = await client().rpc("calls_allowed", { p_uid: uid });
  if (error) {
    console.warn("calls_allowed check failed:", error.message);
    return false; // fail-closed; cl_insert/callsig RLS vẫn là lớp enforcement cuối
  }
  return data === true;
}

interface ConversationCallGate {
  type: "dm" | "group";
  approval_pending: boolean;
}

/** Pending/missing/non-DM đều chặn call phía client (server RLS kiểm lại). */
async function conversationCallGate(
  convId: string,
): Promise<ConversationCallGate | null> {
  const { data, error } = await client()
    .from("conversations")
    .select("type, approval_pending")
    .eq("id", convId)
    .maybeSingle();
  if (error) {
    console.warn("conversation call gate failed:", error.message);
    return null;
  }
  return (data as ConversationCallGate | null) ?? null;
}

function conversationCallBlocked(gate: ConversationCallGate | null): boolean {
  return !gate || gate.type !== "dm" || gate.approval_pending;
}

/** Row quiet-hours của uid (bảng child_controls) — đúng shape quietStateNow
 *  cần (mirror is_quiet_blocked 0002+0008); null khi chưa có row → gate open. */
async function fetchQuietControls(
  uid: string,
): Promise<Parameters<typeof quietStateNow>[0]> {
  const { data } = await client()
    .from("child_controls")
    .select(
      "quiet_hours_enabled, quiet_from, quiet_to, quiet_timezone, quiet_days",
    )
    .eq("child_id", uid)
    .maybeSingle();
  return data as Parameters<typeof quietStateNow>[0];
}

/** DM: tìm member còn lại của conv. Group → null (roadmap SFU). */
async function resolveDmPeer(
  convId: string,
  me: string,
): Promise<{ peerId: string | null; others: number }> {
  const { data } = await client()
    .from("conversation_members")
    .select("user_id")
    .eq("conversation_id", convId)
    .neq("user_id", me);
  const ids = (data as { user_id: string }[] | null)?.map((r) => r.user_id) ?? [];
  return { peerId: ids[0] ?? null, others: ids.length };
}

async function insertCallLog(
  convId: string,
  caller: string,
  callee: string,
  media: CallMedia,
): Promise<string | null> {
  const { data, error } = await client()
    .from("call_logs")
    .insert({
      conversation_id: convId,
      caller_id: caller,
      callee_id: callee,
      media,
      status: "ringing",
      started_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error) {
    console.warn("insert call_logs failed:", error.message);
    return null;
  }
  return (data as { id: string } | null)?.id ?? null;
}

/** Caller update row khi kết thúc. RLS update policy cần caller_id=auth.uid()
 * (TODO A3: nếu migration thiếu update policy trên call_logs thì update này
 * no-op — metadata ringing sẽ stale; log warn để debug). */
async function updateCallLog(
  callId: string,
  patch: Record<string, string>,
): Promise<void> {
  const { error } = await client()
    .from("call_logs")
    .update(patch)
    .eq("id", callId);
  if (error) console.warn("update call_logs failed:", error.message);
}

// ---------------------------------------------------------------------------
// Signaling helpers
// ---------------------------------------------------------------------------

async function sendSignal(
  type: CallSignal["type"],
  extra: Partial<CallSignal> = {},
) {
  const s = store();
  if (!sig || !s.callId || !s.convId || !s.peer) return;
  // Fail-closed (H4): signer null = không derive được key với peer (locked /
  // thiếu pubkey) → KHÔNG bao giờ gửi signal không MAC lên dây.
  if (!signer) {
    console.warn("sendSignal blocked — no signer:", type);
    return;
  }
  const me = cachedMe ?? (await myUserId());
  if (!me) return;
  const base: Omit<CallSignal, "mac"> = {
    type,
    call_id: s.callId,
    conv_id: s.convId,
    from: me,
    to: s.peer.id,
    dev: getCallDeviceId(),
    media: s.media,
    ...extra,
  };
  const mac = await signer.sign(base);
  await sig.send({ ...base, mac });
}

/** Caller broadcast thiết bị vừa thắng answer. dev vẫn là caller device;
 *  accepted_dev là field riêng, được ký cùng toàn bộ payload. */
async function broadcastAcceptedDevice() {
  if (!answeredDev || store().direction !== "outgoing") return;
  await sendSignal("call.hangup", {
    reason: "answered_elsewhere",
    accepted_dev: answeredDev,
  });
}

/** Decline nhanh khi busy/disabled/quiet (giờ nghỉ) — channel tạm chỉ để gửi
 *  1 signal. Fail-closed (H4): thiếu signer → KHÔNG gửi decline không MAC —
 *  caller hết ring window → missed. ("quiet" đã có trong CallSignal.reason.) */
async function sendQuickDecline(
  convId: string,
  callId: string,
  to: string,
  reason: "busy" | "disabled" | "quiet",
) {
  const me = await myUserId();
  if (!me) return;
  const peer = await fetchProfile(to);
  const quickSigner = await createCallSigner(
    (peer?.identity_public_key as JsonWebKey | null) ?? null,
    convId,
  );
  if (!quickSigner) {
    console.warn("quick decline blocked — no signer:", reason);
    return;
  }
  const base: Omit<CallSignal, "mac"> = {
    type: "call.decline",
    call_id: callId,
    conv_id: convId,
    from: me,
    to,
    dev: getCallDeviceId(),
    reason,
  };
  const mac = await quickSigner.sign(base);
  // REST broadcast lên callsig:{callId} — channel tạm chỉ để gửi, không cần join.
  // Reuse channel nếu đã tồn tại (dedupe theo topic) thay vì tạo + xóa channel.
  const sb = client();
  const topic = callsigTopic(callId);
  const existing = sb
    .getChannels()
    .find((c) => c.topic === `realtime:${topic}`);
  const ch =
    existing ??
    sb.channel(topic, { config: { private: PRIVATE_CHANNELS } });
  try {
    await ch.httpSend("call.decline", {
      ...base,
      mac,
    } as unknown as Record<string, unknown>);
  } catch (err) {
    console.warn("quick decline send failed:", err);
  } finally {
    if (!existing) {
      try {
        await sb.removeChannel(ch);
      } catch {
        /* noop */
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Signal dispatch — chạy trên callsig:{call_id} channel (cả 2 chiều)
// ---------------------------------------------------------------------------

async function onSignal(raw: CallSignal) {
  if (!raw || typeof raw !== "object" || !raw.type) return;
  const me = cachedMe ?? (await myUserId());
  if (!me) return;

  // Echo của chính device bị bỏ; thiết bị anh em cùng account phải đi qua MAC
  // verify rồi mới được dùng cho answered/declined_elsewhere. Client cũ không
  // có dev → giữ echo-filter cũ (from === me → bỏ).
  const myDev = getCallDeviceId();
  const sibling =
    raw.from === me &&
    typeof raw.dev === "string" &&
    raw.dev.length > 0 &&
    raw.dev !== myDev;
  if (raw.from === me && !sibling) return;
  const callId = store().callId;
  if (raw.call_id && callId && raw.call_id !== callId) return;
  console.info("[call] signal-recv", raw.type);

  // MAC bắt buộc — fail-closed (H4). Signer null (mình locked / peer thiếu
  // pubkey) hoặc mac thiếu/sai → drop signal, KHÔNG apply SDP/ICE/state.
  // Không còn "degraded accept": unsigned = reject luôn, kể cả signer null.
  if (!signer || !raw.mac) {
    console.warn("drop call signal — not verifiable:", raw.type);
    return;
  }
  if (!(await signer.verify(stripMac(raw), raw.mac))) {
    console.warn("drop signal — bad mac:", raw.type);
    return;
  }

  // Đọc state SAU await — accept/onConnected/finalize có thể đã chạy trong
  // lúc verify (state chụp trước await từng đè active → connecting).
  const s = store();
  if (s.callId !== callId) return;

  if (sibling) {
    // Chỉ incoming ringing mới follow answer/decline của sibling. Không mở rộng
    // connecting: khi cả hai đã answer chỉ caller (accepted_dev) biết winner.
    if (s.direction === "incoming" && s.state === "ringing") {
      if (raw.type === "call.answer" && raw.sdp) {
        await finalize("answered_elsewhere", false);
        return;
      }
      if (
        raw.type === "call.decline" &&
        (raw.reason === "declined" ||
          raw.reason === "busy" ||
          raw.reason === "disabled" ||
          raw.reason === "quiet")
      ) {
        await finalize("declined_elsewhere", false);
        return;
      }
    }
    return;
  }

  // Caller chốt device đã answer. Ping từ device khác được xử lý riêng ở case
  // call.ping để late-joiner nhận accepted_dev; hangup của winner vẫn hợp lệ.
  if (
    s.direction === "outgoing" &&
    answeredDev &&
    typeof raw.dev === "string" &&
    raw.dev !== answeredDev &&
    (raw.type === "call.decline" ||
      raw.type === "call.hangup" ||
      raw.type === "call.ice")
  )
    return;

  switch (raw.type) {
    case "call.offer": {
      // Chỉ CALLEE nhận offer. Caller không bao giờ answer offer đến — 1 bên
      // duy nhất tạo offer (kể cả ICE restart) → không glare.
      if (s.direction !== "incoming") return;
      if (s.state !== "ringing" && s.state !== "connecting" && s.state !== "active")
        return;
      // Offer retry cùng session đã/đang answer → KHÔNG apply lại (re-apply
      // làm renegotiate giữa ICE check → failed); chỉ resend answer cache.
      if (raw.sdp && offerKey(raw.sdp) === appliedOfferKey) {
        if (lastAnswerSdp) await sendSignal("call.answer", { sdp: lastAnswerSdp });
        return;
      }
      pendingOffer = raw;
      store()._patch({ signalPhase: "offer-received" });
      // Chỉ answer khi local media sẵn sàng — tránh answer recvonly nếu
      // offer đến giữa chừng getUserMedia. Active = offer iceRestart của caller.
      if (
        (s.state === "connecting" && rtc?.localStream) ||
        (s.state === "active" && rtc)
      )
        await answerPendingOffer();
      return;
    }
    case "call.answer": {
      // Chỉ CALLER nhận answer (offer đầu hoặc offer iceRestart).
      if (s.direction !== "outgoing" || !rtc || !raw.sdp) return;
      let applied = false;
      try {
        applied = await rtc.setAnswer({ type: "answer", sdp: raw.sdp });
      } catch (err) {
        // SDP hỏng → không apply được; giữ ringing để chuỗi offer-retry cứu
        console.warn("setAnswer failed:", err);
        return;
      }
      // Duplicate/stale answer: setAnswer=false → KHÔNG chuyển Connecting giả,
      // KHÔNG stop offer retry. Chỉ applied answer mới cho ICE chạy.
      if (!applied) return;
      stopOfferRetry();
      // Cập nhật mọi lần setAnswer=true (kể cả ICE restart). Client cũ không dev
      // vẫn được gọi, nhưng không broadcast accepted_dev thiếu discriminator.
      answeredDev =
        typeof raw.dev === "string" && raw.dev.length > 0 ? raw.dev : null;
      store()._patch({ signalPhase: "answer-applied" });
      if (answeredDev) await broadcastAcceptedDevice();
      // Re-read: ICE có thể connected trong lúc setAnswer flush candidates →
      // đã active. Không bao giờ hạ active → connecting (+ watchdog kill 30s).
      if (store().state === "ringing") {
        store()._patch({ state: "connecting" });
        armConnectWatchdog();
      }
      return;
    }
    case "call.ice": {
      if (!raw.candidate) return;
      console.info("[call] recv-candidate", candidateType(raw.candidate));
      if (rtc) await rtc.addIce(raw.candidate);
      // rtc chưa tạo (callee đang ringing) — queue, flush sau initMedia
      else if (earlyIce.length < 50) earlyIce.push(raw.candidate);
      return;
    }
    case "call.decline": {
      // P0: decline tới sau answer-applied không được cắt call đã chốt. TUYỆT ĐỐI
      // không copy guard này sang hangup — winner cúp máy là tín hiệu hợp lệ.
      if (s.direction === "outgoing" && s.signalPhase === "answer-applied")
        return;
      // "quiet" = callee auto-decline vì giờ nghỉ — đã có trong union
      // CallSignal.reason + CallEndReason (H4 hygiene, bỏ cast workaround).
      const reason: CallEndReason =
        raw.reason === "disabled"
          ? "disabled"
          : raw.reason === "busy"
            ? "busy"
            : raw.reason === "quiet"
              ? "quiet"
              : "declined";
      await finalize(reason);
      return;
    }
    case "call.hangup": {
      if (s.direction === "incoming" && raw.reason === "answered_elsewhere") {
        // Winner phải tự lọc broadcast của caller; thiếu accepted_dev thì bỏ để
        // tránh tự sát. Máy ringing lẫn connecting-loser đều teardown im lặng.
        if (!raw.accepted_dev || raw.accepted_dev === myDev) return;
        await finalize("answered_elsewhere", false);
        return;
      }
      await finalize(raw.reason === "missed" ? "missed" : "hangup");
      return;
    }
    case "call.ping": {
      // Late-joiner ping sau khi caller đã chốt winner: resend accepted_dev,
      // không resendOffer (pc stable) để máy mới dừng ring ảo (K6/T9).
      if (
        s.direction === "outgoing" &&
        answeredDev &&
        typeof raw.dev === "string" &&
        raw.dev !== answeredDev
      ) {
        await broadcastAcceptedDevice();
        return;
      }
      // Callee chưa thấy offer — caller re-send; caller chưa thấy answer —
      // callee resend answer đã cache (answer-loss cover mọi trạng thái).
      // reason "failed" = callee báo ICE đứt khi active → caller ICE restart.
      if (s.direction === "outgoing" && rtc) {
        if (s.state === "active" && raw.reason === "failed") await iceRestartOffer();
        else await resendOffer();
      } else if (
        s.direction === "incoming" &&
        lastAnswerSdp &&
        rtc?.pc.localDescription?.type === "answer"
      ) {
        await sendSignal("call.answer", { sdp: lastAnswerSdp });
      }
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// Caller flow
// ---------------------------------------------------------------------------

async function start(convId: string, media: CallMedia) {
  // Re-entry: start đang chạy (chuỗi await mạng) → bỏ qua lần gọi thứ 2,
  // tránh 2 call_logs + 2 sig channel cùng lúc.
  if (startInflight) return;
  startInflight = true;
  try {
    await startInner(convId, media);
  } finally {
    startInflight = false;
  }
}

async function startInner(convId: string, media: CallMedia) {
  // Xoá endReason/mediaError STALE ngay — đầu hàm, trước mọi await mạng:
  // /call page mount thấy idle + reason cũ sẽ flash "kết thúc" và hẹn
  // auto-back trong khi start còn đang await (bug caller mất màn hình).
  store()._patch({ endReason: null, mediaError: false });
  if (store().state !== "idle") {
    // Call trước kẹt non-idle (watchdog miss → nuốt mọi click gọi — bug
    // "account không gọi được nữa"). User bấm gọi mới = intent rõ → reset.
    await finalize("failed", false);
    store()._patch({ endReason: null }); // finalize set lại reason → clear tiếp
  }
  const me = await myUserId();
  if (!me) return;
  cachedMe = me;

  // Gate phía caller: con bị tắt calls → không cho gọi (callee cũng auto-decline)
  if (!(await callsEnabled(me))) {
    useCallStore.getState()._patch({ endReason: "disabled" });
    showToast({ title: "Cuộc gọi đang bị tắt bởi phụ huynh" });
    return;
  }

  const gate = await conversationCallGate(convId);
  if (conversationCallBlocked(gate)) {
    showToast({
      title: gate?.approval_pending
        ? "Cuộc trò chuyện đang chờ phụ huynh duyệt"
        : "Không thể gọi trong cuộc trò chuyện này",
    });
    useCallStore.getState()._patch({ endReason: "failed" });
    return;
  }

  const { peerId, others } = await resolveDmPeer(convId, me);
  if (!peerId || others > 1) {
    showToast({
      title: others > 1 ? "Chỉ hỗ trợ gọi 1-1 thôi" : "Không có ai để gọi",
    });
    useCallStore.getState()._patch({ endReason: "failed" });
    return;
  }
  if (!(await peerCallsAllowed(peerId))) {
    showToast({ title: "Bên kia đang tắt cuộc gọi" });
    useCallStore.getState()._patch({ endReason: "disabled" });
    return;
  }
  const peer = await fetchProfile(peerId);
  if (!peer) {
    showToast({ title: "Không tải được thông tin người nhận" });
    useCallStore.getState()._patch({ endReason: "failed" });
    return;
  }
  peerPubJwk = (peer.identity_public_key as JsonWebKey | null) ?? null;
  signer = await createCallSigner(peerPubJwk, convId);
  // Fail-closed (H4): không signer → mọi signal sẽ không MAC → callee từ chối
  // hết. Abort TRƯỚC khi tạo call_logs row + ring bên kia.
  if (!signer) {
    showToast({
      title: "Không xác thực được tín hiệu cuộc gọi (thiếu khóa công khai của bên kia)",
    });
    useCallStore.getState()._patch({ endReason: "failed" });
    return;
  }

  const callId = await insertCallLog(convId, me, peerId, media);
  if (!callId) {
    showToast({ title: "Không bắt đầu được cuộc gọi" });
    useCallStore.getState()._patch({ endReason: "failed" });
    return;
  }

  store()._patch({
    state: "ringing",
    direction: "outgoing",
    callId,
    convId,
    peer,
    media,
    camOn: media === "video",
    muted: false,
    mediaError: false,
    endReason: null,
    connectionState: null,
    iceState: null,
    iceGatheringState: null,
    signalPhase: "idle",
    pathType: null,
  });

  // Media trước khi offer — fail → MicCamPrompt (retry resume)
  if (!(await initMedia())) return;

  // Signaling channel + offer — callsig:{callId} (channel riêng, persistent)
  if (sig) void sig.destroy(); // defensive
  sig = new CallSignalingChannel(callId, onSignal);
  const offer = await rtc!.createOffer();
  sentOfferSdp = offer.sdp ?? null;
  store()._patch({ signalPhase: "offer-sent" });
  await sendSignal("call.offer", { sdp: offer.sdp });
  // Fallback wakeup: ping user:{callee} mang theo SDP (missed broadcast/call_logs)
  const ping: Omit<CallSignal, "mac"> = {
    type: "call.incoming",
    call_id: callId,
    conv_id: convId,
    from: me,
    to: peerId,
    dev: getCallDeviceId(),
    sdp: offer.sdp,
    media,
  };
  // MAC bắt buộc (H4) — signer đã gate fail-closed ở trên, không bao giờ mac=''.
  const pingMac = await signer.sign(ping);
  void sendIncomingPing(peerId, { ...ping, mac: pingMac });
  // Push ping tới callee khi app đóng — fire-and-forget, không chặn signaling.
  // Server verify membership + resolve targets (DM → chỉ callee).
  void fetch("/api/messages/notify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      conv_id: convId,
      type: "call",
      call_id: callId,
      event_id: `call:${callId}`,
    }),
  }).catch(() => {});

  // Re-send offer tối đa 3 lần khi chưa có answer (broadcast không đảm bảo delivery)
  offerRetries = 0;
  offerTimer = setInterval(async () => {
    if (store().state !== "ringing" || offerRetries >= OFFER_RETRY_MAX) {
      stopOfferRetry();
      return;
    }
    offerRetries++;
    // Gửi lại ĐÚNG SDP đã gửi (đã bundled candidates sau gather) — không đọc
    // localDescription: chuỗi drift khiến callee apply lại offer giữa ICE
    // check. Candidate muộn vẫn đi trickle call.ice.
    await sendSignal("call.offer", { sdp: sentOfferSdp ?? offer.sdp });
  }, OFFER_RETRY_MS);

  ringTimer = setTimeout(() => {
    if (store().state === "ringing") {
      void sendSignal("call.hangup", { reason: "missed" });
      void finalize("missed");
    }
  }, RING_TIMEOUT_MS);
}

async function resendOffer() {
  if (!rtc || rtc.pc.signalingState !== "stable") {
    // vẫn đang chờ answer → re-send offer đã gửi (chuỗi cố định)
    const sdp = sentOfferSdp ?? rtc?.pc.localDescription?.sdp;
    if (sdp) await sendSignal("call.offer", { sdp });
  }
}

/** ICE restart — CHỈ caller gọi (1 bên duy nhất tạo offer → không glare).
 *  Offer iceRestart có ufrag mới → callee apply như offer mới + answer lại. */
async function iceRestartOffer() {
  if (store().direction !== "outgoing" || !rtc?.canRestartIce) return;
  try {
    const offer = await rtc.createOffer({ iceRestart: true });
    if (!offer.sdp) return;
    sentOfferSdp = offer.sdp;
    await sendSignal("call.offer", { sdp: offer.sdp });
  } catch (err) {
    console.warn("iceRestartOffer failed:", err);
  }
}

function stopOfferRetry() {
  if (offerTimer) {
    clearInterval(offerTimer);
    offerTimer = null;
  }
}

/**
 * Watchdog state 'connecting' — ICE 'disconnected' không được handle riêng và
 * 'failed' của connectionState có thể không bao giờ bắn (trước đây kẹt
 * 'connecting' vĩnh viễn → start() nuốt click → "không gọi được nữa").
 */
function armConnectWatchdog() {
  if (connectTimer) return;
  connectTimer = setTimeout(() => {
    connectTimer = null;
    const s = store();
    if (s.state === "connecting") {
      const detail =
        s.signalPhase !== "answer-applied" && s.direction === "outgoing"
          ? "Chưa áp dụng được phản hồi cuộc gọi"
          : s.iceState === "checking" || s.iceState === "new"
            ? "Không tạo được đường truyền ICE"
            : "Kết nối P2P thất bại";
      showToast({ title: `${detail} — thử gọi lại` });
      void finalize("failed");
    }
  }, CONNECT_WATCHDOG_MS);
}

// ---------------------------------------------------------------------------
// Callee flow — incoming detection + accept/decline
// ---------------------------------------------------------------------------

interface IncomingCallRow {
  id: string;
  conversation_id: string;
  caller_id: string;
  callee_id: string;
  media: CallMedia;
  status: string;
  started_at: string;
}

/** postgres_changes trên call_logs INSERT — incoming trigger chính. */
async function onCallLogInsert(me: string, row: IncomingCallRow) {
  if (!row || row.status !== "ringing" || row.callee_id !== me) return;
  // Stale row check — chỉ ring nếu call còn trong ring window
  if (Date.now() - new Date(row.started_at).getTime() > RING_TIMEOUT_MS) return;
  // Locked → defer: UnlockScreen che overlay + signer cần identity key (HMAC).
  // Recovery-on-unlock sẽ present lại nếu row còn 'ringing' trong window.
  if (!useUnlockStore.getState().isUnlocked) return;
  await presentIncoming(me, row);
}

/**
 * Cold-start / missed-event recovery — INSERT postgres_changes và broadcast
 * call.incoming đều là live events: app killed, suspend giết socket, hoặc user
 * unlock chậm đều làm mất trigger. Query lại call_logs 'ringing' trong window —
 * đây là lý do "call chỉ đúng khi cả 2 in-app".
 */
async function recoverMissedRinging(me: string) {
  if (!useUnlockStore.getState().isUnlocked) return;
  if (store().state !== "idle") return; // đang trong call — không chen
  const since = new Date(Date.now() - RING_TIMEOUT_MS).toISOString();
  const { data, error } = await client()
    .from("call_logs")
    .select(
      "id, conversation_id, caller_id, callee_id, media, status, started_at",
    )
    .eq("callee_id", me)
    .eq("status", "ringing")
    .gte("started_at", since)
    .order("started_at", { ascending: false })
    .limit(1);
  if (error) {
    console.warn("recoverMissedRinging failed:", error.message);
    return;
  }
  const row = (data ?? [])[0] as IncomingCallRow | undefined;
  if (row) await onCallLogInsert(me, row);
}

/**
 * Broadcast fallback trên user:{me} — mang sẵn offer SDP.
 *
 * Fail-closed (H4): user:{me} là kênh broadcast mà MỌI authenticated peer
 * share conv đều ghi được (realtime_user_insert chỉ check shares_conversation_
 * with) — `signal.from` hoàn toàn client-controlled. Trước khi ring phải qua
 * 2 lớp:
 *   1. call_logs cross-check: phải tồn tại row `status='ringing'` với
 *      caller_id = signal.from (cl_insert buộc caller_id = auth.uid() →
 *      attacker không đúc row mạo danh người thân được).
 *   2. MAC: HMAC từ ECDH(my_priv, from_pub) — peer chưa có pubkey thì signer
 *      null → reject + toast (spam không qua được lớp 1 sẽ bị drop im lặng).
 * Sau đó mới stash + presentIncoming với row THẬT từ DB (không còn row tổng hợp).
 */
async function onInboxSignal(me: string, signal: CallSignal) {
  if (signal.type !== "call.incoming" || signal.to !== me) return;
  // Shape guard — input không tin cậy: cần đủ id để cross-check + verify
  if (!signal.call_id || !signal.from || !signal.conv_id) return;
  if (stashedOffers.size > 20) stashedOffers.clear(); // tránh leak map
  // Locked → không thể verify MAC (cần identity private key) → drop im lặng;
  // recovery-on-unlock sẽ present lại qua call_logs row thật (recoverMissedRinging).
  if (!useUnlockStore.getState().isUnlocked) return;

  const peer = await fetchProfile(signal.from);
  const verifySigner = await createCallSigner(
    (peer?.identity_public_key as JsonWebKey | null) ?? null,
    signal.conv_id,
  );

  // Lớp 1 — cross-check call_logs trước mọi state change (read-only query;
  // cl_select cho conv member đọc row, caller_id do server-bound policy đảm bảo)
  const { data, error } = await client()
    .from("call_logs")
    .select("id, conversation_id, caller_id, callee_id, media, status, started_at")
    .eq("id", signal.call_id)
    .eq("callee_id", me)
    .eq("caller_id", signal.from)
    .eq("status", "ringing")
    .order("started_at", { ascending: false })
    .limit(1);
  if (error) {
    console.warn("inbox signal cross-check failed:", error.message);
    return;
  }
  const row = ((data ?? [])[0] ?? null) as IncomingCallRow | null;
  if (!row) {
    console.warn("drop inbox signal — no matching ringing call_logs row");
    return;
  }

  // Lớp 2 — MAC: signer null → không thể verify bao giờ (peer chưa enroll key).
  // Chỉ toast khi call là thật (đã qua lớp 1) để không thành công cụ spam.
  if (!verifySigner) {
    if (store().state === "idle")
      showToast({
        title: "Không xác thực được tín hiệu cuộc gọi (thiếu khóa công khai của bên kia)",
      });
    return;
  }
  if (!signal.mac || !(await verifySigner.verify(stripMac(signal), signal.mac))) {
    console.warn("drop inbox signal — missing/bad mac");
    return;
  }

  // Verified cả 2 lớp — stash để presentIncoming/accept apply offer đã MAC-check
  stashedOffers.set(row.id, signal);
  if (store().state !== "idle") return;
  await presentIncoming(me, row);
}

/** Offer đã stash từ inbox ping (onInboxSignal đã verify MAC + call_logs).
 *  Verify LẠI bằng signer của call hiện tại — defense-in-depth (H4):
 *  thiếu signer / thiếu mac / mac sai → drop offer, KHÔNG apply. */
async function verifiedStashedOffer(
  callId: string | null,
): Promise<CallSignal | null> {
  if (!callId) return null;
  const stashed = stashedOffers.get(callId);
  if (!stashed) return null;
  if (!signer || !stashed.mac) {
    stashedOffers.delete(callId);
    return null;
  }
  if (!(await signer.verify(stripMac(stashed), stashed.mac))) {
    stashedOffers.delete(callId);
    return null;
  }
  return stashed;
}

function stopCallLogStatusWatch() {
  const unsubscribe = unsubscribeCallLogStatus;
  unsubscribeCallLogStatus = null;
  unsubscribe?.();
}

/** Dự phòng khi một thiết bị miss broadcast answered/declined của sibling.
 *  Chỉ áp cho incoming ringing — máy đã accept (connecting/active) không bị
 *  UPDATE answered của caller đánh rơi đúng lúc ICE đang hoàn tất. */
function watchCallLogStatus(callId: string) {
  stopCallLogStatusWatch();
  unsubscribeCallLogStatus = registerChannel({
    topic: `call-log-status:${callId}`,
    options: { config: { private: false } },
    persistent: true,
    setup: (ch) =>
      ch.on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "call_logs",
          filter: `id=eq.${callId}`,
        },
        (payload) => {
          const row = payload.new as IncomingCallRow;
          const current = store();
          if (
            current.direction === "incoming" &&
            current.state === "ringing" &&
            current.callId === callId &&
            row.status !== "ringing"
          ) {
            // Cả hai reason đều silent; non-answered gom về declined_elsewhere
            // để hội tụ UI mà không phát toast nhỡ/lỗi sai.
            void finalize(
              row.status === "answered"
                ? "answered_elsewhere"
                : "declined_elsewhere",
              false,
            );
          }
        },
      ),
  });
}

async function presentIncoming(me: string, row: IncomingCallRow) {
  // Pending phải chặn trước cả busy-decline/ring; RLS callsig cũng deny nên
  // không gửi signal nhằm "cứu" một call không được authorize.
  const gate = await conversationCallGate(row.conversation_id);
  if (conversationCallBlocked(gate)) return;

  const s = store();
  if (s.state !== "idle") {
    // Đang trong call khác → auto busy decline
    if (s.convId !== row.conversation_id || s.callId !== row.id)
      void sendQuickDecline(row.conversation_id, row.id, row.caller_id, "busy");
    return;
  }
  cachedMe = me;

  // callee gate: cả hai phía phải đang được phép gọi (plan §1.3/C3). Peer
  // check qua calls_allowed vì RLS không cho đọc child_controls của nhau.
  const [selfAllowed, callerAllowed] = await Promise.all([
    callsEnabled(me),
    peerCallsAllowed(row.caller_id),
  ]);
  if (!selfAllowed || !callerAllowed) {
    await sendQuickDecline(row.conversation_id, row.id, row.caller_id, "disabled");
    return;
  }
  // callee gate: giờ nghỉ (quiet hours) → auto-decline TRƯỚC khi ring, không
  // hiện incoming UI. Mirror is_quiet_blocked (0002+0008) qua quietStateNow —
  // server đã chặn message/push trong khung cấm, giờ chặn cả ring.
  if (quietStateNow(await fetchQuietControls(me)).blocked) {
    await sendQuickDecline(row.conversation_id, row.id, row.caller_id, "quiet");
    return;
  }

  const peer = await fetchProfile(row.caller_id);
  if (!peer) return;
  peerPubJwk = (peer.identity_public_key as JsonWebKey | null) ?? null;
  signer = await createCallSigner(peerPubJwk, row.conversation_id);
  // Fail-closed (H4) — chốt chặn cho MỌI path present (call_logs INSERT,
  // recover, inbox): không signer → không thể verify signaling của call này
  // → không ring (unsigned offer/ice sẽ bị drop hết, ring chỉ gây rối).
  if (!signer) {
    showToast({
      title: "Không xác thực được tín hiệu cuộc gọi (thiếu khóa công khai của bên kia)",
    });
    return;
  }

  store()._patch({
    state: "ringing",
    direction: "incoming",
    callId: row.id,
    convId: row.conversation_id,
    peer,
    media: row.media,
    camOn: row.media === "video",
    muted: false,
    mediaError: false,
    endReason: null,
    connectionState: null,
    iceState: null,
    iceGatheringState: null,
    signalPhase: "idle",
    pathType: null,
  });

  // Lưới server-authoritative cho miss-broadcast; finalize teardown subscription.
  watchCallLogStatus(row.id);

  // Join callsig:{call_id} ngay — bắt offer/ice sớm (channel riêng, persistent)
  if (sig) void sig.destroy(); // defensive — không nên còn sig khi idle
  sig = new CallSignalingChannel(row.id, onSignal);
  pendingOffer = await verifiedStashedOffer(row.id);
  if (pendingOffer) store()._patch({ signalPhase: "offer-received" });
  // Luôn ping sau khi join: thiếu offer thì caller re-send; đã có offer stash
  // nhưng lỡ accepted_dev broadcast thì caller vẫn trả arbitration cho late-joiner.
  void sig.waitReady().then(() => sendSignal("call.ping"));

  // Auto-miss khi hết ring window — trừ thời gian đã trôi từ started_at
  // (recovery path có thể present muộn — không ring ảo thêm full window).
  const elapsed = Date.now() - new Date(row.started_at).getTime();
  const remain = Math.max(5_000, RING_TIMEOUT_MS - elapsed);
  ringTimer = setTimeout(() => {
    if (store().state === "ringing" && store().direction === "incoming") {
      void finalize("missed");
    }
  }, remain);
}

async function accept() {
  const s = store();
  if (s.state !== "ringing" || s.direction !== "incoming" || !s.callId) return;

  const me = await myUserId();
  if (!me || !s.convId || !s.peer) return;
  // Re-check ngay lúc accept: pending/calls_enabled có thể đổi sau lúc ring.
  const gate = await conversationCallGate(s.convId);
  if (conversationCallBlocked(gate)) {
    await finalize("declined", false);
    return;
  }
  const [selfAllowed, callerAllowed] = await Promise.all([
    callsEnabled(me),
    peerCallsAllowed(s.peer.id),
  ]);
  if (!selfAllowed || !callerAllowed) {
    await sendSignal("call.decline", { reason: "disabled" });
    await finalize("declined", false);
    return;
  }

  store()._patch({ state: "connecting" });
  armConnectWatchdog();
  acquireWakeLock();

  if (!(await initMedia())) return;

  if (!sig && s.callId) sig = new CallSignalingChannel(s.callId, onSignal);

  // Re-check stash — ping có thể đến sau khi call_logs INSERT đã presentIncoming
  // (pendingOffer đọc stash 1 lần → race để offer nằm lại trong stash).
  pendingOffer ??= await verifiedStashedOffer(s.callId);
  if (pendingOffer?.sdp) {
    await answerPendingOffer();
  } else {
    // Chờ offer — ping caller + timeout
    await sendSignal("call.ping");
    offerWaitTimer = setTimeout(async () => {
      if (store().state === "connecting" && !pendingOffer) {
        showToast({ title: "Không nhận được tín hiệu gọi" });
        await finalize("failed");
      }
    }, OFFER_WAIT_MS);
  }
}

async function answerPendingOffer() {
  // Đang answer → giữ pendingOffer, lần hiện tại xong sẽ xử lý tiếp (serial).
  if (answerInflight || !rtc) return;
  const offer = pendingOffer;
  pendingOffer = null;
  if (!offer?.sdp) return;
  // Đánh dấu TRƯỚC await — offer retry cùng session đến trong lúc chờ ICE
  // gather bị dedupe thay vì chạy acceptOffer lần 2 trên cùng pc.
  const key = offerKey(offer.sdp);
  if (key === appliedOfferKey) return;
  appliedOfferKey = key;
  answerInflight = true;
  try {
    const answer = await rtc.acceptOffer({ type: "offer", sdp: offer.sdp });
    if (answer.type !== "answer" || !answer.sdp) {
      throw new Error(`unexpected local SDP type: ${answer.type}`);
    }
    lastAnswerSdp = answer.sdp; // bundled candidates sau ICE gather
    store()._patch({ signalPhase: "answer-sent" });
    await sendSignal("call.answer", { sdp: answer.sdp });
    if (offerWaitTimer) clearTimeout(offerWaitTimer);
  } catch (err) {
    console.warn("answerPendingOffer failed:", err);
    answerInflight = false;
    await finalize("failed");
    return;
  }
  answerInflight = false;
  // Offer session khác (iceRestart) đến trong lúc answer → xử lý tiếp.
  if (pendingOffer) await answerPendingOffer();
}

async function decline() {
  const s = store();
  // Caller hủy khi đang ringing → coi như hangup (update call_logs missed)
  if (s.direction === "outgoing") return hangup();
  if (s.direction === "incoming" && s.state === "ringing") {
    await sendSignal("call.decline", { reason: "declined" });
  }
  await finalize("declined", /* updateDb */ false);
}

// ---------------------------------------------------------------------------
// Shared teardown / controls
// ---------------------------------------------------------------------------

async function hangup() {
  await sendSignal("call.hangup", { reason: "hangup" });
  await finalize(store().activeSince ? "answered" : "hangup");
}

function toggleMute() {
  const next = !store().muted;
  rtc?.setMuted(next);
  store()._patch({ muted: next });
}

function toggleCam() {
  const next = !store().camOn;
  rtc?.setCameraOn(next);
  store()._patch({ camOn: next });
}

function toggleSpeaker() {
  const next = !store().speakerOn;
  store()._patch({ speakerOn: next });
  // Trong click gesture — iOS 26 cần gesture cho lần setSinkId đầu tiên.
  void applySpeakerPreference(next);
}

/** Grace cho ICE disconnected → restartIce. Đổi mạng (WiFi↔4G, NAT
 *  rebinding) làm pc disconnected chứ không phải failed — trước đây không
 *  handle → call zombie "active" nhưng không có audio. CHỈ caller tạo
 *  offer iceRestart; callee báo caller qua ping reason "failed" (không glare). */
function onDisconnected() {
  if (disconnectTimer) return;
  disconnectTimer = setTimeout(() => {
    disconnectTimer = null;
    const s = store();
    if (s.state !== "active") return; // connecting: watchdog lo, chưa có session
    console.warn("[call] ICE disconnected — restart");
    if (s.direction === "outgoing") void iceRestartOffer();
    else void sendSignal("call.ping", { reason: "failed" });
  }, 4_000);
}

function clearDisconnectTimer() {
  if (disconnectTimer) {
    clearTimeout(disconnectTimer);
    disconnectTimer = null;
  }
}

/** ICE 'failed' (đổi mạng thường nhảy thẳng đây, bỏ qua 'disconnected') —
 *  restart NGAY nếu session đã thiết lập, chờ RECONNECT_TIMEOUT_MS hồi.
 *  Chưa có session (answer chưa apply) → finalize nhanh như cũ. */
function onFailed() {
  const s = store();
  if (s.state !== "active" && s.state !== "connecting") return;
  console.warn("[call] ICE failed — thử restart");
  let attempted = false;
  if (s.direction === "outgoing") {
    if (rtc?.canRestartIce) {
      void iceRestartOffer();
      attempted = true;
    }
  } else if (rtc?.pc.localDescription?.type === "answer") {
    void sendSignal("call.ping", { reason: "failed" });
    attempted = true;
  }
  if (attempted) armReconnectTimer();
  else void finalize("failed");
}

function armReconnectTimer() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    const s = store();
    if (s.state === "active" || s.state === "connecting")
      void finalize("failed");
  }, RECONNECT_TIMEOUT_MS);
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

/** Production fetchIceServers ném khi TURN thiếu/không khả dụng → không tạo
  *  được pc (call qua NAT đối xứng sẽ chết). Thay vì để rejection lan ra
  *  void start()/void accept() (unhandled + kẹt UI ringing/connecting), toast
  *  rõ lý do + báo caller (nếu incoming, đỡ ring ảo 120s) + finalize để UI
  *  đóng qua endReason. Development không bao giờ ném — STUN-only fallback
  *  trong rtc.ts giữ nguyên, đường này không chạy. */
async function abortCallIceUnavailable() {
  showToast({
    title: "Không lấy được cấu hình cuộc gọi từ máy chủ — thử lại nhé",
  });
  if (store().direction === "incoming") {
    void sendSignal("call.hangup", { reason: "hangup" });
  }
  await finalize("failed", true, true);
}

/** getUserMedia — true nếu ok; false → mediaError flag (MicCamPrompt retry).
  *  Cũng là nơi fetch ICE servers (khi rtc còn null): fetch ném ở production →
  *  abortCallIceUnavailable thay vì throw lan ra caller. */
async function initMedia(): Promise<boolean> {
  const s = store();
  if (!rtc) {
    // ICE servers (STUN + TURN creds) lấy từ server. Production fail-closed:
    // fetch ném → dừng call rõ ràng (abortCallIceUnavailable). Dev fetch fail
    // → rtc.ts tự trả STUN-only, không ném.
    let iceServers: RTCIceServer[];
    try {
      iceServers = await fetchIceServers();
    } catch (err) {
      console.warn("fetchIceServers failed:", err);
      await abortCallIceUnavailable();
      return false;
    }
    rtc = new CallRTC({
      iceServers,
      onIceCandidate: (c) => {
        const json = c.toJSON();
        console.info("[call] send-candidate", candidateType(json));
        void sendSignal("call.ice", { candidate: json });
      },
      onIceCandidateError: (e) =>
        console.warn("[call] ICE candidate error:", e.errorText),
      onTrack: (stream, track) => {
        store()._patch({ remoteStream: stream, remoteTick: Date.now() });
        if (track.kind === "audio") attachRemoteAudio(stream);
      },
      onConnectionState: (cs) => {
        store()._patch({ connectionState: cs });
        console.info("[call] connection-state", cs);
        if (cs === "connected") {
          clearDisconnectTimer();
          clearReconnectTimer();
          void onConnected();
          // Log đường truyền thật (srflx/host = P2P qua STUN, relay = TURN) —
          // kể cả sau ICE restart (cs connected bắn lại, onConnected skip vì
          // đã active nhưng path vẫn được log).
          const r = rtc;
          void r?.describeSelectedPath().then((p) => {
            console.info("[call] path", p);
            store()._patch({ pathType: p });
          });
        } else if (cs === "disconnected") {
          onDisconnected();
        } else if (cs === "failed") {
          // Đổi mạng (4G↔WiFi) thường nhảy thẳng failed, bỏ qua disconnected —
          // restart ngay thay vì finalize (bug cũ: call chết trước khi restart).
          onFailed();
        } else if (cs === "closed") {
          void finalize("failed");
        }
      },
      onIceConnectionState: (cs) => {
        store()._patch({ iceState: cs });
        console.info("[call] ice-state", cs);
        // Dup coverage — vài trình duyệt chỉ bắn iceConnectionState
        if (cs === "disconnected") onDisconnected();
        if (cs === "failed") onFailed();
        if (cs === "connected" || cs === "completed") {
          clearDisconnectTimer();
          clearReconnectTimer();
        }
      },
      onIceGatheringState: (gs) => {
        store()._patch({ iceGatheringState: gs });
        console.info("[call] ice-gathering", gs);
      },
    });
    // Flush ICE đến trước khi rtc tồn tại (callee ringing — candidates bị drop
    // trước đây → peer thiếu remote candidates → kết nối thất bại).
    for (const c of earlyIce.splice(0)) void rtc.addIce(c);
  }
  try {
    const local = await rtc.initLocalMedia(s.media);
    store()._patch({ localStream: local, mediaError: false });
    return true;
  } catch (err) {
    console.warn("getUserMedia failed:", err);
    store()._patch({ mediaError: true });
    return false;
  }
}

/** MicCamPrompt "Thử lại" — resume flow sau khi getUserMedia fail. */
async function retryMedia() {
  store()._patch({ mediaError: false });
  const s = store();
  if (!(await initMedia())) return;
  // sig có thể chưa tồn tại (media fail trước khi tới bước signaling)
  if (!sig && s.callId) sig = new CallSignalingChannel(s.callId, onSignal);
  if (s.direction === "incoming" && s.state === "connecting") {
    pendingOffer ??= await verifiedStashedOffer(s.callId);
    if (pendingOffer?.sdp) await answerPendingOffer();
    else await sendSignal("call.ping");
  } else if (s.direction === "outgoing" && s.state === "ringing" && rtc) {
    const offer = await rtc.createOffer();
    sentOfferSdp = offer.sdp ?? null;
    await sendSignal("call.offer", { sdp: offer.sdp });
  }
}

async function onConnected() {
  if (store().state === "active") return;
  if (connectTimer) {
    clearTimeout(connectTimer);
    connectTimer = null;
  }
  const now = Date.now();
  store()._patch({ state: "active", activeSince: now });
  acquireWakeLock();
  // Caller ghi answered_at (row owner) — callee không update (RLS)
  const callId = store().callId;
  if (store().direction === "outgoing" && callId) {
    await updateCallLog(callId, {
      status: "answered",
      answered_at: new Date(now).toISOString(),
    });
  }
}

/** quiet=true: caller đã show toast riêng (vd. lỗi ICE/TURN) → finalize không
  *  toast thêm lần nữa (toast stack tối đa 4, tránh đè nhau). */
async function finalize(reason: CallEndReason, updateDb = true, quiet = false) {
  const s = store();
  const callId = s.callId;
  const wasCaller = s.direction === "outgoing";
  stopCallLogStatusWatch();

  // Update call_logs — metadata only (caller owns row)
  if (updateDb && wasCaller && callId) {
    const statusMap: Record<string, string> = {
      answered: "answered",
      // Caller tự cúp khi đang ringing → callee missed
      hangup: s.activeSince ? "answered" : "missed",
      declined: "declined",
      busy: "declined",
      disabled: "declined",
      quiet: "declined",
      missed: "missed",
      failed: "failed",
      media_denied: "failed",
    };
    await updateCallLog(callId, {
      status: statusMap[reason] ?? "failed",
      ended_at: new Date().toISOString(),
    });
  }

  // Toasts cho UI
  const label: Partial<Record<CallEndReason, string>> = {
    declined: "Đã từ chối cuộc gọi",
    busy: "Bên kia đang bận",
    disabled: "Bên kia đang tắt cuộc gọi",
    quiet: "Bên kia đang nghỉ 🌙",
    missed: s.direction === "incoming" ? "Cuộc gọi nhỡ" : "Không có người nghe",
    failed: "Cuộc gọi lỗi — thử lại nhé",
  };
  if (!quiet && label[reason])
    showToast({ title: label[reason]!, convId: s.convId ?? undefined });

  // Cleanup engine
  stopOfferRetry();
  if (ringTimer) clearTimeout(ringTimer);
  if (offerWaitTimer) clearTimeout(offerWaitTimer);
  if (connectTimer) clearTimeout(connectTimer);
  ringTimer = offerWaitTimer = connectTimer = null;
  pendingOffer = null;
  earlyIce.length = 0;
  cachedMe = null;
  lastAnswerSdp = null;
  appliedOfferKey = null;
  answerInflight = false;
  sentOfferSdp = null;
  answeredDev = null;
  clearDisconnectTimer();
  clearReconnectTimer();
  if (callId) stashedOffers.delete(callId);
  peerPubJwk = null;
  detachRemoteAudio();
  try {
    rtc?.destroy();
  } catch {
    /* noop */
  }
  rtc = null;
  signer = null;
  if (sig) {
    const ch = sig;
    sig = null;
    void ch.destroy();
  }
  releaseWakeLock();

  // endReason luôn set (kể cả hangup/answered) — UI dùng để biết call đã kết
  // thúc → đóng CallScreen. Chỉ toast cho các ending đáng chú ý. "quiet" giờ
  // nằm trong CallEndReason (H4 hygiene) — store nhận trực tiếp, caller UI
  // đọc toast "Bên kia đang nghỉ 🌙" ở trên.
  store()._reset(reason);
}

// ---------------------------------------------------------------------------
// WakeLock — giữ màn hình sáng khi đang gọi (plan §2.6)
// ---------------------------------------------------------------------------

async function acquireWakeLock() {
  try {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> };
    };
    wakeLock = (await nav.wakeLock?.request("screen")) ?? null;
    if (!visibilityHandler) {
      visibilityHandler = () => {
        if (
          document.visibilityState === "visible" &&
          (store().state === "active" || store().state === "connecting")
        ) {
          void acquireWakeLock();
        }
      };
      document.addEventListener("visibilitychange", visibilityHandler);
    }
  } catch {
    wakeLock = null;
  }
}

function releaseWakeLock() {
  try {
    void wakeLock?.release();
  } catch {
    /* noop */
  }
  wakeLock = null;
  if (visibilityHandler) {
    document.removeEventListener("visibilitychange", visibilityHandler);
    visibilityHandler = null;
  }
}

// ---------------------------------------------------------------------------
// Inbox subscription — mount 1 lần trong IncomingCall (self-mounting component)
// ---------------------------------------------------------------------------

/**
 * Subscribe incoming-call triggers: call_logs INSERT (postgres_changes) +
 * user:{me} broadcast fallback. Mount trong IncomingCall — tự unsubscribe unmount.
 */
export function useCallInbox() {
  useEffect(() => {
    const supabase = client();
    let disposed = false;
    let subscribed = false;
    let unsubLogs: (() => void) | null = null;
    let offInbox: (() => void) | null = null;
    let offAuth: (() => void) | null = null;
    let offUnlock: (() => void) | null = null;
    let offResume: (() => void) | null = null;

    const setup = async () => {
      const me = await myUserId();
      if (!me || disposed) {
        // Session chưa hydrate kịp (vừa redirect từ login) — thử lại khi
        // auth state đổi thay vì bỏ lỡ inbox cả session.
        if (!me && !disposed && !offAuth) {
          const { data } = supabase.auth.onAuthStateChange((ev) => {
            if (ev === "SIGNED_IN" && !subscribed) void setup();
          });
          offAuth = () => data.subscription.unsubscribe();
        }
        return;
      }
      subscribed = true;
      offAuth?.();
      offAuth = null;

      // postgres_changes trigger chính — persistent: channel sống qua
      // suspend-on-hidden (socket giữ mở), call vẫn ring khi tab nền.
      // KHÔNG private: postgres_changes auth qua table RLS; private join sẽ
      // check realtime.messages policy cho topic này (không có) → CHANNEL_ERROR.
      unsubLogs = registerChannel({
        topic: `call-logs-inbox:${me}`,
        options: { config: { private: false } },
        persistent: true,
        setup: (ch) =>
          ch.on(
            "postgres_changes",
            {
              event: "INSERT",
              schema: "public",
              table: "call_logs",
              filter: `callee_id=eq.${me}`,
            },
            (payload) =>
              void onCallLogInsert(me, payload.new as IncomingCallRow),
          ),
      });

      // Broadcast fallback trên user:{me} — mang sẵn offer SDP.
      offInbox = subscribeCallInbox(me, (signal) =>
        void onInboxSignal(me, signal),
      );

      // Recovery — INSERT/broadcast đã bắn lúc app chết/suspend/locked thì
      // không replay; query lại row 'ringing' trong window. Tự no-op khi
      // đang locked (presentIncoming cần identity key cho HMAC signer).
      void recoverMissedRinging(me);
      offResume ??= onResumed(() => void recoverMissedRinging(me));
      offUnlock ??= useUnlockStore.subscribe((u, prev) => {
        if (u.isUnlocked && !prev.isUnlocked) void recoverMissedRinging(me);
      });
    };

    void setup();

    return () => {
      disposed = true;
      unsubLogs?.();
      offInbox?.();
      offAuth?.();
      offUnlock?.();
      offResume?.();
    };
  }, []);
}

// ---------------------------------------------------------------------------
// Bind frozen interface — useCall() trong lib/stores/call.ts
// ---------------------------------------------------------------------------

_bindCallEngine({
  start: (convId, media) => void start(convId, media),
  accept: () => void accept(),
  decline: () => void decline(),
  hangup: () => void hangup(),
  toggleMute,
  toggleCam,
});

// Export trực tiếp cho components nội bộ (speaker toggle, retry media,
// quality probe cho chip "Kết nối yếu" trên CallScreen)
export const callEngine = {
  retryMedia: () => void retryMedia(),
  toggleSpeaker,
  getQuality: () => rtc?.getQuality() ?? Promise.resolve(null),
};
