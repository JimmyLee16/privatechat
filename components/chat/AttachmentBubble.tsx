"use client";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/utils/cn";
import { attachmentUrl } from "@/lib/chat/attachments";
import { showToast } from "@/lib/push/toast";
import type { Msg } from "@/lib/stores/chat";
import { useState } from "react";
import { VoiceBubble } from "./VoiceBubble";

/** Nội dung đính kèm trong bubble — ảnh (decrypt → viewer) / voice (player) /
 *  file card (decrypt → download). Descriptor lấy từ msg.attachments[0]. */
export function AttachmentBubble({
  msg,
  own,
  onOpenImage,
}: {
  msg: Msg;
  own: boolean;
  onOpenImage?: (msg: Msg) => void;
}) {
  const att = msg.attachments?.[0];
  const preview = msg.attachment;
  const [busy, setBusy] = useState(false);

  if (!preview && !att) return null;
  const kind = preview?.kind ?? (att?.mime?.startsWith("audio/") ? "audio" : "file");

  if (kind === "audio") {
    return <VoiceBubble msg={msg} own={own} />;
  }

  if (kind === "image") {
    return (
      <button
        type="button"
        onClick={() => (att ? onOpenImage?.(msg) : undefined)}
        className="relative block w-52 overflow-hidden rounded-2xl border border-white/15 shadow-md active:scale-[0.98] transition-transform"
        aria-label={`Xem ảnh ${preview?.name ?? att?.name ?? ""}`}
      >
        <div
          className={cn(
            "relative flex h-40 items-center justify-center text-6xl",
            own
              ? "bg-black/20"
              : "bg-gradient-to-br from-accent/30 to-accent/5",
          )}
        >
          {/* Thumb 32px từ ciphertext — preview mờ ngay, kiểu WhatsApp */}
          {att?.thumb && (
            // eslint-disable-next-line @next/next/no-img-element -- data URL
            <img
              src={`data:image/jpeg;base64,${att.thumb.replace(/-/g, "+").replace(/_/g, "/")}`}
              alt=""
              aria-hidden
              className="absolute inset-0 h-full w-full scale-110 object-cover blur-md"
            />
          )}
          <span className="relative">
            {msg.status === "sending" || msg.status === "queued" ? "⏳" : att?.thumb ? "" : "🖼️"}
          </span>
        </div>
        <div className="absolute right-2 bottom-2 flex items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-sm">
          <Icon name="lock" size={10} filled />
          E2E
        </div>
      </button>
    );
  }

  // file card — tap → decrypt → download
  const fmtSize = (s?: string) =>
    s && !Number.isNaN(Number(s))
      ? `${(Number(s) / 1024).toFixed(s && Number(s) > 1048576 ? 1 : 0).replace(/\.0$/, "")} ${Number(s) > 1048576 ? "MB" : "KB"}`
      : (s ?? "");
  const download = async () => {
    if (!att || busy) return;
    setBusy(true);
    try {
      const url = await attachmentUrl(att);
      const a = document.createElement("a");
      a.href = url;
      a.download = att.name || "tep-dinh-kem";
      a.click();
    } catch {
      showToast("⚠️ Không tải được tệp");
    }
    setBusy(false);
  };

  return (
    <button
      type="button"
      onClick={() => void download()}
      disabled={busy}
      className={cn(
        "mb-1 flex w-full items-center gap-3 rounded-2xl border p-2.5 text-left backdrop-blur-sm transition-transform active:scale-[0.98]",
        own
          ? "border-white/15 bg-black/20"
          : "border-line bg-surface-2",
        busy && "animate-pulse",
      )}
    >
      <div
        className={cn(
          "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl shadow-inner",
          own ? "bg-white/20" : "conv-accent-bg/15 bg-accent/10 text-accent",
        )}
      >
        <Icon name={busy ? "clock" : "file"} size={20} filled={own} />
      </div>
      <div className="min-w-0 flex-1 pr-1">
        <div
          className={cn(
            "truncate text-[13px] font-extrabold tracking-tight",
            own ? "text-white" : "text-foreground",
          )}
        >
          {preview?.name ?? att?.name ?? "Tệp đính kèm"}
        </div>
        <div
          className={cn(
            "text-[11px] font-semibold",
            own ? "text-white/75" : "text-foreground/50",
          )}
        >
          {fmtSize(preview?.size ?? (att ? String(att.size) : undefined))} • Mã hoá AES-256
        </div>
      </div>
      <Icon
        name="download"
        size={18}
        className={own ? "text-white/80" : "text-accent"}
      />
    </button>
  );
}
