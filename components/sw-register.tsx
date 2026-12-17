"use client";

import { useEffect } from "react";
import { dropAvatarObjectUrls } from "@/lib/account/avatar";
import { purgeBlobCache } from "@/lib/account/storage";
import { dropAttachmentUrls } from "@/lib/chat/attachments";
import { showToast } from "@/lib/push/toast";
import { getSupabase } from "@/lib/realtime/channels";

interface PushForegroundMsg {
  type?: string;
  data?: { type?: string; conv_id?: string; sender_name?: string };
}

// Đăng ký service worker do @serwist/turbopack phục vụ tại /serwist/sw.js
// + nhận push khi app đang foreground (SW suppress notif, postMessage vào đây).
export function ServiceWorkerRegister() {
  // Logout và delete-account đều kết thúc bằng auth.signOut(). Dùng một điểm
  // purge chung cho cả production/dev: revoke attachment + avatar object URLs
  // ngay, đồng thời xoá ciphertext Cache Storage qua API có sẵn.
  useEffect(() => {
    const {
      data: { subscription },
    } = getSupabase().auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        // Revoke đồng bộ trước; Cache API là bước async độc lập sau đó.
        dropAttachmentUrls();
        dropAvatarObjectUrls();
        void purgeBlobCache().catch(() => {
          // Plaintext object URLs đã được purge dù Cache Storage lỗi.
        });
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") {
      return;
    }
    navigator.serviceWorker
      .register("/serwist/sw.js", { scope: "/" })
      .catch((err) => console.warn("SW registration failed:", err));

    const onMsg = (e: MessageEvent) => {
      const m = e.data as PushForegroundMsg;
      if (m?.type !== "pc-push-foreground" || !m.data) return;
      const d = m.data;
      // Call: realtime + useCallInbox đã tự ring overlay — bỏ toast trùng.
      if (d.type === "call") return;
      // Đang đứng trong conv đó → im lặng (realtime đã render tin).
      if (d.conv_id && location.pathname.includes(`/chat/${d.conv_id}`))
        return;
      showToast({
        title: d.sender_name?.trim() || "Tin nhắn mới",
        convId: d.conv_id,
      });
    };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () =>
      navigator.serviceWorker.removeEventListener("message", onMsg);
  }, []);
  return null;
}
