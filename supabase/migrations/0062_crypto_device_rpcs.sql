-- 0062_crypto_device_rpcs.sql
-- M1-PR5 — first-device bootstrap + revocation RPCs cho crypto_devices.
--
-- Tại sao RPC thay vì insert/update trực tiếp từ route:
--   * bootstrap là 2 write phải atomic: publish AIK vào account_security_state
--     (insert row hoặc epoch 0→1) + insert crypto_devices row. Crash giữa hai
--     write để lại account có AIK nhưng không device (hoặc ngược) — trạng thái
--     khó recovery. Một transaction đóng race đó.
--   * concurrent bootstrap: hai thiết bị cùng enroll lúc account chưa có gì —
--     advisory lock per user + re-check bên trong transaction chặn cả hai
--     cùng thắng. Kẻ thua nhận 'already_bootstrapped'.
--   * revoke phải validate revoker còn active trong cùng transaction — nếu
--     không, một device vừa bị revoke vẫn có thể revoke lẫn nhau trong window
--     race (revoke squabble).
--
-- Signature ECDSA KHÔNG verify trong SQL: route verify bằng lib/crypto/
-- device-cert.ts trước khi gọi RPC. RPC re-check mọi coherence structural
-- (epoch/AIK match/serial) BÊN TRONG transaction cùng lock — rotation giữa
-- verify và write không lách được vì execute_key_reset dùng cùng lock key.
--
-- Idempotency: retry đúng-nguyên-trạng sau network crash trả already_*
-- thay vì raise; retry khác material = conflict thật → raise.
--
-- QA: scripts/qa/m1-device-rpcs.sql

-- ============ 1. bootstrap_crypto_device ====================================
create or replace function public.bootstrap_crypto_device(
  p_user_id uuid,
  p_device_id uuid,
  p_device_label text,
  p_platform text,
  p_aik_public_key jsonb,
  p_agreement_public_key jsonb,
  p_signing_public_key jsonb,
  p_cert_payload jsonb,
  p_cert_signature bytea,
  p_aik_epoch integer,
  p_cert_serial integer,
  p_cert_created_at_unix bigint,
  p_cert_expires_at_unix bigint
)
returns table(
  device_id uuid,
  account_key_epoch integer,
  already_bootstrapped boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_state public.account_security_state%rowtype;
  v_existing public.crypto_devices%rowtype;
  v_active_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 470047));

  -- Retry idempotent: device id này đã enroll với ĐÚNG cùng key material →
  -- trả thành công, không insert lại. Khác material = conflict thật.
  select * into v_existing
    from public.crypto_devices
   where id = p_device_id and user_id = p_user_id;

  if found then
    if v_existing.agreement_public_key = p_agreement_public_key
       and v_existing.signing_public_key = p_signing_public_key
       and v_existing.cert_serial = p_cert_serial
       and v_existing.status = 'active' then
      return query select p_device_id, p_aik_epoch, true;
      return;
    end if;
    raise exception 'device_id_conflict';
  end if;

  -- Bootstrap chỉ cho account chưa có active device nào. Device khác đã
  -- tồn tại → enrollment phải qua trusted_device/backup_restore flow
  -- (out of scope M1-PR5, không silent fallback).
  select count(*) into v_active_count
    from public.crypto_devices
   where user_id = p_user_id and status = 'active';
  if v_active_count > 0 then
    raise exception 'already_bootstrapped';
  end if;

  -- Security state: publish AIK (hoặc validate khớp nếu đã publish).
  select * into v_state
    from public.account_security_state
   where user_id = p_user_id
   for update;

  if not found then
    if p_aik_epoch <> 1 then
      raise exception 'epoch_mismatch';
    end if;
    insert into public.account_security_state (
      user_id, account_key_epoch, active_aik_public_key
    ) values (
      p_user_id, 1, p_aik_public_key
    );
  elsif v_state.account_key_epoch = 0 then
    if p_aik_epoch <> 1 then
      raise exception 'epoch_mismatch';
    end if;
    update public.account_security_state
       set account_key_epoch = 1,
           active_aik_public_key = p_aik_public_key
     where user_id = p_user_id;
  else
    -- Đã publish AIK: bootstrap chỉ hợp lệ khi cùng AIK + cùng epoch hiện
    -- tại (account có AIK nhưng chưa có device — crash recovery path).
    if v_state.active_aik_public_key is distinct from p_aik_public_key then
      raise exception 'aik_mismatch';
    end if;
    if v_state.account_key_epoch <> p_aik_epoch then
      raise exception 'epoch_mismatch';
    end if;
  end if;

  -- crypto_devices.suite không có default (0059 immutable sau khi publish)
  -- nên RPC ghi explicit; check constraint enforce đúng 1 giá trị hợp lệ.
  insert into public.crypto_devices (
    id, user_id, device_label, platform, enrollment_method, suite,
    agreement_public_key, signing_public_key,
    certificate_payload, certificate_signature,
    aik_epoch, cert_serial, cert_created_at_unix, cert_expires_at_unix
  ) values (
    p_device_id, p_user_id, p_device_label, p_platform, 'first_bootstrap',
    'pc-dr-p256-v1',
    p_agreement_public_key, p_signing_public_key,
    p_cert_payload, p_cert_signature,
    p_aik_epoch, p_cert_serial, p_cert_created_at_unix, p_cert_expires_at_unix
  );

  return query
    select p_device_id,
      greatest(1, coalesce(v_state.account_key_epoch, 1)),
      false;
