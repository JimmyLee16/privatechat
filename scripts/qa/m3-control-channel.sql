-- M3-PR6 QA — device-to-device control channel RPCs.
-- LOCAL/STAGING ONLY sau khi apply 0067; KHÔNG production.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/m3-control-channel.sql
-- Fixture rollback toàn bộ. PGlite single-connection — true races cần staging
-- 2 sessions; file này cover authorization/audience/shape/retry/ack/cap/grants.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.ctl_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'CTL ASSERT FAILED: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;

create or replace function pg_temp.ctl_expect_error(
  p_sql text, p_code text, p_label text
) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'khong co loi';
  exception when others then
    if position('CTL ASSERT FAILED' in sqlerrm) > 0 then
      raise;
    end if;
    if position(p_code in sqlerrm) = 0 then
      raise exception 'CTL ASSERT FAILED: % — mong %, nhan: %', p_label, p_code, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, p_code;
  end;
end $$;

-- Cert/public JWK helpers (shape mirror 0059/0064; key material chỉ là fixture).
create or replace function pg_temp.ctl_dak(p_n integer)
returns jsonb language sql immutable as $$
  select (jsonb_build_object(
    'kty','EC','crv','P-256',
    'x', 'wUxIWekOVEcnb9XNp5cvZDCxsYFx_5-wCy27DExy-' || lpad(p_n::text, 3, '0'),
    'y', 'SoobbGWvML4aRnwJ_QVkS76PCcR8cf8mAhJy6yfx' || lpad(p_n::text, 3, '0'),
    'ext', true, 'key_ops', jsonb_build_array()
  ))
$$;

create or replace function pg_temp.ctl_cert(
  p_account uuid, p_device uuid, p_epoch integer, p_serial integer, p_keyn integer
) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'v', 1, 'suite', 'pc-dr-p256-v1',
    'account', p_account::text, 'device', p_device::text,
    'aik_epoch', p_epoch, 'cert_serial', p_serial,
    'dak', pg_temp.ctl_dak(p_keyn),
    'dsk', pg_temp.ctl_dak(p_keyn + 100),
    'created_at', 1730000000, 'expires_at', 1760000000,
    'capabilities', jsonb_build_array('env-v3', 'pc-dr-p256-v1')
  )
$$;

create or replace function pg_temp.ctl_sig()
returns bytea language sql immutable as $$
  select decode('f587a747a2084d2eb062172c404e506a93f15aadd371c1e97ebc51e23ee9b323b0b3d5640b18c083eef1ebcd3235d88d392f325cd8a686e6200b77ae212f669d', 'hex')::bytea
$$;

-- Insert device trực tiếp (bypass bootstrap RPC — QA schema layer).
create or replace function pg_temp.ctl_device(
  p_user uuid, p_device uuid, p_keyn integer, p_status text default 'active'
) returns void language plpgsql as $$
begin
  insert into public.crypto_devices (
    id, user_id, device_label, enrollment_method, suite,
    agreement_public_key, signing_public_key,
    certificate_payload, certificate_signature,
    aik_epoch, cert_serial, cert_created_at_unix, cert_expires_at_unix,
    status
  ) values (
    p_device, p_user, 'qa-control', 'first_bootstrap', 'pc-dr-p256-v1',
    pg_temp.ctl_dak(p_keyn), pg_temp.ctl_dak(p_keyn + 100),
    pg_temp.ctl_cert(p_user, p_device, 1, p_keyn, p_keyn),
    pg_temp.ctl_sig(),
    1, p_keyn, 1730000000, 1760000000, p_status
  );
end $$;

create or replace function pg_temp.ctl_as(p_user uuid)
returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_user::text, 'role', 'authenticated')::text, true)
$$;

-- Envelope giả deterministic, server opaque nhưng đủ min length của 0067.
create or replace function pg_temp.ctl_env(p_seed integer)
returns text language sql immutable as $$
  select encode(extensions.digest('ctl-envelope-seed-' || p_seed, 'sha256') ||
                substring(encode(extensions.digest('ctl-envelope-pad-' || p_seed, 'sha256'), 'hex')::bytea, 1, 16), 'hex')
