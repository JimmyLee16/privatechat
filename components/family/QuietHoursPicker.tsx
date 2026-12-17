"use client";

import { Card, Toggle } from "./_shared";
import { Icon } from "@/components/ui/Icon";

// QuietHoursPicker — giờ nghỉ của con: bật/tắt + khung giờ (qua đêm OK,
// vd 21:00→06:00) + múi giờ đánh giá khung giờ (quiet_timezone, mặc định
// Asia/Ho_Chi_Minh — mirror is_quiet_blocked / lib/utils/quiet.ts)
// + chọn ngày trong tuần (rỗng = mọi ngày).
// Server-side enforcement: RLS is_quiet_blocked trên messages insert.
// days: 0=CN … 6=T7 (match extract(isodow)%7 trong DB).

const DAY_LABELS = [
  { d: 1, label: "T2" },
  { d: 2, label: "T3" },
  { d: 3, label: "T4" },
  { d: 4, label: "T5" },
  { d: 5, label: "T6" },
  { d: 6, label: "T7" },
  { d: 0, label: "CN" },
];

const DEFAULT_TZ = "Asia/Ho_Chi_Minh";

const TIMEZONES = [
  { tz: "Asia/Ho_Chi_Minh", label: "Việt Nam" },
  { tz: "Asia/Bangkok", label: "Bangkok" },
  { tz: "Asia/Tokyo", label: "Tokyo" },
  { tz: "Europe/London", label: "London" },
  { tz: "America/New_York", label: "New York" },
];

export function QuietHoursPicker({
  enabled,
  from,
  to,
  days,
  timezone,
  disabled,
  onChange,
}: {
  enabled: boolean;
  /** "HH:MM" (24h) hoặc null → mặc định hiển thị 21:00 / 06:00 */
  from?: string | null;
  to?: string | null;
  /** mảng 0-6 (0=CN); null/undefined = mọi ngày */
  days?: number[] | null;
  /** IANA timezone; null/undefined → mặc định Asia/Ho_Chi_Minh */
  timezone?: string | null;
  disabled?: boolean;
  onChange: (patch: {
    quiet_hours_enabled?: boolean;
    quiet_from?: string | null;
    quiet_to?: string | null;
    quiet_days?: number[] | null;
    quiet_timezone?: string;
  }) => void;
}) {
  const fromVal = (from ?? "21:00").slice(0, 5);
  const toVal = (to ?? "06:00").slice(0, 5);
  const allDays = !days || days.length === 0;
  const daySet = new Set(days ?? []);
  const tzVal = timezone || DEFAULT_TZ;
  // DB có thể chứa tz ngoài danh sách (sửa tay) — hiển thị giá trị thật,
  // tránh select hiển thị sai zone đang lưu.
  const tzOptions = TIMEZONES.some((t) => t.tz === tzVal)
    ? TIMEZONES
    : [{ tz: tzVal, label: tzVal }, ...TIMEZONES];

  const toggleDay = (d: number) => {
    const cur = allDays ? DAY_LABELS.map((x) => x.d) : [...daySet];
    const next = cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d];
    // chọn hết 7 ngày → lưu null (mọi ngày) cho gọn
    onChange({ quiet_days: next.length === 7 ? null : next.sort() });
  };

  return (
    <Card className="p-5 space-y-4">
      {/* Header + toggle */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 text-indigo-300 flex items-center justify-center shrink-0">
            <Icon name="moon" size={24} />
          </div>
          <div>
            <h3 className="text-base font-bold text-foreground leading-snug">
              Bật giờ nghỉ
            </h3>
            <p className="text-xs text-foreground/60">
              Tự động giới hạn nhắn tin đêm
            </p>
          </div>
        </div>
        <Toggle
          checked={enabled}
          disabled={disabled}
          label="Bật giờ nghỉ"
          onChange={(v) => onChange({ quiet_hours_enabled: v })}
        />
      </div>

      {/* Time range pill */}
      <div
        className={`bg-surface-2/70 rounded-2xl p-2.5 flex items-center justify-between border border-line ${!enabled ? "opacity-50 pointer-events-none" : ""}`}
      >
        <label className="flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-surface text-foreground min-h-[44px]">
          <Icon name="moon" size={18} className="text-amber-300" />
          <span className="text-sm font-semibold">Từ</span>
          <input
            type="time"
            value={fromVal}
            disabled={disabled || !enabled}
            onChange={(e) => onChange({ quiet_from: e.target.value })}
            className="bg-transparent font-bold text-sm outline-none min-w-[4.5rem]"
            aria-label="Giờ bắt đầu nghỉ"
          />
        </label>
        <div className="px-2 text-foreground/40">
          <Icon name="arrow-right" size={16} />
        </div>
        <label className="flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-surface text-foreground min-h-[44px]">
          <Icon name="clock" size={18} className="text-accent" />
          <span className="text-sm font-semibold">Đến</span>
          <input
            type="time"
            value={toVal}
            disabled={disabled || !enabled}
            onChange={(e) => onChange({ quiet_to: e.target.value })}
            className="bg-transparent font-bold text-sm outline-none min-w-[4.5rem]"
            aria-label="Giờ hết nghỉ"
          />
        </label>
      </div>

      {/* Timezone row — khung giờ được đánh giá theo zone này */}
      <div
        className={`bg-surface-2/70 rounded-2xl p-2.5 border border-line ${!enabled ? "opacity-50 pointer-events-none" : ""}`}
      >
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-2 pl-1 shrink-0 text-sm font-semibold text-foreground">
            <Icon name="clock" size={18} className="text-accent" />
            Múi giờ
          </span>
          <div className="relative flex-1 min-w-0">
            <select
              value={tzVal}
              disabled={disabled || !enabled}
              onChange={(e) => onChange({ quiet_timezone: e.target.value })}
              className="w-full min-h-[44px] rounded-xl bg-surface-2 border border-line pl-3 pr-8 py-2 text-sm font-bold text-foreground appearance-none outline-none disabled:opacity-50 cursor-pointer"
              aria-label="Múi giờ áp dụng giờ nghỉ"
            >
              {tzOptions.map(({ tz, label }) => (
                <option
                  key={tz}
                  value={tz}
                  className="bg-surface text-foreground"
                >
                  {label}
                </option>
              ))}
            </select>
            <Icon
              name="chevron-down"
              size={16}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground/40 pointer-events-none"
            />
          </div>
        </div>
        <p className="text-[11px] text-foreground/60 px-1 pt-2">
          Giờ nghỉ tính theo múi giờ này
        </p>
      </div>

      {/* Day chips */}
      <div
        className={`flex items-center justify-between gap-1 ${!enabled ? "opacity-50 pointer-events-none" : ""}`}
      >
        {DAY_LABELS.map(({ d, label }) => {
          const active = allDays || daySet.has(d);
          return (
            <button
              key={d}
              type="button"
              disabled={disabled || !enabled}
              onClick={() => toggleDay(d)}
              className={`w-11 h-11 rounded-full text-xs font-bold transition-all active:scale-90 border
                ${
                  active
                    ? "bg-accent/20 text-accent border-accent/40"
                    : "bg-surface-2 text-foreground/50 border-line"
                }`}
              aria-pressed={active}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Note */}
      <div className="flex items-start gap-2 pt-1 text-foreground/60">
        <Icon name="info" size={16} className="text-accent shrink-0 mt-0.5" />
        <p className="text-xs leading-relaxed">
          Con không gửi được tin nhắn trong giờ này (đọc vẫn được).
          {allDays ? " Áp dụng mọi ngày." : " Chạm để bỏ chọn ngày."}
        </p>
      </div>
    </Card>
  );
}
