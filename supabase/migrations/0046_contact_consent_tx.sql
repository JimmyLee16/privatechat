-- 0046_contact_consent_tx.sql — W1-A: contact consent + family invite races
-- Contract: docs/security-performance-audit-2026-11-18.md §15.2 C1.
-- Không chạy file này trực tiếp trên production; coordinator apply và chạy
-- scripts/qa/w1a-contact-consent.sql trên local/staging trước.

-- ============ (1) State + indexes ============
alter table public.contact_requests
  drop constraint if exists contact_requests_status_check;
alter table public.contact_requests
  add constraint contact_requests_status_check
  check (status in ('pending', 'approved', 'denied', 'cancelled'));

-- decide_contact_request chỉ xét request mới nhất của từng chiều. Nhờ đó một
-- lần xin lại sau denied/cancelled không bị lịch sử cũ khoá conv vĩnh viễn.
create index if not exists contact_requests_conv_pair_latest_idx
  on public.contact_requests
    (conversation_id, child_id, contact_id, requested_at desc, id desc);

alter table public.family_invites
  add column if not exists expires_at timestamptz not null
    default (now() + interval '24 hours');

alter table public.family_invites
  drop constraint if exists family_invites_status_check;
alter table public.family_invites
  add constraint family_invites_status_check
  check (status in ('pending', 'accepted', 'declined', 'cancelled', 'expired'));

-- Model app là 1 user ∈ 1 family. Index child-only ở 0033 không chặn race hai
-- invite dad/mom/family_member ở hai family khác nhau; unique này fail-fast nếu
-- dữ liệu cũ đã vi phạm (không tự dedupe/xoá membership).
create unique index if not exists family_members_one_family_per_user
  on public.family_members (user_id);

-- ============ (2) Authenticated không còn direct write contact_requests ====
-- get_or_create_dm + request_group_member là SECURITY DEFINER nên các creator
-- hợp lệ vẫn insert được. pc_daily_retention (service/cron) vẫn dọn row cũ.
drop policy if exists cr_delete on public.contact_requests;
drop policy if exists cr_insert on public.contact_requests;
drop policy if exists cr_update on public.contact_requests;
revoke insert, update, delete on public.contact_requests from authenticated, anon;

