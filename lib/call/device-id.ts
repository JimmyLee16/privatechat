"use client";

const DEVICE_ID_STORAGE_KEY = "privatechat.call-device-id.v1";
const DEVICE_ID_PATTERN = /^[a-f0-9]{32}$/i;

let volatileDeviceId: string | null = null;

function createDeviceId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * ID ổn định per browser cho call arbitration (không phải credential/identity).
 * localStorage giúp reload/PWA resume giữ nguyên ID; storage bị chặn thì fallback
 * về ID sống trong module (vẫn đủ phân biệt echo trong phiên hiện tại).
 */
export function getCallDeviceId(): string {
  if (typeof window === "undefined") {
    volatileDeviceId ??= createDeviceId();
    return volatileDeviceId;
  }

  try {
    const saved = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (saved && DEVICE_ID_PATTERN.test(saved)) {
      volatileDeviceId = saved;
      return saved;
    }

    const created = createDeviceId();
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    // Hai tab mở đồng thời có thể race ở lần khởi tạo đầu tiên — đọc lại giá
    // trị đã persist để cùng browser hội tụ về một device id.
    const persisted = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    volatileDeviceId =
      persisted && DEVICE_ID_PATTERN.test(persisted) ? persisted : created;
    return volatileDeviceId;
  } catch {
    volatileDeviceId ??= createDeviceId();
    return volatileDeviceId;
  }
}
