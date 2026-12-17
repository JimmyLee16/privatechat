# Scaling & Quota — PrivateChat trên free tier

Mục tiêu: vài chục → ~100 concurrent users mà không vượt free tier (Supabase Free + Vercel Hobby + Gmail SMTP). Nguyên tắc may mắn: **E2E = server không làm crypto** → CPU load vốn thấp; bottleneck là *connections, storage, egress*.

## Điểm nghẽn theo thứ tự hết sớm nhất

1. **Realtime connections (cap 200)** — 100 users × multi-tab có thể vượt.
2. **Storage 1GB** — ảnh/file encrypted tích luỹ.
3. **DB 500MB** — ~600k messages/năm nếu không dọn.
4. **Realtime msgs 2M/tháng + egress 5GB** — typing spam và ảnh download.

---

## 1. Connection discipline (quan trọng nhất)

- **1 socket duy nhất** per client — share 1 supabase client instance, không tạo client mới ở mỗi hook.
- **Subscribe theo nhu cầu, không phải theo dữ liệu**:
  - `/chats` list: KHÔNG subscribe postgres_changes cho mọi conv. Chỉ 1 channel `user:{me}` nhận "có gì mới" (broadcast từ sender, hoặc refetch on focus/visibility).
  - `postgres_changes` chỉ subscribe khi đang **trong conv** (`/chat/[id]` mount → subscribe; unmount → unsubscribe).
  - Presence `presence:global` chỉ join ở màn chính.
- **`visibilitychange` → unsubscribe tất cả** khi tab/app background; reconnect khi foreground (mobile user hay để app treo — mỗi tab treo = 1 connection lãng phí). Đây là tweak lớn nhất: 100 users mở app nhưng 60% background → ~40 conns thực.
- `unload`/`pagehide` → `supabase.removeAllChannels()`.

## 2. Giảm realtime message count

- **Typing throttle**: broadcast tối đa 1 event/2s khi đang gõ, gửi `stop` sau 3s idle — không gửi per-keystroke (keystroke spam sẽ đốt 2M quota).
- **Read receipts**: gom — chỉ broadcast `receipt` cho last-seen message id, không per-message.
- Typing/receipt/presence **không bao giờ ghi DB** (đã là design — giữ nguyên).

## 3. DB size & query efficiency

- **Cursor pagination** messages (50/page theo `created_at`), conv list 1 query duy nhất qua RPC `get_my_conversations()` trả list+preview+unread — tránh N+1.
- **Unread count denormalized**: `conversation_members.unread_count` trigger-increment (hoặc view, xem db-schema) — không COUNT scan mỗi lần load.
- **Retention policy (option)**: cron `pg_cron` xoá `deleted_at` messages >30 ngày; nếu muốn tiết kiệm triệt để: conv setting `retention_days` tự xoá tin cũ (kiểu disappearing messages — vừa là feature vừa là quota saver).
- Index mọi FK (trong checklist db-schema).

## 4. Storage & egress (ảnh là kẻ phá quota)

- **Compress client-side trước khi encrypt**: canvas resize ≤1600px → WebP q0.8 (~100-300KB thay vì 3-5MB gốc). Bắt buộc, không optional.
- **File cap** 10-20MB (không cần đến 50MB free limit).
- **Cache API qua service worker**: blob đã decrypt cache theo message_id → xem lại không re-download (egress tính mỗi lần fetch).
- **Dọn storage**: xoá object khi message `deleted_at`; cron xoá attachment của message quá hạn retention.
- Avatar emoji default → gần như không tốn storage.

## 5. Offload Vercel & các service phụ

- Webhook → push: dùng **Supabase Edge Function** (500k invokes free) thay Vercel function — gỡ Vercel khỏi luồng notification.
- WebAuthn routes rất nhẹ (challenge verify) — Vercel không đáng lo.
- Email: digest rules trong `lib/email` — message chỉ email nếu unread >15p; request/missed-call mới gửi ngay. 500/ngày Gmail thừa.
- **Push chỉ khi offline-ish**: trước khi gửi web push, check user có active presence không → đang online thì khỏi push (tiết kiệm + UX tốt hơn).

## 6. Khi nào hết free → lộ trình

| Mốc | Giải pháp |
|---|---|
| >150 concurrent thường xuyên | Supabase Pro **$25/mo** (500 conns, 5M msgs, 8GB DB, 100GB storage, 250GB egress) — gỡ hầu hết giới hạn |
| Muốn ở $0 mãi + self-manage | **Self-host Supabase** hoặc **PocketBase** (single binary + realtime + auth) trên VPS ~$5 — codebase Postgres giữ nguyên, realtime API khác (PocketBase subscriptions) cần adapter |
| TURN hết free | coturn self-host trên VPS đó luôn |

Ước lượng thật: với discipline ở mục 1-4, app gánh được **~100-150 concurrent** trên free tier. Quá mức đó = tín hiệu tốt, lúc đó $25 Pro là đáng.

## Implementation checklist (ghi vào phases)

- [ ] `lib/realtime/channels.ts`: connection manager — subscribe/unsubscribe theo route + visibilitychange
- [ ] `use-typing.ts`: throttle 2s + idle stop
- [ ] Composer attach pipeline: `compressImage()` trước encrypt
- [ ] Service worker: Cache API cho decrypted blobs
- [ ] Migration: `conversation_members.unread_count` + trigger; retention cron (option)
- [ ] Edge function `push-notify` (Supabase) thay Vercel route
- [ ] Push send: skip nếu recipient đang presence-online
