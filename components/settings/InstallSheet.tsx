"use client";

// InstallSheet — trạng thái cài PWA + hướng dẫn theo nền tảng:
//   - đã standalone → panel "Đã cài đặt"
//   - có beforeinstallprompt defer (Chromium) → nút "Cài đặt" gọi prompt()
//   - iOS Safari (không có BIP) → guide Share → "Thêm vào Màn hình chính"
//   - còn lại → hướng dẫn menu trình duyệt.
// Module scope capture beforeinstallprompt NGAY khi bundle load — event chỉ bắn
// 1 lần rất sớm, chờ user mở sheet mới listen thì thường đã lỡ mất.

import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Sheet } from "@/components/ui/Sheet";
import { showToast } from "@/lib/push/toast";
import { isIOS, isStandalone } from "@/lib/push/subscribe";
import { useState, useSyncExternalStore, type ReactNode } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const deferredSubs = new Set<() => void>();
const emitDeferred = () => deferredSubs.forEach((l) => l());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // chặn mini-infobar — app tự lo UX (banner + sheet này)
    deferredPrompt = e as BeforeInstallPromptEvent;
    emitDeferred();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    emitDeferred();
  });
}

/** Event beforeinstallprompt đã capture (null = browser chưa/không offer). */
export function useDeferredInstallPrompt(): BeforeInstallPromptEvent | null {
  return useSyncExternalStore(
    (cb) => {
      deferredSubs.add(cb);
      return () => {
        deferredSubs.delete(cb);
      };
    },
    () => deferredPrompt,
    () => null,
  );
}

/** App đang chạy standalone (đã cài) — reactive qua appinstalled + media change. */
export function useStandalone(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia("(display-mode: standalone)");
      mq.addEventListener("change", cb);
      window.addEventListener("appinstalled", cb);
      return () => {
        mq.removeEventListener("change", cb);
        window.removeEventListener("appinstalled", cb);
      };
    },
    isStandalone,
    () => false,
  );
}

function StepRow({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/15 text-[13px] font-extrabold text-accent">
        {n}
      </span>
      <p className="pt-0.5 text-[13px] leading-relaxed font-medium text-foreground/70">
        {children}
      </p>
    </li>
  );
}

export function InstallSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const deferred = useDeferredInstallPrompt();
  const standalone = useStandalone();
  const [busy, setBusy] = useState(false);
  const ios = isIOS();

  const install = async () => {
    const evt = deferred;
    if (!evt || busy) return;
    setBusy(true);
    try {
      await evt.prompt();
      const choice = await evt.userChoice.catch(() => null);
      deferredPrompt = null; // event 1-shot — không prompt lại được
      emitDeferred();
      if (choice?.outcome === "accepted") {
        showToast("Đã cài PrivateChat 🎉");
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Cài app lên thiết bị">
      {standalone ? (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-emerald-500/15 text-emerald-500">
            <Icon name="check" size={30} />
          </div>
          <p className="text-[15px] font-extrabold">Đã cài đặt rồi 🎉</p>
          <p className="max-w-xs text-[13px] leading-relaxed font-medium text-foreground/55">
            PrivateChat đang chạy như app thật trên màn hình chính — mở nhanh và
            nhận thông báo đầy đủ.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4 pb-2">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-teal-400/25 bg-teal-400/10 text-teal-500">
              <Icon name="smartphone" size={22} />
            </div>
            <p className="text-[13px] leading-relaxed font-medium text-foreground/60">
              Cài app để mở nhanh như app thật — và bật được thông báo đẩy trên
              iPhone 🔔
            </p>
          </div>

          {deferred ? (
            <>
              <p className="px-1 text-[13px] font-medium text-foreground/55">
                Thiết bị này hỗ trợ cài nhanh — chỉ một chạm:
              </p>
              <Button
                size="lg"
                full
                loading={busy}
                icon={<Icon name="download" size={18} />}
                onClick={() => void install()}
              >
                Cài đặt ngay
              </Button>
            </>
          ) : ios ? (
            <ol className="flex flex-col gap-3 rounded-2xl border border-line bg-surface-2/50 p-4">
              <StepRow n={1}>
                Mở PrivateChat bằng <b>Safari</b> trên iPhone/iPad
              </StepRow>
              <StepRow n={2}>
                Bấm nút <b>Chia sẻ</b> — ô vuông có mũi tên đi lên ⎋ — trên
                thanh công cụ
              </StepRow>
              <StepRow n={3}>
                Chọn <b>“Thêm vào Màn hình chính”</b> (Add to Home Screen) rồi
                bấm <b>Thêm</b>
              </StepRow>
            </ol>
          ) : (
            <ol className="flex flex-col gap-3 rounded-2xl border border-line bg-surface-2/50 p-4">
              <StepRow n={1}>
                Bấm menu <b>⋮</b> (Android) hoặc icon cài đặt trên thanh địa chỉ
                (máy tính)
              </StepRow>
              <StepRow n={2}>
                Chọn <b>“Cài đặt ứng dụng”</b> / <b>“Add to Home Screen”</b>
              </StepRow>
              <StepRow n={3}>
                Xác nhận <b>Cài đặt</b> — app xuất hiện trên màn hình chính
              </StepRow>
            </ol>
          )}

          <p className="px-1 text-center text-[11px] font-medium text-foreground/45">
            🔒 App cài vẫn mã hoá đầu-cuối — không đổi gì về bảo mật
          </p>
        </div>
      )}
    </Sheet>
  );
}
