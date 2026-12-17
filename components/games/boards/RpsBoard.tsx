"use client";
// RpsBoard — oẳn tù tì Bo3 commit–reveal.
// Nonce/hash/auto-reveal giữ nguyên; SVG và animation chỉ là lớp trình bày.

import { cn } from "@/lib/utils/cn";
import { playSfx } from "@/components/games/fx";
import { reducedMotion } from "@/lib/games/canvas";
import { commitOf, loadGameSecret, newNonce, saveGameSecret } from "@/lib/games/secrets";
import type { RpsChoice, RpsState } from "@/lib/games/engines/rps";
import { useEffect, useRef, useState } from "react";
import { RPS_HAND_ART } from "./rps-hands";

const CHOICES: RpsChoice[] = ["rock", "paper", "scissors"];
const NAME: Record<RpsChoice, string> = {
  rock: "Búa",
  paper: "Bao",
  scissors: "Kéo",
};

const RPS_CSS = `
.rps-shake-left { animation: rps-shake-left .3s ease-in-out 3; transform-origin: 65% 85%; }
.rps-shake-right { animation: rps-shake-right .3s ease-in-out 3; transform-origin: 35% 85%; }
.rps-throw-left { animation: rps-throw-left .45s cubic-bezier(.16,1.3,.3,1) both; }
.rps-throw-right { animation: rps-throw-right .45s cubic-bezier(.16,1.3,.3,1) both; }
.rps-winner { animation: rps-winner-glow 1s ease-in-out infinite alternate; }
@keyframes rps-shake-left { 0%,100% { transform: rotate(0) translateY(0); } 50% { transform: rotate(-18deg) translateY(9px); } }
@keyframes rps-shake-right { 0%,100% { transform: rotate(0) translateY(0); } 50% { transform: rotate(18deg) translateY(9px); } }
@keyframes rps-throw-left { 0% { opacity: .5; transform: translate(-16px,12px) rotate(-18deg) scale(.78); } 100% { opacity: 1; transform: none; } }
@keyframes rps-throw-right { 0% { opacity: .5; transform: translate(16px,12px) rotate(18deg) scale(.78); } 100% { opacity: 1; transform: none; } }
@keyframes rps-winner-glow { from { filter: drop-shadow(0 0 3px rgba(251,191,36,.35)); } to { filter: drop-shadow(0 0 16px rgba(251,191,36,.95)); } }
@media (prefers-reduced-motion: reduce) {
  .rps-shake-left, .rps-shake-right, .rps-throw-left, .rps-throw-right, .rps-winner { animation: none !important; }
}
`;

interface Secret {
  choice: RpsChoice;
  nonce: string;
}

interface RevealView {
  id: number;
  picks: [RpsChoice, RpsChoice];
  win: number | null;
  thrown: boolean;
}

