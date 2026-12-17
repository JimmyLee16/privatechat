"use client";
// CreateRoomSheet — tạo phòng sảnh: chọn game 2P + chế độ vào
// (open = ai vào chơi luôn / confirm = phải chờ mình duyệt — chống người lạ).

import { Sheet } from "@/components/ui/Sheet";
import { cn } from "@/lib/utils/cn";
import { createPublicGameSession, type JoinMode } from "@/lib/games/lobby";
import { GAME_META } from "@/lib/games/registry";
import { showToast } from "@/lib/push/toast";
import type { GameType } from "@/lib/games/types";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function CreateRoomSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<JoinMode>("open");
  const [busy, setBusy] = useState<GameType | null>(null);

  const create = async (type: GameType) => {
    if (busy) return;
    setBusy(type);
    const res = await createPublicGameSession(type, mode);
    setBusy(null);
    if ("error" in res) {
      showToast("😥 Không tạo được phòng — thử lại nhé");
      return;
    }
    onClose();
    router.push(`/games/${res.sessionId}`);
  };

  const games = GAME_META.filter((g) => !g.solo && g.implemented);

  return (
    <Sheet open={open} onClose={onClose} title="Tạo phòng sảnh">
      {/* chế độ vào */}
      <div className="mb-4 grid grid-cols-2 gap-2">
        {(
          [
            {
              id: "open",
              label: "⚡ Vào luôn",
              hint: "Ai vào trước chơi ngay",
            },
            {
              id: "confirm",
              label: "🛡️ Chờ mình duyệt",
              hint: "Xem tên rồi mới cho vào",
            },
          ] as const
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMode(m.id)}
            className={cn(
              "flex flex-col items-center gap-1 rounded-2xl border-2 p-3 transition-all active:scale-95",
              mode === m.id
                ? "border-accent bg-accent/10"
                : "border-line bg-surface-2/50",
            )}
          >
            <span className="text-[13px] font-extrabold">{m.label}</span>
            <span className="text-center text-[10px] font-medium text-foreground/45">
              {m.hint}
            </span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-2.5 pb-2">
        {games.map((g) => (
          <button
            key={g.type}
            type="button"
            disabled={busy !== null}
            onClick={() => void create(g.type)}
            className="flex flex-col items-center gap-2 rounded-3xl border border-line bg-surface-2/50 p-4 transition-all hover:bg-surface-2 active:scale-95 disabled:opacity-50"
          >
            <span
              className={`flex h-12 w-12 items-center justify-center rounded-2xl text-2xl ${g.bg}`}
            >
              {busy === g.type ? "⏳" : g.emoji}
            </span>
            <span className="text-[12px] font-extrabold">{g.name}</span>
          </button>
        ))}
      </div>
      <p className="pt-1 pb-1 text-center text-[11px] font-medium text-foreground/45">
        🏟️ Phòng hiện trong Sảnh chung cho bạn bè và gia đình được duyệt
      </p>
    </Sheet>
  );
}
