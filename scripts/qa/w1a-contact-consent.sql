-- W1-A QA — chạy thủ công trên LOCAL/STAGING sau khi apply 0046.
-- KHÔNG chạy trên production. File không cần secret; fixture rollback toàn bộ.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/w1a-contact-consent.sql
-- Kết quả mong đợi: mọi NOTICE đều "PASS", không "W1A ASSERT FAILED".

\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.w1a_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then
    raise exception 'W1A ASSERT FAILED: %', p_label;
  end if;
  raise notice 'PASS: %', p_label;
end $$;

create or replace function pg_temp.w1a_expect_error(
  p_sql text, p_code text, p_label text
) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'không có lỗi';
  exception when others then
    if position(p_code in sqlerrm) = 0 then
      raise exception 'W1A ASSERT FAILED: % — mong %, nhận: %',
        p_label, p_code, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, p_code;
  end;
end $$;

-- UUID fixture (chỉ tồn tại trong transaction này):
-- P_A=...001, P_B=...002, C_A=...011, C_B=...012, ADULT=...021,
-- OUT=...022, INVITEE_1=...031, INVITEE_2=...032, CODE_1=...033, CODE_2=...034.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_user_meta_data
)
select
  v.uid,
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated',
  'w1a-' || v.username || '@example.invalid', '',
  now(), now(), now(), jsonb_build_object('username', v.username)
from (values
  ('46000000-0000-4000-8000-000000000001'::uuid, 'w1a_parent_a'),
  ('46000000-0000-4000-8000-000000000002'::uuid, 'w1a_parent_b'),
  ('46000000-0000-4000-8000-000000000003'::uuid, 'w1a_coparent_c'),
  ('46000000-0000-4000-8000-000000000011'::uuid, 'w1a_child_a'),
  ('46000000-0000-4000-8000-000000000012'::uuid, 'w1a_child_b'),
  ('46000000-0000-4000-8000-000000000021'::uuid, 'w1a_adult'),
  ('46000000-0000-4000-8000-000000000022'::uuid, 'w1a_outside'),
  ('46000000-0000-4000-8000-000000000031'::uuid, 'w1a_invitee_1'),
  ('46000000-0000-4000-8000-000000000032'::uuid, 'w1a_invitee_2'),
  ('46000000-0000-4000-8000-000000000033'::uuid, 'w1a_code_1'),
  ('46000000-0000-4000-8000-000000000034'::uuid, 'w1a_code_2'),
  ('46000000-0000-4000-8000-000000000035'::uuid, 'w1a_invitee_coparent')
) as v(uid, username);

update public.profiles set parent_verified = true
 where id in (
   '46000000-0000-4000-8000-000000000001',
   '46000000-0000-4000-8000-000000000002'
 );

insert into public.families (id, created_by, invite_code, invite_expires_at)
values
  ('46000000-0000-4000-8000-000000000101',
   '46000000-0000-4000-8000-000000000001', '46000001', now() + interval '1 hour'),
  ('46000000-0000-4000-8000-000000000102',
   '46000000-0000-4000-8000-000000000002', '46000002', now() + interval '1 hour');

insert into public.family_members (family_id, user_id, role, parent_title)
values
  ('46000000-0000-4000-8000-000000000101',
   '46000000-0000-4000-8000-000000000001', 'dad', 'dad'),
  ('46000000-0000-4000-8000-000000000101',
   '46000000-0000-4000-8000-000000000011', 'child', null),
  ('46000000-0000-4000-8000-000000000102',
   '46000000-0000-4000-8000-000000000002', 'mom', 'mom'),
  ('46000000-0000-4000-8000-000000000102',
   '46000000-0000-4000-8000-000000000012', 'child', null);

-- Co-parent C chưa verified nhưng thuộc family có root A verified → hợp lệ.
insert into public.family_members (family_id, user_id, role, parent_title)
values ('46000000-0000-4000-8000-000000000101',
        '46000000-0000-4000-8000-000000000003', 'mom', 'mom');

