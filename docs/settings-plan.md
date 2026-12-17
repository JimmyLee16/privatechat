# Settings — Gap Analysis & Roadmap

> Mục tiêu: đưa Settings của PrivateChat ngang tầm app chat E2E phổ biến (Telegram/WhatsApp) với định vị đặc thù **giám sát parent-children**.
> Nguồn survey: audit toàn repo 2026-09 (4 luồng: UI settings, data model, parent-controls, notifications/privacy/account).
> Migration mới nhất hiện tại: `0027` → roadmap bắt đầu số `0028`.

## 0. Quyết định đã chốt với chủ dự án

- Làm **cả nhóm A (core chat chuẩn Telegram/WhatsApp) và nhóm C (giám sát parent-child)**, chia phase — làm C trước.
- **Xoá tài khoản: con tự xoá được** (như Telegram), bắt re-auth mật khẩu, sau đó push cảnh báo security cho parent.
- **Auto-lock: khoá khi idle N phút, mở lại bằng Face ID/mật khẩu khoá** (dùng nguyên flow `UnlockScreen` có sẵn).
- Tin nhắn tự huỷ: để phase sau, hướng **per-conversation** như WhatsApp (mặc định, có thể đổi).
- Ngôn ngữ: UI tiếng Việt duy nhất — **không làm language selector**.

## 1. Hiện trạng (đã có)

| Khu vực | Đã có |
|---|---|
| `/settings` | Hồ sơ (tên + emoji avatar), Gia đình (`LinkFamilySheet`), Bảo mật (Thiết bị & khoá / Đăng ký lại khuôn mặt / Sao lưu khoá), Quyền riêng tư (toggle "Đã xem" — adult only, Danh sách chặn), Thông báo (toggle push + cài PWA), Giao diện (Tự động/Tối/Sáng), Đăng xuất |
| `/family/[childId]/settings` | Giờ nghỉ (khung giờ + ngày tuần, server-enforce qua `is_quiet_blocked`), Cho phép cuộc gọi (`calls_enabled`), Cho phép trò chơi (`games_enabled`), Danh bạ an toàn (pre-approve + duyệt `contact_requests`) |
| `/chat/[id]/info` | Mute per-conv (`conv_members.muted`), 10 màu bong bóng (`conv theme`), Biệt danh (`nickname`), Thành viên, Ghim tin (`pinned_messages`), Rời/Xoá hội thoại |
| Nền tảng | WebAuthn PRF multi-device + revoke, key backup 2 kênh (PRF + passphrase PBKDF2 600k), key reset (parent duyệt / family TOTP), security push, block 2 chiều (`user_blocks`), presence + typing ephemeral, push notify metadata-only, quiet-hours superss push (`app/api/push/send`), iOS Shortcuts poll (`notify_tokens`) |

## 2. Gaps đã xác nhận

### A. Core chat chuẩn Telegram/WhatsApp

| # | Chức năng | Trạng thái hiện tại |
|---|---|---|
| A1 | **Xoá tài khoản** | Không có gì (grep rỗng). FK cascade theo schema 0001 có sẵn |
| A2 | **Xuất dữ liệu / export chat** | Không có; E2E → phải decrypt client-side |
| A3 | **Quản lý dung lượng / xoá cache** | Chỉ tự động (Dexie cap 500 msg/conv, SW blob cache 300 entry). Không UI, không `navigator.storage.estimate()` |
| A4 | **Tin nhắn tự huỷ** | Stub toast "⏳ roadmap" tại `app/(app)/chat/[id]/info/page.tsx:263` |
| A5 | **Thông báo chi tiết per-type** | Chỉ 1 toggle chung; `sender_name` hardcode luôn hiện (`sw.ts:147` ghi trade-off); `setAppBadge` chỉ là TODO (`sw.ts:210`) |
| A6 | **Cỡ chữ** | Không có; pattern sẵn (`useThemeMode` + CSS var) |
| A7 | **Auto-lock idle** | Không có; hiện chỉ lock khi logout (`gate.tsx` + `UnlockScreen`) |
| A8 | **Ảnh đại diện thật** | Cột `profiles.avatar_url` + đọc ở `CallScreen.tsx:226` có sẵn, thiếu UI upload |
| A9 | **Xác minh khoá / safety number** | Helper `publicKeyFingerprint()` có sẵn (`lib/crypto/identity.ts:86`), chưa UI |

