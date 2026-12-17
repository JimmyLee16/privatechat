// Storage management helpers — Settings → "Quản lý dung lượng" (Wave 4 / D4).
// Pure client-side helpers cho components/settings/StorageSheet.tsx.
//
// App cache ở 2 chỗ client (chỉ CIPHERTEXT — không bao giờ plaintext):
//   1. Dexie IndexedDB `privatechat` — bảng `messages` (cache tin, cap
//      500/conv), `outbox` (tin đang gửi), `meta` (sync cursors).
//   2. Cache Storage `pc-attachment-blobs` — media ciphertext đã tải, do
//      service worker quản lý (app/sw.ts: CacheFirst + ExpirationPlugin
//      300 entry / 30 ngày).

import { db } from "@/lib/db";

export interface StorageEstimateResult {
  /** Tổng bytes app đang chiếm (IndexedDB + Cache Storage + …). */
  usage: number;
  /** Hạn mức browser cấp cho origin này. */
  quota: number;
  /** Storage đã được persist (bảo vệ khỏi eviction) hay chưa. */
  persisted: boolean;
}

/** Đọc usage/quota + trạng thái persisted — null khi browser không hỗ trợ
 *  Storage API (hoặc gọi ngoài browser). */
export async function getStorageEstimate(): Promise<StorageEstimateResult | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
    return null;
  }
  try {
    const est = await navigator.storage.estimate();
    let persisted = false;
    if (navigator.storage.persisted) {
      try {
        persisted = await navigator.storage.persisted();
      } catch {
        persisted = false;
      }
    }
    return {
      usage: est.usage ?? 0,
      quota: est.quota ?? 0,
      persisted,
    };
  } catch {
    return null;
  }
}

/** Xoá cache tin nhắn (bảng Dexie `messages` — ciphertext cache).
 *  Tin sẽ được tải lại từ máy chủ (vẫn lưu đầy đủ, mã hoá) khi mở cuộc
 *  trò chuyện — chỉ giải phóng bộ nhớ tạm của thiết bị.
 *
 *  ⚠️ CHỈ đụng bảng `messages`. TUYỆT ĐỐI KHÔNG đụng:
 *    - `outbox` — tin đang gửi (flush theo backoff); xoá = MẤT tin chưa gửi.
 *    - `meta` — sync cursors (last_seen/last_read…); xoá = đồng bộ lại từ
 *      đầu, duplicate feed.
 *    - `conversations` / `game_secrets` — không thuộc scope dọn dung lượng. */
export async function purgeMessageCache(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await db.messages.clear();
}

/** Xoá toàn bộ media ciphertext đã tải trong Cache Storage
 *  `pc-attachment-blobs` (SW sẽ fetch lại từ Supabase Storage khi xem). Avatar
 *  plaintext dùng NetworkOnly nên không có entry mới; nếu bản SW cũ đã ghi,
 *  thao tác purge này cũng xoá triệt để phần legacy đó. Object URLs trong RAM
 *  được revoke riêng bởi dropAttachmentUrls/dropAvatarObjectUrls khi logout.
 *  Trả về số entry đã xoá (0 = cache rỗng / không chạy trong browser). */
export async function purgeBlobCache(): Promise<number> {
  if (typeof caches === "undefined") return 0;
  const c = await caches.open("pc-attachment-blobs");
  const keys = await c.keys();
  await Promise.all(keys.map((k) => c.delete(k)));
  return keys.length;
}

/** Bật storage persisted (ngăn browser — vd iOS Safari — dọn IndexedDB khi
 *  hết chỗ, làm mất cache tin nhắn lưu tạm).
 *
 *  HONEST: Storage Standard KHÔNG có API "un-persist" chuẩn — persist() là
 *  yêu cầu một chiều, browser tự quyết định cấp hay không. Khi v=false không
 *  có gì để tắt từ JS: chỉ đọc lại trạng thái hiện tại và trả về — Sheet hiển
 *  thị thông báo trung thực, user muốn tắt thật phải vào cài đặt site của
 *  trình duyệt.
 *
 *  Trả về trạng thái persisted HIỆN TẠI sau lời gọi (không phải `v`). */
export async function setPersisted(v: boolean): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.storage) return false;
  if (v && navigator.storage.persist) {
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
  // v=false (hoặc persist() không có) → chỉ đọc lại, không có un-persist chuẩn.
  if (!navigator.storage.persisted) return false;
  try {
    return await navigator.storage.persisted();
  } catch {
    return false;
  }
}

/** "12,3 MB" / "1,2 GB" — tiếng Việt (dấu phẩy thập phân, "vi-VN"). */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 MB";
  if (n >= 1024 ** 3) {
    return `${(n / 1024 ** 3).toLocaleString("vi-VN", {
      maximumFractionDigits: 1,
    })} GB`;
  }
  if (n >= 1024 ** 2) {
    return `${(n / 1024 ** 2).toLocaleString("vi-VN", {
      maximumFractionDigits: 1,
    })} MB`;
  }
  const kb = Math.round(n / 1024);
  return `${Math.max(1, kb).toLocaleString("vi-VN")} KB`;
}
