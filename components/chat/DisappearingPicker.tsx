"use client";

import { useState } from "react";
import { showToast } from "@/lib/push/toast";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils/cn";

// DisappearingPicker — chọn khoảng "tin nhắn tự huỷ" của conv:
// conversations.disappearing_after (interval, NULL = tắt) qua RPC
// set_disappearing. CHỈ người lớn được đặt — page ẩn cả row với child,
// RPC chặn tiếp bằng 'not_allowed' (defense-in-depth). Msg mới có
// expires_at → hết hạn bị RLS ẩn khỏi mọi truy vấn.
//
// Giá trị gửi: '24 hours' / '7 days' / '30 days' / NULL. Đọc lại từ DB
// có thể ra dạng text interval của Postgres ("24:00:00") → isActive khớp
// cả hai dạng; giá trị lạ vẫn hiện chip riêng, chọn được (C4-style phòng thủ).

const KNOWN: { value: string; label: string }[] = [
  { value: "24 hours", label: "24 giờ" },
  { value: "7 days", label: "7 ngày" },
  { value: "30 days", label: "30 ngày" },
];

/** '24 hours' cast sang interval → Postgres trả text "24:00:00" — khớp cả 2 dạng. */
function isActive(raw: string | null, value: string | null): boolean {
  if (value === null) return raw === null;
  if (raw === value) return true;
  return value === "24 hours" && raw === "24:00:00";
}

export function DisappearingPicker({
  convId,
  initialAfter,
  disabled,
}: {
  convId: string;
  /** conversations.disappearing_after hiện tại — null = tắt. */
  initialAfter: string | null;
  disabled?: boolean;
}) {
  const [after, setAfter] = useState<string | null>(initialAfter);

  // Page fetch xong mới mount picker; nếu initialAfter đổi (parent refetch)
  // → adjust state ngay trong render (pattern React chuẩn) thay vì setState
  // trong effect (lint react-hooks/set-state-in-effect).
  const [prevInitial, setPrevInitial] = useState(initialAfter);
  if (prevInitial !== initialAfter) {
    setPrevInitial(initialAfter);
    setAfter(initialAfter);
  }

  const pick = (value: string | null) => {
    if (disabled || isActive(after, value)) return;
    const prev = after;
    setAfter(value); // optimistic — server là truth, lỗi nào cũng revert
    void createClient()
      .rpc("set_disappearing", {
        p_conv: convId,
        // Generated type bắt p_after: string (không null) nhưng RPC nhận
        // NULL = tắt → cast cục bộ; KHÔNG dùng "" (sẽ rơi bad_after ở DB).
        p_after: (value ?? null) as unknown as string,
      })
      .then(({ error }) => {
        if (!error) return;
        setAfter(prev);
        if (error.message.includes("not_allowed")) {
          showToast("Chỉ người lớn đặt được tính năng này");
        } else if (!error.message.includes("bad_after")) {
          // bad_after (giá trị lạ/race): revert im lặng — chọn lại là ổn
          showToast("⚠️ Không đặt được tin nhắn tự huỷ — thử lại");
        }
      });
  };

  // Giá trị lạ từ DB (sửa tay / format khác) → chip riêng, vẫn chọn được
  const extra =
    after !== null && !KNOWN.some((o) => isActive(after, o.value))
      ? [{ value: after, label: after }]
      : [];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {[{ value: null, label: "Tắt" }, ...KNOWN, ...extra].map((o) => (
          <button
            key={o.label}
            type="button"
            disabled={disabled}
            aria-pressed={isActive(after, o.value)}
            onClick={() => pick(o.value)}
            className={cn(
              "flex min-h-[44px] items-center rounded-full border px-4 text-xs font-bold transition-all active:scale-95",
              isActive(after, o.value)
                ? "border-accent/40 bg-accent/20 text-accent"
                : "border-line bg-surface-2 text-foreground/55",
              disabled && "pointer-events-none opacity-50",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="text-[11px] font-medium text-foreground/50">
        Chỉ áp dụng cho tin nhắn mới
      </p>
    </div>
  );
}
