-- M1-PR4 QA — activate_recovery_backup RPC.
-- LOCAL/STAGING ONLY sau khi apply 0059+0061; KHÔNG production.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/m1-activate-recovery.sql
-- Fixture rollback toàn bộ ở cuối file.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.m1a_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'M1A ASSERT FAILED: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;

create or replace function pg_temp.m1a_expect_error(
  p_sql text, p_code text, p_label text
) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'khong co loi';
  exception when others then
    if position('M1A ASSERT FAILED' in sqlerrm) > 0 then
      raise;
    end if;
    if position(p_code in sqlerrm) = 0 then
      raise exception 'M1A ASSERT FAILED: % — mong %, nhan: %', p_label, p_code, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, p_code;
  end;
end $$;

create or replace function pg_temp.m1a_insert_backup(
  p_id uuid, p_user uuid, p_method text, p_cred bytea, p_replaces uuid,
  p_expires timestamptz default null
) returns void language plpgsql as $$
begin
  insert into public.recovery_backups (
    id, user_id, account_key_epoch, wrap_method, credential_id,
    kdf_salt, kdf_iterations, ciphertext, iv, replaces_backup_id,
    pending_expires_at
  ) values (
    p_id, p_user, 1, p_method, p_cred,
    decode(repeat('11',32),'hex'),
    case when p_method='passphrase' then 600000 else null end,
    '\x0102'::bytea, decode(repeat('02',12),'hex'),
    p_replaces,
    coalesce(p_expires, now() + interval '24 hours')
  );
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
  ('63000000-0000-4000-8000-000000000001'::uuid,'m1a_u1@example.invalid','m1a_u1'),
  ('63000000-0000-4000-8000-000000000002'::uuid,'m1a_u2@example.invalid','m1a_u2')
) as u(id, email, username);

-- ============ T1: activate pending row → active ============================
select pg_temp.m1a_insert_backup(
  '64000000-0000-4000-8000-0000000000a1',
  '63000000-0000-4000-8000-000000000001', 'passphrase', null, null);
select pg_temp.m1a_assert(
  (select activated = true and already_active = false
   from public.activate_recovery_backup(
     '63000000-0000-4000-8000-000000000001',
     '64000000-0000-4000-8000-0000000000a1')),
  'activate pending row tra activated=true');
select pg_temp.m1a_assert(
  (select status='active' and activated_at is not null and pending_expires_at is null
   from public.recovery_backups
   where id='64000000-0000-4000-8000-0000000000a1'),
  'row chuyen active voi timing fields dung');

-- ============ T2: activate lai → idempotent ================================
select pg_temp.m1a_assert(
  (select activated = false and already_active = true
   from public.activate_recovery_backup(
     '63000000-0000-4000-8000-000000000001',
     '64000000-0000-4000-8000-0000000000a1')),
  'retry activation idempotent: activated=false already_active=true');

-- ============ T3: row khong ton tai / cua user khac → no_backup ============
select pg_temp.m1a_expect_error(
  $q$select public.activate_recovery_backup(
    '63000000-0000-4000-8000-000000000001',
    '64000000-0000-4000-8000-0000000000ff')$q$,
  'no_backup', 'backup id khong ton tai bi tu choi');
select pg_temp.m1a_expect_error(
  $q$select public.activate_recovery_backup(
    '63000000-0000-4000-8000-000000000002',
    '64000000-0000-4000-8000-0000000000a1')$q$,
  'no_backup', 'backup cua user khac khong activate duoc (khong leak oracle)');

-- ============ T4: expired pending → backup_expired =========================
select pg_temp.m1a_insert_backup(
  '64000000-0000-4000-8000-0000000000b1',
  '63000000-0000-4000-8000-000000000001', 'passphrase', null, null,
  now() - interval '1 hour');
select pg_temp.m1a_expect_error(
  $q$select public.activate_recovery_backup(
    '63000000-0000-4000-8000-000000000001',
    '64000000-0000-4000-8000-0000000000b1')$q$,
  'backup_expired', 'expired pending row khong activate duoc');

-- ============ T5: replacement chain — activate moi xoa row cu ==============
-- Row cu active truoc (dao tao bang insert pending + activate).
select pg_temp.m1a_insert_backup(
  '64000000-0000-4000-8000-0000000000c1',
  '63000000-0000-4000-8000-000000000001', 'webauthn_prf', '\xaa0101'::bytea, null);
