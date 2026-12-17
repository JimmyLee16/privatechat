"use client";

import { useState } from "react";
import type { PendingRequest } from "@/lib/stores/family";
import { EmojiAvatar, timeAgo } from "./_shared";
import { Icon } from "@/components/ui/Icon";

// ContactRequestCard — card vàng amber: "Bé muốn kết nối và chat với X"
// + nút Duyệt / Từ chối → POST /api/family/contacts/{approve|reject}.
export function ContactRequestCard({
  request,
  onApprove,
  onReject,
}: {
  request: PendingRequest;
  onApprove: (requestId: string) => Promise<void> | void;
  onReject: (requestId: string) => Promise<void> | void;
}) {
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const childName =
    request.child?.display_name ?? request.child?.username ?? "Con";
  const contactName =
    request.contact?.display_name ?? request.contact?.username ?? "liên hệ";
  const contactUser = request.contact?.username;
  const convLabel = !request.conversation_id
    ? "Chờ duyệt liên hệ mới"
    : request.conversation?.type === "group"
      ? `Chờ duyệt vào nhóm${request.conversation.name ? ` ${request.conversation.name}` : ""}`
      : "Chờ duyệt chat mới";

  async function act(kind: "approve" | "reject") {
    if (busy) return;
    setBusy(kind);
    setErr(null);
    try {
      if (kind === "approve") await onApprove(request.id);
      else await onReject(request.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Có lỗi xảy ra");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="bg-surface border border-amber-500/20 rounded-3xl p-5 space-y-4 relative overflow-hidden">
      <div className="absolute -top-10 -right-10 w-28 h-28 bg-amber-500/10 rounded-full blur-2xl pointer-events-none" />
      {/* Header pill + time */}
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-300 text-xs font-bold">
          <Icon name="shield" size={14} />
          {convLabel}
        </span>
        <span className="text-xs text-foreground/50">
          {timeAgo(request.requested_at)}
        </span>
      </div>
      {/* Chi tiết */}
      <div className="flex items-start gap-3.5 bg-surface-2/70 p-3.5 rounded-2xl border border-line">
        <EmojiAvatar
          emoji={request.contact?.avatar_emoji}
          bg={request.contact?.avatar_bg}
          path={request.contact?.avatar_url}
          size={44}
        />
        <div className="space-y-1 min-w-0">
          <p className="text-sm text-foreground font-medium leading-snug">
            <span className="text-accent font-bold">{childName}</span> muốn kết
            nối và chat với{" "}
            <span className="text-amber-600 dark:text-amber-300 font-bold">
              {contactName}
              {contactUser ? ` (@${contactUser})` : ""}
            </span>
          </p>
          <p className="text-xs text-foreground/60 flex items-center gap-1">
            <Icon name="lock" size={14} />
            Chỉ sau khi ba mẹ duyệt mới chat được
          </p>
        </div>
      </div>
      {err && <p className="text-xs text-rose-500 px-1">{err}</p>}
      {/* Actions */}
      <div className="flex items-center justify-end gap-2.5 pt-1">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void act("reject")}
          className="min-h-[44px] bg-surface-2 hover:bg-surface-2/70 text-foreground/80 px-5 rounded-full text-sm font-medium transition-all duration-150 active:scale-95 border border-line disabled:opacity-50"
        >
          Từ chối
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void act("approve")}
          className="min-h-[44px] bg-accent hover:bg-accent-soft text-accent-ink px-6 rounded-full text-sm font-bold shadow-lg shadow-accent/20 transition-all duration-150 active:scale-95 flex items-center gap-1.5 disabled:opacity-50"
        >
          <Icon name="check" size={16} />
          {busy === "approve" ? "Đang duyệt…" : "Duyệt"}
        </button>
      </div>
    </div>
  );
}
