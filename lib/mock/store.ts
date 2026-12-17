"use client";
// Mock stores Phase 2 — implement đúng frozen interfaces (docs/work-plan.md):
//   useMessages(convId): { messages, send, sendTyping, markRead }
//   useCall(): { state, start(convId, media) }
// Wave 3: các components swap import "@/lib/mock/store" → "@/lib/stores/*" thật.
import { useCallback, useSyncExternalStore } from "react";
import {
  CONVERSATIONS,
  MESSAGES,
  PRESENCE,
  conversation,
  profile,
} from "./data";
import type { ConvSummary, Msg, PresenceState } from "./types";

/* ---------- Tiny external store ---------- */
type Listener = () => void;
const listeners = new Set<Listener>();
function emit() {
  listeners.forEach((l) => l());
}
function subscribe(l: Listener) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

interface MockState {
  conversations: ConvSummary[];
  messages: Record<string, Msg[]>;
  /** convId → userIds đang gõ (typing broadcast) */
  typing: Record<string, string[]>;
  presence: Record<string, PresenceState>;
}

const initialMessages = Object.fromEntries(
  Object.entries(MESSAGES).map(([k, v]) => [k, [...v]]),
);

let state: MockState = {
  conversations: CONVERSATIONS.map((c) => ({ ...c })),
  messages: initialMessages,
  typing: {},
  presence: { ...PRESENCE },
};

let seq = 0;
const nextId = () => `local-${++seq}-${Date.now().toString(36)}`;

/* ---------- Frozen: useMessages ---------- */
const EMPTY: Msg[] = [];

const AUTO_REPLIES = [
  "Ok ba/con nha 👍",
  "Hihi 😆",
  "Dạ dạ",
  "❤️❤️",
  "Để con xem đã nha",
  "Ok ok 😄",
];
const repliedOnce = new Set<string>();

export function useMessages(convId: string) {
  const messages = useSyncExternalStore(
    subscribe,
    () => state.messages[convId] ?? EMPTY,
    () => EMPTY,
  );

  const send = useCallback(
    (text: string, replyTo?: string | null) => {
      const msg: Msg = {
        id: nextId(),
        conv_id: convId,
        sender_id: "u-me",
        plaintext: text,
        status: "sending",
        created_at: new Date().toISOString(),
        reply_to: replyTo ?? null,
      };
      state = {
        ...state,
        messages: { ...state.messages, [convId]: [...(state.messages[convId] ?? EMPTY), msg] },
      };
      emit();

      // Giả lập delivery: sending → sent → read
      window.setTimeout(() => updateMsg(convId, msg.id, { status: "sent" }), 600);
      window.setTimeout(() => {
        updateMsg(convId, msg.id, { status: "read" });
        maybeAutoReply(convId);
      }, 1900);
    },
    [convId],
  );

  const sendTyping = useCallback(() => {
    // Broadcast typing — mock không cần làm gì (Phase 10 nối channel thật)
  }, []);

  const markRead = useCallback(() => {
    const conv = state.conversations.find((c) => c.id === convId);
    if (!conv || conv.unread === 0) return;
    state = {
      ...state,
      conversations: state.conversations.map((c) =>
        c.id === convId ? { ...c, unread: 0 } : c,
      ),
    };
    emit();
  }, [convId]);

  return { messages, send, sendTyping, markRead };
}

function updateMsg(convId: string, id: string, patch: Partial<Msg>) {
  const list = state.messages[convId];
  if (!list) return;
  state = {
    ...state,
    messages: {
      ...state.messages,
      [convId]: list.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    },
  };
  emit();
}

/** Toggle reaction ❤️/😂... của mình trên 1 tin (mock message_reactions) */
export function reactToMessage(convId: string, msgId: string, emoji: string) {
  const list = state.messages[convId];
  const msg = list?.find((m) => m.id === msgId);
  if (!msg) return;
  const rs = msg.reactions ?? [];
  const has = rs.some((r) => r.emoji === emoji && r.by === "u-me");
  updateMsg(convId, msgId, {
    reactions: has
      ? rs.filter((r) => !(r.emoji === emoji && r.by === "u-me"))
      : [...rs, { emoji, by: "u-me" }],
  });
}

/** Xoá/thu hồi tin của mình (mock) */
export function unsendMessage(convId: string, msgId: string) {
  const list = state.messages[convId];
  if (!list) return;
  state = {
    ...state,
    messages: { ...state.messages, [convId]: list.filter((m) => m.id !== msgId) },
  };
  emit();
}

