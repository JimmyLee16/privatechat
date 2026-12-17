"use client";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Sheet } from "@/components/ui/Sheet";
import { cn } from "@/lib/utils/cn";
import { maskMessageForDisplay } from "@/lib/utils/content-filter";
import type { Msg } from "@/lib/stores/chat";

const QUICK_REACTS = ["❤️", "😂", "😮", "😢", "👍", "🎉"];

export interface MsgAction {
  key: string;
  label: string;
  icon: IconName;
  danger?: boolean;
}

/** Sheet long-press 1 tin — react nhanh + Trả lời/Sao chép/Chỉnh sửa/Xoá */
export function MessageActionSheet({
  msg,
  own,
  pinned,
  filterOn,
  onClose,
  onReact,
  onReply,
  onCopy,
  onEdit,
  onForward,
  onPin,
  onDelete,
}: {
  msg: Msg | null;
  own: boolean;
  /** tin này đang được ghim → action đổi thành "Bỏ ghim" */
  pinned?: boolean;
  filterOn: boolean;
  onClose: () => void;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onCopy: () => void;
  onEdit?: () => void;
  onForward?: () => void;
  onPin?: () => void;
  onDelete: () => void;
}) {
  // Action/copy vẫn dùng msg gốc; chỉ preview trong sheet bị che render-only.
  const shown = maskMessageForDisplay(msg, filterOn);
  const forwardable =
    !msg?.deleted && (Boolean(msg?.plaintext) || Boolean(msg?.attachments?.length));
  const actions: MsgAction[] = [
    { key: "reply", label: "Trả lời", icon: "reply" },
    ...(msg?.plaintext ? [{ key: "copy", label: "Sao chép", icon: "copy" as IconName }] : []),
    ...(forwardable
      ? [{ key: "forward", label: "Chuyển tiếp", icon: "forward" as IconName }]
      : []),
    { key: "pin", label: pinned ? "Bỏ ghim" : "Ghim tin nhắn", icon: "pin" as IconName },
    ...(own && msg?.plaintext
      ? [{ key: "edit", label: "Chỉnh sửa", icon: "pencil" as IconName }]
      : []),
    ...(own
      ? [{ key: "delete", label: "Thu hồi", icon: "trash" as IconName, danger: true }]
      : []),
  ];

  const run = (key: string) => {
    onClose();
    if (key === "reply") onReply();
    else if (key === "copy") onCopy();
    else if (key === "edit") onEdit?.();
    else if (key === "forward") onForward?.();
    else if (key === "pin") onPin?.();
    else if (key === "delete") onDelete();
  };

  return (
    <Sheet open={!!msg} onClose={onClose}>
      {/* quick reacts */}
      <div className="mb-3 flex items-center justify-center gap-1.5">
        {QUICK_REACTS.map((e) => (
          <button
            key={e}
            type="button"
            aria-label={`React ${e}`}
            onClick={() => {
              onReact(e);
              onClose();
            }}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-2 text-2xl transition-transform hover:scale-110 active:scale-90"
          >
            {e}
          </button>
        ))}
      </div>
      {/* preview tin */}
      {shown?.plaintext ? (
        <div className="mb-3 truncate rounded-2xl border border-line bg-surface-2/60 px-4 py-2.5 text-[13px] font-medium text-foreground/60">
          {shown.plaintext}
        </div>
      ) : null}
      <div className="overflow-hidden rounded-2xl border border-line">
        {actions.map((a) => (
          <button
            key={a.key}
            type="button"
            onClick={() => run(a.key)}
            className={cn(
              "flex w-full min-h-[48px] items-center gap-3 px-4 text-[15px] font-bold transition-colors",
              "hover:bg-foreground/[0.04] active:bg-foreground/[0.07]",
              a.danger ? "text-red-500 dark:text-red-400" : "text-foreground",
            )}
          >
            <Icon name={a.icon} size={18} />
            {a.label}
          </button>
        ))}
      </div>
    </Sheet>
  );
}
