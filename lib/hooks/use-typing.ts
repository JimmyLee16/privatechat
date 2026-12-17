"use client";

import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { useChatStore } from "../stores/chat";

// ─────────────────────────────────────────────────────────────────────────────
// Typing indicators (plan §Realtime — ephemeral, KHÔNG BAO GIỜ ghi DB)
// Incoming: ephemeral map trong chat store, expire 4s. Outgoing qua
// store.sendTyping (throttle 2s + auto stop sau 3s idle) — expose lại qua
// useMessages().sendTyping. Return type = string[] khớp mock store của A1.
// docs/scaling.md §2.
// ─────────────────────────────────────────────────────────────────────────────

const EMPTY: string[] = [];

/** userIds đang gõ trong conv (trừ mình). */
export function useTyping(convId: string | null): string[] {
  const me = useChatStore((s) => s.me);
  const users = useChatStore(
    useShallow((s) => {
      if (!convId) return EMPTY;
      const t = s.typing[convId];
      if (!t) return EMPTY;
      const now = Date.now();
      return Object.keys(t).filter((u) => u !== s.me && t[u] > now);
    }),
  );
  return me ? users : EMPTY;
}

/**
 * sendTyping stand-alone (composer không muốn cả useMessages).
 * Delegate vào store — throttle 2s + idle-stop 3s đã xử lý bên trong.
 */
export function useSendTyping(convId: string | null): () => void {
  useEffect(
    () => () => {
      if (convId) useChatStore.getState().sendStopTyping(convId);
    },
    [convId],
  );
  return () => {
    if (convId) useChatStore.getState().sendTyping(convId);
  };
}
