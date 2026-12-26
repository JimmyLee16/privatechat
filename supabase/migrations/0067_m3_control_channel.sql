-- 0067_m3_control_channel.sql — M3-PR6: device-to-device control channel
--
-- RFC 003 §14.3/§9.3: control payloads (resend_request/session_reset/
-- ratchet_refresh/device_notice) đi trong PCENV03 envelope kind=control. Server
-- chỉ lưu opaque self-contained ciphertext + metadata routing tối thiểu; không
-- bao giờ thấy plaintext control type/content.
--
-- Trust boundary giống backfill (0065): table service-role-only, FORCE RLS, zero
-- client policies. Mọi client access đi qua 3 RPC authenticated-only dưới đây;
-- caller identity lấy từ request.jwt.claims GUC, không nhận user id làm input
-- authorization.
--
-- Realtime publication: CỐ Ý không add control_envelopes vào supabase_realtime.
-- 0064 cũng không publish message_device_envelopes; hơn nữa table này zero client
-- policies/grants nên postgres_changes không thể authorize row cho subscriber.
-- Delivery realtime cần wake-up qua channel/broadcast ngoài bảng, rồi client gọi
-- control_envelopes_fetch.
--
-- QA: scripts/qa/m3-control-channel.sql

create schema if not exists private;

-- ============ 1. control_envelopes ============================================

