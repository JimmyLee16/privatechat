-- M3-PR5 QA — bounded parent/late-audience backfill RPCs.
-- LOCAL/STAGING ONLY sau khi apply 0065; KHÔNG production.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/m3-backfill.sql
-- Fixture rollback toàn bộ. PGlite single-connection — true races cần staging
-- 2 sessions; file này cover logic/bounds/TTL/idempotency/negative paths.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.bf_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'BF ASSERT FAILED: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;

create or replace function pg_temp.bf_expect_error(
  p_sql text, p_code text, p_label text
) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'khong co loi';
  exception when others then
    if position('BF ASSERT FAILED' in sqlerrm) > 0 then
      raise;
    end if;
    if position(p_code in sqlerrm) = 0 then
      raise exception 'BF ASSERT FAILED: % — mong %, nhan: %', p_label, p_code, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, p_code;
  end;
end $$;

-- Cert/public JWK helpers (shape mirror 0059/0064; key material chỉ là fixture).
create or replace function pg_temp.bf_dak(p_n integer)
returns jsonb language sql immutable as $$
  select (jsonb_build_object(
    'kty','EC','crv','P-256',
    'x', 'wUxIWekOVEcnb9XNp5cvZDCxsYFx_5-wCy27DExy-' || lpad(p_n::text, 3, '0'),
    'y', 'SoobbGWvML4aRnwJ_QVkS76PCcR8cf8mAhJy6yfx' || lpad(p_n::text, 3, '0'),
    'ext', true, 'key_ops', jsonb_build_array()
  ))
$$;

create or replace function pg_temp.bf_cert(
  p_account uuid, p_device uuid, p_epoch integer, p_serial integer, p_keyn integer
) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'v', 1, 'suite', 'pc-dr-p256-v1',
    'account', p_account::text, 'device', p_device::text,
    'aik_epoch', p_epoch, 'cert_serial', p_serial,
    'dak', pg_temp.bf_dak(p_keyn),
    'dsk', pg_temp.bf_dak(p_keyn + 100),
    'created_at', 1730000000, 'expires_at', 1760000000,
    'capabilities', jsonb_build_array('env-v3', 'pc-dr-p256-v1')
  )
$$;

create or replace function pg_temp.bf_sig()
returns bytea language sql immutable as $$
  select decode('f587a747a2084d2eb062172c404e506a93f15aadd371c1e97ebc51e23ee9b323b0b3d5640b18c083eef1ebcd3235d88d392f325cd8a686e6200b77ae212f669d', 'hex')::bytea
$$;

-- Insert device trực tiếp (bypass bootstrap RPC — QA schema layer).
create or replace function pg_temp.bf_device(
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
    p_device, p_user, 'qa-backfill', 'first_bootstrap', 'pc-dr-p256-v1',
    pg_temp.bf_dak(p_keyn), pg_temp.bf_dak(p_keyn + 100),
    pg_temp.bf_cert(p_user, p_device, 1, p_keyn, p_keyn),
    pg_temp.bf_sig(),
    1, p_keyn, 1730000000, 1760000000, p_status
  );
end $$;

create or replace function pg_temp.bf_as(p_user uuid)
returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_user::text, 'role', 'authenticated')::text, true)
$$;

-- Envelope giả deterministic, server opaque nhưng đủ size constraints của 0064.
create or replace function pg_temp.bf_env(p_seed integer)
returns text language sql immutable as $$
  select encode(extensions.digest('bf-envelope-seed-' || p_seed, 'sha256') ||
                substring(encode(extensions.digest('bf-envelope-pad-' || p_seed, 'sha256'), 'hex')::bytea, 1, 16), 'hex')
$$;

create or replace function pg_temp.bf_envelopes_json(p_devices uuid[], p_seed integer)
returns jsonb language plpgsql immutable as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_d uuid;
  v_i integer := 0;
begin
  foreach v_d in array p_devices loop
    v_i := v_i + 1;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'recipient_device_id', v_d::text,
      'envelope_hex', pg_temp.bf_env(p_seed * 100 + v_i)
    ));
  end loop;
  return v_out;
end $$;

