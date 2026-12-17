"use client";

// OverLimitGate — khoá toàn app khi con dùng quá giới hạn giờ/ngày
// (child_controls.screen_time_minutes, 0031). Mount ở (app)/layout —
// self-contained: tự gọi useMyUsage (composition), render null khi chưa
// vượt hạn. Không có nút đóng — mở lại lúc 00:00 giờ thiết bị (tick
// useMyUsage bắt day rollover → refetch ngày mới → gate tự mở).

import { useMyUsage } from "@/lib/hooks/use-usage";
import { Card } from "./_shared";

/** Giờ mở lại = nửa đêm theo giờ THIẾT BỊ, format HH:mm. */
function reopenLabel(): string {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
}

export function OverLimitGate() {
  const usage = useMyUsage();

  if (!usage.exceeded) return null;

  return (
    <div className="fixed inset-0 z-[60] bg-background flex items-center justify-center p-6">
      <Card className="w-full max-w-sm p-8 flex flex-col items-center text-center gap-3">
        <div className="text-5xl leading-none" aria-hidden="true">
          ⏰
        </div>
        <h2 className="text-xl font-bold text-foreground">
          Hết giờ dùng hôm nay
        </h2>
        <p className="text-sm text-foreground/70">
          Quay lại sau {reopenLabel()}
        </p>
        <p className="text-xs text-foreground/50 leading-relaxed">
          Ba mẹ có thể đổi giới hạn trong Gia đình → Cài đặt của con
        </p>
      </Card>
    </div>
  );
}