create table if not exists public.control_envelopes (
  id uuid primary key default gen_random_uuid(),
  recipient_device_id uuid not null references public.crypto_devices(id) on delete cascade,
  sender_device_id uuid not null references public.crypto_devices(id) on delete cascade,
  -- Client-generated logical id, plaintext vì receiver cần reconstruct AEAD AAD
  -- (conv=NIL, msg=control_id, type=control). Dedupe exact retry theo logical id.
  control_id uuid not null,
  -- PCENV03 envelope kind=control, self-contained ciphertext dạng hex.
  envelope_hex text not null,
  created_at timestamptz not null default now(),
  constraint control_envelopes_recipient_control_unique
    unique (recipient_device_id, control_id),
  -- uuid output của Postgres luôn canonical lowercase; CHECK này giữ invariant
  -- schema explicit và chặn mọi future cast/custom format không canonical.
  constraint control_envelopes_control_id_lowercase check (
    control_id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
);

comment on table public.control_envelopes is
  'M3 control channel: opaque PCENV03 kind=control envelopes per recipient device. Server không plaintext; access qua RPC only.';
comment on column public.control_envelopes.control_id is
  'Client-generated logical control id; plaintext vì receiver reconstructs AEAD AAD từ nó. Unique per recipient device.';
comment on column public.control_envelopes.envelope_hex is
  'PCENV03 kind=control self-contained ciphertext, hex-encoded; server opaque.';

create index if not exists control_envelopes_recipient_created_idx
  on public.control_envelopes (recipient_device_id, created_at);

alter table public.control_envelopes enable row level security;
alter table public.control_envelopes force row level security;

revoke all on public.control_envelopes from public, anon, authenticated, service_role;
grant select, insert, update on public.control_envelopes to service_role;

-- ============ 2. Shared helpers ===============================================

-- Caller identity lấy trực tiếp từ Supabase/PostgREST JWT claims GUC (mirror
-- pc_backfill_caller_id). Không nhận user id làm input cho authorization.
create or replace function private.pc_control_caller_id()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_claims text;
  v_sub text;
begin
  v_claims := pg_catalog.current_setting('request.jwt.claims', true);
  if v_claims is null or v_claims = '' then
    return null;
  end if;

  begin
    v_sub := v_claims::jsonb ->> 'sub';
  exception when others then
    return null;
  end;

  if v_sub is null or v_sub !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return null;
  end if;
  return v_sub::uuid;
end
$$;

-- Audience semantics của control channel: một user là audience của conversation
-- nếu là member hiện tại HOẶC là oversight parent (dad/mom cùng family với ít
-- nhất một child member). Hai user chỉ được gửi control cho nhau khi intersection
-- của audience sets khác rỗng. Self cross-device bypass ở RPC, không ở helper.
--
-- Không reuse trực tiếp public.is_conv_member/is_parent_of_member: bản hardened
-- của 0038 cố tình PIN p_uid = auth.uid(), nên không thể evaluate recipient owner
-- khác caller trong security-definer RPC. Query dưới đây mirror đúng semantics
-- member + dad/mom-of-child-member của các helper đó.
create or replace function private.pc_control_share_audience(
  p_user_a uuid,
  p_user_b uuid
) returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with audience(conv_id, user_id) as (
    select cm.conversation_id, cm.user_id
      from public.conversation_members cm
     where cm.user_id in (p_user_a, p_user_b)
    union
    select cm.conversation_id, fm_parent.user_id
      from public.conversation_members cm
      join public.family_members fm_child
        on fm_child.user_id = cm.user_id
       and fm_child.role = 'child'
      join public.family_members fm_parent
        on fm_parent.family_id = fm_child.family_id
       and fm_parent.role in ('dad', 'mom')
     where fm_parent.user_id in (p_user_a, p_user_b)
  )
  select exists (
    select 1
      from audience
     group by conv_id
    having count(distinct user_id) = 2
  )
$$;

-- ============ 3. control_envelope_insert =======================================

create or replace function public.control_envelope_insert(
  p_recipient_device_id uuid,
  p_sender_device_id uuid,
  p_control_id uuid,
  p_envelope_hex text
) returns void
language plpgsql
volatile
security definer
set search_path = public
set lock_timeout = '3s'
as $$
declare
  v_me uuid := private.pc_control_caller_id();
  v_sender public.crypto_devices%rowtype;
  v_recipient public.crypto_devices%rowtype;
  v_existing_sender uuid;
  v_existing_envelope text;
  v_row_count integer;
  v_inserted integer;
  v_lock_users uuid[];
  v_lock_user uuid;
  v_device_id uuid;
begin
  if v_me is null then
    raise exception 'unauthorized';
  end if;

  -- Validate shape sớm: control_id/envelope là client-controlled bytes length.
  -- Recipient/sender null được map về semantic device errors riêng bên dưới.
  if p_control_id is null
     or p_envelope_hex is null
     or char_length(p_envelope_hex) < 40
     or char_length(p_envelope_hex) > 16384
     or mod(char_length(p_envelope_hex), 2) <> 0
     or p_envelope_hex !~ '^[0-9a-fA-F]+$' then
    raise exception 'control_envelope_shape_invalid';
  end if;

  if p_sender_device_id is null then
    raise exception 'control_sender_device_not_owned';
  end if;
  if p_recipient_device_id is null then
    raise exception 'control_recipient_invalid';
  end if;

  -- Sender device phải thuộc caller; recipient phải tồn tại. Lookup đầu chỉ để
  -- xác định owners cho deterministic lifecycle locking — user_id là immutable
  -- theo crypto_devices guard của 0059. Active status được evaluate LẠI sau lock.
  select d.* into v_sender
    from public.crypto_devices d
   where d.id = p_sender_device_id
     and d.user_id = v_me;
  if not found then
    raise exception 'control_sender_device_not_owned';
  end if;

  select d.* into v_recipient
    from public.crypto_devices d
   where d.id = p_recipient_device_id;
  if not found then
    raise exception 'control_recipient_invalid';
  end if;

  -- Serialize với bootstrap/revoke của 0062 (shared vs exclusive cùng key
  -- 470047), theo sorted owner ids để tránh deadlock khi control đi hai chiều.
  -- Sau đó row-lock device ids theo sorted order trước khi đọc lại status.
  select pg_catalog.array_agg(owner_id order by owner_id)
    into v_lock_users
    from (
      select distinct unnest(array[v_me, v_recipient.user_id]::uuid[]) as owner_id
    ) owners;

  foreach v_lock_user in array v_lock_users loop
    perform pg_catalog.pg_advisory_xact_lock_shared(
      pg_catalog.hashtextextended(v_lock_user::text, 470047)
    );
  end loop;

  for v_device_id in
    select distinct uploaded.device_id
      from unnest(array[p_sender_device_id, p_recipient_device_id]::uuid[]) as uploaded(device_id)
     order by uploaded.device_id
  loop
    perform d.id
      from public.crypto_devices d
     where d.id = v_device_id
     for update;
  end loop;

  -- Refresh rows tại serialization point. Không auto-resolve "một device nào
  -- đó" của caller vì control ciphertext/ratchet binding là per-device.
  select d.* into v_sender
    from public.crypto_devices d
   where d.id = p_sender_device_id
     and d.user_id = v_me;
  if not found then
    raise exception 'control_sender_device_not_owned';
  end if;
  if v_sender.status <> 'active' then
    raise exception 'control_sender_device_not_active';
  end if;

  select d.* into v_recipient
    from public.crypto_devices d
   where d.id = p_recipient_device_id;
  if not found then
    raise exception 'control_recipient_invalid';
  end if;
  if v_recipient.status <> 'active' then
    raise exception 'control_recipient_invalid';
  end if;

  -- Anti-spam audience guard. Self-control cross-device của cùng account luôn
  -- được phép, kể cả account chưa share conversation nào với ai.
  if v_recipient.user_id is distinct from v_me
     and not private.pc_control_share_audience(v_me, v_recipient.user_id) then
    raise exception 'control_recipient_not_in_audience';
  end if;

  -- Serialize writes per recipient device để cap là exact ngay cả khi nhiều
  -- sender cùng flood một device. Advisory lock này không thay device lifecycle
  -- lock của 0062; nó chỉ bảo đảm count/unique retry trong channel này.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_recipient_device_id::text, 670067)
  );

  -- Byte-identical retry theo logical key là no-op, kể cả khi mailbox đã đầy.
  -- Cùng logical control_id nhưng khác sender/bytes là conflict thật.
  select e.sender_device_id, e.envelope_hex
    into v_existing_sender, v_existing_envelope
    from public.control_envelopes e
   where e.recipient_device_id = p_recipient_device_id
     and e.control_id = p_control_id;
  if found then
    if v_existing_sender is distinct from p_sender_device_id
       or pg_catalog.decode(v_existing_envelope, 'hex')
          is distinct from pg_catalog.decode(p_envelope_hex, 'hex') then
      raise exception 'control_envelope_conflict';
    end if;
    return;
  end if;

  select count(*) into v_row_count
    from public.control_envelopes e
   where e.recipient_device_id = p_recipient_device_id;
  if v_row_count >= 1000 then
    raise exception 'control_channel_full';
  end if;

  insert into public.control_envelopes (
    recipient_device_id, sender_device_id, control_id, envelope_hex
  ) values (
    p_recipient_device_id, p_sender_device_id, p_control_id, p_envelope_hex
  )
  on conflict (recipient_device_id, control_id) do nothing;
  get diagnostics v_inserted = row_count;

  -- Defense cho writer service-role ngoài RPC (không nhận advisory lock): nếu
  -- race vẫn tạo conflict thì áp đúng retry/conflict semantics sau khi đọc row.
  if v_inserted = 0 then
    select e.sender_device_id, e.envelope_hex
      into v_existing_sender, v_existing_envelope
      from public.control_envelopes e
     where e.recipient_device_id = p_recipient_device_id
       and e.control_id = p_control_id;
    if not found
       or v_existing_sender is distinct from p_sender_device_id
       or pg_catalog.decode(v_existing_envelope, 'hex')
          is distinct from pg_catalog.decode(p_envelope_hex, 'hex') then
      raise exception 'control_envelope_conflict';
    end if;
  end if;
