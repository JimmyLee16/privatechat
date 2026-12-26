-- M3-PR1 QA — message_device_envelopes + msg_insert_guarded_v3.
-- LOCAL/STAGING ONLY sau khi apply 0064; KHÔNG production.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/m3-v3-envelopes.sql
-- Fixture rollback toàn bộ. PGlite single-connection — race conditions thật
-- cần staging test 2 sessions; file này cover logic/idempotency/negative paths.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.m3_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'M3 ASSERT FAILED: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;

create or replace function pg_temp.m3_expect_error(
  p_sql text, p_code text, p_label text
) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'khong co loi';
  exception when others then
    if position('M3 ASSERT FAILED' in sqlerrm) > 0 then
      raise;
    end if;
    if position(p_code in sqlerrm) = 0 then
      raise exception 'M3 ASSERT FAILED: % — mong %, nhan: %', p_label, p_code, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, p_code;
  end;
end $$;

-- Cert/public JWK helpers (copy shape từ m1 QA — unique constraints).
create or replace function pg_temp.m3_dak(p_n integer)
returns jsonb language sql immutable as $$
  select (jsonb_build_object(
    'kty','EC','crv','P-256',
    'x', 'wUxIWekOVEcnb9XNp5cvZDCxsYFx_5-wCy27DExy-' || lpad(p_n::text, 3, '0'),
    'y', 'SoobbGWvML4aRnwJ_QVkS76PCcR8cf8mAhJy6yfx' || lpad(p_n::text, 3, '0'),
    'ext', true, 'key_ops', jsonb_build_array()
  ))
$$;

create or replace function pg_temp.m3_cert(
  p_account uuid, p_device uuid, p_epoch integer, p_serial integer, p_keyn integer
) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'v', 1, 'suite', 'pc-dr-p256-v1',
    'account', p_account::text, 'device', p_device::text,
    'aik_epoch', p_epoch, 'cert_serial', p_serial,
    'dak', pg_temp.m3_dak(p_keyn),
    'dsk', pg_temp.m3_dak(p_keyn + 100),
    'created_at', 1730000000, 'expires_at', 1760000000,
    'capabilities', jsonb_build_array('env-v3', 'pc-dr-p256-v1')
  )
$$;

create or replace function pg_temp.m3_sig()
returns bytea language sql immutable as $$
  select decode('f587a747a2084d2eb062172c404e506a93f15aadd371c1e97ebc51e23ee9b323b0b3d5640b18c083eef1ebcd3235d88d392f325cd8a686e6200b77ae212f669d', 'hex')::bytea
$$;

-- Insert device trực tiếp (bypass bootstrap RPC — QA schema layer).
create or replace function pg_temp.m3_device(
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
    p_device, p_user, 'qa', 'first_bootstrap', 'pc-dr-p256-v1',
    pg_temp.m3_dak(p_keyn), pg_temp.m3_dak(p_keyn + 100),
    pg_temp.m3_cert(p_user, p_device, 1, p_keyn, p_keyn),
    pg_temp.m3_sig(),
    1, p_keyn, 1730000000, 1760000000, p_status
  );
end $$;

-- Impersonate helper.
create or replace function pg_temp.m3_as(p_user uuid)
returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_user::text, 'role', 'authenticated')::text, true)
$$;

-- Envelope giả: 48 bytes ngẫu nhiên deterministic theo seed (server opaque).
create or replace function pg_temp.m3_env(p_seed integer)
returns text language sql immutable as $$
  select encode(extensions.digest('qa-envelope-seed-' || p_seed, 'sha256') ||
                substring(encode(extensions.digest('qa-envelope-pad-' || p_seed, 'sha256'), 'hex')::bytea, 1, 16), 'hex')
$$;

-- ============ Fixtures ========================================================
-- u1 sender (member conv), u2 member conv, u3 parent của u1 (oversight),
-- u4 outsider. Mỗi user 1 device active; u1 thêm 1 device thứ hai (own-copy).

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
  ('67000000-0000-4000-8000-000000000001'::uuid,'m3_u1@example.invalid','m3_u1'),
  ('67000000-0000-4000-8000-000000000002'::uuid,'m3_u2@example.invalid','m3_u2'),
  ('67000000-0000-4000-8000-000000000003'::uuid,'m3_u3@example.invalid','m3_u3'),
  ('67000000-0000-4000-8000-000000000004'::uuid,'m3_u4@example.invalid','m3_u4')
) as u(id, email, username);

