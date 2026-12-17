-- W2-I QA — chạy thủ công trên LOCAL/STAGING sau khi apply 0046→0052.
-- KHÔNG chạy trên production. Không cần secret; mọi fixture rollback toàn bộ.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/w2i-privacy.sql
-- Kết quả mong đợi: mọi NOTICE đều "PASS", không "W2I ASSERT FAILED".

\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.w2i_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then
    raise exception 'W2I ASSERT FAILED: %', p_label;
  end if;
  raise notice 'PASS: %', p_label;
end $$;

create or replace function pg_temp.w2i_expect_error(
  p_sql text, p_code text, p_label text
) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'không có lỗi';
  exception when others then
    if position(p_code in sqlerrm) = 0 then
      raise exception 'W2I ASSERT FAILED: % — mong %, nhận: %',
        p_label, p_code, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, p_code;
  end;
end $$;

-- DAD=...001 (root verified), MOM=...002 (co-parent chưa verified),
-- CHILD=...011, FM=...012, SHARED=...021, APPROVED=...022,
-- REQUEST=...023, STRANGER=...031. ...FFF cố ý không có auth user.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_user_meta_data
)
select
  v.uid,
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated',
  'w2i-' || v.username || '@example.invalid', '',
  now(), now(), now(),
  jsonb_build_object(
    'username', v.username,
    'display_name', v.display_name,
    'avatar_emoji', 'QA',
    'avatar_bg', 'sky'
  )
from (values
  ('52000000-0000-4000-8000-000000000001'::uuid,
   'w2i_dad', 'W2I Dad'),
  ('52000000-0000-4000-8000-000000000002'::uuid,
   'w2i_mom', 'W2I Mom'),
  ('52000000-0000-4000-8000-000000000011'::uuid,
   'w2i_child', 'W2I Child'),
  ('52000000-0000-4000-8000-000000000012'::uuid,
   'w2i_family_member', 'W2I Family Member'),
  ('52000000-0000-4000-8000-000000000021'::uuid,
   'w2i_shared', 'W2I Shared Peer'),
  ('52000000-0000-4000-8000-000000000022'::uuid,
   'w2i_approved', 'W2I Approved Contact'),
  ('52000000-0000-4000-8000-000000000023'::uuid,
   'w2i_request', 'W2I Request Contact'),
  ('52000000-0000-4000-8000-000000000031'::uuid,
   'w2i_stranger', 'W2I Directory Target')
) as v(uid, username, display_name);

-- Sentinel chỉ để phát hiện projection lọt field; không phải secret thật.
update public.profiles
   set identity_public_key = '{"fixture":"must-not-leak"}'::jsonb,
       notify_prefs = '{"fixture":"must-not-leak"}'::jsonb
 where id in (
   '52000000-0000-4000-8000-000000000001',
   '52000000-0000-4000-8000-000000000002',
   '52000000-0000-4000-8000-000000000011',
   '52000000-0000-4000-8000-000000000012',
   '52000000-0000-4000-8000-000000000021',
   '52000000-0000-4000-8000-000000000022',
   '52000000-0000-4000-8000-000000000023',
   '52000000-0000-4000-8000-000000000031'
 );
update public.profiles set parent_verified = true
 where id = '52000000-0000-4000-8000-000000000001';

insert into public.families (id, name, created_by, invite_code, invite_expires_at)
values (
  '52000000-0000-4000-8000-000000000101',
  'W2I Family',
  '52000000-0000-4000-8000-000000000001',
  '52000001', now() + interval '1 hour'
);

insert into public.family_members (family_id, user_id, role, parent_title)
values
  ('52000000-0000-4000-8000-000000000101',
   '52000000-0000-4000-8000-000000000001', 'dad', 'dad'),
  ('52000000-0000-4000-8000-000000000101',
   '52000000-0000-4000-8000-000000000002', 'mom', 'mom'),
  ('52000000-0000-4000-8000-000000000101',
   '52000000-0000-4000-8000-000000000011', 'child', null),
  ('52000000-0000-4000-8000-000000000101',
   '52000000-0000-4000-8000-000000000012', 'family_member', null);

insert into public.child_controls (child_id, calls_enabled, games_enabled)
values ('52000000-0000-4000-8000-000000000011', true, true);

