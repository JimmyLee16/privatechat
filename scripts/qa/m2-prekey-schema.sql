-- M2-PR1 QA — prekey schema + upload/rotation/claim RPCs.
-- LOCAL/STAGING ONLY sau khi apply 0059+0062+0063; KHÔNG production.
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/qa/m2-prekey-schema.sql
-- Fixture rollback toàn bộ. PGlite single-connection: true concurrency test
-- cần staging 2 sessions; file này cover sequential single-winner semantics,
-- idempotency, scope enforcement, immutability, rotation atomicity.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

create or replace function pg_temp.m2_assert(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'M2 ASSERT FAILED: %', p_label; end if;
  raise notice 'PASS: %', p_label;
end $$;

create or replace function pg_temp.m2_expect_error(
  p_sql text, p_code text, p_label text
) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    raise exception 'khong co loi';
  exception when others then
    if position('M2 ASSERT FAILED' in sqlerrm) > 0 then
      raise;
    end if;
    if position(p_code in sqlerrm) = 0 then
      raise exception 'M2 ASSERT FAILED: % — mong %, nhan: %', p_label, p_code, sqlerrm;
    end if;
    raise notice 'PASS: % (%)', p_label, p_code;
  end;
end $$;

-- Test-only key shapes (không phải key thật — SQL layer chỉ cần shape/uniqueness).
create or replace function pg_temp.m2_key(p_n integer)
returns jsonb language sql immutable as $$
  select (jsonb_build_object(
    'kty','EC','crv','P-256',
    'x', 'wUxIWekOVEcnb9XNp5cvZDCxsYFx_5-wCy27DExy-' || lpad(p_n::text, 3, '0'),
    'y', 'SoobbGWvML4aRnwJ_QVkS76PCcR8cf8mAhJy6yfx' || lpad(p_n::text, 3, '0'),
    'ext', true, 'key_ops', jsonb_build_array()
  ))
$$;

create or replace function pg_temp.m2_aik()
returns jsonb language sql immutable as $$
  select '{"kty":"EC","crv":"P-256","x":"l_1W4krlRYSDeMvgO1IYUGmKXaQlGd_uP9M0jH2TZ24","y":"gmqPLKERoxXit1lrCaYhFH98ZAlv2t6pcV5ALrbTXsk","ext":true,"key_ops":[]}'::jsonb
$$;

-- Cert payload khớp mirror-shape trigger của 0059. Window cert dùng số cố
-- định trong quá khứ/tương lai xa vì trigger chỉ check coherence, không check now.
create or replace function pg_temp.m2_cert(
  p_account uuid, p_device uuid, p_epoch integer, p_serial integer, p_keyn integer
) returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'v', 1,
    'suite', 'pc-dr-p256-v1',
    'account', p_account::text,
    'device', p_device::text,
    'aik_epoch', p_epoch,
    'cert_serial', p_serial,
    'dak', pg_temp.m2_key(p_keyn),
    'dsk', pg_temp.m2_key(p_keyn + 100),
    'created_at', 1730000000,
    'expires_at', 1760000000,
    'capabilities', jsonb_build_array('env-v3', 'pc-dr-p256-v1')
  )
$$;

-- ============ Fixtures ======================================================
-- Users: owner (device owner), claimant (approved contact), stranger,
-- familymate, blocked_one.
insert into auth.users(id) values
  ('10000000-0000-0000-0000-0000000000a1'),
  ('10000000-0000-0000-0000-0000000000b1'),
  ('10000000-0000-0000-0000-0000000000c1'),
  ('10000000-0000-0000-0000-0000000000d1'),
  ('10000000-0000-0000-0000-0000000000e1'),
  ('10000000-0000-0000-0000-0000000000f1');

-- Family: owner + familymate cùng family; claimant là stranger về family.
insert into public.families(id) values ('20000000-0000-0000-0000-000000000001')
on conflict do nothing;
insert into public.family_members(family_id, user_id, role) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a1', 'dad'),
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000d1', 'family_member');

