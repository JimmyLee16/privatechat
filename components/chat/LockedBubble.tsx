"use client";
import { Icon, type IconName } from "@/components/ui/Icon";
import { cn } from "@/lib/utils/cn";
import { msgTime } from "@/lib/utils/format";
import { requestV3Resend } from "@/lib/messages/v3-loss-recovery";
import { showToast } from "@/lib/push/toast";
import { useState } from "react";
import { create } from "zustand";

// ── Resend-request backoff (M3-PR6) ─────────────────────────────────────────
// Per-messageId, memory-only (KHÔNG persist — spec). Zustand module store thay
// local state vì MessageList virtualize rows: bubble unmount khi scroll ra
// viewport không được mất backoff (user tap → scroll → quay lại vẫn disable).
const RESEND_BACKOFF_MS = 30_000;

interface ResendBackoffState {
  /**
   * messageId → expiry ts (ms). Entry TỒN TẠI ⇔ đang trong backoff — timeout
   * xoá đúng lúc hết hạn nên render không cần Date.now() (react-hooks/purity).
   * Giá trị expiry chỉ đóng vai trò token chống xoá nhầm khi renew.
   */
  until: Record<string, number>;
  markResendRequested: (messageId: string) => void;
}

const useResendBackoff = create<ResendBackoffState>((set) => ({
  until: {},
  markResendRequested: (messageId) => {
    const expiry = Date.now() + RESEND_BACKOFF_MS;
    set((s) => ({ until: { ...s.until, [messageId]: expiry } }));
    setTimeout(() => {
      set((s) => {
        // Chỉ xoá khi entry vẫn là lần mark này — tap lại sau expiry tạo
        // entry mới (token khác), timeout cũ không được xoá nhầm.
        if (s.until[messageId] !== expiry) return {};
        const next = { ...s.until };
        delete next[messageId];
        return { until: next };
      });
    }, RESEND_BACKOFF_MS + 250);
  },
}));

// ── Copy theo lockReason (tiếng Việt — M3-PR6 spec) ─────────────────────────
type LockCopy = { text: string; icon: IconName; retry: boolean };

const LOCK_COPY: Record<string, LockCopy> = {
  "no-copy": {
    text: "Tin nhắn này không có bản copy cho thiết bị này",
    icon: "smartphone",
    retry: true,
  },
  "no-session": {
    text: "Không thể khôi phục khóa cho tin nhắn này",
    icon: "key",
    retry: true,
  },
  gap: {
    text: "Thiết bị này bị lệch đồng bộ — cần gửi lại",
    icon: "refresh-cw",
    retry: true,
  },
  corrupt: {
    text: "Tin nhắn bị lỗi hoặc đã bị thay đổi",
    icon: "alert",
    retry: false,
  },
  "locked-device": {
    text: "Cần mở khóa để đọc tin nhắn",
    icon: "lock",
    retry: false,
  },
};
const UNKNOWN_COPY: LockCopy = {
  text: "Không thể đọc tin nhắn này",
  icon: "lock",
  retry: false,
};

/** Placeholder cho tin không giải được (monitor) hoặc đã thu hồi */
export function LockedBubble({
  at,
  own,
  deleted,
  lockReason,
  messageId,
  convId,
}: {
  at: string;
  own?: boolean;
  /** deleted_at set → "đã thu hồi" thay vì 🔒 riêng tư */
  deleted?: boolean;
  /** v3 decrypt failure reason — undefined cho v1/v2 legacy fail */
  lockReason?: string;
  /** Cần cho resend-request — thiếu thì không render nút retry */
  messageId?: string;
  convId?: string;
}) {
  const [busy, setBusy] = useState(false);
  const backoffUntil = useResendBackoff((s) =>
    messageId ? s.until[messageId] : undefined,
  );
  // Entry tồn tại ⇔ đang backoff (store tự xoá đúng hạn — xem comment store).
  const inBackoff = backoffUntil != null;

  // copy luôn defined — deleted branch không đọc copy nhưng giữ type non-null.
  const copy = (lockReason ? LOCK_COPY[lockReason] : undefined) ?? UNKNOWN_COPY;
  const canRetry =
    !deleted &&
    !busy &&
    !inBackoff &&
    Boolean(copy?.retry && messageId && convId);

  const onRequestResend = async () => {
    if (!messageId || !convId || busy || inBackoff) return;
    setBusy(true);
    try {
      const result = await requestV3Resend({ messageId, convId });
      if (result === "queued") {
        useResendBackoff.getState().markResendRequested(messageId);
      } else {
        showToast("Không gửi được yêu cầu — thử lại sau");
      }
    } catch {
      showToast("Không gửi được yêu cầu — thử lại sau");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`flex flex-col ${own ? "items-end self-end" : "items-start"} max-w-[80%]`}>
      <div
        className={`flex items-center gap-2 border px-4 py-3 text-[13px] font-semibold ${
          own
            ? "rounded-[22px] rounded-br-md border-foreground/15 bg-surface-2/40"
            : "rounded-[22px] rounded-bl-md border-foreground/15 bg-surface-2/40"
        } text-foreground/40 select-none ${deleted ? "border-solid italic" : "border-dashed"}`}
      >
        {deleted ? (
          <Icon name="trash" size={14} className="shrink-0" />
        ) : (
          <Icon name={copy.icon} size={14} filled={copy.icon === "lock"} className="shrink-0" />
        )}
        <span className="leading-relaxed">
          {deleted ? "Tin nhắn đã được thu hồi" : copy.text}
        </span>
      </div>
      {!deleted && copy.retry && messageId && convId ? (
        <button
          type="button"
          disabled={!canRetry}
          onClick={() => void onRequestResend()}
          className={cn(
            "mt-1.5 flex min-h-[44px] items-center justify-center gap-1.5 self-stretch rounded-full border px-4",
            "text-[13px] font-bold transition-all active:scale-[0.97]",
            "disabled:pointer-events-none disabled:opacity-60",
            inBackoff
              ? "border-line bg-surface-2/60 text-foreground/45"
              : "border-accent/30 bg-accent/10 text-accent",
          )}
        >
          <Icon
            name={inBackoff ? "check" : "refresh-cw"}
            size={14}
            className={busy ? "animate-spin" : undefined}
          />
          {inBackoff ? "Đã gửi yêu cầu" : "Yêu cầu gửi lại"}
        </button>
      ) : null}
      <span className="mt-1 text-[11px] font-bold text-foreground/35 select-none">
        {msgTime(at)}
      </span>
    </div>
  );
}
