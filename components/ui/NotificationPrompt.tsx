"use client";
// Hỏi quyền thông báo — hiện 1 lần sau khi vào app (không hỏi ngay lúc load theo plan).
// A5 (push) sẽ gắn subscribe thật vào đây qua props/event — hiện mock bằng
// Notification.requestPermission + toast.
import { showToast } from "@/lib/push/toast";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";

const KEY = "pc-notif-asked";

export function NotificationPrompt() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (typeof Notification === "undefined") return;
    if (Notification.permission !== "default") return;
    if (localStorage.getItem(KEY)) return;
    const t = setTimeout(() => setShow(true), 4000);
    return () => clearTimeout(t);
  }, []);

  if (!show) return null;

  const close = () => {
    localStorage.setItem(KEY, "1");
    setShow(false);
  };

  const enable = async () => {
    close();
    try {
      const r = await Notification.requestPermission();
      showToast(
        r === "granted"
          ? "Đã bật thông báo 🔔"
          : "Chưa bật thông báo — bật lại trong Cài đặt nha",
      );
    } catch {
      showToast("Trình duyệt chưa hỗ trợ thông báo");
    }
  };

  return (
    <div className="fixed inset-x-4 bottom-20 z-[60] mx-auto max-w-md animate-toast-in">
      <div className="flex items-center gap-3 rounded-3xl border border-line bg-surface p-4 shadow-2xl">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent/15 text-accent">
          <Icon name="bell" size={22} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-extrabold">Bật thông báo?</p>
          <p className="text-[12px] font-medium text-foreground/60">
            Để không lỡ tin nhắn của gia đình 💌
          </p>
        </div>
        <button
          type="button"
          onClick={close}
          className="min-h-[40px] rounded-full px-3 text-[13px] font-bold text-foreground/50 active:scale-95"
        >
          Để sau
        </button>
        <button
          type="button"
          onClick={() => void enable()}
          className="min-h-[40px] rounded-full bg-accent px-4 text-[13px] font-extrabold text-accent-ink active:scale-95"
        >
          Bật
        </button>
      </div>
    </div>
  );
}
