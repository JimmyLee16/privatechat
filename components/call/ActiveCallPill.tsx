"use client";

// Pill "Đang gọi — chạm để quay lại" — floating khi đang trong call mà user
// đã minimize/back ra màn khác. Không có nó, call active chạy ngầm nhưng
// không có đường nào mở lại CallScreen (chỉ mount ở route /call/[id]).

import { usePathname, useRouter } from "next/navigation";
import { useCallStore } from "@/lib/stores/call";
import { useElapsed } from "@/components/call/CallScreen";
import { Icon } from "@/components/ui/Icon";
import { formatDuration } from "@/lib/utils/format";

export function ActiveCallPill() {
  const state = useCallStore((s) => s.state);
  const convId = useCallStore((s) => s.convId);
  const peer = useCallStore((s) => s.peer);
  const activeSince = useCallStore((s) => s.activeSince);
  const pathname = usePathname();
  const router = useRouter();
  const elapsed = useElapsed(activeSince);

  const inCall =
    (state === "active" || state === "connecting") &&
    !!convId &&
    !pathname.startsWith("/call/");

  if (!inCall) return null;

  const name = peer?.display_name || peer?.username || "…";

  return (
    <button
      type="button"
      onClick={() => router.push(`/call/${convId}`)}
      aria-label="Quay lại cuộc gọi"
      className="fixed top-3 left-1/2 z-40 flex h-11 -translate-x-1/2 items-center gap-2.5 rounded-full border border-emerald-400/30 bg-[#1E1B29]/95 px-4 shadow-xl backdrop-blur-md transition-transform active:scale-95"
    >
      <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
      <Icon name="phone" size={15} className="text-emerald-300" />
      <span className="max-w-40 truncate text-[13px] font-semibold text-slate-100">
        {name}
        {state === "active" && elapsed > 0 ? ` · ${formatDuration(elapsed)}` : ""}
      </span>
      <span className="text-[11px] font-medium text-slate-400">Quay lại</span>
    </button>
  );
}