$$;

-- ============ Fixtures =========================================================
-- A/B cùng member conv chính. X stranger không share audience. S user isolated
-- để chứng minh self cross-device không cần conv. P là dad của child B nhưng
-- không là member conv → P vẫn thuộc oversight audience của conv có B.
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
  ('6a000000-0000-4000-8000-000000000001'::uuid,'ctl_a@example.invalid','ctl_a'),
  ('6a000000-0000-4000-8000-000000000002'::uuid,'ctl_b@example.invalid','ctl_b'),
  ('6a000000-0000-4000-8000-000000000003'::uuid,'ctl_x@example.invalid','ctl_x'),
  ('6a000000-0000-4000-8000-000000000004'::uuid,'ctl_s@example.invalid','ctl_s'),
  ('6a000000-0000-4000-8000-000000000005'::uuid,'ctl_p@example.invalid','ctl_p')
) as u(id, email, username);

insert into public.profiles (id, username)
values
  ('6a000000-0000-4000-8000-000000000001', 'ctl_a'),
  ('6a000000-0000-4000-8000-000000000002', 'ctl_b'),
  ('6a000000-0000-4000-8000-000000000003', 'ctl_x'),
  ('6a000000-0000-4000-8000-000000000004', 'ctl_s'),
  ('6a000000-0000-4000-8000-000000000005', 'ctl_p')
on conflict (id) do nothing;

insert into public.conversations (id, type)
values ('6a100000-0000-4000-8000-000000000001', 'group')
on conflict (id) do nothing;
insert into public.conversation_members (conversation_id, user_id)
values
  ('6a100000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-000000000001'),
  ('6a100000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-000000000002')
on conflict do nothing;

insert into public.families (id, name)
values ('6a400000-0000-4000-8000-000000000001', 'ctl family')
on conflict (id) do nothing;
insert into public.family_members (family_id, user_id, role)
values
  ('6a400000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-000000000002', 'child'),
  ('6a400000-0000-4000-8000-000000000001', '6a000000-0000-4000-8000-000000000005', 'dad')
on conflict do nothing;

-- Devices.
-- A: a1 active sender, a2 active self-target, a3 revoked sender-negative.
select pg_temp.ctl_device('6a000000-0000-4000-8000-000000000001', '6a200000-0000-4000-8000-0000000000a1', 1);
select pg_temp.ctl_device('6a000000-0000-4000-8000-000000000001', '6a200000-0000-4000-8000-0000000000a2', 2);
select pg_temp.ctl_device('6a000000-0000-4000-8000-000000000001', '6a200000-0000-4000-8000-0000000000a3', 3);
-- B: b1 active recipient, b2 revoked recipient-negative, b3 cap mailbox.
select pg_temp.ctl_device('6a000000-0000-4000-8000-000000000002', '6a200000-0000-4000-8000-0000000000b1', 4);
select pg_temp.ctl_device('6a000000-0000-4000-8000-000000000002', '6a200000-0000-4000-8000-0000000000b2', 5);
select pg_temp.ctl_device('6a000000-0000-4000-8000-000000000002', '6a200000-0000-4000-8000-0000000000b3', 6);
-- X/S/P devices.
select pg_temp.ctl_device('6a000000-0000-4000-8000-000000000003', '6a200000-0000-4000-8000-0000000000c1', 7);
select pg_temp.ctl_device('6a000000-0000-4000-8000-000000000004', '6a200000-0000-4000-8000-0000000000d1', 8);
select pg_temp.ctl_device('6a000000-0000-4000-8000-000000000004', '6a200000-0000-4000-8000-0000000000d2', 9);
select pg_temp.ctl_device('6a000000-0000-4000-8000-000000000005', '6a200000-0000-4000-8000-0000000000e1', 10);

update public.crypto_devices
   set status = 'revoked',
       revoked_at = now(),
       revoked_by_device_id = '6a200000-0000-4000-8000-0000000000a1',
       revocation_reason = 'qa revoked sender device'
 where id = '6a200000-0000-4000-8000-0000000000a3';
