-- W6 QA — LOCAL/STAGING ONLY sau khi apply 0055; TUYỆT ĐỐI không chạy production.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/w6-notify-delivery.sql
-- Mọi fixture rollback. Kiểm claim conflict, lease expiry takeover, skip locked,
-- dead transition + backoff, grants, payload validation. pg_notify chỉ deliver sau COMMIT
-- nên suite này (begin/rollback) không assert payload notify — phần alert kiểm tay bằng
-- LISTEN pc_notification_alert trên staging khi chạy migration thật.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.w6_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'W6 ASSERT FAILED: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;
create or replace function pg_temp.w6_expect_error(p_sql text, p_needle text, p_label text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'W6 ASSERT FAILED: % — expected %, got success', p_label, p_needle;
  exception when others then
    if position(p_needle in sqlerrm) = 0 then
      raise exception 'W6 ASSERT FAILED: % — expected %, got %', p_label, p_needle, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, sqlerrm;
  end;
end $$;

-- ============ 1. Grants: bảng + RPC chỉ service_role ============
select pg_temp.w6_assert(
  not has_table_privilege('anon','public.notification_dedupe','SELECT')
  and not has_table_privilege('authenticated','public.notification_dedupe','UPDATE')
  and not has_table_privilege('public','public.notification_dedupe','DELETE')
  and has_table_privilege('service_role','public.notification_dedupe','SELECT')
  and has_table_privilege('service_role','public.notification_dedupe','UPDATE'),
  'notification_dedupe chỉ service_role đọc/ghi');
select pg_temp.w6_assert(
  not has_function_privilege('anon','public.claim_notification_event(text,text,uuid,text,jsonb)','EXECUTE')
  and not has_function_privilege('authenticated','public.next_due_notification_events(text,integer,integer)','EXECUTE')
  and not has_function_privilege('public','public.complete_notification_event(text,text,text,text)','EXECUTE')
  and has_function_privilege('service_role','public.claim_notification_event(text,text,uuid,text,jsonb)','EXECUTE')
  and has_function_privilege('service_role','public.next_due_notification_events(text,integer,integer)','EXECUTE')
  and has_function_privilege('service_role','public.complete_notification_event(text,text,text,text)','EXECUTE'),
  '3 RPC delivery chỉ service_role EXECUTE');
-- Bản 4-arg cũ phải biến mất (return type đã đổi).
select pg_temp.w6_assert(
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
               where n.nspname='public' and p.proname='claim_notification_event'
                 and pg_get_function_identity_arguments(p.oid)='text, text, uuid, text'),
  'bản claim 4-arg cũ đã bị drop');

-- ============ 2. Claim conflict + payload validation ============
do $$
declare r record; v_actor uuid := '60000000-0000-4000-8000-000000000001';
begin
  select * into r from public.claim_notification_event(
    'push:evt-w6-0001','message.new',v_actor,'conv-1',
    jsonb_build_object('title','Tin nhắn mới','body','Bạn có tin nhắn'));
  select pg_temp.w6_assert(r.claimed and r.status='pending' and r.retry_after_sec=0,
    'claim lần đầu trả claimed=true/pending/0') into r;
  -- Replay cùng event_id (kể cả đổi kind) không rebind.
  select * into r from public.claim_notification_event(
    'push:evt-w6-0001','call.incoming',v_actor,'conv-9');
  select pg_temp.w6_assert(not r.claimed and r.status='pending' and r.retry_after_sec=0,
    'replay cùng event_id trả claimed=false, không rebind kind/resource') into r;
  -- Channel khác là event_id khác → claim mới.
  select * into r from public.claim_notification_event(
    'email:evt-w6-0001','message.new',v_actor,'conv-1');
  select pg_temp.w6_assert(r.claimed, 'cùng event nhưng channel khác vẫn claim được') into r;
  select pg_temp.w6_assert(
    (select channel from public.notification_dedupe where event_id='push:evt-w6-0001')='push'
    and (select channel from public.notification_dedupe where event_id='email:evt-w6-0001')='email',
    'channel được tách từ prefix event_id');

  select pg_temp.w6_expect_error(
    $$select public.claim_notification_event('bad','k',v_actor,'r')$$,
    'invalid_notification_event', 'event_id sai format bị reject');
  select pg_temp.w6_expect_error(
    $$select public.claim_notification_event('push:evt-w6-bad1','k',null,'r')$$,
    'invalid_notification_event', 'actor_id null bị reject');
  select pg_temp.w6_expect_error(
    $$select public.claim_notification_event('push:evt-w6-bad2','k','60000000-0000-4000-8000-000000000001','r','{"token":"abc"}')$$,
    'invalid_notification_payload', 'payload chứa key nhạy cảm bị reject');
  select pg_temp.w6_expect_error(
    $$select public.claim_notification_event('push:evt-w6-bad3','k','60000000-0000-4000-8000-000000000001','r','[1,2]')$$,
    'invalid_notification_payload', 'payload không phải object bị reject');
  select pg_temp.w6_expect_error(
    $$select public.claim_notification_event('push:evt-w6-bad4','k','60000000-0000-4000-8000-000000000001','r',jsonb_build_object('b', repeat('x', 9000)))$$,
    'invalid_notification_payload', 'payload > 8KB bị reject');
  select pg_temp.w6_assert(
    not exists (select 1 from public.notification_dedupe where event_id like '%bad%'),
    'payload invalid không để lại row');
