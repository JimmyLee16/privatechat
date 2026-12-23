-- M1-PR5 QA — bootstrap_crypto_device + revoke_crypto_device RPCs.
-- LOCAL/STAGING ONLY sau khi apply 0059+0062; KHÔNG production.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/m1-device-rpcs.sql
-- Fixture rollback toàn bộ. Lưu ý: PGlite single-connection không test được
-- true concurrency — advisory lock correctness cần staging test với 2 sessions;
-- file này cover sequential races/idempotency/conflict paths.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.m1r_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'M1R ASSERT FAILED: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;

create or replace function pg_temp.m1r_expect_error(
  p_sql text, p_code text, p_label text
) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'khong co loi';
  exception when others then
    if position('M1R ASSERT FAILED' in sqlerrm) > 0 then
      raise;
    end if;
    if position(p_code in sqlerrm) = 0 then
      raise exception 'M1R ASSERT FAILED: % — mong %, nhan: %', p_label, p_code, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, p_code;
  end;
end $$;

-- Distinct test-only public JWKs per device (unique constraints). Không phải
-- key thật — chỉ cần shape hợp lệ cho SQL layer tests.
create or replace function pg_temp.m1r_dak(p_n integer)
returns jsonb language sql immutable as $$
  select (jsonb_build_object(
    'kty','EC','crv','P-256',
    'x', 'wUxIWekOVEcnb9XNp5cvZDCxsYFx_5-wCy27DExy-' || lpad(p_n::text, 3, '0'),
    'y', 'SoobbGWvML4aRnwJ_QVkS76PCcR8cf8mAhJy6yfx' || lpad(p_n::text, 3, '0'),
    'ext', true, 'key_ops', jsonb_build_array()
  ))
$$;

create or replace function pg_temp.m1r_aik()
returns jsonb language sql immutable as $$
  select '{"kty":"EC","crv":"P-256","x":"l_1W4krlRYSDeMvgO1IYUGmKXaQlGd_uP9M0jH2TZ24","y":"gmqPLKERoxXit1lrCaYhFH98ZAlv2t6pcV5ALrbTXsk","ext":true,"key_ops":[]}'::jsonb
$$;

create or replace function pg_temp.m1r_aik_other()
returns jsonb language sql immutable as $$
  select '{"kty":"EC","crv":"P-256","x":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","y":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB","ext":true,"key_ops":[]}'::jsonb
$$;

-- Cert payload khớp đúng mirror-shape trigger của 0059.
create or replace function pg_temp.m1r_cert(
  p_account uuid, p_device uuid, p_epoch integer, p_serial integer, p_keyn integer
) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'v', 1,
    'suite', 'pc-dr-p256-v1',
    'account', p_account::text,
    'device', p_device::text,
    'aik_epoch', p_epoch,
    'cert_serial', p_serial,
    'dak', pg_temp.m1r_dak(p_keyn),
    'dsk', pg_temp.m1r_dak(p_keyn + 100),
    'created_at', 1730000000,
    'expires_at', 1760000000,
    'capabilities', jsonb_build_array('env-v3', 'pc-dr-p256-v1')
  )
$$;

create or replace function pg_temp.m1r_sig()
returns bytea language sql immutable as $$
  select decode('f587a747a2084d2eb062172c404e506a93f15aadd371c1e97ebc51e23ee9b323b0b3d5640b18c083eef1ebcd3235d88d392f325cd8a686e6200b77ae212f669d', 'hex')::bytea
$$;

-- Bootstrap helper cho gọn.
create or replace function pg_temp.m1r_bootstrap(
  p_user uuid, p_device uuid, p_epoch integer, p_serial integer, p_keyn integer,
  p_aik jsonb default null
) returns table(device_id uuid, account_key_epoch integer, already_bootstrapped boolean)
language plpgsql as $$
begin
  return query select b.device_id, b.account_key_epoch, b.already_bootstrapped
    from public.bootstrap_crypto_device(
      p_user, p_device, 'QA device', 'test',
      coalesce(p_aik, pg_temp.m1r_aik()),
      pg_temp.m1r_dak(p_keyn), pg_temp.m1r_dak(p_keyn + 100),
      pg_temp.m1r_cert(p_user, p_device, p_epoch, p_serial, p_keyn),
      pg_temp.m1r_sig(),
      p_epoch, p_serial, 1730000000, 1760000000
    ) as b;
end $$;

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at
)
select u.id, '00000000-0000-0000-0000-000000000000'::uuid,
  'authenticated','authenticated', u.email, '', now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('username', u.username), now(), now()
from (values
  ('65000000-0000-4000-8000-000000000001'::uuid,'m1r_u1@example.invalid','m1r_u1'),
  ('65000000-0000-4000-8000-000000000002'::uuid,'m1r_u2@example.invalid','m1r_u2'),
  ('65000000-0000-4000-8000-000000000003'::uuid,'m1r_u3@example.invalid','m1r_u3'),
  ('65000000-0000-4000-8000-000000000004'::uuid,'m1r_u4@example.invalid','m1r_u4')
) as u(id, email, username);