-- ============ Fixtures =========================================================
-- S = source child/user có history; T = target parent late-approved; X = stranger.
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
  ('68000000-0000-4000-8000-000000000001'::uuid,'bf_s@example.invalid','bf_s'),
  ('68000000-0000-4000-8000-000000000002'::uuid,'bf_t@example.invalid','bf_t'),
  ('68000000-0000-4000-8000-000000000003'::uuid,'bf_x@example.invalid','bf_x')
) as u(id, email, username);

insert into public.profiles (id, username)
values
  ('68000000-0000-4000-8000-000000000001', 'bf_s'),
  ('68000000-0000-4000-8000-000000000002', 'bf_t'),
  ('68000000-0000-4000-8000-000000000003', 'bf_x')
on conflict (id) do nothing;

-- Hai group conversations; S là member cả hai, T/X không phải member.
insert into public.conversations (id, type)
values
  ('68100000-0000-4000-8000-000000000001', 'group'),
  ('68100000-0000-4000-8000-000000000002', 'group')
on conflict (id) do nothing;
insert into public.conversation_members (conversation_id, user_id)
values
  ('68100000-0000-4000-8000-000000000001', '68000000-0000-4000-8000-000000000001'),
  ('68100000-0000-4000-8000-000000000002', '68000000-0000-4000-8000-000000000001')
on conflict do nothing;

-- Devices: source sd1; target td1+td2 (multi-device exact set); stranger xd1.
select pg_temp.bf_device('68000000-0000-4000-8000-000000000001', '68200000-0000-4000-8000-0000000000a1', 1);
select pg_temp.bf_device('68000000-0000-4000-8000-000000000002', '68200000-0000-4000-8000-0000000000b1', 2);
select pg_temp.bf_device('68000000-0000-4000-8000-000000000002', '68200000-0000-4000-8000-0000000000b2', 3);
select pg_temp.bf_device('68000000-0000-4000-8000-000000000003', '68200000-0000-4000-8000-0000000000c1', 4);

create or replace function pg_temp.bf_sender_devices()
returns uuid[] language sql immutable as $$
  select array['68200000-0000-4000-8000-0000000000a1'::uuid]
$$;

create or replace function pg_temp.bf_target_devices()
returns uuid[] language sql immutable as $$
  select array[
    '68200000-0000-4000-8000-0000000000b1'::uuid,
    '68200000-0000-4000-8000-0000000000b2'::uuid
  ]
$$;

-- Fingerprint của original v3 send và của backfill target. Backfill canonical
-- phải là PCDEST01 byte-exact với sender_device=decided_by_device_id(sd1),
-- recipients=sorted active target devices, audience_users=[target_user].
create or replace function pg_temp.bf_aud_fp(p_conv uuid)
returns text language sql volatile as $$
  select private.pc_message_audience_fingerprint_v3(
    p_conv, '68000000-0000-4000-8000-000000000001'
  )
$$;

create or replace function pg_temp.bf_send_dest_fp(p_conv uuid)
returns text language sql volatile as $$
  select private.pc_dest_fingerprint_v3(
    p_conv,
    '68200000-0000-4000-8000-0000000000a1',
    array['68200000-0000-4000-8000-0000000000a1'::uuid],
    array['68000000-0000-4000-8000-000000000001'::uuid]
  )
$$;

create or replace function pg_temp.bf_target_fp(p_devices uuid[])
returns text language sql volatile as $$
  select private.pc_dest_fingerprint_v3(
    '68100000-0000-4000-8000-000000000001',
    '68200000-0000-4000-8000-0000000000a1',
    p_devices,
    array['68000000-0000-4000-8000-000000000002'::uuid]
  )
$$;

create or replace function pg_temp.bf_insert_msg(
  p_id uuid, p_conv uuid, p_created_at timestamptz, p_seed integer
) returns void language plpgsql as $$
declare
  v_result jsonb;
begin
  select public.msg_insert_guarded_v3(
    p_id, p_conv, 'text', p_created_at,
    '68200000-0000-4000-8000-0000000000a1',
    pg_temp.bf_envelopes_json(pg_temp.bf_sender_devices(), p_seed),
    pg_temp.bf_aud_fp(p_conv),
    pg_temp.bf_send_dest_fp(p_conv)
  ) into v_result;
  if v_result ->> 'status' <> 'inserted' then
    raise exception 'fixture message insert failed: %', v_result;
  end if;
end $$;

