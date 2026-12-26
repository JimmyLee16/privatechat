-- 0065_m3_backfill.sql — M3-PR5: bounded explicit parent/late-audience backfill
--
-- RFC 003 §12.4/D07: v3 history là forward-secret theo recipient device. Một
-- parent/member được approve MUỘN không có envelope copy cho messages cũ. Khi
-- product cho phép backfill, một authorized source device re-encrypt plaintext
-- local history thành PCENV03 copies mới cho devices của target user — bounded
-- theo count + time window, explicit approve/deny, TTL ngắn và audit counter.
--
-- Server vẫn chỉ thấy opaque envelopes. Table này là service-role-only; mọi
-- state transition/counter mutation đi qua security-definer RPCs dưới đây.
-- Envelope writes reuse trigger GUC fail-closed của 0064, nên direct insert vào
-- message_device_envelopes vẫn bị chặn ngoài guarded transaction.
--
-- QA: scripts/qa/m3-backfill.sql

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;

-- ============ 1. backfill_requests ============================================

create table if not exists public.backfill_requests (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  -- Late-approved audience user (parent/member) cần nhận history copies.
  target_user_id uuid not null,
  -- User có authorized source device giữ encrypted local plaintext history.
  source_user_id uuid not null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'denied', 'completed', 'expired')),
  max_count integer not null,
  since_ts timestamptz not null,
  until_ts timestamptz not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  decided_at timestamptz,
  decided_by_device_id uuid references public.crypto_devices(id),
  completed_at timestamptz,
  messages_reencrypted integer not null default 0 check (messages_reencrypted >= 0)
);

comment on table public.backfill_requests is
  'M3 bounded explicit late-audience backfill requests. Server stores metadata only; payload envelopes stay opaque.';
comment on column public.backfill_requests.messages_reencrypted is
  'Audit counter: số logical messages đã nhận backfill insert qua guarded RPC; không đếm theo envelope rows.';

create index if not exists backfill_requests_conv_created_idx
  on public.backfill_requests (conversation_id, created_at desc);
create index if not exists backfill_requests_target_status_idx
  on public.backfill_requests (target_user_id, status, created_at desc);
create index if not exists backfill_requests_source_status_idx
  on public.backfill_requests (source_user_id, status, created_at desc);
create index if not exists backfill_requests_expiry_idx
  on public.backfill_requests (expires_at)
  where status in ('pending', 'approved');

-- Zero client table policies. service_role bypass RLS theo Supabase role model;
-- FORCE là defense-in-depth nếu grant/policy bị misconfig sau này.
alter table public.backfill_requests enable row level security;
alter table public.backfill_requests force row level security;

revoke all on public.backfill_requests from public, anon, authenticated, service_role;
grant select, insert, update on public.backfill_requests to service_role;

-- ============ 2. Shared helpers ===============================================

-- Caller identity lấy trực tiếp từ Supabase/PostgREST JWT claims GUC. Không
-- nhận user id làm input cho authorization — input user ids chỉ là business data.
create or replace function private.pc_backfill_caller_id()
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

-- Lazy expiry sweep. Không cần cron: mọi RPC tự reconcile trước khi evaluate
-- request, nên expiry là fail-closed tại điểm dùng. Lưu ý transactional truth:
-- nếu RPC đó raise thì sweep trong chính call failed cũng rollback (Postgres
-- không có autonomous transaction); status expired persist ở successful RPC/sweep
-- kế tiếp, còn authorization vẫn fail-closed ngay vì expires_at được evaluate lại.
create or replace function private.pc_backfill_expire_stale()
returns void
language sql
volatile
security definer
set search_path = public
as $$
  update public.backfill_requests
     set status = 'expired'
   where status in ('pending', 'approved')
     and expires_at < now()
$$;

-- Toàn bộ ACTIVE devices của target user. Khác với pc_dest_devices_v3 của
-- normal send path: KHÔNG mở rộng sang cả conversation audience — backfill chỉ
-- được address copies tới user được approve muộn.
create or replace function private.pc_backfill_target_devices(
  p_target_user_id uuid
) returns table(device_id uuid)
language sql
volatile
security definer
set search_path = public
as $$
  select d.id
    from public.crypto_devices d
   where d.user_id = p_target_user_id
     and d.status = 'active'
