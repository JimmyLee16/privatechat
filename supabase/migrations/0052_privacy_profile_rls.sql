-- 0052_privacy_profile_rls.sql — W2-I: profile directory + privacy RLS
-- Contract: docs/security-performance-audit-2026-11-18.md §18 W2-I.
-- KHÔNG apply từ lane lên remote. Coordinator apply sau 0046→0051 rồi chạy
-- scripts/qa/w2i-privacy.sql trên local/staging và security/performance advisors.

-- ============ 1. profiles: relationship-scoped SELECT =======================
-- Helper nằm trong schema rls (không expose qua PostgREST). Ngoài self/shared
-- conv/same-family/approved contacts, giữ các parent links cần cho màn duyệt,
-- monitor và unwrap sender-key: approved contact của con, counterpart trong
-- contact_request và member cùng conv với con.
create schema if not exists rls;
revoke usage on schema rls from public, anon;
grant usage on schema rls to authenticated, service_role;

create or replace function rls.profile_visible(p_profile uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and p_profile is not null
    and (
      p_profile = (select auth.uid())

      -- Người cùng bất kỳ conversation nào với caller (DM/group).
      or exists (
        select 1
          from public.conversation_members mine
          join public.conversation_members peer
            on peer.conversation_id = mine.conversation_id
         where mine.user_id = (select auth.uid())
           and peer.user_id = p_profile
      )

      -- Mọi role cùng family (dad/mom/child/family_member).
      or exists (
        select 1
          from public.family_members mine
          join public.family_members peer
            on peer.family_id = mine.family_id
         where mine.user_id = (select auth.uid())
           and peer.user_id = p_profile
      )

      -- Approved contact ở cả hai chiều (child→contact và contact→child).
      or exists (
        select 1
          from public.approved_contacts ac
         where (ac.child_id = (select auth.uid())
                and ac.contact_id = p_profile)
            or (ac.contact_id = (select auth.uid())
                and ac.child_id = p_profile)
      )

      -- Parent đọc approved contacts của con (lobby/monitor + key wrap).
      or exists (
        select 1
          from public.approved_contacts ac
         where ac.contact_id = p_profile
           and exists (
             select 1
               from public.family_members child
               join public.family_members parent
                 on parent.family_id = child.family_id
              where child.user_id = ac.child_id
                and child.role = 'child'
                and parent.user_id = (select auth.uid())
                and parent.role in ('dad', 'mom')
           )
      )

      -- Counterpart trong request (pending + lịch sử quyết định) và parent của
      -- child sở hữu request. Giữ profile cho danh bạ pending/approval UI.
      or exists (
        select 1
          from public.contact_requests cr
         where (cr.child_id = (select auth.uid())
                and cr.contact_id = p_profile)
            or (cr.contact_id = (select auth.uid())
                and cr.child_id = p_profile)
            or (cr.contact_id = p_profile and exists (
              select 1
                from public.family_members child
                join public.family_members parent
                  on parent.family_id = child.family_id
               where child.user_id = cr.child_id
                 and child.role = 'child'
                 and parent.user_id = (select auth.uid())
                 and parent.role in ('dad', 'mom')
            ))
      )

      -- Parent-monitor đọc profile/public key của member cùng conv với con,
      -- kể cả khi parent không phải conversation member.
      or exists (
        select 1
          from public.family_members parent
          join public.family_members child
            on child.family_id = parent.family_id
          join public.conversation_members child_cm
            on child_cm.user_id = child.user_id
          join public.conversation_members peer_cm
            on peer_cm.conversation_id = child_cm.conversation_id
         where parent.user_id = (select auth.uid())
           and parent.role in ('dad', 'mom')
           and child.role = 'child'
           and peer_cm.user_id = p_profile
      )
    )
$$;

revoke execute on function rls.profile_visible(uuid) from public, anon;
grant execute on function rls.profile_visible(uuid)
  to authenticated, service_role;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (rls.profile_visible(id));

-- ============ 2. Directory RPC: minimal projection, no global listing =======
-- Query rỗng chỉ trả các profile đã có quan hệ ở trên. Stranger chỉ exact
-- username case-insensitive; prefix username/display_name chỉ trong quan hệ
-- visible. KHÔNG trả identity key, preferences hay verified metadata.
create or replace function public.get_directory_profiles(p_query text default '')
returns table(
  id uuid,
  username text,
  display_name text,
  avatar_emoji text,
  avatar_bg text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_query text := btrim(coalesce(p_query, ''));
  v_pattern text;
begin
  if v_me is null then
    raise exception 'unauthorized';
  end if;
  if char_length(v_query) > 64 then
    raise exception 'query_too_long';
  end if;

  if v_query = '' then
    return query
      select p.id, p.username::text, p.display_name,
             p.avatar_emoji, p.avatar_bg
        from public.profiles p
       where p.id <> v_me
         and rls.profile_visible(p.id)
       order by p.username
       limit 30;
    return;
  end if;

  -- Escape LIKE metacharacters: '%' hoặc '_' không được trở thành global list.
  v_pattern := replace(v_query, '\', '\\');
  v_pattern := replace(v_pattern, '%', '\%');
  v_pattern := replace(v_pattern, '_', '\_');

  return query
    select p.id, p.username::text, p.display_name,
           p.avatar_emoji, p.avatar_bg
      from public.profiles p
     where p.id <> v_me
       and (
         lower(p.username::text) = lower(v_query)
         or (
           rls.profile_visible(p.id)
           and (
             p.username::text ilike v_pattern || '%' escape '\'
             or p.display_name ilike v_pattern || '%' escape '\'
           )
         )
       )
     order by
       case
         when lower(p.username::text) = lower(v_query) then 0
         when p.username::text ilike v_pattern || '%' escape '\' then 1
         else 2
       end,
       p.username
     limit 30;
end
$$;

revoke execute on function public.get_directory_profiles(text)
  from public, anon;
grant execute on function public.get_directory_profiles(text)
  to authenticated, service_role;

-- ============ 3. families.invite_code: secret chỉ qua parent RPC ============
-- Column-level REVOKE không thắng table-level GRANT: phải revoke SELECT cả bảng
-- rồi grant lại projection không có secret (pattern 0032/0033). Client không
-- còn đường PATCH root/code/expiry/created_by; service_role rotate/redeem giữ nguyên.
revoke select on public.families from authenticated, anon;
grant select (id, name, invite_expires_at, created_by, created_at)
  on public.families to authenticated;
drop policy if exists families_update on public.families;
revoke update on public.families from authenticated, anon;

create or replace function public.get_family_invite_code(p_family uuid)
returns table(code text, expires_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception 'unauthorized';
  end if;

  -- Chỉ dad/mom của đúng family. family_member/child/stranger đều not_parent.
  if not exists (
    select 1 from public.family_members fm
     where fm.family_id = p_family
       and fm.user_id = v_me
       and fm.role in ('dad', 'mom')
  ) then
    raise exception 'not_parent';
  end if;

  -- Co-parent không cần operator verify; ROOT của family phải còn verified,
  -- khớp getOrCreateParentFamily/decide_family_invite ở final-state W1-A.
  if not exists (
    select 1
      from public.families f
      join public.profiles root on root.id = f.created_by
     where f.id = p_family
       and root.parent_verified = true
  ) then
    raise exception 'family_not_verified';
  end if;

  return query
    select f.invite_code, f.invite_expires_at
      from public.families f
     where f.id = p_family;
end
$$;

revoke execute on function public.get_family_invite_code(uuid)
  from public, anon;
grant execute on function public.get_family_invite_code(uuid)
  to authenticated, service_role;

-- ============ 4. conversation_members: non-creator không tự cấp admin =======
-- Copy final-state 0038 và thêm role guard. Bootstrap creator vẫn admin; creator
-- vẫn có thể chỉ định admin khác. Non-creator chỉ insert role='member', trong
-- khi toàn bộ same-family/adult/approved-contact gates được giữ nguyên.
drop policy if exists cm_insert on public.conversation_members;
create policy cm_insert on public.conversation_members
  for insert to authenticated
  with check (
    (
      user_id = auth.uid() and is_conv_creator(conversation_id)
    ) or (
      (is_conv_member(conversation_id) or is_conv_creator(conversation_id))
      and (role = 'member' or is_conv_creator(conversation_id))
      and (
        same_family(auth.uid(), user_id)
        or (not rls.is_child(user_id) and not is_child(auth.uid()))
        or (is_child(auth.uid()) and is_approved_contact(auth.uid(), user_id))
        or (rls.is_child(user_id) and is_approved_contact(user_id, auth.uid()))
      )
    )
  );

-- ============ 5. Parental-control helpers: self hoặc shared-conv only ========
-- W1-C cần calls_allowed(callee_id): callee đã là peer trong cùng DM nên peer
-- check vẫn hoạt động. Stranger/same-family-only UUID không còn là boolean
-- oracle. service_role (auth.uid null) giữ hành vi nội bộ cũ.
create or replace function public.calls_allowed(p_uid uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if p_uid is null then return false; end if;
  if v_me is not null and p_uid is distinct from v_me and not exists (
    select 1
      from public.conversation_members mine
      join public.conversation_members peer
        on peer.conversation_id = mine.conversation_id
     where mine.user_id = v_me and peer.user_id = p_uid
  ) then
    return false;
  end if;
  return not rls.is_child(p_uid)
      or coalesce((select calls_enabled
                   from public.child_controls
                   where child_id = p_uid), true);
end
$$;

create or replace function public.games_allowed(p_uid uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if p_uid is null then return false; end if;
  if v_me is not null and p_uid is distinct from v_me and not exists (
    select 1
      from public.conversation_members mine
      join public.conversation_members peer
        on peer.conversation_id = mine.conversation_id
     where mine.user_id = v_me and peer.user_id = p_uid
  ) then
    return false;
  end if;
  return not rls.is_child(p_uid)
      or coalesce((select games_enabled
                   from public.child_controls
                   where child_id = p_uid), true);
end
$$;

revoke execute on function public.calls_allowed(uuid) from public, anon;
revoke execute on function public.games_allowed(uuid) from public, anon;
grant execute on function public.calls_allowed(uuid)
  to authenticated, service_role;
grant execute on function public.games_allowed(uuid)
  to authenticated, service_role;

-- ============ 6. presence:global: đóng cả subscribe và track =================
drop policy if exists realtime_presence_select on realtime.messages;
drop policy if exists realtime_presence_insert on realtime.messages;
-- Các policy presence:dm/conv/fam scoped ở 0042 giữ nguyên.

-- ============ 7. unread_counts: owner-scoped cho client =====================
-- Authenticated chỉ thấy unread của chính mình. service_role/postgres giữ đọc
-- theo user_id cho /api/notify/check và tác vụ vận hành; RLS bảng nền vẫn áp
-- qua security_invoker cho mọi caller không bypass.
create or replace view public.unread_counts
with (security_invoker = true) as
  select cm.user_id, cm.conversation_id, count(m.id) as unread
    from public.conversation_members cm
    join public.messages m on m.conversation_id = cm.conversation_id
       and m.created_at > coalesce(cm.last_read_at, '-infinity')
       and m.sender_id <> cm.user_id
       and m.deleted_at is null
       and (m.expires_at is null or m.expires_at > now())
   where cm.user_id = (select auth.uid())
      or current_user in ('service_role', 'postgres')
   group by 1, 2;

-- ============ 8. Hot lookup: contact_requests theo conv + status =============
-- notifyContactRequests lọc đúng 2 cột này và UI sắp xếp/đọc request mới nhất.
-- Index 0046 bắt đầu (conversation_id, child_id, contact_id) không khớp tốt
-- predicate conv+status; chỉ thêm một composite có thứ tự phục vụ query thật.
create index if not exists contact_requests_conv_status_requested_idx
  on public.contact_requests (conversation_id, status, requested_at desc, id desc);

-- Static verification nằm trong scripts/qa/w2i-privacy.sql; không chạy QA data
-- hoặc advisors trên production từ lane này.
