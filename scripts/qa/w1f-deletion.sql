-- W1-F QA — LOCAL/STAGING ONLY sau khi apply 0050; TUYỆT ĐỐI không chạy production.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/w1f-deletion.sql
-- Mọi fixture rollback. SQL kiểm state machine/RLS/trigger, KHÔNG giả lập xoá S3:
-- các bước finish 'done' dưới đây chỉ hợp lệ khi tương ứng với Storage list thật rỗng.
-- E2E bắt buộc thêm: đặt fault ở list/remove/deleteUser/signOut, gọi route, rồi kiểm
-- account_deletion_jobs.error + resume_token để resume; xem ma trận cuối file.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.w1f_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'W1F ASSERT FAILED: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;
create or replace function pg_temp.w1f_expect_error(
  p_sql text, p_code text, p_label text
) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'không có lỗi';
  exception when others then
    if position(p_code in sqlerrm) = 0 then
      raise exception 'W1F ASSERT FAILED: % — mong %, nhận: %', p_label, p_code, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, p_code;
  end;
end $$;

-- A xoá account; B là peer còn lại. Shared=S1, orphan conv=S2.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_user_meta_data
)
select v.uid, '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'w1f-' || v.username || '@example.invalid', '',
  now(), now(), now(), jsonb_build_object('username', v.username)
from (values
  ('50000000-0000-4000-8000-000000000001'::uuid, 'w1f_a'),
  ('50000000-0000-4000-8000-000000000002'::uuid, 'w1f_b')
) as v(uid, username);

insert into public.conversations (id, type, created_by, disappearing_after) values
  ('50000000-0000-4000-8000-000000000101', 'dm',
   '50000000-0000-4000-8000-000000000001', interval '24 hours'),
  ('50000000-0000-4000-8000-000000000102', 'group',
   '50000000-0000-4000-8000-000000000001', null);
insert into public.conversation_members (conversation_id, user_id) values
  ('50000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-000000000001'),
  ('50000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-000000000002');

-- Offline outbox 2 ngày được giữ created_at; expires_at giả 100 năm bị server override.
insert into public.messages
  (id, conversation_id, sender_id, ciphertext, iv, key_version, created_at, expires_at)
values
  ('50000000-0000-4000-8000-000000000201',
   '50000000-0000-4000-8000-000000000101',
   '50000000-0000-4000-8000-000000000001', '\x01', '\x02', 1,
   now() - interval '2 days', now() + interval '100 years'),
  ('50000000-0000-4000-8000-000000000202',
   '50000000-0000-4000-8000-000000000101',
   '50000000-0000-4000-8000-000000000002', '\x01', '\x02', 1, now(), null),
  -- Message của B trong orphan conv do A tạo: cascade phải tạo final storage job.
  ('50000000-0000-4000-8000-000000000203',
   '50000000-0000-4000-8000-000000000102',
   '50000000-0000-4000-8000-000000000002', '\x01', '\x02', 1, now(), null);

select pg_temp.w1f_assert(
  (select created_at between now() - interval '2 days 1 minute'
     and now() - interval '2 days' + interval '1 minute'
   from public.messages where id = '50000000-0000-4000-8000-000000000201'),
  'offline created_at được giữ trong bound 7 ngày');
select pg_temp.w1f_assert(
  (select expires_at between now() + interval '23 hours' and now() + interval '25 hours'
   from public.messages where id = '50000000-0000-4000-8000-000000000201'),
  'expires_at do server tính, bỏ qua giá trị client');

select pg_temp.w1f_expect_error($q$
  insert into public.messages
    (conversation_id,sender_id,ciphertext,iv,key_version,created_at)
  values ('50000000-0000-4000-8000-000000000101',
    '50000000-0000-4000-8000-000000000001','\x01','\x02',1,now()-interval '8 days')
$q$, 'created_at_out_of_bounds', 'outbox quá 7 ngày bị reject');
select pg_temp.w1f_expect_error($q$
  insert into public.messages
    (conversation_id,sender_id,ciphertext,iv,key_version,created_at)
  values ('50000000-0000-4000-8000-000000000101',
    '50000000-0000-4000-8000-000000000001','\x01','\x02',1,now()+interval '10 minutes')
$q$, 'created_at_out_of_bounds', 'created_at tương lai quá 5 phút bị reject');

select pg_temp.w1f_assert(
  not has_table_privilege('authenticated','public.account_deletion_jobs','SELECT')
  and not has_table_privilege('anon','public.storage_cleanup_jobs','SELECT')
  and has_table_privilege('service_role','public.account_deletion_jobs','SELECT'),
  'job tables chỉ service_role');

