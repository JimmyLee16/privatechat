-- W1-B recovery/WebAuthn QA — CHỈ chạy local/staging sau 0047; KHÔNG production.
-- psql -v ON_ERROR_STOP=1 -f scripts/qa/w1b-recovery.sql
--
-- dblink mặc định dùng 'dbname=<current_database>' (local trust). Nếu cần
-- connection string khác, set custom GUC qa.dblink_conn cho session trước khi
-- chạy; script không in/log connection string. Fixtures dùng UUID prefix 4700…
-- và được dọn ở đầu/cuối. Nếu test abort giữa chừng, chạy lại script sẽ dọn
-- fixtures cũ trước khi seed. dblink extension (nếu được tạo) được giữ lại.

\set ON_ERROR_STOP on

create extension if not exists dblink;

-- Dọn mọi dblink connection còn treo của session này (idempotent).
do $$
declare
  c text;
begin
  foreach c in array coalesce(dblink_get_connections(), array[]::text[]) loop
    perform dblink_disconnect(c);
  end loop;
end
$$;

-- Fixtures từ lần chạy abort trước.
delete from public.families
 where id = '47000000-0000-4000-8000-000000000101'::uuid;
delete from auth.users
 where id in (
   '47000000-0000-4000-8000-000000000001'::uuid,
   '47000000-0000-4000-8000-000000000002'::uuid,
   '47000000-0000-4000-8000-000000000003'::uuid,
   '47000000-0000-4000-8000-000000000004'::uuid,
   '47000000-0000-4000-8000-000000000005'::uuid,
   '47000000-0000-4000-8000-000000000006'::uuid
 );

-- Assertions có prefix QA_FAIL để không nuốt chính lỗi assertion.
create or replace function pg_temp.qa_ok(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if not coalesce(p_condition, false) then
    raise exception 'QA_FAIL: %', p_label;
  end if;
  raise notice 'PASS: %', p_label;
end
$$;

create or replace function pg_temp.qa_error(
  p_sql text,
  p_expected text,
  p_label text
)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'QA_FAIL: % — expected error %', p_label, p_expected;
exception when others then
  if sqlerrm like 'QA_FAIL:%' then
    raise;
  end if;
  if position(p_expected in sqlerrm) = 0 then
    raise exception 'QA_FAIL: % — expected %, got %',
      p_label, p_expected, sqlerrm;
  end if;
  raise notice 'PASS: % (%)', p_label, sqlerrm;
end
$$;

-- Seed auth users; handle_new_user tạo profiles qua trigger.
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
  ('47000000-0000-4000-8000-000000000001'::uuid,
   'w1b_parent@example.invalid', 'w1b_parent'),
  ('47000000-0000-4000-8000-000000000002'::uuid,
   'w1b_child@example.invalid', 'w1b_child'),
  ('47000000-0000-4000-8000-000000000003'::uuid,
   'w1b_unlinked@example.invalid', 'w1b_unlinked'),
  ('47000000-0000-4000-8000-000000000004'::uuid,
   'w1b_race@example.invalid', 'w1b_race'),
  ('47000000-0000-4000-8000-000000000005'::uuid,
   'w1b_delete@example.invalid', 'w1b_delete'),
  ('47000000-0000-4000-8000-000000000006'::uuid,
   'w1b_counter@example.invalid', 'w1b_counter')
) as u(id, email, username);

insert into public.families (id, created_by)
values (
  '47000000-0000-4000-8000-000000000101'::uuid,
  '47000000-0000-4000-8000-000000000001'::uuid
);
insert into public.family_members (family_id, user_id, role) values
  ('47000000-0000-4000-8000-000000000101',
   '47000000-0000-4000-8000-000000000001', 'dad'),
  ('47000000-0000-4000-8000-000000000101',
   '47000000-0000-4000-8000-000000000002', 'child');
insert into public.family_recovery_codes (family_id, secret)
values (
  '47000000-0000-4000-8000-000000000101',
  decode(repeat('47', 20), 'hex')
);

