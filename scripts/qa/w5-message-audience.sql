\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.w5_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then
    raise exception 'W5 ASSERT FAILED: %', p_label;
  end if;
  raise notice 'PASS: %', p_label;
end $$;

create or replace function pg_temp.w5_expect_error(p_sql text, p_needle text, p_label text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'W5 ASSERT FAILED: % — expected %, got success', p_label, p_needle;
  exception when others then
    if position(p_needle in sqlerrm) = 0 then
      raise exception 'W5 ASSERT FAILED: % — expected %, got %', p_label, p_needle, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, sqlerrm;
  end;
end $$;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_user_meta_data)
select v.uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'w5-' || v.username || '@example.invalid', '', now(), now(), now(), jsonb_build_object('username', v.username)
from (values
  ('00000000-0000-4000-8000-000000000001'::uuid, 'w5_golden_conv'),
  ('00000000-0000-4000-8000-000000000002'::uuid, 'w5_golden_owner'),
  ('00000000-0000-4000-8000-000000000003'::uuid, 'w5_golden_peer'),
  ('00000000-0000-4000-8000-000000000004'::uuid, 'w5_golden_parent'),
  ('48000000-0000-4000-8000-000000000001'::uuid, 'w5_owner'),
  ('48000000-0000-4000-8000-000000000002'::uuid, 'w5_peer'),
  ('48000000-0000-4000-8000-000000000003'::uuid, 'w5_late')
) as v(uid, username);

update public.profiles set identity_public_key = jsonb_build_object('crv','P-256','kty','EC','x','AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA','y','AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')
where id = '00000000-0000-4000-8000-000000000002';
update public.profiles set identity_public_key = jsonb_build_object('crv','P-256','kty','EC','x','BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB','y','CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC')
where id = '00000000-0000-4000-8000-000000000004';

insert into public.conversations (id, type, dm_key, created_by)
values ('00000000-0000-4000-8000-000000000001', 'dm', 'golden', '00000000-0000-4000-8000-000000000002');
insert into public.conversation_members (conversation_id, user_id) values
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'),
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003');
insert into public.families (id, created_by) values ('00000000-0000-4000-8000-000000000009', '00000000-0000-4000-8000-000000000004');
insert into public.family_members (family_id, user_id, role) values
  ('00000000-0000-4000-8000-000000000009', '00000000-0000-4000-8000-000000000002', 'child'),
  ('00000000-0000-4000-8000-000000000009', '00000000-0000-4000-8000-000000000004', 'dad');

select pg_temp.w5_assert(
  private.pc_message_audience_fingerprint('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',2)
    = '0abe613e1ec8e1ecdda68fececd2231b8f741241b850183c352bcc6b399c2ae6',
  'golden PCAUD01 SQL hash'
);

insert into public.conversations (id, type, dm_key, created_by)
values ('48000000-0000-4000-8000-000000000201', 'dm',
  '48000000-0000-4000-8000-000000000001:48000000-0000-4000-8000-000000000002',
  '48000000-0000-4000-8000-000000000001');
insert into public.conversation_members (conversation_id, user_id) values
  ('48000000-0000-4000-8000-000000000201', '48000000-0000-4000-8000-000000000001'),
  ('48000000-0000-4000-8000-000000000201', '48000000-0000-4000-8000-000000000002');
update public.profiles set identity_public_key = jsonb_build_object('crv','P-256','kty','EC','x','DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD','y','DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD')
where id = '48000000-0000-4000-8000-000000000001';
update public.profiles set identity_public_key = jsonb_build_object('crv','P-256','kty','EC','x','EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE','y','EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE')
where id = '48000000-0000-4000-8000-000000000002';
insert into public.conversation_member_keys (conversation_id, owner_id, audience_id, wrapped_key, iv, key_version) values
  ('48000000-0000-4000-8000-000000000201','48000000-0000-4000-8000-000000000001','48000000-0000-4000-8000-000000000001','\x01','\x0102030405060708090a0b0c',1),
  ('48000000-0000-4000-8000-000000000201','48000000-0000-4000-8000-000000000001','48000000-0000-4000-8000-000000000002','\x02','\x0102030405060708090a0b0c',1);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub','48000000-0000-4000-8000-000000000001','role','authenticated')::text, true);

select pg_temp.w5_expect_error(
  $$insert into public.messages (id, conversation_id, sender_id, ciphertext, iv, key_version, message_type)
    values ('48000000-0000-4000-8000-000000000301','48000000-0000-4000-8000-000000000201','48000000-0000-4000-8000-000000000001','\x01','\x0102030405060708090a0b0c',1,'text')$$,
  'invalid_expected_audience', 'direct insert without audience guard rejects');

select pg_temp.w5_expect_error(
  $$update public.messages set edited_at = now() where id = '48000000-0000-4000-8000-000000000301'$$,
  'permission denied', 'direct edited_at PATCH denied');

reset role;

