"use client";

import { reducedMotion } from "@/lib/games/canvas";
import { useCallback, useEffect, useRef, useState } from "react";

export interface LevelBannerProps {
  level: number;
  title?: string;
  show: boolean;
  onDone?: () => void;
}

/** Overlay MÀN tự đóng sau ~1.2s; chạm bất kỳ đâu để bỏ qua. */
export default function LevelBanner({
  level,
  title,
  show,
  onDone,
}: LevelBannerProps) {
  const [entered, setEntered] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const doneRef = useRef(false);
  const onDoneRef = useRef(onDone);

  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  const dismiss = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    setDismissed(true);
    onDoneRef.current?.();
  }, []);

  useEffect(() => {
    if (!show) {
      // Đưa state về frame nền để lần show sau vẫn có entrance animation.
      const resetFrame = requestAnimationFrame(() => setEntered(false));
      return () => cancelAnimationFrame(resetFrame);
    }

    doneRef.current = false;
    let enterFrame = 0;
    const resetFrame = requestAnimationFrame(() => {
      setDismissed(false);
      setEntered(false);
      enterFrame = requestAnimationFrame(() => setEntered(true));
    });
    const timer = window.setTimeout(dismiss, 1200);
    return () => {
      cancelAnimationFrame(resetFrame);
      if (enterFrame) cancelAnimationFrame(enterFrame);
      window.clearTimeout(timer);
    };
  }, [show, dismiss]);

  if (!show || dismissed) return null;
  const motionReduced = reducedMotion();

  return (
    <button
      type="button"
      aria-label={`Màn ${level}. Chạm để tiếp tục`}
      onClick={dismiss}
      className={`fixed inset-0 z-[70] flex min-h-[44px] items-center justify-center bg-[#14121C]/80 px-6 text-center text-white backdrop-blur-sm transition-opacity duration-200 ${
        entered ? "opacity-100" : "opacity-0"
      }`}
    >
      <span
        className={`block ${
          motionReduced
            ? "transition-opacity duration-150"
            : "transition-[opacity,transform] duration-300 ease-out"
        } ${
          entered
            ? "scale-100 opacity-100"
            : motionReduced
              ? "opacity-0"
              : "scale-75 opacity-0"
        }`}
      >
        <span className="block text-4xl font-extrabold tracking-wide">
          MÀN {level}
        </span>
        {title ? (
          <span className="mt-3 block text-2xl font-semibold text-white/90">
            {title}
          </span>
        ) : null}
      </span>
    </button>
  );
}