-- Group do OUT sở hữu; cả C_A lẫn ADULT đều không phải member.
insert into public.conversations (id, type, created_by, approval_pending)
values ('46000000-0000-4000-8000-000000000201', 'group',
        '46000000-0000-4000-8000-000000000022', true);
insert into public.conversation_members (conversation_id, user_id, role)
values ('46000000-0000-4000-8000-000000000201',
        '46000000-0000-4000-8000-000000000022', 'admin');

-- DM C_A↔C_B cho mirror/delete/race/re-request tests.
insert into public.conversations (id, type, dm_key, created_by, approval_pending)
values (
  '46000000-0000-4000-8000-000000000202', 'dm',
  least(
    '46000000-0000-4000-8000-000000000011',
    '46000000-0000-4000-8000-000000000012'
  ) || ':' || greatest(
    '46000000-0000-4000-8000-000000000011',
    '46000000-0000-4000-8000-000000000012'
  ),
  '46000000-0000-4000-8000-000000000011', true
);

-- 0) Direct write phải chết nhưng SECURITY DEFINER creator vẫn hoạt động.
insert into public.contact_requests (id, child_id, contact_id, conversation_id)
values (
  '46000000-0000-4000-8000-000000000301',
  '46000000-0000-4000-8000-000000000011',
  '46000000-0000-4000-8000-000000000021',
  '46000000-0000-4000-8000-000000000201'
);

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
select pg_temp.w1a_expect_error(
  $$delete from public.contact_requests
     where id = '46000000-0000-4000-8000-000000000301'$$,
  'permission denied', 'SEC-02: child không physical-delete request');
select pg_temp.w1a_expect_error(
  $$update public.contact_requests set status = 'approved'
     where id = '46000000-0000-4000-8000-000000000301'$$,
  'permission denied', 'Authenticated không direct-update request');
select pg_temp.w1a_expect_error(
  $$insert into public.contact_requests (child_id, contact_id, conversation_id)
    values ('46000000-0000-4000-8000-000000000011',
            '46000000-0000-4000-8000-000000000022',
            '46000000-0000-4000-8000-000000000201')$$,
  'permission denied', 'SEC-03: authenticated không direct-insert request');
reset role;

-- 1) SEC-03: fake request trỏ vào group tuỳ ý → reject, không membership.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select pg_temp.w1a_expect_error(
  $$select public.decide_contact_request(
      '46000000-0000-4000-8000-000000000301', 'approve')$$,
  'invalid_provenance', 'SEC-03: fake conversation_id bị reject');
reset role;
select pg_temp.w1a_assert(
  (select status = 'pending' from public.contact_requests
    where id = '46000000-0000-4000-8000-000000000301'),
  'Fake request giữ pending, không partial approval');
select pg_temp.w1a_assert(
  (select count(*) = 1 from public.conversation_members
    where conversation_id = '46000000-0000-4000-8000-000000000201'),
  'Fake approve không add member vào group');

-- 2) SEC-02: service-role giả lập legacy delete mirror; approve chiều còn lại
-- vẫn không được mở DM hoặc add child phía kia.
insert into public.contact_requests (
  id, child_id, contact_id, conversation_id, requested_at
) values
  ('46000000-0000-4000-8000-000000000311',
   '46000000-0000-4000-8000-000000000011',
   '46000000-0000-4000-8000-000000000012',
   '46000000-0000-4000-8000-000000000202', now() - interval '20 minutes'),
  ('46000000-0000-4000-8000-000000000312',
   '46000000-0000-4000-8000-000000000012',
   '46000000-0000-4000-8000-000000000011',
   '46000000-0000-4000-8000-000000000202', now() - interval '19 minutes');
delete from public.contact_requests
 where id = '46000000-0000-4000-8000-000000000312';

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.decide_contact_request(
  '46000000-0000-4000-8000-000000000311', 'approve');
