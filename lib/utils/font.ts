"use client";
// Font scale UI (Cỡ chữ: Nhỏ/Vừa/Lớn/Rất lớn) — localStorage key `pc-font`
// + CSS var `--font-scale` trên documentElement; globals.css nhân vào
// font-size nền của html. Hook dùng useSyncExternalStore: hydration-safe,
// không setState-in-effect — copy pattern lib/utils/theme.ts (useThemeMode).
import { useSyncExternalStore } from "react";

// String union cho SegmentedControl (generic T extends string) + map sang
// giá trị số 0.9 / 1 / 1.15 / 1.3 theo spec.
export type FontScale = "sm" | "md" | "lg" | "xl";
const FONT_KEY = "pc-font";

/** Hệ số nhân font-size nền cho từng mức. */
export const FONT_SCALE_VALUE: Record<FontScale, number> = {
  sm: 0.9,
  md: 1,
  lg: 1.15,
  xl: 1.3,
};

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function applyFontScale(scale: FontScale) {
  document.documentElement.style.setProperty(
    "--font-scale",
    String(FONT_SCALE_VALUE[scale]),
  );
}

function getSnapshot(): FontScale {
  const v = localStorage.getItem(FONT_KEY);
  return v === "sm" || v === "lg" || v === "xl" ? v : "md";
}

let bound = false;
function subscribe(l: () => void) {
  listeners.add(l);
  if (!bound) {
    bound = true;
    // Áp dụng giá trị đã lưu ngay lần hook đầu tiên mount (client).
    applyFontScale(getSnapshot());
  }
  return () => {
    listeners.delete(l);
  };
}

export function useFontScale(): [FontScale, (v: FontScale) => void] {
  const scale = useSyncExternalStore<FontScale>(
    subscribe,
    getSnapshot,
    () => "md",
  );
  const set = (v: FontScale) => {
    localStorage.setItem(FONT_KEY, v);
    applyFontScale(v);
    emit();
  };
  return [scale, set];
}
