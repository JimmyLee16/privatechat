-- 0063_prekey_schema.sql
-- M2-PR1 — signed/one-time prekey tables + atomic claim RPC (RFC 003 §6-7).
--
-- Tại sao RPC thay vì table writes trực tiếp:
--   * OPK claim phải single-winner dưới concurrency: nhiều initiator cùng
--     fetch bundle một device — mỗi OPK chỉ được trả cho ĐÚNG một claimant.
--     UPDATE ... WHERE id = (SELECT ... FOR UPDATE SKIP LOCKED) trong một
--     transaction đóng race đó; hai claim tuần tự không bao giờ nhận cùng key.
--   * SPK rotation là 2 write (retire cũ + insert mới) phải atomic — crash
--     giữa chừng để device không có active SPK = không ai bootstrap được.
--   * Scope check (ai được phép claim) phải evaluate trong cùng transaction
--     với claim — tách ra ngoài là TOCTOU khi relationship thay đổi.
--
-- Signature SPK (DSK) KHÔNG verify trong SQL — route verify bằng WebCrypto
-- trước khi gọi RPC (pattern 0062). RPC enforce mọi structural coherence:
-- device active, serial monotonic, validity window hợp lệ, ownership.
--
-- Claim audit: mọi bundle fetch (kể cả degraded không OPK) đều ghi audit row
-- — data cho rate limit/alert theo (claimant, target device) ở RFC 003 §7
-- và phát hiện OPK-exhaustion attack.
--
-- QA: scripts/qa/m2-prekey-schema.sql