reset role;
select pg_temp.w1a_assert(
  (select approval_pending from public.conversations
    where id = '46000000-0000-4000-8000-000000000202'),
  'SEC-02: mirror bị xoá → conv vẫn khoá');
select pg_temp.w1a_assert(
  not exists (select 1 from public.conversation_members
    where conversation_id = '46000000-0000-4000-8000-000000000202'
      and user_id = '46000000-0000-4000-8000-000000000012'),
  'Mirror bị xoá → không cấp membership cho child còn lại');

-- 3a) SEC-04 theo thứ tự tương đương deny-thắng: deny một chiều phải
-- mirror-deny; approve tiếp theo nhận already_decided và conv vẫn khoá.
insert into public.contact_requests (
  id, child_id, contact_id, conversation_id, requested_at
) values
  ('46000000-0000-4000-8000-000000000321',
   '46000000-0000-4000-8000-000000000011',
   '46000000-0000-4000-8000-000000000012',
   '46000000-0000-4000-8000-000000000202', now() - interval '10 minutes'),
  ('46000000-0000-4000-8000-000000000322',
   '46000000-0000-4000-8000-000000000012',
   '46000000-0000-4000-8000-000000000011',
   '46000000-0000-4000-8000-000000000202', now() - interval '9 minutes');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select public.decide_contact_request(
  '46000000-0000-4000-8000-000000000322', 'deny');
reset role;

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select pg_temp.w1a_expect_error(
  $$select public.decide_contact_request(
      '46000000-0000-4000-8000-000000000321', 'approve')$$,
  'already_decided', 'SEC-04: approve sau mirror-deny là conflict idempotent');
reset role;

select pg_temp.w1a_assert(
  (select bool_and(status = 'denied') from public.contact_requests
    where id in (
      '46000000-0000-4000-8000-000000000321',
      '46000000-0000-4000-8000-000000000322')),
  'Deny đồng nhất cả hai mirror');
select pg_temp.w1a_assert(
  (select approval_pending from public.conversations
    where id = '46000000-0000-4000-8000-000000000202'),
  'Deny/approve race không mở conv');

-- 3b) Re-request generation mới: approve một phía vẫn khoá; đủ hai phía mới mở,
-- lịch sử denied cũ không khoá vĩnh viễn.
insert into public.contact_requests (
  id, child_id, contact_id, conversation_id, requested_at
) values
  ('46000000-0000-4000-8000-000000000331',
   '46000000-0000-4000-8000-000000000011',
   '46000000-0000-4000-8000-000000000012',
   '46000000-0000-4000-8000-000000000202', now() - interval '2 minutes'),
  ('46000000-0000-4000-8000-000000000332',
   '46000000-0000-4000-8000-000000000012',
   '46000000-0000-4000-8000-000000000011',
   '46000000-0000-4000-8000-000000000202', now() - interval '1 minute');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.decide_contact_request(
  '46000000-0000-4000-8000-000000000331', 'approve');
reset role;
select pg_temp.w1a_assert(
  (select approval_pending from public.conversations
    where id = '46000000-0000-4000-8000-000000000202'),
  'Child↔child: một parent approve chưa mở');
select pg_temp.w1a_assert(
  not exists (select 1 from public.approved_contacts
    where (child_id, contact_id) in (
      ('46000000-0000-4000-8000-000000000011',
       '46000000-0000-4000-8000-000000000012'),
      ('46000000-0000-4000-8000-000000000012',
       '46000000-0000-4000-8000-000000000011'))),
  'Một phía approve KHÔNG tạo approved_contacts một chiều');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select public.decide_contact_request(
  '46000000-0000-4000-8000-000000000332', 'approve');
reset role;
select pg_temp.w1a_assert(
  (select not approval_pending from public.conversations
    where id = '46000000-0000-4000-8000-000000000202'),
  'Child↔child: hai parent approve mới mở');
