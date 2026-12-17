import { Icon } from "@/components/ui/Icon";
import { cn } from "@/lib/utils/cn";
import type { MsgStatus } from "@/lib/stores/chat";

/** Ticks trạng thái tin của mình: 🕐 sending/queued → ✓ sent → ✓✓ read (accent) */
export function MessageTicks({
  status,
  className,
}: {
  status: MsgStatus;
  className?: string;
}) {
  if (status === "sending" || status === "queued") {
    return (
      <Icon
        name="clock"
        size={14}
        className={cn("text-foreground/40", className)}
        aria-label="Đang gửi"
      />
    );
  }
  if (status === "sent") {
    return (
      <Icon
        name="check"
        size={15}
        className={cn("text-foreground/45", className)}
        aria-label="Đã gửi"
      />
    );
  }
  return (
    <Icon
      name="check-check"
      size={15}
      className={cn("conv-accent", className)}
      aria-label="Đã xem"
    />
  );
}
