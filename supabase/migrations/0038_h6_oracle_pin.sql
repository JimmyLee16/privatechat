-- 0038_h6_oracle_pin.sql — đóng authorization oracle của bộ helper is_*
-- (Security audit 2026-10-01 finding H6 — HIGH)
--
-- VẤN ĐỀ: mọi helper is_* là SECURITY DEFINER trong schema public + grant
-- EXECUTE mặc định cho PUBLIC → PostgREST expose /rpc/is_parent_of... với
-- THAM SỐ TÙY Ý → attacker liệt kê social graph toàn app: danh bạ đầy đủ
-- của mọi trẻ (is_approved_contact), ai là con của ai (is_parent_of),
-- membership mọi conv (is_conv_member)... — recon hoàn hảo cho grooming.
--
-- GIẢI PHÁP (2 tầng, theo khuyến nghị audit):
-- 1. Schema `rls` — KHÔNG nằm trong exposed schemas của PostgREST → hàm
--    trong đó không gọi được qua /rpc/ dù có grant execute. Policy + hàm
--    definer nội bộ vẫn gọi bình thường.
-- 2. `rls.is_child` + `rls.is_parent_of`: bản KHÔNG pin cho các chỗ hợp lệ
--    cần kiểm uid KHÁC (cm_insert peer-checks, ub_insert chặn con block
--    ba mẹ, get_or_create_dm/request_group_member peer branch).
-- 3. Public is_*: PIN — chỉ trả kết quả khi uid được kiểm = auth.uid()
--    (hoặc 1 trong 2 đầu của quan hệ đôi). Policy nào cần uid khác → đã
--    chuyển sang rls.* trong migration này (đã rà TOÀN BỘ pg_policies:
--    chỉ ub_insert + cm_insert + 2 hàm definer cần đổi).
--
-- ĐÃ RÀ (verify trước khi viết): mọi policy khác đều gọi is_*(..., auth.uid())
-- hoặc default → pin không phá. realtime.* policies dùng default ✓.
-- Service role không gọi các hàm này qua SQL (routes dùng query trực tiếp)
-- → guard `is distinct from auth.uid()` an toàn với service context.

create schema if not exists rls;