-- Messages gốc được gửi TRƯỚC khi T được approve vào family/audience, nên chỉ
-- có envelope own-copy của sd1. Backfill sau đó thêm copies cho td1/td2.
select pg_temp.bf_as('68000000-0000-4000-8000-000000000001');
select pg_temp.bf_insert_msg(
  '68300000-0000-4000-8000-000000000001',
  '68100000-0000-4000-8000-000000000001', now() - interval '1 day', 11);
select pg_temp.bf_insert_msg(
  '68300000-0000-4000-8000-000000000002',
  '68100000-0000-4000-8000-000000000001', now() - interval '2 days', 12);
select pg_temp.bf_insert_msg(
  '68300000-0000-4000-8000-000000000005',
  '68100000-0000-4000-8000-000000000001', now() - interval '18 hours', 15);
select pg_temp.bf_insert_msg(
  '68300000-0000-4000-8000-000000000003',
  '68100000-0000-4000-8000-000000000001', now() - interval '12 hours', 13);
-- 0050 chặn insert created_at quá 7 ngày; QA backdate sau insert để có fixture
-- ngoài window mà vẫn giữ đúng guarded write path của message gốc.
update public.messages
   set created_at = now() - interval '100 days'
 where id = '68300000-0000-4000-8000-000000000003';
select pg_temp.bf_insert_msg(
  '68300000-0000-4000-8000-000000000004',
  '68100000-0000-4000-8000-000000000002', now() - interval '1 day', 14);

-- Late approval fixture: sau khi history đã tồn tại, T mới trở thành dad của S.
insert into public.families (id, name)
values ('68400000-0000-4000-8000-000000000001', 'bf family')
on conflict (id) do nothing;
insert into public.family_members (family_id, user_id, role)
values
  ('68400000-0000-4000-8000-000000000001', '68000000-0000-4000-8000-000000000001', 'child'),
  ('68400000-0000-4000-8000-000000000001', '68000000-0000-4000-8000-000000000002', 'dad')
on conflict do nothing;

-- Source device thứ hai sau đó bị revoke — fixture cho decide authorization.
-- Tạo sau khi đã insert messages gốc để không làm đổi exact recipient set của
-- các original v3 sends ở trên.
select pg_temp.bf_device('68000000-0000-4000-8000-000000000001', '68200000-0000-4000-8000-0000000000a2', 5);
update public.crypto_devices
   set status = 'revoked',
       revoked_at = now(),
       revoked_by_device_id = '68200000-0000-4000-8000-0000000000a1',
       revocation_reason = 'qa revoked source device'
 where id = '68200000-0000-4000-8000-0000000000a2';

-- Request ids do RPC sinh — giữ trong pg_temp vars.
create temporary table bf_vars(key text primary key, val uuid) on commit drop;
create or replace function pg_temp.bf_var(p_key text)
returns uuid language sql stable as $$
  select val from pg_temp.bf_vars where key = p_key
$$;

-- ============ T1: create hợp lệ ==============================================
select pg_temp.bf_as('68000000-0000-4000-8000-000000000001');
insert into pg_temp.bf_vars(key, val)
select 'req_main', public.backfill_request_create(
  '68100000-0000-4000-8000-000000000001',
  '68000000-0000-4000-8000-000000000002',
  '68000000-0000-4000-8000-000000000001',
  10, now() - interval '3 days', now() + interval '1 hour');

select pg_temp.bf_assert(
  (select status = 'pending'
     and max_count = 10
     and messages_reencrypted = 0
     and decided_at is null
     and expires_at > now() + interval '6 days 23 hours'
     and expires_at < now() + interval '7 days 1 hour'
   from public.backfill_requests
   where id = pg_temp.bf_var('req_main')),
  'T1 create hop le tra row pending voi TTL khoang 7 ngay');

-- ============ T2: hard caps fail-closed =======================================
select pg_temp.bf_expect_error(
  $$select public.backfill_request_create(
    '68100000-0000-4000-8000-000000000001',
    '68000000-0000-4000-8000-000000000002',
    '68000000-0000-4000-8000-000000000001',
    201, now() - interval '1 day', now())$$,
  'backfill_count_out_of_range', 'T2a max_count=201 bi reject');
select pg_temp.bf_expect_error(
  $$select public.backfill_request_create(
    '68100000-0000-4000-8000-000000000001',
    '68000000-0000-4000-8000-000000000002',
    '68000000-0000-4000-8000-000000000001',
    0, now() - interval '1 day', now())$$,
  'backfill_count_out_of_range', 'T2b max_count=0 bi reject');