$$;

-- Destination fingerprint reuse byte-exact PCDEST01 canonical format của 0064:
--   conv             = conversation của request
--   sender_device    = decided_by_device_id (authorized source device)
--   crypto_version   = 3
--   recipients       = sorted active device ids của riêng target_user
--   audience_users   = singleton target_user
-- Như vậy fingerprint bind cả scope backfill lẫn exact target-device inventory;
-- stale/revocation/device-add đều làm mismatch và client phải refetch+encrypt lại.
create or replace function private.pc_backfill_target_fingerprint(
  p_conversation_id uuid,
  p_source_device_id uuid,
  p_target_user_id uuid
) returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_devices uuid[];
begin
  select pg_catalog.array_agg(d.device_id)
    into v_devices
    from private.pc_backfill_target_devices(p_target_user_id) d;
  v_devices := pg_catalog.coalesce(v_devices, '{}'::uuid[]);

  return private.pc_dest_fingerprint_v3(
    p_conversation_id,
    p_source_device_id,
    v_devices,
    array[p_target_user_id]
  );
end
$$;

-- ============ 3. backfill_request_create =======================================

create or replace function public.backfill_request_create(
  p_conversation_id uuid,
  p_target_user_id uuid,
  p_source_user_id uuid,
  p_max_count integer,
  p_since_ts timestamptz,
  p_until_ts timestamptz
) returns uuid
language plpgsql
volatile
security definer
set search_path = public
set lock_timeout = '3s'
as $$
declare
  v_me uuid := private.pc_backfill_caller_id();
  v_id uuid;
begin
  perform private.pc_backfill_expire_stale();

  if v_me is null then
    raise exception 'unauthorized';
  end if;
  if p_conversation_id is null or p_target_user_id is null
     or p_source_user_id is null or p_max_count is null
     or p_since_ts is null or p_until_ts is null then
    raise exception 'invalid_backfill_request';
  end if;

  -- Caller phải là participant hiện tại của conversation. Không ép target là
  -- member: late-approved parent/audience đúng bản chất là chưa nằm trong conv.
  if not exists (
    select 1
      from public.conversation_members cm
     where cm.conversation_id = p_conversation_id
       and cm.user_id = v_me
  ) then
    raise exception 'not_member';
  end if;

  -- Product hard caps (mirror lib/crypto/backfill.ts): server là enforcement
  -- thật, fail-closed kể cả client bypass validation.
  if p_max_count < 1 or p_max_count > 200 then
    raise exception 'backfill_count_out_of_range';
  end if;
  if p_since_ts >= p_until_ts then
    raise exception 'backfill_window_inverted';
  end if;
  if p_until_ts - p_since_ts > interval '90 days' then
    raise exception 'backfill_window_too_large';
  end if;
  if p_target_user_id = p_source_user_id then
    raise exception 'backfill_self_target';
  end if;

  insert into public.backfill_requests (
    conversation_id, target_user_id, source_user_id,
    max_count, since_ts, until_ts, expires_at
  ) values (
    p_conversation_id, p_target_user_id, p_source_user_id,
    p_max_count, p_since_ts, p_until_ts, now() + interval '7 days'
  )
  returning id into v_id;

  return v_id;
end
$$;

-- ============ 4. backfill_request_decide =======================================

create or replace function public.backfill_request_decide(
  p_request_id uuid,
  p_source_device_id uuid,
  p_decision text
) returns void
language plpgsql
volatile
security definer
set search_path = public
set lock_timeout = '3s'
as $$
declare
  v_me uuid := private.pc_backfill_caller_id();
  v_req public.backfill_requests%rowtype;
  v_device public.crypto_devices%rowtype;
