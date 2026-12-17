"use client";

import { Toggle } from "./_shared";
import { Icon } from "@/components/ui/Icon";

// ContentFilterToggle — che từ thô tục/nhạy cảm lúc render trên máy của
// con (child_controls.content_filter_enabled). Chỉ là UX client-side sau
// khi giải mã: chat mã hoá đầu-cuối nên máy chủ (và cả ba mẹ) không đọc
// được nội dung tin nhắn — pattern trung thực như GamesToggle.
export function ContentFilterToggle({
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
        <div className="w-10 h-10 rounded-2xl bg-sky-500/15 text-sky-300 flex items-center justify-center shrink-0">
          <Icon name="shield-check" size={22} />
        </div>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">
            Bộ lọc nội dung an toàn
          </h3>
          <p className="text-xs text-foreground/60">
            Che từ thô tục trên máy của con — mã hoá đầu-cuối nên máy chủ
            không đọc được nội dung
          </p>
        </div>
      </div>
      <Toggle
        checked={checked}
        disabled={disabled}
        label="Bộ lọc nội dung an toàn"
        onChange={onChange}
      />
    </div>
  );
}
