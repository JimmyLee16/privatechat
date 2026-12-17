"use client";
// MancalaBoard — ô ăn quan 2P. Input và onMove(pit, dir) giữ nguyên; lớp gỗ,
// pebble, rải/bay quân và âm thanh đều là presentation-only.

import { cn } from "@/lib/utils/cn";
import { playSfx } from "@/components/games/fx";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MancalaState } from "@/lib/games/engines/mancala";
import {
  MancalaCaptureOverlay,
  MancalaSowOverlay,
  type MancalaCaptureTrigger,
  type SowTrigger,
} from "./MancalaSowOverlay";

const PEBBLES = [
  "radial-gradient(circle at 30% 24%,#fff7d6 0 12%,#fbbf24 35%,#92400e 100%)",
  "radial-gradient(circle at 30% 24%,#ffe4e6 0 12%,#fb7185 35%,#9f1239 100%)",
  "radial-gradient(circle at 30% 24%,#cffafe 0 12%,#22d3ee 35%,#155e75 100%)",
  "radial-gradient(circle at 30% 24%,#ede9fe 0 12%,#a78bfa 35%,#5b21b6 100%)",
] as const;
const PEBBLE_SIZE = [0.86, 1, 1.12] as const;

function Pit({
  count,
  hasQuan,
  mine,
  selected,
  canPlay,
  onTap,
  big,
  regRef,
}: {
  count: number;
  hasQuan?: boolean;
  mine?: boolean;
  selected?: boolean;
  canPlay?: boolean;
  onTap?: () => void;
  big?: boolean;
  regRef?: (el: HTMLButtonElement | null) => void;
}) {
  const visible = Math.min(count, big ? 10 : 7);
  return (
    <button
      ref={regRef}
      type="button"
      disabled={!canPlay}
      onClick={onTap}
      aria-label={big ? `Ô quan, ${count} dân${hasQuan ? ", còn quan" : ""}` : `Ô ${count} quân`}
      className={cn(
        "relative flex flex-col items-center justify-center gap-1 rounded-[48%] border transition-all select-none",
        big ? "h-28 w-16 sm:h-32 sm:w-20" : "aspect-square min-h-11 w-full",
        selected
          ? "border-amber-300 bg-amber-300/20 ring-4 ring-amber-300/30"
          : mine && count > 0 && canPlay
            ? "border-amber-300/70 bg-[#3b2118] hover:border-amber-200 active:scale-95"
            : "border-[#8a5a36]/45 bg-[#25130f]",
      )}
      style={{
        boxShadow: selected
          ? "inset 0 7px 15px rgba(0,0,0,.7),0 0 18px rgba(251,191,36,.25)"
          : "inset 0 8px 16px rgba(0,0,0,.78),inset 0 -2px 3px rgba(255,211,145,.09),0 1px 0 rgba(255,222,173,.12)",
      }}
    >
      {hasQuan ? (
        <span className="absolute top-1.5 text-lg leading-none drop-shadow-[0_0_7px_#fbbf24]">👑</span>
      ) : null}
      {visible > 0 ? (
        <span className={cn("flex max-w-[82%] flex-wrap items-center justify-center gap-[3px]", hasQuan && "mt-4")}>
          {Array.from({ length: visible }, (_, d) => {
            const base = big ? 6 : 5;
            const size = base * PEBBLE_SIZE[(d + count) % PEBBLE_SIZE.length]!;
            return (
              <span
                key={d}
                className="shrink-0 rounded-full shadow-[0_1px_2px_rgba(0,0,0,.55)]"
                style={{
                  width: size,
                  height: size * 0.9,
                  background: PEBBLES[(d + count) % PEBBLES.length],
                }}
              />
            );
          })}
        </span>
      ) : null}
      <span
        className={cn(
          "font-black leading-none text-amber-50 tabular-nums [text-shadow:0_2px_3px_#000]",
          big ? "text-2xl" : "text-base sm:text-lg",
          count === 0 && !hasQuan && "text-amber-100/25",
          hasQuan && "mt-auto mb-1 text-sm",
        )}
      >
        {count > 0 ? count : hasQuan ? "" : "0"}
      </span>
    </button>
  );
}