-- Create + one-time token guard.
create temp table w1f_context(job_id uuid) on commit drop;
do $$
declare v_job public.account_deletion_jobs%rowtype;
begin
  select * into v_job from public.pc_request_account_deletion(
    '50000000-0000-4000-8000-000000000001', repeat('a',64));
  insert into w1f_context values (v_job.id);
  perform pg_temp.w1f_assert(v_job.status='pending' and v_job.step='revoke_sessions',
    'create job ở revoke_sessions');
end $$;

-- Access JWT chưa expiry vẫn không thể insert sau khi có active deletion job.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object(
  'sub','50000000-0000-4000-8000-000000000001','role','authenticated')::text, true);
select pg_temp.w1f_expect_error($q$
  insert into public.messages (conversation_id,sender_id,ciphertext,iv,key_version)
  values ('50000000-0000-4000-8000-000000000101',
    '50000000-0000-4000-8000-000000000001','\x01','\x02',1)
$q$, 'row-level security', 'restrictive policy chặn writes trong lúc deleting');
reset role;

do $$
declare
  v_job public.account_deletion_jobs%rowtype;
  v_storage public.storage_cleanup_jobs%rowtype;
  v_planned integer;
  v_open integer;
begin
  select j.* into v_job from public.account_deletion_jobs j
    join w1f_context c on c.job_id=j.id;