### B. Quyền riêng tư (phase 3 optional)

- B1: Toggle tắt presence / "last seen" — presence luôn bật, không timestamps (`lib/realtime/presence.ts` chỉ online/absent)
- B2: Toggle typing indicator — không có (`EVT_TYPING` broadcast luôn)
- B3: Bio / status cá nhân — không có cột `profiles.about`
- B4: **Report user** — không có (grep chỉ thấy WebRTC stats) — thiếu nghiêm trọng cho app trẻ em
- Uncovered minor: toggle "ai xem được ảnh/profile"

### C. Giám sát parent-child

| # | Chức năng | Trạng thái hiện tại |
|---|---|---|
| C1 | **Screen time / giới hạn phút dùng hằng ngày** | Không có; design ref có (`FamilyChildSettingsScreen.tsx:225`) nhưng chưa implement |
| C2 | **Wire `show_monitoring_banner`** | Cột có từ 0005 (`types/database.ts:128`), toggle có trong design ref, nhưng settings thật không render, UI con không đọc (slot sẵn ở `ChatHeader.tsx:24`) |
| C3 | **Bộ lọc nội dung "Chế độ an toàn cho trẻ"** | Chỉ trong design ref (`SettingsScreen.tsx:144`); E2E → server không lọc được, phải client-side |
| C4 | **Giờ nghỉ chặn cuộc gọi** | TODO rõ ở `lib/call/use-call.ts:676-677` — hiện chỉ suppress push, call vẫn ring |
| C5 | **Timezone picker giờ nghỉ** | Cột `quiet_timezone` có sẵn, default Asia/Ho_Chi_Minh, không UI |
| C6 | **Server-enforce calls/games** | `calls_enabled`/`games_enabled` chỉ là client gate (comment tự nhận "không phải security boundary" — `lib/games/enabled.ts:6`) |
| C7 | **Deny-list contact** | Parent chỉ duyệt/từ chối sau khi con xin; không chặn trước; gỡ duyệt không đóng conv đã mở |
| C8 | **Digest hằng ngày cho parent** | Email layer có sẵn (`/api/notify/email`) — chỉ cần template + cron |

### D. Vệ sinh nhỏ

- Logout **không gọi `unsubscribeFromPush`** → subscription chết nằm lại server (`lib/push/subscribe.ts:179` chỉ dùng ở toggle /settings)
- `notify_tokens` có bảng + RLS nhưng **không có UI tạo/rotate** (chỉ `/api/notify/check` đọc)
- Stub "File & Ảnh" trong chat info (`info/page.tsx:101` — "Phase 13")
- Comment settings family page nhắc "monitoring banner toggle" nhưng không render (stale comment)

## 3. Roadmap thực thi

### Phase 1 — Giám sát parent-child ( làm trước )

| # | Việc | Cách làm | File chính |
|---|---|---|---|
| 1.1 | Giờ nghỉ chặn cuộc gọi | Callee check `quietStateNow` trước ring → auto-decline `reason="quiet"` (mẫu sẵn `sendQuickDecline` ở `use-call.ts:671`); caller hiện "Bên kia đang nghỉ" | `lib/call/use-call.ts:671-677` |
| 1.2 | Screen time phút/ngày | Migration `0028`: `child_controls.screen_time_enabled bool`, `screen_time_minutes int` + bảng `child_usage_daily(child_id, date, minutes)` + RPC `touch_usage(delta)` (child self-insert, parent select). Client ping 60s/tab visible; vượt limit → full-screen gate "Hết giờ dùng hôm nay ⏰". Picker 30m/1h/2h/custom theo pattern `QuietHoursPicker` | `0028_screen_time.sql`, `components/family/ScreenTimePicker.tsx` |
| 1.3 | Wire `show_monitoring_banner` | Toggle parent (cột có sẵn) + con render banner 👁 "Ba mẹ có thể xem tin nhắn bạn gửi" trong `ChatHeader` slot | `components/family/`, `components/chat/ChatHeader.tsx` |
| 1.4 | Server-enforce calls/games | `0028` chung: helper `calls_allowed(uid)`, `games_allowed(uid)`; thêm vào `cl_insert` (call_logs), `gs_insert`/`gm_insert` (đã có quiet-check tại `0023:107,138`) | RLS policies |
| 1.5 | Deny-list contact con | `0029`: `denied_contacts(child_id, contact_id, denied_by)` RLS theo `approved_contacts`; `get_or_create_dm` raise 'denied' (mẫu 'blocked' ở `0022:61`); tag "Ba mẹ không cho" trong search con | `0029_deny_list.sql`, `use-user-search.ts` |
| 1.6 | Gỡ duyệt → đóng conv cũ | RPC `revoke_contact_approval(child, contact)`: xoá `approved_contacts` + set `approval_pending=true` trên DM hiện có (chặn gửi mới, giữ lịch sử) | `0029` chung |
| 1.7 | Timezone picker giờ nghỉ | Dropdown múi giờ trong `QuietHoursPicker`, ghi `quiet_timezone` | `components/family/QuietHoursPicker.tsx` |
| 1.8 | Content filter "Chế độ an toàn cho trẻ" | `0030`: `child_controls.content_filter_enabled` + wordlist tiếng Việt lọc tại render (E2E → client-side only, ghi trung thực trong UI như `CallsToggle:29`) | `0030_content_filter.sql`, `MessageList` |
| 1.9 | Digest email parent (optional) | pg_cron + template qua `/api/notify/email` | defer |