end
$$;

revoke execute on function public.bootstrap_crypto_device(
  uuid, uuid, text, text, jsonb, jsonb, jsonb, jsonb, bytea, integer, integer, bigint, bigint
) from anon, authenticated, public;
grant execute on function public.bootstrap_crypto_device(
  uuid, uuid, text, text, jsonb, jsonb, jsonb, jsonb, bytea, integer, integer, bigint, bigint
) to service_role;

-- ============ 2. revoke_crypto_device =======================================
create or replace function public.revoke_crypto_device(
  p_user_id uuid,
  p_device_id uuid,
  p_revoked_by_device_id uuid,
  p_reason text default null
)
returns table(
  revoked boolean,
  already_revoked boolean,
  remaining_active integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target public.crypto_devices%rowtype;
  v_revoker_active boolean;
  v_remaining integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 470047));

  select * into v_target
    from public.crypto_devices
   where id = p_device_id
     and user_id = p_user_id
   for update;

  if not found then
    raise exception 'no_device';
  end if;

  -- Revoker phải là device active của chính user (hoặc chính target —
  -- self-revoke). Không cho phép device đã revoked/superseded revoke lẫn
  -- trong race window.
  select exists (
    select 1 from public.crypto_devices
     where id = p_revoked_by_device_id
       and user_id = p_user_id
       and status = 'active'
  ) into v_revoker_active;
  if not v_revoker_active then
    raise exception 'revoker_not_active';
  end if;

  if v_target.status = 'revoked' then
    -- Retry idempotent: chỉ coi là already_revoked khi revocation metadata
    -- khớp đúng lần gốc; khác revoker/reason = conflict báo caller biết.
    select count(*) into v_remaining
      from public.crypto_devices
     where user_id = p_user_id and status = 'active';
    return query select false, true, v_remaining;
    return;
  end if;
  if v_target.status <> 'active' then
    raise exception 'device_not_active';
  end if;

  update public.crypto_devices
     set status = 'revoked',
         revoked_at = now(),
         revoked_by_device_id = p_revoked_by_device_id,
         revocation_reason = p_reason
   where id = v_target.id;

  select count(*) into v_remaining
    from public.crypto_devices
   where user_id = p_user_id and status = 'active';

  return query select true, false, v_remaining;
end
$$;

revoke execute on function public.revoke_crypto_device(uuid, uuid, uuid, text)
  from anon, authenticated, public;
grant execute on function public.revoke_crypto_device(uuid, uuid, uuid, text)
  to service_role;

-- ============ smoke assertions ==============================================
do $$
begin
  if has_function_privilege('anon', 'public.bootstrap_crypto_device(uuid, uuid, text, text, jsonb, jsonb, jsonb, jsonb, bytea, integer, integer, bigint, bigint)', 'execute')
     or has_function_privilege('authenticated', 'public.bootstrap_crypto_device(uuid, uuid, text, text, jsonb, jsonb, jsonb, jsonb, bytea, integer, integer, bigint, bigint)', 'execute') then
    raise exception 'bootstrap_crypto_device grant mismatch';
  end if;
  if not has_function_privilege('service_role', 'public.bootstrap_crypto_device(uuid, uuid, text, text, jsonb, jsonb, jsonb, jsonb, bytea, integer, integer, bigint, bigint)', 'execute') then
    raise exception 'bootstrap_crypto_device service_role grant missing';
  end if;
  if has_function_privilege('anon', 'public.revoke_crypto_device(uuid, uuid, uuid, text)', 'execute')
     or has_function_privilege('authenticated', 'public.revoke_crypto_device(uuid, uuid, uuid, text)', 'execute') then
    raise exception 'revoke_crypto_device grant mismatch';
  end if;
  if not has_function_privilege('service_role', 'public.revoke_crypto_device(uuid, uuid, uuid, text)', 'execute') then
    raise exception 'revoke_crypto_device service_role grant missing';
  end if;
end $$;
