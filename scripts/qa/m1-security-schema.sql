-- M1 security schema QA — LOCAL/STAGING ONLY sau khi apply 0059; KHÔNG production.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/m1-security-schema.sql
-- Fixture rollback toàn bộ. SQL này test schema/RLS/guard/cleanup compatibility,
-- KHÔNG test ECDSA signature validation (thuộc scripts/smoke-crypto-vectors.ts).
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.m1_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'M1 ASSERT FAILED: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;

create or replace function pg_temp.m1_expect_error(
  p_sql text, p_code text, p_label text
) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'không có lỗi';
  exception when others then
    if position('M1 ASSERT FAILED' in sqlerrm) > 0 then
      raise;
    end if;
    if position(p_code in sqlerrm) = 0 then
      raise exception 'M1 ASSERT FAILED: % — mong %, nhận: %', p_label, p_code, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, p_code;
  end;
end $$;

-- Users: vector-user khớp TV-DEVICE-CERT-V1; user2 cho deletion path.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at
)
select
  u.id,
  '00000000-0000-0000-0000-000000000000'::uuid,
  'authenticated', 'authenticated', u.email, '',
  now(), '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('username', u.username, 'display_name', u.username),
  now(), now()
from (values
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid,
   'm1_vector@example.invalid', 'm1_vector'),
  ('59000000-0000-4000-8000-000000000002'::uuid,
   'm1_delete@example.invalid', 'm1_delete')
) as u(id, email, username);

-- Test-only public JWKs từ TV-DEVICE-CERT-V1. Không phải secret production.
create or replace function pg_temp.m1_dak()
returns jsonb language sql immutable as $$
  select '{"kty":"EC","crv":"P-256","x":"l_1W4krlRYSDeMvgO1IYUGmKXaQlGd_uP9M0jH2TZ24","y":"gmqPLKERoxXit1lrCaYhFH98ZAlv2t6pcV5ALrbTXsk","ext":true,"key_ops":[]}'::jsonb
$$;
create or replace function pg_temp.m1_dsk()
returns jsonb language sql immutable as $$
  select '{"kty":"EC","crv":"P-256","x":"8dJD5-b--A14GsYyPrpEjcOQSFQmMUX7OAbA9p44NmY","y":"Y-9cTjcVgn3ks2Wt_DkTedT-eR17JfHCTi2NGRajsbg","ext":true,"key_ops":[]}'::jsonb
$$;
create or replace function pg_temp.m1_aik_pub()
returns jsonb language sql immutable as $$
  select '{"kty":"EC","crv":"P-256","x":"wUxIWekOVEcnb9XNp5cvZDCxsYFx_5-wCy27DExy-uc","y":"SoobbGWvML4aRnwJ_QVkS76PCcR8cf8mAhJy6yfxVB4","ext":true,"key_ops":[]}'::jsonb
$$;

create or replace function pg_temp.m1_cert_payload(
  p_account uuid, p_device uuid, p_epoch integer, p_serial integer
) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'v', 1,
    'suite', 'pc-dr-p256-v1',
    'account', p_account::text,
    'device', p_device::text,
    'aik_epoch', p_epoch,
    'cert_serial', p_serial,
    'dak', pg_temp.m1_dak(),
    'dsk', pg_temp.m1_dsk(),
    'created_at', 1730000000,
    'expires_at', 1760000000,
    'device_label_hash', 'exmRCicbNIEJOGUEcniMYEi3uD72v-vxtPSk_sv0qS4',
    'capabilities', jsonb_build_array('env-v3', 'pc-dr-p256-v1')
  )
$$;

create or replace function pg_temp.m1_insert_device(
  p_user uuid, p_device uuid, p_serial integer, p_epoch integer, p_cert_user uuid,
  p_status text default 'active'
) returns void language plpgsql as $$
begin
  insert into public.crypto_devices (
    id, user_id, device_label, platform, enrollment_method, suite,
    agreement_public_key, signing_public_key, certificate_payload,
    certificate_signature, aik_epoch, cert_serial,
    cert_created_at_unix, cert_expires_at_unix, status
  ) values (
    p_device, p_user, 'QA device', 'test', 'first_bootstrap', 'pc-dr-p256-v1',
    pg_temp.m1_dak(), pg_temp.m1_dsk(),
    pg_temp.m1_cert_payload(p_cert_user, p_device, p_epoch, p_serial),
    decode('f587a747a2084d2eb062172c404e506a93f15aadd371c1e97ebc51e23ee9b323b0b3d5640b18c083eef1ebcd3235d88d392f325cd8a686e6200b77ae212f669d', 'hex'),
    p_epoch, p_serial, 1730000000, 1760000000, p_status
  );
