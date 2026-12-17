/// <reference lib="webworker" />
import { defaultCache } from "@serwist/turbopack/worker";
import type { PrecacheEntry, RuntimeCaching, SerwistGlobalConfig } from "serwist";
import {
  CacheableResponsePlugin,
  CacheFirst,
  ExpirationPlugin,
  NetworkOnly,
  Serwist,
} from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

// ---------------------------------------------------------------------------
// Runtime caching
// ---------------------------------------------------------------------------

/** Cache riêng CHỈ cho ciphertext attachment. Avatar plaintext và mọi Storage
 *  path khác đều NetworkOnly; plaintext đã decrypt không bao giờ được put vào
 *  cache này. Keyed theo request URL để tiết kiệm egress khi xem lại file. */
const BLOB_CACHE = "pc-attachment-blobs";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ATTACHMENT_URL_RE = new RegExp(
  `^/storage/v1/object/(?:public/|sign/|download/)?attachments/${UUID}/${UUID}/[A-Za-z0-9_-]{1,128}$`,
  "i",
);
const AVATAR_URL_RE =
  /^\/storage\/v1\/object\/(?:public\/|sign\/|download\/)?attachments\/avatars\/[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,160}$/i;

const isSupabaseHost = (url: URL) => url.hostname.endsWith(".supabase.co");
const isEncryptedAttachmentStorage = (url: URL) =>
  isSupabaseHost(url) && ATTACHMENT_URL_RE.test(url.pathname);
const isAvatarStorage = (url: URL) =>
  isSupabaseHost(url) && AVATAR_URL_RE.test(url.pathname);

const runtimeCaching: RuntimeCaching[] = [
  // Avatar plaintext — tuyệt đối không vào pc-attachment-blobs.
  {
    matcher: ({ url }) => isAvatarStorage(url),
    handler: new NetworkOnly(),
  },
  // Chỉ path {conv_uuid}/{msg_uuid}/{random} chứa ciphertext mới CacheFirst.
  {
    matcher: ({ url }) => isEncryptedAttachmentStorage(url),
    handler: new CacheFirst({
      cacheName: BLOB_CACHE,
      plugins: [
        new CacheableResponsePlugin({ statuses: [0, 200] }),
        new ExpirationPlugin({
          maxEntries: 300,
          maxAgeSeconds: 60 * 60 * 24 * 30, // 30 ngày
          maxAgeFrom: "last-used",
          purgeOnQuotaError: true,
        }),
      ],
    }),
  },
  // Mọi Supabase REST/auth/realtime/Storage path còn lại — luôn network.
  // Route này cũng là fail-closed cho avatar path malformed: không rơi xuống
  // defaultCache và không được lưu plaintext vào runtime cache khác.
  {
    matcher: ({ url }) => isSupabaseHost(url),
    handler: new NetworkOnly(),
  },
  // API routes nội bộ — không cache (notify/check poll phải fresh)
  {
    matcher: ({ url, sameOrigin }) =>
      sameOrigin && url.pathname.startsWith("/api/"),
    handler: new NetworkOnly(),
  },
  // Sticker tĩnh (public/stickers/*) — ĐÃ LOẠI khỏi precache (globIgnores ở
  // app/serwist/[path]/route.ts) → chỉ tải on-demand lần đầu mở pack, sau đó
  // cache offline. Install size không đổi khi thêm pack mới.
  {
    matcher: ({ url, sameOrigin }) =>
      sameOrigin && url.pathname.startsWith("/stickers/"),
    handler: new CacheFirst({
      cacheName: "pc-stickers",
      plugins: [
        new CacheableResponsePlugin({ statuses: [0, 200] }),
        new ExpirationPlugin({
          maxEntries: 400, // ~20 pack × 20 sticker
          maxAgeSeconds: 60 * 60 * 24 * 90, // 90 ngày
          maxAgeFrom: "last-used",
          purgeOnQuotaError: true,
        }),
      ],
    }),
  },
  ...defaultCache,
];

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching,
  // Offline fallback cho navigation — /~offline đã precache qua route config
  fallbacks: {
    entries: [
      {
        url: "/~offline",
        matcher: ({ request }) => request.destination === "document",
      },
    ],
  },
});

serwist.addEventListeners();

// SW trước từng CacheFirst mọi /storage/v1/object/* nên có thể còn avatar
// plaintext trong BLOB_CACHE. Xoá riêng entry legacy khi activate bản mới,
// giữ lại ciphertext attachment hợp lệ để không phá offline cache.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(BLOB_CACHE);
        const requests = await cache.keys();
        await Promise.all(
          requests.map((request) => {
            try {
              return isAvatarStorage(new URL(request.url))
                ? cache.delete(request)
                : Promise.resolve(false);
            } catch {
              return Promise.resolve(false);
            }
          }),
        );
      } catch {
        // Cache API lỗi không được chặn activate/push handling.
      }
    })(),
  );
});

// ---------------------------------------------------------------------------
// Web Push — lớp 1 (app đóng). Payload {type, conv_id, call_id, sender_name}
// E2E: KHÔNG BAO GIỜ đưa message content vào push (đi qua Google/Apple servers)
// — sender_name là metadata hiển thị (user chọn trade-off này).
// ---------------------------------------------------------------------------

