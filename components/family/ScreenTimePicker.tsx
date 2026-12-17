"use client";

import { useState } from "react";

import { Icon } from "@/components/ui/Icon";
import { Card, Toggle } from "./_shared";

// ScreenTimePicker — giới hạn giờ dùng app mỗi ngày của con
// (child_controls.screen_time_enabled / screen_time_minutes, 0031).
// Client-side UX gate (pattern games_enabled): vượt hạn → OverLimitGate
// khoá app tới nửa đêm; server vẫn cho phép nhắn tin.

const PRESETS = [
  { minutes: 30, label: "30 phút" },
  { minutes: 60, label: "1 giờ" },
  { minutes: 120, label: "2 giờ" },
];

export function ScreenTimePicker({
  enabled,
  minutes,
  disabled,
  onChange,
}: {
  enabled: boolean;
  /** phút/ngày; null = chưa đặt */
  minutes: number | null;
  disabled?: boolean;
  onChange: (patch: {
    screen_time_enabled?: boolean;
    screen_time_minutes?: number | null;
  }) => void;
}) {
  // ô nhập tuỳ chọn — commit khi blur/Enter (clamp 15–480) để gõ số thoải mái
  const [text, setText] = useState(minutes == null ? "" : String(minutes));

  // props đổi (chọn preset / sync server) → cập nhật ô nhập. Pattern React
  // "adjust state during render" (đặt state ngay trong render có guard) thay
  // vì setState trong effect — tránh cascading renders (lint rule).
  const [lastMinutes, setLastMinutes] = useState(minutes);
  if (lastMinutes !== minutes) {
    setLastMinutes(minutes);
    setText(minutes == null ? "" : String(minutes));
  }

  const commitCustom = (raw: string) => {
    const n = Number.parseInt(raw, 10);
    if (Number.isNaN(n)) {
      setText(minutes == null ? "" : String(minutes));
      return;
    }
    const clamped = Math.min(480, Math.max(15, n));
    setText(String(clamped));
    if (clamped !== minutes) onChange({ screen_time_minutes: clamped });
  };

  return (
    <Card className="p-5 space-y-4">
      {/* Header + toggle */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-amber-500/15 text-amber-300 flex items-center justify-center shrink-0">
            <Icon name="hourglass" size={24} />
          </div>
          <div>
            <h3 className="text-base font-bold text-foreground leading-snug">
              Bật giờ dùng
            </h3>
            <p className="text-xs text-foreground/60">
              Giới hạn thời gian dùng app mỗi ngày
            </p>
          </div>
        </div>
        <Toggle
          checked={enabled}
          disabled={disabled}
          label="Bật giờ dùng"
          onChange={(v) =>
            onChange(
              // bật lần đầu chưa có hạn → mặc định 1 giờ
              v
                ? {
                    screen_time_enabled: true,
                    screen_time_minutes: minutes ?? 60,
                  }
                : { screen_time_enabled: false },
            )
          }
        />
      </div>

      {/* Presets + số phút tuỳ chọn */}
      <div
        className={`space-y-2.5 ${!enabled ? "opacity-50 pointer-events-none" : ""}`}
      >
        <div className="flex items-center gap-2">
          {PRESETS.map((p) => {
            const active = minutes === p.minutes;
            return (
              <button
                key={p.minutes}
                type="button"
                disabled={disabled || !enabled}
                onClick={() => onChange({ screen_time_minutes: p.minutes })}
                aria-pressed={active}
                className={`h-11 px-4 rounded-full text-sm font-bold transition-all active:scale-95 border
                  ${
                    active
                      ? "bg-accent/20 text-accent border-accent/40"
                      : "bg-surface-2 text-foreground/50 border-line"
                  }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
        <label className="flex items-center gap-2 bg-surface-2/70 border border-line rounded-2xl px-3.5 min-h-[44px]">
          <span className="text-sm font-semibold text-foreground/70 shrink-0">
            Tuỳ chọn
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={15}
            max={480}
            value={text}
            disabled={disabled || !enabled}
            onChange={(e) => setText(e.target.value)}
            onBlur={(e) => commitCustom(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitCustom(e.currentTarget.value);
            }}
            className="flex-1 min-w-0 bg-transparent text-sm font-bold text-foreground outline-none py-2.5"
            aria-label="Số phút mỗi ngày"
          />
          <span className="text-xs text-foreground/50 shrink-0">
            phút · 15–480
          </span>
        </label>
      </div>

      {/* Note */}
      <div className="flex items-start gap-2 pt-1 text-foreground/60">
        <Icon name="info" size={16} className="text-accent shrink-0 mt-0.5" />
        <p className="text-xs leading-relaxed">
          Vượt giới hạn → app bị khoá tới nửa đêm, hôm sau dùng lại được.
        </p>
      </div>
    </Card>
  );
}
