"use client";
import { MessageTicks } from "@/components/chat/MessageTicks";
import { Avatar } from "@/components/ui/Avatar";
import { Icon } from "@/components/ui/Icon";
import { UnreadBadge } from "@/components/ui/UnreadBadge";
import { cn } from "@/lib/utils/cn";
import { timeLabel } from "@/lib/utils/format";
import {
  maskMessageForDisplay,
  useContentFilterEnabled,
} from "@/lib/utils/content-filter";
import { useLastMessage } from "@/lib/hooks/use-conversations";
import { usePresence } from "@/lib/hooks/use-presence";
import { useTyping } from "@/lib/hooks/use-typing";
import { senderName, useChatStore } from "@/lib/stores/chat";
import { isParentRole } from "@/lib/stores/family";
import type { ConvSummary } from "@/lib/stores/chat";
import Link from "next/link";

function previewText(conv: ConvSummary, text: string | null, senderId: string, me: string | null, attachment?: { kind: string }): string {
  const mine = senderId === me;
  const sender = conv.kind === "group" && !mine ? `${senderName(senderId, conv.id)}: ` : mine ? "Bạn: " : "";
  if (text == null) return "🔒 Tin nhắn mã hoá";
  if (attachment?.kind === "image") return `${sender}Đã gửi 1 ảnh mã hoá 🖼️`;
  if (attachment?.kind === "file") return `${sender}📎 ${text || "Tệp đính kèm"}`;
  return sender + text;
}

/** 1 dòng conv trong list — emoji avatar, preview, giờ, unread, presence, theme-tinted */
export function ConversationItem({ conv }: { conv: ConvSummary }) {
  const presence = usePresence();
  const typing = useTyping(conv.id);
  const last = useLastMessage(conv.id);
  const filterOn = useContentFilterEnabled();
  const me = useChatStore((s) => s.me);
  const myRole = useChatStore((s) => s.myRole);
  const peerOnline =
    conv.kind === "dm" && conv.peerId
      ? presence[conv.peerId] === "online"
      : undefined;


  const typingNames = typing.map((id) => senderName(id, conv.id)).join(", ");

  return (
    <Link
      href={`/chat/${conv.id}`}
      data-conv-theme={conv.theme}
      className={cn(
        "group flex items-center gap-3.5 rounded-3xl border border-transparent p-3",
        "bg-surface/60 hover:bg-surface-2 transition-all active:scale-[0.99] shadow-sm",
      )}
    >
      <div className="relative shrink-0">
        <Avatar
          emoji={conv.emoji}
          bg={conv.bg}
          path={conv.avatarUrl}
          size="lg"
          className="transition-transform duration-300 group-hover:scale-105"
        />
        {peerOnline ? (
          <span className="absolute bottom-0.5 right-0.5 h-3.5 w-3.5 rounded-full border-[2.5px] border-surface bg-emerald-400 shadow-sm" />
        ) : null}
        {conv.kind === "group" ? (
          <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-line bg-surface-2">
            <Icon name="users" size={11} className="conv-accent" />
          </span>
        ) : null}
      </div>

      <div className="min-w-0 flex-1">
        <div className="mb-0.5 flex items-baseline justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <h3 className="truncate text-[15px] font-extrabold tracking-tight text-foreground transition-colors group-hover:text-[var(--conv-accent)]">
              {conv.name}
            </h3>
            {conv.label ? (
              <span className="conv-accent shrink-0 rounded-full bg-foreground/5 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide">
                {conv.label}
              </span>
            ) : null}
          </div>
          {last ? (
            <span
              className={cn(
                "shrink-0 text-xs font-bold",
                conv.unread > 0 ? "conv-accent" : "text-foreground/45",
              )}
            >
              {timeLabel(last.created_at)}
            </span>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-2">
          {conv.approvalPending ? (
            <p className="flex items-center gap-1.5 text-[13px] font-bold text-amber-600 dark:text-amber-300">
              <Icon name="hourglass" size={13} className="shrink-0" />
              <span className="truncate">
                {isParentRole(myRole)
                  ? `Chờ phụ huynh của ${conv.name} duyệt`
                  : "Chờ ba mẹ duyệt"}
              </span>
            </p>
          ) : typingNames ? (
            <p className="conv-accent flex items-center gap-1.5 text-[13px] font-bold">
              <span className="truncate">{typingNames} đang gõ</span>
              <span className="flex items-center gap-0.5 pt-0.5">
                <i className="typing-dot h-1 w-1 rounded-full bg-current" />
                <i className="typing-dot h-1 w-1 rounded-full bg-current" />
                <i className="typing-dot h-1 w-1 rounded-full bg-current" />
              </span>
            </p>
          ) : (
            <p className="truncate pr-1 text-[13px] font-medium text-foreground/55">
              {last
                ? previewText(
                    conv,
                    maskMessageForDisplay(last, filterOn).plaintext,
                    last.sender_id,
                    me,
                    last.attachment,
                  )
                : "Chưa có tin nhắn"}
            </p>
          )}
          {conv.unread > 0 ? (
            <UnreadBadge count={conv.unread} />
          ) : last && last.sender_id === me ? (
            <MessageTicks status={last.status} className="shrink-0" />
          ) : null}
        </div>
      </div>
    </Link>
  );
}
