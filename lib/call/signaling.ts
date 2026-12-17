// Call signaling qua Supabase Realtime broadcast — call.offer/answer/ice/hangup/decline.
// Mỗi signal kèm mac = HMAC-SHA256(key, canonicalJson(payload)),
//   key = HKDF-SHA256(ECDH(my_priv, peer_pub)) — lib/crypto/signal-hmac.ts (A2).
// Server/MITM không có private key → không forge được SDP/ICE giả (docs/crypto.md).
//
// Channels (A4, lib/realtime/channels.ts):
//   - callsig:{call_id} — call.* broadcast events, channel RIÊNG của call engine
//                   (registerChannel persistent). Không share conv:{id} với chat:
//                   realtime-js dedupe channel theo topic → share = chat layer
//                   (closeConv/dropTopic lúc navigate /call) giết signaling.
//   - user:{id}   — "call.incoming" ping fallback (mang SDP) khi call_logs miss.
//   - Gửi: httpSend (REST broadcast — không cần join), fallback ws send khi joined.

"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { createSignalSigner } from "@/lib/crypto/signal-hmac";
import {
  broadcastToUser,
  callsigTopic,
  onUserNotify,
  PRIVATE_CHANNELS,
  registerChannel,
} from "@/lib/realtime/channels";
import { useUnlockStore } from "@/lib/stores/unlock";
import type { CallMedia } from "./rtc";

export type CallSignalType =
  | "call.offer"
  | "call.answer"
  | "call.ice"
  | "call.hangup"
  | "call.decline"
  | "call.ping" // callee nhắc caller re-send offer (missed broadcast)
  | "call.incoming"; // ping user:{callee} kèm SDP — fallback cho call_logs insert

export interface CallSignal {
  type: CallSignalType;
  call_id: string;
  conv_id: string;
  from: string;
  to?: string;
  /** Sender device — nằm trong payload ký HMAC như mọi field khác. */
  dev?: string;
  /** Device callee được caller chọn sau khi answer được apply. */
  accepted_dev?: string;
  sdp?: string;
  media?: CallMedia;
  candidate?: RTCIceCandidateInit;
  reason?:
    | "hangup"
    | "declined"
    | "busy"
    | "disabled"
    | "missed"
    | "failed"
    | "quiet" // callee auto-decline vì giờ nghỉ (mirror is_quiet_blocked)
    | "answered_elsewhere"
    | "declined_elsewhere";
  mac?: string;
}

export type CallSignalHandler = (signal: CallSignal) => void;

export interface SignalSigner {
  sign: (payload: unknown) => Promise<string>;
  verify: (payload: unknown, mac: string) => Promise<boolean>;
}

/** Payload không-mac — sign/verify luôn trên phần này. */
export function stripMac(signal: CallSignal): Omit<CallSignal, "mac"> {
  const rest = { ...signal };
  delete rest.mac;
  return rest;
}

/**
 * Signer cho 1 call — null khi identity key locked / peer thiếu pubkey.
 * Caller PHẢI xử lý null fail-closed (H4): KHÔNG bao giờ gửi/accept signal
 * không MAC. Trả null thay vì throw để caller tự quyết UX abort (toast + end).
 */
export async function createCallSigner(
  peerPubJwk: JsonWebKey | null,
  convId: string,
): Promise<SignalSigner | null> {
  const priv = useUnlockStore.getState().identityKey?.privateKey;
  if (!priv || !peerPubJwk) return null;
  try {
    return await createSignalSigner(priv, peerPubJwk, convId);
  } catch (err) {
    console.warn("createCallSigner failed:", err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Callsignaling channel — callsig:{call_id}, channel riêng của call engine
// qua registerChannel (persistent: sống qua suspend-on-hidden và KHÔNG bị
// closeConv/dropTopic của chat giết khi navigate sang /call — bug cũ khi share
// conv:{id}).
// ---------------------------------------------------------------------------

export class CallSignalingChannel {
  /** Channel hiện tại — null khi suspended trước lúc attach (attach deferred). */
  private ch: RealtimeChannel | null = null;
  private joined: Promise<void>;
  private joinedResolve!: () => void;
  private unregister: () => void = () => {};

  constructor(
    callId: string,
    private onSignal: CallSignalHandler,
  ) {
    this.joined = new Promise<void>((resolve) => {
      this.joinedResolve = resolve;
    });
    setTimeout(() => this.joinedResolve(), 4000); // không block nếu subscribe chậm
    this.unregister = registerChannel({
      topic: callsigTopic(callId),
      options: {
        config: { private: PRIVATE_CHANNELS, broadcast: { self: false } },
      },
      persistent: true,
      setup: (ch) => {
        this.ch = ch;
        ch.on("broadcast", { event: "*" }, (p) => {
          const ev = (p as { event?: string }).event ?? "";
          // signal-recv log nằm trong engine onSignal — SAU filter echo
          // (httpSend REST broadcast về cả sender, self:false không áp dụng).
          if (ev.startsWith("call."))
            this.onSignal((p as unknown as { payload: CallSignal }).payload);
        });
      },
      onStatus: (status, err) => {
        console.info("[call] signal-channel", status);
        if (err) console.warn("[call] signal-channel-error", err.message);
        if (status === "SUBSCRIBED") this.joinedResolve();
      },
    });
  }

  /**
   * Gửi signal. Ưu tiên httpSend (REST broadcast — deliver tới mọi subscriber
   * của topic, không cần join channel); fallback ws send khi channel joined.
   */
  async send(signal: CallSignal) {
    console.info("[call] signal-send", signal.type);
    if (!this.ch) {
      // Channel chưa attach (suspended lúc register — attach deferred tới resume)
      await this.joined;
      if (!this.ch) return;
    }
    const ch = this.ch;
    try {
      await ch.httpSend(
        signal.type,
        signal as unknown as Record<string, unknown>,
      );
      return;
    } catch {
      // server cũ không có httpSend → fallback ws
    }
    try {
      if (ch.state !== "joined") await this.joined;
      await ch.send({
        type: "broadcast",
        event: signal.type,
        payload: signal,
      });
    } catch (err) {
      console.warn("call signal send failed:", err);
    }
  }

  destroy() {
    this.unregister(); // channel của riêng call — dropTopic gỡ hẳn
  }

  waitReady() {
    return this.joined;
  }
}

// ---------------------------------------------------------------------------
// Inbox user:{me} — nhận 'call.incoming' ping (fallback cho call_logs trigger)
// ---------------------------------------------------------------------------

/**
 * Bind call.incoming lên user channel chung qua shared notify bus
 * (channels.ts quản lý channel user:{me} — persistent qua suspend).
 */
export function subscribeCallInbox(
  _userId: string,
  onSignal: CallSignalHandler,
): () => void {
  return onUserNotify((event, payload) => {
    if (event === "call.incoming")
      onSignal((payload as { payload?: CallSignal }).payload ?? (payload as CallSignal));
  });
}

/** Ping "call.incoming" tới user:{callee} — REST broadcast, không cần join. */
export async function sendIncomingPing(calleeId: string, signal: CallSignal) {
  try {
    await broadcastToUser(calleeId, "call.incoming", {
      ...(signal as unknown as Record<string, unknown>),
    });
  } catch (err) {
    console.warn("incoming ping failed:", err);
  }
}