update public.crypto_devices
   set status = 'revoked',
       revoked_at = now(),
       revoked_by_device_id = '6a200000-0000-4000-8000-0000000000b1',
       revocation_reason = 'qa revoked recipient device'
 where id = '6a200000-0000-4000-8000-0000000000b2';

create temporary table ctl_vars(key text primary key, val uuid) on commit drop;
create or replace function pg_temp.ctl_var(p_key text)
returns uuid language sql stable as $$
  select val from pg_temp.ctl_vars where key = p_key
$$;

-- ============ T1: happy path insert/fetch/ack =================================
select pg_temp.ctl_as('6a000000-0000-4000-8000-000000000001');
select public.control_envelope_insert(
  '6a200000-0000-4000-8000-0000000000b1',
  '6a200000-0000-4000-8000-0000000000a1',
  '6a300000-0000-4000-8000-000000000001',
  pg_temp.ctl_env(1));

select pg_temp.ctl_assert(
  (select count(*) = 1
     from public.control_envelopes
    where recipient_device_id = '6a200000-0000-4000-8000-0000000000b1'
      and sender_device_id = '6a200000-0000-4000-8000-0000000000a1'
      and control_id = '6a300000-0000-4000-8000-000000000001'
      and envelope_hex = pg_temp.ctl_env(1)),
  'T1a A insert control toi device B cung audience thanh cong');

select pg_temp.ctl_as('6a000000-0000-4000-8000-000000000002');
select pg_temp.ctl_assert(
  (select count(*) = 1
     from public.control_envelopes_fetch(
       '6a200000-0000-4000-8000-0000000000b1', 100) f
    where f.control_id = '6a300000-0000-4000-8000-000000000001'
      and f.envelope_hex = pg_temp.ctl_env(1)),
  'T1b B fetch thay control row cua device minh');

-- Fetch KHÔNG consume row: vẫn thấy cho tới khi ack explicit.
select pg_temp.ctl_assert(
  (select count(*) = 1
     from public.control_envelopes
    where control_id = '6a300000-0000-4000-8000-000000000001'),
  'T1c fetch khong xoa row');

insert into pg_temp.ctl_vars(key, val)
select 't1_row', id
  from public.control_envelopes
 where recipient_device_id = '6a200000-0000-4000-8000-0000000000b1'
   and control_id = '6a300000-0000-4000-8000-000000000001';

select pg_temp.ctl_assert(
  public.control_envelope_ack(
    '6a200000-0000-4000-8000-0000000000b1',
    array[pg_temp.ctl_var('t1_row')]
  ) = 1,
  'T1d ack xoa dung 1 row va tra count=1');
select pg_temp.ctl_assert(
  (select count(*) = 0
     from public.control_envelopes
    where id = pg_temp.ctl_var('t1_row')),
  'T1e row sau ack khong con');
select pg_temp.ctl_assert(
  public.control_envelope_ack(
    '6a200000-0000-4000-8000-0000000000b1',
    array[pg_temp.ctl_var('t1_row')]
  ) = 0,
  'T1f ack retry idempotent tra count=0');

-- ============ T2: stranger không share audience ===============================
select pg_temp.ctl_as('6a000000-0000-4000-8000-000000000003');
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a200000-0000-4000-8000-0000000000b1',
    '6a200000-0000-4000-8000-0000000000c1',
    '6a300000-0000-4000-8000-000000000002',
    pg_temp.ctl_env(2))$$,
  'control_recipient_not_in_audience', 'T2 stranger khong share audience bi chan');

-- ============ T3: self cross-device luôn được phép ============================
select pg_temp.ctl_as('6a000000-0000-4000-8000-000000000004');
select public.control_envelope_insert(
  '6a200000-0000-4000-8000-0000000000d2',
  '6a200000-0000-4000-8000-0000000000d1',
  '6a300000-0000-4000-8000-000000000003',
  pg_temp.ctl_env(3));
select pg_temp.ctl_assert(
  (select count(*) = 1
     from public.control_envelopes
    where recipient_device_id = '6a200000-0000-4000-8000-0000000000d2'
      and sender_device_id = '6a200000-0000-4000-8000-0000000000d1'
      and control_id = '6a300000-0000-4000-8000-000000000003'),
  'T3 self cross-device khong can shared conv van duoc phep');