insert into public.profiles (id, username)
values
  ('67000000-0000-4000-8000-000000000001', 'm3_u1'),
  ('67000000-0000-4000-8000-000000000002', 'm3_u2'),
  ('67000000-0000-4000-8000-000000000003', 'm3_u3'),
  ('67000000-0000-4000-8000-000000000004', 'm3_u4')
on conflict (id) do nothing;

-- u1 là child trong family, u3 là dad (oversight audience).
insert into public.families (id, name)
values ('67100000-0000-4000-8000-000000000001', 'm3 family')
on conflict (id) do nothing;
insert into public.family_members (family_id, user_id, role)
values
  ('67100000-0000-4000-8000-000000000001', '67000000-0000-4000-8000-000000000001', 'child'),
  ('67100000-0000-4000-8000-000000000001', '67000000-0000-4000-8000-000000000003', 'dad')
on conflict do nothing;

-- Group conv u1+u2 (không phải DM để tránh block logic ngoài scope test).
insert into public.conversations (id, type)
values ('67200000-0000-4000-8000-000000000001', 'group')
on conflict (id) do nothing;
insert into public.conversation_members (conversation_id, user_id)
values
  ('67200000-0000-4000-8000-000000000001', '67000000-0000-4000-8000-000000000001'),
  ('67200000-0000-4000-8000-000000000001', '67000000-0000-4000-8000-000000000002')
on conflict do nothing;

-- Devices: u1 có 2 (own-copy), u2 1, u3 parent 1, u4 outsider 1.
select pg_temp.m3_device('67000000-0000-4000-8000-000000000001', '67300000-0000-4000-8000-0000000000a1', 1);
select pg_temp.m3_device('67000000-0000-4000-8000-000000000001', '67300000-0000-4000-8000-0000000000a2', 2);
select pg_temp.m3_device('67000000-0000-4000-8000-000000000002', '67300000-0000-4000-8000-0000000000b1', 3);
select pg_temp.m3_device('67000000-0000-4000-8000-000000000003', '67300000-0000-4000-8000-0000000000c1', 4);
select pg_temp.m3_device('67000000-0000-4000-8000-000000000004', '67300000-0000-4000-8000-0000000000d1', 5);

-- Recipient device set server-computed cho conv khi u1 send:
--   u1: a1,a2 · u2: b1 · u3(parent): c1  → 4 devices.
create or replace function pg_temp.m3_expected_devices()
returns uuid[] language sql immutable as $$
  select array[
    '67300000-0000-4000-8000-0000000000a1'::uuid,
    '67300000-0000-4000-8000-0000000000a2'::uuid,
    '67300000-0000-4000-8000-0000000000b1'::uuid,
    '67300000-0000-4000-8000-0000000000c1'::uuid
  ]
$$;

create or replace function pg_temp.m3_envelopes_json(p_devices uuid[], p_seed integer)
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
      'envelope_hex', pg_temp.m3_env(p_seed * 100 + v_i)
    ));
  end loop;
  return v_out;
end $$;

-- Fingerprint helpers gọi thẳng private functions (QA superuser).
create or replace function pg_temp.m3_aud_fp()
returns text language sql volatile as $$
  select private.pc_message_audience_fingerprint_v3(
    '67200000-0000-4000-8000-000000000001',
    '67000000-0000-4000-8000-000000000001'
  )
$$;

create or replace function pg_temp.m3_dest_fp(p_devices uuid[])
returns text language plpgsql volatile as $$
declare
  v_audience uuid[];
begin
  select array_agg(uid) into v_audience from (values
    ('67000000-0000-4000-8000-000000000001'::uuid),
    ('67000000-0000-4000-8000-000000000002'::uuid),
    ('67000000-0000-4000-8000-000000000003'::uuid)
  ) s(uid);
  return private.pc_dest_fingerprint_v3(
    '67200000-0000-4000-8000-000000000001',
    '67300000-0000-4000-8000-0000000000a1',
    p_devices, v_audience
  );
end $$;

-- ============ T1: server-computed device set đúng =============================
select pg_temp.m3_assert(
  (select count(*) = 4
   from private.pc_dest_devices_v3(
     '67200000-0000-4000-8000-000000000001',
     '67000000-0000-4000-8000-000000000001')),
  'recipient device set gom ca own-copy, member va parent oversight');

