"use client";
import { Avatar } from "@/components/ui/Avatar";
import { Sheet } from "@/components/ui/Sheet";
import { showToast } from "@/lib/push/toast";
import { forwardMessage, useChatStore } from "@/lib/stores/chat";
import type { ConvSummary, Msg } from "@/lib/stores/chat";
import { useState } from "react";

/** Sheet chọn conv đích để chuyển tiếp tin — tap conv → forwardMessage
 *  (attachments được re-encrypt dưới path conv đích). */
export function ForwardSheet({
  msg,
  exclude,
  onClose,
}: {
  msg: Msg | null;
  /** conv hiện tại — không hiện trong danh sách đích */
  exclude?: string;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const targets = useChatStore((s) => s.conversations).filter(
    (c) => c.id !== exclude,
  );

  const pick = async (conv: ConvSummary) => {
    if (!msg || busy) return;
    setBusy(true);
    try {
      const ok = await forwardMessage(conv.id, msg);
      showToast(ok ? "↪ Đã chuyển tiếp" : "⚠️ Không chuyển được tin này");
    } catch {
      showToast("⚠️ Chuyển tiếp thất bại");
    }
    setBusy(false);
    onClose();
  };

  return (
    <Sheet open={!!msg} onClose={onClose} title="Chuyển tiếp tới…">
      <div className="max-h-[55vh] divide-y divide-line/50 overflow-y-auto pb-2">
        {targets.map((c) => (
          <button
            key={c.id}
            type="button"
            disabled={busy}
            onClick={() => void pick(c)}
            className="flex w-full items-center gap-3 px-1 py-3 text-left transition-colors hover:bg-foreground/[0.03] active:bg-foreground/[0.06] disabled:opacity-50"
          >
            <Avatar emoji={c.emoji} bg={c.bg} path={c.avatarUrl} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-bold text-foreground">
                {c.name}
              </span>
              <span className="text-[11px] font-medium text-foreground/45">
                {c.kind === "group"
                  ? `${c.memberIds.length} thành viên`
                  : "Trò chuyện riêng"}
              </span>
            </span>
            <span className="text-foreground/30">{busy ? "…" : "→"}</span>
          </button>
        ))}
        {!targets.length ? (
          <p className="py-6 text-center text-[13px] font-medium text-foreground/45">
            Không có cuộc trò chuyện nào khác
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
