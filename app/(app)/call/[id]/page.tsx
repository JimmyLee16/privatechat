"use client";

// In-call overlay route — /call/[convId]?media=audio|video.
// Contract với A1 (ChatHeader): router.push(`/call/${convId}?media=video`)
// → page tự gọi useCall().start(convId, media) khi store idle.
// Callee: IncomingCall.accept() → router.push(`/call/${convId}`) (không media
// param → không auto-start, chỉ hiện UI của call đang diễn ra).

import { use, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useCall, useCallStore } from "@/lib/stores/call";
import { CallScreen } from "@/components/call/CallScreen";
import { Icon } from "@/components/ui/Icon";

export default function CallPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ media?: string }>;
}) {
  const { id: convId } = use(params);
  const { media: mediaParam } = use(searchParams);
  const router = useRouter();
  // back() khi có in-app history; deep-link vào thẳng /call → về conv luôn.
  const goBack = useCallback(
    () =>
      (window.history.state?.idx ?? 0) > 0
        ? router.back()
        : router.replace(`/chat/${convId}`),
    [router, convId],
  );
  const { state, start } = useCall();
  const endReason = useCallStore((s) => s.endReason);
  // State (không ref) — react compiler cấm đọc ref trong render.
  const [started, setStarted] = useState(false);
  const [wasInCall, setWasInCall] = useState(false);

  // Auto-start outgoing call khi có ?media= — adjust-during-render đánh dấu
  // intent; engine startInflight chặn StrictMode double-invoke.
  if ((mediaParam === "audio" || mediaParam === "video") && !started) {
    setStarted(true);
  }
  useEffect(() => {
    if (!started) return;
    if (mediaParam === "audio" || mediaParam === "video") {
      if (useCallStore.getState().state === "idle") start(convId, mediaParam);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, mediaParam, convId]);

  // Đánh dấu đã từng trong call (để biết idle sau đó = call vừa kết thúc)
  if (state !== "idle" && !wasInCall) setWasInCall(true);

  // Call kết thúc → quay lại màn trước. Ending "xấu" giữ 1.5s để user thấy
  // toast. QUAN TRỌNG: "ended" chỉ tính call của PAGE INSTANCE này —
  // endReason của call trước (stale từ _reset) mà cũng auto-back sẽ đá user
  // khỏi /call trong khi start() còn đang await → callee accept xong caller
  // mất hẳn màn hình call (bug đã xác nhận).
  useEffect(() => {
    if (state !== "idle") return;
    const ended = wasInCall || (started && endReason !== null);
    if (!ended) {
      // Deep-link không có call đang chạy → auto-back sau chờ ngắn
      if (!mediaParam) {
        const t = setTimeout(() => goBack(), 2000);
        return () => clearTimeout(t);
      }
      return;
    }
    const gentle =
      endReason === "answered" ||
      endReason === "hangup" ||
      endReason === "answered_elsewhere" ||
      endReason === "declined_elsewhere";
    const t = setTimeout(() => goBack(), gentle ? 300 : 1500);
    return () => clearTimeout(t);
  }, [state, endReason, mediaParam, goBack, wasInCall, started]);

  const onMinimize = () => goBack();

  if (state === "idle") {
    // endReason chỉ đáng tin khi call của PAGE này đã chạy/đã thử start —
    // reason stale của call trước không được hiện "đã kết thúc".
    const endedHere = wasInCall || (started && endReason !== null);
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-2 bg-[#14121C] text-slate-300">
        <span className="animate-pulse text-sky-300">
          <Icon name="phone" size={36} />
        </span>
        <p className="text-sm">
          {endedHere ? "Cuộc gọi đã kết thúc" : "Đang mở cuộc gọi…"}
        </p>
      </div>
    );
  }

  return <CallScreen onMinimize={onMinimize} />;
}
