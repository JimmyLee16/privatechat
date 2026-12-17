"use client";

// /family/[childId]/chat/[id] — monitor view CHỈ ĐỌC của parent.
// MonitorFeed là view chính thức: tin con decrypt qua sender key của con
// (useMonitorMessages), tin peer → LockedBubble 🔒. KHÔNG dùng MessageList —
// contract cuối của nó cần `conv: ConvSummary` + pipeline chat-store của
// chính viewer (openConv/decrypt bằng key mình), parent không phải member
// của conv con nên path đó không áp dụng được.
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  useChildConversations,
  useMonitorMessages,
} from "@/lib/hooks/use-monitor";
import { useFamily } from "@/lib/hooks/use-family";
import { MonitorFeed } from "@/components/family/MonitorFeed";
import { EmojiAvatar } from "@/components/family/_shared";
import { Icon } from "@/components/ui/Icon";

export default function MonitorChatPage() {
  const { childId, id: convId } = useParams<{
    childId: string;
    id: string;
  }>();

  const { children } = useFamily();
  const child = children.find((c) => c.id === childId);
  const childName = child?.display_name ?? child?.username ?? "Con";

  const { items: convs } = useChildConversations(childId);
  const convEntry = convs.find((c) => c.conversation.id === convId);
  const peer = convEntry?.peer ?? null;
  const conv = convEntry?.conversation ?? null;

  const { messages, hasChildKey, loading } = useMonitorMessages(
    childId,
    convId,
  );

  const convTitle =
    conv?.type === "group" ? (conv.name ?? "Nhóm") : (peer?.display_name ?? peer?.username ?? "DM");

  return (
    <div className="min-h-dvh bg-surface flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-40 flex items-center justify-between px-4 py-2.5 bg-surface/90 backdrop-blur-md border-b border-line safe-top">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href={`/family/${childId}`}
            aria-label="Quay lại"
            className="w-10 h-10 flex items-center justify-center text-foreground rounded-full hover:bg-surface-2 active:scale-95 transition-all shrink-0"
          >
            <Icon name="back" size={24} />
          </Link>
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative flex items-center shrink-0">
              <EmojiAvatar
                emoji={child?.avatar_emoji}
                bg={child?.avatar_bg}
                path={child?.avatar_url}
                size={40}
              />
              {peer && (
                <span className="-ml-3 opacity-90">
                  <EmojiAvatar
                    emoji={peer.avatar_emoji}
                    bg={peer.avatar_bg}
                    path={peer.avatar_url}
                    size={32}
                  />
                </span>
              )}
            </div>
            <div className="flex flex-col text-left min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="font-extrabold text-[17px] text-foreground tracking-tight leading-tight truncate">
                  {childName} ↔ {convTitle}
                </h1>
                <span className="px-1.5 py-0.5 bg-accent/20 text-accent text-[10px] font-bold rounded-full border border-accent/30 whitespace-nowrap">
                  Gia đình
                </span>
              </div>
              <div className="flex items-center gap-1 text-foreground/60">
                <Icon name="eye" size={12} />
                <span className="font-medium text-[11px] tracking-wide">
                  Chế độ xem của ba mẹ
                </span>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Content */}
      <div className="flex-1 flex flex-col px-4 pt-3 pb-32 w-full max-w-md mx-auto">
        {/* Privacy banner */}
        <section className="mt-1 mb-4">
          <div className="w-full bg-surface-2/95 border border-line rounded-2xl p-3 shadow-sm flex items-start gap-2.5">
            <div className="w-7 h-7 rounded-full bg-surface flex items-center justify-center shrink-0 mt-0.5 text-accent">
              <Icon name="lock" size={16} />
            </div>
            <p className="text-xs leading-relaxed text-foreground/70 font-medium">
              Chỉ đọc được tin nhắn của{" "}
              <strong className="text-accent font-semibold">{childName}</strong>
              {peer ? (
                <>
                  {" "}
                  — tin nhắn của{" "}
                  <strong className="text-foreground font-semibold">
                    {peer.display_name ?? peer.username}
                  </strong>{" "}
                  vẫn được mã hoá riêng tư.
                </>
              ) : (
                " — tin nhắn của bạn bè vẫn được mã hoá riêng tư."
              )}
              {!hasChildKey && !loading && (
                <>
                  {" "}
                  Chưa có khoá giải mã của con — tin con hiện 🔐. Khoá được
                  đồng bộ tự động khi con mở app một lần.
                </>
              )}
            </p>
          </div>
        </section>

        {/* Message stream */}
        <section className="flex-1 flex flex-col">
          <MonitorFeed
            messages={messages}
            childName={childName}
            peerName={peer?.display_name ?? peer?.username ?? undefined}
            peerEmoji={peer?.avatar_emoji}
            peerBg={peer?.avatar_bg}
            peerPath={peer?.avatar_url}
            loading={loading}
          />
        </section>
      </div>

      {/* Footer — no composer, strictly read-only */}
      <footer className="fixed bottom-0 left-0 w-full z-40 px-4 pt-3 pb-6 bg-surface/95 backdrop-blur-lg border-t border-line safe-bottom">
        <div className="w-full max-w-md mx-auto flex flex-col items-center">
          <div className="w-full bg-surface-2 py-2.5 px-4 rounded-full border border-line flex items-center justify-center gap-2 shadow-inner min-h-[44px]">
            <span className="text-sm">👁</span>
            <span className="font-bold text-[13.5px] text-foreground tracking-tight">
              Chế độ xem — ba mẹ không thể nhắn tin
            </span>
          </div>
          <div className="flex items-center gap-1.5 mt-2 text-foreground/55 text-[11.5px] font-medium">
            <span>Bảo vệ quyền riêng tư & an toàn cho con</span>
            <span className="text-[13px]">🛡️</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