begin
  perform private.pc_backfill_expire_stale();

  if v_me is null then
    raise exception 'unauthorized';
  end if;
  if p_request_id is null or p_source_device_id is null
     or p_decision not in ('approved', 'denied') then
    raise exception 'invalid_backfill_decision';
  end if;

  select r.* into v_req
    from public.backfill_requests r
   where r.id = p_request_id
   for update;
  if not found then
    raise exception 'backfill_request_not_found';
  end if;
  if v_me is distinct from v_req.source_user_id then
    raise exception 'backfill_not_source';
  end if;

  if v_req.status = 'expired'
     or (v_req.status = 'pending' and v_req.expires_at < now()) then
    update public.backfill_requests
       set status = 'expired'
     where id = p_request_id
       and status in ('pending', 'approved');
    raise exception 'backfill_request_expired';
  end if;

  -- Serialize với bootstrap/revoke của 0062 (cùng advisory key per user):
  -- revoked/superseded không thể thắng race trong khi decision đang evaluate.
  perform pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended(v_me::text, 470047)
  );

  -- Source device phải thuộc caller và còn active. Revoked/superseded device
  -- không được authorize việc phát hành lại history.
  select d.* into v_device
    from public.crypto_devices d
   where d.id = p_source_device_id
     and d.user_id = v_me;
  if not found then
    raise exception 'backfill_device_not_owned';
  end if;
  if v_device.status <> 'active' then
    raise exception 'backfill_device_not_active';
  end if;

  -- Atomic pending → approved/denied. Concurrent double-decide chỉ một winner;
  -- retry sau khi row đã terminal là lỗi explicit, không silent no-op.
  update public.backfill_requests
     set status = p_decision,
         decided_at = now(),
         decided_by_device_id = p_source_device_id
   where id = p_request_id
     and status = 'pending'
  returning * into v_req;

  if not found then
    raise exception 'backfill_request_not_pending';
  end if;
end
$$;

-- ============ 5. backfill_envelope_insert_guarded ==============================

create or replace function public.backfill_envelope_insert_guarded(
  p_request_id uuid,
  p_message_id uuid,
  p_envelopes jsonb,
  p_expected_target_fingerprint text
) returns void
language plpgsql
volatile
security definer
set search_path = public
set lock_timeout = '3s'
as $$
declare
  v_me uuid := private.pc_backfill_caller_id();
  v_req public.backfill_requests%rowtype;
  v_msg public.messages%rowtype;
  v_env jsonb;
  v_env_count integer;
  v_uploaded_devices uuid[];
  v_recipient uuid;
  v_envelope bytea;
  v_existing bytea;
  v_inserted integer;
  v_actual_fp text;
  v_counter integer;
