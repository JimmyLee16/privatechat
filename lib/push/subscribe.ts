"use client";

// Client flow đăng ký Web Push (generalplan §Notifications lớp 1).
// Gọi ĐÚNG LÚC: sau tin nhắn đầu tiên / Settings toggle — không hỏi khi load.
// iOS: chỉ hoạt động khi PWA installed (standalone) + iOS 16.4+ → check trước,
// chưa install thì UI show InstallPrompt (A1) thay vì request permission.

export type PushUnsupportedReason =
  | "unsupported" // trình duyệt không có Push API
  | "ios_not_installed" // iOS Safari tab — cần Add to Home Screen trước
  | "denied" // user từ chối permission
  | "no_vapid_key" // thiếu NEXT_PUBLIC_VAPID_PUBLIC_KEY
  | "error";

export interface PushSubscribeResult {
  ok: boolean;
  reason?: PushUnsupportedReason;
  error?: string;
}

export interface PushStatus {
  supported: boolean;
  standalone: boolean;
  iosNeedsInstall: boolean;
  permission: NotificationPermission | "unsupported";
  subscribed: boolean;
}

// ---------------------------------------------------------------------------

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    // iPadOS 13+ giả Mac
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

/** iOS chưa install PWA → push không khả dụng → nên show InstallPrompt. */
export function iosNeedsInstall(): boolean {
  return isIOS() && !isStandalone();
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Label thiết bị đơn giản cho push_subscriptions.device_label. */
function deviceLabel(): string {
  const ua = navigator.userAgent;
  const os = isIOS()
    ? "iOS"
    : /android/i.test(ua)
      ? "Android"
      : /windows/i.test(ua)
        ? "Windows"
        : /mac/i.test(ua)
          ? "macOS"
          : "Thiết bị";
  const browser = /edg\//i.test(ua)
    ? "Edge"
    : /chrome|crios/i.test(ua)
      ? "Chrome"
      : /safari/i.test(ua)
        ? "Safari"
        : /firefox|fxios/i.test(ua)
          ? "Firefox"
          : "Browser";
  return `${os} · ${browser}`;
}

/** Trạng thái push hiện tại — cho NotificationPrompt/Settings. */
export async function getPushStatus(): Promise<PushStatus> {
  const base: PushStatus = {
    supported: isPushSupported(),
    standalone: isStandalone(),
    iosNeedsInstall: iosNeedsInstall(),
    permission:
      typeof window !== "undefined" && "Notification" in window
        ? Notification.permission
        : "unsupported",
    subscribed: false,
  };
  if (!base.supported) return base;
  try {
    const reg =
      (await navigator.serviceWorker.getRegistration()) ??
      (await navigator.serviceWorker.ready);
    base.subscribed = !!(await reg.pushManager.getSubscription());
  } catch {
    /* noop */
  }
  return base;
}

/**
 * Flow chính: permission → pushManager.subscribe(VAPID) → POST /api/push/subscribe.
 * Trả result object — caller (NotificationPrompt của A1) quyết định UI theo reason.
 */
export async function subscribeToPush(): Promise<PushSubscribeResult> {
  if (!isPushSupported()) return { ok: false, reason: "unsupported" };
  if (iosNeedsInstall()) return { ok: false, reason: "ios_not_installed" };

  const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!vapidKey) return { ok: false, reason: "no_vapid_key" };

  try {
    // Permission — chỉ prompt khi còn 'default'; 'denied' sẵn → bail
    if (Notification.permission === "denied")
      return { ok: false, reason: "denied" };
    const permission =
      Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission();
    if (permission !== "granted") return { ok: false, reason: "denied" };

    const reg = await navigator.serviceWorker.ready;
    const existing = await reg.pushManager.getSubscription();
    if (existing) {
      // Sub cũ có thể bind pub key cũ (rotate key → APNs BadJwtToken) →
      // unsubscribe rồi subscribe lại để rebind key hiện tại. Idempotent.
      await existing.unsubscribe().catch(() => {});
    }
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidKey) as BufferSource,
    });

    const json = sub.toJSON();
    const res = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: sub.endpoint,
        keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth },
        device_label: deviceLabel(),
      }),
    });
    if (!res.ok) {
      return {
        ok: false,
        reason: "error",
        error: `subscribe api ${res.status}`,
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      reason: "error",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Tắt local subscription trước, rồi xoá server best-effort (timeout 4s).
 * Caller logout PHẢI await hàm này trước signOut; lỗi offline được trả về để
 * hiển thị rõ thay vì giả vờ server đã xoá endpoint.
 */
export async function unsubscribeFromPush(): Promise<PushSubscribeResult> {
  if (!isPushSupported()) return { ok: true };
  let localOk = true;
  let serverOk = true;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    const endpoint = sub?.endpoint;
    if (sub) localOk = await sub.unsubscribe().catch(() => false);
    if (endpoint) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4_000);
      try {
        const res = await fetch("/api/push/unsubscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint }),
          signal: controller.signal,
        });
        serverOk = res.ok;
      } catch {
        serverOk = false;
      } finally {
        clearTimeout(timer);
      }
    }
  } catch {
    localOk = false;
  }
  return localOk && serverOk
    ? { ok: true }
    : {
        ok: false,
        reason: "error",
        error: "push_unsubscribe_offline_or_failed",
      };
}
