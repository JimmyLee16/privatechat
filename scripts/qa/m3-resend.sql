-- M3-PR6 QA — msg_envelope_resend_guarded targeted resend write-path.
-- LOCAL/STAGING ONLY sau khi apply 0066; KHÔNG production.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/m3-resend.sql
-- Fixture rollback toàn bộ. PGlite single-connection — true races cần staging
-- 2 sessions; file này cover authorization/audience/shape/idempotency/grants.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.rs_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'RS ASSERT FAILED: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;

create or replace function pg_temp.rs_expect_error(
  p_sql text, p_code text, p_label text
) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'khong co loi';
  exception when others then
    if position('RS ASSERT FAILED' in sqlerrm) > 0 then
      raise;
    end if;
    if position(p_code in sqlerrm) = 0 then
      raise exception 'RS ASSERT FAILED: % — mong %, nhan: %', p_label, p_code, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, p_code;
  end;
end $$;

-- Cert/public JWK helpers (shape mirror 0059/0064; key material chỉ là fixture).
create or replace function pg_temp.rs_dak(p_n integer)
returns jsonb language sql immutable as $$
  select (jsonb_build_object(
    'kty','EC','crv','P-256',
    'x', 'wUxIWekOVEcnb9XNp5cvZDCxsYFx_5-wCy27DExy-' || lpad(p_n::text, 3, '0'),
    'y', 'SoobbGWvML4aRnwJ_QVkS76PCcR8cf8mAhJy6yfx' || lpad(p_n::text, 3, '0'),
    'ext', true, 'key_ops', jsonb_build_array()
  ))
$$;

create or replace function pg_temp.rs_cert(
  p_account uuid, p_device uuid, p_epoch integer, p_serial integer, p_keyn integer
) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'v', 1, 'suite', 'pc-dr-p256-v1',
    'account', p_account::text, 'device', p_device::text,
    'aik_epoch', p_epoch, 'cert_serial', p_serial,
    'dak', pg_temp.rs_dak(p_keyn),
    'dsk', pg_temp.rs_dak(p_keyn + 100),
    'created_at', 1730000000, 'expires_at', 1760000000,
    'capabilities', jsonb_build_array('env-v3', 'pc-dr-p256-v1')
  )
$$;

create or replace function pg_temp.rs_sig()
returns bytea language sql immutable as $$
  select decode('f587a747a2084d2eb062172c404e506a93f15aadd371c1e97ebc51e23ee9b323b0b3d5640b18c083eef1ebcd3235d88d392f325cd8a686e6200b77ae212f669d', 'hex')::bytea
$$;

-- Insert device trực tiếp (bypass bootstrap RPC — QA schema layer).
create or replace function pg_temp.rs_device(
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
    p_device, p_user, 'qa-resend', 'first_bootstrap', 'pc-dr-p256-v1',
    pg_temp.rs_dak(p_keyn), pg_temp.rs_dak(p_keyn + 100),
    pg_temp.rs_cert(p_user, p_device, 1, p_keyn, p_keyn),
    pg_temp.rs_sig(),
    1, p_keyn, 1730000000, 1760000000, p_status
  );
end $$;

create or replace function pg_temp.rs_as(p_user uuid)
returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_user::text, 'role', 'authenticated')::text, true)
$$;

-- Envelope giả deterministic, server opaque nhưng đủ size constraints của 0064.
create or replace function pg_temp.rs_env(p_seed integer)
returns text language sql immutable as $$
  select encode(extensions.digest('rs-envelope-seed-' || p_seed, 'sha256') ||
                substring(encode(extensions.digest('rs-envelope-pad-' || p_seed, 'sha256'), 'hex')::bytea, 1, 16), 'hex')
$$;

create or replace function pg_temp.rs_envelopes_json(p_devices uuid[], p_seed integer)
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
      'envelope_hex', pg_temp.rs_env(p_seed * 100 + v_i)
    ));
  end loop;
  return v_out;
end $$;

