"use client";

import { useEffect, useMemo } from "react";
import {
  useChatStore,
  type ConvSummary,
  type MsgStatus,
} from "../stores/chat";

// ─────────────────────────────────────────────────────────────────────────────
// Conversation list (Phase 8) — sorted desc theo last_message_at + unread badge
// + preview đã decrypt (memory-only; Dexie chỉ giữ ciphertext).
//
// Nguồn dữ liệu: fetch conversations + members/profiles + last-messages batch
// (KHÔNG subscribe postgres_changes mọi conv — scaling §1). Refresh khi: mount
// (throttle 30s), broadcast "new_message" trên user:{me}, resume (online/visible)
// và MỘT window-focus listener tập trung trong chat store.
// Dexie cache render trước → cold start instant + offline dùng được.
// Return = ConvSummary[] khớp shape ConvSummary của A1 (W3 swap import).
// ─────────────────────────────────────────────────────────────────────────────

const EMPTY: ConvSummary[] = [];

/** Throttle refresh-on-mount — 6 màn mount hook này, tránh spam query mỗi nav. */
const MOUNT_REFRESH_MS = 30_000;
let lastMountRefresh = 0;

export function useConversations(): ConvSummary[] {
  const conversations = useChatStore((s) => s.conversations);

  useEffect(() => {
    // init → subscribe user:{me} + refreshConversations (trong store.init)
    void useChatStore.getState().init();
    // SPA navigation không phát focus/visibility → mount tự refresh cho badge
    // unread tự lành khi quay lại /chats; throttle vì hook mount ở 6 màn.
    if (Date.now() - lastMountRefresh > MOUNT_REFRESH_MS) {
      lastMountRefresh = Date.now();
      void useChatStore.getState().refreshConversations();
    }
  }, []);

  return conversations ?? EMPTY;
}

/** List loading state + manual refresh (ngoài frozen contract). */
export function useConversationsMeta(): {
  loading: boolean;
  refresh: () => void;
} {
  const convsLoaded = useChatStore((s) => s.convsLoaded);
  return {
    loading: !convsLoaded,
    refresh: () => void useChatStore.getState().refreshConversations(),
  };
}

export interface LastMsgPreview {
  id: string;
  conv_id: string;
  sender_id: string;
  plaintext: string | null;
  status: MsgStatus;
  created_at: string;
  attachment?: { kind: "image" | "file" | "audio" };
}

/**
 * Tin cuối của conv — cho preview dòng list (khớp useLastMessage của mock).
 * Ưu tiên messages map đã load (đang trong conv); ngoài list dùng preview
 * trên ConvSummary (decrypted memory-only).
 */
export function useLastMessage(convId: string): LastMsgPreview | undefined {
  // Selectors trả stable refs/primitives — KHÔNG return object mới trong
  // selector (zustand + useSyncExternalStore → re-render loop).
  const lastMsg = useChatStore((s) => s.messages[convId]?.at(-1));
  const conv = useChatStore((s) =>
    s.conversations.find((c) => c.id === convId),
  );
  const peerReadCovered = useChatStore((s) => {
    if (!conv?.last_message_at || !s.me || conv.previewSenderId !== s.me)
      return false;
    const reads = Object.values(s.receipts[convId] ?? {});
    return reads.some((ts) => ts >= conv.last_message_at!);
  });

  return useMemo(() => {
    if (lastMsg) {
      return {
        id: lastMsg.id,
        conv_id: lastMsg.conv_id,
        sender_id: lastMsg.sender_id,
        plaintext: lastMsg.plaintext,
        status: lastMsg.status,
        created_at: lastMsg.created_at,
        attachment: lastMsg.attachment,
      };
    }
    if (!conv || !conv.last_message_at) return undefined;
    // status cho ticks: 'read' nếu peer đã receipt qua preview ts
    const status: MsgStatus = peerReadCovered ? "read" : "sent";
    return {
      id: `${convId}:last`,
      conv_id: convId,
      sender_id: conv.previewSenderId ?? "",
      plaintext: conv.previewLocked ? null : conv.preview,
      status,
      created_at: conv.last_message_at,
      attachment: conv.previewIsFile ? { kind: "file" as const } : undefined,
    };
  }, [lastMsg, conv, peerReadCovered, convId]);
}

export type { ConvSummary } from "../stores/chat";
