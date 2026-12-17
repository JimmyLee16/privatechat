-- W1-C QA — chạy thủ công trên LOCAL/STAGING sau khi apply 0048.
-- KHÔNG chạy trên production. Không cần secret; mọi fixture rollback toàn bộ.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/w1c-call.sql
-- Kết quả mong đợi: mọi NOTICE đều "PASS", không "W1C ASSERT FAILED".
-- TS/RTC/device matrix không giả lập trong SQL: tsc/eslint + T1–T10 trên thiết bị.

\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.w1c_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then
    raise exception 'W1C ASSERT FAILED: %', p_label;
  end if;
  raise notice 'PASS: %', p_label;
end $$;

create or replace function pg_temp.w1c_expect_error(
  p_sql text, p_code text, p_label text
) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'không có lỗi';
  exception when others then
    if position(p_code in sqlerrm) = 0 then
      raise exception 'W1C ASSERT FAILED: % — mong %, nhận: %',
        p_label, p_code, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, p_code;
  end;
end $$;

-- A=...001, B=...002, OUT=...003, DAD=...004.
-- handle_new_user tạo profiles từ raw_user_meta_data như QA W1-A.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_user_meta_data
)
select
  v.uid,
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated',
  'w1c-' || v.username || '@example.invalid', '',
  now(), now(), now(), jsonb_build_object('username', v.username)
from (values
  ('48000000-0000-4000-8000-000000000001'::uuid, 'w1c_child_a'),
  ('48000000-0000-4000-8000-000000000002'::uuid, 'w1c_child_b'),
  ('48000000-0000-4000-8000-000000000003'::uuid, 'w1c_outside'),
  ('48000000-0000-4000-8000-000000000004'::uuid, 'w1c_dad')
) as v(uid, username);

update public.profiles set parent_verified = true
 where id = '48000000-0000-4000-8000-000000000004';

insert into public.families (id, created_by, invite_code, invite_expires_at)
values (
  '48000000-0000-4000-8000-000000000101',
  '48000000-0000-4000-8000-000000000004',
  '48000001', now() + interval '1 hour'
);

insert into public.family_members (family_id, user_id, role, parent_title)
values
  ('48000000-0000-4000-8000-000000000101',
   '48000000-0000-4000-8000-000000000004', 'dad', 'dad'),
  ('48000000-0000-4000-8000-000000000101',
   '48000000-0000-4000-8000-000000000001', 'child', null),
  ('48000000-0000-4000-8000-000000000101',
   '48000000-0000-4000-8000-000000000002', 'child', null);

insert into public.child_controls (child_id, calls_enabled)
values
  ('48000000-0000-4000-8000-000000000001', true),
  ('48000000-0000-4000-8000-000000000002', true);

-- Approved DM A↔B, pending DM A↔B (đủ 2 members để test riêng pending), group.
insert into public.conversations (id, type, dm_key, created_by, approval_pending)
values
  ('48000000-0000-4000-8000-000000000201', 'dm',
   'w1c-approved-a-b', '48000000-0000-4000-8000-000000000001', false),
  ('48000000-0000-4000-8000-000000000202', 'dm',
   'w1c-pending-a-b', '48000000-0000-4000-8000-000000000001', true),
  ('48000000-0000-4000-8000-000000000203', 'group', null,
   '48000000-0000-4000-8000-000000000001', false);

insert into public.conversation_members (conversation_id, user_id, role)
values
  ('48000000-0000-4000-8000-000000000201',
   '48000000-0000-4000-8000-000000000001', 'admin'),
  ('48000000-0000-4000-8000-000000000201',
   '48000000-0000-4000-8000-000000000002', 'member'),
  ('48000000-0000-4000-8000-000000000202',
   '48000000-0000-4000-8000-000000000001', 'admin'),
  ('48000000-0000-4000-8000-000000000202',
   '48000000-0000-4000-8000-000000000002', 'member'),
  ('48000000-0000-4000-8000-000000000203',
   '48000000-0000-4000-8000-000000000001', 'admin'),
  ('48000000-0000-4000-8000-000000000203',
   '48000000-0000-4000-8000-000000000002', 'member'),
  ('48000000-0000-4000-8000-000000000203',
   '48000000-0000-4000-8000-000000000003', 'member');