-- Repeat cùng recipient để test count/duplicate shape mà không cần 21 devices.
create or replace function pg_temp.rs_repeat_envelopes_json(
  p_device uuid, p_count integer, p_seed integer
) returns jsonb language plpgsql immutable as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_i integer;
begin
  for v_i in 1..p_count loop
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'recipient_device_id', p_device::text,
      'envelope_hex', pg_temp.rs_env(p_seed * 100 + v_i)
    ));
  end loop;
  return v_out;
end $$;

-- ============ Fixtures =========================================================
-- S=u1 sender child + member conv; M=u2 member thường; P=u3 dad oversight nhưng
-- KHÔNG nằm trong conversation_members; X=u4 stranger.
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
  ('69000000-0000-4000-8000-000000000001'::uuid,'rs_s@example.invalid','rs_s'),
  ('69000000-0000-4000-8000-000000000002'::uuid,'rs_m@example.invalid','rs_m'),
  ('69000000-0000-4000-8000-000000000003'::uuid,'rs_p@example.invalid','rs_p'),
  ('69000000-0000-4000-8000-000000000004'::uuid,'rs_x@example.invalid','rs_x')
) as u(id, email, username);

insert into public.profiles (id, username)
values
  ('69000000-0000-4000-8000-000000000001', 'rs_s'),
  ('69000000-0000-4000-8000-000000000002', 'rs_m'),
  ('69000000-0000-4000-8000-000000000003', 'rs_p'),
  ('69000000-0000-4000-8000-000000000004', 'rs_x')
on conflict (id) do nothing;

insert into public.families (id, name)
values ('69100000-0000-4000-8000-000000000001', 'rs family')
on conflict (id) do nothing;
insert into public.family_members (family_id, user_id, role)
values
  ('69100000-0000-4000-8000-000000000001', '69000000-0000-4000-8000-000000000001', 'child'),
  ('69100000-0000-4000-8000-000000000001', '69000000-0000-4000-8000-000000000003', 'dad')
on conflict do nothing;

insert into public.conversations (id, type)
values ('69200000-0000-4000-8000-000000000001', 'group')
on conflict (id) do nothing;
insert into public.conversation_members (conversation_id, user_id)
values
  ('69200000-0000-4000-8000-000000000001', '69000000-0000-4000-8000-000000000001'),
  ('69200000-0000-4000-8000-000000000001', '69000000-0000-4000-8000-000000000002')
on conflict do nothing;

-- Devices có trước original send: sender sd1, member mb1, parent pc1, outsider xd1.
select pg_temp.rs_device('69000000-0000-4000-8000-000000000001', '69300000-0000-4000-8000-0000000000a1', 1);
select pg_temp.rs_device('69000000-0000-4000-8000-000000000002', '69300000-0000-4000-8000-0000000000b1', 2);
select pg_temp.rs_device('69000000-0000-4000-8000-000000000003', '69300000-0000-4000-8000-0000000000c1', 3);
select pg_temp.rs_device('69000000-0000-4000-8000-000000000004', '69300000-0000-4000-8000-0000000000d1', 4);

create or replace function pg_temp.rs_initial_devices()
returns uuid[] language sql immutable as $$
  select array[
    '69300000-0000-4000-8000-0000000000a1'::uuid,
    '69300000-0000-4000-8000-0000000000b1'::uuid,
    '69300000-0000-4000-8000-0000000000c1'::uuid
  ]
$$;

create or replace function pg_temp.rs_aud_fp()
returns text language sql volatile as $$
  select private.pc_message_audience_fingerprint_v3(
    '69200000-0000-4000-8000-000000000001',
    '69000000-0000-4000-8000-000000000001'
  )
$$;

create or replace function pg_temp.rs_dest_fp(p_devices uuid[])
returns text language sql volatile as $$
  select private.pc_dest_fingerprint_v3(
    '69200000-0000-4000-8000-000000000001',
    '69300000-0000-4000-8000-0000000000a1',
    p_devices,
    array[
      '69000000-0000-4000-8000-000000000001'::uuid,
      '69000000-0000-4000-8000-000000000002'::uuid,
      '69000000-0000-4000-8000-000000000003'::uuid
    ]
  )
$$;

