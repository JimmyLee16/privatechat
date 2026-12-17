"use client";

import { Toggle } from "./_shared";

// MonitorBannerToggle — child_controls.show_monitoring_banner (0005): bật/tắt
// banner "👁 Ba mẹ có thể xem tin nhắn bạn gửi" dưới ChatHeader trên máy con.
// Tính minh bạch: con biết trước rằng ba mẹ có thể đọc tin nhắn của mình.
// Parent settings page mount (wave sau) — dùng pattern GamesToggle.
export function MonitorBannerToggle({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="p-4 flex items-center justify-between gap-3 min-h-[44px]">
      <div className="flex items-center gap-3.5 min-w-0">
        <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-300 flex items-center justify-center shrink-0 text-xl">
          👁
        </div>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">
            Hiện banner giám sát trên máy con 👁
          </h3>
          <p className="text-xs text-foreground/60">
            Bé biết tin nhắn của bé có thể được ba mẹ xem — minh bạch với con
          </p>
        </div>
      </div>
      <Toggle
        checked={checked}
        disabled={disabled}
        label="Hiện banner giám sát trên máy con"
        onChange={onChange}
      />
    </div>
  );
}
