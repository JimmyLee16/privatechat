"use client";

import type { MonitorMessage } from "@/lib/hooks/use-monitor";
import { EmojiAvatar } from "./_shared";
import { Icon } from "@/components/ui/Icon";
import { formatTime } from "@/lib/utils/format";

// MonitorFeed — stream tin nhắn trong monitor view của parent:
//   • tin CON gửi → bubble phải, plaintext (đã decrypt qua sender-key wrap)
//   • tin PEER    → bubble trái dashed 🔒 "Tin nhắn riêng tư" + timestamp
//     (LockedBubble pattern — parent không có sender key của peer)
// View chính thức của /family/[childId]/chat/[id] — KHÔNG swap sang
// <MessageList readOnly>: pipeline monitor giải mã bằng sender key của con
// (useMonitorMessages), khác path chat-store của MessageList.
export function MonitorFeed({
  messages,
  childName,
  peerName,
  peerEmoji,
  peerBg,
  peerPath,
  loading,
}: {
  messages: MonitorMessage[];
  childName: string;
  peerName?: string;
  peerEmoji?: string | null;
  peerBg?: string | null;
  peerPath?: string | null;
  loading?: boolean;
}) {
  if (loading) {
    return (
      <p className="py-10 text-center text-sm text-foreground/50">
        Đang tải tin nhắn…
      </p>
    );
  }
  if (messages.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-foreground/50">
        Chưa có tin nhắn nào 👋
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3.5">
      {messages.map((m) => {
        const t = formatTime(m.row.created_at);
        if (m.row.deleted_at) {
          return (
            <div
              key={m.row.id}
              className={`flex ${m.isChild ? "justify-end" : "justify-start"}`}
            >
              <span className="italic text-xs text-foreground/45 border border-line rounded-2xl px-4 py-2">
                Tin nhắn đã xoá
              </span>
            </div>
          );
        }
        if (m.row.message_type === "system") {
          return (
            <div key={m.row.id} className="flex justify-center">
              <span className="px-3.5 py-1 bg-surface-2/80 border border-line rounded-full text-[11px] text-foreground/60 font-semibold">
                {m.text ?? "Tin nhắn hệ thống"}
              </span>
            </div>
          );
        }
        // Peer message → locked placeholder (không giải được — cố ý)
        if (m.locked) {
          return (
            <div
              key={m.row.id}
              className="flex items-end gap-2 justify-start max-w-[85%]"
            >
              <div
                className="w-7 h-7 shrink-0 mb-1"
                title={peerName ?? "Bạn bè"}
              >
                <EmojiAvatar emoji={peerEmoji} bg={peerBg} path={peerPath} size={28} />
              </div>
              <div className="flex flex-col items-start">
                <div className="bg-surface-2/90 border border-dashed border-line rounded-2xl rounded-bl-md px-4 py-2.5 shadow-sm flex items-center gap-2">
                  <Icon name="lock" size={14} className="text-foreground/50" />
                  <span className="italic text-[13.5px] text-foreground/60">
                    Tin nhắn riêng tư
                  </span>
                </div>
                <span className="text-[10.5px] text-foreground/45 mt-1 ml-1.5">
                  {t}
                </span>
              </div>
            </div>
          );
        }
        // Child message → readable bubble (phải)
        return (
          <div
            key={m.row.id}
            className="flex flex-col items-end self-end max-w-[82%]"
          >
            <div className="bg-accent text-accent-ink font-semibold rounded-2xl rounded-tr-md px-4 py-2.5 shadow-md border border-accent/40 text-[14.5px] leading-relaxed">
              {m.text ?? "🔐 Đang mã hoá…"}
            </div>
            <div className="flex items-center gap-1 mt-1 mr-1">
              <span className="text-[10.5px] text-foreground/50">
                {childName} · {t}
              </span>
              <Icon name="check-check" size={15} className="text-accent" />
            </div>
          </div>
        );
      })}
      <div className="flex justify-center pt-3 pb-1">
        <div className="flex items-center gap-1.5 text-foreground/40 text-[11px]">
          <Icon name="shield-check" size={13} />
          Mã hoá đầu cuối E2EE cho gia đình
        </div>
      </div>
    </div>
  );
}
