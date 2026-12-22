-- 0060_delete_credential_v3_channel.sql
-- M1-PR4a — fix tracked gap từ 0059: delete_webauthn_credential chưa đếm
-- recovery_backups làm recovery channel.
--
-- Hai thay đổi behavioural, cả hai trong cùng transaction + advisory lock
-- sẵn có (hashtextextended(user_id, 470047)):
--
--   1) Guard last-channel: xoá credential CUỐI chỉ bị chặn khi không còn
--      kênh khôi phục nào SỐNG SÓT được. Kênh sống sót gồm:
--        - legacy user_key_backups passphrase row (như 0047), hoặc
--        - recovery_backups row status='active' wrap_method='passphrase'.
--      V3 row bọc bằng webauthn_prf KHÔNG BAO GIỜ là kênh sống sót khi xoá
--      credential cuối: không còn credential nào để derive PRF-KEK nên row
--      đó là ciphertext chết. Vì guard chỉ chạy khi v_cred_count = 1, một
--      prf-row bọc bởi credential khác là bất khả thi — không cần phân biệt.
--      Pending rows không đếm: chưa verify activation, chưa phải kênh thật.
--
--   2) Cascade hygiene: recovery_backups rows bọc bởi credential bị xoá
--      trở thành ciphertext chết (KEK không bao giờ derive lại được) →
--      hard-delete cùng transaction, mirror đúng behaviour legacy của
--      user_key_backups. DELETE được phép: 0059 không đặt delete-trigger,
--      design đã ghi "superseded rows bị hard-delete bởi RPC".
--
-- Return type đổi (+removed_v3_backups) nên phải DROP trước — CREATE OR
-- REPLACE không đổi được output signature. Function này service-role only
-- (revoke/grant giữ nguyên pattern 0047), caller duy nhất là route
-- /api/webauthn/credentials qua lib/keys/webauthn-db.ts.
--
-- QA: scripts/qa/m1-delete-credential-v3.sql

drop function if exists public.delete_webauthn_credential(uuid, bytea);

create function public.delete_webauthn_credential(
  p_user_id uuid,
  p_credential_id bytea
)
returns table(
  removed boolean,
  removed_backup boolean,
  removed_v3_backups integer,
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
  v_v3_rows integer;
  v_has_passphrase boolean;
  v_has_v3_passphrase boolean;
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
      false, false, null::integer, null::integer, null::integer, null::boolean;
    return;
  end if;

  select count(*) into v_cred_count
    from public.webauthn_credentials
   where user_id = p_user_id;

  select exists (
    select 1 from public.user_key_backups
     where user_id = p_user_id and credential_id = '\x'::bytea
  ) into v_has_passphrase;

  -- Kênh v3 sống sót được khi xoá credential cuối: chỉ passphrase wrap.
  -- Phải status='active' — pending chưa verify, không phải kênh thật.
  select exists (
    select 1 from public.recovery_backups
     where user_id = p_user_id
       and status = 'active'
       and wrap_method = 'passphrase'
  ) into v_has_v3_passphrase;

  if v_cred_count = 1
     and not v_has_passphrase
     and not v_has_v3_passphrase then
    raise exception 'last_recovery_channel';
  end if;

  delete from public.user_key_backups
   where user_id = p_user_id and credential_id = p_credential_id;
  get diagnostics v_backup_rows = row_count;
  v_removed_backup := v_backup_rows > 0;

  -- V3 rows bọc bởi credential này = ciphertext chết sau xoá. Hard-delete
  -- cùng transaction (cả pending lẫn active — pending cũng không activate
  -- được nữa vì không còn credential derive KEK).
  delete from public.recovery_backups
   where user_id = p_user_id and credential_id = p_credential_id;
  get diagnostics v_v3_rows = row_count;

  delete from public.webauthn_credentials
   where id = v_credential_uuid and user_id = p_user_id;

  select count(*) into v_remaining
    from public.webauthn_credentials
   where user_id = p_user_id;
  select count(*) into v_remaining_backups
    from public.user_key_backups
   where user_id = p_user_id and credential_id <> '\x'::bytea;

  return query select
    true, v_removed_backup, v_v3_rows, v_remaining, v_remaining_backups,
    v_has_passphrase;
end
$$;

revoke execute on function public.delete_webauthn_credential(uuid, bytea)
  from anon, authenticated, public;
grant execute on function public.delete_webauthn_credential(uuid, bytea)
  to service_role;

-- Smoke assertions: đúng 1 function với signature mới tồn tại, không còn
-- bản cũ, quyền execute đúng service-role only.
do $$
declare
  v_count integer;
begin
  select count(*) into v_count
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname = 'delete_webauthn_credential'
     and pg_get_function_identity_arguments(p.oid) = 'p_user_id uuid, p_credential_id bytea';
  if v_count <> 1 then
    raise exception 'delete_webauthn_credential signature mismatch: %', v_count;
  end if;
  if has_function_privilege('anon', 'public.delete_webauthn_credential(uuid, bytea)', 'execute')
     or has_function_privilege('authenticated', 'public.delete_webauthn_credential(uuid, bytea)', 'execute')
     or has_function_privilege('public', 'public.delete_webauthn_credential(uuid, bytea)', 'execute') then
    raise exception 'delete_webauthn_credential grant mismatch';
  end if;
  if not has_function_privilege('service_role', 'public.delete_webauthn_credential(uuid, bytea)', 'execute') then
    raise exception 'delete_webauthn_credential service_role grant missing';
  end if;
end $$;