begin
  perform private.pc_backfill_expire_stale();

  if v_me is null then
    raise exception 'unauthorized';
  end if;
  if p_request_id is null or p_message_id is null
     or p_envelopes is null or jsonb_typeof(p_envelopes) <> 'array' then
    raise exception 'invalid_backfill_envelopes';
  end if;
  if p_expected_target_fingerprint is null
     or p_expected_target_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_expected_target_fingerprint';
  end if;

  select r.* into v_req
    from public.backfill_requests r
   where r.id = p_request_id
   for update;
  if not found then
    raise exception 'backfill_request_not_found';
  end if;
  if v_me is distinct from v_req.source_user_id then
    raise exception 'backfill_not_source';
  end if;

  if v_req.status = 'expired'
     or (v_req.status = 'approved' and v_req.expires_at < now()) then
    update public.backfill_requests
       set status = 'expired'
     where id = p_request_id
       and status in ('pending', 'approved');
    raise exception 'backfill_request_expired';
  end if;
  if v_req.status <> 'approved' then
    raise exception 'backfill_not_active';
  end if;
  if v_req.decided_by_device_id is null then
    raise exception 'backfill_not_active';
  end if;

  -- Message phải thuộc đúng conversation và nằm trong inclusive bounded window
  -- [since_ts, until_ts] đã được approve. Server enforce lại, không tin client plan.
  select m.* into v_msg
    from public.messages m
   where m.id = p_message_id;
  if not found then
    raise exception 'backfill_message_not_found';
  end if;
  if v_msg.conversation_id is distinct from v_req.conversation_id then
    raise exception 'backfill_message_wrong_conversation';
  end if;
  if v_msg.created_at < v_req.since_ts or v_msg.created_at > v_req.until_ts then
    raise exception 'backfill_message_outside_window';
  end if;

  -- Shape validation trước business enforcement. 1 logical message/call; cap
  -- 200 envelopes mirror normal fan-out RPC và là DoS bound cho jsonb input.
  v_env_count := jsonb_array_length(p_envelopes);
  if v_env_count = 0 or v_env_count > 200 then
    raise exception 'backfill_envelope_shape_invalid';
  end if;
  if exists (
    select 1
      from jsonb_array_elements(p_envelopes) elem
     where elem.value ->> 'recipient_device_id' is null
        or elem.value ->> 'envelope_hex' is null
        or elem.value ->> 'envelope_hex' !~ '^([0-9a-fA-F]{2})+$'
  ) then
    raise exception 'backfill_envelope_shape_invalid';
  end if;

  begin
    select pg_catalog.array_agg((elem->>'recipient_device_id')::uuid)
      into v_uploaded_devices
      from jsonb_array_elements(p_envelopes) elem;
  exception when others then
    raise exception 'backfill_envelope_shape_invalid';
  end;
  if v_uploaded_devices is null
     or pg_catalog.array_length(v_uploaded_devices, 1) is distinct from v_env_count then
    raise exception 'backfill_envelope_shape_invalid';
  end if;
  if (
    select pg_catalog.count(*)
      from (select distinct unnest(v_uploaded_devices) as x) s
  ) <> v_env_count then
    raise exception 'backfill_envelope_recipient_duplicate';
  end if;

  -- Serialize với device lifecycle RPCs của 0062 trước, rồi lock active target
  -- inventory. Revoke/bootstrap chờ transaction này (hoặc ngược lại), nên active
  -- status tại fingerprint/write có một serialization point rõ ràng.
  perform pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended(v_req.target_user_id::text, 470047)
  );
  perform d.id
    from public.crypto_devices d
   where d.user_id = v_req.target_user_id
     and d.status = 'active'
   for update;

  -- Điểm khác biệt security chính so với msg_insert_guarded_v3: MỌI recipient
  -- phải là ACTIVE device thuộc đúng target_user của request. Không cho phép
  -- stuff device của source/user khác vào history copies.
  if exists (
    select 1
      from unnest(v_uploaded_devices) as uploaded(device_id)
      left join public.crypto_devices d
        on d.id = uploaded.device_id
     where d.id is null
        or d.user_id is distinct from v_req.target_user_id
        or d.status <> 'active'
  ) then
    raise exception 'backfill_recipient_not_target';
  end if;

  -- Exact-set match theo đúng defense model của msg_insert_guarded_v3: đúng
  -- fingerprint chứng minh client biết inventory hiện tại, nhưng không đủ — upload
  -- cũng phải chứa đủ từng active target device, không thiếu không thừa.
  if (
    select pg_catalog.count(*)
      from (
        select unnest(v_uploaded_devices) as device_id
        except
        select d.device_id from private.pc_backfill_target_devices(v_req.target_user_id) d
      ) extra
  ) > 0 or (
    select pg_catalog.count(*)
      from (
        select d.device_id from private.pc_backfill_target_devices(v_req.target_user_id) d
        except
        select unnest(v_uploaded_devices) as device_id
      ) missing
  ) > 0 then
    raise exception 'backfill_recipient_set_mismatch';
  end if;

  v_actual_fp := private.pc_backfill_target_fingerprint(
    v_req.conversation_id,
    v_req.decided_by_device_id,
    v_req.target_user_id
  );
  if v_actual_fp is distinct from p_expected_target_fingerprint then
    raise exception 'backfill_target_fingerprint_mismatch';
  end if;

  -- Full byte-identical retry short-circuit: mọi envelope đã tồn tại đúng
  -- bytes → no-op thành công, KHÔNG consume bound budget. Retry sau
  -- lost-response là cùng một logical re-encrypt, không phải lần mới.
  -- (Mixed case không xảy ra trong thực tế: mọi call upload exact-set đầy đủ;
  -- đổi inventory → fingerprint mismatch đã chặn ở trên.)
  if (
    select pg_catalog.count(*)
      from jsonb_array_elements(p_envelopes) elem
      join public.message_device_envelopes e
        on e.message_id = p_message_id
       and e.recipient_device_id = (elem ->> 'recipient_device_id')::uuid
       and e.envelope = pg_catalog.decode(elem ->> 'envelope_hex', 'hex')
  ) = v_env_count then
    return;
  end if;

  -- Atomic count/bound update. Counter đếm logical message (1/call), không đếm
  -- envelope fan-out rows. Nếu envelope insert phía sau throw, exception rollback
  -- cả increment này trong cùng transaction/subtransaction.
  update public.backfill_requests
     set messages_reencrypted = messages_reencrypted + 1
   where id = p_request_id
     and status = 'approved'
     and messages_reencrypted < max_count
  returning messages_reencrypted into v_counter;

  if not found then
    if v_req.status <> 'approved' then
      raise exception 'backfill_not_active';
    end if;
    raise exception 'backfill_bound_exceeded';
  end if;

  -- 0064 trigger fail-closed: envelope rows chỉ được insert khi GUC one-shot
  -- khớp parent message id. Backfill reuse cùng write lifecycle, không mở direct path.
  perform pg_catalog.set_config(
    'privatechat.mde_write_message_id', p_message_id::text, true
  );

  for v_env in select value from jsonb_array_elements(p_envelopes) loop
    v_recipient := (v_env->>'recipient_device_id')::uuid;
    v_envelope := pg_catalog.decode(v_env->>'envelope_hex', 'hex');

    insert into public.message_device_envelopes (
      message_id, recipient_device_id, envelope
    ) values (
      p_message_id, v_recipient, v_envelope
    )
    on conflict (message_id, recipient_device_id) do nothing;
    get diagnostics v_inserted = row_count;

    if v_inserted = 0 then
      -- Lost-response retry byte-identical là safe no-op. Cùng key nhưng bytes
      -- khác là conflict thật: không overwrite copy đã audit/ack.
      select e.envelope into v_existing
        from public.message_device_envelopes e
       where e.message_id = p_message_id
         and e.recipient_device_id = v_recipient;
      if v_existing is distinct from v_envelope then
        raise exception 'backfill_envelope_conflict';
      end if;
    end if;
  end loop;

  perform pg_catalog.set_config('privatechat.mde_write_message_id', '', true);
