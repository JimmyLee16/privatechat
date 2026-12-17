"use client";
// WordchainBoard — nối chữ 2P, timer 60s. Hết giờ vẫn chỉ thắng qua onClaim;
// mọi hiệu ứng đều bám state đã xác nhận, không thay đổi sync/move.

import { cn } from "@/lib/utils/cn";
import { playSfx } from "@/components/games/fx";
import {
  WORDCHAIN_TURN_MS,
  type WordchainState,
} from "@/lib/games/engines/wordchain";
import { useEffect, useMemo, useRef, useState } from "react";

const syls = (w: string) => w.split(" ").filter(Boolean);
const lastSyl = (w: string) => syls(w).slice(-1)[0] ?? "";
const TIMER_R = 25;
const TIMER_C = 2 * Math.PI * TIMER_R;

const WORDCHAIN_FX = `
@keyframes pc-wc-flip {
  0% { opacity: 0; transform: perspective(700px) rotateX(-72deg) translateY(-8px); }
  70% { opacity: 1; transform: perspective(700px) rotateX(8deg) translateY(0); }
  100% { transform: perspective(700px) rotateX(0); }
}
@keyframes pc-wc-turn {
  0% { opacity: 0; transform: translateX(12px); }
  100% { opacity: 1; transform: translateX(0); }
}
@keyframes pc-wc-syl {
  0%,100% { box-shadow: 0 0 8px rgba(251,191,36,.22); }
  50% { box-shadow: 0 0 22px rgba(251,191,36,.55); }
}
.pc-wc-flip { transform-origin: 50% 0; animation: pc-wc-flip .42s cubic-bezier(.2,.8,.2,1); }
.pc-wc-turn { animation: pc-wc-turn .28s ease-out; }
.pc-wc-syl { animation: pc-wc-syl 1.8s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .pc-wc-flip, .pc-wc-turn, .pc-wc-syl { animation: none !important; }
}
`;

function TurnTimer({ remain }: { remain: number }) {
  const ratio = Math.max(0, Math.min(1, remain / WORDCHAIN_TURN_MS));
  const urgent = remain <= 10_000;
  return (
    <div className={cn("relative h-16 w-16", urgent && "pc-anim-glow rounded-full")} role="timer" aria-label={`Còn ${Math.ceil(remain / 1000)} giây`}>
      <svg viewBox="0 0 60 60" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="30" cy="30" r={TIMER_R} fill="#191624" stroke="#302b40" strokeWidth="5" />
        <circle
          cx="30" cy="30" r={TIMER_R} fill="none"
          stroke={urgent ? "#fb7185" : remain <= 20_000 ? "#fbbf24" : "#34d399"}
          strokeWidth="5" strokeLinecap="round" strokeDasharray={TIMER_C}
          strokeDashoffset={TIMER_C * (1 - ratio)}
          className="transition-[stroke,stroke-dashoffset] duration-200 motion-reduce:transition-none"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={cn("text-[16px] font-black leading-none tabular-nums", urgent ? "text-rose-300" : "text-foreground/80")}>{Math.ceil(remain / 1000)}</span>
        <span className="mt-0.5 text-[8px] font-bold text-foreground/35">GIÂY</span>
      </div>
    </div>
  );
}

