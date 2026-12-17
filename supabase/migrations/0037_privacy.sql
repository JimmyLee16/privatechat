-- 0037_privacy.sql — presence/typing toggle + bio + report user (Wave 5 Privacy)
--
-- QUYẾT ĐỊNH THIẾT KẾ (đã chốt theo contract Wave 5):
-- 1. PRESENCE RECIPROCITY KIỂU TELEGRAM: user tắt show_presence → client
--    cũng KHÔNG hiển thị presence của người khác cho họ ("ẩn thì đừng xem")
--    — chống tàng hình trong khi vẫn theo dõi người khác, và đơn giản cho
--    PWA (không cần bảng whitelist per-pair). Client enforce khi render:
--    presence của peer chỉ hiện khi CẢ HAI show_presence = true (mình +
--    peer). Cột chỉ là cờ boolean metadata (như notify_prefs — 0035), đọc
--    qua profiles_select sẵn có (0002), không nhạy cảm.
-- 2. send_typing: tắt → client không phát typing indicator; thuần
--    client-side, cùng mô hình show_presence.
-- 3. about (bio): plaintext ≤ 140 ký tự — profile metadata như display_name
--    / avatar_emoji (không phải nội dung E2E, không cần encrypt).
-- 4. user_reports: AI CŨNG report AI (con report được cả ba mẹ mình — đây là
--    tín hiệu cho điều phối, KHÔNG chặn pair như user_blocks 0017). TARGET
--    KHÔNG BAO GIỜ đọc được report chống mình (không có policy nào trên
--    target_id — chống trả thù / gây áp lực nạn nhân).
-- 5. REPORT PUSH TỚI BA MẸ CỦA REPORTER NẾU REPORTER LÀ CON: service/client
--    đọc row mới → reporter là child (is_child) → push cho các user mà
--    is_parent_of(parent, reporter_id) (chỉ dad/mom theo 0033 — ông/bà
--    family_member KHÔNG nhận, cũng KHÔNG đọc được qua ur_select). Parent
--    đọc row report của con mình để giám sát minh bạch (pattern ub_select
--    0017). Reporter là adult → không push, chỉ lưu lại cho moderation.
-- 6. status ('new' → 'reviewed' / 'dismissed'): moderation đổi qua SERVICE
--    ROLE — không có policy update/delete → client deny-by-default.

-- ============ (1) profiles: presence / typing / bio ============
alter table public.profiles
  add column if not exists show_presence boolean not null default true,
  add column if not exists send_typing boolean not null default true,
  add column if not exists about text;
alter table public.profiles
  drop constraint if exists profiles_about_len_check;
alter table public.profiles
  add constraint profiles_about_len_check
  check (about is null or char_length(about) <= 140);

-- 0033 đã revoke TABLE-level UPDATE trên profiles và chỉ grant whitelist
-- cột user được sửa (0033 §6, pattern 0032) → cột MỚI không tự nằm trong
-- whitelist: PATCH từ client sẽ permission-denied. Grant 3 cột mới (grant
-- idempotent; whitelist 0033 cho các cột còn lại giữ nguyên — cột nhạy cảm
-- parent_verified* vẫn KHÔNG được grant). RLS profiles_update self-only
-- (0002) vẫn chốt ai được sửa row nào.
grant update (show_presence, send_typing, about)
  on public.profiles to authenticated, anon;

-- FIX BUG Wave 4 (bắt qua live-grant check 2026-10-01): 0035 thêm notify_prefs
-- SAU khi 0033 revoke table-level UPDATE + column-whitelist trên profiles →
-- cột không có grant → NotifySheet PATCH notify_prefs permission-denied
-- runtime ("Không lưu được"). Grant bổ sung (idempotent).
grant update (notify_prefs) on public.profiles to authenticated, anon;

-- ============ (2) user_reports ============
-- Bảng report 1 chiều reporter → target. Inline checks theo house style
-- (0001/0017/0023). Cascade theo profiles (pattern user_blocks 0017):
-- user bị xoá → mọi report dính líu (mình gửi hoặc bị report) cũng xoá.
create table if not exists public.user_reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_id   uuid not null references public.profiles(id) on delete cascade,
  reason      text not null
              check (reason in ('spam', 'harassment', 'inappropriate', 'other')),
  note        text check (note is null or char_length(note) <= 500),
  created_at  timestamptz not null default now(),
  status      text not null default 'new'
              check (status in ('new', 'reviewed', 'dismissed')),
  check (reporter_id <> target_id)
);

-- Danh sách "report của tôi" + parent list theo từng con (phục vụ push).
create index if not exists user_reports_reporter_idx
  on public.user_reports (reporter_id, created_at desc);

alter table public.user_reports enable row level security;

-- Reporter tự đọc report mình đã gửi (xem đã gửi gì); ba/mẹ đọc report của
-- con (push + giám sát). Target KHÔNG có đường đọc (chống trả thù); ông/bà
-- family_member không match is_parent_of (0033: chỉ dad/mom) → 0 row.
drop policy if exists ur_select on public.user_reports;
create policy ur_select on public.user_reports
  for select to authenticated
  using (reporter_id = auth.uid()
         or is_parent_of(auth.uid(), reporter_id));

