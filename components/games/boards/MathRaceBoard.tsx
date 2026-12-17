"use client";
// MathRaceBoard — toán nhanh async. Countdown chỉ tạo nhịp, không đổi luật.
// Câu hỏi seeded, mỗi người vẫn gửi đúng một onDone(correct, ms) khi xong.

import { cn } from "@/lib/utils/cn";
import { playSfx } from "@/components/games/fx";
import { reducedMotion } from "@/lib/games/canvas";
import { mathQuestions, mulberry32 } from "@/lib/games/seed";
import { MATH_COUNT, type MathRaceState } from "@/lib/games/engines/mathrace";
import { useEffect, useMemo, useRef, useState } from "react";

const QUESTION_SECONDS = 15;
const MATH_CSS = `
.math-track-fill { transition: width .65s cubic-bezier(.2,.85,.3,1); }
.math-runner-marker { transition: left .65s cubic-bezier(.2,.85,.3,1); }
.math-runner-hop { animation: math-runner-hop .42s cubic-bezier(.2,.8,.3,1.25); }
.math-card-ok { animation: math-card-ok .42s ease-out; }
.math-card-bad { animation: math-card-bad .38s ease-out; }
@keyframes math-runner-hop { 0%,100% { transform: translateY(0); } 45% { transform: translateY(-10px) rotate(-7deg); } 70% { transform: translateY(2px); } }
@keyframes math-card-ok { 0% { box-shadow: 0 0 0 0 rgba(52,211,153,.6); } 45% { box-shadow: 0 0 0 7px rgba(52,211,153,.25), 0 0 28px rgba(52,211,153,.35); } 100% { box-shadow: none; } }
@keyframes math-card-bad { 0%,100% { transform: translateX(0); } 30% { transform: translateX(-4px); } 60% { transform: translateX(4px); } }
@media (prefers-reduced-motion: reduce) {
  .math-track-fill, .math-runner-marker { transition: none !important; }
  .math-runner-hop, .math-card-ok, .math-card-bad { animation: none !important; }
}
`;

/** 4 đáp án quanh đáp án đúng — shuffle đơn giản. */
function options(ans: number, rnd: () => number): number[] {
  const set = new Set<number>([ans]);
  while (set.size < 4) {
    const d = Math.max(1, Math.floor(Math.abs(ans) * 0.2)) + 1;
    const delta = (rnd() < 0.5 ? -1 : 1) * (1 + Math.floor(rnd() * d));
    const v = ans + delta;
    if (v >= 0 && v !== ans) set.add(v);
  }
  return [...set].sort(() => rnd() - 0.5);
}

function Runner() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="h-7 w-7">
      <circle cx="19" cy="5.5" r="3.5" fill="currentColor" />
      <path d="m16 11-4 6-5 1M16 11l5 5 5 1M14 16l3 5-5 7M17 21l6 5" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M16 11c-3 0-5 2-5 5l5 5 4-4-4-6Z" fill="currentColor" opacity=".9" />
    </svg>
  );
}

function RaceTrack({
  label,
  value,
  total,
  tone,
  hop,
  detail,
}: {
  label: string;
  value: number;
  total: number;
  tone: "sky" | "rose";
  hop: boolean;
  detail: string;
}) {
  const ratio = Math.max(0, Math.min(1, value / total));
  const markerLeft = 8 + ratio * 84;
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[12px] font-bold">
        <span className={tone === "sky" ? "text-sky-300" : "text-rose-300"}>{label}</span>
        <span className="text-foreground/50">{detail}</span>
      </div>
      <div className="relative h-9 rounded-full border border-white/10 bg-[#100e19] shadow-inner">
        <div
          className={cn(
            "math-track-fill absolute inset-y-1 left-1 rounded-full opacity-35",
            tone === "sky"
              ? "bg-gradient-to-r from-sky-700 to-sky-400"
              : "bg-gradient-to-r from-rose-700 to-rose-400",
          )}
          style={{ width: `calc(${ratio * 100}% - ${ratio * 8}px)` }}
        />
        {[25, 50, 75].map((tick) => (
          <span key={tick} className="absolute top-2 h-5 w-px bg-white/10" style={{ left: `${tick}%` }} aria-hidden="true" />
        ))}
        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[9px] font-black tracking-widest text-white/25">ĐÍCH</span>
        <div className="math-runner-marker absolute top-1/2 -translate-y-1/2" style={{ left: `${markerLeft}%` }}>
          <div
            className={cn(
              "flex h-11 w-11 -translate-x-1/2 items-center justify-center rounded-full border-2 bg-[#211c30] shadow-[0_5px_12px_rgba(0,0,0,.4)]",
              tone === "sky" ? "border-sky-300 text-sky-300" : "border-rose-300 text-rose-300",
            )}
          >
            <div className={cn(hop && "math-runner-hop")}><Runner /></div>
          </div>
        </div>
      </div>
    </div>
  );
}