end
$$;

-- ============ 4. control_envelopes_fetch =======================================

create or replace function public.control_envelopes_fetch(
  p_device_id uuid,
  p_limit integer default 100
) returns setof public.control_envelopes
language plpgsql
volatile
security definer
set search_path = public
set lock_timeout = '3s'
as $$
declare
  v_me uuid := private.pc_control_caller_id();
  v_device public.crypto_devices%rowtype;
  v_limit integer;
begin
  if v_me is null then
    raise exception 'unauthorized';
  end if;

  select d.* into v_device
    from public.crypto_devices d
   where d.id = p_device_id
     and d.user_id = v_me;
  if not found or v_device.status <> 'active' then
    raise exception 'unauthorized';
  end if;

  v_limit := least(greatest(coalesce(p_limit, 100), 1), 200);
  return query
    select e.*
      from public.control_envelopes e
     where e.recipient_device_id = p_device_id
     order by e.created_at asc, e.id asc
     limit v_limit;
end
$$;

-- ============ 5. control_envelope_ack ==========================================

create or replace function public.control_envelope_ack(
  p_device_id uuid,
  p_ids uuid[]
) returns integer
language plpgsql
volatile
security definer
set search_path = public
set lock_timeout = '3s'
as $$
declare
  v_me uuid := private.pc_control_caller_id();
  v_device public.crypto_devices%rowtype;
  v_deleted integer;
  v_id_count integer;