-- Original v3 message chỉ có exact-set envelopes cho devices active tại thời
-- điểm send. Các device tạo sau đó (mb2/pc2) không có copy — fixture resend.
select pg_temp.rs_as('69000000-0000-4000-8000-000000000001');
select pg_temp.rs_assert(
  (select (r->>'status') = 'inserted' and (r->>'envelopes_inserted')::int = 3
   from (
     select public.msg_insert_guarded_v3(
       '69400000-0000-4000-8000-000000000001',
       '69200000-0000-4000-8000-000000000001',
       'text', now(),
       '69300000-0000-4000-8000-0000000000a1',
       pg_temp.rs_envelopes_json(pg_temp.rs_initial_devices(), 10),
       pg_temp.rs_aud_fp(),
       pg_temp.rs_dest_fp(pg_temp.rs_initial_devices())
     ) as r
   ) s),
  'fixture original v3 message insert thanh cong voi 3 envelopes');

-- Devices xuất hiện sau original send: mb2/pc2 active là resend targets hợp lệ;
-- mb8 rồi revoke để test revoked audience device.
select pg_temp.rs_device('69000000-0000-4000-8000-000000000002', '69300000-0000-4000-8000-0000000000b2', 5);
select pg_temp.rs_device('69000000-0000-4000-8000-000000000003', '69300000-0000-4000-8000-0000000000c2', 6);
select pg_temp.rs_device('69000000-0000-4000-8000-000000000002', '69300000-0000-4000-8000-0000000000b8', 7);
update public.crypto_devices
   set status = 'revoked',
       revoked_at = now(),
       revoked_by_device_id = '69300000-0000-4000-8000-0000000000b1',
       revocation_reason = 'qa revoked audience device'
 where id = '69300000-0000-4000-8000-0000000000b8';

-- ============ T0: JWT sub bắt buộc ============================================
select set_config('request.jwt.claims', '', true);
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    pg_temp.rs_envelopes_json(array['69300000-0000-4000-8000-0000000000b2'::uuid], 101))$q$,
  'unauthorized', 'T0 khong co JWT sub bi chan');

-- ============ T1: happy path — original sender thêm envelope ==================
select pg_temp.rs_as('69000000-0000-4000-8000-000000000001');
select public.msg_envelope_resend_guarded(
  '69400000-0000-4000-8000-000000000001',
  pg_temp.rs_envelopes_json(array['69300000-0000-4000-8000-0000000000b2'::uuid], 101));
select pg_temp.rs_assert(
  (select count(*) = 1
     and bool_or(envelope = decode(pg_temp.rs_env(10101), 'hex'))
   from public.message_device_envelopes
   where message_id = '69400000-0000-4000-8000-000000000001'
     and recipient_device_id = '69300000-0000-4000-8000-0000000000b2'),
  'T1 sender them envelope cho active audience device moi');

-- ============ T2: member thường không phải sender/parent bị chặn ==============
select pg_temp.rs_as('69000000-0000-4000-8000-000000000002');
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    pg_temp.rs_envelopes_json(array['69300000-0000-4000-8000-0000000000c2'::uuid], 102))$q$,
  'resend_not_author', 'T2 member thuong khong phai sender bi chan');

-- ============ T3: oversight parent không phải sender được phép ================
-- pc2 thuộc parent P, là audience user hợp lệ dù P không phải conversation member.
select pg_temp.rs_as('69000000-0000-4000-8000-000000000003');
select public.msg_envelope_resend_guarded(
  '69400000-0000-4000-8000-000000000001',
  pg_temp.rs_envelopes_json(array['69300000-0000-4000-8000-0000000000c2'::uuid], 103));
select pg_temp.rs_assert(
  (select count(*) = 1
   from public.message_device_envelopes
   where message_id = '69400000-0000-4000-8000-000000000001'
     and recipient_device_id = '69300000-0000-4000-8000-0000000000c2'),
  'T3 oversight parent khong phai sender duoc them envelope');

