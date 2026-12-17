"use client";

// AppGate — mount trong (app)/layout:
// 1. proxy.ts đã chặn no-session → ở đây chỉ cần init chat store + unlock gate.
// 2. useChatStore.init(): auth uid → Dexie → subscribe user:{me} → refreshConversations.
// 3. !isUnlocked → UnlockScreen overlay (auto-prompt Face ID, fallback passphrase).

import { UnlockScreen } from "@/components/auth/UnlockScreen";
import { useChatStore } from "@/lib/stores/chat";
import { useUnlockStore } from "@/lib/stores/unlock";
import { useEffect } from "react";

export function AppGate() {
  const isUnlocked = useUnlockStore((s) => s.isUnlocked);
  const myProfile = useChatStore((s) => (s.me ? s.profiles[s.me] : undefined));

  useEffect(() => {
    void useChatStore.getState().init();
  }, []);

  if (isUnlocked) return null;
  return (
    <UnlockScreen
      displayName={myProfile?.name}
      avatarEmoji={myProfile?.emoji}
      avatarPath={myProfile?.avatarUrl}
    />
  );
}