-- claimant là approved contact của owner (owner giả lập role child cho scope test).
insert into public.approved_contacts(child_id, contact_id) values
  ('10000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-0000000000b1');

-- blocked_one bị owner block.
insert into public.user_blocks(blocker_id, blocked_id) values
  ('10000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-0000000000e1');

-- Owner security state + device qua bootstrap RPC (reuse 0062 path).
do $$
begin
  perform public.bootstrap_crypto_device(
    '10000000-0000-0000-0000-0000000000a1',
    '30000000-0000-0000-0000-0000000000a1',
    null, 'test',
    pg_temp.m2_aik(), pg_temp.m2_key(1), pg_temp.m2_key(101),
    pg_temp.m2_cert('10000000-0000-0000-0000-0000000000a1','30000000-0000-0000-0000-0000000000a1',1,1,1),
    decode(repeat('aa', 64), 'hex'),
    1, 1, 1730000000, 1760000000
  );
end $$;

select pg_temp.m2_assert(
  exists(select 1 from public.crypto_devices where id = '30000000-0000-0000-0000-0000000000a1'),
  'fixture device tồn tại'
);

-- ============ 1. SPK upload + rotation ======================================
-- Upload đầu tiên serial 1.
do $$
declare r record;
begin
  select * into r from public.pc_upload_signed_prekey(
    '30000000-0000-0000-0000-0000000000a1',
    '40000000-0000-0000-0000-000000000001',
    pg_temp.m2_key(10), decode(repeat('bb',64),'hex'),
    1, (floor(extract(epoch from now()))::bigint - 3600), (floor(extract(epoch from now()))::bigint + 90*24*3600)
  );
  if r.spk_id is null then raise exception 'upload spk khong tra row'; end if;
end $$;

select pg_temp.m2_assert(
  (select count(*) from public.device_signed_prekeys
   where device_id = '30000000-0000-0000-0000-0000000000a1' and status = 'active') = 1,
  'spk đầu tiên active'
);

-- Retry nguyên trạng idempotent.
do $$
declare r record;
begin
  select * into r from public.pc_upload_signed_prekey(
    '30000000-0000-0000-0000-0000000000a1',
    '40000000-0000-0000-0000-000000000001',
    pg_temp.m2_key(10), decode(repeat('bb',64),'hex'),
    1, (floor(extract(epoch from now()))::bigint - 3600), (floor(extract(epoch from now()))::bigint + 90*24*3600)
  );
  if r.rotated then raise exception 'retry phai khong rotated'; end if;
end $$;

select pg_temp.m2_assert(true, 'spk retry idempotent');

-- Retry khác material → conflict.
select pg_temp.m2_expect_error(
  format($$select * from public.pc_upload_signed_prekey(
    '30000000-0000-0000-0000-0000000000a1',
    '40000000-0000-0000-0000-000000000001',
    pg_temp.m2_key(11), decode(repeat('bb',64),'hex'),
    1, (floor(extract(epoch from now()))::bigint - 3600), (floor(extract(epoch from now()))::bigint + 90*24*3600))$$),
  'spk_id_conflict', 'spk retry khác material → conflict'
);

-- Serial rollback reject.
select pg_temp.m2_expect_error(
  format($$select * from public.pc_upload_signed_prekey(
    '30000000-0000-0000-0000-0000000000a1',
    '40000000-0000-0000-0000-000000000002',
    pg_temp.m2_key(11), decode(repeat('bb',64),'hex'),
    1, (floor(extract(epoch from now()))::bigint - 3600), (floor(extract(epoch from now()))::bigint + 90*24*3600))$$),
  'spk_serial_rollback', 'serial rollback reject'
);

-- Rotation serial 2: cũ retired + mới active atomic.
do $$
begin
  perform public.pc_upload_signed_prekey(
    '30000000-0000-0000-0000-0000000000a1',
    '40000000-0000-0000-0000-000000000002',
    pg_temp.m2_key(11), decode(repeat('cc',64),'hex'),
    2, (floor(extract(epoch from now()))::bigint - 3600), (floor(extract(epoch from now()))::bigint + 90*24*3600)
  );
