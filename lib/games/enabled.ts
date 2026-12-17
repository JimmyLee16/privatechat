// enabled.ts — gate client-side theo child_controls.games_enabled.
//
// Pattern giống calls_enabled (use-call.ts): không có row controls → mặc
// định true (tài khoản lớn/parent không có controls row). Parent tắt ở
// /family/{id}/settings → con mất mọi entry point game ở client.
// Đây là gate UX — không phải security boundary (RLS vẫn cho đọc ván).

import { childControlsFor } from "../hooks/use-family";
import { useChatStore } from "../stores/chat";
import { useEffect, useState } from "react";

/** games_enabled của uid — true mặc định khi không có row. */
export async function gamesEnabledFor(uid: string): Promise<boolean> {
  const controls = await childControlsFor(uid).catch(() => null);
  return controls?.games_enabled !== false;
}

/**
 * useGamesEnabled — trạng thái game của user đang đăng nhập.
 * Trả null khi chưa load xong (UI nên ẩn mềm, không chặn).
 */
export function useGamesEnabled(): boolean | null {
  const me = useChatStore((s) => s.me);
  const [res, setRes] = useState<{ uid: string; v: boolean } | null>(null);

  useEffect(() => {
    if (!me) return;
    let alive = true;
    void gamesEnabledFor(me).then((v) => {
      if (alive) setRes({ uid: me, v });
    });
    return () => {
      alive = false;
    };
  }, [me]);

  return me && res?.uid === me ? res.v : null;
}
