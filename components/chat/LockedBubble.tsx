import { Icon } from "@/components/ui/Icon";
import { msgTime } from "@/lib/utils/format";

/** Placeholder cho tin không giải được (monitor) hoặc đã thu hồi */
export function LockedBubble({
  at,
  own,
  deleted,
}: {
  at: string;
  own?: boolean;
  /** deleted_at set → "đã thu hồi" thay vì 🔒 riêng tư */
  deleted?: boolean;
}) {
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
          <Icon name="trash" size={14} />
        ) : (
          <Icon name="lock" size={14} filled />
        )}
        <span>{deleted ? "Tin nhắn đã được thu hồi" : "🔒 Tin nhắn riêng tư"}</span>
      </div>
      <span className="mt-1 text-[11px] font-bold text-foreground/35 select-none">
        {msgTime(at)}
      </span>
    </div>
  );
}