select pg_temp.bf_expect_error(
  $$select public.backfill_request_create(
    '68100000-0000-4000-8000-000000000001',
    '68000000-0000-4000-8000-000000000002',
    '68000000-0000-4000-8000-000000000001',
    10, now(), now() + interval '91 days')$$,
  'backfill_window_too_large', 'T2c window 91 ngay bi reject');
select pg_temp.bf_expect_error(
  $$select public.backfill_request_create(
    '68100000-0000-4000-8000-000000000001',
    '68000000-0000-4000-8000-000000000002',
    '68000000-0000-4000-8000-000000000001',
    10, now() + interval '1 day', now())$$,
  'backfill_window_inverted', 'T2d since>=until bi reject');
select pg_temp.bf_expect_error(
  $$select public.backfill_request_create(
    '68100000-0000-4000-8000-000000000001',
    '68000000-0000-4000-8000-000000000001',
    '68000000-0000-4000-8000-000000000001',
    10, now() - interval '1 day', now())$$,
  'backfill_self_target', 'T2e target trung source bi reject');

-- ============ T3: non-participant không tạo được ==============================
select pg_temp.bf_as('68000000-0000-4000-8000-000000000003');
select pg_temp.bf_expect_error(
  $$select public.backfill_request_create(
    '68100000-0000-4000-8000-000000000001',
    '68000000-0000-4000-8000-000000000002',
    '68000000-0000-4000-8000-000000000001',
    10, now() - interval '1 day', now())$$,
  'not_member', 'T3 stranger khong participant bi chan create');
select pg_temp.bf_as('68000000-0000-4000-8000-000000000001');

-- ============ T4/T5: decide authorization + atomic pending transition =========
select public.backfill_request_decide(
  pg_temp.bf_var('req_main'),
  '68200000-0000-4000-8000-0000000000a1',
  'approved');
select pg_temp.bf_assert(
  (select status = 'approved'
     and decided_at is not null
     and decided_by_device_id = '68200000-0000-4000-8000-0000000000a1'
   from public.backfill_requests
   where id = pg_temp.bf_var('req_main')),
  'T4 source user approve bang active device hop le');

select pg_temp.bf_as('68000000-0000-4000-8000-000000000003');
select pg_temp.bf_expect_error(
  $$select public.backfill_request_decide(
    pg_temp.bf_var('req_main'),
    '68200000-0000-4000-8000-0000000000c1',
    'denied')$$,
  'backfill_not_source', 'T5a stranger khong decide duoc request cua source');
select pg_temp.bf_as('68000000-0000-4000-8000-000000000001');
select pg_temp.bf_expect_error(
  $$select public.backfill_request_decide(
    pg_temp.bf_var('req_main'),
    '68200000-0000-4000-8000-0000000000a1',
    'approved')$$,
  'backfill_request_not_pending', 'T5b decide lan hai khong phai pending bi chan');

insert into pg_temp.bf_vars(key, val)
select 'req_device', public.backfill_request_create(
  '68100000-0000-4000-8000-000000000001',
  '68000000-0000-4000-8000-000000000002',
  '68000000-0000-4000-8000-000000000001',
  5, now() - interval '3 days', now() + interval '1 hour');
select pg_temp.bf_expect_error(
  $$select public.backfill_request_decide(
    pg_temp.bf_var('req_device'),
    '68200000-0000-4000-8000-0000000000c1',
    'approved')$$,
  'backfill_device_not_owned', 'T5c decide bang device cua user khac bi chan');
select pg_temp.bf_expect_error(
  $$select public.backfill_request_decide(
    pg_temp.bf_var('req_device'),
    '68200000-0000-4000-8000-0000000000a2',
    'approved')$$,
  'backfill_device_not_active', 'T5d decide bang revoked source device bi chan');

-- ============ T6: guarded insert happy path ===================================
select public.backfill_envelope_insert_guarded(
  pg_temp.bf_var('req_main'),
  '68300000-0000-4000-8000-000000000001',
  pg_temp.bf_envelopes_json(pg_temp.bf_target_devices(), 101),
  pg_temp.bf_target_fp(pg_temp.bf_target_devices()));