select pg_temp.w1a_assert(
  exists (select 1 from public.approved_contacts
    where child_id = '46000000-0000-4000-8000-000000000011'
      and contact_id = '46000000-0000-4000-8000-000000000012'
      and approved_by = '46000000-0000-4000-8000-000000000001')
  and exists (select 1 from public.approved_contacts
    where child_id = '46000000-0000-4000-8000-000000000012'
      and contact_id = '46000000-0000-4000-8000-000000000011'
      and approved_by = '46000000-0000-4000-8000-000000000002'),
  'Hai phía approve tạo đủ approved_contacts 2 chiều đúng approver');

-- 3c) Cancel là state, không phải delete; caller khác không được cancel.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select pg_temp.w1a_expect_error(
  $$select public.decide_contact_request(
      '46000000-0000-4000-8000-000000000301', 'cancel')$$,
  'not_request_owner', 'Chỉ child chủ request mới cancel được');
reset role;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000011","role":"authenticated"}', true);
select public.decide_contact_request(
  '46000000-0000-4000-8000-000000000301', 'cancel');
reset role;
select pg_temp.w1a_assert(
  (select status = 'cancelled' from public.contact_requests
    where id = '46000000-0000-4000-8000-000000000301'),
  'Cancel giữ audit row và không mở conv');

-- 3d) Creator hợp lệ vẫn đi qua get_or_create_dm sau khi revoke direct insert.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000012","role":"authenticated"}', true);
select public.get_or_create_dm('46000000-0000-4000-8000-000000000021');
reset role;
select pg_temp.w1a_assert(
  exists (select 1 from public.contact_requests
    where child_id = '46000000-0000-4000-8000-000000000012'
      and contact_id = '46000000-0000-4000-8000-000000000021'
      and status = 'pending'),
  'SECURITY DEFINER creator vẫn tạo request hợp lệ');

-- 3e) Legacy contact-only request (conversation_id null) vẫn approve được,
-- tạo approved_contacts nhưng không cấp membership/mở conversation nào.
insert into public.contact_requests (id, child_id, contact_id, conversation_id)
values ('46000000-0000-4000-8000-000000000341',
        '46000000-0000-4000-8000-000000000011',
        '46000000-0000-4000-8000-000000000021', null);
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.decide_contact_request(
  '46000000-0000-4000-8000-000000000341', 'approve');
reset role;
select pg_temp.w1a_assert(
  exists (select 1 from public.approved_contacts
    where child_id = '46000000-0000-4000-8000-000000000011'
      and contact_id = '46000000-0000-4000-8000-000000000021'),
  'Contact-only null conv vẫn tạo approved_contacts tương thích legacy');

-- 4a) Single-use + TTL + membership + controls + rotate là một transaction.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000033","role":"authenticated"}', true);
select pg_temp.w1a_assert(
  public.redeem_family_code('46000002') =
    '46000000-0000-4000-8000-000000000102',
  'Redeem hợp lệ trả family_id');
reset role;
select pg_temp.w1a_assert(
  exists (select 1 from public.family_members
    where family_id = '46000000-0000-4000-8000-000000000102'
      and user_id = '46000000-0000-4000-8000-000000000033'
      and role = 'child')
  and exists (select 1 from public.child_controls
    where child_id = '46000000-0000-4000-8000-000000000033'),
  'Redeem tạo membership + child_controls');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000034","role":"authenticated"}', true);
select pg_temp.w1a_expect_error(
  $$select public.redeem_family_code('46000002')$$,
  'code_not_found', 'Code đã rotate không redeem lần hai');
reset role;
select pg_temp.w1a_assert(
  (select invite_code <> '46000002' from public.families
    where id = '46000000-0000-4000-8000-000000000102'),
  'Redeem rotate code trong cùng transaction');
select pg_temp.w1a_assert(
  (select count(*) = 1 from public.family_members
    where family_id = '46000000-0000-4000-8000-000000000102'
      and user_id in (
        '46000000-0000-4000-8000-000000000033',
        '46000000-0000-4000-8000-000000000034')),
  'Cùng code chỉ một account gia nhập');