-- ============ (3) decide_contact_request ============
create or replace function public.decide_contact_request(
  p_request_id uuid,
  p_decision text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_conv_id uuid;
  v_child_id uuid;
  v_contact_id uuid;
  v_req public.contact_requests%rowtype;
  v_conv public.conversations%rowtype;
  v_expected_dm_key text;
  v_mirror_status text;
  v_mirror_approver uuid;
  v_pair_ready boolean;
  v_blocked boolean;
begin
  if v_me is null then
    raise exception 'unauthorized';
  end if;
  if p_decision is null or p_decision not in ('approve', 'deny', 'cancel') then
    raise exception 'invalid_decision';
  end if;

  -- Lock order thống nhất: PAIR → CONVERSATION → REQUEST. Nếu lấy request lock
  -- trước pair, hai mirror có thể giữ row của mình rồi chờ nhau gây deadlock.
  select cr.conversation_id, cr.child_id, cr.contact_id
    into v_conv_id, v_child_id, v_contact_id
    from public.contact_requests cr
   where cr.id = p_request_id;
  if not found then
    raise exception 'not_found';
  end if;

  perform pg_advisory_xact_lock(hashtext(
    'contact-request:' || least(v_child_id::text, v_contact_id::text)
      || ':' || greatest(v_child_id::text, v_contact_id::text)
  ));

  if v_conv_id is not null then
    select * into v_conv
      from public.conversations c
     where c.id = v_conv_id
     for update;
    if not found then
      raise exception 'invalid_provenance';
    end if;
  end if;

  select * into v_req
    from public.contact_requests cr
   where cr.id = p_request_id
   for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_req.conversation_id is distinct from v_conv_id
     or v_req.child_id is distinct from v_child_id
     or v_req.contact_id is distinct from v_contact_id then
    raise exception 'invalid_provenance';
  end if;
  if v_req.status <> 'pending' then
    -- Lặp cùng/khác decision đều no-op conflict, giữ contract route cũ (409).
    raise exception 'already_decided';
  end if;


  if p_decision = 'cancel' then
    if v_req.child_id <> v_me then
      raise exception 'not_request_owner';
    end if;
    update public.contact_requests
       set status = 'cancelled', decided_at = now(), decided_by = v_me
     where id = p_request_id and status = 'pending';
    if not found then
      raise exception 'already_decided';
    end if;
    -- Không clear approval_pending. Nếu là child↔child, mirror pending/approved
    -- một mình cũng không thể mở: query unlock yêu cầu mọi chiều = approved.
    return;
  end if;

  if not public.is_parent_of(v_me, v_req.child_id) then
    raise exception 'not_parent';
  end if;

  -- Provenance: request phải thuộc đúng DM của cặp, hoặc group mà ít nhất một
  -- phía (người mời theo request_group_member) đang là member. Chặn request giả
  -- trỏ vào UUID conversation tuỳ ý trước khi cấp membership.
  if v_req.child_id = v_req.contact_id then
    raise exception 'invalid_provenance';
  end if;

  -- Request contact-only (conversation_id null) là flow legacy hợp lệ: chỉ
  -- tạo approved_contacts, không cấp membership/mở conv. Request gắn conv mới
  -- cần provenance chặt để chống confused deputy (SEC-03).
  if v_req.conversation_id is not null then
    if v_conv.type = 'dm' then
      v_expected_dm_key := least(v_req.child_id::text, v_req.contact_id::text)
        || ':' || greatest(v_req.child_id::text, v_req.contact_id::text);
      if v_conv.dm_key is distinct from v_expected_dm_key then
        raise exception 'invalid_provenance';
      end if;
    elsif v_conv.type = 'group' then
      if not exists (
        select 1
          from public.conversation_members cm
         where cm.conversation_id = v_req.conversation_id
           and cm.user_id in (v_req.child_id, v_req.contact_id)
      ) then
        raise exception 'invalid_provenance';
      end if;
    else
      raise exception 'invalid_provenance';
    end if;
  end if;

  if p_decision = 'deny' then
    update public.contact_requests
       set status = 'denied', decided_at = now(), decided_by = v_me
     where id = p_request_id and status = 'pending';
    if not found then
      raise exception 'already_decided';
    end if;

    -- Mirror-deny chỉ row còn pending của chiều ngược trên cùng conv. Request
    -- của cặp khác trong group không bị chạm. Conv không được mở ở nhánh này.
    update public.contact_requests
       set status = 'denied', decided_at = now(), decided_by = v_me
      where conversation_id is not distinct from v_req.conversation_id
        and child_id = v_req.contact_id
       and contact_id = v_req.child_id
       and id <> p_request_id
       and status = 'pending';
    return;
  end if;

  -- Approve. Nếu mirror mới nhất đã denied/cancelled thì không tạo trạng thái
  -- approved+denied mới; exception rollback toàn bộ function.
  if rls.is_child(v_req.contact_id) then
    select cr.status into v_mirror_status
      from public.contact_requests cr
     where cr.conversation_id is not distinct from v_req.conversation_id
       and cr.child_id = v_req.contact_id
       and cr.contact_id = v_req.child_id
       and cr.id <> p_request_id
     order by cr.requested_at desc, cr.id desc
     limit 1;
    if v_mirror_status in ('denied', 'cancelled') then
      raise exception 'consent_conflict';
    end if;
  end if;

  update public.contact_requests
     set status = 'approved', decided_at = now(), decided_by = v_me
   where id = p_request_id and status = 'pending';
  if not found then
    raise exception 'already_decided';
  end if;

  -- Với child↔child, chỉ bổ sung membership khi cả hai chiều đã approved.
  -- Điều này tránh add một child vào group trước consent của parent phía kia.
  v_pair_ready := true;
  if rls.is_child(v_req.contact_id) then
    select cr.status, cr.decided_by into v_mirror_status, v_mirror_approver
      from public.contact_requests cr
     where cr.conversation_id is not distinct from v_req.conversation_id
       and cr.child_id = v_req.contact_id
       and cr.contact_id = v_req.child_id
       and cr.id <> p_request_id
     order by cr.requested_at desc, cr.id desc
     limit 1;
    v_pair_ready := v_mirror_status = 'approved';
  end if;

  -- approved_contacts cũng là consent boundary: child↔child chỉ được ghi khi
  -- mirror đã approved. Ghi cả hai chiều ngay tại lần approve hoàn tất để DM
  -- gate không thể mở chỉ với consent một phía (review HIGH).
  if v_pair_ready then
    insert into public.approved_contacts (child_id, contact_id, approved_by)
    values (v_req.child_id, v_req.contact_id, v_me)
    on conflict (child_id, contact_id) do update
      set approved_by = excluded.approved_by;
    if rls.is_child(v_req.contact_id) then
      insert into public.approved_contacts (child_id, contact_id, approved_by)
      values (v_req.contact_id, v_req.child_id, v_mirror_approver)
      on conflict (child_id, contact_id) do update
        set approved_by = excluded.approved_by;
    end if;
  end if;

  if v_pair_ready and v_req.conversation_id is not null then
    insert into public.conversation_members (conversation_id, user_id, role)
    values
      (v_req.conversation_id, v_req.child_id, 'member'),
      (v_req.conversation_id, v_req.contact_id, 'member')
    on conflict (conversation_id, user_id) do nothing;
  end if;

  -- Chứng minh consent thay vì suy từ pending=0:
  --   * mỗi chiều chỉ xét row MỚI NHẤT (re-request sau deny vẫn dùng được);
  --   * mọi row mới nhất phải approved (pending/denied/cancelled đều chặn);
  --   * nếu contact là child, bắt buộc mirror mới nhất cũng approved. Mirror bị
  --     xoá bởi service-role cũ vì vậy vẫn không thể mở (SEC-02).
  with latest as (
    select distinct on (cr.child_id, cr.contact_id)
      cr.id, cr.child_id, cr.contact_id, cr.status
      from public.contact_requests cr
     where cr.conversation_id is not distinct from v_req.conversation_id
     order by cr.child_id, cr.contact_id, cr.requested_at desc, cr.id desc
  )
  select exists (
    select 1
      from latest l
     where l.status <> 'approved'
        or (
          rls.is_child(l.contact_id)
          and not exists (
            select 1 from latest r
             where r.child_id = l.contact_id
               and r.contact_id = l.child_id
               and r.status = 'approved'
          )
        )
  ) into v_blocked;

  if not v_blocked and v_req.conversation_id is not null then
    update public.conversations
       set approval_pending = false
     where id = v_req.conversation_id;
  end if;
end
$$;

revoke execute on function public.decide_contact_request(uuid, text)
  from anon, public;
grant execute on function public.decide_contact_request(uuid, text)
  to authenticated, service_role;

-- ============ (4) redeem_family_code ============
create or replace function public.redeem_family_code(p_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_existing_role text;
  v_fam public.families%rowtype;
  v_root_verified boolean;
  v_seed bigint;
  v_new_code text;
  v_rotated boolean := false;
begin
  if v_me is null then
    raise exception 'unauthorized';
  end if;
  if p_code is null or p_code !~ '^\d{8}$' then
    raise exception 'invalid_code';
  end if;

  select fm.role into v_existing_role
    from public.family_members fm
   where fm.user_id = v_me
   order by case when fm.role in ('dad', 'mom') then 0 else 1 end
   limit 1;
  if v_existing_role in ('dad', 'mom') then
    raise exception 'parent_already_member';
  elsif v_existing_role is not null then
    raise exception 'already_member';
  end if;

  -- Cùng code redeem đồng thời: transaction sau chờ lock, rồi điều kiện
  -- invite_code=p_code được đánh giá lại sau rotate của transaction trước.
  select * into v_fam
    from public.families f
   where f.invite_code = p_code
   for update;
  if not found then
    raise exception 'code_not_found';
  end if;

  -- Co-parent không cần tự verified, nhưng root created_by phải còn verified.
  -- Lock family → root theo cùng thứ tự decide_family_invite trước membership.
  select p.parent_verified into v_root_verified
    from public.profiles p
   where p.id = v_fam.created_by
   for update;
  if v_root_verified is not true then
    raise exception 'family_not_verified';
  end if;

  if v_fam.invite_expires_at is null or v_fam.invite_expires_at <= now() then
    raise exception 'code_expired';
  end if;

  insert into public.family_members (family_id, user_id, role, parent_title)
  values (v_fam.id, v_me, 'child', null);

  insert into public.child_controls (child_id)
  values (v_me)
  on conflict (child_id) do nothing;

  -- CSPRNG từ gen_random_uuid; retry collision. Nếu hết 5 lần, exception làm
  -- rollback cả membership + controls (không còn best-effort partial link).
  for i in 1..5 loop
    v_seed := abs(
      (('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
        ::bit(32)::integer)::bigint
    );
    v_new_code := lpad(
      ((v_seed % 90000000) + 10000000)::text,
      8,
      '0'
    );
    if v_new_code = p_code then
      continue;
    end if;
    begin
      update public.families
         set invite_code = v_new_code,
             invite_expires_at = now() + interval '24 hours'
       where id = v_fam.id;
      v_rotated := true;
      exit;
    exception when unique_violation then
      -- Savepoint chỉ bao UPDATE rotate; membership/controls trước đó được giữ
      -- để thử code khác. Nếu cuối cùng vẫn fail, exception bên ngoài rollback.
      null;
    end;
  end loop;

  if not v_rotated then
    raise exception 'code_rotation_failed';
  end if;

  return v_fam.id;
exception
  when unique_violation then
    -- Race membership/slot (đặc biệt cùng user redeem hai code khác nhau).
    raise exception 'membership_conflict';
end
$$;

revoke execute on function public.redeem_family_code(text) from anon, public;
grant execute on function public.redeem_family_code(text)
  to authenticated, service_role;

-- ============ (5) decide_family_invite ============
create or replace function public.decide_family_invite(
  p_invite uuid,
  p_decision text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_invite public.family_invites%rowtype;
  v_inviter_role text;
  v_root_verified boolean;
begin
  if v_me is null then
    raise exception 'unauthorized';
  end if;
  if p_decision is null or p_decision not in ('accept', 'decline') then
    raise exception 'invalid_decision';
  end if;

  select * into v_invite
    from public.family_invites fi
   where fi.id = p_invite
   for update;
  if not found or v_invite.invitee_id <> v_me then
    raise exception 'not_found';
  end if;
  if v_invite.status <> 'pending' then
    raise exception 'already_decided';
  end if;

  if p_decision = 'decline' then
    -- Decline vẫn được phép sau expiry/revoke để invitee dọn lời mời.
    update public.family_invites
       set status = 'declined', responded_at = now()
     where id = p_invite and status = 'pending';
    if not found then
      raise exception 'already_decided';
    end if;
    return v_invite.family_id;
  end if;

  if v_invite.expires_at is null or v_invite.expires_at <= now() then
    raise exception 'invite_expired';
  end if;
  if v_invite.role_to_assign not in ('dad', 'mom', 'family_member') then
    raise exception 'invalid_invite';
  end if;

  -- Serialize accept trên cùng family để slot dad/mom và rotate/redeem có một
  -- thứ tự rõ ràng. Unique user_id + slot vẫn là backstop cho family khác nhau.
  perform 1 from public.families f where f.id = v_invite.family_id for update;
  if not found then
    raise exception 'invalid_invite';
  end if;

  -- Revalidate inviter tại thời điểm accept; lock hai row để revoke chờ decision
  -- commit (accept trước revoke) hoặc đã bị nhìn thấy (revoke trước accept).
  select fm.role into v_inviter_role
    from public.family_members fm
   where fm.family_id = v_invite.family_id
     and fm.user_id = v_invite.inviter_id
   for update;
  if v_inviter_role is null or v_inviter_role not in ('dad', 'mom') then
    raise exception 'inviter_revoked';
  end if;

  -- Co-parent không cần operator verify như root. Chỉ yêu cầu inviter còn
  -- role dad/mom và ROOT của family vẫn verified; thu hồi root đóng invite.
  select p.parent_verified into v_root_verified
    from public.families f
    join public.profiles p on p.id = f.created_by
   where f.id = v_invite.family_id
   for update of p;
  if v_root_verified is not true then
    raise exception 'inviter_revoked';
  end if;

  if exists (select 1 from public.family_members fm where fm.user_id = v_me) then
    raise exception 'already_member';
  end if;

  if v_invite.role_to_assign in ('dad', 'mom') and exists (
    select 1 from public.family_members fm
     where fm.family_id = v_invite.family_id
       and fm.role = v_invite.role_to_assign
  ) then
    raise exception 'slot_taken';
  end if;

  insert into public.family_members (family_id, user_id, role, parent_title)
  values (
    v_invite.family_id,
    v_me,
    v_invite.role_to_assign,
    case when v_invite.role_to_assign in ('dad', 'mom')
      then v_invite.role_to_assign else null end
  );

  -- Conditional transition là bắt buộc dù row lock đã có: bảo vệ cả writer
  -- service-role khác. Nếu 0 row, exception rollback membership vừa insert.
  update public.family_invites
     set status = 'accepted', responded_at = now()
   where id = p_invite and status = 'pending';
  if not found then
    raise exception 'already_decided';
  end if;

  return v_invite.family_id;
exception
  when unique_violation then
    raise exception 'membership_conflict';
end
$$;

revoke execute on function public.decide_family_invite(uuid, text)
  from anon, public;
grant execute on function public.decide_family_invite(uuid, text)
  to authenticated, service_role;

-- ============ Verify tĩnh sau apply (không phải QA data) ============
-- select has_column_privilege('authenticated', 'public.contact_requests',
--   'child_id', 'INSERT'); -- false (UPDATE/DELETE cũng false)
-- select policyname from pg_policies where tablename = 'contact_requests';
-- -- còn cr_select; không cr_insert/cr_update/cr_delete.
-- select proname, prosecdef from pg_proc where proname in
--   ('decide_contact_request', 'redeem_family_code', 'decide_family_invite');
-- -- 3 rows, prosecdef=true; anon/public không có EXECUTE.
