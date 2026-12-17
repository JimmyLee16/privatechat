"use client";
// GamesOff — màn thay thế khi parent tắt games_enabled (client-side gate).

import { useRouter } from "next/navigation";

export function GamesOff() {
  const router = useRouter();
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-8 text-center">
      <span className="text-6xl">🎮💤</span>
      <h1 className="text-[17px] font-extrabold">Trò chơi đang tắt</h1>
      <p className="text-[13px] font-medium text-foreground/50">
        Ba mẹ đã tắt trò chơi cho tài khoản này — hỏi ba mẹ nếu muốn chơi nhé!
      </p>
      <button
        type="button"
        onClick={() => router.push("/chats")}
        className="conv-own mt-2 flex h-12 items-center rounded-full px-8 text-[14px] font-extrabold text-white shadow-lg transition-all active:scale-95"
      >
        ← Về tin nhắn
      </button>
    </div>
  );
}
