"use client";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { useMemo } from "react";
import { ConversationItem } from "./ConversationItem";
import type { ChatFilter } from "./ChatsHeader";
import type { ConvSummary } from "@/lib/stores/chat";

/** Danh sách conv + empty state + reassurance footer 🔒 */
export function ConversationList({
  conversations,
  query,
  filter,
}: {
  conversations: ConvSummary[];
  query: string;
  filter: ChatFilter;
}) {
  const q = query.trim().toLowerCase();
  const list = useMemo(
    () =>
      conversations.filter((c) => {
        if (q && !c.name.toLowerCase().includes(q)) return false;
        if (filter === "unread" && c.unread === 0) return false;
        if (filter === "family" && c.label !== "Gia đình" && c.id !== "c-nha") return false;
        if (filter === "friends" && c.kind === "group" && c.label === "Gia đình") return false;
        return true;
      }),
    [conversations, q, filter],
  );

  if (list.length === 0) {
    return (
      <EmptyState
        emoji={q || filter !== "all" ? "🔍" : "💌"}
        title={
          q
            ? "Không tìm thấy ai hết"
            : filter === "unread"
              ? "Đã đọc hết rồi, giỏi lắm! 🎉"
              : "Chưa có cuộc trò chuyện nào"
        }
        hint={
          q
            ? `Thử tìm tên khác nha — "${query}" không có trong danh bạ.`
            : "Bấm nút ✎ bên dưới để bắt đầu trò chuyện với gia đình!"
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-2 px-3 pt-2 pb-28">
      {list.map((c) => (
        <ConversationItem key={c.id} conv={c} />
      ))}

      {/* Reassurance card — E2E cho cả gia đình */}
      <div className="flex flex-col items-center px-4 pt-6 pb-4 text-center">
        <div className="mb-2.5 flex h-11 w-11 items-center justify-center rounded-full border border-accent/20 bg-surface text-accent shadow-inner">
          <Icon name="shield" size={20} filled />
        </div>
        <p className="text-xs font-bold tracking-tight text-foreground">
          Bảo mật mã hoá đầu-cuối an toàn cho cả gia đình
        </p>
        <p className="mt-1 max-w-xs text-[11px] leading-relaxed font-medium text-foreground/50">
          Tin nhắn, hình ảnh và cuộc gọi hoàn toàn riêng tư giữa các thành viên.
        </p>
      </div>
    </div>
  );
}
