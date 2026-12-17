"use client";
// GamePickerSheet — chọn game 2P từ sheet [+] trong composer.
// Tạo session pending + gửi invite msg (createGameSession lo cả hai) rồi
// navigate tới màn ván /games/{id}.
// TODO(W3-PERF-A): dynamic import sheet này từ chat/[id]/page.tsx khi mở game;
// lane này không sửa chat page theo ownership.

import { Sheet } from "@/components/ui/Sheet";
import { pickerGames } from "@/lib/games/meta";
import { showToast } from "@/lib/push/toast";
import type { GameType } from "@/lib/games/types";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function GamePickerSheet({
  open,
  onClose,
  convId,
}: {
  open: boolean;
  onClose: () => void;
  convId: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<GameType | null>(null);

  const start = async (type: GameType) => {
    if (busy || !convId) return;
    setBusy(type);
    try {
      // API kéo registry/engines qua registry; chỉ tải khi người dùng
      // thật sự chọn game, không đưa chúng vào initial chat dependency.
      const { createGameSession } = await import("@/lib/games/api");
      const res = await createGameSession(convId, type);
      if ("error" in res) {
        showToast("😥 Không tạo được ván — thử lại nhé");
        return;
      }
      onClose();
      router.push(`/games/${res.sessionId}`);
    } catch {
      showToast("😥 Không tạo được ván — thử lại nhé");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Chọn trò chơi">
      <div className="grid grid-cols-3 gap-2.5 pb-2">
        {pickerGames().map((g) => (
          <button
            key={g.type}
            type="button"
            disabled={busy !== null}
            onClick={() => void start(g.type)}
            className="flex flex-col items-center gap-2 rounded-3xl border border-line bg-surface-2/50 p-4 transition-all hover:bg-surface-2 active:scale-95 disabled:opacity-50"
          >
            <span
              className={`flex h-12 w-12 items-center justify-center rounded-2xl text-2xl ${g.bg}`}
            >
              {busy === g.type ? "⏳" : g.emoji}
            </span>
            <span className="text-[13px] font-extrabold">{g.name}</span>
            <span className="text-center text-[10px] leading-tight font-medium text-foreground/45">
              {g.hint}
            </span>
          </button>
        ))}
      </div>
      <p className="flex items-center justify-center gap-1 pt-1 pb-1 text-center text-[11px] font-medium text-foreground/45">
        🎮 Mời bạn bè chơi — lời mời gửi kèm tin nhắn mã hoá như mọi tin
      </p>
    </Sheet>
  );
}