function CountdownRing() {
  const [left, setLeft] = useState(QUESTION_SECONDS);

  useEffect(() => {
    const end = Date.now() + QUESTION_SECONDS * 1000;
    const timer = window.setInterval(() => {
      const next = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setLeft(next);
      if (next === 0) window.clearInterval(timer);
    }, reducedMotion() ? 1000 : 250);
    return () => window.clearInterval(timer);
  }, []);

  const degrees = (left / QUESTION_SECONDS) * 360;
  return (
    <div
      className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-full p-[4px] shadow-lg"
      style={{ background: `conic-gradient(${left <= 5 ? "#fb7185" : "#fbbf24"} ${degrees}deg, rgba(255,255,255,.09) 0deg)` }}
      role="timer"
      aria-label={`Còn ${left} giây theo nhịp câu hỏi`}
      title="Vòng 15 giây chỉ tạo nhịp, không trừ điểm"
    >
      <div className="flex h-full w-full flex-col items-center justify-center rounded-full bg-[#211c30]">
        <span className="text-xl font-black leading-none text-amber-100">{left}</span>
        <span className="mt-0.5 text-[8px] font-bold uppercase text-foreground/45">giây</span>
      </div>
    </div>
  );
}

export function MathRaceBoard({
  state,
  seed,
  mySeat,
  onDone,
}: {
  state: MathRaceState;
  seed: number;
  mySeat: number;
  onDone: (correct: number, ms: number) => void;
}) {
  const qs = useMemo(() => mathQuestions(seed, MATH_COUNT), [seed]);
  const [idx, setIdx] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [flash, setFlash] = useState<"ok" | "bad" | null>(null);
  const [pickedVal, setPickedVal] = useState<number | null>(null);
  const startRef = useRef(0);
  const answerTimer = useRef<number | null>(null);
  const q = qs[idx];
  const opts = useMemo(
    () => options(q.a, mulberry32(seed + idx * 0x9e3779b9)),
    [q, seed, idx],
  );

  useEffect(() => {
    startRef.current = Date.now();
    return () => {
      if (answerTimer.current !== null) window.clearTimeout(answerTimer.current);
    };
  }, []);

  const myResult = state.results[mySeat];
  const oppResult = state.results[1 - mySeat];
  const submitted = myResult !== null || state.done;
  const myProgress = myResult?.correct ?? correct;

  const pick = (v: number) => {
    if (submitted || flash) return;
    const ok = v === q.a;
    if (ok) setCorrect((c) => c + 1);
    navigator.vibrate?.(ok ? 12 : [30, 30, 30]);
    playSfx(ok ? "pickup" : "error");
    setPickedVal(v);
    setFlash(ok ? "ok" : "bad");
    answerTimer.current = window.setTimeout(() => {
      answerTimer.current = null;
      setFlash(null);
      setPickedVal(null);
      if (idx + 1 >= qs.length) {
        playSfx("win");
        onDone(correct + (ok ? 1 : 0), Date.now() - startRef.current);
      } else {
        setIdx(idx + 1);
      }
    }, 360);
  };

  return (
    <div className="w-full max-w-[540px]">
      <style>{MATH_CSS}</style>
      <div className="mb-3 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-black uppercase tracking-[.2em] text-amber-300">Đua toán</div>
          <div className="text-[12px] font-semibold text-foreground/45">Chạy thật nhanh, tính thật đúng!</div>
        </div>
        <span className="rounded-full border border-amber-200/20 bg-amber-300/10 px-3 py-1.5 text-[12px] font-extrabold text-amber-200">
          {submitted ? "Về đích" : `Câu ${idx + 1}/${qs.length}`}
        </span>
      </div>

      <div className="mb-4 space-y-4 rounded-3xl border border-white/10 bg-[#1c1828] p-4 shadow-[0_12px_30px_rgba(0,0,0,.22)]">
        <RaceTrack
          label="Bạn"
          value={myProgress}
          total={MATH_COUNT}
          tone="sky"
          hop={flash === "ok"}
          detail={`${myProgress}/${MATH_COUNT} câu đúng`}
        />
        <RaceTrack
          label="Bạn kia"
          value={oppResult?.correct ?? 0}
          total={MATH_COUNT}
          tone="rose"
          hop={false}
          detail={oppResult ? `${oppResult.correct}/${MATH_COUNT} · đã nộp` : "Đang làm bài…"}
        />
      </div>

      {submitted ? (
        <div className="flex flex-col items-center gap-3 rounded-[28px] border border-emerald-300/25 bg-gradient-to-b from-emerald-400/15 to-[#1b1827] p-7 text-center shadow-xl">
          <svg viewBox="0 0 64 64" className="h-16 w-16 text-amber-300 drop-shadow-[0_5px_8px_rgba(0,0,0,.35)]" aria-hidden="true">
            <path d="M15 57V9" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
            <path d="M18 11h32L40 25l10 14H18Z" fill="currentColor" stroke="#92400e" strokeWidth="2" strokeLinejoin="round" />
            <path d="M22 15h8v8h-8zm16 0h8v8h-8zm-8 8h8v8h-8zm-8 8h8v4h-8zm16 0h8v4h-8z" fill="#fff7ed" />
          </svg>
          <div className="text-xl font-black">Xong! Đúng {myResult?.correct ?? correct}/{MATH_COUNT}</div>
          {myResult ? <div className="text-[13px] font-bold text-emerald-300">Thời gian: {(myResult.ms / 1000).toFixed(1)} giây</div> : null}
          <div className="text-[13px] font-semibold text-foreground/50">
            {oppResult ? "Cả hai đã về đích — chờ kết quả!" : "Đang chờ bạn kia làm xong…"}
          </div>
        </div>
      ) : (
        <>
          <div
            className={cn(
              "mb-2 rounded-[28px] border-2 bg-[#211c30] p-5 transition-colors sm:p-6",
              flash === "ok"
                ? "math-card-ok border-emerald-400 bg-emerald-400/15"
                : flash === "bad"
                  ? "math-card-bad border-rose-400 bg-rose-400/15"
                  : "border-white/10",
            )}
          >
            <div className="flex items-center gap-3">
              <div className="flex-1 text-center text-4xl font-black tracking-wide sm:text-5xl">{q.q} = ?</div>
              <CountdownRing key={idx} />
            </div>
          </div>
          <div className="mb-3 text-center text-[10px] font-semibold text-foreground/35">Vòng 15 giây chỉ tạo nhịp, không trừ điểm.</div>
          <div className="grid grid-cols-2 gap-3">
            {opts.map((v) => (
              <button
                key={v}
                type="button"
                disabled={flash !== null}
                onClick={() => pick(v)}
                className={cn(
                  "flex h-16 items-center justify-center rounded-2xl border border-white/10 bg-[#292337] text-2xl font-extrabold shadow-[0_5px_0_#100d18] transition-all hover:-translate-y-0.5 hover:border-amber-200/35 hover:bg-[#342b47] active:translate-y-1 active:shadow-none disabled:cursor-default",
                  flash === "ok" && v === q.a && "pc-anim-pop border-emerald-300 bg-emerald-400/20 text-emerald-200",
                  flash === "bad" && v === pickedVal && "pc-anim-shake border-rose-300 bg-rose-400/20 text-rose-200",
                )}
              >
                {v}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
