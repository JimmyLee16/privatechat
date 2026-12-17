-- 0047_key_recovery_hardening.sql — W1-B / C2 key recovery + WebAuthn races
--
-- * TOTP step được consume bằng 1 UPDATE có predicate; mã trong ±1 tolerance
--   window không thể tạo hai reset grant.
-- * Reset execution chạy trong 1 transaction: kiểm role/cooldown, xoá backup +
--   credential và chuyển completed có điều kiện. Supabase Auth revoke nằm
--   ngoài Postgres transaction nên revocation_pending được persist để retry
--   idempotent; route KHÔNG được báo thành công khi cột này còn true.
-- * WebAuthn counter chỉ tăng; assertion thua race / counter cũ bị reject.
-- * Xoá credential + backup gắn nó trong cùng transaction, có advisory lock
--   theo user để hai lần xoá cuối cùng đồng thời không thể xoá hết kênh.

-- ============ (1) Durable state =================================================
alter table public.family_recovery_codes
  add column if not exists last_used_step bigint;

alter table public.key_reset_requests
  add column if not exists revocation_pending boolean not null default false,
  add column if not exists sessions_revoked_at timestamptz;

-- Chỉ parent self-recovery bằng TOTP bị cấm; child đúng family được phép.
-- Route vẫn kiểm role sớm để giữ error contract; RPC này là defense-in-depth
-- ngay trước consume và cho phép SQL negative-test độc lập với Next runtime.
create or replace function public.assert_child_recovery_request(
  p_family uuid,
  p_requester uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_requester is null or not exists (
    select 1 from public.family_members
     where family_id = p_family
       and user_id = p_requester
       and role = 'child'
  ) then
    raise exception 'recovery_code_child_only';
  end if;
end
$$;

-- Atomic single-use step. Không có read→write nên hai caller cùng step: row
-- lock của UPDATE quyết định đúng một caller thắng. Step cũ hơn cũng reject.
create or replace function public.consume_recovery_step(
  p_family uuid,
  p_step bigint
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows integer;
begin
  if p_step is null or p_step < 0 then
    raise exception 'invalid_recovery_step';
  end if;

  update public.family_recovery_codes
     set last_used_step = p_step,
         fail_count = 0,
         fail_step = p_step
   where family_id = p_family
     and (last_used_step is null or last_used_step < p_step);
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$$;

-- ============ (2) Reset execution transaction ==================================
-- Route truyền cả request id và session uid đã verify. Function service-only;
-- p_user_id vẫn được đối chiếu owner của request để tránh confused deputy.
create or replace function public.execute_key_reset(
  p_request_id uuid,
  p_user_id uuid
)
returns table(
  request_status text,
  did_execute boolean,
  revocation_pending boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.key_reset_requests%rowtype;
  v_is_child boolean;
begin
  if p_user_id is null then
    raise exception 'no_request';
  end if;

  -- Cùng lock key với delete_webauthn_credential: reset và revoke credential
  -- không xen nhau giữa count/delete.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 470047));

  select * into v_req
    from public.key_reset_requests
   where id = p_request_id
   for update;

  if not found or v_req.user_id <> p_user_id then
    raise exception 'no_request';
  end if;

  -- Retry sau khi DB commit nhưng Auth revoke lỗi/mất response: KHÔNG wipe
  -- lần hai; trả revocation_pending để route tiếp tục đúng bước còn lại.
  if v_req.status = 'completed' then
    return query select v_req.status, false, v_req.revocation_pending;
    return;
  end if;

  if v_req.status not in ('pending', 'approved') then
    raise exception 'no_request';
  end if;

  if v_req.status = 'pending' then
    select exists (
      select 1 from public.family_members
       where user_id = p_user_id and role = 'child'
    ) into v_is_child;

    -- Child không được tự qua cooldown; chỉ approved mới execute được.
    if v_is_child then
      raise exception 'parent_approval_required';
    end if;

    -- Parent / family_member / unlinked mới được dùng cooldown.
    if now() < v_req.ready_at then
      raise exception 'cooldown';
    end if;
  end if;

  delete from public.user_key_backups where user_id = p_user_id;
  delete from public.webauthn_credentials where user_id = p_user_id;

  -- Conditional transition + row lock: race execute chỉ một caller làm bước
  -- destructive. Caller thua đọc status completed ở nhánh idempotent phía trên.
  update public.key_reset_requests
     set status = 'completed',
         resolved_at = now(),
         revocation_pending = true,
         sessions_revoked_at = null
   where id = p_request_id
     and user_id = p_user_id
     and status in ('pending', 'approved');

  if not found then
    raise exception 'reset_state_conflict';
  end if;

  return query select 'completed'::text, true, true;
end
$$;

-- Chỉ gọi SAU khi Supabase Auth signOut(scope='others') thành công. Lặp lại
-- là no-op để xử lý được trường hợp Auth thành công nhưng response DB bị mất.
create or replace function public.mark_key_reset_sessions_revoked(
  p_request_id uuid,
  p_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  select status into v_status
    from public.key_reset_requests
   where id = p_request_id and user_id = p_user_id;

  if not found or v_status <> 'completed' then
    raise exception 'no_request';
  end if;

  update public.key_reset_requests
     set revocation_pending = false,
         sessions_revoked_at = coalesce(sessions_revoked_at, now())
   where id = p_request_id
     and user_id = p_user_id
     and status = 'completed'
     and revocation_pending = true;
end
$$;

-- ============ (3) WebAuthn counter monotonic ===================================
create or replace function public.bump_webauthn_counter(
  p_credential_id uuid,
  p_new_counter bigint
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows integer;
begin
  if p_new_counter is null or p_new_counter < 0 then
    raise exception 'invalid_webauthn_counter';
  end if;

  update public.webauthn_credentials
     set counter = p_new_counter,
         last_used_at = now()
   where id = p_credential_id
      and (counter < p_new_counter
        or (counter = 0 and p_new_counter = 0));
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$$;

-- ============ (4) Atomic credential delete + last-channel guard ================
create or replace function public.delete_webauthn_credential(
  p_user_id uuid,
  p_credential_id bytea
)
returns table(
  removed boolean,
  removed_backup boolean,
  remaining integer,
  remaining_backups integer,
  has_passphrase_backup boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_credential_uuid uuid;
  v_cred_count integer;
  v_backup_rows integer;
  v_has_passphrase boolean;
  v_removed_backup boolean;
  v_remaining integer;
  v_remaining_backups integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 470047));

  select id into v_credential_uuid
    from public.webauthn_credentials
   where user_id = p_user_id
     and credential_id = p_credential_id
   for update;

  if not found then
    return query select
      false, false, null::integer, null::integer, null::boolean;
    return;
  end if;

  select count(*) into v_cred_count
    from public.webauthn_credentials
   where user_id = p_user_id;

  select exists (
    select 1 from public.user_key_backups
     where user_id = p_user_id and credential_id = '\x'::bytea
  ) into v_has_passphrase;

  if v_cred_count = 1 and not v_has_passphrase then
    raise exception 'last_recovery_channel';
  end if;

  delete from public.user_key_backups
   where user_id = p_user_id and credential_id = p_credential_id;
  get diagnostics v_backup_rows = row_count;
  v_removed_backup := v_backup_rows > 0;

  delete from public.webauthn_credentials
   where id = v_credential_uuid and user_id = p_user_id;

  select count(*) into v_remaining
    from public.webauthn_credentials
   where user_id = p_user_id;
  select count(*) into v_remaining_backups
    from public.user_key_backups
   where user_id = p_user_id and credential_id <> '\x'::bytea;

  return query select
    true, v_removed_backup, v_remaining, v_remaining_backups,
    v_has_passphrase;
end
$$;

-- ============ (4b) Approve/deny cũng phải conditional sau execute ============
-- 0039 chỉ đọc status rồi update theo id: nếu execute đã xoá credentials xong,
-- approve/deny cũ có thể ghi đè completed. SELECT FOR UPDATE + UPDATE pending
-- đóng race này; caller thua nhận not_pending và không được phép reset lại.
create or replace function public.approve_key_reset(p_req uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_req record;
  v_ok boolean;
begin
  select * into v_req from key_reset_requests where id = p_req for update;
  if not found then raise exception 'not_found'; end if;
  if v_req.status <> 'pending' then raise exception 'not_pending'; end if;
  if v_req.user_id = auth.uid() then raise exception 'self_not_allowed'; end if;

  select exists (
    select 1 from family_members fm1
    join family_members fm2 on fm2.family_id = fm1.family_id
    where fm1.user_id = auth.uid() and fm1.role in ('dad', 'mom')
      and fm2.user_id = v_req.user_id
  ) into v_ok;
  if not v_ok then raise exception 'not_family_parent'; end if;

  update key_reset_requests
     set status = 'approved', approver_id = auth.uid(), resolved_at = now()
   where id = p_req and status = 'pending';
  if not found then raise exception 'not_pending'; end if;
end $$;

create or replace function public.deny_key_reset(p_req uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_req record;
  v_ok boolean;
begin
  select * into v_req from key_reset_requests where id = p_req for update;
  if not found then raise exception 'not_found'; end if;
  if v_req.status <> 'pending' then raise exception 'not_pending'; end if;
  if v_req.user_id = auth.uid() then raise exception 'self_not_allowed'; end if;

  select exists (
    select 1 from family_members fm1
    join family_members fm2 on fm2.family_id = fm1.family_id
    where fm1.user_id = auth.uid() and fm1.role in ('dad', 'mom')
      and fm2.user_id = v_req.user_id
  ) into v_ok;
  if not v_ok then raise exception 'not_family_parent'; end if;

  update key_reset_requests
     set status = 'denied', approver_id = auth.uid(), resolved_at = now()
   where id = p_req and status = 'pending';
  if not found then raise exception 'not_pending'; end if;
end $$;

revoke execute on function public.approve_key_reset(uuid) from anon, public;
revoke execute on function public.deny_key_reset(uuid) from anon, public;
grant execute on function public.approve_key_reset(uuid) to authenticated, service_role;
grant execute on function public.deny_key_reset(uuid) to authenticated, service_role;

-- ============ (5) Privileges — service-role routes only =========================
revoke execute on function public.assert_child_recovery_request(uuid, uuid)
  from anon, authenticated, public;
revoke execute on function public.consume_recovery_step(uuid, bigint)
  from anon, authenticated, public;
revoke execute on function public.execute_key_reset(uuid, uuid)
  from anon, authenticated, public;
revoke execute on function public.mark_key_reset_sessions_revoked(uuid, uuid)
  from anon, authenticated, public;
revoke execute on function public.bump_webauthn_counter(uuid, bigint)
  from anon, authenticated, public;
revoke execute on function public.delete_webauthn_credential(uuid, bytea)
  from anon, authenticated, public;

grant execute on function public.assert_child_recovery_request(uuid, uuid)
  to service_role;
grant execute on function public.consume_recovery_step(uuid, bigint)
  to service_role;
grant execute on function public.execute_key_reset(uuid, uuid)
  to service_role;
grant execute on function public.mark_key_reset_sessions_revoked(uuid, uuid)
  to service_role;
grant execute on function public.bump_webauthn_counter(uuid, bigint)
  to service_role;
grant execute on function public.delete_webauthn_credential(uuid, bytea)
  to service_role;