update public.families set invite_expires_at = now() - interval '1 second'
 where id = '46000000-0000-4000-8000-000000000101';
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000034","role":"authenticated"}', true);
select pg_temp.w1a_expect_error(
  $$select public.redeem_family_code('46000001')$$,
  'code_expired', 'Family code hết hạn bị reject');
reset role;
select pg_temp.w1a_assert(
  not exists (select 1 from public.family_members
    where user_id = '46000000-0000-4000-8000-000000000034'),
  'Code hết hạn không để lại partial membership');

-- 5) Invite expiry + inviter revoked + conditional transition.
insert into public.family_invites (
  id, family_id, inviter_id, invitee_id, role_to_assign, expires_at
) values
  ('46000000-0000-4000-8000-000000000401',
   '46000000-0000-4000-8000-000000000101',
   '46000000-0000-4000-8000-000000000001',
   '46000000-0000-4000-8000-000000000031',
   'family_member', now() - interval '1 second'),
  ('46000000-0000-4000-8000-000000000402',
   '46000000-0000-4000-8000-000000000102',
   '46000000-0000-4000-8000-000000000002',
   '46000000-0000-4000-8000-000000000032',
   'family_member', now() + interval '1 hour');

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000031","role":"authenticated"}', true);
select pg_temp.w1a_expect_error(
  $$select public.decide_family_invite(
      '46000000-0000-4000-8000-000000000401', 'accept')$$,
  'invite_expired', 'Invite hết hạn bị reject');
reset role;

update public.profiles set parent_verified = false
 where id = '46000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000032","role":"authenticated"}', true);
select pg_temp.w1a_expect_error(
  $$select public.decide_family_invite(
      '46000000-0000-4000-8000-000000000402', 'accept')$$,
  'inviter_revoked', 'Inviter mất parent_verified → accept reject');
select public.decide_family_invite(
  '46000000-0000-4000-8000-000000000402', 'decline');
select pg_temp.w1a_expect_error(
  $$select public.decide_family_invite(
      '46000000-0000-4000-8000-000000000402', 'decline')$$,
  'already_decided', 'Invite conditional pending → repeat là 409 conflict');
reset role;

select pg_temp.w1a_assert(
  not exists (select 1 from public.family_members
    where user_id in (
      '46000000-0000-4000-8000-000000000031',
      '46000000-0000-4000-8000-000000000032')),
  'Expired/revoked accept không để lại membership');
select pg_temp.w1a_assert(
  (select status = 'declined' from public.family_invites
    where id = '46000000-0000-4000-8000-000000000402'),
  'Decline sau revoke vẫn dọn invite được');

-- Positive control: expire row theo route rồi tạo lại invite và accept hợp lệ.
update public.family_invites set status = 'expired', responded_at = now()
 where id = '46000000-0000-4000-8000-000000000401' and status = 'pending';
insert into public.family_invites (
  id, family_id, inviter_id, invitee_id, role_to_assign, expires_at
) values (
  '46000000-0000-4000-8000-000000000403',
  '46000000-0000-4000-8000-000000000101',
  '46000000-0000-4000-8000-000000000001',
  '46000000-0000-4000-8000-000000000031',
  'family_member', now() + interval '1 hour');
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000031","role":"authenticated"}', true);
select public.decide_family_invite(
  '46000000-0000-4000-8000-000000000403', 'accept');
reset role;
select pg_temp.w1a_assert(
  exists (select 1 from public.family_members
    where family_id = '46000000-0000-4000-8000-000000000101'
      and user_id = '46000000-0000-4000-8000-000000000031'
      and role = 'family_member'),
  'Invite còn hạn + inviter hợp lệ accept thành công');