end
$$;

-- ============ 6. backfill_request_complete =====================================

create or replace function public.backfill_request_complete(
  p_request_id uuid,
  p_source_device_id uuid
) returns void
language plpgsql
volatile
security definer
set search_path = public
set lock_timeout = '3s'
as $$
declare
  v_me uuid := private.pc_backfill_caller_id();
  v_req public.backfill_requests%rowtype;
begin
  perform private.pc_backfill_expire_stale();

  if v_me is null then
    raise exception 'unauthorized';
  end if;
  if p_request_id is null or p_source_device_id is null then
    raise exception 'invalid_backfill_completion';
  end if;

  select r.* into v_req
    from public.backfill_requests r
   where r.id = p_request_id
   for update;
  if not found then
    raise exception 'backfill_request_not_found';
  end if;
  if v_me is distinct from v_req.source_user_id then
    raise exception 'backfill_not_source';
  end if;
  if v_req.status = 'expired'
     or (v_req.status = 'approved' and v_req.expires_at < now()) then
    update public.backfill_requests
       set status = 'expired'
     where id = p_request_id
       and status in ('pending', 'approved');
    raise exception 'backfill_request_expired';
  end if;

  -- Complete phải đến từ device thuộc source account. Decision device đã được
  -- bind vào fingerprint; completion không yêu cầu cùng device vì source có thể
  -- revoke/rotate giữa execution, nhưng ownership vẫn bắt buộc.
  if not exists (
    select 1
      from public.crypto_devices d
     where d.id = p_source_device_id
       and d.user_id = v_me
  ) then
    raise exception 'backfill_device_not_owned';
  end if;

  update public.backfill_requests
     set status = 'completed',
         completed_at = now()
   where id = p_request_id
     and status = 'approved'
  returning * into v_req;

  if not found then
    raise exception 'backfill_not_active';
  end if;
end
$$;

-- ============ 7. Least privilege ===============================================

-- ============ x. backfill_requests_mine =====================================
-- Read path cho source device: các request đang chờ mình quyết định/execute.
-- Bảng là service-role-only nên mọi read đều qua RPC; trả về ít nhất cần
-- thiết cho UX pending list (pending/approved của chính caller).

