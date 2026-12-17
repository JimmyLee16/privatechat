"use client";
import { Icon } from "@/components/ui/Icon";
import { useMounted } from "@/components/ui/use-mounted";
import {
  attachmentUrl,
  validateAttachmentBatch,
} from "@/lib/chat/attachments";
import type { MessageAttachment, Msg } from "@/lib/stores/chat";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

/** Viewer ảnh fullscreen — download ciphertext → decrypt → blob URL.
 *  Props nhận `msg` (attachments descriptor + preview name/size). */
export function ImageViewer({
  msg,
  senderLabel,
  onClose,
}: {
  msg: Msg | null;
  senderLabel?: string;
  onClose: () => void;
}) {
  const mounted = useMounted();
  const att: MessageAttachment | undefined = msg?.attachments?.[0];
  // state gắn key theo att.path — ảnh mới tự invalidate, không reset trong effect
  const [loaded, setLoaded] = useState<{ path: string; url: string } | null>(
    null,
  );
  const [errPath, setErrPath] = useState<string | null>(null);

  useEffect(() => {
    if (!msg) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [msg, onClose]);

  // decrypt khi mở viewer (blob URL cache — mở lại instant)
  useEffect(() => {
    if (!msg || !att) return;
    let alive = true;
    Promise.resolve()
      .then(() => {
        validateAttachmentBatch(msg.attachments);
        return attachmentUrl(att);
      })
      .then((u) => alive && setLoaded({ path: att.path, url: u }))
      .catch(() => alive && setErrPath(att.path));
    return () => {
      alive = false;
    };
  }, [msg, att]);

  const url = att && loaded?.path === att.path ? loaded.url : null;
  const failed = att ? errPath === att.path : false;

  if (!mounted || !msg) return null;
  const name = msg.attachment?.name ?? att?.name ?? "Ảnh";

  return createPortal(
    <div
      className="animate-fade-in fixed inset-0 z-[85] flex flex-col bg-black/95 backdrop-blur-sm"
      onClick={onClose}
    >
      <div className="flex items-center justify-between p-3 safe-top">
        <div className="min-w-0 px-2">
          <p className="truncate text-sm font-bold text-white">{name}</p>
          {senderLabel ? (
            <p className="text-[11px] font-medium text-white/60">
              {senderLabel} · 🔒 đã giải mã trên thiết bị
            </p>
          ) : null}
        </div>
        <button
          type="button"
          aria-label="Đóng"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white active:scale-90"
        >
          <Icon name="x" size={20} />
        </button>
      </div>
      <div className="flex flex-1 items-center justify-center p-4">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- blob URL động
          <img
            src={url}
            alt={name}
            className="max-h-full max-w-full rounded-2xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <div className="relative flex h-72 w-72 items-center justify-center overflow-hidden rounded-[32px] bg-gradient-to-br from-accent/40 via-surface-2 to-accent/10 text-6xl shadow-2xl">
            {/* thumb từ ciphertext — preview mờ trong lúc decrypt full ảnh */}
            {att?.thumb && !failed && (
              // eslint-disable-next-line @next/next/no-img-element -- data URL
              <img
                src={`data:image/jpeg;base64,${att.thumb.replace(/-/g, "+").replace(/_/g, "/")}`}
                alt=""
                aria-hidden
                className="absolute inset-0 h-full w-full scale-110 object-cover blur-lg"
              />
            )}
            <span className="relative">
              {failed ? "⚠️" : <span className="animate-pulse">{att?.thumb ? "" : "🔓"}</span>}
            </span>
          </div>
        )}
      </div>
      <div className="flex items-center justify-center gap-2 pb-10 safe-bottom">
        <span className="rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-bold text-white/70">
          {msg.attachment?.size ?? ""} · Mã hoá đầu-cuối
        </span>
      </div>
    </div>,
    document.body,
  );
}
