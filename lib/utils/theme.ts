"use client";
// Theme mode UI (Tự động/Tối/Sáng) — localStorage + html.dark class.
// Hook dùng useSyncExternalStore: hydration-safe, không setState-in-effect.
import { useSyncExternalStore } from "react";

export type ThemeMode = "auto" | "dark" | "light";
const THEME_KEY = "pc-theme";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function applyThemeMode(mode: ThemeMode) {
  const dark =
    mode === "dark" ||
    (mode === "auto" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

function getSnapshot(): ThemeMode {
  const v = localStorage.getItem(THEME_KEY);
  return v === "dark" || v === "light" ? v : "auto";
}

let mediaBound = false;
function subscribe(l: () => void) {
  listeners.add(l);
  if (!mediaBound) {
    mediaBound = true;
    // follow system khi đang auto
    window
      .matchMedia("(prefers-color-scheme: dark)")
      .addEventListener("change", () => {
        if (getSnapshot() === "auto") applyThemeMode("auto");
      });
    applyThemeMode(getSnapshot());
  }
  return () => {
    listeners.delete(l);
  };
}

export function useThemeMode(): [ThemeMode, (m: ThemeMode) => void] {
  const mode = useSyncExternalStore<ThemeMode>(subscribe, getSnapshot, () => "auto");
  const set = (m: ThemeMode) => {
    localStorage.setItem(THEME_KEY, m);
    applyThemeMode(m);
    emit();
  };
  return [mode, set];
}

// ── Per-conversation pastel themes (10 presets — generalplan §2.1) ──
export const CONV_THEMES = [
  "sky",
  "blue",
  "pink",
  "mint",
  "lavender",
  "peach",
  "coral",
  "lilac",
  "sunshine",
  "rose",
] as const;
export type ConvTheme = (typeof CONV_THEMES)[number];