select activated from public.activate_recovery_backup(
  '63000000-0000-4000-8000-000000000001',
  '64000000-0000-4000-8000-0000000000c1');
-- Row moi thay the row cu.
select pg_temp.m1a_insert_backup(
  '64000000-0000-4000-8000-0000000000c2',
  '63000000-0000-4000-8000-000000000001', 'webauthn_prf', '\xaa0101'::bytea,
  '64000000-0000-4000-8000-0000000000c1');
select pg_temp.m1a_assert(
  (select activated = true and replaced_deleted = 1
   from public.activate_recovery_backup(
     '63000000-0000-4000-8000-000000000001',
     '64000000-0000-4000-8000-0000000000c2')),
  'activate replacement xoa row bi thay the, dem dung 1');
select pg_temp.m1a_assert(
  (select not exists (select 1 from public.recovery_backups
     where id='64000000-0000-4000-8000-0000000000c1')
   and exists (select 1 from public.recovery_backups
     where id='64000000-0000-4000-8000-0000000000c2')),
  'row cu bi hard-delete, row moi con nguyen');

-- ============ T6: cross-user chain khong xoa row nguoi khac ================
select pg_temp.m1a_insert_backup(
  '64000000-0000-4000-8000-0000000000d1',
  '63000000-0000-4000-8000-000000000002', 'passphrase', null, null);
-- user1 tao row voi replaces_backup_id tro sang row cua user2 (bcc caller).
select pg_temp.m1a_insert_backup(
  '64000000-0000-4000-8000-0000000000d2',
  '63000000-0000-4000-8000-000000000001', 'passphrase', null,
  '64000000-0000-4000-8000-0000000000d1');
select pg_temp.m1a_assert(
  (select activated = true and replaced_deleted = 0
   from public.activate_recovery_backup(
     '63000000-0000-4000-8000-000000000001',
     '64000000-0000-4000-8000-0000000000d2')),
  'cross-user chain: replaced_deleted = 0');
select pg_temp.m1a_assert(
  (select exists (select 1 from public.recovery_backups
    where id='64000000-0000-4000-8000-0000000000d1')),
  'row cua user2 khong bi xoa qua chain cross-user');

-- ============ T7: expired pending cleanup khi activate =====================
-- user2 co 2 expired pending rows + 1 row pending con han.
select pg_temp.m1a_insert_backup(
  '64000000-0000-4000-8000-0000000000e1',
  '63000000-0000-4000-8000-000000000002', 'passphrase', null, null,
  now() - interval '2 hours');
select pg_temp.m1a_insert_backup(
  '64000000-0000-4000-8000-0000000000e2',
  '63000000-0000-4000-8000-000000000002', 'passphrase', null, null,
  now() - interval '3 hours');
select pg_temp.m1a_insert_backup(
  '64000000-0000-4000-8000-0000000000e3',
  '63000000-0000-4000-8000-000000000002', 'webauthn_prf', '\xbb0202'::bytea, null);
select pg_temp.m1a_assert(
  (select activated = true and expired_deleted = 2
   from public.activate_recovery_backup(
     '63000000-0000-4000-8000-000000000002',
     '64000000-0000-4000-8000-0000000000e3')),
  'activation cleanup 2 expired pending rows');
select pg_temp.m1a_assert(
  (select not exists (select 1 from public.recovery_backups
     where id in ('64000000-0000-4000-8000-0000000000e1','64000000-0000-4000-8000-0000000000e2'))
   and exists (select 1 from public.recovery_backups
     where id='64000000-0000-4000-8000-0000000000e3')),
  'expired rows bi xoa, row active con nguyen');

-- ============ T8: cleanup cua user1 khong anh huong user khac ==============
select pg_temp.m1a_assert(
  (select exists (select 1 from public.recovery_backups
    where id='64000000-0000-4000-8000-0000000000d1')),
  'expired cleanup scoped theo user (row user2 van con)');

-- ============ grants regression ============================================
select pg_temp.m1a_assert(
  has_function_privilege('service_role','public.activate_recovery_backup(uuid,uuid)','EXECUTE')
  and not has_function_privilege('authenticated','public.activate_recovery_backup(uuid,uuid)','EXECUTE')
  and not has_function_privilege('anon','public.activate_recovery_backup(uuid,uuid)','EXECUTE'),
  'activate_recovery_backup service-role only');

rollback;