-- ============ 1. device_signed_prekeys ======================================
create table if not exists public.device_signed_prekeys (
  -- Client-generated id: spk_id bind vào DSK signature trước khi upload,
  -- server không được tự sinh thay (pattern backup id 0061/recovery PUT).
  id uuid primary key,
  device_id uuid not null references public.crypto_devices(id) on delete cascade,
  spk_public_key jsonb not null check (jsonb_typeof(spk_public_key) = 'object'),
  -- ECDSA P-256 P1363 r||s đúng 64 bytes — domain "privatechat/signed-prekey/p256/v1".
  signature bytea not null check (octet_length(signature) = 64),
  -- Serial tăng đơn điệu per device cho rotation ordering/replay rejection.
  serial integer not null check (serial > 0),
  valid_from_unix bigint not null check (valid_from_unix > 0),
  valid_until_unix bigint not null check (valid_until_unix > 0),
  status text not null default 'active' check (status in ('active', 'retired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint device_signed_prekeys_window_valid check (valid_until_unix > valid_from_unix),
  -- Một public key không được reuse giữa các serial/device — reuse làm
  -- attribution replay của signed prekey không phân biệt được.
  constraint device_signed_prekeys_key_unique unique (spk_public_key)
);

-- Tối đa 1 active SPK per device — rotation atomic trong RPC giữ invariant.
create unique index if not exists device_signed_prekeys_one_active
  on public.device_signed_prekeys (device_id) where status = 'active';

create index if not exists device_signed_prekeys_device_idx
  on public.device_signed_prekeys (device_id, status, serial);

-- ============ 2. device_one_time_prekeys ====================================
create table if not exists public.device_one_time_prekeys (
  id uuid primary key,
  device_id uuid not null references public.crypto_devices(id) on delete cascade,
  opk_public_key jsonb not null check (jsonb_typeof(opk_public_key) = 'object'),
  status text not null default 'available' check (status in ('available', 'consumed')),
  -- Bare uuid không FK (pattern revoked_by_device_id 0059): claimant có thể
  -- bị xoá account sau đó, audit không được cascade mất.
  claimed_by uuid,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  -- OPK public key unique toàn bảng: reuse key giữa devices/batches phá
  -- single-use semantics và làm session transcript ambiguity.
  constraint device_one_time_prekeys_key_unique unique (opk_public_key),
  constraint device_one_time_prekeys_claim_coherent check (
    (status = 'consumed' and claimed_by is not null and claimed_at is not null)
    or (status = 'available' and claimed_by is null and claimed_at is null)
  )
);

create index if not exists device_one_time_prekeys_avail_idx
  on public.device_one_time_prekeys (device_id, created_at)
  where status = 'available';

-- ============ 3. prekey_bundle_claims (append-only audit) ===================
create table if not exists public.prekey_bundle_claims (
  id bigint generated always as identity primary key,
  claimant uuid not null,
  target_device_id uuid not null,
  target_user uuid not null,
  spk_id uuid,
  opk_id uuid,
  -- degraded=true: không còn OPK — bootstrap chỉ DH1..DH3, client phải ghi
  -- trạng thái degraded explicit (RFC 003 §7, decision D11).
  degraded boolean not null,
  created_at timestamptz not null default now()
);

create index if not exists prekey_bundle_claims_rate_idx
  on public.prekey_bundle_claims (claimant, target_device_id, created_at);

-- ============ 4. Guard triggers =============================================

-- SPK: key material/signature/serial immutable; active→retired one-way,
-- retired terminal. Window timestamps immutable — sửa window sau publish là
-- rewrite validity evidence.
create or replace function public.pc_signed_prekey_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.device_id is distinct from old.device_id
       or new.spk_public_key is distinct from old.spk_public_key
       or new.signature is distinct from old.signature
       or new.serial is distinct from old.serial
       or new.valid_from_unix is distinct from old.valid_from_unix
       or new.valid_until_unix is distinct from old.valid_until_unix then
      raise exception 'signed_prekey_immutable';
    end if;
    if old.status = 'retired' and new.status <> 'retired' then
      raise exception 'signed_prekey_terminal';
    end if;
    if old.status = 'active' and new.status not in ('active', 'retired') then
      raise exception 'signed_prekey_bad_transition';
    end if;
    new.updated_at := now();
    return new;
  end if;
  return null;
end;
$$;

revoke all on function public.pc_signed_prekey_guard() from public, anon, authenticated;
grant execute on function public.pc_signed_prekey_guard() to service_role;

drop trigger if exists trg_signed_prekey_guard on public.device_signed_prekeys;
create trigger trg_signed_prekey_guard
  before update on public.device_signed_prekeys
  for each row execute function public.pc_signed_prekey_guard();

-- OPK: public key immutable; available→consumed one-way qua claim RPC;
-- consumed terminal — không un-consume, không đổi claimant.
create or replace function public.pc_opk_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.device_id is distinct from old.device_id
       or new.opk_public_key is distinct from old.opk_public_key then
      raise exception 'opk_immutable';
    end if;
    if old.status = 'consumed' then
      raise exception 'opk_terminal';
    end if;
    return new;
  end if;
  return null;
end;
$$;

revoke all on function public.pc_opk_guard() from public, anon, authenticated;
grant execute on function public.pc_opk_guard() to service_role;

drop trigger if exists trg_opk_guard on public.device_one_time_prekeys;
create trigger trg_opk_guard
  before update on public.device_one_time_prekeys
  for each row execute function public.pc_opk_guard();

-- ============ 5. pc_prekey_claim_allowed — relationship scope ===============
-- RFC 003 §7: "được phép" reuse relationship scopes hiện có — approved
-- contact hai chiều, cùng family, parent oversight scope — stranger không
-- harvest được prekey bundle/device inventory. Block một chiều đủ để cắt.
create or replace function public.pc_prekey_claim_allowed(p_claimant uuid, p_target uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_claimant is null or p_target is null then
    return false;
  end if;

  -- Block bất kể chiều nào → cấm claim. Block là privacy signal mạnh hơn
  -- mọi relationship scope khác.
  if exists(
    select 1 from public.user_blocks
    where (blocker_id = p_target and blocked_id = p_claimant)
       or (blocker_id = p_claimant and blocked_id = p_target)
  ) then
    return false;
  end if;

  -- Own account: own-device copies cần session giữa các device cùng user.
  if p_claimant = p_target then
    return true;
  end if;

  -- Cùng family bất kỳ role.
  if exists(
    select 1
      from public.family_members a
      join public.family_members b using (family_id)
     where a.user_id = p_claimant and b.user_id = p_target
  ) then
    return true;
  end if;

  -- Approved contact hai chiều (child-centric model: contact được duyệt của
  -- một trong hai bên khi bên kia là child).
  if exists(
    select 1 from public.approved_contacts
    where (child_id = p_target and contact_id = p_claimant)
       or (child_id = p_claimant and contact_id = p_target)
  ) then
    return true;
  end if;

  -- Parent oversight cả hai chiều: approved contact của child cần encrypt
  -- oversight copy cho devices của parent; parent cần session ngược lại cho
  -- control/backfill flows.
  if exists(
    select 1
      from public.approved_contacts ac
      join public.family_members cfm on cfm.user_id = ac.child_id
      join public.family_members pfm on pfm.family_id = cfm.family_id
     where ac.contact_id = p_claimant
       and pfm.user_id = p_target
       and pfm.role in ('dad', 'mom')
  ) then
    return true;
  end if;
  if exists(
    select 1
      from public.approved_contacts ac
      join public.family_members cfm on cfm.user_id = ac.child_id
      join public.family_members pfm on pfm.family_id = cfm.family_id
     where ac.contact_id = p_target
       and pfm.user_id = p_claimant
       and pfm.role in ('dad', 'mom')
  ) then
    return true;
  end if;

  return false;
end;
$$;

revoke all on function public.pc_prekey_claim_allowed(uuid, uuid) from public, anon, authenticated;
grant execute on function public.pc_prekey_claim_allowed(uuid, uuid) to service_role;

-- ============ 6. pc_upload_signed_prekey — atomic rotation ==================
create or replace function public.pc_upload_signed_prekey(
  p_device_id uuid,
  p_spk_id uuid,
  p_public_key jsonb,
  p_signature bytea,
  p_serial integer,
  p_valid_from_unix bigint,
  p_valid_until_unix bigint
)
returns table(spk_id uuid, serial integer, rotated boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_device public.crypto_devices%rowtype;
  v_existing public.device_signed_prekeys%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_device_id::text, 470051));

  select * into v_device
    from public.crypto_devices
   where id = p_device_id
   for update;

  if not found then
    raise exception 'device_not_found';
  end if;
  if v_device.status <> 'active' then
    raise exception 'device_not_active';
  end if;

  -- Retry idempotent: cùng spk_id + đúng nguyên trạng → success không đổi gì.
  select * into v_existing
    from public.device_signed_prekeys
   where id = p_spk_id;

  if found then
    if v_existing.device_id = p_device_id
       and v_existing.spk_public_key = p_public_key
       and v_existing.serial = p_serial
       and v_existing.valid_from_unix = p_valid_from_unix
       and v_existing.valid_until_unix = p_valid_until_unix then
      return query select p_spk_id, p_serial, false;
      return;
    end if;
    raise exception 'spk_id_conflict';
  end if;

  -- Serial phải lớn hơn mọi serial đã publish của device — replay rotation
  -- cũ (kể cả key hợp lệ) bị reject. Client cũng reject replay serial khi
  -- fetch bundle, đây là lớp enforce phía server.
  if exists(
    select 1 from public.device_signed_prekeys spk
    where spk.device_id = p_device_id and spk.serial >= p_serial
  ) then
    raise exception 'spk_serial_rollback';
  end if;

  if p_valid_until_unix <= p_valid_from_unix then
    raise exception 'spk_window_invalid';
  end if;

  -- Atomic rotation: retire active hiện tại + insert mới trong cùng tx.
  update public.device_signed_prekeys
     set status = 'retired'
   where device_id = p_device_id and status = 'active';

  insert into public.device_signed_prekeys (
    id, device_id, spk_public_key, signature, serial,
    valid_from_unix, valid_until_unix
  ) values (
    p_spk_id, p_device_id, p_public_key, p_signature, p_serial,
    p_valid_from_unix, p_valid_until_unix
  );

  return query select p_spk_id, p_serial, true;
end;
$$;

revoke all on function public.pc_upload_signed_prekey(uuid, uuid, jsonb, bytea, integer, bigint, bigint) from public, anon, authenticated;
grant execute on function public.pc_upload_signed_prekey(uuid, uuid, jsonb, bytea, integer, bigint, bigint) to service_role;

-- ============ 7. pc_upload_one_time_prekeys — batch upload ==================
create or replace function public.pc_upload_one_time_prekeys(
  p_device_id uuid,
  -- jsonb array [{id, public_key}] — id client-generated cho idempotent retry.
  p_prekeys jsonb,
  -- Replenish batch thực tế nên ở mức chục; 200 là hard cap chống abuse.
  p_max_batch integer default 200
)
returns table(uploaded integer, skipped integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_device public.crypto_devices%rowtype;
  v_item jsonb;
  v_id uuid;
  v_key jsonb;
  v_uploaded integer := 0;
  v_skipped integer := 0;
  v_conflict boolean := false;
begin
  if jsonb_typeof(p_prekeys) <> 'array' then
    raise exception 'opk_batch_invalid';
  end if;
  if jsonb_array_length(p_prekeys) = 0 then
    raise exception 'opk_batch_empty';
  end if;
  if jsonb_array_length(p_prekeys) > p_max_batch then
    raise exception 'opk_batch_too_large';
  end if;

  select * into v_device
    from public.crypto_devices
   where id = p_device_id
   for update;

  if not found then
    raise exception 'device_not_found';
  end if;
  if v_device.status <> 'active' then
    raise exception 'device_not_active';
  end if;

  for v_item in select * from jsonb_array_elements(p_prekeys)
  loop
    v_id := (v_item->>'id')::uuid;
    v_key := v_item->'public_key';
    if v_id is null or v_key is null or jsonb_typeof(v_key) <> 'object' then
      raise exception 'opk_item_invalid';
    end if;

    -- Idempotent retry: id đã tồn tại với cùng key+device → skip; khác
    -- key/device → conflict thật, abort toàn batch (transaction rollback).
    if exists(select 1 from public.device_one_time_prekeys where id = v_id) then
      if exists(
        select 1 from public.device_one_time_prekeys
        where id = v_id and device_id = p_device_id and opk_public_key = v_key
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      v_conflict := true;
      exit;
    end if;

    insert into public.device_one_time_prekeys (id, device_id, opk_public_key)
    values (v_id, p_device_id, v_key);
    v_uploaded := v_uploaded + 1;
  end loop;

  if v_conflict then
    raise exception 'opk_id_conflict';
  end if;

  return query select v_uploaded, v_skipped;
end;
$$;

revoke all on function public.pc_upload_one_time_prekeys(uuid, jsonb, integer) from public, anon, authenticated;
grant execute on function public.pc_upload_one_time_prekeys(uuid, jsonb, integer) to service_role;

-- ============ 8. pc_claim_prekey_bundle — atomic single-winner claim ========
-- Trả bundle jsonb:
--   {
--     device: {id, account, aik_epoch, cert_serial, dak, dsk, cert payload...},
--     spk: {id, public_key, signature hex, serial, valid_from, valid_until},
--     opk: {id, public_key} | null,
--     degraded: boolean,
--     opk_available_count: integer   -- cho replenish telemetry phía owner
--   }
-- opk null + degraded=true nghĩa là bootstrap chỉ DH1..DH3 — client initiator
-- PHẢI ghi degraded explicit trong session state (decision D11, không auto
-- downgrade silently).
create or replace function public.pc_claim_prekey_bundle(
  p_claimant uuid,
  p_target_device_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_device public.crypto_devices%rowtype;
  v_spk public.device_signed_prekeys%rowtype;
  v_opk public.device_one_time_prekeys%rowtype;
  v_now bigint;
  v_available integer;
  v_degraded boolean;
begin
  -- Lock theo target device: claim là inventory mutation, serialize per
  -- device giữ ordering đơn giản; SKIP LOCKED bên dưới vẫn cần thiết vì
  -- claimant khác device không serialize qua lock này khi target khác nhau
  -- — nhưng cùng target thì lock này chính là single-winner guarantee.
  perform pg_advisory_xact_lock(hashtextextended(p_target_device_id::text, 470052));

  select * into v_device
    from public.crypto_devices
   where id = p_target_device_id;

  if not found then
    raise exception 'device_not_found';
  end if;
  if v_device.status <> 'active' then
    raise exception 'device_not_active';
  end if;

  -- Scope check TRONG transaction (TOCTOU-safe với relationship changes chỉ
  -- khi caller serialize cùng advisory key — relationship writes không giữ
  -- lock này, đây là best-effort point-in-time check, đủ cho M2 vì block/
  -- unfreeze events hiếm và session bootstrap có thể re-key).
  if not public.pc_prekey_claim_allowed(p_claimant, v_device.user_id) then
    raise exception 'claim_not_allowed';
  end if;

  v_now := floor(extract(epoch from now()))::bigint;

  -- Active SPK phải trong validity window — expired SPK không bootstrap được
  -- nữa; owner phải rotate trước. Đây là fail-closed, không silent degraded.
  select * into v_spk
    from public.device_signed_prekeys
   where device_id = p_target_device_id
     and status = 'active'
     and valid_from_unix <= v_now
     and valid_until_unix > v_now;

  if not found then
    raise exception 'no_valid_spk';
  end if;

  -- Single-winner OPK claim: SKIP LOCKED để claimant trên connection khác
  -- (lock advisory khác key không serialize được nếu target device giống
  -- nhau thì đã serialize — belt-and-suspenders cho future multi-target
  -- batch claims). Mark consumed + audit trong cùng statement chain.
  select * into v_opk
    from public.device_one_time_prekeys
   where device_id = p_target_device_id
     and status = 'available'
   order by created_at asc
   limit 1
   for update skip locked;

  if found then
    update public.device_one_time_prekeys
       set status = 'consumed',
           claimed_by = p_claimant,
           claimed_at = now()
     where id = v_opk.id;
  end if;

  v_degraded := not found;
  select count(*) into v_available
    from public.device_one_time_prekeys
   where device_id = p_target_device_id and status = 'available';

  insert into public.prekey_bundle_claims (
    claimant, target_device_id, target_user, spk_id, opk_id, degraded
  ) values (
    p_claimant, p_target_device_id, v_device.user_id, v_spk.id,
    case when v_degraded then null else v_opk.id end,
    v_degraded
  );

  return jsonb_build_object(
    'device', jsonb_build_object(
      'id', v_device.id,
      'account', v_device.user_id,
      'suite', v_device.suite,
      'aik_epoch', v_device.aik_epoch,
      'cert_serial', v_device.cert_serial,
      'dak', v_device.agreement_public_key,
      'dsk', v_device.signing_public_key,
      'cert_payload', v_device.certificate_payload,
      'cert_signature', encode(v_device.certificate_signature, 'hex')
    ),
    'spk', jsonb_build_object(
      'id', v_spk.id,
      'public_key', v_spk.spk_public_key,
      'signature', encode(v_spk.signature, 'hex'),
      'serial', v_spk.serial,
      'valid_from_unix', v_spk.valid_from_unix,
      'valid_until_unix', v_spk.valid_until_unix
    ),
    'opk', case when v_degraded then null else jsonb_build_object(
      'id', v_opk.id,
      'public_key', v_opk.opk_public_key
    ) end,
    'degraded', v_degraded,
    'opk_available_count', v_available
  );
end;
$$;

revoke all on function public.pc_claim_prekey_bundle(uuid, uuid) from public, anon, authenticated;
grant execute on function public.pc_claim_prekey_bundle(uuid, uuid) to service_role;

-- ============ 9. RLS / grants — service-role only ===========================
alter table public.device_signed_prekeys enable row level security;
alter table public.device_one_time_prekeys enable row level security;
alter table public.prekey_bundle_claims enable row level security;

-- Không có client policies: mọi access qua service-role RPCs phía trên.
-- rls_auto_enable reconcile (0033) bảo đảm không ai mở policy cho table này.
revoke all on public.device_signed_prekeys from public, anon, authenticated;
revoke all on public.device_one_time_prekeys from public, anon, authenticated;
revoke all on public.prekey_bundle_claims from public, anon, authenticated;
