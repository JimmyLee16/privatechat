"use client";
// ShareScoreSheet — chọn cuộc trò chuyện để khoe điểm solo.
// shareGameScore gửi message_type='game' event='score' qua pipeline E2E.

import { Sheet } from "@/components/ui/Sheet";
import { shareGameScore } from "@/lib/games/api";
import { gameMeta } from "@/lib/games/registry";
import { showToast } from "@/lib/push/toast";
import { useChatStore } from "@/lib/stores/chat";
import type { GameType } from "@/lib/games/types";
import { useRouter } from "next/navigation";

export function ShareScoreSheet({
  open,
  onClose,
  type,
  score,
  detail,
}: {
  open: boolean;
  onClose: () => void;
  type: GameType;
  score: number;
  detail?: string;
}) {
  const router = useRouter();
  const convs = useChatStore((s) => s.conversations);
  const meta = gameMeta(type);

  const share = (convId: string) => {
    shareGameScore(convId, type, score, detail);
    onClose();
    showToast(`${meta.emoji} Đã khoe điểm ${score} — bạn bè sẽ thấy trong chat!`);
    router.push(`/chat/${convId}`);
  };

  return (
    <Sheet open={open} onClose={onClose} title={`Khoe điểm ${meta.emoji} ${score}`}>
      <div className="flex max-h-80 flex-col gap-1.5 overflow-y-auto pb-2">
        {convs.length === 0 ? (
          <p className="py-6 text-center text-[13px] font-semibold text-foreground/45">
            Chưa có cuộc trò chuyện nào
          </p>
        ) : (
          convs.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => share(c.id)}
              className="flex items-center gap-3 rounded-2xl border border-line bg-surface-2/50 p-3 text-left transition-all hover:bg-surface-2 active:scale-[0.98]"
            >
              <span
                className="flex h-11 w-11 items-center justify-center rounded-full text-xl"
                style={{ background: c.bg }}
              >
                {c.emoji}
              </span>
              <span className="min-w-0 flex-1 truncate text-[14px] font-extrabold">
                {c.name}
              </span>
              <span className="text-[12px] font-bold text-foreground/35">
                Gửi →
              </span>
            </button>
          ))
        )}
      </div>
    </Sheet>
  );
}
