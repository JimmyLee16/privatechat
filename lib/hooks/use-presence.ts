"use client";

import { useEffect } from "react";
import {
  joinPresence,
  leavePresence,
  unwatchPresenceScope,
  usePresenceStore,
  watchPresenceScope,
  type PresenceState,
} from "../realtime/presence";
import { useChatStore } from "../stores/chat";

// ─────────────────────────────────────────────────────────────────────────────
// Scoped presence (M12) — online map từ các channel theo quan hệ:
// presence:dm:{pair} (auto cho mọi DM conv), presence:conv:{id} (conv đang
// mở — watch qua usePresenceScope), presence:fam:{id} (auto nếu có family).
// joinPresence ref-counted — mount ở bất kỳ màn nào có presence consumer.
// Hidden/offline → connection manager auto-leave; resume → re-track.
// Return type Record<userId, PresenceState> khớp mock store của A1.
// ─────────────────────────────────────────────────────────────────────────────

const EMPTY: Record<string, PresenceState> = {};

export function usePresence(): Record<string, PresenceState> {
  const me = useChatStore((s) => s.me);
  // Reciprocity Telegram-style (0037): show_presence=false → (a) không join
  // presence channel → người khác thấy mình offline; (b) mình cũng không thấy
  // trạng thái của ai (mọi peer render offline). Gate duy nhất ở hook này —
  // mọi consumer (ChatHeader, ConversationItem, info page, Avatar) đều qua đây.
  const showPresence = useChatStore((s) => s.showPresence);
  const online = usePresenceStore((s) => s.online);

  useEffect(() => {
    // cần auth uid trước — init store nếu hook mount trước useMessages
    void useChatStore.getState().init();
  }, []);

  useEffect(() => {
    // hidden → không join; đang join mà tắt → cleanup leavePresence (người
    // khác thấy mình offline trong ~30s web-socket timeout), bật lại → re-join.
    if (!me || !showPresence) return;
    joinPresence(me);
    return () => leavePresence();
  }, [me, showPresence]);

  if (!me || !showPresence) return EMPTY;
  return online;
}

/**
 * Join THÊM 1 scope channel ngoài auto scopes (dm convs + fam). Dùng cho
 * conv đang mở: group → convPresenceScope() trả presence:conv:{id}; dm →
 * pair channel (auto đã cover — watch thêm chỉ giữ channel sống nếu conv
 * bị filter khỏi list). null → no-op. Gate giống usePresence (reciprocity).
 * Hook tự joinPresence/leavePresence → dùng độc lập được (vd /family page).
 */
export function usePresenceScope(scope: string | null): void {
  const me = useChatStore((s) => s.me);
  const showPresence = useChatStore((s) => s.showPresence);

  useEffect(() => {
    if (!me || !showPresence) return;
    joinPresence(me); // đảm bảo trackedUser set trước khi watch
    if (scope) watchPresenceScope(scope);
    return () => {
      if (scope) unwatchPresenceScope(scope);
      leavePresence();
    };
  }, [me, showPresence, scope]);
}

export {
  convPresenceScope,
  convPresenceTopic,
  dmPresenceTopic,
  famPresenceTopic,
  onlineCount,
  presenceOf,
} from "../realtime/presence";
export type { PresenceState } from "../realtime/presence";
