"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Card } from "./_shared";
import { Icon } from "@/components/ui/Icon";

// RecoveryCodeCard — mã khôi phục TOTP 6 số tự đổi mỗi 90s.
// Ba mẹ mở /family → đọc mã cho con khi con "không mở được khoá".
// Mã = HMAC(secret, floor(t/90)) tính phía server — secret không rời server;
// countdown là client-side timer, hết vòng → refetch.
export function RecoveryCodeCard() {
  const [code, setCode] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchCode = useCallback(async () => {
    try {
      const res = await fetch("/api/family/recovery-code");
      const d = (await res.json().catch(() => ({}))) as {
        code?: string;
        seconds_left?: number;
      };
      if (!res.ok || !d.code) {
        setErr("Chưa lấy được mã — thử lại");
        return;
      }
      setCode(d.code);
      setLeft(d.seconds_left ?? 0);
      setErr(null);
    } catch {
      setErr("Không kết nối được");
    }
  }, []);

  useEffect(() => {
    const t0 = setTimeout(() => void fetchCode(), 0);
    timer.current = setInterval(() => {
      setLeft((s) => {
        if (s <= 1) {
          void fetchCode(); // hết step → lấy mã mới
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => {
      clearTimeout(t0);
      if (timer.current) clearInterval(timer.current);
    };
  }, [fetchCode]);

  const digits = (code ?? "------").split("").slice(0, 6);
  const pct = left / 90;

  return (
    <Card className="p-5 space-y-4 relative overflow-hidden">
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold text-foreground">
          Mã khôi phục — đổi liên tục
        </p>
        {/* Vòng countdown */}
        <span
          className="relative flex h-9 w-9 items-center justify-center rounded-full text-[10px] font-bold text-accent"
          style={{
            background: `conic-gradient(var(--color-accent) ${pct * 360}deg, var(--color-surface-2) 0deg)`,
          }}
          aria-label={`Còn ${left} giây`}
        >
          <span className="absolute inset-1 rounded-full bg-surface flex items-center justify-center">
            {left}
          </span>
        </span>
      </div>

      <div className="grid grid-cols-6 gap-2" role="status" aria-live="polite">
        {digits.map((d, i) => (
          <span
            key={i}
            className={`h-14 rounded-2xl border flex items-center justify-center text-2xl font-mono font-extrabold shadow-inner transition-colors
              ${code ? "bg-accent/10 border-accent/40 text-accent" : "bg-surface-2 border-line text-foreground/30"}`}
          >
            {d}
          </span>
        ))}
      </div>

      <p className="text-xs text-foreground/50 px-1 flex items-center gap-1">
        <Icon name="info" size={15} />
        {err ??
          "Khi con không mở được khoá, đọc mã này cho con — mã tự đổi sau 90 giây"}
      </p>
    </Card>
  );
}