-- ============ T2: happy path insert v3 ========================================
select pg_temp.m3_as('67000000-0000-4000-8000-000000000001');

select pg_temp.m3_assert(
  (select (r->>'status') = 'inserted' and (r->>'envelopes_inserted')::int = 4
   from (
     select public.msg_insert_guarded_v3(
       '67400000-0000-4000-8000-000000000001',
       '67200000-0000-4000-8000-000000000001',
       'text', now() + interval '0 seconds',
       '67300000-0000-4000-8000-0000000000a1',
       pg_temp.m3_envelopes_json(pg_temp.m3_expected_devices(), 1),
       pg_temp.m3_aud_fp(),
       pg_temp.m3_dest_fp(pg_temp.m3_expected_devices())
     ) as r
   ) s),
  'happy path insert v3 tra inserted voi 4 envelopes');

select pg_temp.m3_assert(
  (select envelope_version = 3 and ciphertext is null and iv is null
     and key_version is null
     and sender_device_id = '67300000-0000-4000-8000-0000000000a1'
   from public.messages
   where id = '67400000-0000-4000-8000-000000000001'),
  'message row v3 khong co legacy crypto columns');

select pg_temp.m3_assert(
  (select count(*) = 4 from public.message_device_envelopes
   where message_id = '67400000-0000-4000-8000-000000000001'),
  '4 envelope rows ton tai');

-- ============ T3: retry nguyen trang → already_present ========================
select pg_temp.m3_assert(
  (select (r->>'status') = 'already_present'
   from (
     select public.msg_insert_guarded_v3(
       '67400000-0000-4000-8000-000000000001',
       '67200000-0000-4000-8000-000000000001',
       'text', now() + interval '0 seconds',
       '67300000-0000-4000-8000-0000000000a1',
       pg_temp.m3_envelopes_json(pg_temp.m3_expected_devices(), 1),
       pg_temp.m3_aud_fp(),
       pg_temp.m3_dest_fp(pg_temp.m3_expected_devices())
     ) as r
   ) s),
  'retry nguyen trang idempotent already_present');

select pg_temp.m3_assert(
  (select count(*) = 4 from public.message_device_envelopes
   where message_id = '67400000-0000-4000-8000-000000000001'),
  'retry khong nhan doi envelope rows');

-- ============ T4: id conflict khac content → conflict =========================
select pg_temp.m3_assert(
  (select (r->>'status') = 'conflict' and (r->>'reason') = 'id_conflict'
   from (
     select public.msg_insert_guarded_v3(
       '67400000-0000-4000-8000-000000000001',
       '67200000-0000-4000-8000-000000000001',
       'text', now() + interval '0 seconds',
       '67300000-0000-4000-8000-0000000000a1',
       pg_temp.m3_envelopes_json(pg_temp.m3_expected_devices(), 99),
       pg_temp.m3_aud_fp(),
       pg_temp.m3_dest_fp(pg_temp.m3_expected_devices())
     ) as r
   ) s),
  'cung id khac envelope bytes → conflict khong ghi de');

-- ============ T5: omit parent device → recipient_set_mismatch =================
select pg_temp.m3_assert(
  (select (r->>'status') = 'stale' and (r->>'reason') = 'recipient_set_mismatch'
   from (
     select public.msg_insert_guarded_v3(
       '67400000-0000-4000-8000-000000000002',
       '67200000-0000-4000-8000-000000000001',
       'text', now() + interval '1 seconds',
       '67300000-0000-4000-8000-0000000000a1',
       -- attack scenario: fingerprint tính cho FULL set đúng nhưng upload
       -- thiếu c1 (parent device) — exact-set match phải bắt được.
       pg_temp.m3_envelopes_json(array[
         '67300000-0000-4000-8000-0000000000a1'::uuid,
         '67300000-0000-4000-8000-0000000000a2'::uuid,
         '67300000-0000-4000-8000-0000000000b1'::uuid], 2),
       pg_temp.m3_aud_fp(),
       pg_temp.m3_dest_fp(pg_temp.m3_expected_devices())
     ) as r
   ) s),
  'omit parent device bi exact-set match chan (honest-child oversight)');