-- Approved/request links độc lập với shared conversation.
insert into public.approved_contacts (child_id, contact_id, approved_by)
values (
  '52000000-0000-4000-8000-000000000011',
  '52000000-0000-4000-8000-000000000022',
  '52000000-0000-4000-8000-000000000001'
);
insert into public.contact_requests (id, child_id, contact_id, conversation_id)
values (
  '52000000-0000-4000-8000-000000000301',
  '52000000-0000-4000-8000-000000000011',
  '52000000-0000-4000-8000-000000000023', null
);

-- ...201: CHILD↔SHARED cho profile/directory/calls/games/unread.
-- ...202: group do DAD tạo, chưa có member, cho cm_insert role tests.
insert into public.conversations (id, type, dm_key, created_by, approval_pending)
values
  ('52000000-0000-4000-8000-000000000201', 'dm',
   least(
     '52000000-0000-4000-8000-000000000011',
     '52000000-0000-4000-8000-000000000021'
   ) || ':' || greatest(
     '52000000-0000-4000-8000-000000000011',
     '52000000-0000-4000-8000-000000000021'
   ),
   '52000000-0000-4000-8000-000000000011', false),
  ('52000000-0000-4000-8000-000000000202', 'group', null,
   '52000000-0000-4000-8000-000000000001', false);

insert into public.conversation_members (conversation_id, user_id, role)
values
  ('52000000-0000-4000-8000-000000000201',
   '52000000-0000-4000-8000-000000000011', 'admin'),
  ('52000000-0000-4000-8000-000000000201',
   '52000000-0000-4000-8000-000000000021', 'member');

-- Mỗi phía có đúng một unread từ phía còn lại; expired row không được đếm.
insert into public.messages (
  id, conversation_id, sender_id, ciphertext, iv, key_version, created_at,
  expires_at
) values
  ('52000000-0000-4000-8000-000000000401',
   '52000000-0000-4000-8000-000000000201',
   '52000000-0000-4000-8000-000000000021',
   decode('00', 'hex'), decode('000000000000000000000000', 'hex'), 1,
   now() - interval '2 minutes', null),
  ('52000000-0000-4000-8000-000000000402',
   '52000000-0000-4000-8000-000000000201',
   '52000000-0000-4000-8000-000000000011',
   decode('00', 'hex'), decode('000000000000000000000000', 'hex'), 1,
   now() - interval '1 minute', null),
  ('52000000-0000-4000-8000-000000000403',
   '52000000-0000-4000-8000-000000000201',
   '52000000-0000-4000-8000-000000000021',
   decode('00', 'hex'), decode('000000000000000000000000', 'hex'), 1,
   now() - interval '30 seconds', now() - interval '1 second');

-- 0) Schema rls: authenticated/service_role có USAGE; anon/PUBLIC không có.
select pg_temp.w2i_assert(
  has_schema_privilege('authenticated', 'rls', 'USAGE')
  and has_schema_privilege('service_role', 'rls', 'USAGE')
  and not has_schema_privilege('anon', 'rls', 'USAGE'),
  'schema rls: USAGE chỉ cho authenticated/service_role, không anon/PUBLIC');

-- 1) profiles: self + các quan hệ đọc được; stranger bị RLS ẩn row.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
select pg_temp.w2i_assert(
  exists (select 1 from public.profiles
          where id = '52000000-0000-4000-8000-000000000011'),
  'profiles: self SELECT được');
select pg_temp.w2i_assert(
  exists (select 1 from public.profiles
          where id = '52000000-0000-4000-8000-000000000021')
  and exists (select 1 from public.profiles
              where id in (
                '52000000-0000-4000-8000-000000000001',
                '52000000-0000-4000-8000-000000000002',
                '52000000-0000-4000-8000-000000000012')
              group by true having count(*) = 3),
  'profiles: shared-conv và mọi family role SELECT được');
select pg_temp.w2i_assert(
  exists (select 1 from public.profiles
          where id = '52000000-0000-4000-8000-000000000022')
  and exists (select 1 from public.profiles
              where id = '52000000-0000-4000-8000-000000000023'),
  'profiles: approved/contact-request links SELECT được');