/** Demo "alive": peer gõ rồi trả lời 1 lần/conv sau khi mình gửi */
function maybeAutoReply(convId: string) {
  const conv = conversation(convId);
  if (!conv || conv.kind !== "dm" || !conv.peerId || repliedOnce.has(convId)) return;
  if (state.presence[conv.peerId] !== "online") return;
  repliedOnce.add(convId);

  state = { ...state, typing: { ...state.typing, [convId]: [conv.peerId] } };
  emit();
  window.setTimeout(() => {
    state = { ...state, typing: { ...state.typing, [convId]: [] } };
    const reply: Msg = {
      id: nextId(),
      conv_id: convId,
      sender_id: conv.peerId!,
      plaintext: AUTO_REPLIES[Math.floor(Math.random() * AUTO_REPLIES.length)],
      status: "read",
      created_at: new Date().toISOString(),
    };
    state = {
      ...state,
      messages: { ...state.messages, [convId]: [...(state.messages[convId] ?? []), reply] },
    };
    emit();
  }, 1700);
}

/* ---------- Conversations ---------- */
export function useConversations(): ConvSummary[] {
  return useSyncExternalStore(subscribe, () => state.conversations, () => state.conversations);
}

/** Tin cuối của conv (preview dòng list) */
export function useLastMessage(convId: string): Msg | undefined {
  return useSyncExternalStore(
    subscribe,
    () => {
      const l = state.messages[convId];
      return l?.[l.length - 1];
    },
    () => {
      const l = initialMessages[convId];
      return l?.[l.length - 1];
    },
  );
}

export function useTyping(convId: string): string[] {
  return useSyncExternalStore(
    subscribe,
    () => state.typing[convId] ?? EMPTY_TYPING,
    () => EMPTY_TYPING,
  );
}
const EMPTY_TYPING: string[] = [];

/* ---------- Presence ---------- */
export function usePresence(): Record<string, PresenceState> {
  return useSyncExternalStore(subscribe, () => state.presence, () => state.presence);
}

export function presenceOf(
  presence: Record<string, PresenceState>,
  conv: ConvSummary,
): PresenceState | undefined {
  if (conv.kind === "dm" && conv.peerId) return presence[conv.peerId];
  // group: online nếu ≥1 member khác online
  const anyOnline = conv.memberIds.some(
    (id) => id !== "u-me" && presence[id] === "online",
  );
  return anyOnline ? "online" : undefined;
}

export function onlineCount(conv: ConvSummary): number {
  return conv.memberIds.filter(
    (id) => id !== "u-me" && state.presence[id] === "online",
  ).length;
}

/** Tên người gửi cho bubble group */
export function senderName(senderId: string): string {
  return profile(senderId).name;
}

/* ---------- Frozen: useCall ---------- */
export type CallState = "idle" | "ringing" | "connecting" | "active";
let callState: CallState = "idle";
const callListeners = new Set<Listener>();
function emitCall() {
  callListeners.forEach((l) => l());
}
function subscribeCall(l: Listener) {
  callListeners.add(l);
  return () => {
    callListeners.delete(l);
  };
}

export function useCall(): {
  state: CallState;
  start: (convId: string, media: "audio" | "video") => void;
} {
  const s = useSyncExternalStore(subscribeCall, () => callState, () => "idle" as CallState);
  const start = useCallback((convId: string, media: "audio" | "video") => {
    callState = "ringing";
    emitCall();
    window.setTimeout(() => {
      callState = "connecting";
      emitCall();
    }, 1200);
    window.setTimeout(() => {
      callState = "idle";
      emitCall();
      showToast(
        `${media === "video" ? "📹" : "📞"} ${media === "video" ? "Gọi video" : "Gọi thoại"} ${conversation(convId)?.name ?? ""} — WebRTC P2P nối ở Phase 11`,
      );
    }, 2400);
  }, []);
  return { state: s, start };
}

/* ---------- Toast (tiny event — dùng bởi components/ui/Toast) ---------- */
export interface ToastItem {
  id: number;
  text: string;
  icon?: string;
}
let toasts: ToastItem[] = [];
const toastListeners = new Set<Listener>();
let toastSeq = 0;

export function showToast(text: string, icon?: string) {
  const t = { id: ++toastSeq, text, icon };
  toasts = [...toasts, t];
  toastListeners.forEach((l) => l());
  window.setTimeout(() => {
    toasts = toasts.filter((x) => x.id !== t.id);
    toastListeners.forEach((l) => l());
  }, 3200);
}

export function useToasts(): ToastItem[] {
  return useSyncExternalStore(
    (l) => {
      toastListeners.add(l);
      return () => {
        toastListeners.delete(l);
      };
    },
    () => toasts,
    () => toasts,
  );
}