-- ============ B1: bootstrap happy path — tạo state epoch 1 + device =========
select pg_temp.m1r_assert(
  (select account_key_epoch = 1 and already_bootstrapped = false
   from pg_temp.m1r_bootstrap(
     '65000000-0000-4000-8000-000000000001',
     '66000000-0000-4000-8000-0000000000a1', 1, 1, 1)),
  'bootstrap lan dau tao device va tra epoch 1');
select pg_temp.m1r_assert(
  (select account_key_epoch = 1 and active_aik_public_key = pg_temp.m1r_aik()
   from public.account_security_state
   where user_id = '65000000-0000-4000-8000-000000000001'),
  'security state duoc publish epoch 1 voi AIK dung');
select pg_temp.m1r_assert(
  (select status = 'active' and enrollment_method = 'first_bootstrap'
   from public.crypto_devices
   where id = '66000000-0000-4000-8000-0000000000a1'),
  'device active voi enrollment first_bootstrap');

-- ============ B2: retry nguyen trang → idempotent ==========================
select pg_temp.m1r_assert(
  (select already_bootstrapped = true
   from pg_temp.m1r_bootstrap(
     '65000000-0000-4000-8000-000000000001',
     '66000000-0000-4000-8000-0000000000a1', 1, 1, 1)),
  'retry bootstrap nguyen trang idempotent already_bootstrapped=true');
select pg_temp.m1r_assert(
  (select count(*) = 1 from public.crypto_devices
   where user_id = '65000000-0000-4000-8000-000000000001'),
  'retry khong tao them device row');

-- ============ B3: device khac bootstrap tiep → already_bootstrapped ========
select pg_temp.m1r_expect_error(
  $q$select public.bootstrap_crypto_device(
    '65000000-0000-4000-8000-000000000001',
    '66000000-0000-4000-8000-0000000000a2', 'QA', 'test',
    pg_temp.m1r_aik(),
    pg_temp.m1r_dak(2), pg_temp.m1r_dak(102),
    pg_temp.m1r_cert('65000000-0000-4000-8000-000000000001',
      '66000000-0000-4000-8000-0000000000a2', 1, 1, 2),
    pg_temp.m1r_sig(), 1, 1, 1730000000, 1760000000)$q$,
  'already_bootstrapped', 'account da co device khong bootstrap them duoc');

-- ============ B4: device_id conflict khac material =========================
select pg_temp.m1r_expect_error(
  $q$select public.bootstrap_crypto_device(
    '65000000-0000-4000-8000-000000000001',
    '66000000-0000-4000-8000-0000000000a1', 'QA', 'test',
    pg_temp.m1r_aik(),
    pg_temp.m1r_dak(9), pg_temp.m1r_dak(109),
    pg_temp.m1r_cert('65000000-0000-4000-8000-000000000001',
      '66000000-0000-4000-8000-0000000000a1', 1, 1, 9),
    pg_temp.m1r_sig(), 1, 1, 1730000000, 1760000000)$q$,
  'device_id_conflict', 'cung device id khac material bi conflict');

-- ============ B5: state epoch 0 co san → bootstrap nang len 1 ==============
insert into public.account_security_state(user_id, account_key_epoch)
values ('65000000-0000-4000-8000-000000000002', 0);
select pg_temp.m1r_assert(
  (select account_key_epoch = 1
   from pg_temp.m1r_bootstrap(
     '65000000-0000-4000-8000-000000000002',
     '66000000-0000-4000-8000-0000000000b1', 1, 1, 3)),
  'state epoch 0 duoc nang len 1 khi bootstrap');

-- ============ B6: crash recovery — AIK da publish, chua co device ==========
-- user3: state epoch 1 voi AIK san nhung khong device nao (crash path cu).
insert into public.account_security_state(user_id, account_key_epoch, active_aik_public_key)
values ('65000000-0000-4000-8000-000000000003', 1, pg_temp.m1r_aik());
select pg_temp.m1r_assert(
  (select account_key_epoch = 1
   from pg_temp.m1r_bootstrap(
     '65000000-0000-4000-8000-000000000003',
     '66000000-0000-4000-8000-0000000000c1', 1, 1, 4)),
  'crash recovery: AIK san + khong device van bootstrap duoc');

-- ============ B7: AIK mismatch → reject ====================================
-- user3 da co device tu B6 — dung user4 cho mismatch test.
insert into public.account_security_state(user_id, account_key_epoch, active_aik_public_key)
values ('65000000-0000-4000-8000-000000000004', 1, pg_temp.m1r_aik());
select pg_temp.m1r_expect_error(
  $q$select public.bootstrap_crypto_device(
    '65000000-0000-4000-8000-000000000004',
    '66000000-0000-4000-8000-0000000000d1', 'QA', 'test',
    pg_temp.m1r_aik_other(),
    pg_temp.m1r_dak(5), pg_temp.m1r_dak(105),
    pg_temp.m1r_cert('65000000-0000-4000-8000-000000000004',
      '66000000-0000-4000-8000-0000000000d1', 1, 1, 5),
    pg_temp.m1r_sig(), 1, 1, 1730000000, 1760000000)$q$,
  'aik_mismatch', 'AIK khac voi da publish bi reject');

