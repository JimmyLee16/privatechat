"use client";

import { Toggle } from "./_shared";

// GamesToggle — cho phép/cấm mọi trò chơi của con (child_controls.games_enabled).
// Tắt → ẩn lobby /games, nút 🎮 trong chat, mọi màn game. Enforcement
// client-side (pattern calls_enabled).
export function GamesToggle({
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
        <div className="w-10 h-10 rounded-2xl bg-violet-500/15 text-violet-300 flex items-center justify-center shrink-0 text-xl">
          🎮
        </div>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">
            Cho phép chơi trò chơi
          </h3>
          <p className="text-xs text-foreground/60">
            Ba mẹ vẫn xem được các ván con đã chơi
          </p>
        </div>
      </div>
      <Toggle
        checked={checked}
        disabled={disabled}
        label="Cho phép trò chơi"
        onChange={onChange}
      />
    </div>
  );
}
