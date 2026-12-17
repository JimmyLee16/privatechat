"use client";

import { Toggle } from "./_shared";
import { Icon } from "@/components/ui/Icon";

// CallsToggle — cho phép/cấm cuộc gọi thoại+video của con
// (child_controls.calls_enabled). Tắt → nút call ẩn + callee auto-decline.
// Enforcement client-side; parent KHÔNG nghe được nội dung call (P2P E2E).
export function CallsToggle({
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
        <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-300 flex items-center justify-center shrink-0">
          <Icon name="video" size={22} />
        </div>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">
            Cho phép cuộc gọi thoại/video
          </h3>
          <p className="text-xs text-foreground/60">
            Ba mẹ không nghe được cuộc gọi — chỉ xem lịch sử
          </p>
        </div>
      </div>
      <Toggle
        checked={checked}
        disabled={disabled}
        label="Cho phép cuộc gọi"
        onChange={onChange}
      />
    </div>
  );
}
