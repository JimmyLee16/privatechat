"use client";
// QuizBoard — quiz tri thức async: câu hỏi seeded giống nhau 2 máy. Chỉ có
// một lần onDone(correct, ms) khi hết câu; timer là nhịp hiển thị, không tự
// chọn đáp án hoặc thay đổi giao thức multiplayer.

import { cn } from "@/lib/utils/cn";
import { Confetti, playSfx } from "@/components/games/fx";
import { pickQuiz, QUIZ_COUNT } from "@/lib/games/quiz-bank";
import type { QuizResult, QuizState } from "@/lib/games/engines/quiz";
import { useEffect, useMemo, useRef, useState } from "react";

const CAT_STYLE: Record<string, string> = {
  "Khoa học": "border-emerald-300/25 bg-emerald-500/15 text-emerald-300",
  "Địa lý": "border-sky-300/25 bg-sky-500/15 text-sky-300",
  "Lịch sử": "border-amber-300/25 bg-amber-500/15 text-amber-300",
  Toán: "border-violet-300/25 bg-violet-500/15 text-violet-300",
  "Tiếng Anh": "border-rose-300/25 bg-rose-500/15 text-rose-300",
  "Đời sống": "border-teal-300/25 bg-teal-500/15 text-teal-300",
};
const QUESTION_PACE_MS = 20_000;
const RING_R = 20;
const RING_C = 2 * Math.PI * RING_R;

const QUIZ_FX = `
@keyframes pc-quiz-correct {
  0%,100% { box-shadow: 0 0 0 0 rgba(52,211,153,0); }
  45% { box-shadow: 0 0 0 5px rgba(52,211,153,.24),0 0 24px rgba(52,211,153,.35); }
}
.pc-quiz-correct { animation: pc-quiz-correct .65s ease-out; }
@media (prefers-reduced-motion: reduce) { .pc-quiz-correct { animation: none !important; } }
`;

function CountdownRing({ remain }: { remain: number }) {
  const ratio = Math.max(0, Math.min(1, remain / QUESTION_PACE_MS));
  const urgent = remain <= 5_000;
  return (
    <div
      className={cn("relative h-14 w-14 shrink-0", urgent && "drop-shadow-[0_0_8px_rgba(251,113,133,.45)]")}
      role="timer"
      aria-label={`Nhịp câu hỏi còn ${Math.ceil(remain / 1000)} giây`}
    >
      <svg viewBox="0 0 48 48" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="24" cy="24" r={RING_R} fill="#191624" stroke="#302b40" strokeWidth="4" />
        <circle
          cx="24" cy="24" r={RING_R} fill="none"
          stroke={urgent ? "#fb7185" : "#fbbf24"} strokeWidth="4" strokeLinecap="round"
          strokeDasharray={RING_C} strokeDashoffset={RING_C * (1 - ratio)}
          className="transition-[stroke,stroke-dashoffset] duration-150 motion-reduce:transition-none"
        />
      </svg>
      <span className={cn("absolute inset-0 flex items-center justify-center text-[13px] font-black tabular-nums", urgent ? "text-rose-300" : "text-amber-200")}>
        {Math.ceil(remain / 1000)}
      </span>
    </div>
  );
}

const compareResults = (a: QuizResult, b: QuizResult) =>
  a.correct !== b.correct ? b.correct - a.correct : a.ms - b.ms;

