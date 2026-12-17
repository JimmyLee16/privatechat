"use client";
import { Icon } from "@/components/ui/Icon";
import type { Msg } from "@/lib/stores/chat";

/** Thanh preview "đang trả lời tin này" phía trên composer */
export function ReplyPreviewBar({
  msg,
  senderLabel,
  onCancel,
}: {
  msg: Msg;
  senderLabel: string;
  onCancel: () => void;
}) {
  return (
    <div className="animate-fade-in mx-1 mb-2 flex items-center gap-2.5 rounded-2xl border border-line bg-surface px-3 py-2 shadow-sm">
      <span className="conv-accent-bg h-8 w-1 shrink-0 rounded-full" />
      <div className="min-w-0 flex-1">
        <div className="conv-accent text-[11px] font-extrabold">
          Trả lời {senderLabel}
        </div>
        <div className="truncate text-[12px] font-medium text-foreground/60">
          {msg.plaintext ?? "🔒 Tin nhắn"}
        </div>
      </div>
      <button
        type="button"
        aria-label="Huỷ trả lời"
        onClick={onCancel}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-foreground/40 hover:bg-surface-2 active:scale-90"
      >
        <Icon name="x" size={15} />
      </button>
    </div>
  );
}