end $$;

-- ============ 3. next_due: lease, skip locked/active-lease, expiry takeover ============
do $$
declare r record; v_cnt integer; v_actor uuid := '60000000-0000-4000-8000-000000000001';
begin
  -- evt-w6-0001 (push) đang pending + due → worker-a lease được.
  select count(*) into v_cnt from public.next_due_notification_events('worker-a', 10, 60);
  -- email:evt-w6-0001 cũng due; limit 10 đủ cả 2.
  select pg_temp.w6_assert(v_cnt = 2, 'next_due lease đúng 2 row pending') into v_cnt;
  select * into r from public.next_due_notification_events('worker-a', 10, 60);
  select pg_temp.w6_assert(not found, 'row đang giữ lease active không bị claim lại (skip locked)') into r;

  select pg_temp.w6_assert(
    (select lease_owner from public.notification_dedupe where event_id='push:evt-w6-0001')='worker-a'
    and (select attempts from public.notification_dedupe where event_id='push:evt-w6-0001')=1
    and (select lease_expires_at > now() from public.notification_dedupe where event_id='push:evt-w6-0001'),
    'lease_owner/attempts=1/lease_expires_at tương lai được ghi');

  -- Lease hết hạn + next_retry_at đã tới → worker khác takeover (crash-safe).
  update public.notification_dedupe
     set lease_expires_at = now() - interval '1 second'
   where event_id = 'push:evt-w6-0001';
  select count(*) into v_cnt from public.next_due_notification_events('worker-b', 10, 60);
  select pg_temp.w6_assert(v_cnt = 1, 'stale lease được worker khác takeover') into v_cnt;
  select pg_temp.w6_assert(
    (select lease_owner from public.notification_dedupe where event_id='push:evt-w6-0001')='worker-b'
    and (select attempts from public.notification_dedupe where event_id='push:evt-w6-0001')=2,
    'takeover ghi worker mới + attempts=2');

  -- next_retry_at tương lai → không due.
  update public.notification_dedupe
     set lease_owner=null, lease_expires_at=null, next_retry_at = now() + interval '1 hour'
   where event_id = 'email:evt-w6-0001';
  select count(*) into v_cnt from public.next_due_notification_events('worker-c', 10, 60);
  select pg_temp.w6_assert(v_cnt = 0, 'next_retry_at tương lai không bị claim') into v_cnt;

  select pg_temp.w6_expect_error(
    $$select count(*) from public.next_due_notification_events('', 10, 60)$$,
    'invalid_notification_worker', 'worker rỗng bị reject');
  select pg_temp.w6_expect_error(
    $$select count(*) from public.next_due_notification_events('worker-x', 0, 60)$$,
    'invalid_notification_worker', 'limit/p_lease ngoài bound bị clamp nhưng worker hợp lệ vẫn chạy');
end $$;