-- Co-parent C chưa verified được accept nếu root A còn verified.
insert into public.family_invites (
  id, family_id, inviter_id, invitee_id, role_to_assign, expires_at
) values (
  '46000000-0000-4000-8000-000000000404',
  '46000000-0000-4000-8000-000000000101',
  '46000000-0000-4000-8000-000000000003',
  '46000000-0000-4000-8000-000000000035',
  'family_member', now() + interval '1 hour');
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"46000000-0000-4000-8000-000000000035","role":"authenticated"}', true);
select public.decide_family_invite(
  '46000000-0000-4000-8000-000000000404', 'accept');
reset role;
select pg_temp.w1a_assert(
  exists (select 1 from public.family_members
    where family_id = '46000000-0000-4000-8000-000000000101'
      and user_id = '46000000-0000-4000-8000-000000000035'),
  'Co-parent chưa verified + root verified → invite vẫn hợp lệ');

-- ==========================================================================
-- RACE PROTOCOLS (chạy trên fixture ĐÃ COMMIT ở local/staging, hai psql riêng).
-- Các test ở trên chứng minh cùng state machine theo thứ tự; hai protocol dưới
-- chứng minh lock thật. Thay UUID bằng fixture tương đương, không dùng UUID của
-- transaction rollback phía trên.
--
-- RACE-04A — approve/deny trên hai mirror cùng DM:
-- Session A (parent A):
--   begin;
--   select set_config('request.jwt.claims',
--     '{"sub":"<P_A>","role":"authenticated"}', true);
--   select public.decide_contact_request('<REQ_A_TO_B>', 'approve');
--   -- giữ transaction mở để Session B chạy; sau đó:
--   commit;
-- Session B (parent B), chạy trong lúc A giữ lock:
--   begin; set local lock_timeout = '10s';
--   select set_config('request.jwt.claims',
--     '{"sub":"<P_B>","role":"authenticated"}', true);
--   select public.decide_contact_request('<REQ_B_TO_A>', 'deny');
--   commit;
-- Kết quả bắt buộc (cả hai thứ tự commit): hoặc cả hai approved + conv mở nếu B
-- đổi thành approve; hoặc deny được ghi nhận + conv khoá. Tuyệt đối không trạng
-- thái "denied đã quyết mà approval_pending=false". Nếu RPC thứ hai gặp
-- already_decided/consent_conflict thì đó là conflict 409 hợp lệ; assert sau
-- cùng:
--   select status, approval_pending from conversations where id='<DM>';
--   select child_id, contact_id, status from contact_requests
--     where conversation_id='<DM>' order by requested_at desc;
--   -- nếu có denied ở generation mới nhất → approval_pending PHẢI true.
--
-- RACE-04A2 — hai parent approve hai request contact-only (conversation_id null)
-- của cùng cặp child↔child đồng thời: advisory lock theo ordered pair phải làm
-- request thứ hai thấy mirror approved. Kết quả bắt buộc: cả hai chiều có đúng
-- approved_contacts với approver tương ứng; không được trạng thái 2 request
-- approved nhưng thiếu approved_contacts.
--
-- RACE-04B — hai user redeem cùng code:
-- Session A và B cùng chạy, mỗi session một JWT:
--   begin; set local lock_timeout = '10s';
--   select set_config('request.jwt.claims',
--     '{"sub":"<CODE_USER_A|B>","role":"authenticated"}', true);
--   select public.redeem_family_code('<CÙNG_8_SỐ>');
--   commit;
-- Đúng 1 session thành công; session còn lại code_not_found (hoặc
-- membership_conflict nếu cùng account). Sau cả hai commit:
--   select invite_code from families where id='<FAM>'; -- khác code cũ
--   select count(*) from family_members
--     where family_id='<FAM>' and user_id in ('<CODE_USER_A>','<CODE_USER_B>');
--   -- PHẢI = 1.
--
-- RACE-04C — hai invitee cùng accept một slot dad/mom:
-- Hai session accept hai invite khác nhau cùng role/family. Lock family cho
-- phép một accept; session còn lại slot_taken/membership_conflict. Assert chỉ
-- một row role đó và chỉ invite thắng = accepted.
-- ==========================================================================

rollback;