end $$;

select pg_temp.m2_assert(
  (select status from public.device_signed_prekeys where id = '40000000-0000-0000-0000-000000000001') = 'retired'
  and (select status from public.device_signed_prekeys where id = '40000000-0000-0000-0000-000000000002') = 'active',
  'rotation atomic: cũ retired, mới active'
);

select pg_temp.m2_assert(
  (select count(*) from public.device_signed_prekeys
   where device_id = '30000000-0000-0000-0000-0000000000a1' and status = 'active') = 1,
  'invariant 1 active SPK per device sau rotation'
);

-- Immutability: không sửa key material.
select pg_temp.m2_expect_error(
  $$update public.device_signed_prekeys set spk_public_key = pg_temp.m2_key(99)
    where id = '40000000-0000-0000-0000-000000000002'$$,
  'signed_prekey_immutable', 'spk key material immutable'
);

-- Retired terminal: không un-retire.
select pg_temp.m2_expect_error(
  $$update public.device_signed_prekeys set status = 'active'
    where id = '40000000-0000-0000-0000-000000000001'$$,
  'signed_prekey_terminal', 'retired spk terminal'
);

-- ============ 2. OPK batch upload ===========================================
do $$
declare r record;
begin
  select * into r from public.pc_upload_one_time_prekeys(
    '30000000-0000-0000-0000-0000000000a1',
    jsonb_build_array(
      jsonb_build_object('id','50000000-0000-0000-0000-000000000001','public_key',pg_temp.m2_key(20)),
      jsonb_build_object('id','50000000-0000-0000-0000-000000000002','public_key',pg_temp.m2_key(21)),
      jsonb_build_object('id','50000000-0000-0000-0000-000000000003','public_key',pg_temp.m2_key(22))
    )
  );
  if r.uploaded <> 3 then raise exception 'uploaded phai = 3, nhan %', r.uploaded; end if;
end $$;

select pg_temp.m2_assert(true, 'opk batch upload 3 keys');

-- Idempotent retry: skip đúng, không duplicate.
do $$
declare r record;
begin
  select * into r from public.pc_upload_one_time_prekeys(
    '30000000-0000-0000-0000-0000000000a1',
    jsonb_build_array(
      jsonb_build_object('id','50000000-0000-0000-0000-000000000001','public_key',pg_temp.m2_key(20)),
      jsonb_build_object('id','50000000-0000-0000-0000-000000000004','public_key',pg_temp.m2_key(23))
    )
  );
  if r.uploaded <> 1 or r.skipped <> 1 then
    raise exception 'uploaded=1 skipped=1 mong doi, nhan %/%', r.uploaded, r.skipped;
  end if;
end $$;

select pg_temp.m2_assert(true, 'opk batch retry idempotent skip');

-- Conflict: cùng id khác key → toàn batch rollback.
select pg_temp.m2_expect_error(
  format($$select * from public.pc_upload_one_time_prekeys(
    '30000000-0000-0000-0000-0000000000a1',
    jsonb_build_array(
      jsonb_build_object('id','50000000-0000-0000-0000-000000000002','public_key',pg_temp.m2_key(99))
    ))$$),
  'opk_id_conflict', 'opk id reuse khác key → conflict'
);

select pg_temp.m2_assert(
  (select count(*) from public.device_one_time_prekeys
   where device_id = '30000000-0000-0000-0000-0000000000a1' and status = 'available') = 4,
  'available count đúng sau uploads (4 keys)'
);

