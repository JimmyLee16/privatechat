"use client";
// Keyboard handling cho composer (plan §2.6):
// - Chrome/Android: interactive-widget=resizes-content tự co viewport → 0.
// - iOS Safari: visualViewport co nhưng layout không → delta > 0 → đẩy composer lên.
import { useEffect, useState } from "react";

/** @returns chiều cao (px) bàn phím che lấp phía dưới viewport */
export function useKeyboard(): number {
  const [kb, setKb] = useState(0);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;

    const update = () => {
      const covered = Math.max(
        0,
        window.innerHeight - vv.height - vv.offsetTop,
      );
      // < 120px coi như gesture bar/rounding, không phải keyboard
      setKb(covered > 120 ? covered : 0);
    };

    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);

  return kb;
}
