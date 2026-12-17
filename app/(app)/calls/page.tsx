"use client";

// /calls — lịch sử cuộc gọi của mình (call_logs metadata-only).
// Tap 1 dòng → gọi lại luôn theo media gốc (audio/video) — contract
// /call/{convId}?media= tự start khi store idle.

import { useRouter } from "next/navigation";
import { CallLogItem } from "@/components/call/CallLogItem";
import { EmptyState } from "@/components/ui/EmptyState";
import { Header } from "@/components/ui/Header";
import { Icon } from "@/components/ui/Icon";
import { Spinner } from "@/components/ui/Spinner";
import { useMyCallLogs } from "@/lib/hooks/use-call-logs";
import { useChatStore } from "@/lib/stores/chat";

export default function CallsPage() {
  const router = useRouter();
  const me = useChatStore((s) => s.me);
  const { logs, loading, hasMore, loadingMore, loadMore } = useMyCallLogs();

  const callBack = (convId: string, media: string) =>
    router.push(`/call/${convId}?media=${media === "video" ? "video" : "audio"}`);

  return (
    <>
      <Header title="Cuộc gọi" subtitle="Lịch sử gọi đi và gọi đến" />
      <main className="flex-1 overflow-y-auto pb-28">
        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : logs.length === 0 ? (
          <EmptyState
            emoji="📞"
            title="Chưa có cuộc gọi nào"
            hint="Gọi cho ai đó từ màn chat hoặc danh bạ — lịch sử sẽ hiện ở đây."
          />
        ) : (
          <div className="divide-y divide-line/60">
            {logs.map((log) => (
              <button
                key={log.id}
                type="button"
                onClick={() => callBack(log.conversation_id, log.media)}
                className="flex w-full items-center text-left transition-colors hover:bg-foreground/[0.03] active:bg-foreground/[0.05]"
              >
                <div className="min-w-0 flex-1">
                  <CallLogItem log={log} viewerId={me ?? undefined} />
                </div>
                <span
                  aria-label={
                    log.media === "video" ? "Gọi video lại" : "Gọi thoại lại"
                  }
                  className="mr-3 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-accent transition-all active:scale-90"
                >
                  <Icon
                    name={log.media === "video" ? "video" : "phone"}
                    size={18}
                  />
                </span>
              </button>
            ))}
            {/* Load-more — cursor = started_at row cuối; triệu log cũng chỉ
                đi từng trang 100, không load-all. */}
            {hasMore ? (
              <div className="flex justify-center py-4">
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-5 text-sm font-semibold text-foreground/70 transition-colors active:bg-foreground/[0.05] disabled:opacity-50"
                >
                  {loadingMore ? (
                    <Icon name="refresh-cw" size={16} className="animate-spin" />
                  ) : (
                    <Icon name="chevron-down" size={16} />
                  )}
                  {loadingMore ? "Đang tải…" : "Tải thêm"}
                </button>
              </div>
            ) : (
              <div className="flex justify-center py-5">
                <span className="text-[11px] font-medium text-foreground/30">
                  Hết lịch sử cuộc gọi
                </span>
              </div>
            )}
          </div>
        )}
      </main>
    </>
  );
}