select pg_temp.bf_assert(
  (select count(*) = 2
   from public.message_device_envelopes
   where message_id = '68300000-0000-4000-8000-000000000001'
     and recipient_device_id in (
       '68200000-0000-4000-8000-0000000000b1',
       '68200000-0000-4000-8000-0000000000b2')),
  'T6 happy path insert du envelopes cho 2 target devices');
select pg_temp.bf_assert(
  (select messages_reencrypted = 1
   from public.backfill_requests
   where id = pg_temp.bf_var('req_main')),
  'T6 audit counter tang dung 1 logical message');

-- ============ T7: recipient device phải thuộc target ==========================
select pg_temp.bf_expect_error(
  $$select public.backfill_envelope_insert_guarded(
    pg_temp.bf_var('req_main'),
    '68300000-0000-4000-8000-000000000002',
    pg_temp.bf_envelopes_json(array[
      '68200000-0000-4000-8000-0000000000b1'::uuid,
      '68200000-0000-4000-8000-0000000000c1'::uuid], 102),
    pg_temp.bf_target_fp(pg_temp.bf_target_devices()))$$,
  'backfill_recipient_not_target', 'T7a envelope toi device khong thuoc target bi chan');
select pg_temp.bf_expect_error(
  $$select public.backfill_envelope_insert_guarded(
    pg_temp.bf_var('req_main'),
    '68300000-0000-4000-8000-000000000002',
    pg_temp.bf_envelopes_json(array[
      '68200000-0000-4000-8000-0000000000b1'::uuid], 112),
    pg_temp.bf_target_fp(pg_temp.bf_target_devices()))$$,
  'backfill_recipient_set_mismatch', 'T7b omit mot active target device bi exact-set chan');

-- ============ T8: target fingerprint mismatch =================================
select pg_temp.bf_expect_error(
  $$select public.backfill_envelope_insert_guarded(
    pg_temp.bf_var('req_main'),
    '68300000-0000-4000-8000-000000000002',
    pg_temp.bf_envelopes_json(pg_temp.bf_target_devices(), 103),
    repeat('0', 64))$$,
  'backfill_target_fingerprint_mismatch', 'T8 fingerprint mismatch bi chan');

-- ============ T9: window/conversation binding =================================
select pg_temp.bf_expect_error(
  $$select public.backfill_envelope_insert_guarded(
    pg_temp.bf_var('req_main'),
    '68300000-0000-4000-8000-000000000003',
    pg_temp.bf_envelopes_json(pg_temp.bf_target_devices(), 104),
    pg_temp.bf_target_fp(pg_temp.bf_target_devices()))$$,
  'backfill_message_outside_window', 'T9a message ngoai window bi chan');
select pg_temp.bf_expect_error(
  $$select public.backfill_envelope_insert_guarded(
    pg_temp.bf_var('req_main'),
    '68300000-0000-4000-8000-000000000004',
    pg_temp.bf_envelopes_json(pg_temp.bf_target_devices(), 105),
    pg_temp.bf_target_fp(pg_temp.bf_target_devices()))$$,
  'backfill_message_wrong_conversation', 'T9b message khac conversation bi chan');

-- ============ T10: atomic bound enforcement ===================================
insert into pg_temp.bf_vars(key, val)
select 'req_bound', public.backfill_request_create(
  '68100000-0000-4000-8000-000000000001',
  '68000000-0000-4000-8000-000000000002',
  '68000000-0000-4000-8000-000000000001',
  1, now() - interval '3 days', now() + interval '1 hour');
select public.backfill_request_decide(
  pg_temp.bf_var('req_bound'),
  '68200000-0000-4000-8000-0000000000a1',
  'approved');
select public.backfill_envelope_insert_guarded(
  pg_temp.bf_var('req_bound'),
  '68300000-0000-4000-8000-000000000002',
  pg_temp.bf_envelopes_json(pg_temp.bf_target_devices(), 106),
  pg_temp.bf_target_fp(pg_temp.bf_target_devices()));
select pg_temp.bf_assert(
  (select messages_reencrypted = 1
   from public.backfill_requests
   where id = pg_temp.bf_var('req_bound')),
  'T10a bound=1 insert message dau thanh cong');
