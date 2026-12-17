"use client";

// EnrollFace — bước cuối đăng ký: tạo WebAuthn credential + wrap identity
// private key bằng PRF output → PUT /api/keys/backup + IndexedDB.
// Fallback "Dùng mật khẩu khoá" → PassphraseSheet mode="set" (thiết bị
// không hỗ trợ PRF). Identity pair lấy từ prop hoặc unlockStore (keygen vừa
// chạy trước đó trong register flow — private key còn extractable).

import { useState } from "react";
import { useUnlock } from "@/lib/hooks/use-unlock";
import { useUnlockStore } from "@/lib/stores/unlock";
import { PassphraseSheet } from "./PassphraseSheet";

export interface EnrollFaceProps {
  /** Pair vừa generate ở bước keygen. Nếu không truyền → đọc unlockStore. */
  identityKey?: CryptoKeyPair | null;
  deviceLabel?: string;
  /** Enroll xong (hoặc skip) → route tiếp (/chats). */
  onDone?: (result: { method: "webauthn_prf" | "passphrase" | "skipped" }) => void;
}

export function EnrollFace({
  identityKey: identityProp,
  deviceLabel,
  onDone,
}: EnrollFaceProps) {
  const { enrollBiometric, enrollPassphrase, failReason, error } = useUnlock();
  const storeIdentity = useUnlockStore((s) => s.identityKey);
  const identity = identityProp ?? storeIdentity;

  const [busy, setBusy] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [localErr, setLocalErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [reauthNeeded, setReauthNeeded] = useState(false);
  const [reauthPw, setReauthPw] = useState("");

  async function handleEnroll(accountPassword?: string) {
    if (busy) return;
    if (!identity?.privateKey) {
      setLocalErr("Chưa có khoá định danh — quay lại bước đăng ký");
      return;
    }
    setBusy(true);
    setLocalErr(null);
    const res = await enrollBiometric(identity, {
      deviceLabel,
      ...(accountPassword !== undefined ? { password: accountPassword } : {}),
    });
    setBusy(false);
    if (res.ok) {
      setDone(true);
      onDone?.({ method: "webauthn_prf" });
    } else if (res.reason === "no-prf" || res.reason === "not-supported") {
      setSheetOpen(true); // đề xuất passphrase path
    } else if (res.reason === "reauth-required") {
      // Enroll đứt giữa chừng có thể để lại identity/backup dù chưa có
      // credential — server gate cả 3 nguồn, không chỉ credentials.
      setReauthNeeded(true);
    }
    // cancelled/error → hiện error text
  }

  async function handlePassphraseSet(pw: string, accountPw?: string) {
    if (!identity?.privateKey) return { ok: false as const, reason: "error" as const };
    const res = await enrollPassphrase(
      identity,
      pw,
      accountPw !== undefined ? { password: accountPw } : {},
    );
    if (res.ok) {
      setDone(true);
      onDone?.({ method: "passphrase" });
    }
    return res;
  }

  return (
    <div className="flex flex-col items-center px-6 py-8 text-center">
      {/* Fingerprint badge */}
      <div className="relative mb-6">
        <div className="absolute -inset-4 rounded-full bg-accent/15 blur-2xl" />
        <div className="relative flex h-28 w-28 items-center justify-center rounded-[32px] border border-line bg-surface shadow-xl">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-14 w-14 text-accent"
            aria-hidden
          >
            <path d="M12 11a3 3 0 0 0-3 3c0 2.5-.5 4.5-1.5 6" />
            <path d="M12 11a3 3 0 0 1 3 3c0 3-.5 5-1.5 7" />
            <path d="M5.5 10a7 7 0 0 1 13 3.5" />
            <path d="M4.5 15.5c.3-1 .5-2 .5-3a7 7 0 0 1 .5-2.7" />
            <path d="M18.5 15c0 2-.5 4-1 5" />
            <path d="M8.8 6.2A9 9 0 0 0 4 12" />
            <path d="M20 12a9 9 0 0 0-2-4.6" />
          </svg>
        </div>
      </div>

      <h2 className="mb-2 text-2xl font-extrabold text-foreground">
        {done ? "Xong rồi! 🎉" : "Khoá bằng khuôn mặt/vân tay ✨"}
      </h2>
      <p className="mb-8 max-w-xs text-[15px] font-medium leading-relaxed text-foreground/60">
        {done
          ? "Khoá của bạn luôn an toàn trên thiết bị này 🔒"
          : "Khoá riêng tư được mã hoá bằng sinh trắc học — không ai, kể cả máy chủ, đọc được tin nhắn của bạn."}
      </p>

      {!done && (
        <div className="w-full max-w-xs space-y-3">
          <button
            type="button"
            onClick={() => void handleEnroll()}
            disabled={busy || !identity}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-accent px-6 py-4 text-base font-bold text-accent-ink shadow-lg transition-transform active:scale-95 disabled:opacity-60"
          >
            {busy ? "Đang thiết lập…" : "Bật Face ID / Touch ID"}
          </button>

          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            disabled={busy}
            className="min-h-[44px] w-full rounded-full px-5 py-2.5 text-[15px] font-semibold text-accent transition-colors hover:bg-surface-2 active:scale-95"
          >
            Bỏ qua, dùng mật khẩu khoá
          </button>

          {reauthNeeded ? (
            <form
              className="space-y-2 rounded-2xl border border-line bg-surface-2 p-4 text-left"
              onSubmit={(event) => {
                event.preventDefault();
                if (reauthPw) void handleEnroll(reauthPw);
              }}
            >
              <label
                htmlFor="enroll-reauth-password"
                className="text-[13px] font-semibold text-foreground/80"
              >
                Xác nhận mật khẩu để tiếp tục đăng ký khoá
              </label>
              <input
                id="enroll-reauth-password"
                type="password"
                value={reauthPw}
                onChange={(event) => setReauthPw(event.target.value)}
                autoComplete="current-password"
                className="min-h-[44px] w-full rounded-2xl border border-line bg-surface px-4 py-3 text-base text-foreground outline-none focus:border-accent"
              />
              <button
                type="submit"
                disabled={busy || !reauthPw}
                className="min-h-[44px] w-full rounded-full bg-accent px-5 py-2.5 text-sm font-bold text-accent-ink disabled:opacity-60"
              >
                {busy ? "Đang xác nhận…" : "Tiếp tục"}
              </button>
            </form>
          ) : null}

          {(localErr || error) && failReason !== "cancelled" && (
            <p className="rounded-2xl bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-red-400">
              {localErr ?? error}
            </p>
          )}
        </div>
      )}

      <PassphraseSheet
        open={sheetOpen}
        mode="set"
        onClose={() => setSheetOpen(false)}
        onSubmit={handlePassphraseSet}
      />
    </div>
  );
}