-- ============ (1) Bản không-pin trong schema rls ============
create or replace function rls.is_child(p_uid uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists(select 1 from family_members
                where user_id = p_uid and role = 'child');
end $$;

create or replace function rls.is_parent_of(p_parent uuid, p_child uuid)
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists(
    select 1 from family_members c
    join family_members p on p.family_id = c.family_id
    where c.user_id = p_child and c.role = 'child'
      and p.user_id = p_parent and p.role in ('dad', 'mom'));
end $$;

-- Policy evaluate với quyền current user → authenticated cần EXECUTE;
-- PostgREST không expose schema `rls` nên /rpc/ không tới được.
grant execute on function rls.is_child(uuid) to authenticated;
grant execute on function rls.is_parent_of(uuid, uuid) to authenticated;

-- ============ (2) Public is_*: pin theo auth.uid() ============

create or replace function public.is_child(p_uid uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  -- PIN (H6): chỉ tự kiểm tra chính mình. Peer-check → rls.is_child.
  if p_uid is distinct from auth.uid() then
    return false;
  end if;
  return exists(select 1 from family_members
                where user_id = p_uid and role = 'child');
end $$;

create or replace function public.is_parent_of(p_parent uuid, p_child uuid)
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  -- PIN (H6): p_parent phải là chính caller → hết oracle "ai là cha của ai".
  if p_parent is distinct from auth.uid() then
    return false;
  end if;
  return exists(
    select 1 from family_members c
    join family_members p on p.family_id = c.family_id
    where c.user_id = p_child and c.role = 'child'
      and p.user_id = p_parent and p.role in ('dad', 'mom'));
end $$;

create or replace function public.is_parent_of_member(p_conv uuid, p_parent uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_parent is distinct from auth.uid() then
    return false;
  end if;
  return exists(
    select 1 from conversation_members cm
    join family_members c on c.user_id = cm.user_id and c.role = 'child'
    join family_members p on p.family_id = c.family_id
                         and p.role in ('dad', 'mom') and p.user_id = p_parent
    where cm.conversation_id = p_conv);
end $$;

create or replace function public.is_conv_member(p_conv uuid, p_uid uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_uid is distinct from auth.uid() then
    return false;
  end if;
  return exists(select 1 from conversation_members
                where conversation_id = p_conv and user_id = p_uid);
end $$;

create or replace function public.is_conv_creator(p_conv uuid, p_uid uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_uid is distinct from auth.uid() then
    return false;
  end if;
  return exists(select 1 from conversations
                where id = p_conv and created_by = p_uid);
end $$;

create or replace function public.is_conv_approval_pending(p_conv uuid)
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  -- PIN (H6): chỉ member của conv (hoặc parent-of-member) mới đọc được cờ
  -- chặn dò trạng thái pending của conv người khác bằng UUID.
  if not (is_conv_member(p_conv) or is_parent_of_member(p_conv)) then
    return false;
  end if;
  return coalesce(
    (select approval_pending from conversations where id = p_conv),
    false);
end $$;

create or replace function public.is_approved_contact(p_child uuid, p_contact uuid)
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  -- PIN (H6): ít nhất 1 đầu của cặp phải là chính caller → hết oracle
  -- "danh bạ đầy đủ của trẻ bất kỳ".
  if p_child is distinct from auth.uid()
     and p_contact is distinct from auth.uid() then
    return false;
  end if;
  return exists(select 1 from approved_contacts
                where child_id = p_child and contact_id = p_contact);
end $$;

create or replace function public.is_quiet_blocked(p_uid uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_uid is distinct from auth.uid() then
    return false;
  end if;
  return coalesce((
    select quiet_hours_enabled
       and (quiet_days is null
            or (extract(isodow from (now() at time zone quiet_timezone))::int % 7)
               = any(quiet_days))
       and case when quiet_from <= quiet_to
                then (now() at time zone quiet_timezone)::time
                     between quiet_from and quiet_to
                else (now() at time zone quiet_timezone)::time >= quiet_from
                  or (now() at time zone quiet_timezone)::time <= quiet_to
           end
    from child_controls where child_id = p_uid), false);
end $$;

create or replace function public.same_family(p_a uuid, p_b uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_a is distinct from auth.uid() and p_b is distinct from auth.uid() then
    return false;
  end if;
  return exists(
    select 1 from family_members a
    join family_members b on b.family_id = a.family_id
    where a.user_id = p_a and b.user_id = p_b);
end $$;

create or replace function public.is_family_member(p_family uuid, p_uid uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_uid is distinct from auth.uid() then
    return false;
  end if;
  return exists(select 1 from family_members
                where family_id = p_family and user_id = p_uid);
end $$;

create or replace function public.is_family_parent(p_family uuid, p_uid uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_uid is distinct from auth.uid() then
    return false;
  end if;
  return exists(select 1 from family_members
                where family_id = p_family and user_id = p_uid
                  and role in ('dad', 'mom'));
end $$;

create or replace function public.shares_conversation_with(p_other uuid, p_me uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_me is distinct from auth.uid() then
    return false;
  end if;
  return exists(
    select 1 from conversation_members a
    join conversation_members b on b.conversation_id = a.conversation_id
    where a.user_id = p_me and b.user_id = p_other);
end $$;

create or replace function public.is_blocked_in_dm(p_conv uuid, p_uid uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_uid is distinct from auth.uid() then
    return false;
  end if;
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
end $$;

-- ============ (3) get_or_create_dm + request_group_member: peer-checks → rls.* ============
-- Copy VERBATIM từ bản live (đã đối chiếu pg_get_functiondef 2026-10-01),
-- chỉ thay is_child(p_peer)/is_child(p_user) → rls.is_child(...) (3 + 2 chỗ).

create or replace function public.get_or_create_dm(p_peer uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_key text;
  v_conv uuid;
  v_pending boolean;
  v_peer_name text;
  v_peer_emoji text;
begin
  if v_me is null then raise exception 'unauthorized'; end if;
  if p_peer is null or p_peer = v_me then raise exception 'invalid_peer'; end if;

  if exists(
    select 1 from user_blocks b
    where (b.blocker_id = v_me and b.blocked_id = p_peer)
       or (b.blocked_id = v_me and b.blocker_id = p_peer)
  ) then
    raise exception 'blocked';
  end if;

  v_key := least(v_me::text, p_peer::text) || ':' || greatest(v_me::text, p_peer::text);

  select id, approval_pending into v_conv, v_pending
    from conversations where dm_key = v_key;

  if v_conv is not null and v_pending then
    if exists(
      select 1 from contact_requests
      where conversation_id = v_conv and child_id = v_me
    ) then
      insert into conversation_members (conversation_id, user_id, role)
      values (v_conv, v_me, 'admin')
      on conflict (conversation_id, user_id) do nothing;
      if not exists(
        select 1 from contact_requests
        where conversation_id = v_conv and child_id = v_me
          and status = 'pending'
      ) then
        insert into contact_requests (child_id, contact_id, conversation_id)
        values (v_me, p_peer, v_conv);
      end if;
      if rls.is_child(p_peer) and not exists(
        select 1 from contact_requests
        where conversation_id = v_conv and child_id = p_peer
          and status = 'pending'
      ) then
        insert into contact_requests (child_id, contact_id, conversation_id)
        values (p_peer, v_me, v_conv);
      end if;
      return v_conv;
    elsif is_conv_member(v_conv, v_me) then
      return v_conv;
    else
      raise exception 'pending_approval';
    end if;
  end if;

  if not (
    same_family(v_me, p_peer)
    or (not is_child(v_me) and not rls.is_child(p_peer))
    or (is_child(v_me) and is_approved_contact(v_me, p_peer))
    or (rls.is_child(p_peer) and is_approved_contact(p_peer, v_me))
  ) then
    if v_conv is not null then
      raise exception 'not_allowed';
    end if;

    if not is_child(v_me) and not rls.is_child(p_peer) then
      raise exception 'not_allowed';
    end if;

    select display_name, avatar_emoji into v_peer_name, v_peer_emoji
      from profiles where id = p_peer;

    if not is_child(v_me) then
      insert into conversations
        (id, type, dm_key, created_by, name, avatar_emoji, approval_pending)
      values
        (gen_random_uuid(), 'dm', v_key, v_me, v_peer_name, v_peer_emoji, true)
      returning id into v_conv;
      insert into conversation_members (conversation_id, user_id, role)
      values (v_conv, v_me, 'admin'), (v_conv, p_peer, 'member');
      insert into contact_requests (child_id, contact_id, conversation_id)
      values (p_peer, v_me, v_conv);
      return v_conv;
    end if;

    if rls.is_child(p_peer) then
      insert into conversations
        (id, type, dm_key, created_by, name, avatar_emoji, approval_pending)
      values
        (gen_random_uuid(), 'dm', v_key, v_me, v_peer_name, v_peer_emoji, true)
      returning id into v_conv;
      insert into conversation_members (conversation_id, user_id, role)
      values (v_conv, v_me, 'admin'), (v_conv, p_peer, 'member');
      insert into contact_requests (child_id, contact_id, conversation_id)
      values (v_me, p_peer, v_conv), (p_peer, v_me, v_conv);
      return v_conv;
    end if;

    insert into conversations
      (id, type, dm_key, created_by, name, avatar_emoji, approval_pending)
    values
      (gen_random_uuid(), 'dm', v_key, v_me, v_peer_name, v_peer_emoji, true)
    returning id into v_conv;
    insert into conversation_members (conversation_id, user_id, role)
    values (v_conv, v_me, 'admin');
    insert into contact_requests (child_id, contact_id, conversation_id)
    values (v_me, p_peer, v_conv);
    return v_conv;
  end if;

  if v_conv is not null then
    insert into conversation_members (conversation_id, user_id, role)
    values (v_conv, v_me, 'admin'), (v_conv, p_peer, 'member')
    on conflict (conversation_id, user_id) do nothing;
    return v_conv;
  end if;

  begin
    insert into conversations (id, type, dm_key, created_by)
    values (gen_random_uuid(), 'dm', v_key, v_me)
    returning id into v_conv;
  exception when unique_violation then
    select id into v_conv from conversations where dm_key = v_key;
  end;

  insert into conversation_members (conversation_id, user_id, role)
  values (v_conv, v_me, 'admin'), (v_conv, p_peer, 'member')
  on conflict (conversation_id, user_id) do nothing;
  return v_conv;
end $$;

create or replace function public.request_group_member(p_conv uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_inserted boolean := false;
begin
  if v_me is null then raise exception 'unauthorized'; end if;
  if p_conv is null or p_user is null or p_user = v_me then
    raise exception 'invalid_peer';
  end if;

  if not exists(
    select 1 from conversation_members
    where conversation_id = p_conv and user_id = v_me
  ) then
    raise exception 'not_member';
  end if;

  if exists(
    select 1 from conversation_members
    where conversation_id = p_conv and user_id = p_user
  ) then
    raise exception 'already_member';
  end if;

  if same_family(v_me, p_user)
     or is_approved_contact(p_user, v_me)
     or is_approved_contact(v_me, p_user)
     or (not is_child(v_me) and not rls.is_child(p_user)) then
    raise exception 'not_needed';
  end if;

  if is_child(v_me) then
    if exists(
      select 1 from contact_requests
      where conversation_id = p_conv and child_id = v_me
        and contact_id = p_user and status = 'pending'
    ) then
      raise exception 'already_pending';
    end if;
    insert into contact_requests (child_id, contact_id, conversation_id)
    values (v_me, p_user, p_conv);
    v_inserted := true;
  end if;

  if rls.is_child(p_user) then
    if exists(
      select 1 from contact_requests
      where conversation_id = p_conv and child_id = p_user
        and contact_id = v_me and status = 'pending'
    ) then
      raise exception 'already_pending';
    end if;
    insert into contact_requests (child_id, contact_id, conversation_id)
    values (p_user, v_me, p_conv);
    v_inserted := true;
  end if;

  if not v_inserted then
    raise exception 'not_needed';
  end if;
end $$;

-- ============ (4) 2 policy cần uid ≠ auth.uid() → chuyển rls.* ============

-- ub_insert: chặn CON block BA MẸ mình — is_parent_of(blocked_id, auth.uid())
-- có p_parent = blocked_id (≠ caller) → bắt buộc dùng bản không-pin.
drop policy if exists ub_insert on public.user_blocks;
create policy ub_insert on public.user_blocks
  for insert to authenticated
  with check (
    blocker_id = auth.uid()
    and not rls.is_parent_of(blocked_id, auth.uid())
  );

-- cm_insert: nhánh child↔child cần is_child(user_id) với user_id = PEER.
-- (Copy VERBATIM từ pg_policies live + thay 2 chỗ is_child(user_id).)
drop policy if exists cm_insert on public.conversation_members;
create policy cm_insert on public.conversation_members
  for insert to authenticated
  with check (
    (
      user_id = auth.uid() and is_conv_creator(conversation_id)
    ) or (
      (is_conv_member(conversation_id) or is_conv_creator(conversation_id))
      and (
        same_family(auth.uid(), user_id)
        or (not rls.is_child(user_id) and not is_child(auth.uid()))
        or (is_child(auth.uid()) and is_approved_contact(auth.uid(), user_id))
        or (rls.is_child(user_id) and is_approved_contact(user_id, auth.uid()))
      )
    )
  );

-- ============ Smoke checks (chạy tay sau migrate) ============
-- O1 — Oracle đóng: JWT của ATTACKER_A:
--   select is_parent_of('<uuid nạn nhân>', '<uuid con nạn nhân>');  -- → false (pin)
--   select is_approved_contact('<con khác>', '<contact khác>');     -- → false (pin)
--   select is_conv_member('<conv lạ>');                            -- → false (pin)
--   select is_child('<uid khác>');                                 -- → false (pin)
-- O2 — Chính chủ vẫn chạy: JWT của user U (row thật của U):
--   select is_child();  -- đúng (self)
--   select is_parent_of(auth.uid(), '<con mình>');  -- đúng
-- O3 — rls không qua /rpc/: POST /rest/v1/rpc/is_child → 404 (schema rls
--   không exposed); SQL nội bộ policy vẫn chạy (cm_insert flow con thêm
--   bạn đã duyệt vào group).
-- O4 — ub_insert: con thử insert user_blocks (blocker=me, blocked=ba mình)
--   → RLS violation (rls.is_parent_of không-pin vẫn chặn đúng).
-- O5 — get_or_create_dm T1/T2/T3 flow (smoke 0029 vẫn pass).
