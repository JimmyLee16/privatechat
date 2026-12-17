"use client";
import { cn } from "@/lib/utils/cn";
import { useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";

const LEN = 6;

/** 6 ô nhập mã gia đình — auto-advance, backspace lùi, paste dán 1 lần */
export function FamilyCodeInput({
  onComplete,
  error,
}: {
  onComplete?: (code: string) => void;
  error?: string;
}) {
  const [digits, setDigits] = useState<string[]>(Array(LEN).fill(""));
  const [focusIdx, setFocusIdx] = useState(0);
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  const setDigit = (i: number, d: string) => {
    setDigits((prev) => {
      const next = [...prev];
      next[i] = d;
      return next;
    });
  };

  const commit = (next: string[]) => {
    if (next.every((d) => d !== "")) onComplete?.(next.join(""));
  };

  const handleChange = (i: number, v: string) => {
    const d = v.replace(/\D/g, "").slice(-1);
    setDigit(i, d);
    const next = digits.map((x, j) => (j === i ? d : x));
    if (d && i < LEN - 1) {
      refs.current[i + 1]?.focus();
    }
    commit(next);
  };

  const handleKey = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !digits[i] && i > 0) {
      refs.current[i - 1]?.focus();
      setDigit(i - 1, "");
    }
    if (e.key === "ArrowLeft" && i > 0) refs.current[i - 1]?.focus();
    if (e.key === "ArrowRight" && i < LEN - 1) refs.current[i + 1]?.focus();
  };

  const handlePaste = (e: ClipboardEvent) => {
    e.preventDefault();
    const text = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, LEN);
    if (!text) return;
    const next = Array(LEN).fill("");
    text.split("").forEach((d, i) => (next[i] = d));
    setDigits(next);
    const last = Math.min(text.length, LEN - 1);
    refs.current[text.length >= LEN ? LEN - 1 : last]?.focus();
    commit(next);
  };

  return (
    <div>
      <div
        className="mx-auto grid max-w-sm grid-cols-6 gap-2 sm:gap-2.5"
        role="group"
        aria-label="Nhập 6 chữ số mã gia đình"
      >
        {digits.map((d, i) => {
          const filled = d !== "";
          const active = i === focusIdx || (!filled && i === digits.findIndex((x) => x === ""));
          return (
            <input
              key={i}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={1}
              value={d}
              aria-label={`Số thứ ${i + 1}`}
              onChange={(e) => handleChange(i, e.target.value)}
              onKeyDown={(e) => handleKey(i, e)}
              onPaste={handlePaste}
              onFocus={() => setFocusIdx(i)}
              className={cn(
                "flex aspect-square w-full items-center justify-center rounded-2xl text-center text-2xl font-extrabold shadow-md transition-all duration-200 outline-none",
                "caret-transparent select-none",
                filled
                  ? "border-2 border-accent/50 bg-surface-2 text-accent"
                  : active
                    ? "scale-105 border-2 border-accent bg-accent/10 text-foreground shadow-[0_0_16px_rgba(125,211,252,0.25)]"
                    : "border border-line bg-surface-2/60 text-foreground/30",
              )}
            />
          );
        })}
      </div>
      {error ? (
        <p className="mt-3 text-center text-[12px] font-semibold text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