export function WordchainBoard({
  state,
  mySeat,
  canPlay,
  onWord,
  onClaim,
}: {
  state: WordchainState;
  mySeat: number;
  canPlay: boolean;
  onWord: (word: string) => Promise<boolean>;
  onClaim: () => void;
}) {
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [errorNonce, setErrorNonce] = useState(0);
  const [now, setNow] = useState(0);
  const [sending, setSending] = useState(false);
  const active = state.lastAt !== null && state.claimedBy === null;

  useEffect(() => {
    if (!active) return;
    const raf = requestAnimationFrame(() => setNow(Date.now()));
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(timer);
    };
  }, [active]);

  const lastWord = state.chain[state.chain.length - 1] ?? null;
  const needSyl = lastWord ? lastSyl(lastWord) : null;
  const accepted = useRef({ length: state.chain.length, signature: `${state.chain.length}:${lastWord ?? ""}` });
  useEffect(() => {
    const signature = `${state.chain.length}:${lastWord ?? ""}`;
    if (accepted.current.signature !== signature) {
      if (state.chain.length > 0 && state.chain.length >= accepted.current.length) playSfx("pop");
      accepted.current = { length: state.chain.length, signature };
    }
  }, [state.chain.length, lastWord]);

  const previousTurn = useRef(state.turn);
  useEffect(() => {
    if (previousTurn.current !== state.turn) {
      previousTurn.current = state.turn;
      playSfx("tap");
    }
  }, [state.turn]);

  const previousClaim = useRef(state.claimedBy);
  useEffect(() => {
    if (previousClaim.current !== state.claimedBy) {
      if (state.claimedBy === mySeat) playSfx("win");
      previousClaim.current = state.claimedBy;
    }
  }, [state.claimedBy, mySeat]);

  const elapsed = state.lastAt && now ? now - new Date(state.lastAt).getTime() : 0;
  const remain = Math.max(0, WORDCHAIN_TURN_MS - elapsed);
  const myTurn = canPlay && mySeat === state.turn;
  const canClaim = mySeat >= 0 && mySeat !== state.turn && remain <= 0;

  const fail = (message: string) => {
    setErr(message);
    setErrorNonce((n) => n + 1);
    playSfx("error");
  };

  const submit = async () => {
    if (!myTurn || sending) return;
    const w = text.trim().toLowerCase().replace(/\s+/g, " ");
    if (syls(w).length < 2) {
      fail("Từ phải có ít nhất 2 tiếng");
      return;
    }
    if (needSyl && syls(w)[0] !== needSyl) {
      fail(`Phải bắt đầu bằng "${needSyl}"`);
      return;
    }
    if (state.chain.includes(w)) {
      fail("Từ đã dùng rồi");
      return;
    }
    setSending(true);
    const ok = await onWord(w);
    setSending(false);
    if (ok) {
      setText("");
      setErr(null);
    } else {
      fail("Nước đi không hợp lệ");
    }
  };

  // Lịch sử không lặp lại current-word card; màu và vị trí xen kẽ theo seat.
  const preview = useMemo(() => state.chain.slice(-7, -1), [state.chain]);
  const base = Math.max(0, state.chain.length - 1 - preview.length);

  return (
    <div className="mx-auto flex w-full max-w-[540px] flex-col items-center gap-4">
      <style>{WORDCHAIN_FX}</style>
      <div className="flex w-full items-center justify-between gap-3 rounded-3xl border border-violet-200/15 bg-[#191624] px-4 py-2.5 shadow-lg">
        <div key={state.turn} className="pc-wc-turn min-w-0">
          <p className={cn("truncate text-[13px] font-black", myTurn ? "text-emerald-300" : "text-violet-200/65")}>
            {state.claimedBy !== null ? "LƯỢT ĐÃ KẾT THÚC" : myTurn ? "⚡ LƯỢT CỦA BẠN" : "⏳ ĐỐI THỦ ĐANG NGHĨ"}
          </p>
          <p className="mt-0.5 text-[10px] font-semibold text-foreground/35">Nối đúng tiếng để giữ chuỗi</p>
        </div>
        {active && mySeat >= 0 ? <TurnTimer remain={remain} /> : null}
      </div>

      <div
        key={`${lastWord ?? "start"}-${state.chain.length}`}
        className="pc-wc-flip flex min-h-36 w-full flex-col items-center justify-center rounded-[28px] border border-amber-200/20 bg-gradient-to-br from-[#342842] via-[#211b2d] to-[#17141f] p-5 text-center shadow-[0_18px_45px_rgba(0,0,0,.3),inset_0_1px_0_rgba(255,255,255,.05)]"
      >
        <span className="mb-2 text-[10px] font-black tracking-[.18em] text-foreground/35">{lastWord ? "TỪ HIỆN TẠI" : "MỞ MÀN"}</span>
        {lastWord ? (
          <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-2">
            {syls(lastWord).map((syl, i, all) =>
              i === all.length - 1 ? (
                <span key={`${syl}-${i}`} className="pc-wc-syl rounded-2xl border border-amber-200/60 bg-gradient-to-b from-amber-200 to-amber-400 px-4 py-2 text-2xl font-black uppercase text-amber-950">
                  {syl}
                </span>
              ) : (
                <span key={`${syl}-${i}`} className="text-2xl font-black uppercase text-violet-100/85">{syl}</span>
              ),
            )}
          </div>
        ) : (
          <span className="text-xl font-black text-violet-100/75">{mySeat === 0 ? "Bạn đi từ đầu tiên 🎬" : "Chờ từ đầu tiên…"}</span>
        )}
        {needSyl ? (
          <p className="mt-3 text-[11px] font-bold text-amber-100/55">Từ tiếp theo phải bắt đầu bằng <span className="text-amber-300">“{needSyl}”</span></p>
        ) : null}
      </div>

      {preview.length > 0 ? (
        <div className="flex max-h-56 w-full flex-col gap-2 overflow-y-auto rounded-3xl border border-line/60 bg-[#17141f]/70 p-3" aria-label="Lịch sử các từ">
          {preview.map((word, i) => {
            const seat = (base + i) % 2;
            return (
              <div key={`${word}-${base + i}`} className={cn("flex", seat === 0 ? "justify-start" : "justify-end")}>
                <span className={cn("max-w-[82%] rounded-2xl px-4 py-2.5 text-[14px] font-extrabold shadow-sm", seat === 0 ? "rounded-bl-md border border-cyan-200/15 bg-cyan-500/10 text-cyan-100" : "rounded-br-md border border-rose-200/15 bg-rose-500/10 text-rose-100")}>
                  {word}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}

      {myTurn ? (
        <form
          key={`answer-${errorNonce}`}
          className={cn("w-full", err && "pc-anim-shake")}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="flex gap-2">
            <input
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setErr(null);
              }}
              placeholder={needSyl ? `Bắt đầu bằng "${needSyl}"…` : "Nhập từ đầu tiên…"}
              autoCapitalize="none"
              autoComplete="off"
              disabled={sending}
              aria-label="Từ nối tiếp"
              className="h-14 min-w-0 flex-1 rounded-2xl border-2 border-violet-300/30 bg-[#1d1928] px-4 text-[16px] font-bold outline-none transition-colors placeholder:text-foreground/25 focus:border-violet-300/70"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              className="h-14 rounded-2xl border border-violet-200/25 bg-gradient-to-b from-violet-500 to-violet-700 px-6 text-[15px] font-extrabold text-white shadow-lg shadow-violet-950/35 transition-all hover:brightness-110 active:scale-95 disabled:opacity-40"
            >
              {sending ? "Đang…" : "Nối!"}
            </button>
          </div>
          {err ? (
            <p role="alert" className="mt-2 text-center text-[12px] font-bold text-rose-300">{err}</p>
          ) : (
            <p className="mt-2 text-center text-[12px] font-semibold text-foreground/40">
              {needSyl ? `Ít nhất 2 tiếng, mở đầu bằng "${needSyl}"` : "Từ ghép tiếng Việt, ít nhất 2 tiếng"}
            </p>
          )}
        </form>
      ) : canClaim ? (
        <button
          type="button"
          onClick={onClaim}
          className="pc-anim-glow h-14 w-full rounded-2xl bg-gradient-to-b from-rose-500 to-rose-700 text-[16px] font-extrabold text-white shadow-lg shadow-rose-950/30 transition-all active:scale-95"
        >
          ⏰ Đối thủ hết giờ — bạn thắng!
        </button>
      ) : mySeat >= 0 ? (
        <p className="text-[13px] font-semibold text-foreground/45">⏳ Đợi đối thủ nối từ…</p>
      ) : null}
    </div>
  );
}
