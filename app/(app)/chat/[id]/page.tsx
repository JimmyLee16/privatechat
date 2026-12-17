"use client";
import { ChatHeader } from "@/components/chat/ChatHeader";
import { ComposerBar } from "@/components/chat/ComposerBar";
import { MessageList } from "@/components/chat/MessageList";
import { PinnedBar } from "@/components/chat/PinnedBar";
import { ForwardSheet } from "@/components/chat/ForwardSheet";
import { EmptyState } from "@/components/ui/EmptyState";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { useMessages, senderName } from "@/lib/hooks/use-messages";
import { showToast } from "@/lib/push/toast";
import { useConversations } from "@/lib/hooks/use-conversations";
import { useChildControls } from "@/lib/hooks/use-family";
import { isParentRole } from "@/lib/stores/family";
import {
  editMessage,
  searchConvMessages,
  unpinMessage,
  useChatStore,
} from "@/lib/stores/chat";
import { quietStateNow } from "@/lib/utils/quiet";
import type { Msg } from "@/lib/stores/chat";
import Link from "next/link";
import dynamic from "next/dynamic";
import { use, useCallback, useEffect, useRef, useState } from "react";

const GamePickerSheet = dynamic(
  () =>
    import("@/components/games/GamePickerSheet").then(
      (m) => m.GamePickerSheet,
    ),
  { ssr: false },
);

