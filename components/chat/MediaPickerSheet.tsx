"use client";

// MediaPickerSheet — bottom sheet 2 tab: Emoji (full picker) + Nhãn dán
// (pack local /stickers/*). Emoji pick → insert vào composer (không đóng);
// sticker pick → gửi luôn (parent đóng sheet).

import { useState } from "react";
import { Sheet } from "@/components/ui/Sheet";
import { EmojiPicker } from "./EmojiPicker";
import { cn } from "@/lib/utils/cn";
import {
  STICKER_PACKS,
  stickerUrl,
  type StickerRef,
} from "@/lib/chat/stickers";

type Tab = "emoji" | "sticker";

export function MediaPickerSheet({
  open,
  onClose,
  onPickEmoji,
  onPickSticker,
}: {
  open: boolean;
  onClose: () => void;
  onPickEmoji: (unicode: string) => void;
  onPickSticker: (s: StickerRef) => void;
}) {
  const [tab, setTab] = useState<Tab>("emoji");
  const [packId, setPackId] = useState(STICKER_PACKS[0].id);
  const pack = STICKER_PACKS.find((p) => p.id === packId) ?? STICKER_PACKS[0];

  // Reset về tab emoji mỗi lần mở (render-phase adjust).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) setTab("emoji");
  }

  return (
    <Sheet open={open} onClose={onClose} title="Biểu cảm">
      {/* Tabs */}
      <div className="mb-2 flex gap-1.5 px-1">
        {(
          [
            ["emoji", "😊 Emoji"],
            ["sticker", "🏷️ Nhãn dán"],
          ] as const
        ).map(([t, label]) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={cn(
              "min-h-[40px] flex-1 rounded-full px-4 py-2 text-[14px] font-bold transition-colors",
              tab === t
                ? "conv-own"
                : "bg-surface-2 text-foreground/60 hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "emoji" ? (
        <EmojiPicker onPick={onPickEmoji} />
      ) : (
        <div className="flex h-[320px] flex-col">
          {/* Pack chips */}
          <div className="mb-2 flex gap-1.5 overflow-x-auto px-1 pb-1">
            {STICKER_PACKS.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-label={p.name}
                title={p.name}
                onClick={() => setPackId(p.id)}
                className={cn(
                  "flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-xl transition-all active:scale-90",
                  p.id === pack.id
                    ? "bg-accent/15 ring-1 ring-accent/40"
                    : "bg-surface-2 hover:bg-surface",
                )}
              >
                {p.icon}
              </button>
            ))}
            <span className="ml-1 self-center text-[11px] font-semibold whitespace-nowrap text-foreground/45">
              {pack.name}
            </span>
          </div>
          {/* Grid */}
          <div className="grid flex-1 grid-cols-4 content-start gap-1 overflow-y-auto px-1 pb-2">
            {pack.items.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-label={`Nhãn dán ${s.label}`}
                onClick={() => onPickSticker({ pack: pack.id, id: s.id })}
                className="flex aspect-square items-center justify-center rounded-2xl p-2 transition-all hover:bg-surface-2 active:scale-90"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={stickerUrl({ pack: pack.id, id: s.id })}
                  alt={s.emoji}
                  loading="lazy"
                  className="h-full w-full object-contain drop-shadow-sm"
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </Sheet>
  );
}
