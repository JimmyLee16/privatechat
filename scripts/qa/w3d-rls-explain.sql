-- W3-PERF-D — catalog + EXPLAIN truoc/sau 0053 (CHI local/staging).
-- Chay 2 lan voi CUNG uid/conv/message va dataset; luu before.txt/after.txt ngoai repo.
-- uid phai la user that co quyen trong conv; peer la thanh vien that khac.
-- Vi du:
-- psql "$STAGING_DB_URL" \
--   -v w3d_uid='<member-uuid>' -v w3d_peer_uid='<peer-uuid>' \
--   -v w3d_conv_id='<conversation-uuid>' -v w3d_message_id='<message-in-conv-uuid>' \
--   -f scripts/qa/w3d-rls-explain.sql > /tmp/w3d-before.txt
-- Apply 0053 boi coordinator, lap lai thanh /tmp/w3d-after.txt.
-- Script chi catalog-read + SELECT EXPLAIN ANALYZE; transaction ket thuc ROLLBACK.

begin;
set local statement_timeout = '60s';
set local track_io_timing = on;
set local plan_cache_mode = force_custom_plan;

\echo '=== A. Raw auth.uid() policy expressions (sau 0053: 0 rows) ==='
with policy_text as (
  select
    n.nspname as schema_name,
    c.relname as table_name,
    p.polname as policy_name,
    regexp_replace(
      concat_ws(' ',
        pg_get_expr(p.polqual, p.polrelid),
        pg_get_expr(p.polwithcheck, p.polrelid)),
      '\(\s*select\s+auth\.uid\(\)\s+as\s+uid\s*\)', '', 'gi'
    ) as unwrapped_text
  from pg_policy p
  join pg_class c on c.oid = p.polrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'realtime', 'storage')
)
select schema_name, table_name, policy_name
from policy_text
where unwrapped_text ~ 'auth\.uid\(\)'
order by schema_name, table_name, policy_name;

\echo '=== B. 12 FK audit: leftmost, valid, non-partial btree coverage ==='
with wanted(schema_name, table_name, column_name) as (
  values
    ('public', 'approved_contacts', 'approved_by'),
    ('public', 'contact_requests', 'conversation_id'),
    ('public', 'contact_requests', 'decided_by'),
    ('public', 'child_controls', 'updated_by'),
    ('public', 'key_reset_requests', 'approver_id'),
    ('public', 'pinned_messages', 'message_id'),
    ('public', 'pinned_messages', 'pinned_by'),
    ('public', 'family_invites', 'inviter_id'),
    ('public', 'game_sessions', 'created_by'),
    ('public', 'game_sessions', 'winner_id'),
    ('public', 'game_moves', 'player_id'),
    ('public', 'user_reports', 'target_id')
), fk as (
  select
    w.schema_name, w.table_name, w.column_name,
    r.oid as table_oid, c.oid as constraint_oid, a.attnum
  from wanted w
  join pg_namespace n on n.nspname = w.schema_name
  join pg_class r on r.relnamespace = n.oid and r.relname = w.table_name
  left join pg_constraint c
    on c.conrelid = r.oid
   and c.contype = 'f'
   and exists (
     select 1 from pg_attribute ca
     where ca.attrelid = r.oid
       and ca.attname = w.column_name
       and ca.attnum = any(c.conkey)
   )
  left join pg_attribute a
    on a.attrelid = r.oid
   and a.attname = w.column_name
   and a.attnum = any(c.conkey)
), coverage as (
  select
    fk.*,
    coalesce((
      select array_agg(ic.relname::text order by ic.relname::text)
      from pg_index i
      join pg_class ic on ic.oid = i.indexrelid
      join pg_am am on am.oid = ic.relam
      where i.indrelid = fk.table_oid
        and am.amname = 'btree'
        and i.indisvalid and i.indisready and i.indpred is null
        and i.indkey[0] = fk.attnum
    ), '{}'::text[]) as covering_indexes,
    exists (
      select 1
      from pg_index i
      join pg_class ic on ic.oid = i.indexrelid
      join pg_am am on am.oid = ic.relam
      where i.indrelid = fk.table_oid
        and am.amname = 'btree'
        and i.indisvalid and i.indisready and i.indpred is null
        and i.indkey[0] = fk.attnum
    ) as covered
  from fk
)
select
  schema_name, table_name, column_name,
  (constraint_oid is not null) as fk_found,
  covered, covering_indexes
from coverage
order by table_name, column_name;

\echo '=== C. FK summary (total=12; sau 0053 uncovered=0) ==='
with wanted(schema_name, table_name, column_name) as (
  values
    ('public', 'approved_contacts', 'approved_by'),
    ('public', 'contact_requests', 'conversation_id'),
    ('public', 'contact_requests', 'decided_by'),
    ('public', 'child_controls', 'updated_by'),
    ('public', 'key_reset_requests', 'approver_id'),
    ('public', 'pinned_messages', 'message_id'),
    ('public', 'pinned_messages', 'pinned_by'),
    ('public', 'family_invites', 'inviter_id'),
    ('public', 'game_sessions', 'created_by'),
    ('public', 'game_sessions', 'winner_id'),
    ('public', 'game_moves', 'player_id'),
    ('public', 'user_reports', 'target_id')
), fk as (
  select w.table_name, w.column_name, r.oid as table_oid, c.oid as constraint_oid, a.attnum
  from wanted w
  join pg_namespace n on n.nspname = w.schema_name
  join pg_class r on r.relnamespace = n.oid and r.relname = w.table_name
  left join pg_constraint c
    on c.conrelid = r.oid and c.contype = 'f'
   and exists (
     select 1 from pg_attribute ca
     where ca.attrelid = r.oid and ca.attname = w.column_name
       and ca.attnum = any(c.conkey))
  left join pg_attribute a
    on a.attrelid = r.oid and a.attname = w.column_name
   and a.attnum = any(c.conkey)
)
select
  count(*) as total,
  count(*) filter (where constraint_oid is null) as missing_fk,
  count(*) filter (
    where constraint_oid is not null and not exists (
      select 1 from pg_index i
      join pg_class ic on ic.oid = i.indexrelid
      join pg_am am on am.oid = ic.relam
      where i.indrelid = fk.table_oid
        and am.amname = 'btree'
        and i.indisvalid and i.indisready and i.indpred is null
        and i.indkey[0] = fk.attnum)
  ) as uncovered