interface CaptureEvent {
  key: string;
  seat: number;
  sources: number[];
  count: number;
}

export function MancalaBoard({
  state,
  mySeat,
  canPlay,
  onMove,
}: {
  state: MancalaState;
  mySeat: number;
  canPlay: boolean;
  onMove: (pit: number, dir: 1 | -1) => void;
}) {
  const [sel, setSel] = useState<number | null>(null);
  const [sow, setSow] = useState<SowTrigger | null>(null);
  const [captureFx, setCaptureFx] = useState<MancalaCaptureTrigger | null>(null);
  const boardWrapRef = useRef<HTMLDivElement>(null);
  const pitRefs = useRef(new Map<number, HTMLButtonElement>());
  const storeRefs = useRef(new Map<number, HTMLDivElement>());
  const registerPit = useCallback(
    (i: number) => (el: HTMLButtonElement | null) => {
      if (el) pitRefs.current.set(i, el);
      else pitRefs.current.delete(i);
    },
    [],
  );
  const registerStore = useCallback(
    (seat: number) => (el: HTMLDivElement | null) => {
      if (el) storeRefs.current.set(seat, el);
      else storeRefs.current.delete(seat);
    },
    [],
  );

  const beginSow = (pit: number, dir: 1 | -1) => {
    const wrap = boardWrapRef.current;
    const count = state.stones[pit];
    if (!wrap || count <= 0) return;
    const base = wrap.getBoundingClientRect();
    const pitRects = new Map<number, DOMRect>();
    pitRefs.current.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      pitRects.set(i, new DOMRect(r.left - base.left, r.top - base.top, r.width, r.height));
    });
    setSow({ pit, dir, count, pitRects });
  };

  // Snapshot state thuần để nhận biết capture (kể cả nước remote). Event chỉ
  // chứa pit/seat/count; toạ độ DOM được đo trong rAF ở effect phía dưới.
  const [prevState, setPrevState] = useState(state);
  const [captureEvent, setCaptureEvent] = useState<CaptureEvent | null>(null);
  if (prevState !== state) {
    let next: CaptureEvent | null = null;
    for (const seat of [0, 1]) {
      const delta = state.captured[seat] - prevState.captured[seat];
      if (delta <= 0 || (next && delta <= next.count)) continue;
      const sources = prevState.stones.flatMap((stones, pit) => {
        const had = stones > 0 || prevState.quans.includes(pit);
        const emptied = state.stones[pit] === 0 && !state.quans.includes(pit);
        return had && emptied ? [pit] : [];
      });
      next = {
        key: `${state.captured.join(".")}:${state.turn}:${state.stones.join(",")}:${seat}`,
        seat,
        sources,
        count: delta,
      };
    }
    setCaptureEvent(next);
    setPrevState(state);
  }

  useEffect(() => {
    if (!captureEvent) return;
    playSfx("pickup");
    const raf = requestAnimationFrame(() => {
      const wrap = boardWrapRef.current;
      const store = storeRefs.current.get(captureEvent.seat);
      if (!wrap || !store) return;
      const base = wrap.getBoundingClientRect();
      const targetRect = store.getBoundingClientRect();
      const sources = captureEvent.sources.flatMap((pit) => {
        const el = pitRefs.current.get(pit);
        if (!el) return [];
        const r = el.getBoundingClientRect();
        return [{ x: r.left - base.left + r.width / 2, y: r.top - base.top + r.height / 2 }];
      });
      if (sources.length === 0) sources.push({ x: base.width / 2, y: base.height / 2 });
      setCaptureFx({
        key: captureEvent.key,
        sources,
        target: {
          x: targetRect.left - base.left + targetRect.width / 2,
          y: targetRect.top - base.top + targetRect.height / 2,
        },
        count: captureEvent.count,
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [captureEvent]);

  const winHandled = useRef(state.done);
  useEffect(() => {
    if (!state.done) {
      winHandled.current = false;
      return;
    }
    if (!winHandled.current) {
      playSfx("win");
      winHandled.current = true;
    }
  }, [state.done]);

  const quans = new Set(state.quans);
  const bottom = [0, 1, 2, 3, 4];
  const top = [10, 9, 8, 7, 6];
  const myPits = mySeat === 0 ? bottom : top;
  const dirLabels: [{ d: 1 | -1; label: string }, { d: 1 | -1; label: string }] =
    mySeat === 0
      ? [{ d: -1, label: "◀ Trái" }, { d: 1, label: "Phải ▶" }]
      : [{ d: 1, label: "◀ Trái" }, { d: -1, label: "Phải ▶" }];

  return (
    <div className="mx-auto w-full max-w-[560px]">
      <div ref={boardWrapRef} className="relative">
        <div className="mb-3 flex items-stretch justify-center gap-3">
          {[0, 1].map((s) => (
            <div
              key={s}
              ref={registerStore(s)}
              className={cn(
                "flex min-w-32 items-center justify-between gap-3 rounded-2xl border px-4 py-2 shadow-lg",
                s === mySeat
                  ? "border-cyan-300/30 bg-cyan-500/10 text-cyan-200"
                  : "border-rose-300/25 bg-rose-500/10 text-rose-200",
              )}
            >
              <span className="text-[12px] font-extrabold">{s === mySeat ? "KHO CỦA BẠN" : "KHO BẠN KIA"}</span>
              <span className="text-2xl font-black tabular-nums">{state.captured[s]}</span>
            </div>
          ))}
        </div>

        <div className="overflow-x-auto pb-1">
        <div
          className="min-w-[470px] rounded-[30px] border border-[#a4774b]/35 p-3 shadow-[0_20px_45px_rgba(0,0,0,.42),inset_0_1px_0_rgba(255,230,190,.16)]"
          style={{
            background:
              "repeating-linear-gradient(7deg,rgba(255,222,170,.025) 0 2px,transparent 2px 9px),linear-gradient(145deg,#603923 0%,#3c2118 42%,#291510 100%)",
          }}
        >
          <div className="flex items-stretch gap-2">
            <Pit big count={state.stones[11]} hasQuan={quans.has(11)} regRef={registerPit(11)} />
            <div className="grid flex-1 grid-cols-5 gap-2">
              {top.map((i) => <Pit key={i} count={state.stones[i]} regRef={registerPit(i)} />)}
            </div>
            <div className="w-16" />
          </div>
          <div className="mx-auto my-3 h-px w-[88%] bg-gradient-to-r from-transparent via-amber-200/20 to-transparent" />
          <div className="flex items-stretch gap-2">
            <div className="w-16" />
            <div className="grid flex-1 grid-cols-5 gap-2">
              {bottom.map((i) => (
                <Pit
                  key={i}
                  count={state.stones[i]}
                  mine={myPits.includes(i)}
                  selected={sel === i}
                  canPlay={canPlay && myPits.includes(i) && state.stones[i] > 0}
                  onTap={() => setSel(sel === i ? null : i)}
                  regRef={registerPit(i)}
                />
              ))}
            </div>
            <Pit big count={state.stones[5]} hasQuan={quans.has(5)} regRef={registerPit(5)} />
          </div>
        </div>
        </div>

        <MancalaSowOverlay trigger={sow} onDone={() => setSow(null)} />
        <MancalaCaptureOverlay trigger={captureFx} onDone={() => setCaptureFx(null)} />
      </div>

      {sel !== null && canPlay ? (
        <div className="mt-4 flex animate-fade-in items-center justify-center gap-3">
          {dirLabels.map(({ d, label }) => (
            <button
              key={d}
              type="button"
              onClick={() => {
                beginSow(sel, d);
                onMove(sel, d);
                setSel(null);
              }}
              className="flex h-12 min-w-28 items-center justify-center rounded-full border border-amber-200/30 bg-gradient-to-b from-amber-500 to-amber-700 px-6 text-[15px] font-extrabold text-white shadow-lg shadow-amber-950/35 transition-all hover:brightness-110 active:scale-95"
            >
              {label}
            </button>
          ))}
        </div>
      ) : canPlay ? (
        <p className="mt-4 text-center text-[12px] font-semibold text-amber-100/50">
          Chọn 1 ô có quân để rải 🥜
        </p>
      ) : null}
    </div>
  );
}
