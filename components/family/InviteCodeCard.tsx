"use client";

import { useState } from "react";
import { Card } from "./_shared";
import { Icon } from "@/components/ui/Icon";

// InviteCodeCard — mã gia đình 8 chữ số lớn + copy + Đổi mã (POST /invite/rotate)
// + hiển thị TTL. Nằm trong /family.
export function InviteCodeCard({
  code,
  expiresAt,
  rotating,
  onRotate,
}: {
  code: string | null;
  expiresAt: string | null;
  rotating?: boolean;
  /** rotate → trả code mới (hook lo API + refresh) */
  onRotate: () => Promise<{ code: string; expires_at: string } | void> | void;
}) {
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const expired = expiresAt ? new Date(expiresAt) < new Date() : true;
  const digits = (code ?? "--------").padEnd(8, "–").slice(0, 8).split("");

  const copy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setErr("Không copy được — ghi tay giúp bé nhé");
    }
  };

  const rotate = async () => {
    setErr(null);
    try {
      await onRotate();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Không đổi được mã");
    }
  };

  const share = async () => {
    if (!code) return;
    const text = `Mã gia đình PrivateChat của mình: ${code}`;
    try {
      if (navigator.share) {
        await navigator.share({ text });
      } else {
        await copy();
      }
    } catch {
      /* user cancel */
    }
  };

  return (
    <Card className="p-5 space-y-4 relative overflow-hidden">
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold text-foreground">
          Mã kết nối an toàn cho thiết bị của con
        </p>
        <Icon name="smartphone" size={20} className="text-foreground/50" />
      </div>

      {/* 8 digit boxes */}
      <button
        type="button"
        onClick={copy}
        className="grid grid-cols-8 gap-1.5 pt-1 pb-1 w-full"
        aria-label="Sao chép mã gia đình"
      >
        {digits.map((d, i) => (
          <span
            key={i}
            className={`h-12 rounded-xl bg-surface-2 border border-dashed flex items-center justify-center text-xl font-mono font-extrabold shadow-inner transition-colors
              ${code && !expired ? "border-accent/40 text-accent" : "border-line text-foreground/30"}`}
          >
            {d}
          </span>
        ))}
      </button>
      <p className="text-[11px] text-foreground/45 px-1 leading-relaxed">
        Mã tự động đổi sau mỗi lần có người gia nhập — chỉ dùng 1 lần
      </p>

      {/* Info row */}
      <div className="flex items-center justify-between text-xs text-foreground/50 px-1">
        <span className="flex items-center gap-1">
          <Icon name="info" size={15} />
          {copied ? "Đã copy!" : "Nhập mã khi cài app cho bé"}
        </span>
        <span className="text-accent font-semibold">
          {!code
            ? "Chưa có mã — bấm Đổi mã"
            : expired
              ? "Đã hết hạn"
              : `Hết hạn ${new Date(expiresAt!).toLocaleString("vi-VN", {
                  hour: "2-digit",
                  minute: "2-digit",
                  day: "numeric",
                  month: "numeric",
                })}`}
        </span>
      </div>
      {err && <p className="text-xs text-rose-500 px-1">{err}</p>}

      {/* Actions */}
      <div className="flex items-center gap-2.5 pt-2 border-t border-line">
        <button
          type="button"
          onClick={() => void rotate()}
          disabled={rotating}
          className="flex-1 min-h-[44px] bg-surface-2 hover:bg-surface-2/70 text-foreground text-sm font-medium py-2.5 rounded-full transition-all duration-150 active:scale-95 flex items-center justify-center gap-1.5 border border-line disabled:opacity-50"
        >
          <Icon name="refresh-cw" size={16} />
          {rotating ? "Đang đổi…" : "Đổi mã"}
        </button>
        <button
          type="button"
          onClick={() => void share()}
          disabled={!code || expired}
          className="flex-1 min-h-[44px] bg-accent/15 hover:bg-accent/25 text-accent text-sm font-bold py-2.5 rounded-full transition-all duration-150 active:scale-95 flex items-center justify-center gap-1.5 border border-accent/30 disabled:opacity-50"
        >
          <Icon name="share" size={16} />
          Chia sẻ
        </button>
      </div>
    </Card>
  );
}
