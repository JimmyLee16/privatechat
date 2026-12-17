-- 0024_game_lobby.sql — sảnh chung: phòng game công khai trong vòng quen biết
--
-- Phòng public không cần conversation: conversation_id nullable. Lobby scope
-- KHÔNG phải "toàn internet" — chỉ contact đã duyệt (2 chiều) + cùng family
-- thấy/join được (is_game_lobby_peer). Host chọn join_mode khi tạo phòng:
-- 'open' = ai vào chiếm ghế chơi luôn; 'confirm' = joiner claim ghế nhưng
-- phải chờ host (p1) active — trigger enforce_game_join_confirm chặn joiner
-- tự duyệt server-side.
--
-- Realtime: lobby subscribe postgres_changes trên `pgc:lobby` filter
-- visibility=eq.public — row-level vẫn do RLS lọc theo JWT subscriber.
-- Spectate gần như free: gm_select = "session đó đọc được" (RLS lồng nhau
-- áp cho inner select) → mọi người trong scope xem được ván đang đánh.

-- ============ schema delta ============
alter table public.game_sessions
  alter column conversation_id drop not null;
alter table public.game_moves
  alter column conversation_id drop not null;

alter table public.game_sessions
  add column if not exists visibility text
    not null default 'private' check (visibility in ('private','public')),
  add column if not exists join_mode text
    not null default 'open' check (join_mode in ('open','confirm'));

create index if not exists game_sessions_lobby_idx
  on public.game_sessions (visibility, status, created_at desc);

-- ============ helpers ============

-- Tôi có quan hệ quen biết được-duyệt với creator không: cùng family HOẶC
-- approved_contacts 1 trong 2 chiều (cha mẹ duyệt cặp chat của con).
create or replace function public.is_game_lobby_peer(p_creator uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_creator = auth.uid()
     or exists (select 1 from public.family_members a
                join public.family_members b using (family_id)
                where a.user_id = auth.uid() and b.user_id = p_creator)
     or exists (select 1 from public.approved_contacts ac
                where (ac.child_id = auth.uid() and ac.contact_id = p_creator)
                   or (ac.child_id = p_creator and ac.contact_id = auth.uid()));
$$;

-- Confirm mode: chỉ host (p1) được đổi pending → active. auth.uid() null
-- (service/migration context) → bỏ qua check.
create or replace function public.enforce_game_join_confirm()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status = 'pending' and new.status = 'active'
     and old.join_mode = 'confirm'
     and auth.uid() is not null
     and auth.uid() is distinct from old.p1_id then
    raise exception 'host_only_confirm';
  end if;
  return new;
end $$;

drop trigger if exists trg_game_join_confirm on public.game_sessions;
create trigger trg_game_join_confirm
  before update on public.game_sessions
  for each row execute function public.enforce_game_join_confirm();

-- ============ RLS rebuild ============

drop policy if exists gs_select on public.game_sessions;
-- Private: member conv + parent-of-member (như 0023). Public: lobby peer của
-- host, hoặc là player trong ván, hoặc parent của 1 trong 2 player (monitor).
create policy gs_select on public.game_sessions
  for select to authenticated
  using (
    is_conv_member(conversation_id)
    or is_parent_of_member(conversation_id)
    or (visibility = 'public' and (
         is_game_lobby_peer(created_by)
         or auth.uid() in (p1_id, p2_id)
         or is_parent_of(auth.uid(), p1_id)
         or is_parent_of(auth.uid(), p2_id)))
  );

drop policy if exists gs_insert on public.game_sessions;
create policy gs_insert on public.game_sessions
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and p1_id = auth.uid()
    and not is_quiet_blocked(auth.uid())
    and (
      (visibility = 'private'
        and conversation_id is not null
        and is_conv_member(conversation_id)
        and not is_conv_approval_pending(conversation_id))
      or (visibility = 'public' and conversation_id is null)
    ));

drop policy if exists gs_update on public.game_sessions;
-- Players update mọi lúc; pending: member conv (private) hoặc lobby peer
-- (public) update được → claim ghế / cancel / withdraw / host duyệt.
create policy gs_update on public.game_sessions
  for update to authenticated
  using (
    auth.uid() in (p1_id, p2_id)
    or (status = 'pending' and (
         is_conv_member(conversation_id)
         or (visibility = 'public' and is_game_lobby_peer(created_by))))
  )
  with check (
    auth.uid() in (p1_id, p2_id)
    or (status = 'cancelled' and (
         is_conv_member(conversation_id)
         or (visibility = 'public' and is_game_lobby_peer(created_by))))
  );

drop policy if exists gm_select on public.game_moves;
-- Move đọc được ⟺ session đó đọc được (inner select chịu RLS của
-- game_sessions → gọn cả private lẫn public lẫn spectate).
create policy gm_select on public.game_moves
  for select to authenticated
  using (exists (select 1 from public.game_sessions s
                 where s.id = game_moves.session_id));

drop policy if exists gm_insert on public.game_moves;
-- Public session: conversation_id null → bỏ conv check (guard thật là
-- player-of-active phía dưới). Private giữ nguyên.
create policy gm_insert on public.game_moves
  for insert to authenticated
  with check (
    player_id = auth.uid()
    and (conversation_id is null or is_conv_member(conversation_id))
    and not is_quiet_blocked(auth.uid())
    and exists (select 1 from public.game_sessions s
                where s.id = session_id
                  and s.status = 'active'
                  and auth.uid() in (s.p1_id, s.p2_id)));
