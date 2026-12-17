-- 0017_privacy_blocks.sql — user blocks + read-receipts preference
--
-- 1. profiles.send_read_receipts: parent tự quyết có gửi "đã xem" không.
--    Con KHÔNG có quyền tắt (giám sát) — UI ẩn toggle, markRead luôn gửi
--    khi role=child (client gate; cờ này chỉ lưu preference của adult).
-- 2. user_blocks: block 1 chiều; áp dụng cả 2 chiều trong DM — một bên
--    block thì DM đó không ai gửi được nữa (msg_insert deny).
--    Con không được block ba mẹ (giám sát không bypass được).
-- 3. msg_insert thêm check is_blocked_in_dm — security definer để subquery
--    đọc user_blocks bypass RLS (blocked user không được thấy mình bị block).

-- ============ profiles preference ============
alter table public.profiles
  add column if not exists send_read_receipts boolean not null default true;

-- ============ user_blocks ============
create table if not exists public.user_blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create index if not exists user_blocks_blocked_idx
  on public.user_blocks (blocked_id);

alter table public.user_blocks enable row level security;

-- Blocker đọc list của mình; parent đọc list của con (giám sát minh bạch).
-- Người BỊ block không thấy — đúng convention (WhatsApp không báo).
create policy ub_select on public.user_blocks
  for select to authenticated
  using (blocker_id = auth.uid()
         or is_parent_of(auth.uid(), blocker_id));

create policy ub_insert on public.user_blocks
  for insert to authenticated
  with check (blocker_id = auth.uid()
              -- con không block được cha/mẹ của mình
              and not is_parent_of(blocked_id, auth.uid()));

create policy ub_delete on public.user_blocks
  for delete to authenticated
  using (blocker_id = auth.uid());

-- ============ helper: conv DM có pair-block giữa sender và peer? ============
create or replace function public.is_blocked_in_dm(
  p_conv uuid,
  p_uid uuid default auth.uid()
)
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists (
    select 1
    from public.conversations c
    join public.conversation_members cm
      on cm.conversation_id = c.id
     and cm.user_id <> p_uid
    join public.user_blocks b
      on (b.blocker_id = p_uid and b.blocked_id = cm.user_id)
      or (b.blocked_id = p_uid and b.blocker_id = cm.user_id)
    where c.id = p_conv and c.type = 'dm'
  );
end
$$;

-- ============ msg_insert: deny DM có block ============
drop policy if exists msg_insert on public.messages;
create policy msg_insert on public.messages
  for insert to authenticated
  with check (
    is_conv_member(conversation_id)
    and sender_id = auth.uid()
    and not is_quiet_blocked(auth.uid())
    and not is_blocked_in_dm(conversation_id, auth.uid()));
