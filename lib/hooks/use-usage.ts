"use client";

// use-usage.ts — screen-time client (0031): con tự đếm phút dùng app.
//
// • controls: fetch child_controls của chính mình (RLS cc_select — child đọc
//   được row mình) → enabled + limitMinutes. Parent / không có row →
//   enabled=false (gate tắt, pattern calls_enabled/games_enabled).
// • used: fetch child_usage_daily row hôm nay (ngày theo Asia/Ho_Chi_Minh —
//   khớp logic ngày trong RPC touch_usage). Mirror số phút xuống Dexie meta
//   "usage:{date}" — mount đọc mirror trước cho UI hiện ngay khi reload, rồi
//   TRUST server row đè lên; sau đó mỗi ping thành công +1 state + mirror.
// • Ping: setInterval 60s, chỉ chạy khi tab visible + enabled + me →
//   rpc touch_usage(p_delta=1). Sang ngày mới (giờ VN) → refetch theo ngày
//   mới, gate tự mở sau nửa đêm.
// Gate này là UX enforcement client-side — server vẫn cho nhắn tin khi vượt
// hạn (MVP, giống games_enabled). Fail-open: lỗi mạng → không khoá.

import { useCallback, useEffect, useRef, useState } from "react";

import { getMeta, setMeta } from "@/lib/db";
import { getSupabase } from "@/lib/realtime/channels";
import { childControlsFor } from "@/lib/hooks/use-family";
import { useChatStore } from "@/lib/stores/chat";

/** "YYYY-MM-DD" hôm nay theo giờ VN — match touch_usage (0031). */
function vnToday(): string {
  return new Date().toLocaleDateString("sv-SE", {
    timeZone: "Asia/Ho_Chi_Minh",
  });
}

export interface MyUsage {
  /** phút đã dùng hôm nay (giờ VN) */
  usedMinutes: number;
  /** giới hạn phút/ngày; null = chưa đặt / không có */
  limitMinutes: number | null;
  /** screen_time_enabled của mình */
  enabled: boolean;
  /** enabled && có hạn && used >= hạn */
  exceeded: boolean;
  /** true cho tới khi controls + usage lần đầu tải xong */
  loading: boolean;
}

const IDLE: MyUsage = {
  usedMinutes: 0,
  limitMinutes: null,
  enabled: false,
  exceeded: false,
  loading: true,
};

const usageKey = (day: string) => `usage:${day}`;

/** Ghi usedMinutes mới + tính lại exceeded. */
function recompute(u: MyUsage, usedMinutes: number): MyUsage {
  return {
    ...u,
    usedMinutes,
    exceeded:
      u.enabled && u.limitMinutes != null && usedMinutes >= u.limitMinutes,
  };
}

/** useMyUsage — phút dùng hôm nay + giới hạn screen-time của user đang
 * đăng nhập (me từ chat store). Mount ở (app)/layout qua OverLimitGate. */
export function useMyUsage(): MyUsage {
  const me = useChatStore((s) => s.me);
  const [usage, setUsage] = useState<MyUsage>(IDLE);

  // snapshot mới nhất cho interval tick (tránh stale closure) — mọi update
  // đều đi qua apply() nên ref luôn đồng bộ state.
  const usageRef = useRef<MyUsage>(IDLE);
  const dayRef = useRef(vnToday());

  const apply = useCallback((next: MyUsage) => {
    usageRef.current = next;
    setUsage(next);
  }, []);

  const refresh = useCallback(
    async (uid: string) => {
      const day = vnToday();
      dayRef.current = day;

      // fast-path: mirror Dexie — UI có số ngay khi reload (server đè sau)
      const mirror = await getMeta(usageKey(day));
      const m = Number.parseInt(mirror ?? "", 10);
      if (!Number.isNaN(m)) apply(recompute(usageRef.current, m));

      const supabase = getSupabase();
      // Controls dùng chung cache với chat/games/filter; usage vẫn query riêng.
      const [ctrl, { data: row }] = await Promise.all([
        childControlsFor(uid).catch(() => null),
        // RLS: con đọc row usage của mình (parent cũng đọc được — unused ở đây)
        supabase
          .from("child_usage_daily")
          .select("minutes")
          .eq("child_id", uid)
          .eq("date", day)
          .maybeSingle(),
      ]);

      const used = row?.minutes ?? 0;
      // server là truth → đè mirror local
      await setMeta(usageKey(day), String(used));

      apply(
        recompute(
          {
            ...IDLE,
            enabled: ctrl?.screen_time_enabled === true,
            limitMinutes: ctrl?.screen_time_minutes ?? null,
            loading: false,
          },
          used,
        ),
      );
    },
    [apply],
  );

  // mount / me đổi → fetch controls + usage hôm nay
  useEffect(() => {
    if (!me) return;
    void refresh(me);
  }, [me, refresh]);

  // Ping 1 phút dùng mỗi 60s — chỉ khi tab visible + tính năng bật
  useEffect(() => {
    if (!me) return;
    const tick = async () => {
      // sang ngày mới (giờ VN) → refetch theo ngày mới (gate tự mở sau 00:00)
      if (vnToday() !== dayRef.current) {
        await refresh(me);
        return;
      }
      if (document.visibilityState !== "visible") return;
      if (!usageRef.current.enabled) return;
      const { error } = await getSupabase().rpc("touch_usage", { p_delta: 1 });
      if (error) return;
      const next = recompute(usageRef.current, usageRef.current.usedMinutes + 1);
      apply(next);
      await setMeta(usageKey(dayRef.current), String(next.usedMinutes));
    };
    const id = setInterval(() => void tick(), 60_000);
    return () => clearInterval(id);
  }, [me, refresh, apply]);

  return usage;
}