### Phase 2 — Core chat chuẩn

| # | Việc | Cách làm | File chính |
|---|---|---|---|
| 2.1 | Xoá tài khoản (con tự xoá) | POST `/api/account/delete`: re-auth mật khẩu → `admin.deleteUser()` (cascade theo 0001) → security push cho parent. ConfirmDialog nhập username | `app/api/account/delete/route.ts`, `/settings` |
| 2.2 | Auto-lock idle | Pref `pc-autolock`: Tắt/1p/5p/1h → timer no pointer/key/touch trong `gate.tsx` → `lock()` (`unlock.ts:46`) → UnlockScreen Face ID mở lại | `app/(app)/gate.tsx`, `/settings` |
| 2.3 | Notify chi tiết per-type | `0031`: `profiles.notify_prefs jsonb` (message/call/request/security + `show_sender_name`). Sheet 4 toggle + "hiện tên người gửi" (server bỏ `sender_name` khỏi push). Wire `setAppBadge` | `0031_notify_prefs.sql`, `NotifySheet.tsx` |
| 2.4 | Cỡ chữ | CSS var `--font-scale` (0.9/1/1.15/1.3), SegmentedControl Giao diện, `localStorage pc-font` (pattern `useThemeMode`) | `globals.css`, `lib/utils/font.ts` |
| 2.5 | Xuất dữ liệu | Client decrypt mọi conv (key đã unlocked) → zip `{conv}.json` + key fingerprint → download. Thuần client, không upload | `lib/account/export.ts` |
| 2.6 | Quản lý dung lượng | `navigator.storage.estimate()` + nút purge Dexie messages / SW blob cache (pattern `chat.ts:2168`) + `storage.persist()` toggle | `StorageSheet.tsx` |
| 2.7 | Avatar ảnh thật | Upload qua pipeline attachment E2E → Storage ciphertext → `avatar_url`; fallback emoji | `ProfileSheet.tsx`, `lib/chat/attachments.ts` |
| 2.8 | Safety number UI | "Mã bảo mật" trong chat info: fingerprint 2 bên bằng helper có sẵn | `chat/[id]/info/page.tsx` |
| 2.9 | Tin nhắn tự huỷ | Per-conv: `0032`: `conversations.disappearing_after interval`; cron dọn ciphertext hết hạn; picker thay stub `info/page.tsx:263` | `0032_disappearing.sql` |

### Phase 3 — Optional (chưa chốt, ước ~1 ngày)

- B4 report user: `user_reports(reporter, target, reason, created_at)` + UI MemberSheet
- B1/B2 toggle `show_presence`, `send_typing`
- B3 bio `profiles.about`
- D: logout → `unsubscribeFromPush`; UI `notify_tokens` rotate; triệt stub "File & Ảnh"

## 4. Quy trình kiểm thử

1. Migration đánh số tuần tự từ `0028`.
2. Sau mỗi mục: `npm run lint` + `npx tsc --noEmit` + `npm run build` sạch.
3. RLS mới viết theo pattern `is_quiet_blocked` (definer + chèn vào policy insert).
4. Không đụng game engines → không cần `smoke-engines.ts`.
5. E2E: server chỉ nhìn ciphertext/metadata — content filter & export phải client-side.
