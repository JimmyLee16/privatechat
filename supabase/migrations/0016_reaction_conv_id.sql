-- 0016_reaction_conv_id.sql — denormalize conv_id lên message_reactions
--
-- Vấn đề: postgres_changes subscription trên conv:{id} không filter được theo
-- conv (bảng chỉ có message_id) → mở 1 chat mà nhận reaction của MỌI conv mình
-- tham gia (RLS mr_select vẫn chặn conv lạ — fan-out thừa chứ không lộ quyền),
-- và mỗi reaction row phải eval exists(join messages) per-subscriber.
--
-- Fix: cột conv_id điền bằng trigger từ messages (client không gửi → không gian
-- lận được) → subscription filter conv_id=eq → fan-out đúng 1 conv + RLS eval
-- qua index thay vì join.

alter table public.message_reactions
  add column if not exists conv_id uuid references public.conversations(id) on delete cascade;

-- Backfill rows cũ
update public.message_reactions r
   set conv_id = m.conversation_id
  from public.messages m
 where r.message_id = m.id
   and r.conv_id is null;

-- Auto-fill trước insert — chạy trước WITH CHECK nên mr_insert thấy được conv_id.
create or replace function public.set_reaction_conv()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select conversation_id into new.conv_id
    from public.messages
   where id = new.message_id;
  return new;
end $$;

drop trigger if exists trg_reaction_conv on public.message_reactions;
create trigger trg_reaction_conv
  before insert on public.message_reactions
  for each row execute function public.set_reaction_conv();

-- Message không tồn tại → conv_id null → not-null chặn luôn (trước đây FK bắt).
alter table public.message_reactions
  alter column conv_id set not null;

create index if not exists message_reactions_conv_idx
  on public.message_reactions (conv_id);

-- RLS dùng cột trực tiếp — bỏ exists(join messages).
drop policy if exists mr_select on public.message_reactions;
create policy mr_select on public.message_reactions
  for select to authenticated
  using (is_conv_member(conv_id) or is_parent_of_member(conv_id));

drop policy if exists mr_insert on public.message_reactions;
create policy mr_insert on public.message_reactions
  for insert to authenticated
  with check (user_id = auth.uid() and is_conv_member(conv_id));
