-- M1-PR4a QA — delete_webauthn_credential đếm recovery_backups làm recovery channel.
-- LOCAL/STAGING ONLY sau khi apply 0059+0060; KHÔNG production.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/m1-delete-credential-v3.sql
-- Fixture rollback toàn bộ ở cuối file.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.m1d_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'M1D ASSERT FAILED: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;

-- Credential id bytea fixtures — test-only, không phải credential thật.
create or replace function pg_temp.m1d_cred_a() returns bytea language sql immutable as $$ select '\xaa0101'::bytea $$;
create or replace function pg_temp.m1d_cred_b() returns bytea language sql immutable as $$ select '\xbb0202'::bytea $$;
create or replace function pg_temp.m1d_cred_x() returns bytea language sql immutable as $$ select '\xcc0303'::bytea $$;

-- Helper dựng recovery_backups row hợp lệ shape (pending mặc định).
create or replace function pg_temp.m1d_insert_backup(
  p_id uuid, p_user uuid, p_method text, p_cred bytea
) returns void language plpgsql as $$
begin
  insert into public.recovery_backups (
    id, user_id, account_key_epoch, wrap_method, credential_id,
    kdf_salt, kdf_iterations, ciphertext, iv
  ) values (
    p_id, p_user, 1, p_method, p_cred,
    decode(repeat('11',32),'hex'),
    case when p_method='passphrase' then 600000 else null end,
    '\x0102'::bytea, decode(repeat('02',12),'hex')
  );
end $$;

-- 5 fixture users cho từng scenario độc lập.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at
)
select u.id, '00000000-0000-4000-8000-000000000000'::uuid,
  'authenticated','authenticated', u.email, '', now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('username', u.username), now(), now()
from (values
  ('61000000-0000-4000-8000-000000000001'::uuid,'m1d_u1@example.invalid','m1d_u1'),
  ('61000000-0000-4000-8000-000000000002'::uuid,'m1d_u2@example.invalid','m1d_u2'),
  ('61000000-0000-4000-8000-000000000003'::uuid,'m1d_u3@example.invalid','m1d_u3'),
  ('61000000-0000-4000-8000-000000000004'::uuid,'m1d_u4@example.invalid','m1d_u4'),
  ('61000000-0000-4000-8000-000000000005'::uuid,'m1d_u5@example.invalid','m1d_u5')
) as u(id, email, username);

-- ============ S1: credential không tồn tại → removed=false =================
select pg_temp.m1d_assert(
  (select removed = false and remaining is null
   from public.delete_webauthn_credential(
     '61000000-0000-4000-8000-000000000001', pg_temp.m1d_cred_x())),
  'credential khong ton tai -> removed=false, khong exception');

-- ============ S2: 1 credential duy nhất, không backup nào → chặn ===========
insert into public.webauthn_credentials(user_id, credential_id)
values ('61000000-0000-4000-8000-000000000001', pg_temp.m1d_cred_a());
do $$
begin
  begin
    perform public.delete_webauthn_credential(
      '61000000-0000-4000-8000-000000000001', pg_temp.m1d_cred_a());
    raise exception 'M1D ASSERT FAILED: last credential khong bi chan';
  exception when others then
    if position('last_recovery_channel' in sqlerrm) = 0 then
      raise exception 'M1D ASSERT FAILED: mong last_recovery_channel, nhan: %', sqlerrm;
    end if;
    raise notice 'PASS: last credential khong backup bi chan (last_recovery_channel)';
  end;
end $$;

-- ============ S3: 1 credential + legacy passphrase backup → xoá được =======
insert into public.user_key_backups(user_id, credential_id)
values ('61000000-0000-4000-8000-000000000001', '\x'::bytea);
select pg_temp.m1d_assert(
  (select removed = true and remaining = 0 and has_passphrase_backup = true
   from public.delete_webauthn_credential(
     '61000000-0000-4000-8000-000000000001', pg_temp.m1d_cred_a())),
  'legacy passphrase backup van la kenh song sot (regression 0047)');

-- ============ S4: 1 credential + active v3 PASSPHRASE backup → xoá được ====
-- Đây là gap fix: trước 0060 case này bị chặn last_recovery_channel dù user
-- có kênh khôi phục v3 thật.
insert into public.webauthn_credentials(user_id, credential_id)
values ('61000000-0000-4000-8000-000000000002', pg_temp.m1d_cred_a());
select pg_temp.m1d_insert_backup(
  '62000000-0000-4000-8000-0000000000a1',
  '61000000-0000-4000-8000-000000000002', 'passphrase', null);
update public.recovery_backups set status='active'
 where id='62000000-0000-4000-8000-0000000000a1';
select pg_temp.m1d_assert(
  (select removed = true and remaining = 0
   from public.delete_webauthn_credential(
     '61000000-0000-4000-8000-000000000002', pg_temp.m1d_cred_a())),
  'GAP FIX: active v3 passphrase backup la kenh song sot khi xoa credential cuoi');
select pg_temp.m1d_assert(
  (select exists (select 1 from public.recovery_backups
    where id='62000000-0000-4000-8000-0000000000a1')),
  'v3 passphrase backup KHONG bi cascade xoa (credential_id null)');