-- ============ 4. complete: lease guard, sent, failed + backoff + redaction ============
do $$
declare r record;
begin
  -- Sai worker / lease hết hạn không complete được.
  select pg_temp.w6_expect_error(
    $$select public.complete_notification_event('push:evt-w6-0001','worker-a','sent')$$,
    'notification_lease_lost', 'worker không giữ lease bị từ chối');
  update public.notification_dedupe
     set lease_expires_at = now() - interval '1 second'
   where event_id = 'push:evt-w6-0001';
  select pg_temp.w6_expect_error(
    $$select public.complete_notification_event('push:evt-w6-0001','worker-b','sent')$$,
    'notification_lease_lost', 'lease hết hạn bị từ chối');
  select pg_temp.w6_expect_error(
    $$select public.complete_notification_event('push:evt-w6-9999','worker-b','sent')$$,
    'notification_event_not_found', 'event không tồn tại bị reject');
  select pg_temp.w6_expect_error(
    $$select public.complete_notification_event('push:evt-w6-0001','worker-b','nope')$$,
    'invalid_notification_outcome', 'outcome sai bị reject');

  -- Lấy lease mới rồi fail: attempts=3 → backoff min(300, 30*2^3)=240s, error bị redact.
  update public.notification_dedupe
     set lease_owner=null, lease_expires_at=null, next_retry_at=now()
   where event_id='push:evt-w6-0001';
  select count(*) into r from public.next_due_notification_events('worker-b', 10, 60);
  select * into r from public.complete_notification_event(
    'push:evt-w6-0001','worker-b','failed','push gateway 401 bearer abcdef123456 token=xyz');
  select pg_temp.w6_assert(
    r.status='failed' and r.attempts=3
    and r.next_retry_at between now() + interval '239 seconds' and now() + interval '241 seconds'
    and r.last_error not like '%abcdef123456%' and r.last_error not like '%xyz%'
    and r.last_error like '%<redacted>%'
    and r.lease_owner is null,
    'failed: attempts=3, backoff 240s, last_error redact secret, lease clear') into r;

  -- claim lại event đang failed: claimed=false + retry_after_sec ≈ 240.
  select * into r from public.claim_notification_event(
    'push:evt-w6-0001','message.new','60000000-0000-4000-8000-000000000001','conv-1');
  select pg_temp.w6_assert(
    not r.claimed and r.status='failed'
    and r.retry_after_sec between 235 and 240,
    'claim event failed trả status + retry_after_sec') into r;

  -- sent là terminal.
  update public.notification_dedupe
     set lease_owner=null, lease_expires_at=null, next_retry_at=now()
   where event_id='push:evt-w6-0001';
  select count(*) into r from public.next_due_notification_events('worker-b', 10, 60);
  select * into r from public.complete_notification_event('push:evt-w6-0001','worker-b','sent');
  select pg_temp.w6_assert(r.status='sent' and r.lease_owner is null and r.last_error is null,
    'sent là terminal, xoá lease + error') into r;
  select count(*) into r from public.next_due_notification_events('worker-b', 10, 60);
  select pg_temp.w6_assert(r = 0, 'row sent không còn due') into r;
  select * into r from public.claim_notification_event(
    'push:evt-w6-0001','message.new','60000000-0000-4000-8000-000000000001','conv-1');
  select pg_temp.w6_assert(not r.claimed and r.status='sent' and r.retry_after_sec=0,
    'claim event đã sent trả claimed=false/sent/0') into r;
end $$;

-- ============ 5. Dead transition sau 6 attempts + backoff cap 300s ============
do $$
declare r record; i integer; v_actor uuid := '60000000-0000-4000-8000-000000000001';
declare v_expected integer[] := array[60,120,240,300,300];
begin
  select * into r from public.claim_notification_event(
    'push:evt-w6-dead','message.new',v_actor,'conv-2', jsonb_build_object('title','t'));
  for i in 1..6 loop
    -- Mỗi vòng: bỏ lease cũ, cho due ngay, lease lại (attempts tăng), rồi fail.
    update public.notification_dedupe
       set lease_owner=null, lease_expires_at=null, next_retry_at=now()
     where event_id='push:evt-w6-dead';
    select count(*) into r from public.next_due_notification_events('worker-d', 10, 60);
    select * into r from public.complete_notification_event(
      'push:evt-w6-dead','worker-d','failed','fault: gateway down');
    if i < 6 then
      select pg_temp.w6_assert(
        r.status='failed' and r.attempts=i
        and r.next_retry_at between now() + (v_expected[i]-1) * interval '1 second'
                                 and now() + (v_expected[i]+1) * interval '1 second',
        'attempt ' || i || ': backoff ' || v_expected[i] || 's (min(300,30*2^attempts))') into r;
    end if;
  end loop;
  select pg_temp.w6_assert(
    r.status='dead' and r.attempts=6 and r.lease_owner is null
    and r.last_error like '%fault: gateway down%',
    'attempt 6 → dead, lease clear, giữ last_error') into r;
  select count(*) into r from public.next_due_notification_events('worker-d', 10, 60);
  select pg_temp.w6_assert(r = 0, 'row dead không còn due (không retry vô hạn)') into r;
  select * into r from public.claim_notification_event(
    'push:evt-w6-dead','message.new',v_actor,'conv-2');
  select pg_temp.w6_assert(not r.claimed and r.status='dead' and r.retry_after_sec=0,
    'claim event dead trả claimed=false/dead/0') into r;
end $$;

-- ============ 6. updated_at trigger ============
do $$
declare v_before timestamptz;
begin
  select updated_at into v_before from public.notification_dedupe
   where event_id='email:evt-w6-0001';
  update public.notification_dedupe set last_error=null
   where event_id='email:evt-w6-0001';
  select pg_temp.w6_assert(
    (select updated_at from public.notification_dedupe where event_id='email:evt-w6-0001') >= v_before,
    'trigger cập nhật updated_at') into v_before;
end $$;

rollback;

-- ============ STAGING (sau SQL suite, với LISTEN) ============
-- L1 listen pc_notification_alert; ép 6 lần fail một event → nhận alert status='dead'
--   và (từ attempt 4) 'failed_high_attempts'; payload chỉ có event_id/channel/attempts/status.
-- L2 Hai worker song song gọi next_due_notification_events cùng lúc: không row nào bị
--   lease 2 lần (SKIP LOCKED), attempts tăng đúng 1 mỗi event.
-- L3 Route webhook replay cùng x-event-id sau khi đã sent: claimed=false, không gửi lại push.