-- T1 — parent GET code rồi tự reset bằng recovery_code: DB guard phải reject.
-- Route reset-request cũng reject sớm invalid_recovery_code trước idempotent
-- return; helper này là lớp defense-in-depth ngay trước consume.
select pg_temp.qa_error(
  $$select public.assert_child_recovery_request(
    '47000000-0000-4000-8000-000000000101',
    '47000000-0000-4000-8000-000000000001')$$,
  'recovery_code_child_only',
  'self-TOTP parent reject'
);
select public.assert_child_recovery_request(
  '47000000-0000-4000-8000-000000000101',
  '47000000-0000-4000-8000-000000000002');
select pg_temp.qa_ok(true, 'child TOTP requester allow');

-- T2 — cùng TOTP step dùng hai lần: lần hai và step cũ đều reject.
select pg_temp.qa_ok(
  public.consume_recovery_step(
    '47000000-0000-4000-8000-000000000101', 100),
  'TOTP first consume succeeds'
);
select pg_temp.qa_ok(
  not public.consume_recovery_step(
    '47000000-0000-4000-8000-000000000101', 100),
  'TOTP same-step reuse reject'
);
select pg_temp.qa_ok(
  not public.consume_recovery_step(
    '47000000-0000-4000-8000-000000000101', 99),
  'TOTP older step reject'
);

-- T3 — child pending đã qua cooldown vẫn KHÔNG execute.
insert into public.key_reset_requests (id, user_id, status, ready_at)
values (
  '47000000-0000-4000-8000-000000000201',
  '47000000-0000-4000-8000-000000000002',
  'pending', now() - interval '1 hour');
select pg_temp.qa_error(
  $$select * from public.execute_key_reset(
    '47000000-0000-4000-8000-000000000201',
    '47000000-0000-4000-8000-000000000002')$$,
  'parent_approval_required',
  'child pending qua cooldown reject'
);
select pg_temp.qa_ok(
  (select status = 'pending' from public.key_reset_requests
   where id = '47000000-0000-4000-8000-000000000201'),
  'child request vẫn pending sau reject'
);

-- T4 — parent pending qua cooldown được execute; wipe + completion là atomic.
insert into public.webauthn_credentials (
  user_id, credential_id, public_key, counter)
values (
  '47000000-0000-4000-8000-000000000001', '\x4701', '\x0102', 0);
insert into public.user_key_backups (
  user_id, encrypted_private_key, iv, wrap_method, kdf_salt, credential_id)
values (
  '47000000-0000-4000-8000-000000000001',
  '\x01', '\x0102030405060708090a0b0c', 'webauthn_prf',
  '\x0102030405060708090a0b0c0d0e0f10', '\x4701');
insert into public.key_reset_requests (id, user_id, status, ready_at)
values (
  '47000000-0000-4000-8000-000000000202',
  '47000000-0000-4000-8000-000000000001',
  'pending', now() - interval '1 hour');
select pg_temp.qa_ok(
  (select did_execute and revocation_pending
     from public.execute_key_reset(
       '47000000-0000-4000-8000-000000000202',
       '47000000-0000-4000-8000-000000000001')),
  'parent pending qua cooldown allow'
);
select pg_temp.qa_ok(
  (select status = 'completed' and revocation_pending
     from public.key_reset_requests
    where id = '47000000-0000-4000-8000-000000000202'),
  'reset completed nhưng chưa báo revoked trước Auth signOut'
);
select pg_temp.qa_ok(
  not exists (select 1 from public.webauthn_credentials
              where user_id = '47000000-0000-4000-8000-000000000001')
  and not exists (select 1 from public.user_key_backups
                  where user_id = '47000000-0000-4000-8000-000000000001'),
  'reset wipe credentials + backups'
);
select public.mark_key_reset_sessions_revoked(
  '47000000-0000-4000-8000-000000000202',
  '47000000-0000-4000-8000-000000000001');
select pg_temp.qa_ok(
  (select not did_execute and not revocation_pending
     from public.execute_key_reset(
       '47000000-0000-4000-8000-000000000202',
       '47000000-0000-4000-8000-000000000001')),
  'completed execute retry idempotent sau revoke'
);