-- ============ T4: recipient revoked/nonexistent ===============================
select pg_temp.ctl_as('6a000000-0000-4000-8000-000000000001');
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a200000-0000-4000-8000-0000000000b2',
    '6a200000-0000-4000-8000-0000000000a1',
    '6a300000-0000-4000-8000-000000000004',
    pg_temp.ctl_env(4))$$,
  'control_recipient_invalid', 'T4a recipient revoked bi chan');
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a299999-0000-4000-8000-000000000999',
    '6a200000-0000-4000-8000-0000000000a1',
    '6a300000-0000-4000-8000-000000000005',
    pg_temp.ctl_env(5))$$,
  'control_recipient_invalid', 'T4b recipient khong ton tai bi chan');

-- ============ T5: envelope/control shape ======================================
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a200000-0000-4000-8000-0000000000b1',
    '6a200000-0000-4000-8000-0000000000a1',
    '6a300000-0000-4000-8000-000000000006',
    'abc')$$,
  'control_envelope_shape_invalid', 'T5a hex le bi chan');
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a200000-0000-4000-8000-0000000000b1',
    '6a200000-0000-4000-8000-0000000000a1',
    '6a300000-0000-4000-8000-000000000007',
    repeat('ab', 10))$$,
  'control_envelope_shape_invalid', 'T5b hex ngan hon 40 chars bi chan');
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a200000-0000-4000-8000-0000000000b1',
    '6a200000-0000-4000-8000-0000000000a1',
    null,
    pg_temp.ctl_env(8))$$,
  'control_envelope_shape_invalid', 'T5c control_id null bi chan');
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a200000-0000-4000-8000-0000000000b1',
    '6a200000-0000-4000-8000-0000000000a1',
    '6a300000-0000-4000-8000-000000000009',
    repeat('gg', 20))$$,
  'control_envelope_shape_invalid', 'T5d ky tu khong hex bi chan');
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a200000-0000-4000-8000-0000000000b1',
    '6a200000-0000-4000-8000-0000000000a1',
    '6a300000-0000-4000-8000-00000000000a',
    repeat('ab', 8193))$$,
  'control_envelope_shape_invalid', 'T5e hex qua 16384 chars bi chan');

-- ============ T6: logical retry semantics =====================================
select public.control_envelope_insert(
  '6a200000-0000-4000-8000-0000000000b1',
  '6a200000-0000-4000-8000-0000000000a1',
  '6a300000-0000-4000-8000-000000000010',
  pg_temp.ctl_env(10));
select public.control_envelope_insert(
  '6a200000-0000-4000-8000-0000000000b1',
  '6a200000-0000-4000-8000-0000000000a1',
  '6a300000-0000-4000-8000-000000000010',
  pg_temp.ctl_env(10));
select pg_temp.ctl_assert(
  (select count(*) = 1
     from public.control_envelopes
    where recipient_device_id = '6a200000-0000-4000-8000-0000000000b1'
      and control_id = '6a300000-0000-4000-8000-000000000010'),
  'T6a retry byte-identical no-op khong duplicate');
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a200000-0000-4000-8000-0000000000b1',
    '6a200000-0000-4000-8000-0000000000a1',
    '6a300000-0000-4000-8000-000000000010',
    pg_temp.ctl_env(11))$$,
  'control_envelope_conflict', 'T6b cung control_id nhung khac bytes bi conflict');
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a200000-0000-4000-8000-0000000000b1',
    '6a200000-0000-4000-8000-0000000000a2',
    '6a300000-0000-4000-8000-000000000010',
    pg_temp.ctl_env(10))$$,
  'control_envelope_conflict', 'T6c cung bytes nhung khac sender device bi conflict');

-- ============ T7: sender device ownership/liveness ============================
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a200000-0000-4000-8000-0000000000b1',
    '6a200000-0000-4000-8000-0000000000c1',
    '6a300000-0000-4000-8000-000000000011',
    pg_temp.ctl_env(12))$$,
  'control_sender_device_not_owned', 'T7a sender device khong thuoc caller bi chan');
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a200000-0000-4000-8000-0000000000b1',
    '6a200000-0000-4000-8000-0000000000a3',
    '6a300000-0000-4000-8000-000000000012',
    pg_temp.ctl_env(13))$$,
  'control_sender_device_not_active', 'T7b sender device cua caller nhung revoked bi chan');

