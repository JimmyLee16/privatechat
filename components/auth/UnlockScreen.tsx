"use client";

// UnlockScreen — full-screen gate khi session có nhưng identity key chưa unwrap
// (mount trong (app)/layout khi !unlockStore.isUnlocked).
// Flow: auto-prompt Face ID 1 lần (design ref unlock.html) → PRF unwrap →
// unlockStore. Fallback "Dùng mật khẩu khoá" → PassphraseSheet (chỉ hiệu lực
// khi backup wrap_method='passphrase' — hook trả 'passphrase-required').

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useUnlock } from "@/lib/hooks/use-unlock";
import { createClient } from "@/lib/supabase/client";
import { unsubscribeFromPush } from "@/lib/push/subscribe";
import { showToast } from "@/lib/push/toast";
import { PassphraseSheet } from "./PassphraseSheet";
import { RecoverySheet } from "./RecoverySheet";
import { Avatar } from "@/components/ui/Avatar";
import { Icon } from "@/components/ui/Icon";
import { Spinner } from "@/components/ui/Spinner";

export interface UnlockScreenProps {
  displayName?: string;
  avatarEmoji?: string;
  avatarPath?: string | null;
  /** Gọi khi unlock xong (vd. layout ẩn overlay). */
  onUnlocked?: () => void;
  /** Auto mở prompt sinh trắc học khi mount — mặc định true theo wireframe. */
  autoPrompt?: boolean;
}

export function UnlockScreen({
  displayName,
  avatarEmoji,
  avatarPath,
  onUnlocked,
  autoPrompt = true,
}: UnlockScreenProps) {
  const {
    phase,
    isUnlocked,
    failReason,
    error,
    unlockWithBiometric,
    lock,
  } = useUnlock();
  const router = useRouter();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const tried = useRef(false);

  // Auto-prompt 1 lần — WebAuthnAbortService trong lib lo chống double-call.
  useEffect(() => {
    if (!autoPrompt || tried.current || isUnlocked) return;
    tried.current = true;
    void unlockWithBiometric();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPrompt, isUnlocked]);

  // Backup là passphrase-wrap → mở sheet tự động (render-phase adjustment).
  const [seenReason, setSeenReason] = useState(failReason);
  if (failReason !== seenReason) {
    setSeenReason(failReason);
    if (failReason === "passphrase-required") setSheetOpen(true);
  }

  useEffect(() => {
    if (isUnlocked) onUnlocked?.();
  }, [isUnlocked, onUnlocked]);

  if (isUnlocked) return null;

  const busy = phase === "asserting" || phase === "unwrapping";

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background text-foreground">
      {/* Header badge — E2E indicator */}
      <header className="flex justify-center pt-6">
        <div className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/80 px-3.5 py-1.5 backdrop-blur-md">
          <Icon name="lock" size={16} className="text-accent" />
          <span className="text-xs font-bold text-accent">
            Tin nhắn được mã hoá đầu-cuối
          </span>
        </div>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        {/* Avatar/lock badge */}
        <div className="relative mb-7">
          <div className="absolute -inset-3 rounded-[36px] bg-accent/20 blur-xl" />
          <div className="relative flex h-32 w-32 items-center justify-center rounded-[32px] border border-line bg-surface shadow-2xl">
            {avatarEmoji || avatarPath ? (
              <Avatar emoji={avatarEmoji ?? "🙂"} path={avatarPath} size={96} />
            ) : (
              <div className="flex h-24 w-24 items-center justify-center rounded-[26px] bg-gradient-to-tr from-accent to-accent-soft shadow-lg">
                <Icon name="lock" size={48} className="text-accent-ink" />
              </div>
            )}
          </div>
        </div>

        <h1 className="mb-2 text-3xl font-extrabold tracking-tight">
          Chào{displayName ? `, ${displayName}` : ""}{" "}
          <span aria-hidden>👋</span>
        </h1>
        <p className="mb-8 max-w-xs text-[15px] font-medium text-foreground/60">
          Xác thực sinh trắc học để mở khoá tin nhắn của bạn
        </p>

        <div className="w-full max-w-xs space-y-3">
          <button
            type="button"
            onClick={() => void unlockWithBiometric()}
            disabled={busy}
            className="flex w-full items-center justify-center gap-2.5 rounded-full bg-accent px-6 py-4 text-base font-bold text-accent-ink shadow-lg transition-transform active:scale-95 disabled:opacity-60 min-h-[44px]"
          >
            {busy ? (
              <Spinner size={22} />
            ) : (
              <Icon name="fingerprint" size={24} />
            )}
            {phase === "asserting"
              ? "Đang xác thực…"
              : phase === "unwrapping"
                ? "Đang mở khoá…"
                : "Mở khoá bằng Face ID"}
          </button>

          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="w-full rounded-full px-5 py-2.5 text-[15px] font-semibold text-accent transition-colors hover:bg-surface-2 active:scale-95 min-h-[44px]"
          >
            Dùng mật khẩu khoá?
          </button>

          <button
            type="button"
            onClick={() => setRecoveryOpen(true)}
            className="w-full rounded-full px-5 py-2 text-[13px] font-semibold text-foreground/45 transition-colors hover:bg-surface-2 hover:text-foreground/70 min-h-[44px]"
          >
            Tôi không mở được khoá
          </button>

          {error && failReason !== "cancelled" && (
            <p className="rounded-2xl bg-surface-2 px-4 py-2.5 text-sm font-medium text-red-400">
              {failReason === "no-prf"
                ? "Thiết bị này không hỗ trợ khoá sinh trắc học (PRF)"
                : failReason === "no-backup"
                  ? "Chưa có bản sao khoá — đăng ký thiết bị trước"
                  : failReason === "biometric-required"
                    ? "Khoá đang bọc bằng sinh trắc học — dùng Face ID"
                    : failReason === "key-mismatch"
                      ? "Phát hiện khoá không nhất quán — liên hệ hỗ trợ"
                      : error}
            </p>
          )}
        </div>
      </main>

      <footer className="flex flex-col items-center gap-3 pb-6 safe-bottom">
        <button
          type="button"
          onClick={async () => {
            const pushResult = await unsubscribeFromPush();
            lock();
            let signOutOk = true;
            try {
              await createClient().auth.signOut();
            } catch {
              signOutOk = false;
            }
            router.push("/login");
            if (!pushResult.ok || !signOutOk) {
              showToast(
                "Đã khoá phiên trên thiết bị. Máy chủ chưa xác nhận hết đăng ký push/phiên do mất mạng — kiểm tra lại khi online.",
              );
            }
          }}
          className="rounded-full px-5 py-2.5 text-[13px] font-semibold text-foreground/55 transition-colors hover:bg-surface-2 hover:text-foreground min-h-[44px]"
        >
          Không phải bạn? <span className="text-accent">Đăng xuất</span>
        </button>
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground/50">
          <Icon name="shield-check" size={16} className="text-accent/80" />
          <span>Bảo mật AES-256 · WebAuthn PRF</span>
        </div>
      </footer>

      <PassphraseSheet
        open={sheetOpen}
        mode="unlock"
        onClose={() => setSheetOpen(false)}
      />
      <RecoverySheet
        open={recoveryOpen}
        onClose={() => setRecoveryOpen(false)}
      />
    </div>
  );
}