select pg_temp.bf_expect_error(
  $$select public.backfill_envelope_insert_guarded(
    pg_temp.bf_var('req_bound'),
    '68300000-0000-4000-8000-000000000005',
    pg_temp.bf_envelopes_json(pg_temp.bf_target_devices(), 107),
    pg_temp.bf_target_fp(pg_temp.bf_target_devices()))$$,
  'backfill_bound_exceeded', 'T10b message thu hai vuot max_count bi chan');

-- ============ T11: chưa approve thì không insert ==============================
insert into pg_temp.bf_vars(key, val)
select 'req_pending', public.backfill_request_create(
  '68100000-0000-4000-8000-000000000001',
  '68000000-0000-4000-8000-000000000002',
  '68000000-0000-4000-8000-000000000001',
  5, now() - interval '3 days', now() + interval '1 hour');
select pg_temp.bf_expect_error(
  $$select public.backfill_envelope_insert_guarded(
    pg_temp.bf_var('req_pending'),
    '68300000-0000-4000-8000-000000000002',
    pg_temp.bf_envelopes_json(pg_temp.bf_target_devices(), 108),
    pg_temp.bf_target_fp(pg_temp.bf_target_devices()))$$,
  'backfill_not_active', 'T11 request pending chua approve khong insert duoc');

-- ============ T12: retry byte-identical idempotent ============================
select public.backfill_envelope_insert_guarded(
  pg_temp.bf_var('req_main'),
  '68300000-0000-4000-8000-000000000001',
  pg_temp.bf_envelopes_json(pg_temp.bf_target_devices(), 101),
  pg_temp.bf_target_fp(pg_temp.bf_target_devices()));
select pg_temp.bf_assert(
  (select count(*) = 2
   from public.message_device_envelopes
   where message_id = '68300000-0000-4000-8000-000000000001'
     and recipient_device_id in (
       '68200000-0000-4000-8000-0000000000b1',
       '68200000-0000-4000-8000-0000000000b2')),
  'T12 retry byte-identical khong exception va khong duplicate rows');

-- ============ T13: cùng key nhưng bytes khác → conflict =======================
select pg_temp.bf_expect_error(
  $$select public.backfill_envelope_insert_guarded(
    pg_temp.bf_var('req_main'),
    '68300000-0000-4000-8000-000000000001',
    pg_temp.bf_envelopes_json(pg_temp.bf_target_devices(), 109),
    pg_temp.bf_target_fp(pg_temp.bf_target_devices()))$$,
  'backfill_envelope_conflict', 'T13 retry cung key nhung khac bytes bi chan');

-- ============ T14: lazy expiry cho decide/insert ==============================
insert into pg_temp.bf_vars(key, val)
select 'req_exp_decide', public.backfill_request_create(
  '68100000-0000-4000-8000-000000000001',
  '68000000-0000-4000-8000-000000000002',
  '68000000-0000-4000-8000-000000000001',
  5, now() - interval '3 days', now() + interval '1 hour');
update public.backfill_requests
   set expires_at = now() - interval '1 hour'
 where id = pg_temp.bf_var('req_exp_decide');
select pg_temp.bf_expect_error(
  $$select public.backfill_request_decide(
    pg_temp.bf_var('req_exp_decide'),
    '68200000-0000-4000-8000-0000000000a1',
    'approved')$$,
  'backfill_request_expired', 'T14a decide request qua TTL bi chan');
-- PostgreSQL không có autonomous transaction: sweep bên trong call FAILED bị
-- rollback cùng exception. Một successful RPC ngay sau đó chạy lại lazy sweep và
-- persist transition — đây là semantics khả dụng thật của "lazy expiry".
select public.backfill_request_create(
  '68100000-0000-4000-8000-000000000001',
  '68000000-0000-4000-8000-000000000002',
  '68000000-0000-4000-8000-000000000001',
  1, now() - interval '1 hour', now() + interval '1 hour');
select pg_temp.bf_assert(
  (select status = 'expired'
   from public.backfill_requests
   where id = pg_temp.bf_var('req_exp_decide')),
  'T14a lazy sweep chuyen status expired');

insert into pg_temp.bf_vars(key, val)
select 'req_exp_insert', public.backfill_request_create(
  '68100000-0000-4000-8000-000000000001',
  '68000000-0000-4000-8000-000000000002',
  '68000000-0000-4000-8000-000000000001',
  5, now() - interval '3 days', now() + interval '1 hour');
select public.backfill_request_decide(
  pg_temp.bf_var('req_exp_insert'),
  '68200000-0000-4000-8000-0000000000a1',
  'approved');