end $$;

-- ============ Schema/RLS/privileges ==========================================
select pg_temp.m1_assert(
  (select count(*) from pg_tables
    where schemaname='public'
      and tablename in ('account_security_state','crypto_devices','recovery_backups')) = 3,
  '3 bảng M1 tồn tại');

select pg_temp.m1_assert(
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public'
      and c.relname in ('account_security_state','crypto_devices','recovery_backups')
      and c.relrowsecurity and c.relforcerowsecurity) = 3,
  '3 bảng đều enable + force RLS');

select pg_temp.m1_assert(
  not exists (select 1 from pg_policies
    where schemaname='public'
      and tablename in ('account_security_state','crypto_devices','recovery_backups')),
  'không có client policies trên bảng M1');

select pg_temp.m1_assert(
  not has_table_privilege('authenticated','public.account_security_state','SELECT')
  and not has_table_privilege('authenticated','public.crypto_devices','INSERT')
  and not has_table_privilege('anon','public.recovery_backups','SELECT')
  and has_table_privilege('service_role','public.account_security_state','SELECT')
  and has_table_privilege('service_role','public.crypto_devices','INSERT')
  and has_table_privilege('service_role','public.recovery_backups','UPDATE'),
  'grants service-only đúng');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object(
  'sub','dddddddd-dddd-4ddd-8ddd-dddddddddddd','role','authenticated')::text, true);
select pg_temp.m1_expect_error(
  $q$select * from public.account_security_state limit 1$q$,
  'permission denied', 'authenticated không select account_security_state');
select pg_temp.m1_expect_error(
  $q$select * from public.crypto_devices limit 1$q$,
  'permission denied', 'authenticated không select crypto_devices');
select pg_temp.m1_expect_error(
  $q$select * from public.recovery_backups limit 1$q$,
  'permission denied', 'authenticated không select recovery_backups');
reset role;

-- ============ account_security_state monotonic/coherence =====================
insert into public.account_security_state (user_id)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd');

