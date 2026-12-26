"use client";
import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/utils/cn";
import { dayLabel, sameDay } from "@/lib/utils/format";
import {
  maskMessageForDisplay,
  useContentFilterEnabled,
} from "@/lib/utils/content-filter";
import {
  pinMessage,
  reactToMessage,
  senderName,
  unpinMessage,
  unsendMessage,
  useChatStore,
} from "@/lib/stores/chat";
import { useTyping } from "@/lib/hooks/use-typing";
import { useConvCallLogs } from "@/lib/hooks/use-call-logs";
import { showToast } from "@/lib/push/toast";
import type { ConvSummary, Msg } from "@/lib/stores/chat";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CallLogItem, type CallLogLike } from "@/components/call/CallLogItem";
import { ChatBubble } from "./ChatBubble";
import { DateSeparator } from "./DateSeparator";
import { ImageViewer } from "./ImageViewer";
import { LockedBubble } from "./LockedBubble";
import { MessageActionSheet } from "./MessageActionSheet";
import { SystemBubble } from "./SystemBubble";
import { TypingBubble } from "./TypingBubble";

/**
 * Chronological list + JS scroll anchoring (không flex-col-reverse do WebKit).
 * Page là chủ lifecycle duy nhất và truyền messages xuống; component này chỉ
 * derive/render. Timeline, reply ID map và từng row đều memoized. Trên 300
 * timeline rows, chỉ mount viewport + overscan; offsets được đo bằng
 * ResizeObserver nên attachment/sticker có chiều cao thay đổi vẫn đúng.
 */
const NEAR_BOTTOM_PX = 80;
const LOAD_OLDER_TOP_PX = 96;
const VIRTUAL_THRESHOLD = 300;
const VIRTUAL_OVERSCAN_PX = 480;

type TimelineItem =
  | { at: string; key: string; msg: Msg; log?: undefined }
  | { at: string; key: string; msg?: undefined; log: CallLogLike };

type TimelineRow = {
  key: string;
  estimatedHeight: number;
  node: ReactNode;
};

const TimelineMessageRow = memo(function TimelineMessageRow({
  msg,
  own,
  senderLabel,
  replyTo,
  replySenderLabel,
  highlighted,
  filterOn,
  readOnly,
  onReact,
  onAction,
  onOpenImage,
}: {
  msg: Msg;
  own: boolean;
  senderLabel?: string;
  replyTo?: Msg | null;
  replySenderLabel?: string;
  highlighted: boolean;
  filterOn: boolean;
  readOnly?: boolean;
  onReact: (msg: Msg, emoji: string) => void;
  onAction?: (msg: Msg) => void;
  onOpenImage: (msg: Msg) => void;
}) {
  if (msg.message_type === "system") return <SystemBubble msg={msg} />;
  const locked = msg.plaintext === null;
  return (
    <div
      data-msg-id={msg.id}
      className={cn(
        "flex flex-col rounded-2xl transition-shadow",
        own ? "items-end" : "items-start",
        highlighted && "conv-accent ring-2 ring-offset-2 ring-offset-background",
      )}
    >
      {locked ? (
        <LockedBubble
          at={msg.created_at}
          own={own}
          deleted={msg.deleted}
          lockReason={msg.lockReason}
          messageId={msg.id}
          convId={msg.conv_id}
        />
      ) : (
        <ChatBubble
          msg={msg}
          own={own}
          filterOn={filterOn}
          senderLabel={senderLabel}
          replyTo={replyTo}
          replySenderLabel={replySenderLabel}
          readOnly={readOnly}
          onReact={onReact}
          onAction={onAction}
          onOpenImage={onOpenImage}
        />
      )}
    </div>
  );
});