export function QuizBoard({
  state,
  seed,
  mySeat,
  onDone,
}: {
  state: QuizState;
  seed: number;
  mySeat: number;
  onDone: (correct: number, ms: number) => void;
}) {
  const qs = useMemo(() => pickQuiz(seed, QUIZ_COUNT), [seed]);
  const [idx, setIdx] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [questionNow, setQuestionNow] = useState(0);
  const [questionStart, setQuestionStart] = useState(0);
  const startRef = useRef(0);
  const advanceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notifiedQuestion = useRef(-1);

  useEffect(() => {
    const started = Date.now();
    startRef.current = started;
    const raf = requestAnimationFrame(() => {
      setQuestionStart(started);
      setQuestionNow(started);
    });
    return () => {
      cancelAnimationFrame(raf);
      if (advanceRef.current) clearTimeout(advanceRef.current);
    };
  }, []);

  const myResult = state.results[mySeat];
  const oppResult = state.results[1 - mySeat];
  const submitted = myResult != null || state.done;

  useEffect(() => {
    if (submitted) return;
    const timer = setInterval(() => setQuestionNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, [submitted, idx]);

  const questionElapsed = questionNow && questionStart ? questionNow - questionStart : 0;
  const questionRemain = Math.max(0, QUESTION_PACE_MS - questionElapsed);
  useEffect(() => {
    if (submitted || picked !== null || questionRemain <= 0 || questionRemain > 5_000) return;
    if (notifiedQuestion.current === idx) return;
    notifiedQuestion.current = idx;
    playSfx("notify");
  }, [questionRemain, submitted, picked, idx]);

  const pick = (i: number) => {
    if (submitted || picked !== null) return;
    const ok = i === qs[idx].a;
    if (ok) setCorrect((c) => c + 1);
    playSfx(ok ? "pickup" : "error");
    navigator.vibrate?.(ok ? 12 : [30, 30, 30]);
    setPicked(i);
    advanceRef.current = setTimeout(() => {
      setPicked(null);
      if (idx + 1 >= qs.length) {
        onDone(correct + (ok ? 1 : 0), Date.now() - startRef.current);
      } else {
        const nextStart = Date.now();
        setQuestionStart(nextStart);
        setQuestionNow(nextStart);
        setIdx(idx + 1);
      }
    }, 900);
  };

  let finalWinner: number | null = null;
  if (myResult && oppResult) {
    const comparison = compareResults(myResult, oppResult);
    finalWinner = comparison < 0 ? mySeat : comparison > 0 ? 1 - mySeat : null;
  }
  const didWin = state.done && finalWinner === mySeat;
  const winHandled = useRef(state.done);
  useEffect(() => {
    if (!state.done) {
      winHandled.current = false;
      return;
    }
    if (!winHandled.current) {
      if (didWin) playSfx("win");
      winHandled.current = true;
    }
  }, [state.done, didWin]);

  if (submitted) {
    return (
      <div className="relative w-full max-w-[520px] overflow-hidden rounded-[30px] border border-violet-300/20 bg-[#191624] p-6 text-center shadow-[0_24px_60px_rgba(0,0,0,.4)]">
        <Confetti active={Boolean(didWin)} />
        <div className="mx-auto mb-2 flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-amber-200 to-amber-500 text-4xl shadow-[0_0_25px_rgba(251,191,36,.25)]">🏆</div>
        <h3 className="text-xl font-black text-amber-100">BẢNG ĐIỂM CHUNG CUỘC</h3>
        <p className="mt-1 text-[12px] font-semibold text-foreground/50">
          {oppResult ? "Cả hai đã hoàn thành!" : "Bạn đã xong — đang chờ bạn kia…"}
        </p>
        <div className="mt-6 flex items-end justify-center gap-3">
          {[mySeat, 1 - mySeat].map((seat) => {
            const result = state.results[seat];
            const winner = state.done && finalWinner === seat;
            return (
              <div
                key={seat}
                className={cn(
                  "flex flex-1 flex-col items-center justify-end rounded-t-3xl border-x border-t px-3 pb-4",
                  winner
                    ? "min-h-36 border-amber-300/35 bg-gradient-to-b from-amber-400/25 to-amber-600/10 shadow-[0_0_25px_rgba(251,191,36,.12)]"
                    : "min-h-28 border-violet-300/15 bg-gradient-to-b from-violet-400/15 to-violet-950/10",
                )}
              >
                <span className="text-2xl">{winner ? "👑" : result ? "🎖️" : "⏳"}</span>
                <span className="mt-1 text-[12px] font-extrabold text-foreground/65">{seat === mySeat ? "BẠN" : "BẠN KIA"}</span>
                <span className={cn("mt-1 text-3xl font-black tabular-nums", winner ? "text-amber-300" : "text-violet-200")}>
                  {result?.correct ?? "–"}<small className="text-sm text-foreground/40">/{QUIZ_COUNT}</small>
                </span>
                <span className="mt-1 text-[11px] font-semibold text-foreground/45">
                  {result ? `${(result.ms / 1000).toFixed(1)} giây` : "Đang làm bài"}
                </span>
                {state.done ? <span className="mt-2 rounded-full bg-black/20 px-2.5 py-0.5 text-[10px] font-black">{finalWinner === null ? "HOÀ" : `HẠNG ${winner ? 1 : 2}`}</span> : null}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const q = qs[idx];
  return (
    <div className="w-full max-w-[520px]">
      <style>{QUIZ_FX}</style>
      <div className="rounded-[30px] bg-gradient-to-br from-violet-400/70 via-fuchsia-500/25 to-amber-300/60 p-[1.5px] shadow-[0_20px_55px_rgba(0,0,0,.32)]">
        <div className="rounded-[29px] bg-[#191624] p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-3">
            <CountdownRing remain={questionRemain} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2 text-[12px] font-bold text-foreground/50">
                <span>CÂU {idx + 1}/{qs.length}</span>
                <span className="text-emerald-300">Đúng {correct}</span>
              </div>
              <span className={cn("mt-2 inline-flex rounded-full border px-3 py-1 text-[10px] font-extrabold tracking-wide", CAT_STYLE[q.cat] ?? "border-line bg-surface-2 text-foreground/50")}>
                {q.cat}
              </span>
            </div>
          </div>

          <div className="mb-4 flex gap-1" aria-label={`Tiến độ ${idx + 1} trên ${qs.length}`}>
            {qs.map((_, i) => (
              <span key={i} className={cn("h-1.5 flex-1 rounded-full transition-colors duration-200", i < idx ? "bg-emerald-400" : i === idx ? "bg-amber-400" : "bg-[#332d45]")} />
            ))}
          </div>

          <div className="mb-5 flex min-h-32 items-center justify-center rounded-3xl border border-violet-200/15 bg-gradient-to-br from-[#29223b] to-[#171420] p-5 text-center text-[18px] leading-snug font-extrabold text-violet-50 shadow-[inset_0_1px_0_rgba(255,255,255,.04)]">
            {q.q}
          </div>

          <div className="flex flex-col gap-2.5">
            {q.c.map((c, i) => {
              const isRight = picked !== null && i === q.a;
              const isWrongPick = picked === i && i !== q.a;
              return (
                <button
                  key={i}
                  type="button"
                  disabled={picked !== null}
                  onClick={() => pick(i)}
                  className={cn(
                    "flex min-h-14 items-center gap-3 rounded-2xl border-2 px-3.5 py-3 text-left text-[15px] font-bold transition-all hover:-translate-y-0.5 hover:border-violet-300/45 hover:bg-[#302842] active:translate-y-0 active:scale-[0.98] disabled:cursor-default",
                    isRight
                      ? "pc-quiz-correct border-emerald-400 bg-emerald-500/15 text-emerald-200"
                      : isWrongPick
                        ? "pc-anim-shake border-rose-400 bg-rose-500/15 text-rose-200"
                        : "border-[#383047] bg-[#24202f] text-foreground/85",
                  )}
                >
                  <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-[14px] font-black shadow-inner", isRight ? "border-emerald-200/40 bg-emerald-400 text-emerald-950" : isWrongPick ? "border-rose-200/40 bg-rose-400 text-rose-950" : "border-violet-200/15 bg-[#17141f] text-violet-200")}>
                    {"ABCD"[i]}
                  </span>
                  <span className="flex-1">{c}</span>
                  {isRight ? <span className="text-xl text-emerald-300">✓</span> : isWrongPick ? <span className="text-xl text-rose-300">✕</span> : null}
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-center text-[10px] font-semibold text-foreground/35">Vòng nhịp 20 giây · bạn vẫn có thể chọn khi vòng về 0</p>
        </div>
      </div>
    </div>
  );
}