select pg_temp.m1_assert(
  (select account_key_epoch = 0 and active_aik_public_key is null
   from public.account_security_state
   where user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'),
  'account state bootstrap epoch0/null AIK');

select pg_temp.m1_expect_error($q$
  insert into public.account_security_state
    (user_id, account_key_epoch, active_aik_public_key)
  values ('59000000-0000-4000-8000-000000000002', 0, '{}'::jsonb)
$q$, 'account_security_epoch_key_coherent', 'epoch0 không được có AIK');

update public.account_security_state
   set account_key_epoch=1, active_aik_public_key=pg_temp.m1_aik_pub()
 where user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
select pg_temp.m1_assert(
  (select account_key_epoch=1 and active_aik_public_key=pg_temp.m1_aik_pub()
   from public.account_security_state
   where user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'),
  'publish AIK epoch1 positive');

select pg_temp.m1_expect_error($q$
  update public.account_security_state set account_key_epoch=0
   where user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
$q$, 'account_security_epoch_rollback', 'account epoch rollback bị reject');

select pg_temp.m1_expect_error($q$
  update public.account_security_state set account_key_epoch=2
   where user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
$q$, 'account_security_aik_rotation_required', 'epoch rotation bắt buộc AIK mới');

select pg_temp.m1_expect_error($q$
  update public.account_security_state set active_aik_public_key='{}'::jsonb
   where user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
$q$, 'account_security_aik_same_epoch_mutation', 'không thay AIK trong cùng epoch');

select pg_temp.m1_expect_error($q$
  update public.account_security_state
    set user_id='59000000-0000-4000-8000-000000000002'
   where user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
$q$, 'account_security_immutable_user', 'account state user_id immutable');

select pg_temp.m1_expect_error($q$
  update public.account_security_state set created_at=now()+interval '1 day'
   where user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
$q$, 'account_security_created_immutable', 'account state created_at immutable');

update public.account_security_state set backup_schema_min=3
 where user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
select pg_temp.m1_expect_error($q$
  update public.account_security_state set backup_schema_min=2
   where user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
$q$, 'account_security_schema_rollback', 'backup_schema_min rollback bị reject');

-- ============ crypto_devices positive + mirror consistency ===================
select pg_temp.m1_insert_device(
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  1, 1,
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
);
select pg_temp.m1_assert(
  (select status='active' and cert_serial=1 and aik_epoch=1
   from public.crypto_devices
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'),
  'insert device cert hiện tại positive');

select pg_temp.m1_expect_error($q$
  update public.crypto_devices
     set certificate_payload=jsonb_set(certificate_payload,'{v}','2')
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
$q$, 'crypto_device_cert_version_invalid', 'cert payload v khác 1 bị reject');

select pg_temp.m1_expect_error($q$
  update public.crypto_devices
     set certificate_payload=jsonb_set(certificate_payload,'{aik_epoch}','2')
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
$q$, 'crypto_device_cert_epoch_mismatch', 'payload/mirror aik_epoch lệch bị reject');

select pg_temp.m1_expect_error($q$
  update public.crypto_devices
     set certificate_payload=jsonb_set(certificate_payload,'{cert_serial}','2')
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
$q$, 'crypto_device_cert_serial_mismatch', 'payload/mirror cert_serial lệch bị reject');

select pg_temp.m1_expect_error($q$
  update public.crypto_devices set agreement_public_key='{}'::jsonb
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
$q$, 'crypto_device_cert_dak_mismatch', 'payload/mirror dak lệch bị reject');

select pg_temp.m1_expect_error($q$
  update public.crypto_devices
     set certificate_payload=jsonb_set(certificate_payload,'{capabilities}','{"x":1}')
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
$q$, 'crypto_device_cert_capabilities_invalid', 'capabilities không phải array bị reject');

select pg_temp.m1_expect_error($q$
  select pg_temp.m1_insert_device(
    '59000000-0000-4000-8000-000000000002',
    '59000000-0000-4000-8000-000000000203',
    1, 1,
    '59000000-0000-4000-8000-000000000002',
    'revoked')
$q$, 'crypto_device_initial_status_invalid', 'device insert terminal status bị reject');

select pg_temp.m1_expect_error($q$
  update public.crypto_devices
     set user_id='59000000-0000-4000-8000-000000000002',
       certificate_payload=pg_temp.m1_cert_payload(
         '59000000-0000-4000-8000-000000000002',
         'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 1, 1)
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
$q$, 'crypto_device_immutable_identity', 'device user_id immutable');

select pg_temp.m1_expect_error($q$
  update public.crypto_devices set created_at=now()+interval '1 day'
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
$q$, 'crypto_device_created_immutable', 'device created_at immutable');

select pg_temp.m1_expect_error($q$
  update public.crypto_devices
     set aik_epoch=0,
       certificate_payload=pg_temp.m1_cert_payload(
         'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
         'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 0, 1)
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
$q$, 'crypto_device_epoch_rollback', 'device aik_epoch rollback bị reject');

select pg_temp.m1_expect_error($q$
  select pg_temp.m1_insert_device(
    '59000000-0000-4000-8000-000000000002',
    '59000000-0000-4000-8000-000000000201',
    1, 1,
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd')
$q$, 'crypto_device_cert_account_mismatch', 'cert account mismatch bị reject');

select pg_temp.m1_expect_error($q$
  insert into public.crypto_devices (
    id, user_id, enrollment_method, suite, agreement_public_key, signing_public_key,
    certificate_payload, certificate_signature, aik_epoch, cert_serial,
    cert_created_at_unix, cert_expires_at_unix
  ) values (
    '59000000-0000-4000-8000-000000000202',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'first_bootstrap', 'pc-dr-p256-v1',
    pg_temp.m1_dak(), pg_temp.m1_dsk(),
    pg_temp.m1_cert_payload('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      '59000000-0000-4000-8000-000000000202', 1, 1),
    '\x01'::bytea, 1, 1, 1730000000, 1760000000)
$q$, 'crypto_devices_certificate_signature_check', 'signature không đúng 64 bytes bị reject');

-- Re-certify serial2: mirror và payload cùng đổi trong một update.
update public.crypto_devices
   set cert_serial=2,
       certificate_payload=pg_temp.m1_cert_payload(
         'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
         'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 1, 2)
 where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
select pg_temp.m1_assert(
  (select cert_serial=2 and status='active' from public.crypto_devices
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'),
  're-certify serial tăng positive');

select pg_temp.m1_expect_error($q$
  update public.crypto_devices set cert_serial=1,
    certificate_payload=pg_temp.m1_cert_payload(
      'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 1, 1)
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
$q$, 'crypto_device_serial_rollback', 'cert_serial rollback bị reject');

select pg_temp.m1_expect_error($q$
  update public.crypto_devices
     set certificate_signature=decode(repeat('00',64),'hex')
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
$q$, 'crypto_device_cert_same_serial_mutation', 'không thay cert material trong cùng serial');

update public.crypto_devices
   set status='revoked', revoked_at=now(),
       revoked_by_device_id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
       revocation_reason='qa revoke'
 where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
select pg_temp.m1_assert(
  (select status='revoked' and revoked_at is not null from public.crypto_devices
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'),
  'revoke device positive');

select pg_temp.m1_expect_error($q$
  update public.crypto_devices set status='active', revoked_at=null,
    revoked_by_device_id=null, revocation_reason=null
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
$q$, 'crypto_device_terminal_status', 'revoked device không resurrect');

select pg_temp.m1_expect_error($q$
  update public.crypto_devices set device_label='renamed after revoke'
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
$q$, 'crypto_device_terminal_material_immutable', 'terminal device không đổi metadata/material');

select pg_temp.m1_expect_error($q$
  update public.crypto_devices set revocation_reason='mutated reason'
   where id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
$q$, 'crypto_device_revocation_immutable', 'revocation metadata immutable');

-- ============ recovery_backups guards ========================================
insert into public.recovery_backups (
  id, user_id, account_key_epoch, wrap_method,
  kdf_salt, kdf_iterations, ciphertext, iv
) values (
  '59000000-0000-4000-8000-000000000301',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  1, 'passphrase',
  decode(repeat('11',32),'hex'), 600000,
  '\x0102'::bytea, decode(repeat('02',12),'hex')
);
select pg_temp.m1_assert(
  (select status='pending' and activated_at is null and pending_expires_at is not null
   from public.recovery_backups
   where id='59000000-0000-4000-8000-000000000301'),
  'insert pending passphrase backup positive');

insert into public.recovery_backups (
  id, user_id, account_key_epoch, wrap_method,
  credential_id, kdf_salt, ciphertext, iv
) values (
  '59000000-0000-4000-8000-000000000302',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  1, 'webauthn_prf',
  '\xabab'::bytea, decode(repeat('12',32),'hex'),
  '\x0102'::bytea, decode(repeat('03',12),'hex')
);
select pg_temp.m1_assert(
  (select status='pending' and credential_id='\xabab'::bytea and kdf_iterations is null
   from public.recovery_backups
   where id='59000000-0000-4000-8000-000000000302'),
  'insert pending PRF backup positive');

select pg_temp.m1_expect_error($q$
  insert into public.recovery_backups (
    id, user_id, account_key_epoch, wrap_method,
    kdf_salt, kdf_iterations, ciphertext, iv, status, activated_at
  ) values (
    '59000000-0000-4000-8000-000000000307',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    1, 'passphrase', decode(repeat('16',32),'hex'), 600000,
    '\x0102'::bytea, decode(repeat('07',12),'hex'), 'active', now())
$q$, 'recovery_backup_initial_status_invalid', 'không mint backup active trực tiếp');

select pg_temp.m1_expect_error($q$
  insert into public.recovery_backups (
    id, user_id, account_key_epoch, wrap_method,
    credential_id, kdf_salt, kdf_iterations, ciphertext, iv
  ) values (
    '59000000-0000-4000-8000-000000000308',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    1, 'webauthn_prf', '\xabab'::bytea, decode(repeat('17',32),'hex'), 600000,
    '\x0102'::bytea, decode(repeat('08',12),'hex'))
$q$, 'recovery_backups_wrap_params_coherent', 'PRF row không được mang kdf_iterations');

select pg_temp.m1_expect_error($q$
  insert into public.recovery_backups (
    id, user_id, account_key_epoch, wrap_method,
    kdf_salt, kdf_iterations, ciphertext, iv
  ) values (
    '59000000-0000-4000-8000-000000000309',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    0, 'passphrase', decode(repeat('18',32),'hex'), 600000,
    '\x0102'::bytea, decode(repeat('09',12),'hex'))
$q$, 'recovery_backups_account_key_epoch_check', 'backup epoch0 bị reject');

select pg_temp.m1_expect_error($q$
  insert into public.recovery_backups (
    id, user_id, account_key_epoch, wrap_method,
    kdf_salt, kdf_iterations, ciphertext, iv
  ) values (
    '59000000-0000-4000-8000-000000000310',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    1, 'passphrase', decode(repeat('19',31),'hex'), 600000,
    '\x0102'::bytea, decode(repeat('0a',12),'hex'))
$q$, 'recovery_backups_kdf_salt_check', 'kdf_salt không đúng 32 bytes bị reject');

select pg_temp.m1_expect_error($q$
  insert into public.recovery_backups (
    id, user_id, account_key_epoch, wrap_method,
    kdf_salt, kdf_iterations, ciphertext, iv
  ) values (
    '59000000-0000-4000-8000-000000000311',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    1, 'passphrase', decode(repeat('20',32),'hex'), 600000,
    '\x0102'::bytea, decode(repeat('0b',11),'hex'))
$q$, 'recovery_backups_iv_check', 'iv không đúng 12 bytes bị reject');

select pg_temp.m1_expect_error($q$
  insert into public.recovery_backups (
    id, user_id, account_key_epoch, wrap_method,
    kdf_salt, kdf_iterations, ciphertext, iv
  ) values (
    '59000000-0000-4000-8000-000000000303',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    1, 'passphrase', decode(repeat('13',32),'hex'), 599999,
    '\x0102'::bytea, decode(repeat('04',12),'hex'))
$q$, 'recovery_backups_kdf_iterations_check', 'PBKDF2 iterations <600k bị reject');

select pg_temp.m1_expect_error($q$
  insert into public.recovery_backups (
    id, user_id, account_key_epoch, wrap_method,
    credential_id, kdf_salt, kdf_iterations, ciphertext, iv
  ) values (
    '59000000-0000-4000-8000-000000000304',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    1, 'passphrase', '\xabab'::bytea, decode(repeat('14',32),'hex'), 600000,
    '\x0102'::bytea, decode(repeat('05',12),'hex'))
$q$, 'recovery_backups_wrap_params_coherent', 'passphrase row không được mang credential_id');

select pg_temp.m1_expect_error($q$
  update public.recovery_backups set pending_expires_at=now()+interval '99 days'
   where id='59000000-0000-4000-8000-000000000301'
$q$, 'recovery_backup_pending_timing_immutable', 'không tự extend pending TTL');

update public.recovery_backups set status='active'
 where id='59000000-0000-4000-8000-000000000301';
select pg_temp.m1_assert(
  (select status='active' and activated_at is not null and pending_expires_at is null
   from public.recovery_backups
   where id='59000000-0000-4000-8000-000000000301'),
  'pending → active transition positive');

-- Replacement chain cố ý tồn tại khi execute_key_reset mass-delete: regression
-- cho quyết định không dùng self-FK ON DELETE SET NULL (tránh trigger conflict).
insert into public.recovery_backups (
  id, user_id, account_key_epoch, wrap_method,
  kdf_salt, kdf_iterations, ciphertext, iv, replaces_backup_id
) values (
  '59000000-0000-4000-8000-000000000306',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  1, 'passphrase',
  decode(repeat('21',32),'hex'), 600000,
  '\x0102'::bytea, decode(repeat('0c',12),'hex'),
  '59000000-0000-4000-8000-000000000301'
);

select pg_temp.m1_expect_error($q$
  update public.recovery_backups set ciphertext='\x0304'::bytea
   where id='59000000-0000-4000-8000-000000000301'
$q$, 'recovery_backup_immutable_material', 'ciphertext immutable sau insert');

select pg_temp.m1_expect_error($q$
  update public.recovery_backups set status='pending'
   where id='59000000-0000-4000-8000-000000000301'
$q$, 'recovery_backup_active_immutable', 'active backup không quay lại pending');

-- ============ legacy reset compatibility =====================================
select pg_temp.m1_assert(
  has_function_privilege('service_role','public.execute_key_reset(uuid,uuid)','EXECUTE')
  and not has_function_privilege('authenticated','public.execute_key_reset(uuid,uuid)','EXECUTE')
  and has_function_privilege('service_role','public.pc_account_delete_public_data(uuid,text)','EXECUTE')
  and not has_function_privilege('authenticated','public.pc_account_delete_public_data(uuid,text)','EXECUTE'),
  'cleanup RPCs vẫn service-role only');

insert into public.key_reset_requests (
  id, user_id, status, ready_at
) values (
  '59000000-0000-4000-8000-000000000401',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  'pending', now() - interval '1 minute'
);

create temp table m1_reset_result (
  request_status text,
  did_execute boolean,
  revocation_pending boolean
) on commit drop;
insert into m1_reset_result
select * from public.execute_key_reset(
  '59000000-0000-4000-8000-000000000401',
  'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
);

select pg_temp.m1_assert(
  (select did_execute and request_status='completed' and revocation_pending
   from m1_reset_result),
  'execute_key_reset vẫn trả result shape cũ');

select pg_temp.m1_assert(
  not exists(select 1 from public.recovery_backups
    where user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd')
  and not exists(select 1 from public.crypto_devices
    where user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd')
  and not exists(select 1 from public.account_security_state
    where user_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd'),
  'execute_key_reset wipe cả v3 backups/devices/account state');

-- ============ account deletion compatibility =================================
insert into public.account_security_state (
  user_id, account_key_epoch, active_aik_public_key, backup_schema_min
) values (
  '59000000-0000-4000-8000-000000000002', 1, pg_temp.m1_aik_pub(), 3
);
select pg_temp.m1_insert_device(
  '59000000-0000-4000-8000-000000000002',
  '59000000-0000-4000-8000-000000000501',
  1, 1,
  '59000000-0000-4000-8000-000000000002'
);
insert into public.recovery_backups (
  id, user_id, account_key_epoch, wrap_method,
  kdf_salt, kdf_iterations, ciphertext, iv
) values (
  '59000000-0000-4000-8000-000000000305',
  '59000000-0000-4000-8000-000000000002',
  1, 'passphrase',
  decode(repeat('15',32),'hex'), 600000,
  '\x0102'::bytea, decode(repeat('06',12),'hex')
);

insert into public.account_deletion_jobs (
  id, uid, status, step, resume_token_hash,
  lease_owner, lease_expires_at
) values (
  '59000000-0000-4000-8000-000000000601',
  '59000000-0000-4000-8000-000000000002',
  'deleting', 'database', repeat('d', 64),
  'qa-worker', now() + interval '1 minute'
);

do $$
declare
  v_job public.account_deletion_jobs%rowtype;
begin
  select * into v_job from public.pc_account_delete_public_data(
    '59000000-0000-4000-8000-000000000601', 'qa-worker');

  perform pg_temp.m1_assert(
    not exists(select 1 from public.recovery_backups
      where user_id='59000000-0000-4000-8000-000000000002')
    and not exists(select 1 from public.crypto_devices
      where user_id='59000000-0000-4000-8000-000000000002')
    and not exists(select 1 from public.account_security_state
      where user_id='59000000-0000-4000-8000-000000000002'),
    'account deletion database-stage wipe cả v3 rows');

  perform pg_temp.m1_assert(
    v_job.step='storage_verify' and v_job.status='pending',
    'deletion job vẫn transition sang storage_verify');
end $$;

do $$
begin
  raise notice 'M1 SECURITY SCHEMA QA PASS';
end $$;
rollback;
