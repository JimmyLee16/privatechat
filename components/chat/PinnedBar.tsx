"use client";
import { Icon } from "@/components/ui/Icon";
import type { Msg, PinnedMsg } from "@/lib/stores/chat";
import { maskMessageForDisplay, useContentFilterEnabled } from "@/lib/utils/content-filter";
import { useState } from "react";

/** Thanh tin ghim dưới header — tap → nhảy tới tin (cycle qua các pin);
 *  ✕ = bỏ ghim pin đang hiển thị. */
export function PinnedBar({
  pins,
  resolve,
  onJump,
  onUnpin,
}: {
  pins: PinnedMsg[];
  /** resolve message_id → Msg đã decrypt (cho preview text) */
  resolve: (id: string) => Msg | undefined;
  onJump: (msgId: string) => void;
  onUnpin: (msgId: string) => void;
}) {
  const [cursor, setCursor] = useState(0);
  const filterOn = useContentFilterEnabled();
  if (!pins.length) return null;

  // pin mới nhất hiển thị mặc định; tap → cycle qua các pin còn lại
  const shown = pins[pins.length - 1 - (cursor % pins.length)];
  const msg = maskMessageForDisplay(resolve(shown.message_id), filterOn);
  const preview = msg
    ? (msg.plaintext ??
      (msg.attachment?.kind === "audio"
        ? "🎤 Tin nhắn thoại"
        : msg.attachment
          ? `📎 ${msg.attachment.name ?? "Tệp đính kèm"}`
          : "Tin nhắn"))
    : "Đang tải…";

  return (
    <div className="flex items-center gap-2.5 border-b border-line bg-surface/80 px-3 py-2 backdrop-blur-md">
      <button
        type="button"
        onClick={() => {
          onJump(shown.message_id);
          if (pins.length > 1) setCursor((c) => c + 1);
        }}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
      >
        <span className="conv-accent-bg h-8 w-1 shrink-0 rounded-full" />
        <span className="min-w-0 flex-1">
          <span className="conv-accent flex items-center gap-1 text-[11px] font-extrabold">
            <Icon name="pin" size={11} />
            {pins.length > 1 ? `${pins.length} tin đã ghim` : "Tin đã ghim"}
          </span>
          <span className="block truncate text-[12px] font-medium text-foreground/65">
            {preview}
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label="Bỏ ghim"
        onClick={() => onUnpin(shown.message_id)}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-foreground/40 hover:bg-surface-2 active:scale-90"
      >
        <Icon name="x" size={15} />
      </button>
    </div>
  );
}