const VirtualTimelineRow = memo(function VirtualTimelineRow({
  row,
  top,
  onMeasure,
}: {
  row: TimelineRow;
  top: number;
  onMeasure: (key: string, height: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => onMeasure(row.key, el.getBoundingClientRect().height);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [row.key, onMeasure]);

  return (
    <div
      ref={ref}
      className="absolute inset-x-0 top-0 pb-1.5"
      style={{ transform: `translateY(${top}px)` }}
    >
      {row.node}
    </div>
  );
});

export function MessageList({
  conv,
  messages,
  readOnly,
  onReply,
  onEdit,
  onForward,
  highlightId,
  header,
}: {
  conv: ConvSummary;
  messages: Msg[];
  readOnly?: boolean;
  /** Bắn tin được chọn "Trả lời" lên composer */
  onReply?: (msg: Msg) => void;
  /** Bắn tin của mình được chọn "Chỉnh sửa" lên composer */
  onEdit?: (msg: Msg) => void;
  /** Bắn tin được chọn "Chuyển tiếp" lên ForwardSheet */
  onForward?: (msg: Msg) => void;
  /** msg id đang được highlight (search/pin jump) */
  highlightId?: string | null;
  /** Slot render trên cùng list (vd banner giám sát trong monitor view) */
  header?: ReactNode;
}) {
  const typing = useTyping(conv.id);
  const me = useChatStore((s) => s.me);
  const profiles = useChatStore((s) => s.profiles);
  const {
    logs: callLogs,
    hasMore: hasMoreCalls,
    loadingOlder: loadingOlderCalls,
    loadOlder: loadOlderCalls,
  } = useConvCallLogs(conv.id);
  const hasMoreMsgs = useChatStore((s) => s.hasMoreMsgs[conv.id] ?? true);
  const loadingOlderMsgs = useChatStore(
    (s) => s.loadingOlder[conv.id] ?? false,
  );
  const loadOlderMessages = useChatStore((s) => s.loadOlderMessages);
  const blockedIds = useChatStore((s) => s.blockedIds);
  const pins = useChatStore((s) => s.pins[conv.id]);
  // Child + setting chưa load/lỗi → fail-closed; adult/role unknown không mask.
  const filterOn = useContentFilterEnabled();
  const [actionMsg, setActionMsg] = useState<Msg | null>(null);
  const [viewerMsg, setViewerMsg] = useState<Msg | null>(null);

  const messageById = useMemo(
    () => new Map(messages.map((message) => [message.id, message] as const)),
    [messages],
  );
  const pinnedIds = useMemo(
    () => new Set((pins ?? []).map((pin) => pin.message_id)),
    [pins],
  );
  const timeline = useMemo<TimelineItem[]>(() => {
    const visible = messages.filter(
      (message) =>
        message.sender_id === me ||
        message.message_type === "system" ||
        !blockedIds[message.sender_id],
    );
    return [
      ...visible.map((message) => ({
        at: message.created_at,
        key: message.id,
        msg: message,
      })),
      ...callLogs.map((log) => ({
        at: log.started_at,
        key: `call-${log.id}`,
        log: {
          ...log,
          caller: profiles[log.caller_id]
            ? {
                display_name: profiles[log.caller_id].name,
                avatar_emoji: profiles[log.caller_id].emoji,
              }
            : null,
          callee: profiles[log.callee_id]
            ? {
                display_name: profiles[log.callee_id].name,
                avatar_emoji: profiles[log.callee_id].emoji,
              }
            : null,
        },
      })),
    ].sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key));
  }, [messages, me, blockedIds, callLogs, profiles]);

  const onReact = useCallback(
    (message: Msg, emoji: string) => reactToMessage(conv.id, message.id, emoji),
    [conv.id],
  );
  const onAction = useCallback((message: Msg) => setActionMsg(message), []);
  const onOpenImage = useCallback((message: Msg) => setViewerMsg(message), []);
  const labelSender = useCallback(
    (message: Msg) => senderName(message.sender_id, conv.id),
    [conv.id],
  );

  const rows = useMemo<TimelineRow[]>(() => {
    const next: TimelineRow[] = [];
    timeline.forEach((item, index) => {
      const prev = index > 0 ? timeline[index - 1] : undefined;
      if (!prev || !sameDay(prev.at, item.at)) {
        const key = `sep-${item.at}-${item.key}`;
        next.push({
          key,
          estimatedHeight: 38,
          node: <DateSeparator key={key} label={dayLabel(item.at)} />,
        });
      }
      if (item.log) {
        next.push({
          key: item.key,
          estimatedHeight: 68,
          node: (
            <div
              key={item.key}
              className="mx-1 my-1.5 min-h-[60px] overflow-hidden rounded-2xl border border-line bg-surface shadow-sm"
            >
              <CallLogItem log={item.log} viewerId={me ?? undefined} />
            </div>
          ),
        });
        return;
      }

      const message = item.msg;
      const own = message.sender_id === me;
      const showSender =
        conv.kind === "group" &&
        !own &&
        (!prev?.msg || prev.msg.sender_id !== message.sender_id);
      const replyTo = message.reply_to
        ? messageById.get(message.reply_to)
        : undefined;
      next.push({
        key: message.id,
        estimatedHeight: message.attachment ? 220 : message.sticker ? 150 : 88,
        node: (
          <TimelineMessageRow
            key={message.id}
            msg={message}
            own={own}
            senderLabel={showSender ? labelSender(message) : undefined}
            replyTo={replyTo}
            replySenderLabel={replyTo ? labelSender(replyTo) : undefined}
            highlighted={highlightId === message.id}
            filterOn={filterOn}
            readOnly={readOnly}
            onReact={onReact}
            onAction={readOnly ? undefined : onAction}
            onOpenImage={onOpenImage}
          />
        ),
      });
    });
    return next;
  }, [
    timeline,
    me,
    conv.kind,
    messageById,
    highlightId,
    filterOn,
    readOnly,
    onReact,
    onAction,
    onOpenImage,
    labelSender,
  ]);

  const copy = (message: Msg) => {
    if (!message.plaintext) return;
    void navigator.clipboard?.writeText(message.plaintext);
    showToast("Đã sao chép 📋");
  };

  // ── Scroll management ──────────────────────────────────────────────────
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const virtualBodyRef = useRef<HTMLDivElement>(null);
  const convIdRef = useRef(conv.id);
  const didInit = useRef(false);
  const nearBottomRef = useRef(true);
  const tailKeyRef = useRef<string | null>(null);
  const prependAnchor = useRef<{ height: number; top: number } | null>(null);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const [leaveTail, setLeaveTail] = useState<string | null>(null);
  const loadingOlder = loadingOlderMsgs || loadingOlderCalls;
  const hasMore = hasMoreMsgs || hasMoreCalls;

  const newCount = useMemo(() => {
    if (!awayFromBottom || !leaveTail) return 0;
    const from = timeline.findIndex((item) => item.key === leaveTail);
    return timeline
      .slice(from < 0 ? 0 : from + 1)
      .filter((item) => item.msg && item.msg.sender_id !== me).length;
  }, [awayFromBottom, leaveTail, timeline, me]);

  // Conv đổi → reset UI scroll state (adjust-during-render).
  const [prevConvId, setPrevConvId] = useState(conv.id);
  if (prevConvId !== conv.id) {
    setPrevConvId(conv.id);
    setAwayFromBottom(false);
    setLeaveTail(null);
  }

  const virtualEnabled = rows.length > VIRTUAL_THRESHOLD;
  const [rowSizes, setRowSizes] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );
  const offsets = useMemo(() => {
    const tops: number[] = [];
    let total = 0;
    for (const row of rows) {
      tops.push(total);
      total += rowSizes.get(`${conv.id}:${row.key}`) ?? row.estimatedHeight;
    }
    return { tops, total };
  }, [rows, rowSizes, conv.id]);
  const [virtualRange, setVirtualRange] = useState({ start: 0, end: 80 });

  const onMeasure = useCallback(
    (key: string, height: number) => {
      const rounded = Math.ceil(height);
      if (rounded <= 0) return;
      const scopedKey = `${conv.id}:${key}`;
      setRowSizes((current) => {
        if (current.get(scopedKey) === rounded) return current;
        const next = new Map(current);
        next.set(scopedKey, rounded);
        return next;
      });
    },
    [conv.id],
  );

  const updateVirtualWindow = useCallback(() => {
    if (!virtualEnabled || !rows.length) return;
    const el = scrollRef.current;
    const body = virtualBodyRef.current;
    if (!el || !body) return;
    const bodyTop =
      body.getBoundingClientRect().top -
      el.getBoundingClientRect().top +
      el.scrollTop;
    const top = el.scrollTop - bodyTop - VIRTUAL_OVERSCAN_PX;
    const bottom =
      top + el.clientHeight + VIRTUAL_OVERSCAN_PX * 2;
    let low = 0;
    let high = offsets.tops.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (offsets.tops[mid] <= top) low = mid + 1;
      else high = mid;
    }
    const start = Math.max(0, Math.min(rows.length - 1, low - 1));
    let end = start + 1;
    while (end < rows.length && offsets.tops[end] <= bottom) end += 1;
    setVirtualRange((current) =>
      current.start === start && current.end === end
        ? current
        : { start, end },
    );
  }, [virtualEnabled, rows.length, offsets]);
  const updateVirtualRef = useRef(updateVirtualWindow);
  useEffect(() => {
    updateVirtualRef.current = updateVirtualWindow;
  }, [updateVirtualWindow]);

  const scrollToBottom = (smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    nearBottomRef.current = true;
    setAwayFromBottom(false);
    setLeaveTail(null);
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    updateVirtualWindow();
  };

  const triggerLoadOlder = () => {
    const el = scrollRef.current;
    if (!el || !hasMore || loadingOlder || !didInit.current) return;
    prependAnchor.current = {
      height: el.scrollHeight,
      top: el.scrollTop,
    };
    void loadOlderMessages(conv.id);
    if (!readOnly) loadOlderCalls();
  };

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near =
      el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    nearBottomRef.current = near;
    if (near) setLeaveTail(null);
    else setLeaveTail((current) => current ?? tailKeyRef.current);
    setAwayFromBottom(!near);
    if (el.scrollTop < LOAD_OLDER_TOP_PX) triggerLoadOlder();
    updateVirtualWindow();
  };

  // Neo đáy / giữ viewport sau mỗi render có thể đổi items — layout effect
  // chạy trước paint nên không flicker (fix màn blank trên mobile).
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (convIdRef.current !== conv.id) {
      convIdRef.current = conv.id;
      didInit.current = false;
      nearBottomRef.current = true;
      tailKeyRef.current = null;
      prependAnchor.current = null;
    }
    if (timeline.length === 0) return;
    const tail = timeline[timeline.length - 1].key;

    if (!didInit.current) {
      el.scrollTop = el.scrollHeight;
      didInit.current = true;
      tailKeyRef.current = tail;
      updateVirtualWindow();
      return;
    }

    if (prependAnchor.current) {
      const { height, top } = prependAnchor.current;
      prependAnchor.current = null;
      el.scrollTop = el.scrollHeight - height + top;
    } else if (tail !== tailKeyRef.current && nearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
    tailKeyRef.current = tail;
    updateVirtualWindow();
  });

  // Nội dung async (ảnh/sticker) phình scrollHeight → neo lại đáy khi đang ở
  // đáy. Skip khi prepend (position do prependAnchor lo).
  useEffect(() => {
    const el = scrollRef.current;
    const inner = innerRef.current;
    if (!el || !inner) return;
    const observer = new ResizeObserver(() => {
      if (nearBottomRef.current && !prependAnchor.current) {
        el.scrollTop = el.scrollHeight;
      }
      updateVirtualRef.current();
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  // Search/pin tới row ngoài viewport: scroll theo measured offset; effect chỉ
  // chạy khi highlight đổi nên không giật lại khi user tiếp tục cuộn.
  const virtualLayoutRef = useRef({ rows, offsets, virtualEnabled });
  useEffect(() => {
    virtualLayoutRef.current = { rows, offsets, virtualEnabled };
  }, [rows, offsets, virtualEnabled]);
  useEffect(() => {
    if (!highlightId || !virtualLayoutRef.current.virtualEnabled) return;
    const { rows: currentRows, offsets: currentOffsets } =
      virtualLayoutRef.current;
    const index = currentRows.findIndex((row) => row.key === highlightId);
    const el = scrollRef.current;
    const body = virtualBodyRef.current;
    if (index < 0 || !el || !body) return;
    const bodyTop =
      body.getBoundingClientRect().top -
      el.getBoundingClientRect().top +
      el.scrollTop;
    el.scrollTo({
      top: Math.max(
        0,
        bodyTop + currentOffsets.tops[index] - el.clientHeight / 2,
      ),
      behavior: "smooth",
    });
    updateVirtualRef.current();
  }, [highlightId]);

  return (
    <>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className={cn(
            "flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-4 py-3",
            "overscroll-contain",
          )}
        >
          <div ref={innerRef} className="flex flex-col gap-1.5">
            {header}

            <div className="mt-2 mb-1 flex justify-center">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 shadow-sm">
                <Icon name="lock" size={12} filled className="text-amber-400" />
                <span className="text-[11px] font-bold tracking-wide text-foreground/60">
                  Tin nhắn được mã hoá đầu-cuối
                </span>
              </span>
            </div>

            {loadingOlder ? (
              <div className="flex justify-center py-2">
                <Icon
                  name="refresh-cw"
                  size={18}
                  className="animate-spin text-foreground/40"
                />
              </div>
            ) : !hasMore && timeline.length > 0 ? (
              <div className="flex justify-center pb-1">
                <span className="text-[10px] font-medium uppercase tracking-widest text-foreground/30">
                  Đầu cuộc trò chuyện
                </span>
              </div>
            ) : null}

            {virtualEnabled ? (
              <div
                ref={virtualBodyRef}
                className="relative shrink-0"
                style={{ height: offsets.total }}
                data-virtualized="true"
              >
                {rows
                  .slice(virtualRange.start, virtualRange.end)
                  .map((row, index) => (
                    <VirtualTimelineRow
                      key={row.key}
                      row={row}
                      top={offsets.tops[virtualRange.start + index]}
                      onMeasure={onMeasure}
                    />
                  ))}
              </div>
            ) : (
              rows.map((row) => row.node)
            )}

            {typing.length > 0 ? (
              <TypingBubble
                name={typing.map((id) => senderName(id, conv.id)).join(", ")}
                className="mt-1"
              />
            ) : null}
          </div>
        </div>

        {awayFromBottom ? (
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            aria-label="Về tin nhắn mới nhất"
            className={cn(
              "absolute bottom-3 right-4 z-10 flex h-11 w-11 items-center justify-center",
              "rounded-full border border-line bg-surface shadow-lg",
              "text-foreground/70 transition-transform active:scale-95",
            )}
          >
            <Icon name="chevron-down" size={22} />
            {newCount > 0 ? (
              <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
                {newCount > 99 ? "99+" : newCount}
              </span>
            ) : null}
          </button>
        ) : null}
      </div>

      {!readOnly ? (
        <MessageActionSheet
          msg={actionMsg}
          own={actionMsg?.sender_id === me}
          pinned={actionMsg ? pinnedIds.has(actionMsg.id) : false}
          filterOn={filterOn}
          onClose={() => setActionMsg(null)}
          onReact={(emoji) =>
            actionMsg && reactToMessage(conv.id, actionMsg.id, emoji)
          }
          onReply={() =>
            actionMsg && onReply?.(maskMessageForDisplay(actionMsg, filterOn))
          }
          onEdit={() => actionMsg && onEdit?.(actionMsg)}
          onForward={() => actionMsg && onForward?.(actionMsg)}
          onPin={() => {
            if (!actionMsg) return;
            if (pinnedIds.has(actionMsg.id)) {
              unpinMessage(conv.id, actionMsg.id);
              showToast("Đã bỏ ghim");
            } else {
              pinMessage(conv.id, actionMsg.id);
              showToast("📌 Đã ghim tin nhắn");
            }
          }}
          onCopy={() => actionMsg && copy(actionMsg)}
          onDelete={() => {
            if (actionMsg) unsendMessage(conv.id, actionMsg.id);
            showToast("Đã thu hồi tin nhắn");
          }}
        />
      ) : null}
      <ImageViewer
        msg={viewerMsg}
        senderLabel={viewerMsg ? labelSender(viewerMsg) : undefined}
        onClose={() => setViewerMsg(null)}
      />
    </>
  );
}