update public.backfill_requests
   set expires_at = now() - interval '1 hour'
 where id = pg_temp.bf_var('req_exp_insert');
select pg_temp.bf_expect_error(
  $$select public.backfill_envelope_insert_guarded(
    pg_temp.bf_var('req_exp_insert'),
    '68300000-0000-4000-8000-000000000002',
    pg_temp.bf_envelopes_json(pg_temp.bf_target_devices(), 110),
    pg_temp.bf_target_fp(pg_temp.bf_target_devices()))$$,
  'backfill_request_expired', 'T14b insert request approved nhung qua TTL bi chan');
-- Như T14a: successful probe RPC persist lazy sweep sau failed call.
select public.backfill_request_create(
  '68100000-0000-4000-8000-000000000001',
  '68000000-0000-4000-8000-000000000002',
  '68000000-0000-4000-8000-000000000001',
  1, now() - interval '1 hour', now() + interval '1 hour');
select pg_temp.bf_assert(
  (select status = 'expired'
   from public.backfill_requests
   where id = pg_temp.bf_var('req_exp_insert')),
  'T14b lazy sweep approved chuyen expired');

-- ============ T15: complete rồi đóng write path ===============================
select pg_temp.bf_expect_error(
  $$select public.backfill_request_complete(
    pg_temp.bf_var('req_main'),
    '68200000-0000-4000-8000-0000000000c1')$$,
  'backfill_device_not_owned', 'T15a complete bang device khong thuoc source bi chan');
select public.backfill_request_complete(
  pg_temp.bf_var('req_main'),
  '68200000-0000-4000-8000-0000000000a1');
select pg_temp.bf_assert(
  (select status = 'completed' and completed_at is not null
   from public.backfill_requests
   where id = pg_temp.bf_var('req_main')),
  'T15 source complete request thanh cong');
select pg_temp.bf_expect_error(
  $$select public.backfill_envelope_insert_guarded(
    pg_temp.bf_var('req_main'),
    '68300000-0000-4000-8000-000000000002',
    pg_temp.bf_envelopes_json(pg_temp.bf_target_devices(), 111),
    pg_temp.bf_target_fp(pg_temp.bf_target_devices()))$$,
  'backfill_not_active', 'T15 insert sau complete bi chan');

-- ============ T16: RLS/table privilege negative ===============================
set local role authenticated;
select pg_temp.bf_as('68000000-0000-4000-8000-000000000002');
select pg_temp.bf_expect_error(
  $$select * from public.backfill_requests limit 1$$,
  'permission denied', 'T16a authenticated khong select truc tiep backfill_requests');
select pg_temp.bf_expect_error(
  $$insert into public.backfill_requests (
    conversation_id, target_user_id, source_user_id, max_count,
    since_ts, until_ts, expires_at)
  values (
    '68100000-0000-4000-8000-000000000001',
    '68000000-0000-4000-8000-000000000002',
    '68000000-0000-4000-8000-000000000001',
    1, now(), now() + interval '1 hour', now() + interval '7 days')$$,
  'permission denied', 'T16b authenticated khong insert truc tiep backfill_requests');
reset role;

-- ============ T17: grants regression ==========================================
select pg_temp.bf_assert(
  not has_table_privilege('authenticated', 'public.backfill_requests', 'SELECT')
  and not has_table_privilege('anon', 'public.backfill_requests', 'SELECT')
  and has_table_privilege('service_role', 'public.backfill_requests', 'SELECT')
  and has_table_privilege('service_role', 'public.backfill_requests', 'INSERT')
  and has_table_privilege('service_role', 'public.backfill_requests', 'UPDATE')
  and not has_table_privilege('service_role', 'public.backfill_requests', 'DELETE'),
  'T17a table grants service-role-only dung');