-- ============ T8: fetch/ack ownership =========================================
select pg_temp.ctl_as('6a000000-0000-4000-8000-000000000002');
select pg_temp.ctl_expect_error(
  $$select * from public.control_envelopes_fetch(
    '6a200000-0000-4000-8000-0000000000a1', 10)$$,
  'unauthorized', 'T8a B khong fetch duoc device cua A');
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_ack(
    '6a200000-0000-4000-8000-0000000000a1',
    array['6a399999-0000-4000-8000-000000000001'::uuid])$$,
  'unauthorized', 'T8b B khong ack duoc device cua A');
select pg_temp.ctl_expect_error(
  $$select * from public.control_envelopes_fetch(
    '6a200000-0000-4000-8000-0000000000b2', 10)$$,
  'unauthorized', 'T8c owner cung khong fetch tren device revoked');

-- ============ T9: cap 1000 rows per recipient device ==========================
-- Fixture fill bằng service_role direct insert đúng trust boundary của table.
set local role service_role;
insert into public.control_envelopes (
  recipient_device_id, sender_device_id, control_id, envelope_hex
)
select
  '6a200000-0000-4000-8000-0000000000b3',
  '6a200000-0000-4000-8000-0000000000a1',
  ('6a310000-0000-4000-8000-' || lpad(to_hex(gs), 12, '0'))::uuid,
  repeat('ab', 20)
from generate_series(1, 1000) as gs;
reset role;

select pg_temp.ctl_assert(
  (select count(*) = 1000
     from public.control_envelopes
    where recipient_device_id = '6a200000-0000-4000-8000-0000000000b3'),
  'T9a fixture service_role fill dung 1000 rows');

-- Retry exact của row đã có vẫn no-op kể cả mailbox đầy.
select pg_temp.ctl_as('6a000000-0000-4000-8000-000000000001');
select public.control_envelope_insert(
  '6a200000-0000-4000-8000-0000000000b3',
  '6a200000-0000-4000-8000-0000000000a1',
  '6a310000-0000-4000-8000-000000000001',
  repeat('ab', 20));
select pg_temp.ctl_assert(
  (select count(*) = 1000
     from public.control_envelopes
    where recipient_device_id = '6a200000-0000-4000-8000-0000000000b3'),
  'T9b retry exact tai cap van no-op khong vuot 1000');

select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a200000-0000-4000-8000-0000000000b3',
    '6a200000-0000-4000-8000-0000000000a1',
    '6a300000-0000-4000-8000-000000000013',
    pg_temp.ctl_env(14))$$,
  'control_channel_full', 'T9c insert row thu 1001 bi cap chan');

-- ============ T10: grants/RLS regression ======================================
select pg_temp.ctl_assert(
  has_function_privilege('authenticated','public.control_envelope_insert(uuid,uuid,uuid,text)','EXECUTE')
  and has_function_privilege('authenticated','public.control_envelopes_fetch(uuid,integer)','EXECUTE')
  and has_function_privilege('authenticated','public.control_envelope_ack(uuid,uuid[])','EXECUTE'),
  'T10a authenticated execute duoc ca 3 control RPC');
select pg_temp.ctl_assert(
  not has_function_privilege('anon','public.control_envelope_insert(uuid,uuid,uuid,text)','EXECUTE')
  and not has_function_privilege('anon','public.control_envelopes_fetch(uuid,integer)','EXECUTE')
  and not has_function_privilege('anon','public.control_envelope_ack(uuid,uuid[])','EXECUTE')
  and not has_function_privilege('service_role','public.control_envelope_insert(uuid,uuid,uuid,text)','EXECUTE')
  and not has_function_privilege('service_role','public.control_envelopes_fetch(uuid,integer)','EXECUTE')
  and not has_function_privilege('service_role','public.control_envelope_ack(uuid,uuid[])','EXECUTE'),
  'T10b anon/service_role khong execute control RPC');
