-- 0061_activate_recovery_backup.sql
-- M1-PR4 — activation RPC cho recovery_backups v3.
--
-- Tại sao cần RPC thay vì update trực tiếp từ route: activation là 3 việc
-- phải atomic trong 1 transaction —
--   1) pending → active (chỉ khi chưa hết hạn),
--   2) hard-delete row bị thay thế (replaces_backup_id chain — trigger
--      immutability của 0059 cho phép DELETE, chỉ cấm UPDATE material),
--   3) cleanup expired pending rows của user (opportunistic, chặn rác tích
--      luỹ vì pending rows tự hết giá trị sau 24h).
-- PostgREST không multi-statement trong 1 tx → security-definer RPC.
--
-- Lock: dùng cùng advisory key với delete_webauthn_credential/execute_key_reset
-- (hashtextextended(user_id, 470047)) — activation không được xen vào giữa
-- count/delete của credential revocation hay mass-wipe của key reset.
--
-- Idempotent: row đã active → trả activated=false thay vì raise, để client
-- retry sau network crash không biến thành lỗi logic. Row của user khác
-- hoặc không tồn tại → 'no_backup' (không phân biệt hai case — tránh oracle).
--
-- QA: scripts/qa/m1-activate-recovery.sql

create or replace function public.activate_recovery_backup(
  p_user_id uuid,
  p_backup_id uuid
)
returns table(
  activated boolean,
  already_active boolean,
  replaced_deleted integer,
  expired_deleted integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.recovery_backups%rowtype;
  v_replaced integer := 0;
  v_expired integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 470047));

  select * into v_row
    from public.recovery_backups
   where id = p_backup_id
     and user_id = p_user_id
   for update;

  if not found then
    raise exception 'no_backup';
  end if;

  -- Retry sau crash: đã active rồi thì không làm gì thêm — replacement row
  -- (nếu có) đã bị xoá ở lần activate thành công trước.
  if v_row.status = 'active' then
    return query select false, true, 0, 0;
    return;
  end if;

  if v_row.pending_expires_at is not null and v_row.pending_expires_at <= now() then
    raise exception 'backup_expired';
  end if;

  -- Trigger 0059 tự set activated_at/pending_expires_at/updated_at khi
  -- pending → active; chỉ cần chuyển status.
  update public.recovery_backups
     set status = 'active'
   where id = v_row.id
     and status = 'pending';

  -- Hard-delete row bị thay thế. Guard user_id là defense-in-depth: chain
  -- cross-user không bao giờ xoá row của người khác kể cả khi caller ghi
  -- replaces_backup_id bậy (service route validate trước, đây là lớp cuối).
  if v_row.replaces_backup_id is not null then
    delete from public.recovery_backups
     where id = v_row.replaces_backup_id
       and user_id = p_user_id;
    get diagnostics v_replaced = row_count;
  end if;

  -- Cleanup expired pending rows của user (trừ row vừa activate — nó đã
  -- active nên không match điều kiện pending nữa).
  delete from public.recovery_backups
   where user_id = p_user_id
     and status = 'pending'
     and pending_expires_at is not null
     and pending_expires_at <= now();
  get diagnostics v_expired = row_count;

  return query select true, false, v_replaced, v_expired;
end
$$;

revoke execute on function public.activate_recovery_backup(uuid, uuid)
  from anon, authenticated, public;
grant execute on function public.activate_recovery_backup(uuid, uuid)
  to service_role;

do $$
begin
  if has_function_privilege('anon', 'public.activate_recovery_backup(uuid, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.activate_recovery_backup(uuid, uuid)', 'execute')
     or has_function_privilege('public', 'public.activate_recovery_backup(uuid, uuid)', 'execute') then
    raise exception 'activate_recovery_backup grant mismatch';
  end if;
  if not has_function_privilege('service_role', 'public.activate_recovery_backup(uuid, uuid)', 'execute') then
    raise exception 'activate_recovery_backup service_role grant missing';
  end if;
end $$;