function Hand({
  choice,
  side,
  className,
}: {
  choice: RpsChoice;
  side: "left" | "right";
  className?: string;
}) {
  const art = RPS_HAND_ART[choice];
  const sleeve = side === "left" ? "#0ea5e9" : "#f43f5e";
  return (
    <svg
      viewBox="0 0 160 160"
      aria-hidden="true"
      focusable="false"
      className={cn(
        "h-full w-full overflow-visible drop-shadow-[0_7px_5px_rgba(0,0,0,.3)]",
        side === "left" && "-scale-x-100",
        className,
      )}
    >
      <path d="M40 126h72l8 28H34Z" fill={sleeve} stroke="#301f35" strokeWidth="5" strokeLinejoin="round" />
      <path d="M42 130h68" stroke="rgba(255,255,255,.38)" strokeWidth="4" strokeLinecap="round" />
      <path
        d={art.silhouette}
        fill="#f4b88d"
        stroke="#513342"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M56 126c15 7 34 7 49-1l-2 12c-14 7-30 7-45 0Z" fill="#d98c70" opacity=".45" />
      {art.details.map((d) => (
        <path key={d} d={d} fill="none" stroke="#a86658" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  );
}

export function RpsBoard({
  state,
  sessionId,
  mySeat,
  active,
  onCommit,
  onReveal,
}: {
  state: RpsState;
  sessionId: string;
  mySeat: number;
  active: boolean;
  onCommit: (hash: string) => void;
  onReveal: (choice: RpsChoice, nonce: string) => void;
}) {
  const [selection, setSelection] = useState<{
    choice: RpsChoice;
    sessionId: string;
    round: number;
    observedCommit: string | null;
  } | null>(null);
  const [reveal, setReveal] = useState<RevealView | null>(null);
  const logLength = useRef(state.log.length);
  const matchDone = useRef(state.done);
  const key = `rps:${sessionId}:r${state.round}`;
  const myHash = state.commits[mySeat];

  // Reset khi sang hiệp hoặc commit optimistic bị rollback sau seq_conflict.
  if (
    selection &&
    (selection.sessionId !== sessionId ||
      selection.round !== state.round ||
      (selection.observedCommit !== null && myHash === null))
  ) {
    setSelection(null);
  } else if (selection && myHash !== null && selection.observedCommit !== myHash) {
    setSelection({ ...selection, observedCommit: myHash });
  }
  const picked = selection?.choice ?? null;

  // Đủ 2 commit → auto reveal từ secret Dexie (một lần).
  useEffect(() => {
    if (!active || !state.commits[0] || !state.commits[1]) return;
    if (state.reveals[mySeat]) return;
    let alive = true;
    void loadGameSecret<Secret>(key).then((s) => {
      if (!alive || !s) return;
      onReveal(s.choice, s.nonce);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.commits[0], state.commits[1], state.reveals[mySeat], active]);

  // Engine vừa chốt hiệp → lắc 3 nhịp rồi mới mở hai bàn tay.
  useEffect(() => {
    const oldLength = logLength.current;
    logLength.current = state.log.length;
    const matchJustFinished = state.done && !matchDone.current;
    matchDone.current = state.done;
    if (state.log.length <= oldLength) return;
    const latest = state.log[state.log.length - 1];
    if (!latest) return;

    const reduced = reducedMotion();
    const delay = reduced ? 0 : 900;
    const id = state.round;
    const startTimer = window.setTimeout(
      () => setReveal({ id, picks: latest.picks, win: latest.win, thrown: reduced }),
      0,
    );
    playSfx("pop");

    const throwTimer = window.setTimeout(() => {
      setReveal((current) => (current?.id === id ? { ...current, thrown: true } : current));
      playSfx(latest.win === null ? "tap" : "pickup");
      if (matchJustFinished) playSfx("win");
    }, delay);
    const clearTimer = window.setTimeout(
      () => setReveal((current) => (current?.id === id ? null : current)),
      delay + (reduced ? 1600 : 1900),
    );
    return () => {
      window.clearTimeout(startTimer);
      window.clearTimeout(throwTimer);
      window.clearTimeout(clearTimer);
    };
  }, [state.log, state.round, state.done]);

  const pick = async (choice: RpsChoice) => {
    if (!active || state.commits[mySeat] || picked) return;
    const nonce = newNonce();
    await saveGameSecret(key, { choice, nonce } satisfies Secret);
    setSelection({ choice, sessionId, round: state.round, observedCommit: myHash });
    onCommit(commitOf(choice, nonce));
  };

  const oppCommitted = state.commits[1 - mySeat] !== null;
  const myCommitted = myHash !== null;
  const revealTitle = !reveal?.thrown
    ? "Oẳn tù tì... ra cái gì!"
    : reveal.win === null
      ? "Hoà rồi — cùng một chiêu!"
      : reveal.win === mySeat
        ? "Bạn thắng hiệp này!"
        : "Bạn kia thắng hiệp này";

  return (
    <div className="mx-auto flex w-full max-w-[500px] flex-col items-center gap-4">
      <style>{RPS_CSS}</style>
      <div className="flex items-center gap-4 sm:gap-6">
        {[0, 1].map((s) => (
          <div
            key={s}
            className={cn(
              "flex min-h-11 items-center gap-2 rounded-full border px-3 py-2",
              s === mySeat ? "border-sky-300/20 bg-sky-400/10" : "border-rose-300/20 bg-rose-400/10",
            )}
          >
            <span className={cn("text-[12px] font-extrabold", s === mySeat ? "text-sky-300" : "text-rose-300")}>
              {s === mySeat ? "Bạn" : "Bạn kia"}
            </span>
            {[0, 1].map((i) => (
              <span
                key={i}
                className={cn(
                  "h-3 w-3 rounded-full border-2 transition-colors",
                  i < state.wins[s]
                    ? s === mySeat
                      ? "border-sky-300 bg-sky-400 shadow-[0_0_8px_#38bdf8]"
                      : "border-rose-300 bg-rose-400 shadow-[0_0_8px_#fb7185]"
                    : "border-line bg-transparent",
                )}
              />
            ))}
          </div>
        ))}
      </div>

      {reveal && reveal.id === state.round ? (
        <div className="w-full rounded-[30px] border border-violet-200/15 bg-gradient-to-b from-[#2b233d] to-[#191522] p-4 shadow-[0_18px_40px_rgba(0,0,0,.3)]" aria-live="polite">
          <div className="text-center text-[15px] font-black text-amber-200">{revealTitle}</div>
          <div className="mt-1 grid grid-cols-[1fr_auto_1fr] items-center gap-1">
            {[mySeat, 1 - mySeat].map((seat, index) => {
              const side = index === 0 ? "left" : "right";
              const winner = reveal.thrown && reveal.win === seat;
              return (
                <div key={seat} className={cn("row-start-1 flex flex-col items-center", index === 0 ? "col-start-1" : "col-start-3")}>
                  <div
                    className={cn(
                      "h-28 w-28 sm:h-32 sm:w-32",
                      !reveal.thrown && (side === "left" ? "rps-shake-left" : "rps-shake-right"),
                      reveal.thrown && (side === "left" ? "rps-throw-left" : "rps-throw-right"),
                      winner && "rps-winner",
                    )}
                  >
                    <Hand choice={reveal.thrown ? reveal.picks[seat] : "rock"} side={side} />
                  </div>
                  <span className={cn("text-[12px] font-extrabold", side === "left" ? "text-sky-300" : "text-rose-300")}>
                    {side === "left" ? "Bạn" : "Bạn kia"}
                  </span>
                </div>
              );
            })}
            <span className="col-start-2 row-start-1 flex h-9 w-9 items-center justify-center self-center rounded-full border border-amber-200/25 bg-[#14121c] text-[12px] font-black text-amber-200 shadow-lg">
              VS
            </span>
          </div>
        </div>
      ) : null}

      {state.log.length > 0 ? (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {state.log.map((r, i) => (
            <span
              key={`${i}-${r.picks.join("-")}`}
              className={cn(
                "flex min-h-9 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold",
                i === state.log.length - 1 && "pc-anim-pop",
                r.win === mySeat
                  ? "border-emerald-400/40 bg-emerald-400/10"
                  : r.win === null
                    ? "border-line bg-surface-2/60 text-foreground/50"
                    : "border-rose-400/35 bg-rose-400/10",
              )}
            >
              <span className="h-7 w-7"><Hand choice={r.picks[mySeat]} side="left" /></span>
              <span className="text-foreground/40">vs</span>
              <span className="h-7 w-7"><Hand choice={r.picks[1 - mySeat]} side="right" /></span>
            </span>
          ))}
        </div>
      ) : null}

      <div className="text-[13px] font-bold text-foreground/55">
        Hiệp {state.round + 1} — thắng 2 hiệp trước là thắng trận!
      </div>

      {active && !myCommitted ? (
        <div className="grid w-full grid-cols-3 gap-2.5 sm:gap-3">
          {CHOICES.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Chọn ${NAME[c]}`}
              aria-pressed={picked === c}
              onClick={() => void pick(c)}
              className={cn(
                "flex min-h-28 flex-col items-center justify-center gap-1 rounded-3xl border-2 px-2 py-3 transition-all hover:-translate-y-1 active:scale-95 sm:min-h-32",
                picked === c
                  ? "border-amber-300 bg-amber-300/15 shadow-[0_0_20px_rgba(251,191,36,.2)]"
                  : c === "rock"
                    ? "border-slate-400/30 bg-slate-500/10 hover:bg-slate-500/20"
                    : c === "paper"
                      ? "border-sky-300/30 bg-sky-500/10 hover:bg-sky-500/20"
                      : "border-rose-300/30 bg-rose-500/10 hover:bg-rose-500/20",
              )}
            >
              <span className="h-16 w-16 sm:h-20 sm:w-20"><Hand choice={c} side="left" /></span>
              <span className="text-[12px] font-extrabold">{NAME[c]}</span>
            </button>
          ))}
        </div>
      ) : active && !state.done ? (
        <div className="flex min-h-28 flex-col items-center gap-1 rounded-3xl border border-line bg-surface px-8 py-4 text-center" aria-live="polite">
          <span className="h-20 w-20 pc-anim-shake"><Hand choice={picked ?? "rock"} side="left" /></span>
          <span className="text-[13px] font-bold text-foreground/60">
            {oppCommitted ? "Đang mở bài…" : "Đã chọn — đang chờ bạn kia"}
          </span>
        </div>
      ) : null}
    </div>
  );
}