-- T5 — unlinked pending qua cooldown cũng được phép.
insert into public.key_reset_requests (id, user_id, status, ready_at)
values (
  '47000000-0000-4000-8000-000000000203',
  '47000000-0000-4000-8000-000000000003',
  'pending', now() - interval '1 hour');
select pg_temp.qa_ok(
  (select did_execute from public.execute_key_reset(
    '47000000-0000-4000-8000-000000000203',
    '47000000-0000-4000-8000-000000000003')),
  'unlinked pending qua cooldown allow'
);

-- Connection string không được log. Có thể override bằng GUC qa.dblink_conn.
select coalesce(
  nullif(current_setting('qa.dblink_conn', true), ''),
  'dbname=' || current_database()
) as qa_conn \gset

-- T6 — race execute: giữ row lock, phát 2 RPC, rồi thả lock cùng lúc.
insert into public.key_reset_requests (id, user_id, status)
values (
  '47000000-0000-4000-8000-000000000204',
  '47000000-0000-4000-8000-000000000004',
  'approved');
select dblink_connect('qa_exec_a', :'qa_conn');
select dblink_connect('qa_exec_b', :'qa_conn');
begin;
select id from public.key_reset_requests
 where id = '47000000-0000-4000-8000-000000000204' for update;
select dblink_send_query('qa_exec_a',
  $$select did_execute, revocation_pending from public.execute_key_reset(
    '47000000-0000-4000-8000-000000000204',
    '47000000-0000-4000-8000-000000000004')$$);
select dblink_send_query('qa_exec_b',
  $$select did_execute, revocation_pending from public.execute_key_reset(
    '47000000-0000-4000-8000-000000000204',
    '47000000-0000-4000-8000-000000000004')$$);
select pg_sleep(0.25);
commit;
create temporary table qa_exec_results (
  conn text, did_execute boolean, revocation_pending boolean);
insert into qa_exec_results
select 'a', r.did_execute::boolean, r.revocation_pending::boolean
  from dblink_get_result('qa_exec_a')
  as r(did_execute text, revocation_pending text);
insert into qa_exec_results
select 'b', r.did_execute::boolean, r.revocation_pending::boolean
  from dblink_get_result('qa_exec_b')
  as r(did_execute text, revocation_pending text);
select pg_temp.qa_ok(
  (select count(*) = 1 from qa_exec_results where did_execute)
  and (select count(*) = 2 from qa_exec_results),
  'race execute chỉ một caller destructive'
);
select dblink_disconnect('qa_exec_a');
select dblink_disconnect('qa_exec_b');

-- T7 — concurrent counter cùng newCounter: đúng một update thắng, không lùi.
insert into public.webauthn_credentials (
  id, user_id, credential_id, public_key, counter)
values (
  '47000000-0000-4000-8000-000000000301',
  '47000000-0000-4000-8000-000000000006', '\x4706', '\x0102', 10);
select dblink_connect('qa_counter_a', :'qa_conn');
select dblink_connect('qa_counter_b', :'qa_conn');
begin;
select id from public.webauthn_credentials
 where id = '47000000-0000-4000-8000-000000000301' for update;
select dblink_send_query('qa_counter_a',
  $$select public.bump_webauthn_counter(
    '47000000-0000-4000-8000-000000000301', 11)$$);
select dblink_send_query('qa_counter_b',
  $$select public.bump_webauthn_counter(
    '47000000-0000-4000-8000-000000000301', 11)$$);
select pg_sleep(0.25);
commit;
create temporary table qa_counter_results (conn text, bumped boolean);
insert into qa_counter_results
select 'a', r.bumped::boolean
  from dblink_get_result('qa_counter_a') as r(bumped text);
insert into qa_counter_results
select 'b', r.bumped::boolean
  from dblink_get_result('qa_counter_b') as r(bumped text);
select pg_temp.qa_ok(
  (select count(*) = 1 from qa_counter_results where bumped)
  and (select count(*) = 2 from qa_counter_results),
  'race counter chỉ một update thắng'
);
select pg_temp.qa_ok(
  not public.bump_webauthn_counter(
    '47000000-0000-4000-8000-000000000301', 10)
  and (select counter = 11 from public.webauthn_credentials
       where id = '47000000-0000-4000-8000-000000000301'),
  'counter cũ reject và giá trị không lùi'
);
select dblink_disconnect('qa_counter_a');
select dblink_disconnect('qa_counter_b');