-- ============ S5: pending v3 backup KHÔNG đếm làm kênh =====================
insert into public.webauthn_credentials(user_id, credential_id)
values ('61000000-0000-4000-8000-000000000003', pg_temp.m1d_cred_a());
select pg_temp.m1d_insert_backup(
  '62000000-0000-4000-8000-0000000000b1',
  '61000000-0000-4000-8000-000000000003', 'passphrase', null);
do $$
begin
  begin
    perform public.delete_webauthn_credential(
      '61000000-0000-4000-8000-000000000003', pg_temp.m1d_cred_a());
    raise exception 'M1D ASSERT FAILED: pending v3 khong duoc dem';
  exception when others then
    if position('last_recovery_channel' in sqlerrm) = 0 then
      raise exception 'M1D ASSERT FAILED: mong last_recovery_channel, nhan: %', sqlerrm;
    end if;
    raise notice 'PASS: pending v3 backup khong dem lam recovery channel';
  end;
end $$;

-- ============ S6: active v3 PRF backup không cứu được credential cuối ======
select pg_temp.m1d_insert_backup(
  '62000000-0000-4000-8000-0000000000c1',
  '61000000-0000-4000-8000-000000000003', 'webauthn_prf', pg_temp.m1d_cred_a());
update public.recovery_backups set status='active'
 where id='62000000-0000-4000-8000-0000000000c1';
do $$
begin
  begin
    perform public.delete_webauthn_credential(
      '61000000-0000-4000-8000-000000000003', pg_temp.m1d_cred_a());
    raise exception 'M1D ASSERT FAILED: prf-wrap khong duoc dem lam kenh song sot';
  exception when others then
    if position('last_recovery_channel' in sqlerrm) = 0 then
      raise exception 'M1D ASSERT FAILED: mong last_recovery_channel, nhan: %', sqlerrm;
    end if;
    raise notice 'PASS: active v3 PRF backup khong phai kenh song sot cho credential cuoi';
  end;
end $$;

-- ============ S7: xoá 1 trong 2 credentials → v3 prf rows bị cascade =======
insert into public.webauthn_credentials(user_id, credential_id) values
  ('61000000-0000-4000-8000-000000000004', pg_temp.m1d_cred_a()),
  ('61000000-0000-4000-8000-000000000004', pg_temp.m1d_cred_b());
select pg_temp.m1d_insert_backup(
  '62000000-0000-4000-8000-0000000000d1',
  '61000000-0000-4000-8000-000000000004', 'webauthn_prf', pg_temp.m1d_cred_a());
select pg_temp.m1d_insert_backup(
  '62000000-0000-4000-8000-0000000000d2',
  '61000000-0000-4000-8000-000000000004', 'webauthn_prf', pg_temp.m1d_cred_b());
insert into public.user_key_backups(user_id, credential_id)
values ('61000000-0000-4000-8000-000000000004', pg_temp.m1d_cred_a());
select pg_temp.m1d_assert(
  (select removed = true and removed_backup = true and removed_v3_backups = 1
      and remaining = 1
   from public.delete_webauthn_credential(
     '61000000-0000-4000-8000-000000000004', pg_temp.m1d_cred_a())),
  'cascade: v3 prf row cua credential bi xoa bi hard-delete, dem dung 1');
select pg_temp.m1d_assert(
  (select not exists (select 1 from public.recovery_backups
     where id='62000000-0000-4000-8000-0000000000d1')
   and exists (select 1 from public.recovery_backups
     where id='62000000-0000-4000-8000-0000000000d2')),
  'cascade chi xoa row cua credential bi xoa, row cred B song sot');

-- ============ S8: xoá credential không buộc backup → backup còn nguyên =====
insert into public.webauthn_credentials(user_id, credential_id) values
  ('61000000-0000-4000-8000-000000000005', pg_temp.m1d_cred_a()),
  ('61000000-0000-4000-8000-000000000005', pg_temp.m1d_cred_b());
select pg_temp.m1d_insert_backup(
  '62000000-0000-4000-8000-0000000000e1',
  '61000000-0000-4000-8000-000000000005', 'webauthn_prf', pg_temp.m1d_cred_a());
select pg_temp.m1d_assert(
  (select removed = true and removed_v3_backups = 0
   from public.delete_webauthn_credential(
     '61000000-0000-4000-8000-000000000005', pg_temp.m1d_cred_b())),
  'xoa credential khong buoc backup -> removed_v3_backups = 0');
select pg_temp.m1d_assert(
  (select exists (select 1 from public.recovery_backups
    where id='62000000-0000-4000-8000-0000000000e1')),
  'v3 backup cua credential con lai khong bi xoa nham');

-- ============ grants regression ============================================
select pg_temp.m1d_assert(
  has_function_privilege('service_role','public.delete_webauthn_credential(uuid,bytea)','EXECUTE')
  and not has_function_privilege('authenticated','public.delete_webauthn_credential(uuid,bytea)','EXECUTE')
  and not has_function_privilege('anon','public.delete_webauthn_credential(uuid,bytea)','EXECUTE'),
  'delete_webauthn_credential van service-role only sau recreate');

rollback;