begin
  if v_me is null then
    raise exception 'unauthorized';
  end if;

  select d.* into v_device
    from public.crypto_devices d
   where d.id = p_device_id
     and d.user_id = v_me;
  if not found or v_device.status <> 'active' then
    raise exception 'unauthorized';
  end if;

  if p_ids is null then
    raise exception 'control_ack_shape_invalid';
  end if;
  v_id_count := coalesce(array_length(p_ids, 1), 0);
  if v_id_count > 200 then
    raise exception 'control_ack_batch_too_large';
  end if;

  delete from public.control_envelopes e
   where e.recipient_device_id = p_device_id
     and e.id = any(p_ids);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end
$$;

-- ============ 6. Least privilege ===============================================

revoke all on function private.pc_control_caller_id()
  from public, anon, authenticated, service_role;
revoke all on function private.pc_control_share_audience(uuid, uuid)
  from public, anon, authenticated, service_role;

-- Client-facing execution boundary giống 0065: authenticated caller được gọi,
-- authorization thật nằm trong RPC theo JWT sub + device/audience state.
revoke all on function public.control_envelope_insert(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.control_envelope_insert(uuid, uuid, uuid, text)
  to authenticated;

revoke all on function public.control_envelopes_fetch(uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.control_envelopes_fetch(uuid, integer)
  to authenticated;

revoke all on function public.control_envelope_ack(uuid, uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.control_envelope_ack(uuid, uuid[])
  to authenticated;

-- ============ smoke assertions ===============================================

do $$
begin
  if has_table_privilege('authenticated', 'public.control_envelopes', 'SELECT')
     or has_table_privilege('anon', 'public.control_envelopes', 'SELECT') then
    raise exception 'control_envelopes client table grant mismatch';
  end if;
  if not has_table_privilege('service_role', 'public.control_envelopes', 'SELECT')
     or not has_table_privilege('service_role', 'public.control_envelopes', 'INSERT')
     or not has_table_privilege('service_role', 'public.control_envelopes', 'UPDATE')
     or has_table_privilege('service_role', 'public.control_envelopes', 'DELETE') then
    raise exception 'control_envelopes service_role grant mismatch';
  end if;

  if not has_function_privilege('authenticated', 'public.control_envelope_insert(uuid,uuid,uuid,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_envelopes_fetch(uuid,integer)', 'execute')
     or not has_function_privilege('authenticated', 'public.control_envelope_ack(uuid,uuid[])', 'execute') then
    raise exception 'control RPC authenticated grant missing';
  end if;
  if has_function_privilege('anon', 'public.control_envelope_insert(uuid,uuid,uuid,text)', 'execute')
     or has_function_privilege('anon', 'public.control_envelopes_fetch(uuid,integer)', 'execute')
     or has_function_privilege('anon', 'public.control_envelope_ack(uuid,uuid[])', 'execute')
     or has_function_privilege('service_role', 'public.control_envelope_insert(uuid,uuid,uuid,text)', 'execute')
     or has_function_privilege('service_role', 'public.control_envelopes_fetch(uuid,integer)', 'execute')
     or has_function_privilege('service_role', 'public.control_envelope_ack(uuid,uuid[])', 'execute') then
    raise exception 'control RPC grant mismatch';
  end if;
end $$;