-- ============ 3. Claim single-winner + degraded =============================
-- Claim 1 (claimant = approved contact): phải nhận OPK đầu tiên (oldest).
do $$
declare v_bundle jsonb;
begin
  v_bundle := public.pc_claim_prekey_bundle(
    '10000000-0000-0000-0000-0000000000b1',
    '30000000-0000-0000-0000-0000000000a1'
  );
  if (v_bundle->>'degraded')::boolean then raise exception 'claim 1 khong duoc degraded'; end if;
  if v_bundle->'opk'->>'id' <> '50000000-0000-0000-0000-000000000001' then
    raise exception 'claim 1 phai nhan opk oldest, nhan %', v_bundle->'opk'->>'id';
  end if;
  if v_bundle->'spk'->>'id' <> '40000000-0000-0000-0000-000000000002' then
    raise exception 'claim phai tra active spk serial 2';
  end if;
  if v_bundle->'device'->>'account' <> '10000000-0000-0000-0000-0000000000a1' then
    raise exception 'bundle device account mismatch';
  end if;
end $$;

select pg_temp.m2_assert(true, 'claim 1 nhận oldest OPK + active SPK');

-- Claim 2: OPK khác — single-winner guarantee tuần tự.
do $$
declare v_bundle jsonb;
begin
  v_bundle := public.pc_claim_prekey_bundle(
    '10000000-0000-0000-0000-0000000000b1',
    '30000000-0000-0000-0000-0000000000a1'
  );
  if v_bundle->'opk'->>'id' = '50000000-0000-0000-0000-000000000001' then
    raise exception 'claim 2 KHONG duoc nhan lai opk da consumed';
  end if;
  if (v_bundle->>'degraded')::boolean then raise exception 'claim 2 khong duoc degraded'; end if;
end $$;

select pg_temp.m2_assert(true, 'claim 2 nhận OPK khác — không reuse consumed');

-- Audit rows cả 2 claims.
select pg_temp.m2_assert(
  (select count(*) from public.prekey_bundle_claims
   where claimant = '10000000-0000-0000-0000-0000000000b1'
     and target_device_id = '30000000-0000-0000-0000-0000000000a1') = 2,
  'audit rows ghi cả 2 claims'
);

-- Tiêu hết OPK (2 còn lại) rồi claim thứ 5 → degraded.
do $$
begin
  perform public.pc_claim_prekey_bundle('10000000-0000-0000-0000-0000000000b1','30000000-0000-0000-0000-0000000000a1');
  perform public.pc_claim_prekey_bundle('10000000-0000-0000-0000-0000000000b1','30000000-0000-0000-0000-0000000000a1');
end $$;

do $$
declare v_bundle jsonb;
begin
  v_bundle := public.pc_claim_prekey_bundle(
    '10000000-0000-0000-0000-0000000000b1',
    '30000000-0000-0000-0000-0000000000a1'
  );
  if not (v_bundle->>'degraded')::boolean then
    raise exception 'claim khi het opk phai degraded';
  end if;
  if v_bundle->'opk' is not null and v_bundle->'opk' <> 'null'::jsonb then
    raise exception 'degraded claim khong duoc co opk';
  end if;
  if v_bundle->'spk' is null then
    raise exception 'degraded claim van phai co spk';
  end if;
end $$;

select pg_temp.m2_assert(true, 'claim hết OPK → degraded nhưng vẫn có SPK');

-- Audit row degraded được ghi.
select pg_temp.m2_assert(
  exists(select 1 from public.prekey_bundle_claims where degraded = true),
  'audit ghi degraded claim'
);

-- Consumed OPK terminal: không un-consume.
select pg_temp.m2_expect_error(
  $$update public.device_one_time_prekeys set status = 'available', claimed_by = null, claimed_at = null
    where id = '50000000-0000-0000-0000-000000000001'$$,
  'opk_terminal', 'consumed opk terminal'
);

-- ============ 4. Scope enforcement ==========================================
-- Stranger (không family, không contact) → reject.
select pg_temp.m2_expect_error(
  $$select public.pc_claim_prekey_bundle(
    '10000000-0000-0000-0000-0000000000c1',
    '30000000-0000-0000-0000-0000000000a1')$$,
  'claim_not_allowed', 'stranger claim reject'
);