create or replace function public.backfill_requests_mine()
returns setof public.backfill_requests
language plpgsql
volatile
security definer
set search_path = public
set lock_timeout = '3s'
as $$
declare
  v_me uuid := private.pc_backfill_caller_id();
begin
  perform private.pc_backfill_expire_stale();
  if v_me is null then
    raise exception 'unauthorized';
  end if;
  return query
    select r.*
      from public.backfill_requests r
     where r.source_user_id = v_me
       and r.status in ('pending', 'approved')
     order by r.created_at asc;
end
$$;

revoke all on function private.pc_backfill_caller_id()
  from public, anon, authenticated, service_role;
revoke all on function private.pc_backfill_expire_stale()
  from public, anon, authenticated, service_role;
revoke all on function private.pc_backfill_target_devices(uuid)
  from public, anon, authenticated, service_role;
revoke all on function private.pc_backfill_target_fingerprint(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;

-- Client-facing execution boundary giống msg_insert_guarded_v3: authenticated
-- caller được gọi, nhưng authorization thật nằm trong RPC theo JWT sub + row state.
revoke all on function public.backfill_request_create(
  uuid, uuid, uuid, integer, timestamptz, timestamptz
) from public, anon, authenticated, service_role;
grant execute on function public.backfill_request_create(
  uuid, uuid, uuid, integer, timestamptz, timestamptz
) to authenticated;

revoke all on function public.backfill_request_decide(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.backfill_request_decide(uuid, uuid, text)
  to authenticated;

revoke all on function public.backfill_envelope_insert_guarded(uuid, uuid, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function public.backfill_envelope_insert_guarded(uuid, uuid, jsonb, text)
  to authenticated;

revoke all on function public.backfill_request_complete(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.backfill_request_complete(uuid, uuid)
  to authenticated;

revoke all on function public.backfill_requests_mine()
  from public, anon, authenticated, service_role;
grant execute on function public.backfill_requests_mine()
  to authenticated;

-- ============ smoke assertions ===============================================
do $$
begin
  if has_table_privilege('authenticated', 'public.backfill_requests', 'SELECT')
     or has_table_privilege('anon', 'public.backfill_requests', 'SELECT') then
    raise exception 'backfill_requests client table grant mismatch';
  end if;
  if not has_table_privilege('service_role', 'public.backfill_requests', 'SELECT')
     or not has_table_privilege('service_role', 'public.backfill_requests', 'INSERT')
     or not has_table_privilege('service_role', 'public.backfill_requests', 'UPDATE')
     or has_table_privilege('service_role', 'public.backfill_requests', 'DELETE') then
    raise exception 'backfill_requests service_role grant mismatch';
  end if;

  if not has_function_privilege('authenticated', 'public.backfill_request_create(uuid,uuid,uuid,integer,timestamptz,timestamptz)', 'execute')
     or not has_function_privilege('authenticated', 'public.backfill_request_decide(uuid,uuid,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.backfill_envelope_insert_guarded(uuid,uuid,jsonb,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.backfill_request_complete(uuid,uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.backfill_requests_mine()', 'execute') then
    raise exception 'backfill RPC authenticated grant missing';
  end if;
  if has_function_privilege('anon', 'public.backfill_request_create(uuid,uuid,uuid,integer,timestamptz,timestamptz)', 'execute')
     or has_function_privilege('anon', 'public.backfill_request_decide(uuid,uuid,text)', 'execute')
     or has_function_privilege('anon', 'public.backfill_envelope_insert_guarded(uuid,uuid,jsonb,text)', 'execute')
     or has_function_privilege('anon', 'public.backfill_request_complete(uuid,uuid)', 'execute')
     or has_function_privilege('service_role', 'public.backfill_request_create(uuid,uuid,uuid,integer,timestamptz,timestamptz)', 'execute')
     or has_function_privilege('service_role', 'public.backfill_request_decide(uuid,uuid,text)', 'execute')
     or has_function_privilege('service_role', 'public.backfill_envelope_insert_guarded(uuid,uuid,jsonb,text)', 'execute')
     or has_function_privilege('service_role', 'public.backfill_request_complete(uuid,uuid)', 'execute') then
    raise exception 'backfill RPC grant mismatch';
  end if;
end $$;