// /chat/[id] — conversation view: header (+call buttons, banner) + list + composer.
export default function ChatPage({ params }: PageProps<"/chat/[id]">) {
  const { id } = use(params);
  const convs = useConversations();
  const conv = convs.find((c) => c.id === id);
  const { messages, send, sendTyping, markRead } = useMessages(id);
  const me = useChatStore((s) => s.me);
  const pins = useChatStore((s) => s.pins[id]);
  const searchTarget = useChatStore((s) => s.searchTarget);
  const blockedIds = useChatStore((s) => s.blockedIds);
  const myRole = useChatStore((s) => s.myRole);
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  const [forwardMsg, setForwardMsg] = useState<Msg | null>(null);
  const [gamesOpen, setGamesOpen] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);

  // in-conv search state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [matches, setMatches] = useState<string[]>([]);
  const [matchIdx, setMatchIdx] = useState(0);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hlTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchGeneration = useRef(0);

  // Quiet hours — child đọc row child_controls của mình (cc_select).
  // UI chỉ là convenience: msg_insert RLS vẫn chặn server-side.
  const { controls } = useChildControls(me);
  const quiet = quietStateNow(controls);

  useEffect(() => {
    markRead();
  }, [markRead, id]);

  // info page "Tìm kiếm" → handoff qua store flag.
  // Mở search bar ở render phase (adjust-during-render), clear flag trong effect.
  const [prevSearchTarget, setPrevSearchTarget] = useState(searchTarget);
  if (searchTarget !== prevSearchTarget) {
    setPrevSearchTarget(searchTarget);
    if (searchTarget === id) setSearchOpen(true);
  }
  useEffect(() => {
    if (searchTarget !== null) useChatStore.getState().setSearchTarget(null);
  }, [searchTarget]);

  // debounce query → searchConvMessages (session cache + bounded decrypt).
  // Cả store và page đều có generation gate: completion cũ không đè kết quả mới.
  useEffect(() => {
    const generation = ++searchGeneration.current;
    if (!searchOpen) return;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      void searchConvMessages(id, searchQ)
        .then((ids) => {
          if (generation !== searchGeneration.current) return;
          setMatches(ids);
          setMatchIdx(ids.length ? ids.length - 1 : 0); // mới nhất trước
        })
        .catch(() => {
          if (generation !== searchGeneration.current) return;
          setMatches([]);
          setMatchIdx(0);
        });
    }, 250);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
      if (generation === searchGeneration.current) searchGeneration.current += 1;
    };
  }, [searchQ, searchOpen, id]);

  useEffect(
    () => () => {
      if (hlTimer.current) clearTimeout(hlTimer.current);
    },
    [],
  );

  const jumpToMsg = useCallback((msgId: string) => {
    setHighlightId(msgId);
    document
      .querySelector(`[data-msg-id="${msgId}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (hlTimer.current) clearTimeout(hlTimer.current);
    hlTimer.current = setTimeout(() => setHighlightId(null), 1800);
  }, []);

  const stepMatch = (dir: 1 | -1) => {
    if (!matches.length) return;
    const next = (matchIdx + dir + matches.length) % matches.length;
    setMatchIdx(next);
    jumpToMsg(matches[next]);
  };

  // matchIdx mới sau search → jump tới kết quả mới nhất
  const prevMatchCount = useRef(0);
  useEffect(() => {
    if (matches.length && matches.length !== prevMatchCount.current) {
      jumpToMsg(matches[matchIdx]);
    }
    prevMatchCount.current = matches.length;
  }, [matches, matchIdx, jumpToMsg]);

  if (!conv) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center">
        <EmptyState
          emoji="🫥"
          title="Cuộc trò chuyện không tồn tại"
          hint="Có thể nó đã bị xoá hoặc bạn chưa được thêm vào."
          action={
            <Link href="/chats">
              <Button variant="surface">Về danh sách chat</Button>
            </Link>
          }
        />
      </main>
    );
  }

  const msgById = (mid: string) => messages.find((m) => m.id === mid);

  return (
    <div
      data-conv-theme={conv.theme}
      className="flex h-dvh flex-col transition-colors duration-300"
    >
      <ChatHeader
        conv={conv}
        onSearch={() => setSearchOpen(true)}
      />

      {searchOpen ? (
        <div className="flex items-center gap-2 border-b border-line bg-surface/80 px-3 py-2 backdrop-blur-md">
          <input
            autoFocus
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Tìm trong cuộc trò chuyện…"
            aria-label="Tìm trong cuộc trò chuyện"
            className="h-9 min-w-0 flex-1 rounded-full border border-line bg-surface-2 px-4 text-[14px] font-medium text-foreground outline-none placeholder:text-foreground/40"
          />
          {searchQ ? (
            <span className="shrink-0 text-[11px] font-bold tabular-nums text-foreground/50">
              {matches.length ? `${matchIdx + 1}/${matches.length}` : "0"}
            </span>
          ) : null}
          <button
            type="button"
            aria-label="Kết quả trước"
            disabled={!matches.length}
            onClick={() => stepMatch(-1)}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-foreground/70 active:scale-90 disabled:opacity-35"
          >
            <Icon name="chevron-up" size={15} />
          </button>
          <button
            type="button"
            aria-label="Kết quả sau"
            disabled={!matches.length}
            onClick={() => stepMatch(1)}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-foreground/70 active:scale-90 disabled:opacity-35"
          >
            <Icon name="chevron-down" size={15} />
          </button>
          <button
            type="button"
            aria-label="Đóng tìm kiếm"
            onClick={() => {
              setSearchOpen(false);
              setSearchQ("");
              setMatches([]);
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-foreground/70 active:scale-90"
          >
            <Icon name="x" size={15} />
          </button>
        </div>
      ) : null}

      {pins?.length ? (
        <PinnedBar
          pins={pins}
          resolve={msgById}
          onJump={jumpToMsg}
          onUnpin={(mid) => unpinMessage(id, mid)}
        />
      ) : null}

      <MessageList
        conv={conv}
        messages={messages}
        onReply={setReplyTo}
        onEdit={setEditing}
        onForward={setForwardMsg}
        highlightId={highlightId}
      />
      {/* Conv chờ duyệt (0022) — locked: banner thay composer cho MỌI thành viên
          (con → chờ ba mẹ; adult → chờ phụ huynh của peer — DM name = tên peer).
          msg_insert RLS cũng chặn phía server. */}
      {conv.approvalPending ? (
        <div className="flex items-center justify-center gap-2.5 border-t border-amber-400/25 bg-amber-400/10 px-4 py-3.5 safe-bottom">
          <Icon
            name="hourglass"
            size={16}
            className="shrink-0 text-amber-600 dark:text-amber-300"
          />
          <span className="text-[13px] font-semibold text-amber-700 dark:text-amber-300">
            {isParentRole(myRole)
              ? `Đang chờ phụ huynh của ${conv.name} duyệt 👀`
              : "Đang chờ ba mẹ duyệt 👀"}
          </span>
        </div>
      ) : /* DM mình đã chặn peer → thay composer bằng bar bỏ chặn
          (server cũng deny msg_insert qua is_blocked_in_dm). */
      conv.kind === "dm" && conv.peerId && blockedIds[conv.peerId] ? (
        <div className="flex items-center justify-center gap-3 border-t border-line bg-surface px-4 py-3.5 safe-bottom">
          <span className="text-[13px] font-semibold text-foreground/55">
            Bạn đã chặn người này
          </span>
          <button
            type="button"
            onClick={() =>
              void useChatStore
                .getState()
                .unblockUser(conv.peerId!)
                .then((ok) =>
                  ok
                    ? showToast("Đã bỏ chặn — nhắn được rồi")
                    : showToast("⚠️ Thử lại"),
                )
            }
            className="min-h-[44px] rounded-full border border-accent/30 bg-accent/10 px-5 text-[14px] font-bold text-accent active:scale-[0.97]"
          >
            Bỏ chặn
          </button>
        </div>
      ) : (
      <ComposerBar
        onSend={(t, replyToId) => {
          if (editing) editMessage(id, editing.id, t);
          else send(t, replyToId);
          setEditing(null);
        }}
        onTyping={sendTyping}
        replyTo={replyTo}
        replySenderLabel={
          replyTo ? senderName(replyTo.sender_id) : undefined
        }
        onCancelReply={() => setReplyTo(null)}
        editing={editing}
        onCancelEdit={() => setEditing(null)}
        onSendFiles={(files) =>
          useChatStore.getState().sendFiles(id, files, replyTo?.id ?? null)
        }
        onSendVoice={(blob, durationMs) =>
          useChatStore.getState().sendFiles(id, [
            {
              blob,
              name: `voice-${Date.now()}.${blob.type.includes("mp4") ? "m4a" : "webm"}`,
              mime: blob.type || "audio/webm",
              duration_ms: durationMs,
            },
          ])
        }
        onSendSticker={(s) => useChatStore.getState().sendSticker(id, s)}
        onPickGame={() => setGamesOpen(true)}
        quietBlocked={quiet.blocked}
        quietUntil={quiet.until ?? "06:00"}
      />
      )}

      <ForwardSheet
        msg={forwardMsg}
        exclude={id}
        onClose={() => setForwardMsg(null)}
      />
      <GamePickerSheet
        open={gamesOpen}
        onClose={() => setGamesOpen(false)}
        convId={id}
      />
    </div>
  );
}
