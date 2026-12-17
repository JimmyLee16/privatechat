"use client";

// PassphraseSheet — bottom sheet fallback/backup cho WebAuthn PRF.
//  - mode="unlock": nhập passphrase → PBKDF2(passphrase, kdf_salt) → unwrap
//    identity key (chỉ khi backup wrap_method='passphrase').
//  - mode="set": đặt passphrase mới lúc enroll (thiết bị không có PRF) —
//    caller truyền onSubmit (thường là useUnlock().enrollPassphrase).
// LƯU Ý UX: "mật khẩu khoá" ≠ mật khẩu đăng nhập — label giải thích rõ.

import { useState } from "react";
import { useUnlock, type UnlockResult } from "@/lib/hooks/use-unlock";

export interface PassphraseSheetProps {
  open: boolean;
  onClose: () => void;
  mode?: "unlock" | "set";
  /**
   * mode="set": callback nhận passphrase đã confirm (vd. enrollPassphrase).
   * accountPw (optional) = mật khẩu ĐĂNG NHẬP — server yêu cầu re-auth
   * (H2: PUT backup cần ticket/password) → sheet tự prompt field riêng.
   * Trả {ok} hoặc boolean.
   */
  onSubmit?: (
    passphrase: string,
    accountPw?: string,
  ) => Promise<UnlockResult | boolean> | UnlockResult | boolean;
  /** Gọi sau khi submit thành công (mặc định: tự đóng sheet). */
  onSuccess?: () => void;
}

const MIN_LEN = 8;

export function PassphraseSheet({
  open,
  onClose,
  mode = "unlock",
  onSubmit,
  onSuccess,
}: PassphraseSheetProps) {
  const { unlockWithPassphrase } = useUnlock();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const [accountPw, setAccountPw] = useState("");
  const [needAccountPw, setNeedAccountPw] = useState(false);

  // Reset fields khi sheet vừa mở — render-phase adjustment (không dùng effect).
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setPw("");
      setPw2("");
      setErr(null);
      setShow(false);
      setAccountPw("");
      setNeedAccountPw(false);
    }
  }

  if (!open) return null;

  const isSet = mode === "set";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (pw.length < MIN_LEN) {
      setErr(`Mật khẩu khoá cần ít nhất ${MIN_LEN} ký tự`);
      return;
    }
    if (isSet && pw !== pw2) {
      setErr("Hai lần nhập không khớp");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const result: UnlockResult | boolean = isSet
        ? ((await onSubmit?.(pw, accountPw || undefined)) ?? false)
        : await unlockWithPassphrase(pw);
      const ok = typeof result === "boolean" ? result : result.ok;
      if (ok) {
        onSuccess?.();
        onClose();
      } else if (
        isSet &&
        typeof result === "object" &&
        !result.ok &&
        result.reason === "reauth-required"
      ) {
        // H2: server đòi password re-auth — hiện field mật khẩu đăng nhập,
        // giữ nguyên passphrase đã nhập để retry ngay.
        setNeedAccountPw(true);
      } else if (!isSet && typeof result === "object" && !result.ok) {
        setErr(
          result.reason === "bad-passphrase"
            ? "Mật khẩu khoá không đúng"
            : result.reason === "biometric-required"
              ? "Khoá này bọc bằng sinh trắc học — dùng Face ID"
              : result.reason === "no-backup"
                ? "Không tìm thấy bản sao khoá"
                : "Có lỗi xảy ra — thử lại",
        );
      } else {
        setErr("Có lỗi xảy ra — thử lại");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[60]">
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Đóng"
        onClick={onClose}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
      />
      {/* Sheet */}
      <div className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-md rounded-t-[28px] border-t border-line bg-surface p-6 pb-8 safe-bottom shadow-2xl">
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-foreground/20" />
        <h2 className="mb-1 text-xl font-bold text-foreground">
          {isSet ? "Đặt mật khẩu khoá" : "Mật khẩu khoá"}
        </h2>
        <p className="mb-5 text-sm font-medium text-foreground/60">
          {isSet
            ? "Mật khẩu này bọc khoá mã hoá — KHÁC mật khẩu đăng nhập. Quên sẽ không khôi phục được tin nhắn."
            : "Nhập mật khẩu khoá (không phải mật khẩu đăng nhập) để mở khoá tin nhắn."}
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="relative">
            <input
              type={show ? "text" : "password"}
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              placeholder="Mật khẩu khoá"
              autoFocus
              autoComplete="off"
              className="w-full rounded-2xl border border-line bg-surface-2 px-4 py-3.5 pr-12 text-base font-medium text-foreground outline-none focus:border-accent min-h-[44px]"
            />
            <button
              type="button"
              onClick={() => setShow((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-2 text-foreground/50 hover:text-foreground min-h-[44px] min-w-[44px]"
              aria-label={show ? "Ẩn" : "Hiện"}
            >
              {show ? "🙈" : "👁️"}
            </button>
          </div>

          {isSet && (
            <input
              type={show ? "text" : "password"}
              value={pw2}
              onChange={(e) => setPw2(e.target.value)}
              placeholder="Nhập lại"
              autoComplete="off"
              className="w-full rounded-2xl border border-line bg-surface-2 px-4 py-3.5 text-base font-medium text-foreground outline-none focus:border-accent min-h-[44px]"
            />
          )}

          {isSet && needAccountPw && (
            <div>
              <p className="mb-1.5 text-[12px] leading-snug font-semibold text-amber-300">
                Xác nhận mật khẩu đăng nhập để lưu bản sao khoá (khác mật
                khẩu khoá ở trên).
              </p>
              <input
                type={show ? "text" : "password"}
                value={accountPw}
                onChange={(e) => setAccountPw(e.target.value)}
                placeholder="Mật khẩu đăng nhập"
                autoComplete="current-password"
                className="w-full rounded-2xl border border-amber-400/40 bg-surface-2 px-4 py-3.5 text-base font-medium text-foreground outline-none focus:border-accent min-h-[44px]"
              />
            </div>
          )}

          {err && (
            <p className="rounded-2xl bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-red-400">
              {err}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center rounded-full bg-accent px-6 py-3.5 text-base font-bold text-accent-ink transition-transform active:scale-95 disabled:opacity-60 min-h-[44px]"
          >
            {busy ? "Đang xử lý…" : isSet ? "Tạo khoá mã hoá" : "Mở khoá"}
          </button>
        </form>
      </div>
    </div>
  );
}