from fk;

\echo '=== D. EXPLAIN (ANALYZE, BUFFERS) as authenticated ==='
-- auth.uid() doc claims theo dung co che Supabase; uid/role duoc set local trong
-- transaction nay, khong sua users/data. So sanh InitPlan, node index, buffers,
-- Planning/Execution Time giua before/after; dataset nho co the van chon Seq Scan.
select set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', :'w3d_uid'::uuid, 'role', 'authenticated')::text,
  true
);
select set_config('request.jwt.claim.sub', :'w3d_uid', true);
set local role authenticated;
select current_user as db_role, (select auth.uid()) as jwt_uid;

\echo 'Q01 nt_select / notify_tokens.user_id'
explain (analyze, buffers, settings, costs)
select user_id from public.notify_tokens
where user_id = :'w3d_uid'::uuid;

\echo 'Q02 cmk_select / conversation_member_keys.audience_id'
explain (analyze, buffers, settings, costs)
select conversation_id from public.conversation_member_keys
where audience_id = :'w3d_uid'::uuid
limit 50;

\echo 'Q03 cr_select + contact_requests(conv,status,requested_at,id)'
explain (analyze, buffers, settings, costs)
select id from public.contact_requests
where conversation_id = :'w3d_conv_id'::uuid
  and status = 'pending'
order by requested_at desc, id desc
limit 20;

\echo 'Q04 approved_contacts.approved_by'
explain (analyze, buffers, settings, costs)
select child_id from public.approved_contacts
where approved_by = :'w3d_uid'::uuid;

\echo 'Q05 contact_requests.decided_by'
explain (analyze, buffers, settings, costs)
select id from public.contact_requests
where decided_by = :'w3d_uid'::uuid;

\echo 'Q06 child_controls.updated_by'
explain (analyze, buffers, settings, costs)
select child_id from public.child_controls
where updated_by = :'w3d_uid'::uuid;

\echo 'Q07 key_reset_requests.approver_id'
explain (analyze, buffers, settings, costs)
select id from public.key_reset_requests
where approver_id = :'w3d_uid'::uuid;

\echo 'Q08 pinned_messages.message_id'
explain (analyze, buffers, settings, costs)
select conversation_id from public.pinned_messages
where message_id = :'w3d_message_id'::uuid;

\echo 'Q09 pinned_messages.pinned_by'
explain (analyze, buffers, settings, costs)
select conversation_id from public.pinned_messages
where pinned_by = :'w3d_uid'::uuid;

\echo 'Q10 family_invites.inviter_id'
explain (analyze, buffers, settings, costs)
select id from public.family_invites
where inviter_id = :'w3d_uid'::uuid;

\echo 'Q11 game_sessions.created_by'
explain (analyze, buffers, settings, costs)
select id from public.game_sessions
where created_by = :'w3d_uid'::uuid
order by created_at desc
limit 50;

\echo 'Q12 game_sessions.winner_id'
explain (analyze, buffers, settings, costs)
select id from public.game_sessions
where winner_id = :'w3d_uid'::uuid
order by finished_at desc nulls last
limit 50;

\echo 'Q13 game_moves.player_id'
explain (analyze, buffers, settings, costs)
select session_id from public.game_moves
where player_id = :'w3d_uid'::uuid
order by created_at desc
limit 50;

\echo 'Q14 user_reports.target_id'
explain (analyze, buffers, settings, costs)
select id from public.user_reports
where target_id = :'w3d_uid'::uuid;

\echo 'Q15 realtime_user_select / user:{uid}'
select set_config('realtime.topic', 'user:' || :'w3d_uid', true);
explain (analyze, buffers, settings, costs)
select 1 from realtime.messages
where extension = 'broadcast';

\echo 'Q16 realtime_presence_dm_select / sorted pair'
select set_config(
  'realtime.topic',
  'presence:dm:'
    || least(:'w3d_uid', :'w3d_peer_uid') || ':'
    || greatest(:'w3d_uid', :'w3d_peer_uid'),
  true
);
explain (analyze, buffers, settings, costs)
select 1 from realtime.messages
where extension = 'presence';

rollback;

-- Review checklist:
-- 1. A: before liet ke cac policy raw; after = 0 rows.
-- 2. B/C: du 12 FK, contact_requests.conversation_id dung composite 0046/0052;
--    after uncovered=0. Khong yeu cau moi plan phai dung index tren dataset nho.
-- 3. Q01-Q16: so InitPlan, Scan nodes, shared hits/reads, Planning/Execution Time.
-- 4. Chay lai negative RLS suites hien co tren staging va performance advisors;
--    auth_rls_initplan=0 (hoac intentional), unindexed_foreign_keys=0.
