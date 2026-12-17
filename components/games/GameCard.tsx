"use client";
// GameCard — render payload.game bên trong ChatBubble.
// invite → CTA "Vào chơi" (Link tới /games/{session}); result → kết quả +
// link xem lại; score → điểm solo share. Name/emoji nhúng sẵn trong payload
// nên bubble render được kể cả khi game type lạ/không còn trong registry.

import { cn } from "@/lib/utils/cn";
import { useChatStore } from "@/lib/stores/chat";
import type { MessagePayload } from "@/lib/crypto/message";
import Link from "next/link";

type GamePayload = NonNullable<MessagePayload["game"]>;

export function GameCard({ game, own }: { game: GamePayload; own: boolean }) {
  const me = useChatStore((s) => s.me);

  const title =
    game.event === "invite"
      ? `Mời chơi ${game.name}`
      : game.event === "score"
        ? `Điểm ${game.name}`
        : `Kết quả ${game.name}`;

  const sub =
    game.event === "invite"
      ? "Bạn có dám nhận lời? 😎"
      : game.event === "score"
        ? (game.detail ?? `Đạt ${game.score ?? 0} điểm`)
        : game.result === "no_contest"
          ? "Ván không hợp lệ"
          : game.result === "draw"
            ? "Hoà! 🤝"
          : game.winner_id && game.winner_id === me
            ? "Bạn thắng! 🎉"
            : game.winner_id
              ? "Bạn thua 😝"
              : "";

  const href = game.session_id ? `/games/${game.session_id}` : null;

  return (
    <div
      className={cn(
        "flex min-w-[190px] items-center gap-3 select-none",
        own ? "text-white" : "text-foreground",
      )}
    >
      <span
        className={cn(
          "flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-2xl",
          own ? "bg-white/20" : "bg-surface-2",
        )}
      >
        {game.emoji}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-extrabold">{title}</div>
        <div
          className={cn(
            "truncate text-[11px] font-semibold",
            own ? "text-white/75" : "text-foreground/50",
          )}
        >
          {game.event === "score" && game.score != null ? (
            <>
              <span className="text-[15px] font-black">{game.score}</span>
              {" điểm"}
              {game.detail ? ` · ${game.detail}` : ""}
            </>
          ) : (
            sub
          )}
        </div>
      </div>
      {href ? (
        <Link
          href={href}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "flex h-11 shrink-0 items-center rounded-full px-3.5 text-[12px] font-extrabold transition-transform active:scale-95",
            own
              ? "bg-white/25 text-white"
              : "conv-own text-white shadow-sm",
          )}
        >
          {game.event === "invite" ? "Vào chơi" : "Xem ván"}
        </Link>
      ) : null}
    </div>
  );
}