select pg_temp.w2i_assert(
  not exists (select 1 from public.profiles
              where id = '52000000-0000-4000-8000-000000000031'),
  'profiles: unrelated stranger không SELECT được');
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000031","role":"authenticated"}', true);
select pg_temp.w2i_assert(
  exists (select 1 from public.profiles
          where id = '52000000-0000-4000-8000-000000000031')
  and not exists (select 1 from public.profiles
                  where id = '52000000-0000-4000-8000-000000000011'),
  'profiles: stranger chỉ đọc self, không đọc profile nạn nhân');
reset role;

-- 2) Directory: empty chỉ quan hệ; stranger exact-only; prefix scoped; 5 fields.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
select pg_temp.w2i_assert(
  (select count(*) = 6
     from public.get_directory_profiles('') d
    where d.id in (
      '52000000-0000-4000-8000-000000000001',
      '52000000-0000-4000-8000-000000000002',
      '52000000-0000-4000-8000-000000000012',
      '52000000-0000-4000-8000-000000000021',
      '52000000-0000-4000-8000-000000000022',
      '52000000-0000-4000-8000-000000000023'))
  and not exists (
    select 1 from public.get_directory_profiles('') d
     where d.id in (
       '52000000-0000-4000-8000-000000000011',
       '52000000-0000-4000-8000-000000000031')),
  'directory empty: đủ quan hệ, loại self và stranger');
select pg_temp.w2i_assert(
  exists (select 1 from public.get_directory_profiles('W2I_STRANGER') d
          where d.id = '52000000-0000-4000-8000-000000000031'),
  'directory stranger exact username: case-insensitive');
select pg_temp.w2i_assert(
  not exists (select 1 from public.get_directory_profiles('w2i_strang') d
              where d.id = '52000000-0000-4000-8000-000000000031')
  and not exists (select 1 from public.get_directory_profiles('w2i directory') d
                  where d.id = '52000000-0000-4000-8000-000000000031'),
  'directory stranger: prefix username/display_name đều bị chặn');
select pg_temp.w2i_assert(
  exists (select 1 from public.get_directory_profiles('w2i_shar') d
          where d.id = '52000000-0000-4000-8000-000000000021')
  and exists (select 1 from public.get_directory_profiles('w2i shared') d
              where d.id = '52000000-0000-4000-8000-000000000021'),
  'directory visible: prefix username/display_name hoạt động');
select pg_temp.w2i_assert(
  pg_get_function_result('public.get_directory_profiles(text)'::regprocedure) =
    'TABLE(id uuid, username text, display_name text, avatar_emoji text, avatar_bg text)',
  'directory result type chỉ gồm 5 minimal fields');
select pg_temp.w2i_assert(
  (select not (to_jsonb(d) ?| array[
      'identity_public_key', 'notify_prefs', 'parent_verified'])
     from public.get_directory_profiles('W2I_STRANGER') d
    where d.id = '52000000-0000-4000-8000-000000000031')
  and
  (select not (to_jsonb(d) ?| array[
      'identity_public_key', 'notify_prefs', 'parent_verified'])
     from public.get_directory_profiles('w2i shared') d
    where d.id = '52000000-0000-4000-8000-000000000021'),
  'directory exact/prefix không leak key/preferences/verified metadata');
-- Exact stranger phải đứng trước prefix của visible profile, kể cả query uppercase.
reset role;
update public.profiles set username = 'w2i_stranger_approved'
 where id = '52000000-0000-4000-8000-000000000022';
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
select pg_temp.w2i_assert(
  (select array_agg(x.id order by x.rn) = array[
      '52000000-0000-4000-8000-000000000031'::uuid,
      '52000000-0000-4000-8000-000000000022'::uuid
    ]
   from (
     select d.id, row_number() over () as rn
       from public.get_directory_profiles('W2I_STRANGER') d
   ) x),
  'directory exact case-insensitive xếp trước prefix visible');
reset role;

-- 3) invite_code: direct SELECT bị column privilege chặn; RPC kiểm trust chain.
select pg_temp.w2i_assert(
  not has_column_privilege(
    'authenticated', 'public.families', 'invite_code', 'SELECT')
  and has_column_privilege(
    'authenticated', 'public.families', 'id', 'SELECT'),
  'families: authenticated có safe projection nhưng không có invite_code grant');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