-- ============ T6: thêm device ngoài audience → mismatch =======================
select pg_temp.m3_assert(
  (select (r->>'status') = 'stale' and (r->>'reason') in ('recipient_set_mismatch','destination_fingerprint_mismatch')
   from (
     select public.msg_insert_guarded_v3(
       '67400000-0000-4000-8000-000000000003',
       '67200000-0000-4000-8000-000000000001',
       'text', now() + interval '2 seconds',
       '67300000-0000-4000-8000-0000000000a1',
       pg_temp.m3_envelopes_json(
         pg_temp.m3_expected_devices() || '67300000-0000-4000-8000-0000000000d1'::uuid, 3),
       pg_temp.m3_aud_fp(),
       pg_temp.m3_dest_fp(pg_temp.m3_expected_devices())
     ) as r
   ) s),
  'stuff them outsider device bi chan');

-- ============ T7: destination fingerprint sai → stale =========================
select pg_temp.m3_assert(
  (select (r->>'status') = 'stale' and (r->>'reason') = 'destination_fingerprint_mismatch'
   from (
     select public.msg_insert_guarded_v3(
       '67400000-0000-4000-8000-000000000004',
       '67200000-0000-4000-8000-000000000001',
       'text', now() + interval '3 seconds',
       '67300000-0000-4000-8000-0000000000a1',
       pg_temp.m3_envelopes_json(pg_temp.m3_expected_devices(), 4),
       pg_temp.m3_aud_fp(),
       repeat('0', 64)
     ) as r
   ) s),
  'destination fingerprint sai → stale client phai refetch');

-- ============ T8: sender device không sở hữu → rejected =======================
select pg_temp.m3_assert(
  (select (r->>'status') = 'rejected' and (r->>'reason') = 'sender_device_not_owned'
   from (
     select public.msg_insert_guarded_v3(
       '67400000-0000-4000-8000-000000000005',
       '67200000-0000-4000-8000-000000000001',
       'text', now() + interval '4 seconds',
       '67300000-0000-4000-8000-0000000000b1',
       pg_temp.m3_envelopes_json(pg_temp.m3_expected_devices(), 5),
       pg_temp.m3_aud_fp(),
       pg_temp.m3_dest_fp(pg_temp.m3_expected_devices())
     ) as r
   ) s),
  'sender device cua user khac bi reject');

-- ============ T9: sender device revoked → rejected ============================
-- 0059 lifecycle guard: insert active trước rồi mới update revoked.
select pg_temp.m3_device('67000000-0000-4000-8000-000000000001', '67300000-0000-4000-8000-0000000000a9', 9, 'active');
update public.crypto_devices set status = 'revoked', revoked_at = now()
 where id = '67300000-0000-4000-8000-0000000000a9';
select pg_temp.m3_assert(
  (select (r->>'status') = 'rejected' and (r->>'reason') = 'sender_device_not_active'
   from (
     select public.msg_insert_guarded_v3(
       '67400000-0000-4000-8000-000000000006',
       '67200000-0000-4000-8000-000000000001',
       'text', now() + interval '5 seconds',
       '67300000-0000-4000-8000-0000000000a9',
       pg_temp.m3_envelopes_json(pg_temp.m3_expected_devices(), 6),
       pg_temp.m3_aud_fp(),
       pg_temp.m3_dest_fp(pg_temp.m3_expected_devices())
     ) as r
   ) s),
  'revoked sender device fail-closed');

-- ============ T10: duplicate recipient trong upload → rejected ================
select pg_temp.m3_assert(
  (select (r->>'status') = 'rejected' and (r->>'reason') = 'envelope_recipient_duplicate'
   from (
     select public.msg_insert_guarded_v3(
       '67400000-0000-4000-8000-000000000007',
       '67200000-0000-4000-8000-000000000001',
       'text', now() + interval '6 seconds',
       '67300000-0000-4000-8000-0000000000a1',
       jsonb_build_array(
         jsonb_build_object('recipient_device_id','67300000-0000-4000-8000-0000000000a1','envelope_hex', pg_temp.m3_env(1)),
         jsonb_build_object('recipient_device_id','67300000-0000-4000-8000-0000000000a1','envelope_hex', pg_temp.m3_env(2))
       ),
       pg_temp.m3_aud_fp(),
       pg_temp.m3_dest_fp(pg_temp.m3_expected_devices())
     ) as r
   ) s),
  'duplicate recipient device trong upload bi reject');