-- ============ T4: recipient phải là active device trong audience ==============
select pg_temp.rs_as('69000000-0000-4000-8000-000000000001');
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    pg_temp.rs_envelopes_json(array['69300000-0000-4000-8000-0000000000d1'::uuid], 104))$q$,
  'resend_recipient_not_in_audience', 'T4a recipient outsider device bi chan');
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    pg_temp.rs_envelopes_json(array['69300000-0000-4000-8000-0000000000b8'::uuid], 105))$q$,
  'resend_recipient_not_in_audience', 'T4b recipient audience nhung revoked bi chan');
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    pg_temp.rs_envelopes_json(array['69300000-0000-4000-8000-0000000000ff'::uuid], 106))$q$,
  'resend_recipient_not_in_audience', 'T4c recipient device khong ton tai bi chan');

-- ============ T5: shape validation =============================================
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001', '[]'::jsonb)$q$,
  'resend_envelope_shape_invalid', 'T5a empty array bi chan');
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    pg_temp.rs_repeat_envelopes_json('69300000-0000-4000-8000-0000000000b2', 21, 20))$q$,
  'resend_envelope_shape_invalid', 'T5b 21 items bi chan');
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    jsonb_build_array(jsonb_build_object(
      'recipient_device_id','69300000-0000-4000-8000-0000000000b2',
      'envelope_hex','abc')))$q$,
  'resend_envelope_shape_invalid', 'T5c hex le bi chan');
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    jsonb_build_array(jsonb_build_object(
      'recipient_device_id','69300000-0000-4000-8000-0000000000b2')))$q$,
  'resend_envelope_shape_invalid', 'T5d thieu envelope_hex bi chan');
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    jsonb_build_array(
      jsonb_build_object('recipient_device_id','69300000-0000-4000-8000-0000000000b2','envelope_hex',pg_temp.rs_env(201)),
      jsonb_build_object('recipient_device_id','69300000-0000-4000-8000-0000000000b2','envelope_hex',pg_temp.rs_env(202))))$q$,
  'resend_envelope_shape_invalid', 'T5e duplicate recipient trong cung call bi chan');
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    jsonb_build_array(jsonb_build_object(
      'recipient_device_id','not-a-uuid',
      'envelope_hex',pg_temp.rs_env(203))))$q$,
  'resend_envelope_shape_invalid', 'T5f recipient_device_id khong parse uuid bi chan');
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    '{"not":"an array"}'::jsonb)$q$,
  'resend_envelope_shape_invalid', 'T5g jsonb khong phai array bi chan');
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    jsonb_build_array(jsonb_build_object(
      'recipient_device_id','69300000-0000-4000-8000-0000000000b2',
      'envelope_hex','aa')))$q$,
  'resend_envelope_shape_invalid', 'T5h hex chan nhung ngan hon 32 bytes bi chan');

-- ============ T6: byte-identical retry là no-op ================================
select pg_temp.rs_as('69000000-0000-4000-8000-000000000001');
select public.msg_envelope_resend_guarded(
  '69400000-0000-4000-8000-000000000001',
  pg_temp.rs_envelopes_json(array['69300000-0000-4000-8000-0000000000b2'::uuid], 101));
select pg_temp.rs_assert(
  (select count(*) = 1
   from public.message_device_envelopes
   where message_id = '69400000-0000-4000-8000-000000000001'
     and recipient_device_id = '69300000-0000-4000-8000-0000000000b2'),
  'T6 retry byte-identical khong exception va khong duplicate rows');

-- ============ T7: cùng key khác bytes → conflict ===============================
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    pg_temp.rs_envelopes_json(array['69300000-0000-4000-8000-0000000000b2'::uuid], 999))$q$,
  'resend_envelope_conflict', 'T7 cung recipient key nhung khac bytes bi chan');

-- ============ T8: message/conversation participation boundaries ================
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000009999',
    pg_temp.rs_envelopes_json(array['69300000-0000-4000-8000-0000000000b2'::uuid], 106))$q$,
  'resend_message_not_found', 'T8a message khong ton tai bi chan');