select pg_temp.ctl_assert(
  not has_table_privilege('authenticated', 'public.control_envelopes', 'SELECT')
  and not has_table_privilege('authenticated', 'public.control_envelopes', 'INSERT')
  and not has_table_privilege('anon', 'public.control_envelopes', 'SELECT')
  and has_table_privilege('service_role', 'public.control_envelopes', 'SELECT')
  and has_table_privilege('service_role', 'public.control_envelopes', 'INSERT')
  and has_table_privilege('service_role', 'public.control_envelopes', 'UPDATE')
  and not has_table_privilege('service_role', 'public.control_envelopes', 'DELETE'),
  'T10c table grants mirror backfill service-role-only');
select pg_temp.ctl_assert(
  (select c.relrowsecurity and c.relforcerowsecurity
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'control_envelopes')
  and not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'control_envelopes'),
  'T10d RLS enable+force va zero client policies');

set local role authenticated;
select pg_temp.ctl_expect_error(
  $$insert into public.control_envelopes (
    recipient_device_id, sender_device_id, control_id, envelope_hex)
  values (
    '6a200000-0000-4000-8000-0000000000b1',
    '6a200000-0000-4000-8000-0000000000a1',
    '6a300000-0000-4000-8000-000000000014',
    repeat('ab', 20))$$,
  'permission denied', 'T10e authenticated khong insert truc tiep control_envelopes');
reset role;

-- Defense-in-depth RLS phải tự chặn được ngay cả trong tình huống table grant
-- bị misconfig sau này. Tạm grant INSERT trong fixture transaction (rollback ở
-- cuối file) để buộc execution đi tới RLS layer thay vì dừng ở permission denied.
grant insert on public.control_envelopes to authenticated;
set local role authenticated;
select pg_temp.ctl_expect_error(
  $$insert into public.control_envelopes (
    recipient_device_id, sender_device_id, control_id, envelope_hex)
  values (
    '6a200000-0000-4000-8000-0000000000b1',
    '6a200000-0000-4000-8000-0000000000a1',
    '6a300000-0000-4000-8000-000000000014',
    repeat('ab', 20))$$,
  'row-level security', 'T10f force RLS zero-policy chan direct insert ngay ca khi grant bi misconfig');
reset role;
revoke insert on public.control_envelopes from authenticated;

-- ============ T11: realtime publication parity ================================
-- 0064 KHÔNG add message_device_envelopes vào supabase_realtime; 0067 mirror
-- đúng trạng thái đó. Ngoài parity, zero client policies/grants của table này
-- khiến postgres_changes không phải transport dùng được cho client.
select pg_temp.ctl_assert(
  not exists (
    select 1
      from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'control_envelopes'),
  'T11 control_envelopes khong nam trong supabase_realtime publication');

-- ============ T12: oversight parent audience ==================================
-- P không phải member nhưng là dad của child member B → cả hai đều thuộc
-- audience của cùng conversation. Cả hai chiều đều phải pass.
select pg_temp.ctl_as('6a000000-0000-4000-8000-000000000005');
select public.control_envelope_insert(
  '6a200000-0000-4000-8000-0000000000b1',
  '6a200000-0000-4000-8000-0000000000e1',
  '6a300000-0000-4000-8000-000000000015',
  pg_temp.ctl_env(15));
select pg_temp.ctl_assert(
  (select count(*) = 1
     from public.control_envelopes
    where control_id = '6a300000-0000-4000-8000-000000000015'
      and sender_device_id = '6a200000-0000-4000-8000-0000000000e1'),
  'T12a oversight parent gui cho child member trong conv duoc phep');

select pg_temp.ctl_as('6a000000-0000-4000-8000-000000000002');
select public.control_envelope_insert(
  '6a200000-0000-4000-8000-0000000000e1',
  '6a200000-0000-4000-8000-0000000000b1',
  '6a300000-0000-4000-8000-000000000016',
  pg_temp.ctl_env(16));