-- ============ B8: epoch mismatch → reject ==================================
select pg_temp.m1r_expect_error(
  $q$select public.bootstrap_crypto_device(
    '65000000-0000-4000-8000-000000000004',
    '66000000-0000-4000-8000-0000000000d2', 'QA', 'test',
    pg_temp.m1r_aik(),
    pg_temp.m1r_dak(6), pg_temp.m1r_dak(106),
    pg_temp.m1r_cert('65000000-0000-4000-8000-000000000004',
      '66000000-0000-4000-8000-0000000000d2', 2, 1, 6),
    pg_temp.m1r_sig(), 2, 1, 1730000000, 1760000000)$q$,
  'epoch_mismatch', 'cert epoch khac epoch hien tai bi reject');

-- ============ R1: revoke happy path ========================================
-- user1 co device a1; them device thu 2 bang direct insert (gia lap trusted
-- enrollment tuong lai) roi dung no revoke a1... thuc ra revoke tu a1 cung
-- duoc (self-revoke) — test ca hai.
insert into public.crypto_devices (
  id, user_id, device_label, platform, enrollment_method, suite,
  agreement_public_key, signing_public_key, certificate_payload,
  certificate_signature, aik_epoch, cert_serial,
  cert_created_at_unix, cert_expires_at_unix
) values (
  '66000000-0000-4000-8000-0000000000a7',
  '65000000-0000-4000-8000-000000000001', 'QA second', 'test', 'trusted_device',
  'pc-dr-p256-v1', pg_temp.m1r_dak(7), pg_temp.m1r_dak(107),
  pg_temp.m1r_cert('65000000-0000-4000-8000-000000000001',
    '66000000-0000-4000-8000-0000000000a7', 1, 1, 7),
  pg_temp.m1r_sig(), 1, 1, 1730000000, 1760000000
);
select pg_temp.m1r_assert(
  (select revoked = true and already_revoked = false and remaining_active = 1
   from public.revoke_crypto_device(
     '65000000-0000-4000-8000-000000000001',
     '66000000-0000-4000-8000-0000000000a1',
     '66000000-0000-4000-8000-0000000000a7',
     'mat thiet bi')),
  'revoke device bang device active khac thanh cong');
select pg_temp.m1r_assert(
  (select status = 'revoked' and revoked_at is not null
     and revoked_by_device_id = '66000000-0000-4000-8000-0000000000a7'
     and revocation_reason = 'mat thiet bi'
   from public.crypto_devices
   where id = '66000000-0000-4000-8000-0000000000a1'),
  'revocation metadata ghi dung');

-- ============ R2: double-revoke → idempotent ===============================
select pg_temp.m1r_assert(
  (select revoked = false and already_revoked = true
   from public.revoke_crypto_device(
     '65000000-0000-4000-8000-000000000001',
     '66000000-0000-4000-8000-0000000000a1',
     '66000000-0000-4000-8000-0000000000a7',
     'mat thiet bi')),
  'revoke lai idempotent already_revoked=true');

-- ============ R3: revoker da revoked khong revoke tiep duoc ================
select pg_temp.m1r_expect_error(
  $q$select public.revoke_crypto_device(
    '65000000-0000-4000-8000-000000000001',
    '66000000-0000-4000-8000-0000000000a7',
    '66000000-0000-4000-8000-0000000000a1',
    'revoke squabble')$q$,
  'revoker_not_active', 'device da revoked khong duoc revoke device khac');

-- ============ R4: self-revoke ==============================================
select pg_temp.m1r_assert(
  (select revoked = true and remaining_active = 0
   from public.revoke_crypto_device(
     '65000000-0000-4000-8000-000000000001',
     '66000000-0000-4000-8000-0000000000a7',
     '66000000-0000-4000-8000-0000000000a7',
     'tu huy chinh minh')),
  'self-revoke duoc phep, remaining_active = 0');

-- ============ R5: revoke device user khac → no_device ======================
select pg_temp.m1r_expect_error(
  $q$select public.revoke_crypto_device(
    '65000000-0000-4000-8000-000000000001',
    '66000000-0000-4000-8000-0000000000b1',
    '66000000-0000-4000-8000-0000000000a7',
    'x')$q$,
  'no_device', 'revoke device cua user khac bi no_device (khong oracle)');

-- ============ grants regression ============================================
select pg_temp.m1r_assert(
  has_function_privilege('service_role','public.revoke_crypto_device(uuid,uuid,uuid,text)','EXECUTE')
  and not has_function_privilege('authenticated','public.revoke_crypto_device(uuid,uuid,uuid,text)','EXECUTE')
  and has_function_privilege('service_role','public.bootstrap_crypto_device(uuid,uuid,text,text,jsonb,jsonb,jsonb,jsonb,bytea,integer,integer,bigint,bigint)','EXECUTE')
  and not has_function_privilege('authenticated','public.bootstrap_crypto_device(uuid,uuid,text,text,jsonb,jsonb,jsonb,jsonb,bytea,integer,integer,bigint,bigint)','EXECUTE'),
  'ca hai RPC deu service-role only');

rollback;
