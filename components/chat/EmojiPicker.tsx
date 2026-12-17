"use client";

// EmojiPicker — wrap <emoji-picker> (emoji-picker-element, đã có trong
// deps): full Unicode + search + skin tone + frequently-used.
// Locale: vi data VENDORED tại public/vendor/emoji-vi.json (M15 — pin
// emoji-picker-element-data@1.8.0, không fetch CDN runtime → bỏ privacy
// leak + CSP surface); component tự cache IndexedDB, fetch thất bại →
// fallback dataSource mặc định (en) — user chọn "cả hai".
// Mount thủ công (custom element) để kiểm soát event + cleanup chặt.

import { useEffect, useRef } from "react";

// Pin emoji-picker-element-data@1.8.0 — re-vendor khi nâng cấp:
// https://cdn.jsdelivr.net/npm/emoji-picker-element-data@1.8.0/vi/cldr/data.json
const VI_SOURCE = "/vendor/emoji-vi.json";

/** UI strings tiếng Việt cho picker (emoji-picker-element i18n prop). */
const I18N_VI = {
  "AddCustomEmojiLabel": "Thêm emoji",
  "Activity": "Hoạt động",
  "Animals & Nature": "Động vật & thiên nhiên",
  "Custom": "Tuỳ chỉnh",
  "Flags": "Cờ",
  "Food & Drink": "Đồ ăn & uống",
  "Frequently used": "Hay dùng",
  "Objects": "Đồ vật",
  "People & Body": "Người & cơ thể",
  "Search…": "Tìm kiếm…",
  "Smileys & Emotion": "Mặt cười & cảm xúc",
  "Symbols": "Ký hiệu",
  "Travel & Places": "Du lịch & địa điểm",
  "Skin tone": "Màu da",
  "Choose a skin tone…": "Chọn màu da…",
  "Choose default skin tone…": "Chọn màu da mặc định…",
  "Auto": "Tự động",
  "No emoji found": "Không tìm thấy emoji",
};

type EmojiClickDetail = { unicode?: string; emoji?: { unicode?: string } };
type EmojiPickerEl = HTMLElement & {
  i18n?: Record<string, string>;
  locale?: string;
  dataSource?: string;
};

let resolvedSource: string | null | undefined; // undefined = chưa probe

/** Probe 1 lần: vi data truy cập được → dùng, không → default en của lib. */
async function pickDataSource(): Promise<string | null> {
  if (resolvedSource !== undefined) return resolvedSource;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(VI_SOURCE, { method: "HEAD", signal: ctrl.signal });
    clearTimeout(t);
    resolvedSource = res.ok ? VI_SOURCE : null;
  } catch {
    resolvedSource = null; // offline → default (IDB cache của lib vẫn giúp nếu từng tải)
  }
  return resolvedSource;
}

export function EmojiPicker({
  onPick,
  className,
}: {
  onPick: (unicode: string) => void;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const onPickRef = useRef(onPick);

  useEffect(() => {
    onPickRef.current = onPick;
  }, [onPick]);

  useEffect(() => {
    let dead = false;
    let el: EmojiPickerEl | null = null;
    void (async () => {
      await import("emoji-picker-element"); // register custom element
      if (dead || !hostRef.current) return;
      const picker = document.createElement(
        "emoji-picker",
      ) as unknown as EmojiPickerEl;
      picker.i18n = I18N_VI;
      picker.locale = "vi";
      const src = await pickDataSource();
      if (src && !dead) picker.dataSource = src;
      picker.addEventListener("emoji-click", ((
        e: CustomEvent<EmojiClickDetail>,
      ) => {
        const u = e.detail?.unicode ?? e.detail?.emoji?.unicode;
        if (u) onPickRef.current(u);
      }) as EventListener);
      el = picker;
      hostRef.current?.appendChild(picker);
    })();
    return () => {
      dead = true;
      el?.remove();
    };
  }, []);

  return (
    <div
      ref={hostRef}
      className={className}
      style={
        {
          // Vars của emoji-picker-element — bám theme app (dark-first).
          "--background": "var(--color-surface)",
          "--border-color": "var(--color-line)",
          "--button-hover-background": "var(--color-surface-2)",
          "--button-active-background": "var(--color-surface-2)",
          "--indicator-color": "var(--color-accent)",
          "--input-border-color": "var(--color-line)",
          "--input-font-color": "var(--color-foreground)",
          "--input-font-color-focus": "var(--color-foreground)",
          "--input-placeholder-color": "var(--color-foreground)",
          "--outline-color": "var(--color-accent)",
          "--category-emoji-size": "1.6rem",
          "--num-columns": "8",
          height: "320px",
          display: "block",
        } as React.CSSProperties
      }
    />
  );
}