select pg_temp.bf_assert(
  has_function_privilege('authenticated','public.backfill_request_create(uuid,uuid,uuid,integer,timestamptz,timestamptz)','EXECUTE')
  and has_function_privilege('authenticated','public.backfill_request_decide(uuid,uuid,text)','EXECUTE')
  and has_function_privilege('authenticated','public.backfill_envelope_insert_guarded(uuid,uuid,jsonb,text)','EXECUTE')
  and has_function_privilege('authenticated','public.backfill_request_complete(uuid,uuid)','EXECUTE')
  and not has_function_privilege('anon','public.backfill_request_create(uuid,uuid,uuid,integer,timestamptz,timestamptz)','EXECUTE')
  and not has_function_privilege('service_role','public.backfill_request_create(uuid,uuid,uuid,integer,timestamptz,timestamptz)','EXECUTE')
  and not has_function_privilege('service_role','public.backfill_request_decide(uuid,uuid,text)','EXECUTE')
  and not has_function_privilege('service_role','public.backfill_envelope_insert_guarded(uuid,uuid,jsonb,text)','EXECUTE')
  and not has_function_privilege('service_role','public.backfill_request_complete(uuid,uuid)','EXECUTE'),
  'T17b RPC grants authenticated-only dung');

-- ============ T18: fresh retry scenario — counter rõ ràng ===================
select pg_temp.bf_as('68000000-0000-4000-8000-000000000001');
insert into pg_temp.bf_vars(key, val)
select 'req_retry', public.backfill_request_create(
  '68100000-0000-4000-8000-000000000001',
  '68000000-0000-4000-8000-000000000002',
  '68000000-0000-4000-8000-000000000001',
  5, now() - interval '3 days', now() + interval '1 hour');
select public.backfill_request_decide(
  pg_temp.bf_var('req_retry'),
  '68200000-0000-4000-8000-0000000000a1',
  'approved');
select public.backfill_envelope_insert_guarded(
  pg_temp.bf_var('req_retry'),
  '68300000-0000-4000-8000-000000000005',
  pg_temp.bf_envelopes_json(pg_temp.bf_target_devices(), 101),
  pg_temp.bf_target_fp(pg_temp.bf_target_devices()));
select pg_temp.bf_assert(
  (select messages_reencrypted = 1
   from public.backfill_requests
   where id = pg_temp.bf_var('req_retry')),
  'T18a insert dau tien counter = 1');
select public.backfill_envelope_insert_guarded(
  pg_temp.bf_var('req_retry'),
  '68300000-0000-4000-8000-000000000005',
  pg_temp.bf_envelopes_json(pg_temp.bf_target_devices(), 101),
  pg_temp.bf_target_fp(pg_temp.bf_target_devices()));
select pg_temp.bf_assert(
  (select messages_reencrypted = 1
   from public.backfill_requests
   where id = pg_temp.bf_var('req_retry')),
  'T18b full byte-identical retry counter van = 1');

-- ============ T19: backfill_requests_mine read path ==========================
-- Caller la source user 0001: req_retry (approved) phai hien; req_main
-- (completed) khong hien. Request co source_user khac khong hien.
insert into pg_temp.bf_vars(key, val)
select 'req_mine_pending', public.backfill_request_create(
  '68100000-0000-4000-8000-000000000001',
  '68000000-0000-4000-8000-000000000002',
  '68000000-0000-4000-8000-000000000001',
  3, now() - interval '2 days', now() + interval '1 hour');
insert into pg_temp.bf_vars(key, val)
select 'req_other_source', public.backfill_request_create(
  '68100000-0000-4000-8000-000000000001',
  '68000000-0000-4000-8000-000000000001',
  '68000000-0000-4000-8000-000000000002',
  3, now() - interval '2 days', now() + interval '1 hour');
select pg_temp.bf_assert(
  (select count(*) = 1
   from public.backfill_requests_mine()
   where id = pg_temp.bf_var('req_retry')),
  'T19a mine hien approved request cua caller');
select pg_temp.bf_assert(
  (select count(*) = 1
   from public.backfill_requests_mine()
   where id = pg_temp.bf_var('req_mine_pending')),
  'T19b mine hien pending request cua caller');
select pg_temp.bf_assert(
  (select count(*) = 0
   from public.backfill_requests_mine()
   where id = pg_temp.bf_var('req_main')),
  'T19c mine khong hien completed request');
select pg_temp.bf_assert(
  (select count(*) = 0
   from public.backfill_requests_mine()
   where id = pg_temp.bf_var('req_other_source')),
  'T19d mine khong hien request cua source khac');
select pg_temp.bf_as('68000000-0000-4000-8000-000000000003');
select pg_temp.bf_assert(
  (select count(*) = 0 from public.backfill_requests_mine()),
  'T19e stranger khong thay request nao');

rollback;