select pg_temp.ctl_assert(
  (select count(*) = 1
     from public.control_envelopes
    where control_id = '6a300000-0000-4000-8000-000000000016'
      and recipient_device_id = '6a200000-0000-4000-8000-0000000000e1'),
  'T12b child member gui nguoc cho oversight parent duoc phep');
insert into pg_temp.ctl_vars(key, val)
select 'p_row', id
  from public.control_envelopes
 where control_id = '6a300000-0000-4000-8000-000000000016'
   and recipient_device_id = '6a200000-0000-4000-8000-0000000000e1';

-- ============ T13: fetch limit clamp + ack batch bound ========================
select pg_temp.ctl_as('6a000000-0000-4000-8000-000000000002');
select pg_temp.ctl_assert(
  (select count(*) = 1
     from public.control_envelopes_fetch(
       '6a200000-0000-4000-8000-0000000000b1', 0) f),
  'T13a fetch limit=0 clamp ve 1');
select pg_temp.ctl_assert(
  (select count(*) = 200
     from public.control_envelopes_fetch(
       '6a200000-0000-4000-8000-0000000000b3', 999) f),
  'T13b fetch limit>200 clamp ve dung 200 tren mailbox 1000 rows');

select pg_temp.ctl_expect_error(
  $$select public.control_envelope_ack(
    '6a200000-0000-4000-8000-0000000000b1',
    (select array_agg(('6a320000-0000-4000-8000-' || lpad(to_hex(gs), 12, '0'))::uuid)
       from generate_series(1, 201) gs))$$,
  'control_ack_batch_too_large', 'T13c ack 201 ids bi batch bound chan');
select pg_temp.ctl_assert(
  public.control_envelope_ack(
    '6a200000-0000-4000-8000-0000000000b1',
    array['6a399999-0000-4000-8000-000000000002'::uuid]
  ) = 0,
  'T13d ack unknown id idempotent tra 0');

-- Id của row thuộc device khác không được xoá qua mailbox này: ack phải scope
-- theo recipient_device_id, không chỉ WHERE id = any(ids).
select pg_temp.ctl_assert(
  public.control_envelope_ack(
    '6a200000-0000-4000-8000-0000000000b1',
    array[pg_temp.ctl_var('p_row')]
  ) = 0,
  'T13e ack id cua device khac tra 0');
select pg_temp.ctl_assert(
  (select count(*) = 1
     from public.control_envelopes
    where id = pg_temp.ctl_var('p_row')),
  'T13f row cua device khac khong bi cross-mailbox ack xoa');

-- ============ T14: fetch ordering + unauthenticated caller ====================
-- Insert out-of-order bằng service_role để có created_at tách biệt trong cùng
-- transaction (now() của RPC trong QA transaction bằng nhau).
set local role service_role;
insert into public.control_envelopes (
  recipient_device_id, sender_device_id, control_id, envelope_hex, created_at
) values
  ('6a200000-0000-4000-8000-0000000000d2',
   '6a200000-0000-4000-8000-0000000000d1',
   '6a300000-0000-4000-8000-000000000017',
   repeat('ab', 20), now() - interval '1 hour'),
  ('6a200000-0000-4000-8000-0000000000d2',
   '6a200000-0000-4000-8000-0000000000d1',
   '6a300000-0000-4000-8000-000000000018',
   repeat('ab', 20), now() - interval '2 hours');
reset role;

select pg_temp.ctl_as('6a000000-0000-4000-8000-000000000004');
select pg_temp.ctl_assert(
  (select f.control_id = '6a300000-0000-4000-8000-000000000018'
     from public.control_envelopes_fetch(
       '6a200000-0000-4000-8000-0000000000d2', 1) f),
  'T14a fetch tra row cu nhat truoc theo created_at asc');

select set_config('request.jwt.claims', '', true);
select pg_temp.ctl_expect_error(
  $$select public.control_envelope_insert(
    '6a200000-0000-4000-8000-0000000000b1',
    '6a200000-0000-4000-8000-0000000000a1',
    '6a300000-0000-4000-8000-000000000019',
    pg_temp.ctl_env(19))$$,
  'unauthorized', 'T14b caller khong co JWT sub bi unauthorized');

rollback;
