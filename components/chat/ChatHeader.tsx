"use client";
import { Avatar } from "@/components/ui/Avatar";
import { Icon } from "@/components/ui/Icon";
import { useCall } from "@/lib/stores/call";
import {
  convPresenceScope,
  usePresence,
  usePresenceScope,
} from "@/lib/hooks/use-presence";
import { useChildControls } from "@/lib/hooks/use-family";
import { isParentRole } from "@/lib/stores/family";
import { useChatStore } from "@/lib/stores/chat";
import type { ConvSummary } from "@/lib/stores/chat";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

/**
 * Header trong /chat/[id] — back + avatar/tên/presence + nút gọi 📞📹
 * (useCall().start qua frozen interface lib/stores/call của A5).
 * Slot `banner` render ngay dưới bar (extension point — hiện không ai truyền).
 * Banner giám sát (child_controls.show_monitoring_banner, 0005): con thấy
 * "👁 Ba mẹ có thể xem tin nhắn bạn gửi" ngay dưới bar — minh bạch với con.
 */
export function ChatHeader({
  conv,
  banner,
  backHref = "/chats",
  onSearch,
}: {
  conv: ConvSummary;
  /** Banner tuỳ biến render dưới header (extension point — hiện không ai truyền) */
  banner?: ReactNode;
  backHref?: string;
  /** mở thanh tìm kiếm trong conv */
  onSearch?: () => void;
}) {
  const router = useRouter();
  const presence = usePresence();
  const call = useCall();

  const me = useChatStore((s) => s.me);
  // M12 scoped presence — join channel của conv đang mở: group →
  // presence:conv:{id} (dm pair channel đã được auto-scope cover).
  usePresenceScope(convPresenceScope(conv, me));
  const myRole = useChatStore((s) => s.myRole);
  // Banner giám sát (0005): con đọc row child_controls của chính mình qua
  // cc_select (share cache familyStore với quiet-hours của /chat/[id]);
  // adult → truyền null cho hook để khỏi query.
  const { controls: myControls } = useChildControls(
    myRole === "child" ? me : null,
  );
  const showMonitor =
    myRole === "child" && myControls?.show_monitoring_banner === true;
  const peerPresence = conv.peerId ? presence[conv.peerId] : undefined;
  const onlineMembers =
    conv.kind === "group"
      ? conv.memberIds.filter((id) => id !== me && presence[id] === "online").length
      : 0;

  // Conv chờ duyệt: mọi thành viên đều thấy subtitle — con chờ ba mẹ,
  // adult chờ phụ huynh của peer (DM name = tên peer, server denormalize).
  const subtitle = conv.approvalPending
    ? isParentRole(myRole)
      ? `chờ phụ huynh của ${conv.name} duyệt`
      : "chờ ba mẹ duyệt"
    : conv.kind === "dm"
      ? peerPresence === "online"
        ? "đang hoạt động"
        : peerPresence === "away"
          ? "đang bận"
          : "ngoại tuyến"
      : `${conv.memberIds.length} thành viên${onlineMembers ? ` · ${onlineMembers} online` : ""}`;

  return (
    <div className="sticky top-0 z-40 border-b border-line bg-background/90 backdrop-blur-xl safe-top">
      <div className="flex min-h-[60px] w-full items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            aria-label="Quay lại"
            onClick={() => (backHref ? router.push(backHref) : router.back())}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-foreground/80 transition-all active:scale-95"
          >
            <Icon name="back" size={19} />
          </button>
          <Link
            href={`/chat/${conv.id}/info`}
            className="flex min-w-0 items-center gap-2.5"
          >
            <Avatar
              emoji={conv.emoji}
              bg={conv.bg}
              path={conv.avatarUrl}
              size="sm"
              presence={conv.kind === "dm" ? peerPresence : undefined}
            />
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1">
                <h1 className="truncate text-[16px] font-extrabold tracking-tight text-foreground">
                  {conv.name}
                </h1>
                <Icon name="lock" size={12} filled className="shrink-0 text-amber-400" />
              </div>
              <span
                className={`mt-0.5 flex items-center gap-1 text-[11px] font-semibold ${
                  peerPresence === "online" || onlineMembers
                    ? "text-emerald-500"
                    : "text-foreground/45"
                }`}
              >
                {(peerPresence === "online" || onlineMembers > 0) && (
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                )}
                {subtitle}
              </span>
            </div>
          </Link>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onSearch ? (
            <button
              type="button"
              aria-label="Tìm kiếm trong cuộc trò chuyện"
              onClick={onSearch}
              className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-foreground/70 transition-all hover:text-foreground active:scale-95"
            >
              <Icon name="search" size={19} />
            </button>
          ) : null}
          {!conv.approvalPending ? (
            <>
              <button
                type="button"
                aria-label="Gọi thoại"
                disabled={call.state !== "idle"}
                onClick={() => router.push(`/call/${conv.id}?media=audio`)}
                className="conv-accent flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface transition-all active:scale-95 disabled:opacity-50"
              >
                <Icon name="phone" size={18} />
              </button>
              <button
                type="button"
                aria-label="Gọi video"
                disabled={call.state !== "idle"}
                onClick={() => router.push(`/call/${conv.id}?media=video`)}
                className="conv-accent flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface transition-all active:scale-95 disabled:opacity-50"
              >
                <Icon name="video" size={19} />
              </button>
            </>
          ) : null}
        </div>
      </div>
      {showMonitor ? (
        <div className="flex justify-center border-b border-amber-500/20 bg-amber-500/10 py-1.5">
          <span className="text-[11px] font-medium text-amber-600 dark:text-amber-300">
            👁 Ba mẹ có thể xem tin nhắn bạn gửi
          </span>
        </div>
      ) : null}
      {banner}
    </div>
  );
}