-- Legacy fixture để kiểm callsig cũng chặn khi conv chuyển pending sau insert.
insert into public.call_logs (
  id, conversation_id, caller_id, callee_id, media, status
) values (
  '48000000-0000-4000-8000-000000000402',
  '48000000-0000-4000-8000-000000000202',
  '48000000-0000-4000-8000-000000000001',
  '48000000-0000-4000-8000-000000000002',
  'audio', 'ringing'
);

-- 1) SEC-06: pending DM không tạo được call log dù đủ 2 members.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select pg_temp.w1c_expect_error(
  $$insert into public.call_logs (conversation_id, caller_id, callee_id, media, status)
    values ('48000000-0000-4000-8000-000000000202',
            '48000000-0000-4000-8000-000000000001',
            '48000000-0000-4000-8000-000000000002', 'audio', 'ringing')$$,
  'row-level security', 'SEC-06: pending DM bị cl_insert chặn');
reset role;

-- 2) Callee phải là peer trong DM; ngoài DM/group/self/spoof đều deny.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select pg_temp.w1c_expect_error(
  $$insert into public.call_logs (conversation_id, caller_id, callee_id, media, status)
    values ('48000000-0000-4000-8000-000000000201',
            '48000000-0000-4000-8000-000000000001',
            '48000000-0000-4000-8000-000000000003', 'audio', 'ringing')$$,
  'row-level security', 'Callee ngoài DM bị chặn');
select pg_temp.w1c_expect_error(
  $$insert into public.call_logs (conversation_id, caller_id, callee_id, media, status)
    values ('48000000-0000-4000-8000-000000000203',
            '48000000-0000-4000-8000-000000000001',
            '48000000-0000-4000-8000-000000000002', 'audio', 'ringing')$$,
  'row-level security', 'Group không được suy thành DM 2 người');
select pg_temp.w1c_expect_error(
  $$insert into public.call_logs (conversation_id, caller_id, callee_id, media, status)
    values ('48000000-0000-4000-8000-000000000201',
            '48000000-0000-4000-8000-000000000001',
            '48000000-0000-4000-8000-000000000001', 'audio', 'ringing')$$,
  'row-level security', 'Self-call bị chặn');
select pg_temp.w1c_expect_error(
  $$insert into public.call_logs (conversation_id, caller_id, callee_id, media, status)
    values ('48000000-0000-4000-8000-000000000201',
            '48000000-0000-4000-8000-000000000002',
            '48000000-0000-4000-8000-000000000001', 'audio', 'ringing')$$,
  'row-level security', 'Không spoof caller_id');
select pg_temp.w1c_expect_error(
  $$insert into public.call_logs (conversation_id, caller_id, callee_id, media, status)
    values ('48000000-0000-4000-8000-000000000201',
            '48000000-0000-4000-8000-000000000001',
            '48000000-0000-4000-8000-000000000002', 'audio', 'answered')$$,
  'row-level security', 'Initial status khác ringing bị chặn');
reset role;

-- 3) calls_allowed ràng cả caller lẫn callee; hợp lệ vẫn insert được.
update public.child_controls set calls_enabled = false
 where child_id = '48000000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select pg_temp.w1c_expect_error(
  $$insert into public.call_logs (conversation_id, caller_id, callee_id, media, status)
    values ('48000000-0000-4000-8000-000000000201',
            '48000000-0000-4000-8000-000000000001',
            '48000000-0000-4000-8000-000000000002', 'audio', 'ringing')$$,
  'row-level security', 'calls_enabled=false của caller bị chặn');
reset role;

update public.child_controls set calls_enabled = true
 where child_id = '48000000-0000-4000-8000-000000000001';
update public.child_controls set calls_enabled = false
 where child_id = '48000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select pg_temp.w1c_expect_error(
  $$insert into public.call_logs (conversation_id, caller_id, callee_id, media, status)
    values ('48000000-0000-4000-8000-000000000201',
            '48000000-0000-4000-8000-000000000001',
            '48000000-0000-4000-8000-000000000002', 'audio', 'ringing')$$,
  'row-level security', 'calls_enabled=false của callee bị chặn');