select pg_temp.w5_assert(
  private.pc_message_audience_fingerprint('48000000-0000-4000-8000-000000000201','48000000-0000-4000-8000-000000000001',1)
    = private.pc_message_audience_fingerprint('48000000-0000-4000-8000-000000000201','48000000-0000-4000-8000-000000000001',1),
  'fingerprint deterministic'
);

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub','48000000-0000-4000-8000-000000000001','role','authenticated')::text, true);

select pg_temp.w5_assert(
  public.msg_insert_guarded(
    '48000000-0000-4000-8000-000000000301',
    '48000000-0000-4000-8000-000000000201',
    '\x01','\x0102030405060708090a0b0c',1,'text',now(),
    private.pc_message_audience_fingerprint('48000000-0000-4000-8000-000000000201','48000000-0000-4000-8000-000000000001',1)
  ) ->> 'status' = 'inserted',
  'guarded insert success'
);

insert into public.conversation_members (conversation_id, user_id) values
  ('48000000-0000-4000-8000-000000000201','48000000-0000-4000-8000-000000000003');

select pg_temp.w5_assert(
  public.msg_insert_guarded(
    '48000000-0000-4000-8000-000000000301',
    '48000000-0000-4000-8000-000000000201',
    '\x01','\x0102030405060708090a0b0c',1,'text',
    (select created_at from public.messages where id = '48000000-0000-4000-8000-000000000301'),
    '0000000000000000000000000000000000000000000000000000000000000000'
  ) ->> 'status' = 'already_present',
  'same-id retry after audience drift is idempotent'
);

select pg_temp.w5_assert(
  public.msg_insert_guarded(
    '48000000-0000-4000-8000-000000000302',
    '48000000-0000-4000-8000-000000000201',
    '\x01','\x0102030405060708090a0b0c',1,'text',now(),
    '0000000000000000000000000000000000000000000000000000000000000000'
  ) ->> 'status' = 'stale',
  'stale fingerprint rejected'
);

select pg_temp.w5_assert(
  public.msg_insert_guarded(
    '48000000-0000-4000-8000-000000000301',
    '48000000-0000-4000-8000-000000000201',
    '\x99','\x0102030405060708090a0b0c',1,'text',
    (select created_at from public.messages where id = '48000000-0000-4000-8000-000000000301'),
    '0000000000000000000000000000000000000000000000000000000000000000'
  ) ->> 'status' = 'conflict',
  'same id different ciphertext conflicts'
);

select pg_temp.w5_assert(
  public.msg_update_guarded(
    '48000000-0000-4000-8000-000000000301',
    '\x03','\x0102030405060708090a0b0c',1,now()+interval '1 second',null,
    private.pc_message_audience_fingerprint('48000000-0000-4000-8000-000000000201','48000000-0000-4000-8000-000000000001',1)
  ) ->> 'status' = 'updated',
  'guarded edit CAS updated'
);

select pg_temp.w5_assert(
  public.msg_update_guarded(
    '48000000-0000-4000-8000-000000000301',
    '\x03','\x0102030405060708090a0b0c',1,
    (select edited_at from public.messages where id = '48000000-0000-4000-8000-000000000301'),
    null,
    private.pc_message_audience_fingerprint('48000000-0000-4000-8000-000000000201','48000000-0000-4000-8000-000000000001',1)
  ) ->> 'status' = 'already_applied',
  'exact edit retry already_applied'
);

select pg_temp.w5_assert(
  public.msg_update_guarded(
    '48000000-0000-4000-8000-000000000301',
    '\x04','\x0102030405060708090a0b0c',1,now()+interval '2 seconds',null,
    private.pc_message_audience_fingerprint('48000000-0000-4000-8000-000000000201','48000000-0000-4000-8000-000000000001',1)
  ) ->> 'status' in ('stale','conflict'),
  'concurrent edit CAS loses'
);

select pg_temp.w5_assert(
  (update public.messages set deleted_at = now() where id = '48000000-0000-4000-8000-000000000301' and sender_id = '48000000-0000-4000-8000-000000000001' returning deleted_at is not null) is true,
  'direct deleted_at unsend remains allowed'
);

reset role;

select pg_temp.w5_assert(
  has_function_privilege('authenticated','public.msg_insert_guarded(uuid,uuid,bytea,bytea,integer,text,timestamptz,text)','execute')
  and has_function_privilege('authenticated','public.msg_update_guarded(uuid,bytea,bytea,integer,timestamptz,timestamptz,text)','execute'),
  'only guarded RPCs granted to authenticated'
);
select pg_temp.w5_assert(
  not has_column_privilege('authenticated','public.messages','edited_at','UPDATE'),
  'edited_at column update revoked'
);

select 'RACE CHECKLIST: run two psql sessions on staging for send vs member/parent add/remove, identity publish/change, rotation, decide_contact_request and account deletion; verify lock order messages ROW EXCLUSIVE then conversations row then conversation_members/conversation_member_keys/family_members/profiles SHARE, and no 40P01';

rollback;