-- Ai cũng report, nhưng chỉ HỘ CHÍNH MÌNH (reporter_id ép = auth.uid() —
-- không thể report giả mạo danh người khác).
drop policy if exists ur_insert on public.user_reports;
create policy ur_insert on public.user_reports
  for insert to authenticated
  with check (reporter_id = auth.uid());

-- KHÔNG có policy update/delete: đổi status / xoá report = service-role
-- only (moderation) — RLS deny-by-default cho mọi client.

-- ============ Smoke checks (chạy tay sau migrate — không tự động) ============
-- Ký hiệu (thay uuid thật): REPORTER_R — người report (con của PARENT_P);
-- TARGET_T — người bị report; OUTSIDER_O — authenticated không liên quan;
-- PARENT_Q — ba/mẹ của con KHÁC (không phải của REPORTER_R);
-- GRANDMA_G — family_member (ông/bà) cùng family với REPORTER_R.
--
-- S1 — Cột + defaults (user cũ không đổi behaviour):
--   select show_presence, send_typing, about
--     from profiles where id = '<REPORTER_R>';
--   -- kỳ vọng: true / true / null
--   insert into profiles (id, username) values (gen_random_uuid(), 'x')
--     returning show_presence, send_typing, about;   -- (nếu test user mới)
--   -- kỳ vọng: true / true / null; about 141 ký tự → check
--   -- profiles_about_len_check violation; 140 ký tự → OK.
--
-- S2 — Column-grant: user PATCH được 3 cột mới; whitelist 0033 không bị widen:
--   -- session REPORTER_R (qua PostgREST PATCH /profiles hoặc SQL as R):
--   update profiles set show_presence = false where id = auth.uid();
--   -- → UPDATE 1
--   update profiles set about = repeat('a', 141) where id = auth.uid();
--   -- → check constraint profiles_about_len_check violation
--   update profiles set parent_verified = false where id = auth.uid();
--   -- → permission denied (cột vẫn ngoài whitelist 0033 — không regression)
--
-- S3 — Insert hợp lệ:
--   -- session REPORTER_R:
--   insert into user_reports (reporter_id, target_id, reason, note)
--     values (auth.uid(), '<TARGET_T>', 'spam', null)
--     returning status, created_at;
--   -- → status = 'new', created_at not null
--   select * from user_reports;              -- → thấy đúng row mình vừa gửi
--
-- S4 — Self-report bị chặn (check constraint):
--   -- session REPORTER_R:
--   insert into user_reports (reporter_id, target_id, reason)
--     values (auth.uid(), auth.uid(), 'other');
--   -- → check constraint (reporter_id <> target_id) violation
--
-- S5 — Reason lạ / note quá dài bị chặn:
--   -- session REPORTER_R:
--   insert into user_reports (reporter_id, target_id, reason)
--     values (auth.uid(), '<TARGET_T>', 'hate');
--   -- → check constraint (reason in 'spam','harassment','inappropriate',
--   --   'other') violation
--   insert into user_reports (reporter_id, target_id, reason, note)
--     values (auth.uid(), '<TARGET_T>', 'other', repeat('a', 501));
--   -- → check constraint (note ≤ 500) violation
--
-- S6 — RLS isolation — SELECT:
--   -- session REPORTER_R: select * from user_reports;
--   --   → thấy row của MÌNH (S3)
--   -- session PARENT_P:   select * from user_reports;
--   --   → thấy row con (S3) — push + giám sát minh bạch
--   -- session TARGET_T:   select * from user_reports;
--   --   → 0 row (target không thấy report chống mình — kể cả reporter là ai)
--   -- session OUTSIDER_O: select * from user_reports;
--   --   → 0 row
--   -- session PARENT_Q:   select * from user_reports;
--   --   → 0 row (REPORTER_R không phải con PARENT_Q — is_parent_of false)
--   -- session GRANDMA_G:  select * from user_reports;
--   --   → 0 row (family_member không match is_parent_of — 0033)
--
-- S7 — Report giả mạo danh người khác bị chặn:
--   -- session OUTSIDER_O:
--   insert into user_reports (reporter_id, target_id, reason)
--     values ('<REPORTER_R>', '<TARGET_T>', 'spam');
--   -- → RLS violation (ur_insert with check reporter_id = auth.uid())
--
-- S8 — KHÔNG update/delete cho client (service-role only):
--   -- session REPORTER_R (hoặc PARENT_P):
--   update user_reports set status = 'dismissed' where reporter_id = auth.uid();
--   delete from user_reports;
--   -- → đều RLS violation (không có policy update/delete)
--   -- service role (bypass RLS): update ... set status = 'reviewed' OK;
--   -- status ngoài ('new','reviewed','dismissed') → check violation.