select pg_temp.w1f_expect_error(
  'select public.pc_claim_account_deletion(''' || v_job.id::text || ''',repeat(''b'',64),''worker-x'')',
  'invalid_resume_token', 'sai resume token không claim được');
select * into v_job from public.pc_claim_account_deletion(
  v_job.id, repeat('a',64), 'worker-a');
select pg_temp.w1f_expect_error(
  'select public.pc_claim_account_deletion(''' || v_job.id::text || ''',repeat(''a'',64),''worker-b'')',
  'job_locked', 'claim song song bị lease chặn');

-- FAULT revoke: ghi step/error, không nhảy bước và không chạy destructive work.
select * into v_job from public.pc_fail_account_deletion(v_job.id,'worker-a','fault: revoke');
select pg_temp.w1f_assert(v_job.status='failed' and v_job.step='revoke_sessions'
  and v_job.error like '%fault: revoke%', 'revoke fault được durable ghi lại');
update public.account_deletion_jobs set next_retry_at=now()-interval '1 second' where id=v_job.id;
select * into v_job from public.pc_claim_account_deletion(v_job.id,repeat('a',64),'worker-a');
-- Crash giả lập: lease hết hạn cho worker khác resume, không có split-brain claim.
update public.account_deletion_jobs set lease_expires_at=now()-interval '1 second' where id=v_job.id;
select * into v_job from public.pc_claim_account_deletion(v_job.id,repeat('a',64),'worker-b');
select pg_temp.w1f_assert(v_job.lease_owner='worker-b','stale lease được worker khác resume');
select * into v_job from public.pc_advance_account_deletion(v_job.id,'worker-b','revoke_sessions');
select pg_temp.w1f_assert(v_job.step='storage','revoke xong mới tới Storage');

-- Plan tối đa 100 rows; ở fixture chỉ A1 + avatar.
select * into v_job from public.pc_claim_account_deletion(v_job.id,repeat('a',64),'worker-b');
select public.pc_plan_account_storage(v_job.id,'worker-b',100) into v_planned;
select pg_temp.w1f_assert(v_planned=1,'storage plan đúng message của A');
select * into v_job from public.pc_defer_account_deletion(v_job.id,'worker-b',0);
select pg_temp.w1f_assert(v_job.storage_plan_done and
  (select count(*) from public.storage_cleanup_jobs where account_job_id=v_job.id)=2,
  'plan tạo message prefix + avatar prefix');

select * into v_job from public.pc_claim_account_deletion(v_job.id,repeat('a',64),'worker-b');
select * into v_storage from public.pc_claim_next_storage_cleanup('worker-s',v_job.id);
-- FAULT list/remove: job giữ prefix, ghi error/attempts, retry không đánh dấu done.
select * into v_storage from public.pc_finish_storage_cleanup(
  v_storage.id,'worker-s','failed','fault: storage list');
select pg_temp.w1f_assert(v_storage.status='failed' and v_storage.attempts=1
  and v_storage.error like '%fault: storage%', 'Storage fault ghi attempts/error');
update public.storage_cleanup_jobs set next_retry_at=now()-interval '1 second' where id=v_storage.id;
select * into v_storage from public.pc_claim_next_storage_cleanup('worker-s',v_job.id);
select * into v_storage from public.pc_finish_storage_cleanup(v_storage.id,'worker-s','retry');
select pg_temp.w1f_assert(v_storage.status='pending','remove xong vẫn pending chờ list rỗng');
update public.storage_cleanup_jobs set next_retry_at=now()-interval '1 second' where id=v_storage.id;
select * into v_storage from public.pc_claim_next_storage_cleanup('worker-s',v_job.id);
select * into v_storage from public.pc_finish_storage_cleanup(v_storage.id,'worker-s','done');
select pg_temp.w1f_assert(v_storage.status='done','chỉ list rỗng mới được done (worker contract)');

-- Prefix còn lại (A1): giả lập list rỗng sau Storage API remove thật.
select * into v_storage from public.pc_claim_next_storage_cleanup('worker-s',v_job.id);
select * into v_storage from public.pc_finish_storage_cleanup(v_storage.id,'worker-s','done');
select public.pc_account_storage_open_count(v_job.id,'worker-b') into v_open;
select pg_temp.w1f_assert(v_open=0,'không còn Storage job trước DB cleanup');
select * into v_job from public.pc_advance_account_deletion(v_job.id,'worker-b','storage');

-- FAULT database trước RPC thật: resume phải còn nguyên step database.
select * into v_job from public.pc_claim_account_deletion(v_job.id,repeat('a',64),'worker-b');
select * into v_job from public.pc_fail_account_deletion(v_job.id,'worker-b','fault: database');
select pg_temp.w1f_assert(v_job.step='database' and v_job.status='failed',
  'database fault không giả chuyển step');
update public.account_deletion_jobs set next_retry_at=now()-interval '1 second' where id=v_job.id;
select * into v_job from public.pc_claim_account_deletion(v_job.id,repeat('a',64),'worker-b');
select * into v_job from public.pc_account_delete_public_data(v_job.id,'worker-b');
select pg_temp.w1f_assert(v_job.step='storage_verify','DB cleanup + transition cùng transaction');
select pg_temp.w1f_assert(
  not exists(select 1 from public.messages where sender_id='50000000-0000-4000-8000-000000000001')
  and exists(select 1 from public.messages where id='50000000-0000-4000-8000-000000000202')
  and not exists(select 1 from public.conversations where id='50000000-0000-4000-8000-000000000102')
  and (select created_by is null from public.conversations where id='50000000-0000-4000-8000-000000000101'),
  'shared history của B giữ, orphan conv xoá, created_by detach');
select pg_temp.w1f_assert(
  (select count(*) from public.storage_cleanup_jobs
   where account_job_id=v_job.id and status<>'done')=3
  and exists (select 1 from public.storage_cleanup_jobs
    where account_job_id=v_job.id
      and message_id='50000000-0000-4000-8000-000000000203'),
  'cascade B2 + requeue avatar/A1 tạo đúng 3 verify jobs');

-- Drain cả 3 jobs; mỗi claim/remove/list-rỗng một lần. Chỉ khi open_count=0
-- mới được advance delete_user, không chọn riêng B2 bỏ sót prefix khác.
select * into v_job from public.pc_claim_account_deletion(v_job.id,repeat('a',64),'worker-b');
for i in 1..3 loop
  select * into v_storage from public.pc_claim_next_storage_cleanup('worker-s',v_job.id);
  select * into v_storage from public.pc_finish_storage_cleanup(v_storage.id,'worker-s','done');
end loop;
select pg_temp.w1f_assert(
  public.pc_account_storage_open_count(v_job.id,'worker-b')=0,
  'drain avatar + A1 + B2 xong mới hết Storage jobs');
select * into v_job from public.pc_advance_account_deletion(v_job.id,'worker-b','storage_verify');

-- FAULT deleteUser: auth user vẫn là API boundary; SQL chỉ test transition sau success.
select * into v_job from public.pc_claim_account_deletion(v_job.id,repeat('a',64),'worker-b');
select * into v_job from public.pc_fail_account_deletion(v_job.id,'worker-b','fault: deleteUser');
select pg_temp.w1f_assert(v_job.step='delete_user' and v_job.status='failed',
  'deleteUser fault giữ job retry, không done giả');
update public.account_deletion_jobs set next_retry_at=now()-interval '1 second' where id=v_job.id;
select * into v_job from public.pc_claim_account_deletion(v_job.id,repeat('a',64),'worker-b');
select * into v_job from public.pc_advance_account_deletion(v_job.id,'worker-b','delete_user');
select pg_temp.w1f_assert(v_job.status='done' and v_job.step='done','success cuối mới mark done');
select * into v_job from public.pc_claim_account_deletion(v_job.id,repeat('a',64),'worker-idempotent');
select pg_temp.w1f_assert(v_job.status='done','re-run sau done là idempotent no-op');

-- Expired/retention hard-delete B1 → orphan Storage job không gắn account.
-- Reset GUC để mô phỏng retention chạy trong transaction ĐỘC LẬP với account deletion.
select set_config('app.account_deletion_job', '', true);
delete from public.messages where id='50000000-0000-4000-8000-000000000202';
select pg_temp.w1f_assert(exists(select 1 from public.storage_cleanup_jobs
  where message_id='50000000-0000-4000-8000-000000000202'
    and account_job_id is null and status='pending'),
  'disappearing/retention enqueue Storage API job');
end $$;

-- storage_verify phải requeue cả prefix đã done để rescan avatar/object đến
-- muộn, không chỉ đếm job non-done hiện có.
do $$
declare
  v_requeue uuid := '50000000-0000-4000-8000-000000000901';
begin
  insert into public.account_deletion_jobs (
    id, uid, status, step, resume_token_hash, lease_owner, lease_expires_at)
  values (
    v_requeue,
    '50000000-0000-4000-8000-000000000902',
    'deleting', 'database', repeat('r', 64),
    'worker-r', now() + interval '1 minute');
  insert into public.storage_cleanup_jobs (account_job_id, prefix, status)
  values (v_requeue, 'avatars/test/', 'done');
  select public.pc_account_delete_public_data(v_requeue, 'worker-r');
  select public.pc_claim_account_deletion(v_requeue, repeat('r', 64), 'worker-r');
  select pg_temp.w1f_assert(
    public.pc_account_storage_open_count(v_requeue, 'worker-r') = 1
    and exists (select 1 from public.storage_cleanup_jobs
      where account_job_id = v_requeue and status = 'pending'),
    'database→storage_verify requeue đúng một lần để rescan object đến muộn');
  update public.storage_cleanup_jobs set status = 'done'
   where account_job_id = v_requeue;
  -- Dùng tiếp lease worker-r từ claim đầu; claim lại lúc này phải job_locked.
  select pg_temp.w1f_assert(
    public.pc_account_storage_open_count(v_requeue, 'worker-r') = 0
    and exists (select 1 from public.storage_cleanup_jobs
      where account_job_id = v_requeue and status = 'done'),
    'open_count thuần không tự requeue gây vòng lặp vô hạn');
end $$;

rollback;

-- ============ API FAULT-INJECTION MATRIX (chạy staging, sau SQL suite) ============
-- F1 signOut: chặn /auth/v1/logout một lần. POST password → job failed/revoke_sessions;
--   DB vẫn có messages; submit lại → global revoke trước mọi Storage/DB delete.
-- F1b signOut thành công nhưng advance RPC lỗi → failed step=storage (không kẹt
--   revoke chờ JWT); coordinator resume storage mà không cần re-auth.
-- F2 Storage.list: fail một lần → storage_cleanup_jobs.failed + account_job.failed;
--   resume token gọi lại → cùng job/prefix, attempts tăng, KHÔNG tạo job mới.
-- F3 Storage.remove: fail sau khi đã xoá một phần → retry list lại từ đầu (không offset),
--   chỉ empty list mới done. Kiểm tra S3/API log: remove xảy ra TRƯỚC deleteUser.
-- F4 Kill request ngay sau DB RPC response: account_deletion_jobs phải là
--   storage_verify (commit+transition atomic); worker resume không xoá mù DB lần nữa.
-- F5 deleteUser timeout: job failed/delete_user; retry Auth 404/user_not_found được
--   coi là idempotent success. Trước đó storage_verify open_count phải bằng 0.
-- F6 Crash giữ lease: KHÔNG chờ promise sau response. Sau 60s, coordinator gọi
--   x-deletion-worker-key → claim stale lease, chạy tiếp đúng step.
-- F7 Disappearing: đặt expires_at quá khứ, chạy retention; DB row mất, object vẫn còn
--   cho tới worker list+remove thành công. KHÔNG kiểm bằng SQL delete storage.objects.
-- F8 Sau cleanup, dùng JWT cũ tạo public game/append move: phải nhận
--   account_deletion_active; nếu write đang bay vẫn tạo FK, deleteUser lỗi phải
--   chuyển job về database để reconcile, không retry delete_user mãi.
-- F9 Đánh dấu avatar prefix done rồi tạo object đến muộn: storage_verify phải
--   requeue + list lại; xoá xong mới được advance delete_user.
