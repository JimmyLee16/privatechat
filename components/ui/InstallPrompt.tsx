"use client";
// Nhắc cài PWA — iOS: hướng dẫn Add to Home Screen (kênh chính cho push trên iOS),
// Android/desktop: bắt beforeinstallprompt → prompt native.
import { cn } from "@/lib/utils/cn";
import { showToast } from "@/lib/push/toast";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";

const DISMISS_KEY = "pc-install-dismissed";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

function isIOS() {
  if (typeof navigator === "undefined") return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}
function isStandalone() {
  if (typeof window === "undefined") return true;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    // @ts-expect-error iOS Safari
    navigator.standalone === true
  );
}

export function InstallPrompt() {
  const [show, setShow] = useState(false);
  const [iosGuide, setIosGuide] = useState(false);
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    if (isStandalone()) return;
    if (localStorage.getItem(DISMISS_KEY)) return;

    if (isIOS()) {
      const t = setTimeout(() => setShow(true), 2500);
      return () => clearTimeout(t);
    }
    const onBip = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
      setShow(true);
    };
    window.addEventListener("beforeinstallprompt", onBip);
    return () => window.removeEventListener("beforeinstallprompt", onBip);
  }, []);

  if (!show) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, "1");
    setShow(false);
  };

  const install = async () => {
    if (deferred) {
      await deferred.prompt();
      setShow(false);
    } else {
      setIosGuide(true);
    }
  };

  return (
    <div
      className={cn(
        "fixed inset-x-4 bottom-20 z-[60] mx-auto max-w-md",
        "animate-toast-in rounded-3xl border border-line bg-surface p-4 shadow-2xl",
      )}
    >
      <div className="flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent/15 text-accent">
          <Icon name="smartphone" size={22} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-extrabold">Cài PrivateChat vào màn hình chính 🏠</p>
          {iosGuide ? (
            <p className="mt-1 text-[12px] leading-relaxed font-medium text-foreground/60">
              Bấm nút <b>Chia sẻ</b>{" "}
              <span className="align-middle">⎋</span> rồi chọn{" "}
              <b>“Thêm vào Màn hình chính”</b> để nhận thông báo đầy đủ trên iPhone
              nhé!
            </p>
          ) : (
            <p className="mt-1 text-[12px] leading-relaxed font-medium text-foreground/60">
              Thêm app vào màn hình chính để mở nhanh và nhận thông báo tin nhắn 🔔
            </p>
          )}
          <div className="mt-2.5 flex gap-2">
            <button
              type="button"
              onClick={dismiss}
              className="min-h-[40px] flex-1 rounded-full bg-surface-2 px-4 text-[13px] font-bold text-foreground/70 active:scale-95"
            >
              Để sau
            </button>
            <button
              type="button"
              onClick={() => {
                void install();
                if (!deferred && !isIOS()) showToast("Đang mở cài đặt…");
              }}
              className="min-h-[40px] flex-1 rounded-full bg-accent px-4 text-[13px] font-extrabold text-accent-ink active:scale-95"
            >
              {isIOS() ? "Xem cách cài" : "Cài ngay"}
            </button>
          </div>
        </div>
        <button
          type="button"
          aria-label="Đóng"
          onClick={dismiss}
          className="-mr-1 -mt-1 flex h-8 w-8 items-center justify-center rounded-full text-foreground/40 active:scale-90"
        >
          <Icon name="x" size={16} />
        </button>
      </div>
    </div>
  );
}