-- T7b — authenticator không hỗ trợ counter (0→0) vẫn unlock được và chỉ
-- refresh last_used_at; predicate monotonic thật sự chỉ chặn giá trị lùi.
insert into public.webauthn_credentials (
  id, user_id, credential_id, public_key, counter)
values (
  '47000000-0000-4000-8000-000000000302',
  '47000000-0000-4000-8000-000000000006', '\x4707', '\x0102', 0);
select pg_temp.qa_ok(
  public.bump_webauthn_counter(
    '47000000-0000-4000-8000-000000000302', 0)
  and (select counter = 0 and last_used_at is not null
       from public.webauthn_credentials
      where id = '47000000-0000-4000-8000-000000000302'),
  'counter 0→0 được phép cho authenticator không hỗ trợ counter');

-- T8 — concurrent last-channel delete: hai credentials, không passphrase.
-- Advisory lock được main giữ để hai RPC thật sự chờ cùng barrier. Một delete
-- thắng; delete còn lại thấy chỉ còn 1 kênh và phải last_recovery_channel.
insert into public.webauthn_credentials (user_id, credential_id, public_key)
values
  ('47000000-0000-4000-8000-000000000005', '\x4705a', '\x0102'),
  ('47000000-0000-4000-8000-000000000005', '\x4705b', '\x0102');
select dblink_connect('qa_delete_a', :'qa_conn');
select dblink_connect('qa_delete_b', :'qa_conn');
begin;
select pg_advisory_xact_lock(hashtextextended(
  '47000000-0000-4000-8000-000000000005', 470047));
select dblink_send_query('qa_delete_a',
  $$select removed from public.delete_webauthn_credential(
    '47000000-0000-4000-8000-000000000005', '\x4705a')$$);
select dblink_send_query('qa_delete_b',
  $$select removed from public.delete_webauthn_credential(
    '47000000-0000-4000-8000-000000000005', '\x4705b')$$);
select pg_sleep(0.25);
commit;
create temporary table qa_delete_results (
  conn text, outcome text, details text);
do $$
begin
  begin
    insert into qa_delete_results
    select 'a', case when r.removed::boolean then 'removed' else 'not_removed' end,
           r.removed
      from dblink_get_result('qa_delete_a') as r(removed text);
  exception when others then
    insert into qa_delete_results values ('a', 'error', sqlerrm);
  end;
  begin
    insert into qa_delete_results
    select 'b', case when r.removed::boolean then 'removed' else 'not_removed' end,
           r.removed
      from dblink_get_result('qa_delete_b') as r(removed text);
  exception when others then
    insert into qa_delete_results values ('b', 'error', sqlerrm);
  end;
end
$$;
select pg_temp.qa_ok(
  (select count(*) = 1 from qa_delete_results where outcome = 'removed')
  and (select count(*) = 1 from qa_delete_results
       where outcome = 'error' and details like '%last_recovery_channel%'),
  'race last-credential delete: một xoá, một guard reject'
);
select pg_temp.qa_ok(
  (select count(*) = 1 from public.webauthn_credentials
   where user_id = '47000000-0000-4000-8000-000000000005'),
  'last-channel race giữ lại đúng một credential'
);
select dblink_disconnect('qa_delete_a');
select dblink_disconnect('qa_delete_b');

-- Cleanup fixtures. Bảng temp tự drop cuối session.
delete from public.families
 where id = '47000000-0000-4000-8000-000000000101'::uuid;
delete from auth.users
 where id in (
   '47000000-0000-4000-8000-000000000001'::uuid,
   '47000000-0000-4000-8000-000000000002'::uuid,
   '47000000-0000-4000-8000-000000000003'::uuid,
   '47000000-0000-4000-8000-000000000004'::uuid,
   '47000000-0000-4000-8000-000000000005'::uuid,
   '47000000-0000-4000-8000-000000000006'::uuid
 );

do $$ begin
  raise notice 'W1-B QA hoàn tất: toàn bộ assertions đã PASS.';
end $$;
