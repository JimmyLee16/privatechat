"use client";

// Row trong tab "Cuộc gọi" (parent monitor /family/[childId]) + call history.
// Metadata only — plan §1.4: "📞 Gọi đi/đến · 5p32s · hôm qua".

import { formatDuration, formatTime } from "@/lib/utils/format";
import { Icon } from "@/components/ui/Icon";

// TODO(types): khi A3 ship types/database.ts → dùng CallLogs row + join profiles.
export interface CallLogLike {
  id: string;
  conversation_id: string;
  caller_id: string;
  callee_id: string;
  media: string; // 'audio' | 'video'
  status: string; // 'ringing' | 'answered' | 'declined' | 'missed' | 'failed'
  started_at: string;
  answered_at?: string | null;
  ended_at?: string | null;
  caller?: { display_name: string | null; avatar_emoji: string | null } | null;
  callee?: { display_name: string | null; avatar_emoji: string | null } | null;
}

interface CallLogItemProps {
  log: CallLogLike;
  /** user id của người đang xem (hoặc của child khi parent monitor) — để biết chiều gọi */
  viewerId?: string;
}

const STATUS_LABEL: Record<string, string> = {
  ringing: "Đang gọi",
  answered: "Hoàn thành",
  declined: "Từ chối",
  missed: "Nhỡ",
  failed: "Lỗi",
};

export function CallLogItem({ log, viewerId }: CallLogItemProps) {
  const outgoing = viewerId ? log.caller_id === viewerId : undefined;
  const peerName =
    (outgoing === false ? log.caller?.display_name : log.callee?.display_name) ??
    log.caller?.display_name ??
    log.callee?.display_name ??
    "…";

  const durationSec =
    log.answered_at && log.ended_at
      ? Math.max(
          0,
          Math.floor(
            (new Date(log.ended_at).getTime() -
              new Date(log.answered_at).getTime()) /
              1000,
          ),
        )
      : null;

  const missed = log.status === "missed" || log.status === "declined";
  const icon =
    log.status === "missed"
      ? ("phone-missed" as const)
      : outgoing === false
        ? ("phone-incoming" as const)
        : ("phone-outgoing" as const);

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      {/* icon chiều gọi */}
      <div
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
          missed ? "bg-rose-500/15 text-rose-400" : "bg-sky-400/15 text-sky-400"
        }`}
      >
        <Icon name={icon} size={20} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-foreground flex items-center gap-1.5">
          <Icon
            name={log.media === "video" ? "video" : "phone"}
            size={14}
            className="shrink-0 text-foreground/50"
          />
          {peerName}
        </p>
        <p className="text-xs text-foreground/60">
          {outgoing === undefined
            ? STATUS_LABEL[log.status] ?? log.status
            : outgoing
              ? "Gọi đi"
              : "Gọi đến"}
          {" · "}
          {durationSec !== null ? formatDuration(durationSec) : STATUS_LABEL[log.status] ?? log.status}
          {" · "}
          {formatTime(log.started_at)}
        </p>
      </div>
    </div>
  );
}
