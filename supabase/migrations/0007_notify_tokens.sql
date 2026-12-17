-- 0007_notify_tokens.sql — per-user token cho GET /api/notify/check (iOS Shortcuts)
--
-- Design choice: bảng riêng thay vì cột trên profiles, vì profiles_select mở cho
-- mọi authenticated (cần đọc pubkey của nhau) → cột token trên profiles sẽ leak
-- token của người khác. Bảng riêng RLS owner-only; route check tra token bằng
-- service role.
--
-- Token = random hex/uuid do client hoặc API sinh (vd crypto.randomUUID()).
-- Owner đọc/tạo/rotate/xoá token của mình; /api/notify/check?key=<token>
-- trả {unread, pending_requests, missed_calls} — chỉ counts, không content.

create table if not exists notify_tokens (
  user_id    uuid primary key references profiles(id) on delete cascade,
  token      text not null unique,
  label      text,                                -- vd 'iPhone Shortcuts'
  created_at timestamptz not null default now()
);

alter table notify_tokens enable row level security;

create policy nt_select on notify_tokens
  for select to authenticated using (user_id = auth.uid());
create policy nt_insert on notify_tokens
  for insert to authenticated with check (user_id = auth.uid());
create policy nt_update on notify_tokens
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy nt_delete on notify_tokens
  for delete to authenticated using (user_id = auth.uid());