reset role;

update public.child_controls set calls_enabled = true
 where child_id = '48000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
insert into public.call_logs (
  id, conversation_id, caller_id, callee_id, media, status
) values (
  '48000000-0000-4000-8000-000000000401',
  '48000000-0000-4000-8000-000000000201',
  '48000000-0000-4000-8000-000000000001',
  '48000000-0000-4000-8000-000000000002', 'audio', 'ringing'
);
reset role;
select pg_temp.w1c_assert(
  exists (select 1 from public.call_logs
          where id = '48000000-0000-4000-8000-000000000401'
            and status = 'ringing'),
  'DM 2 người hết pending + calls_allowed insert ringing thành công');

-- 4) Parent đọc metadata được nhưng KHÔNG join/send callsig.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"48000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select pg_temp.w1c_assert(
  exists (select 1 from public.call_logs
          where id = '48000000-0000-4000-8000-000000000401'),
  'Parent-monitor vẫn đọc call_logs metadata của con');
select set_config('realtime.topic',
  'callsig:48000000-0000-4000-8000-000000000401', true);
select pg_temp.w1c_expect_error(
  $$insert into realtime.messages (topic, extension, event, payload, private)
    values ('callsig:48000000-0000-4000-8000-000000000401',
            'broadcast', 'call.answer', '{}'::jsonb, true)$$,
  'row-level security', 'Parent-monitor không insert callsig');
reset role;

-- 5) Participant hợp lệ gửi được; pending và callee disabled đều fail-closed.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"48000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select set_config('realtime.topic',
  'callsig:48000000-0000-4000-8000-000000000401', true);
insert into realtime.messages (topic, extension, event, payload, private)
values (
  'callsig:48000000-0000-4000-8000-000000000401',
  'broadcast', 'call.offer', '{"fixture":"opaque"}'::jsonb, true
);
select set_config('realtime.topic',
  'callsig:48000000-0000-4000-8000-000000000402', true);
select pg_temp.w1c_expect_error(
  $$insert into realtime.messages (topic, extension, event, payload, private)
    values ('callsig:48000000-0000-4000-8000-000000000402',
            'broadcast', 'call.answer', '{}'::jsonb, true)$$,
  'row-level security', 'Participant cũng bị chặn khi conv pending');
reset role;

update public.child_controls set calls_enabled = false
 where child_id = '48000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"48000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select set_config('realtime.topic',
  'callsig:48000000-0000-4000-8000-000000000401', true);
select pg_temp.w1c_expect_error(
  $$insert into realtime.messages (topic, extension, event, payload, private)
    values ('callsig:48000000-0000-4000-8000-000000000401',
            'broadcast', 'call.answer', '{}'::jsonb, true)$$,
  'row-level security', 'Callee disabled không answer qua callsig');
reset role;

update public.child_controls set calls_enabled = true
 where child_id = '48000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"48000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select set_config('realtime.topic',
  'callsig:48000000-0000-4000-8000-000000000401', true);
insert into realtime.messages (topic, extension, event, payload, private)
values (
  'callsig:48000000-0000-4000-8000-000000000401',
  'broadcast', 'call.answer', '{"fixture":"opaque"}'::jsonb, true
);
reset role;

-- Sau khi participant đã ghi 2 signal, parent vẫn không đọc được chúng.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"48000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select set_config('realtime.topic',
  'callsig:48000000-0000-4000-8000-000000000401', true);
select pg_temp.w1c_assert(
  not exists (select 1 from realtime.messages
              where topic = 'callsig:48000000-0000-4000-8000-000000000401'),
  'Parent-monitor không select signaling');
reset role;

-- 6) Static guard: policy callsig không được chứa parent-monitor suy rộng.
select pg_temp.w1c_assert(
  (select qual !~* 'is_parent_of_member' from pg_policies
   where schemaname = 'realtime' and policyname = 'realtime_callsig_select')
  and
  (select with_check !~* 'is_parent_of_member' from pg_policies
   where schemaname = 'realtime' and policyname = 'realtime_callsig_insert'),
  'Callsig policies không suy parent-monitor thành participant');

raise notice 'W1C SQL fixture complete — rollback toàn bộ';
rollback;
