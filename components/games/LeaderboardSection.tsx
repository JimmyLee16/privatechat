"use client";
// LeaderboardSection — "🏆 Bảng xếp hạng" trên /games.
// Chip chọn: ⚔️ Thắng nhiều (2P wins aggregate) hoặc 1 game solo (điểm cao
// nhất mỗi người). Toggle Tuần này / Mọi thời đại. Scope = lobby peers (RLS).

import { EmojiAvatar } from "@/components/family/_shared";
import { cn } from "@/lib/utils/cn";
import {
  listScoreLeaderboard,
  listWinLeaderboard,
  type LbEntry,
  type LbScope,
} from "@/lib/games/leaderboard";
import { SOLO_TYPES } from "@/lib/games/types";
import { gameMeta } from "@/lib/games/registry";
import { useEffect, useState } from "react";

const RANK = ["🥇", "🥈", "🥉"];
/** chip "wins" = trận thắng 2P; còn lại = điểm solo theo game. */
type Chip = "wins" | (typeof SOLO_TYPES)[number];

export function LeaderboardSection() {
  const [chip, setChip] = useState<Chip>("wins");
  const [scope, setScope] = useState<LbScope>("week");
  const [rows, setRows] = useState<LbEntry[] | null>(null);

  // Reset rows khi đổi chip/scope — adjust-during-render (không setState
  // sync trong effect).
  const lbKey = `${chip}|${scope}`;
  const [prevKey, setPrevKey] = useState(lbKey);
  if (prevKey !== lbKey) {
    setPrevKey(lbKey);
    setRows(null);
  }

  useEffect(() => {
    let alive = true;
    const q =
      chip === "wins"
        ? listWinLeaderboard(scope)
        : listScoreLeaderboard(chip, scope);
    void q.then((r) => alive && setRows(r));
    return () => {
      alive = false;
    };
  }, [chip, scope]);

  return (
    <section>
      <h2 className="pt-6 pb-2 text-[13px] font-extrabold tracking-wide text-foreground/50 uppercase">
        🏆 Bảng xếp hạng
      </h2>

      {/* chips chọn game */}
      <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ChipBtn
          active={chip === "wins"}
          label="⚔️ Thắng nhiều"
          onClick={() => setChip("wins")}
        />
        {/* W0: chip chỉ hiện game đã implement — snake/breakout tự xuất
            hiện khi W3-INT flip implemented:true (plan §3.2). */}
        {SOLO_TYPES.filter((t) => gameMeta(t).implemented).map((t) => {
          const m = gameMeta(t);
          return (
            <ChipBtn
              key={t}
              active={chip === t}
              label={`${m.emoji} ${m.name}`}
              onClick={() => setChip(t)}
            />
          );
        })}
      </div>

      {/* toggle tuần/tổng */}
      <div className="mb-3 flex gap-1 rounded-full bg-surface-2/60 p-1">
        {(
          [
            ["week", "Tuần này"],
            ["all", "Mọi thời đại"],
          ] as const
        ).map(([s, label]) => (
          <button
            key={s}
            type="button"
            onClick={() => setScope(s)}
            className={cn(
              "h-8 flex-1 rounded-full text-[12px] font-extrabold transition-all",
              scope === s
                ? "conv-own text-white shadow-sm"
                : "text-foreground/50",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {rows === null ? (
        <div className="flex justify-center py-5">
          <span className="animate-pulse text-2xl">🏆</span>
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line bg-surface/40 px-4 py-5 text-center text-[12px] font-semibold text-foreground/45">
          Chưa có ai lên bảng — vào chơi để ghi tên đầu tiên!
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {rows.map((r, i) => (
            <div
              key={r.userId}
              className={cn(
                "flex items-center gap-3 rounded-2xl border p-2.5",
                r.isMe
                  ? "border-accent/50 bg-accent/10"
                  : i < 3
                    ? "border-line bg-surface"
                    : "border-line/50 bg-surface/60",
              )}
            >
              <span className="w-7 text-center text-[17px] font-black">
                {i < 3 ? RANK[i] : `${i + 1}`}
              </span>
              <EmojiAvatar emoji={r.emoji} bg={r.bg} path={r.avatarUrl} size={38} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-extrabold">
                  {r.name}
                  {r.isMe ? (
                    <span className="ml-1.5 text-[10px] font-extrabold text-accent">
                      (bạn)
                    </span>
                  ) : null}
                </div>
                {r.detail ? (
                  <div className="truncate text-[10px] font-semibold text-foreground/40">
                    {r.detail}
                  </div>
                ) : null}
              </div>
              <span className="rounded-full bg-amber-400/15 px-3 py-1 text-[14px] font-black text-amber-400 tabular-nums">
                {chip === "wins" ? `${r.value} trận` : r.value}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function ChipBtn({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "h-9 shrink-0 rounded-full border px-3.5 text-[12px] font-extrabold whitespace-nowrap transition-all active:scale-95",
        active
          ? "conv-own border-transparent text-white shadow-sm"
          : "border-line bg-surface text-foreground/60",
      )}
    >
      {label}
    </button>
  );
}