-- ============ T11: direct envelope insert không GUC → fail ====================
select pg_temp.m3_expect_error(
  $q$insert into public.message_device_envelopes (message_id, recipient_device_id, envelope)
     values ('67400000-0000-4000-8000-000000000001',
             '67300000-0000-4000-8000-0000000000a1',
             decode('aa', 'hex'))$q$,
  'mde_direct_write_forbidden', 'direct envelope insert khong qua RPC bi trigger chan');

-- ============ T12: direct v3 message insert không GUC → fail ==================
select pg_temp.m3_expect_error(
  $q$insert into public.messages (id, conversation_id, sender_id, message_type, envelope_version, sender_device_id)
     values ('67400000-0000-4000-8000-000000000008',
             '67200000-0000-4000-8000-000000000001',
             '67000000-0000-4000-8000-000000000001',
             'text', 3, '67300000-0000-4000-8000-0000000000a1')$q$,
  'invalid_expected_audience', 'direct v3 message insert khong fingerprint bi chan');

-- ============ T13: coherence checks ===========================================
select pg_temp.m3_expect_error(
  $q$insert into public.messages (id, conversation_id, sender_id, ciphertext, iv, key_version, message_type, envelope_version)
     values ('67400000-0000-4000-8000-000000000009',
             '67200000-0000-4000-8000-000000000001',
             '67000000-0000-4000-8000-000000000001',
             '\x00'::bytea, '\x00'::bytea, null, 'text', 2)$q$,
  '', 'v2 row thieu key_version bi reject (trigger hoac coherence check)');
select pg_temp.m3_expect_error(
  $q$insert into public.messages (id, conversation_id, sender_id, ciphertext, iv, key_version, message_type, envelope_version, sender_device_id)
     values ('67400000-0000-4000-8000-00000000000a',
             '67200000-0000-4000-8000-000000000001',
             '67000000-0000-4000-8000-000000000001',
             '\x00'::bytea, '\x00'::bytea, 1, 'text', 3, '67300000-0000-4000-8000-0000000000a1')$q$,
  '', 'v3 row co ciphertext bi reject (trigger hoac coherence check)');

-- ============ T14: RLS — recipient chỉ đọc envelope device mình ===============
-- RLS chỉ enforce khi không phải superuser/table owner — phải set role.
set local role authenticated;
select pg_temp.m3_as('67000000-0000-4000-8000-000000000002');
select pg_temp.m3_assert(
  (select count(*) = 1 from public.message_device_envelopes
   where message_id = '67400000-0000-4000-8000-000000000001'),
  'u2 chi doc duoc envelope address toi device minh');
select pg_temp.m3_as('67000000-0000-4000-8000-000000000003');
select pg_temp.m3_assert(
  (select count(*) = 1 from public.message_device_envelopes
   where message_id = '67400000-0000-4000-8000-000000000001'),
  'parent doc copy address toi parent device (oversight tu nhien)');
select pg_temp.m3_as('67000000-0000-4000-8000-000000000004');
select pg_temp.m3_assert(
  (select count(*) = 0 from public.message_device_envelopes
   where message_id = '67400000-0000-4000-8000-000000000001'),
  'outsider khong doc duoc envelope nao');
reset role;

-- ============ T15: envelope size guard ========================================
select pg_temp.m3_as('67000000-0000-4000-8000-000000000001');
select pg_temp.m3_expect_error(
  $q$insert into public.message_device_envelopes (message_id, recipient_device_id, envelope)
     values ('67400000-0000-4000-8000-000000000001',
             '67300000-0000-4000-8000-0000000000a1',
             repeat('x', 200000)::bytea)$q$,
  '', 'envelope qua size cap bi chan (bat ky loi nao)');

-- ============ T16: grants regression ==========================================
select pg_temp.m3_assert(
  has_function_privilege('authenticated','public.msg_insert_guarded_v3(uuid,uuid,text,timestamptz,uuid,jsonb,text,text)','EXECUTE')
  and not has_function_privilege('anon','public.msg_insert_guarded_v3(uuid,uuid,text,timestamptz,uuid,jsonb,text,text)','EXECUTE')
  and not has_function_privilege('service_role','private.pc_dest_devices_v3(uuid,uuid)','EXECUTE'),
  'grants: RPC authenticated-only, private helpers bi revoke');

rollback;
