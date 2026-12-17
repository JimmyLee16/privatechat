"use client";

// In-app toast event bus + stack — lớp 2 notifications (generalplan §Notifications).
// Toast stack TỰ host ở đây (canonical) — components/ui/Toast mount + render.
// showToast() nhận string đơn giản hoặc ToastMsg {title, body, convId, icon}.
// Kèm vibrate (Android) + document.title flash `(n)` + beep nhẹ.

import { useSyncExternalStore } from "react";

export interface ToastMsg {
  title: string;
  body?: string;
  convId?: string;
  /** icon hiển thị — mặc định 💬 */
  icon?: string;
}

export interface ToastItem {
  id: number;
  text: string;
  icon?: string;
  convId?: string;
}

type ToastHandler = (msg: ToastMsg) => void;
const handlers = new Set<ToastHandler>();

// ── Toast stack state (dùng bởi components/ui/Toast) ────────────────────────
let items: ToastItem[] = [];
let seq = 0;
const stackListeners = new Set<() => void>();
const emitStack = () => stackListeners.forEach((l) => l());

const TOAST_MS = 3_500;

function pushItem(item: ToastItem) {
  items = [...items.slice(-3), item]; // tối đa 4 toast chồng
  emitStack();
  setTimeout(() => {
    items = items.filter((t) => t.id !== item.id);
    emitStack();
  }, TOAST_MS);
}

export function useToasts(): ToastItem[] {
  return useSyncExternalStore(
    (l) => {
      stackListeners.add(l);
      return () => {
        stackListeners.delete(l);
      };
    },
    () => items,
    () => items,
  );
}

// ── Public emit API ─────────────────────────────────────────────────────────

/** Emit toast. `showToast("Đã sao chép 📋")` hoặc `showToast({title, convId})`. */
export function showToast(msg: string | ToastMsg, icon?: string) {
  const m: ToastMsg = typeof msg === "string" ? { title: msg, icon } : msg;
  handlers.forEach((h) => h(m));
  pushItem({ id: ++seq, text: m.title, icon: m.icon, convId: m.convId });
  // Android PWA: vibrate nhẹ báo tin mới
  try {
    navigator.vibrate?.(80);
  } catch {
    /* noop */
  }
}

// Alias cũ — giữ tương thích nếu ai đó đã import `toast`
export const toast = showToast;

/** Structured listener — toast có convId để UI điều hướng khi tap. */
export function onToast(h: ToastHandler) {
  handlers.add(h);
  return () => {
    handlers.delete(h);
  };
}

// ---------------------------------------------------------------------------
// document.title flash — "(3) PrivateChat" khi app mở nhưng tab background
// ---------------------------------------------------------------------------

let unreadFlashCount = 0;
let baseTitle: string | null = null;

export function flashTitle(delta = 1) {
  if (typeof document === "undefined") return;
  if (baseTitle === null) baseTitle = document.title;
  unreadFlashCount += delta;
  document.title = `(${unreadFlashCount}) ${baseTitle}`;
}

export function clearTitleFlash() {
  if (typeof document === "undefined" || baseTitle === null) return;
  unreadFlashCount = 0;
  document.title = baseTitle;
}

// ---------------------------------------------------------------------------
// Beep nhẹ qua WebAudio (không cần asset file) — message ping
// ---------------------------------------------------------------------------

let audioCtx: AudioContext | null = null;

export function playPing() {
  if (typeof window === "undefined") return;
  try {
    audioCtx ??= new AudioContext();
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.setValueAtTime(880, t0);
    osc.frequency.setValueAtTime(1174, t0 + 0.08); // ting 2 nốt
    gain.gain.setValueAtTime(0.06, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.3);
  } catch {
    /* autoplay block → silent */
  }
}