select pg_temp.w2i_expect_error(
  $$select invite_code from public.families
     where id = '52000000-0000-4000-8000-000000000101'$$,
  'permission denied', 'child không direct SELECT invite_code');
select pg_temp.w2i_expect_error(
  $$select public.get_family_invite_code(
      '52000000-0000-4000-8000-000000000101')$$,
  'not_parent', 'child không gọi get_family_invite_code');
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000012","role":"authenticated"}', true);
select pg_temp.w2i_expect_error(
  $$select invite_code from public.families
     where id = '52000000-0000-4000-8000-000000000101'$$,
  'permission denied', 'family_member không direct SELECT invite_code');
select pg_temp.w2i_expect_error(
  $$select public.get_family_invite_code(
      '52000000-0000-4000-8000-000000000101')$$,
  'not_parent', 'family_member không gọi get_family_invite_code');
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000031","role":"authenticated"}', true);
select pg_temp.w2i_expect_error(
  $$select invite_code from public.families
     where id = '52000000-0000-4000-8000-000000000101'$$,
  'permission denied', 'stranger không direct SELECT invite_code');
select pg_temp.w2i_expect_error(
  $$select public.get_family_invite_code(
      '52000000-0000-4000-8000-000000000101')$$,
  'not_parent', 'stranger không gọi get_family_invite_code');
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select pg_temp.w2i_expect_error(
  $$select invite_code from public.families
     where id = '52000000-0000-4000-8000-000000000101'$$,
  'permission denied', 'dad cũng chỉ đọc invite_code qua RPC');
select pg_temp.w2i_assert(
  (select code = '52000001' and expires_at is not null
     from public.get_family_invite_code(
       '52000000-0000-4000-8000-000000000101')),
  'dad root verified đọc invite code + expiry qua RPC');
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select pg_temp.w2i_assert(
  (select code = '52000001' and expires_at is not null
     from public.get_family_invite_code(
       '52000000-0000-4000-8000-000000000101')),
  'mom chưa verified vẫn đọc code khi root dad verified');
reset role;

update public.profiles set parent_verified = false
 where id = '52000000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select pg_temp.w2i_expect_error(
  $$update public.families
       set invite_code = '87654321',
           invite_expires_at = now() + interval '2 hours',
           created_by = '52000000-0000-4000-8000-000000000002'
     where id = '52000000-0000-4000-8000-000000000101'$$,
  'permission denied', 'root revoked: direct PATCH code/expiry/created_by bị chặn');
select pg_temp.w2i_expect_error(
  $$select public.get_family_invite_code(
      '52000000-0000-4000-8000-000000000101')$$,
  'family_not_verified', 'root revoked: dad bị invite RPC reject');
reset role;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select pg_temp.w2i_expect_error(
  $$select public.get_family_invite_code(
      '52000000-0000-4000-8000-000000000101')$$,
  'family_not_verified', 'root revoked: co-parent cũng bị invite RPC reject');
reset role;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000031","role":"authenticated"}', true);
select pg_temp.w2i_expect_error(
  $$select public.redeem_family_code('52000001')$$,
  'family_not_verified', 'root revoked: redeem bị chặn trước membership');
reset role;
select pg_temp.w2i_assert(
  exists (select 1 from public.families
          where id = '52000000-0000-4000-8000-000000000101'
            and invite_code = '52000001'
            and created_by = '52000000-0000-4000-8000-000000000001')
  and not exists (select 1 from public.family_members
                  where user_id = '52000000-0000-4000-8000-000000000031'),
  'root revoked: PATCH/redeem không thay root/code và không tạo membership');

-- 4) cm_insert: creator bootstrap admin; non-creator không tự cấp admin cho alt.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
insert into public.conversation_members (conversation_id, user_id, role)
values (
  '52000000-0000-4000-8000-000000000202',
  '52000000-0000-4000-8000-000000000001', 'admin'
);
insert into public.conversation_members (conversation_id, user_id, role)
values (
  '52000000-0000-4000-8000-000000000202',
  '52000000-0000-4000-8000-000000000021', 'member'
);
reset role;
select pg_temp.w2i_assert(
  exists (select 1 from public.conversation_members
          where conversation_id = '52000000-0000-4000-8000-000000000202'
            and user_id = '52000000-0000-4000-8000-000000000001'
            and role = 'admin'),
  'cm_insert: creator bootstrap admin thành công');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000021","role":"authenticated"}', true);