interface PushData {
  type?: "message" | "call" | "request" | "security" | "family_join";
  /** Discriminator copy cho type 'security' — 'key_changed' = khoá/backup
   *  vừa thay đổi (H2 alert), ngược lại = key reset flow như cũ. */
  event?: "key_changed";
  conv_id?: string;
  call_id?: string;
  /** display_name người gửi — metadata (E2E: vẫn không có nội dung tin). */
  sender_name?: string;
}

const PUSH_TITLE: Record<string, string> = {
  message: "Tin nhắn mới 💬",
  call: "📞 Cuộc gọi đến",
  request: "Yêu cầu kết bạn mới 👋",
  security: "🔑 Cần duyệt đặt lại khoá",
  family_join: "🏠 Gia đình có thành viên mới",
};
const PUSH_BODY: Record<string, string> = {
  message: "Mở app để đọc tin nhắn",
  call: "Chạm để trả lời",
  request: "Mở app → Gia đình để duyệt",
  security: "Có yêu cầu đặt lại khoá — mở app → Gia đình",
  family_join: "👋 Có người vừa gia nhập gia đình bằng mã mời",
};

/** App badge (App Badging API) — dot "có tin mới", MVP không counter.
 *  Best-effort: lỗi badge không được làm fail push/click handler. */
function setMsgBadge() {
  if ("setAppBadge" in navigator) {
    void navigator.setAppBadge?.().catch(() => {});
  }
}

/** Xoá dot badge khi user vào app từ notification. */
function clearMsgBadge() {
  if ("clearAppBadge" in navigator) {
    void navigator.clearAppBadge?.().catch(() => {});
  }
}

self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let data: PushData = {};
      try {
        data = event.data ? (event.data.json() as PushData) : {};
      } catch {
        /* payload không parse được → generic */
      }
      const type = data.type ?? "message";
      const name = data.sender_name?.trim() || "";
      // H2: 'security' + event='key_changed' — khoá/backup vừa bị thay đổi
      // (credential bị thu hồi, row backup bị ghi đè, credential mới enroll).
      const keyChanged = type === "security" && data.event === "key_changed";

      // App đang foreground (PWA standalone/tab visible) → KHÔNG bắn system
      // notif (realtime đã cập nhật UI) — postMessage cho client tự toast.
      const wins = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const visible = wins.filter(
        (c) => (c as WindowClient).visibilityState === "visible",
      );
      if (visible.length) {
        visible.forEach((c) =>
          c.postMessage({ type: "pc-push-foreground", data }),
        );
        return;
      }

      // Notif phải hiện TÊN người gửi/caller — user quyết định vào app ngay
      // hay không dựa trên đó (không còn "Tin nhắn mới" vô danh).
      const title =
        type === "call"
          ? `📞 ${name || "Cuộc gọi đến"}`
          : type === "message"
            ? name || PUSH_TITLE.message
            : keyChanged
              ? "🔐 Bảo mật tài khoản"
              : (PUSH_TITLE[type] ?? "PrivateChat");
      const body =
        type === "call"
          ? "Đang gọi cho bạn — chạm để trả lời"
          : type === "message"
            ? name
              ? "đã nhắn cho bạn 💬"
              : PUSH_BODY.message
            : type === "family_join"
              ? name
                ? `👋 ${name} vừa gia nhập gia đình bằng mã mời`
                : PUSH_BODY.family_join
              : keyChanged
                ? "Khóa/backup của bạn vừa được thay đổi. Nếu không phải bạn — đổi mật khẩu ngay."
                : (PUSH_BODY[type] ?? "Mở app để xem");
      const url =
        keyChanged
          ? "/settings"
          : type === "request" || type === "security" || type === "family_join"
            ? "/family"
            : data.conv_id
              ? `/chat/${data.conv_id}`
              : "/chats";

      // Tin nhắn tới khi app ẩn → dot badge trên icon app (xoá ở
      // notificationclick khi user vào app). Foreground không badge —
      // realtime đã cập nhật UI, user đang thấy tin.
      if (type === "message") setMsgBadge();

      await self.registration.showNotification(title, {
        body,
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        // tag: dedupe — notif mới cùng conv thay thế notif cũ
        tag: `pc-${type}-${data.conv_id ?? data.call_id ?? "general"}`,
        requireInteraction: type === "call",
        data: { url },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  const url = (event.notification.data as { url?: string })?.url ?? "/chats";
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      // Ưu tiên tab đang mở cùng URL → focus; nếu không thì navigate tab hiện có
      for (const c of windowClients) {
        if (c.url.includes(url)) {
          await c.focus();
          clearMsgBadge();
          return;
        }
      }
      const anyClient = windowClients[0];
      if (anyClient) {
        await anyClient.focus();
        if ("navigate" in anyClient) await anyClient.navigate(url);
        clearMsgBadge();
        return;
      }
      await self.clients.openWindow(url);
      clearMsgBadge();
    })(),
  );
});

// Badge dot "có tin mới": set khi push message tới app ẩn (push handler),
// xoá khi user chạm notification (notificationclick). App-side có thể
// clear thêm khi đọc hết tin trong app (navigator.clearAppBadge từ trang).