-- Blocked user → reject dù có thể có scope khác.
select pg_temp.m2_expect_error(
  $$select public.pc_claim_prekey_bundle(
    '10000000-0000-0000-0000-0000000000e1',
    '30000000-0000-0000-0000-0000000000a1')$$,
  'claim_not_allowed', 'blocked user claim reject'
);

-- Family member → allowed.
do $$
declare v_bundle jsonb;
begin
  v_bundle := public.pc_claim_prekey_bundle(
    '10000000-0000-0000-0000-0000000000d1',
    '30000000-0000-0000-0000-0000000000a1'
  );
  if v_bundle is null then raise exception 'family claim phai thanh cong'; end if;
end $$;

select pg_temp.m2_assert(true, 'family member claim allowed');

-- Own account (own-device copies) → allowed.
do $$
begin
  perform public.pc_claim_prekey_bundle(
    '10000000-0000-0000-0000-0000000000a1',
    '30000000-0000-0000-0000-0000000000a1'
  );
end $$;

select pg_temp.m2_assert(true, 'own account claim allowed');

-- Device không tồn tại → device_not_found.
select pg_temp.m2_expect_error(
  $$select public.pc_claim_prekey_bundle(
    '10000000-0000-0000-0000-0000000000b1',
    '30000000-0000-0000-0000-0000000000ff')$$,
  'device_not_found', 'claim device không tồn tại reject'
);

-- ============ 5. Expired SPK fail-closed ====================================
-- Rotate sang SPK đã hết hạn (window trong quá khứ) → claim reject.
do $$
begin
  perform public.pc_upload_signed_prekey(
    '30000000-0000-0000-0000-0000000000a1',
    '40000000-0000-0000-0000-000000000003',
    pg_temp.m2_key(30), decode(repeat('dd',64),'hex'),
    3, 1600000000, 1600000100
  );
end $$;

select pg_temp.m2_expect_error(
  $$select public.pc_claim_prekey_bundle(
    '10000000-0000-0000-0000-0000000000b1',
    '30000000-0000-0000-0000-0000000000a1')$$,
  'no_valid_spk', 'expired spk → claim fail-closed'
);

-- Rotate lại SPK valid để không ảnh hưởng tests khác.
do $$
begin
  perform public.pc_upload_signed_prekey(
    '30000000-0000-0000-0000-0000000000a1',
    '40000000-0000-0000-0000-000000000004',
    pg_temp.m2_key(31), decode(repeat('ee',64),'hex'),
    4, (floor(extract(epoch from now()))::bigint - 3600), (floor(extract(epoch from now()))::bigint + 90*24*3600)
  );
end $$;

-- ============ 6. Grants regression ==========================================
select pg_temp.m2_assert(
  has_function_privilege('service_role','public.pc_upload_signed_prekey(uuid,uuid,jsonb,bytea,integer,bigint,bigint)','EXECUTE')
  and has_function_privilege('service_role','public.pc_upload_one_time_prekeys(uuid,jsonb,integer)','EXECUTE')
  and has_function_privilege('service_role','public.pc_claim_prekey_bundle(uuid,uuid)','EXECUTE')
  and not has_function_privilege('authenticated','public.pc_claim_prekey_bundle(uuid,uuid)','EXECUTE')
  and not has_function_privilege('authenticated','public.pc_upload_signed_prekey(uuid,uuid,jsonb,bytea,integer,bigint,bigint)','EXECUTE')
  and not has_function_privilege('anon','public.pc_claim_prekey_bundle(uuid,uuid)','EXECUTE'),
  'prekey RPCs service-role only');

select pg_temp.m2_assert(
  not has_table_privilege('authenticated','public.device_signed_prekeys','SELECT')
  and not has_table_privilege('authenticated','public.device_one_time_prekeys','SELECT')
  and not has_table_privilege('authenticated','public.prekey_bundle_claims','SELECT')
  and not has_table_privilege('anon','public.device_signed_prekeys','SELECT'),
  'prekey tables không có client access');

rollback;
