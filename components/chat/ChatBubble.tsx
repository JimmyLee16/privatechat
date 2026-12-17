"use client";
import { Icon } from "@/components/ui/Icon";
import { findSticker, stickerUrl } from "@/lib/chat/stickers";
import { cn } from "@/lib/utils/cn";
import { msgTime } from "@/lib/utils/format";
import { maskMessageForDisplay } from "@/lib/utils/content-filter";
import type { Msg } from "@/lib/stores/chat";
import { memo, useRef, useState } from "react";
import { AttachmentBubble } from "./AttachmentBubble";
import { GameCard } from "../games/GameCard";
import { MessageTicks } from "./MessageTicks";
import { ReactionHeart } from "./ReactionHeart";

/** Tin chỉ chứa emoji (≤4 ký tự emoji) → render jumbo không bubble */
function isEmojiOnly(text: string): boolean {
  const stripped = text.replace(/[\s\uFE0E\uFE0F\u200D]/g, "");
  if (!stripped) return false;
  const chars = [...stripped];
  return (
    chars.length <= 4 &&
    chars.every((c) => /\p{Extended_Pictographic}/u.test(c))
  );
}

const DOUBLE_TAP_MS = 320;
const LONG_PRESS_MS = 480;

export const ChatBubble = memo(function ChatBubble({
  msg,
  own,
  senderLabel,
  replyTo,
  replySenderLabel,
  readOnly,
  filterOn,
  onReact,
  onAction,
  onOpenImage,
}: {
  msg: Msg;
  own: boolean;
  /** Nhãn người gửi trên bubble peer trong group */
  senderLabel?: string;
  replyTo?: Msg | null;
  replySenderLabel?: string;
  readOnly?: boolean;
  /** Selector render-only dùng chung cho text chính, caption và quote reply. */
  filterOn: boolean;
  /** double-tap → react ❤️ nhanh */
  onReact?: (msg: Msg, emoji: string) => void;
  /** long-press / context menu → mở MessageActionSheet ở cha */
  onAction?: (msg: Msg) => void;
  onOpenImage?: (msg: Msg) => void;
}) {
  const [heartKey, setHeartKey] = useState(0);
  const lastTap = useRef(0);
  const pressTimer = useRef<number | null>(null);

  // Callbacks vẫn nhận `msg` gốc; chỉ text đưa ra màn hình đi qua selector.
  const text = maskMessageForDisplay(msg, filterOn).plaintext ?? "";
  const shownReplyTo = maskMessageForDisplay(replyTo, filterOn);
  const jumbo = !msg.attachment && isEmojiOnly(text);

  const tap = () => {
    if (readOnly) return;
    const t = Date.now();
    if (t - lastTap.current < DOUBLE_TAP_MS) {
      setHeartKey((k) => k + 1);
      navigator.vibrate?.(8);
      onReact?.(msg, "❤️");
      lastTap.current = 0;
    } else {
      lastTap.current = t;
    }
  };

  const pressStart = () => {
    if (readOnly || !onAction) return;
    pressTimer.current = window.setTimeout(() => {
      navigator.vibrate?.(10);
      onAction(msg);
      pressTimer.current = null;
    }, LONG_PRESS_MS);
  };
  const pressCancel = () => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };

  const meta = (
    <div
      className={cn(
        "mt-1 flex items-center gap-1 select-none",
        own ? "mr-1 justify-end" : "ml-1.5 justify-start",
      )}
    >
      <span className="text-[11px] font-bold text-foreground/40">
        {msgTime(msg.created_at)}
        {msg.edited ? " · đã sửa" : ""}
      </span>
      {own && <MessageTicks status={msg.status} />}
    </div>
  );

  const reactions = msg.reactions ?? [];

  /* ---- Sticker (pack bundle — img lớn không bubble) ---- */
  if (msg.sticker) {
    // L10: {pack,id} từ payload decrypted (peer-controlled) — chỉ render khi
    // khớp whitelist STICKER_PACKS; src qua stickerUrl → same-origin path,
    // không bao giờ thành URL lạ / traversal. Không match → placeholder.
    const item = findSticker(msg.sticker);
    return (
      <div
        className={cn(
          "group flex flex-col",
          own ? "items-end self-end" : "items-start",
          "max-w-[85%]",
        )}
        onClick={tap}
        onContextMenu={(e) => {
          if (!readOnly && onAction) {
            e.preventDefault();
            onAction(msg);
          }
        }}
      >
        {senderLabel ? (
          <span className="mb-0.5 ml-1.5 text-[11px] font-bold text-foreground/50">
            {senderLabel}
          </span>
        ) : null}
        <div className="relative py-1 pl-1 select-none">
          {item ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={stickerUrl(msg.sticker)}
              alt={item.label}
              title={item.emoji}
              className="h-28 w-28 object-contain filter drop-shadow-md transition-transform active:scale-95"
              draggable={false}
            />
          ) : (
            <span
              role="img"
              aria-label="Nhãn dán không hỗ trợ"
              className="flex h-28 w-28 items-center justify-center rounded-3xl border border-dashed border-line bg-surface-2/60 text-4xl"
            >
              🏷️
            </span>
          )}
          <ReactionHeart burstKey={heartKey} />
          {reactions.length > 0 ? (
            <div
              className={cn(
                "absolute -bottom-2.5 flex h-6 min-w-6 items-center justify-center gap-0.5 rounded-full border-2 border-background bg-surface px-1 text-[12px] shadow-md",
                own ? "-left-2" : "-right-2",
              )}
            >
              {reactions.map((r, i) => (
                <span key={i}>{r.emoji}</span>
              ))}
            </div>
          ) : null}
        </div>
        {meta}
      </div>
    );
  }

  /* ---- Jumbo emoji ---- */
  if (jumbo) {
    return (
      <div
        className={cn(
          "group flex flex-col",
          own ? "items-end self-end" : "items-start",
          "max-w-[85%]",
        )}
        onClick={tap}
        onContextMenu={(e) => {
          if (!readOnly && onAction) {
            e.preventDefault();
            onAction(msg);
          }
        }}
      >
        {senderLabel ? (
          <span className="mb-0.5 ml-1.5 text-[11px] font-bold text-foreground/50">
            {senderLabel}
          </span>
        ) : null}
        <div className="relative py-1 pl-1 text-5xl filter drop-shadow-md transition-transform select-none">
          {text}
          <ReactionHeart burstKey={heartKey} />
        </div>
        {meta}
      </div>
    );
  }

  /* ---- Bubble thường ---- */
  return (
    <div
      className={cn(
        "group flex max-w-[85%] flex-col animate-pop",
        own ? "items-end self-end" : "items-start",
      )}
    >
      {senderLabel ? (
        <span className="mb-0.5 ml-1.5 text-[11px] font-bold text-foreground/50">
          {senderLabel}
        </span>
      ) : null}
      <div className="relative">
        <div
          role={readOnly ? undefined : "button"}
          tabIndex={readOnly ? undefined : 0}
          onClick={tap}
          onPointerDown={pressStart}
          onPointerUp={pressCancel}
          onPointerLeave={pressCancel}
          onPointerMove={pressCancel}
          onContextMenu={(e) => {
            if (!readOnly && onAction) {
              e.preventDefault();
              onAction(msg);
            }
          }}
          className={cn(
            "px-4 py-2.5 text-[15px] leading-relaxed font-medium shadow-sm select-text",
            own
              ? "conv-own rounded-[22px] rounded-br-md font-semibold"
              : "rounded-[22px] rounded-bl-md border border-line bg-surface text-foreground",
          )}
        >
          {/* Quote reply */}
          {shownReplyTo ? (
            <div
              className={cn(
                "mb-1.5 rounded-xl border-l-4 px-2.5 py-1.5 text-[12px]",
                own
                  ? "border-white/50 bg-black/15 text-white/85"
                  : "border-[var(--conv-accent,var(--accent))] bg-surface-2 text-foreground/70",
              )}
            >
              <div className="font-extrabold">
                {replySenderLabel ?? "Tin nhắn"}
              </div>
              <div className="truncate">
                {shownReplyTo.plaintext ?? "🔒 Tin nhắn riêng tư"}
              </div>
            </div>
          ) : null}

          {msg.fwd ? (
            <div
              className={cn(
                "mb-1 flex items-center gap-1 text-[11px] font-bold italic",
                own ? "text-white/75" : "text-foreground/45",
              )}
            >
              <Icon name="forward" size={12} />
              Đã chuyển tiếp
            </div>
          ) : null}
          {msg.attachment ? (
            <AttachmentBubble
              msg={msg}
              own={own}
              onOpenImage={onOpenImage}
            />
          ) : null}
          {msg.game ? <GameCard game={msg.game} own={own} /> : null}
          {text ? <span className="break-words whitespace-pre-wrap">{text}</span> : null}

          {/* reaction badge */}
          {reactions.length > 0 ? (
            <div
              className={cn(
                "absolute -bottom-2.5 flex h-6 min-w-6 items-center justify-center gap-0.5 rounded-full border-2 border-background bg-surface px-1 text-[12px] shadow-md",
                own ? "-left-2" : "-right-2",
              )}
            >
              {reactions.map((r, i) => (
                <span key={i}>{r.emoji}</span>
              ))}
            </div>
          ) : null}
          <ReactionHeart burstKey={heartKey} />
        </div>
      </div>
      <div className={cn(reactions.length > 0 && "mt-2.5")}>{meta}</div>
    </div>
  );
});