select pg_temp.w2i_expect_error(
  $$insert into public.conversation_members (conversation_id, user_id, role)
    values ('52000000-0000-4000-8000-000000000202',
            '52000000-0000-4000-8000-000000000031', 'admin')$$,
  'row-level security', 'cm_insert: non-creator không insert admin cho alt');
insert into public.conversation_members (conversation_id, user_id, role)
values (
  '52000000-0000-4000-8000-000000000202',
  '52000000-0000-4000-8000-000000000031', 'member'
);
reset role;
select pg_temp.w2i_assert(
  exists (select 1 from public.conversation_members
          where conversation_id = '52000000-0000-4000-8000-000000000202'
            and user_id = '52000000-0000-4000-8000-000000000031'
            and role = 'member'),
  'cm_insert: non-creator member vẫn thêm alt role member được');

-- 5) Parental-control helpers: self/shared peer giữ flow, UUID ngoài scope false.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
select pg_temp.w2i_assert(
  public.calls_allowed('52000000-0000-4000-8000-000000000011')
  and public.games_allowed('52000000-0000-4000-8000-000000000011'),
  'calls_allowed/games_allowed: self hoạt động');
select pg_temp.w2i_assert(
  public.calls_allowed('52000000-0000-4000-8000-000000000021')
  and public.games_allowed('52000000-0000-4000-8000-000000000021'),
  'calls_allowed/games_allowed: shared-conv peer hoạt động');
select pg_temp.w2i_assert(
  not public.calls_allowed('52000000-0000-4000-8000-000000000031')
  and not public.games_allowed('52000000-0000-4000-8000-000000000031')
  and not public.calls_allowed('52000000-0000-4000-8000-000000000fff')
  and not public.games_allowed('52000000-0000-4000-8000-000000000fff'),
  'calls_allowed/games_allowed: unshared/arbitrary UUID đều false');
reset role;

-- 6) Không còn policy global, kể cả policy khác tên nhưng chứa topic global.
select pg_temp.w2i_assert(
  not exists (
    select 1 from pg_policies
     where schemaname = 'realtime' and tablename = 'messages'
       and (
         policyname in ('realtime_presence_select', 'realtime_presence_insert')
         or coalesce(qual, '') ilike '%presence:global%'
         or coalesce(with_check, '') ilike '%presence:global%'
       )),
  'presence:global SELECT/INSERT policies đều đã bị xoá');

-- 7) unread_counts: mỗi caller thấy own unread và tuyệt đối không thấy row người khác.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
select pg_temp.w2i_assert(
  (select unread = 1 from public.unread_counts
    where user_id = '52000000-0000-4000-8000-000000000011'
      and conversation_id = '52000000-0000-4000-8000-000000000201')
  and not exists (select 1 from public.unread_counts
                  where user_id <> auth.uid()),
  'unread_counts: child chỉ thấy own row với count đúng');
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"52000000-0000-4000-8000-000000000021","role":"authenticated"}', true);
select pg_temp.w2i_assert(
  (select unread = 1 from public.unread_counts
    where user_id = '52000000-0000-4000-8000-000000000021'
      and conversation_id = '52000000-0000-4000-8000-000000000201')
  and not exists (select 1 from public.unread_counts
                  where user_id <> auth.uid()),
  'unread_counts: shared peer chỉ thấy own row với count đúng');
reset role;

-- service_role bypass msg_select: view vẫn phải tự loại expired row.
set local role service_role;
select pg_temp.w2i_assert(
  (select unread = 1 from public.unread_counts
    where user_id = '52000000-0000-4000-8000-000000000011'
      and conversation_id = '52000000-0000-4000-8000-000000000201'),
  'unread_counts: service_role không đếm expired row');
reset role;

raise notice 'W2I SQL fixture complete — rollback toàn bộ';
rollback;