select pg_temp.rs_as('69000000-0000-4000-8000-000000000004');
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000001',
    pg_temp.rs_envelopes_json(array['69300000-0000-4000-8000-0000000000b2'::uuid], 107))$q$,
  'resend_not_participant', 'T8b stranger khong thuoc audience conversation bi chan');

-- ============ T9: direct envelope insert vẫn bị write-guard chặn ==============
select pg_temp.rs_as('69000000-0000-4000-8000-000000000001');
select pg_temp.rs_expect_error(
  $q$insert into public.message_device_envelopes (message_id, recipient_device_id, envelope)
     values ('69400000-0000-4000-8000-000000000001',
             '69300000-0000-4000-8000-0000000000b2',
             decode(pg_temp.rs_env(12345), 'hex'))$q$,
  'mde_direct_write_forbidden', 'T9 direct insert khong qua RPC bi trigger chan');

-- ============ T10: grants + direct access regression ==========================
select pg_temp.rs_assert(
  has_function_privilege('authenticated','public.msg_envelope_resend_guarded(uuid,jsonb)','EXECUTE')
  and not has_function_privilege('anon','public.msg_envelope_resend_guarded(uuid,jsonb)','EXECUTE')
  and not has_function_privilege('service_role','public.msg_envelope_resend_guarded(uuid,jsonb)','EXECUTE'),
  'T10a RPC grant authenticated-only dung');
select pg_temp.rs_assert(
  not has_table_privilege('anon', 'public.message_device_envelopes', 'SELECT')
  and not has_table_privilege('anon', 'public.message_device_envelopes', 'INSERT')
  and not has_table_privilege('service_role', 'public.message_device_envelopes', 'SELECT')
  and not has_table_privilege('service_role', 'public.message_device_envelopes', 'INSERT'),
  'T10b anon/service_role khong co direct table grants');

-- Behavioral direct access: outsider đọc 0 rows qua RLS; authenticated sender
-- direct insert vẫn fail-closed ở trigger ngay cả khi table-level INSERT tồn tại.
set local role authenticated;
select pg_temp.rs_as('69000000-0000-4000-8000-000000000004');
select pg_temp.rs_assert(
  (select count(*) = 0
   from public.message_device_envelopes
   where message_id = '69400000-0000-4000-8000-000000000001'),
  'T10c outsider authenticated khong doc duoc envelope rows');
select pg_temp.rs_as('69000000-0000-4000-8000-000000000001');
select pg_temp.rs_expect_error(
  $q$insert into public.message_device_envelopes (message_id, recipient_device_id, envelope)
     values ('69400000-0000-4000-8000-000000000001',
             '69300000-0000-4000-8000-0000000000c2',
             decode(pg_temp.rs_env(12346), 'hex'))$q$,
  'mde_direct_write_forbidden', 'T10d authenticated direct insert van bi trigger chan');
reset role;

-- ============ T11: legacy v1/v2 message không nhận v3 resend ==================
-- Fixture-only: tạo row legacy coherence-valid bằng cách disable đúng audience
-- insert trigger trong phạm vi setup này (legacy guarded write path cần sender-key
-- fixtures ngoài scope). Re-enable ngay sau insert; rollback cuối file dọn row.
alter table public.messages disable trigger trg_messages_audience_insert;
insert into public.messages (
  id, conversation_id, sender_id, ciphertext, iv, key_version,
  message_type, created_at, envelope_version, sender_device_id
) values (
  '69400000-0000-4000-8000-000000000002',
  '69200000-0000-4000-8000-000000000001',
  '69000000-0000-4000-8000-000000000001',
  decode('01', 'hex'), decode('02', 'hex'), 1,
  'text', now(), 2, null
);
alter table public.messages enable trigger trg_messages_audience_insert;
select pg_temp.rs_as('69000000-0000-4000-8000-000000000001');
select pg_temp.rs_expect_error(
  $q$select public.msg_envelope_resend_guarded(
    '69400000-0000-4000-8000-000000000002',
    pg_temp.rs_envelopes_json(array['69300000-0000-4000-8000-0000000000b2'::uuid], 108))$q$,
  'resend_message_not_v3', 'T11 legacy v2 message khong nhan v3 resend');

rollback;
