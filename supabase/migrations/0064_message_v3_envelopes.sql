-- 0064_message_v3_envelopes.sql — M3-PR1: per-device envelope schema + guarded v3 write
--
-- RFC 003 §11.2–11.4:
--   * messages giữ logical metadata; v3 rows không dùng ciphertext/iv/key_version.
--   * message_device_envelopes chứa PCENV03 self-contained envelope per recipient device.
--   * Guarded RPC insert logical message + envelopes trong MỘT transaction, đóng
--     TOCTOU và ngăn thêm/thiếu device envelope ngoài expected audience.
--   * Recipient chỉ đọc envelope của chính device mình (parent oversight tự nhiên
--     vì parent devices có copy riêng address tới parent).
--
-- Layered defense:
--   1. Trigger messages (0054, replace ở đây) branch theo envelope_version:
--      v1/v2 = PCAUD01 legacy path nguyên vẹn; v3 = PCAUD02 (không sender key).
--   2. Trigger envelopes: mọi insert phải đi qua GUC one-shot do RPC đặt —
--      direct insert fail-closed kể cả khi RLS/grant bị misconfig sau này.
--   3. RPC validate server-side: sender device active + sở hữu, audience users,
--      exact recipient-device set match (không thừa không thiếu), fingerprints.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;

-- ============ 1. messages version columns + coherence =========================

alter table public.messages
  add column if not exists envelope_version smallint not null default 2
    check (envelope_version in (1, 2, 3));
alter table public.messages
  add column if not exists sender_device_id uuid
    references public.crypto_devices(id) on delete cascade;

alter table public.messages alter column ciphertext drop not null;
alter table public.messages alter column iv drop not null;
alter table public.messages alter column key_version drop not null;

-- Nullable ambiguity đóng bằng check theo version: v1/v2 đủ crypto columns và
-- không có device ref; v3 ngược lại. Legacy rows đều envelope_version=2 nên
-- constraint pass trên dữ liệu hiện hữu.
alter table public.messages
  add constraint messages_envelope_version_coherent check (
    (
      envelope_version in (1, 2)
      and ciphertext is not null
      and iv is not null
      and key_version is not null
      and key_version > 0
      and sender_device_id is null
    )
    or (
      envelope_version = 3
      and ciphertext is null
      and iv is null
      and key_version is null
      and sender_device_id is not null
    )
  );

create index if not exists messages_sender_device_idx
  on public.messages (sender_device_id) where envelope_version = 3;

-- ============ 2. message_device_envelopes =====================================

create table if not exists public.message_device_envelopes (
  message_id uuid not null references public.messages(id) on delete cascade,
  recipient_device_id uuid not null references public.crypto_devices(id) on delete cascade,
  -- PCENV03 self-contained bytes. Cap 128KiB: v3 payloads là message JSON,
  -- attachment bytes KHÔNG nằm trong envelope (chỉ descriptor encrypted).
  envelope bytea not null check (octet_length(envelope) between 32 and 131072),
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  deleted_at timestamptz,
  primary key (message_id, recipient_device_id)
);

create index if not exists mde_recipient_created_idx
  on public.message_device_envelopes (recipient_device_id, created_at desc);

alter table public.message_device_envelopes enable row level security;

-- crypto_devices là service-role only (0059) nên policy không thể subquery
-- trực tiếp — cần security definer helper theo pattern is_conv_member.
create or replace function public.pc_is_device_owner(p_device_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.crypto_devices d
     where d.id = p_device_id
       and d.user_id = (select auth.uid())
  )
$$;

create or replace function public.pc_is_message_sender(p_message_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.messages m
     where m.id = p_message_id
       and m.sender_id = (select auth.uid())
       and m.envelope_version = 3
  )
$$;

-- Recipient đọc envelope của chính device mình. Parent oversight KHÔNG cần
-- cross-user exception: copy của parent address tới device do parent sở hữu.
create policy mde_select_own_device on public.message_device_envelopes
  for select to authenticated
  using (public.pc_is_device_owner(recipient_device_id));

-- Insert chỉ cho sender của parent message; trigger GUC bên dưới chặt hơn nữa.
create policy mde_insert_message_sender on public.message_device_envelopes
  for insert to authenticated
  with check (public.pc_is_message_sender(message_id));

-- Không có update/delete client policy: delivered_at/lifecycle qua service
-- hoặc RPC sau này; delete cascade theo messages.

-- Table-level grants: select/insert cho authenticated (RLS + trigger vẫn là
-- enforcement layer thật). Không grant update/delete — lifecycle service-only.
grant select on public.message_device_envelopes to authenticated;
grant insert on public.message_device_envelopes to authenticated;

-- ============ 3. Envelope write trigger — GUC one-shot fail-closed ============

create or replace function public.mde_guard_trigger()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_allowed uuid;
begin
  v_allowed := pg_catalog.nullif(
    pg_catalog.current_setting('privatechat.mde_write_message_id', true), ''
  )::uuid;
  if v_allowed is null or v_allowed is distinct from new.message_id then
    raise exception 'mde_direct_write_forbidden';
  end if;
  return new;
end
$$;

drop trigger if exists trg_mde_guard_insert on public.message_device_envelopes;
create trigger trg_mde_guard_insert
  before insert on public.message_device_envelopes
  for each row execute function public.mde_guard_trigger();

-- ============ 4. PCAUD02 — audience fingerprint cho v3 ========================
-- v3 không dùng sender key: fingerprint chỉ bind conv/owner/members/parents.
-- Device-level binding nằm ở PCDEST01 (RPC), không trong audience fingerprint.

create or replace function private.pc_message_audience_canonical_v3(
  p_conversation_id uuid,
  p_owner uuid
) returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_members text;
  v_parents text;
begin
  if p_conversation_id is null or p_owner is null then
    raise exception 'invalid_audience_input';
  end if;

  with member_ids(uid) as (
    select cm.user_id
      from public.conversation_members cm
     where cm.conversation_id = p_conversation_id
    union
    select p_owner
  ),
  parent_ids(uid) as (
    select distinct parent.user_id
      from public.family_members child
      join public.family_members parent
        on parent.family_id = child.family_id
       and parent.role in ('dad', 'mom')
     where child.user_id = p_owner
       and child.role = 'child'
  ),
  member_text(uid) as (
    select pg_catalog.lower(uid::text) from member_ids
  ),
  parent_text(uid) as (
    select pg_catalog.lower(uid::text) from parent_ids
  )
  select
    pg_catalog.coalesce((
      select pg_catalog.string_agg(uid, ',' order by uid collate "C")
      from member_text
    ), ''),
    pg_catalog.coalesce((
      select pg_catalog.string_agg(uid, ',' order by uid collate "C")
      from parent_text
    ), '')
  into v_members, v_parents;

  return 'PCAUD02' || pg_catalog.chr(10)
    || 'conv=' || pg_catalog.lower(p_conversation_id::text) || pg_catalog.chr(10)
    || 'owner=' || pg_catalog.lower(p_owner::text) || pg_catalog.chr(10)
    || 'members=' || v_members || pg_catalog.chr(10)
    || 'parents=' || v_parents;
end
$$;

create or replace function private.pc_message_audience_fingerprint_v3(
  p_conversation_id uuid,
  p_owner uuid
) returns text
language sql
volatile
security definer
set search_path = ''
as $$
  select pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        private.pc_message_audience_canonical_v3(p_conversation_id, p_owner),
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );
$$;

-- ============ 5. Assert audience v3 (gates giống legacy, không key version) ===

create or replace function private.pc_message_assert_audience_v3(
  p_conversation_id uuid,
  p_owner uuid,
  p_expected text
) returns void
language plpgsql
volatile
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_actual text;
begin
  if p_expected is null or p_expected !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_expected_audience';
  end if;
  if p_owner is distinct from (select auth.uid()) then
    raise exception 'unauthorized';
  end if;

  perform private.pc_message_lock_audience(p_conversation_id);
  perform pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtext(p_owner::text)
  );

  if not public.is_conv_member(p_conversation_id, p_owner) then
    raise exception 'not_member';
  end if;
  if public.is_quiet_blocked(p_owner) then
    raise exception 'quiet_hours_blocked';
  end if;
  if public.is_blocked_in_dm(p_conversation_id, p_owner) then
    raise exception 'dm_blocked';
  end if;
  if public.is_conv_approval_pending(p_conversation_id) then
    raise exception 'approval_pending';
  end if;
  if public.pc_account_deletion_active(p_owner) then
    raise exception 'account_deletion_active';
  end if;

  v_actual := private.pc_message_audience_fingerprint_v3(p_conversation_id, p_owner);
  if v_actual is distinct from p_expected then
    raise exception using errcode = 'P2001', message = 'audience_fingerprint_mismatch';
  end if;
end
$$;

-- ============ 6. Replace messages trigger — branch theo envelope_version ======

create or replace function public.pc_message_audience_trigger()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_expected text;
  v_edited_at text;
begin
  if new.envelope_version = 3 then
    -- v3: GUC riêng, consume-once, fingerprint PCAUD02.
    v_expected := pg_catalog.nullif(
      pg_catalog.current_setting('privatechat.expected_audience_v3', true), ''
    );
    perform pg_catalog.set_config('privatechat.expected_audience_v3', '', true);
    if v_expected is null or v_expected !~ '^[0-9a-f]{64}$' then
      raise exception 'invalid_expected_audience';
    end if;
    if new.sender_id is distinct from (select auth.uid()) then
      raise exception 'unauthorized';
    end if;
    perform private.pc_message_assert_audience_v3(
      new.conversation_id, new.sender_id, v_expected
    );
    return new;
  end if;

  -- v1/v2 legacy path nguyên vẹn từ 0054.
  v_expected := pg_catalog.nullif(
    pg_catalog.current_setting('privatechat.expected_audience', true), ''
  );
  perform pg_catalog.set_config('privatechat.expected_audience', '', true);
  if v_expected is null or v_expected !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_expected_audience';
  end if;
  if new.sender_id is distinct from (select auth.uid()) then
    raise exception 'unauthorized';
  end if;

  perform private.pc_message_assert_audience(
    new.conversation_id, new.sender_id, new.key_version, v_expected
  );

  if tg_op = 'UPDATE' then
    v_edited_at := pg_catalog.nullif(
      pg_catalog.current_setting('privatechat.message_edited_at', true), ''
    );
    perform pg_catalog.set_config('privatechat.message_edited_at', '', true);
    if v_edited_at is null then
      raise exception 'invalid_message_edited_at';
    end if;
    new.edited_at := v_edited_at::timestamptz;
  end if;
  return new;
end
$$;

-- ============ 7. PCDEST01 — recipient-device destination fingerprint ==========
-- RFC 003 §11.3. Server tự compute audience users + active device set; client
-- commit fingerprint của view của mình — mismatch = stale, client phải refetch
-- rồi encrypt lại. Exact-set match trong RPC chặn omit/extra envelope.

create or replace function private.pc_dest_devices_v3(
  p_conversation_id uuid,
  p_owner uuid
) returns table(device_id uuid)
language sql
volatile
security definer
set search_path = ''
as $$
  with member_ids(uid) as (
    select cm.user_id
      from public.conversation_members cm
     where cm.conversation_id = p_conversation_id
    union
    select p_owner
  ),
  parent_ids(uid) as (
    select distinct parent.user_id
      from public.family_members child
      join public.family_members parent
        on parent.family_id = child.family_id
       and parent.role in ('dad', 'mom')
     where child.user_id = p_owner
       and child.role = 'child'
  ),
  audience_ids(uid) as (
    select uid from member_ids
    union
    select uid from parent_ids
  )
  select d.id
    from public.crypto_devices d
    join audience_ids a on a.uid = d.user_id
   where d.status = 'active';
$$;

create or replace function private.pc_dest_canonical_v3(
  p_conversation_id uuid,
  p_sender_device_id uuid,
  p_recipient_device_ids uuid[],
  p_audience_user_ids uuid[]
) returns text
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  v_recipients text;
  v_audience text;
begin
  select pg_catalog.string_agg(pg_catalog.lower(x::text), ',' order by pg_catalog.lower(x::text) asc)
    into v_recipients
    from (select distinct unnest(p_recipient_device_ids) as x) s;
  select pg_catalog.string_agg(pg_catalog.lower(x::text), ',' order by pg_catalog.lower(x::text) asc)
    into v_audience
    from (select distinct unnest(p_audience_user_ids) as x) s;

  return 'PCDEST01' || pg_catalog.chr(10)
    || 'conv=' || pg_catalog.lower(p_conversation_id::text) || pg_catalog.chr(10)
    || 'sender_device=' || pg_catalog.lower(p_sender_device_id::text) || pg_catalog.chr(10)
    || 'crypto_version=3' || pg_catalog.chr(10)
    || 'recipients=' || pg_catalog.coalesce(v_recipients, '') || pg_catalog.chr(10)
    || 'audience_users=' || pg_catalog.coalesce(v_audience, '');
end
$$;

create or replace function private.pc_dest_fingerprint_v3(
  p_conversation_id uuid,
  p_sender_device_id uuid,
  p_recipient_device_ids uuid[],
  p_audience_user_ids uuid[]
) returns text
language sql
immutable
security definer
set search_path = ''
as $$
  select pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        private.pc_dest_canonical_v3(
          p_conversation_id, p_sender_device_id,
          p_recipient_device_ids, p_audience_user_ids
        ),
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );
$$;

-- ============ 8. msg_insert_guarded_v3 =========================================

create or replace function public.msg_insert_guarded_v3(
  p_id uuid,
  p_conversation_id uuid,
  p_message_type text,
  p_created_at timestamptz,
  p_sender_device_id uuid,
  p_envelopes jsonb,
  p_expected_audience_fingerprint text,
  p_expected_destination_fingerprint text
) returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_me uuid := auth.uid();
  v_row public.messages%rowtype;
  v_count integer;
  v_sender_device public.crypto_devices%rowtype;
  v_recipient_devices uuid[];
  v_audience_users uuid[];
  v_uploaded_devices uuid[];
  v_actual_dest_fp text;
  v_env jsonb;
  v_env_count integer;
  v_envelope bytea;
  v_recipient uuid;
  v_inserted_envs integer := 0;
begin
  if v_me is null then raise exception 'unauthorized'; end if;
  if p_id is null or p_conversation_id is null
     or p_message_type is null or p_created_at is null
     or p_sender_device_id is null or p_envelopes is null
     or jsonb_typeof(p_envelopes) <> 'array' then
    raise exception 'invalid_message';
  end if;
  if p_expected_audience_fingerprint is null
     or p_expected_audience_fingerprint !~ '^[0-9a-f]{64}$'
     or p_expected_destination_fingerprint is null
     or p_expected_destination_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_expected_audience';
  end if;

  -- Exact lost-response retry trước mọi rejection: cùng message id của chính
  -- sender, so byte-exact mọi envelope.
  select m.* into v_row from public.messages m
   where m.id = p_id and m.conversation_id = p_conversation_id
     and m.sender_id = v_me;
  if found then
    if v_row.envelope_version = 3
       and v_row.sender_device_id = p_sender_device_id
       and v_row.message_type = p_message_type
       and v_row.created_at = p_created_at
       and (
         select pg_catalog.count(*) from public.message_device_envelopes e
          where e.message_id = p_id
       ) = jsonb_array_length(p_envelopes)
       and not exists (
         select 1
           from jsonb_array_elements(p_envelopes) elem
          where not exists (
            select 1 from public.message_device_envelopes e
             where e.message_id = p_id
               and e.recipient_device_id = (elem->>'recipient_device_id')::uuid
               and e.envelope = pg_catalog.decode(elem->>'envelope_hex', 'hex')
          )
       ) then
      return jsonb_build_object(
        'status', 'already_present', 'row', to_jsonb(v_row), 'reason', null
      );
    end if;
    return jsonb_build_object(
      'status', 'conflict', 'row', null, 'reason', 'id_conflict'
    );
  end if;

  -- Sender device phải active + thuộc sender. Revoked/superseded fail-closed
  -- kể cả khi client lỡ encrypt cho nó.
  select d.* into v_sender_device from public.crypto_devices d
   where d.id = p_sender_device_id and d.user_id = v_me;
  if not found then
    return jsonb_build_object(
      'status', 'rejected', 'row', null, 'reason', 'sender_device_not_owned'
    );
  end if;
  if v_sender_device.status <> 'active' then
    return jsonb_build_object(
      'status', 'rejected', 'row', null, 'reason', 'sender_device_not_active'
    );
  end if;

  -- Parse + validate envelope list shape trước khi đụng business logic.
  v_env_count := jsonb_array_length(p_envelopes);
  if v_env_count = 0 or v_env_count > 200 then
    return jsonb_build_object(
      'status', 'rejected', 'row', null, 'reason', 'envelope_count_invalid'
    );
  end if;
  begin
    select pg_catalog.array_agg((elem->>'recipient_device_id')::uuid)
      into v_uploaded_devices
      from jsonb_array_elements(p_envelopes) elem;
  exception when others then
    return jsonb_build_object(
      'status', 'rejected', 'row', null, 'reason', 'envelope_shape_invalid'
    );
  end;
  if v_uploaded_devices is null
     or pg_catalog.array_length(v_uploaded_devices, 1) is distinct from v_env_count then
    return jsonb_build_object(
      'status', 'rejected', 'row', null, 'reason', 'envelope_shape_invalid'
    );
  end if;
  -- Duplicate recipient trong upload → reject ngay.
  if (
    select pg_catalog.count(*)
    from (select distinct unnest(v_uploaded_devices) as x) s
  ) <> v_env_count then
    return jsonb_build_object(
      'status', 'rejected', 'row', null, 'reason', 'envelope_recipient_duplicate'
    );
  end if;

  -- Server-computed audience users + active recipient device set.
  select pg_catalog.array_agg(d.device_id)
    into v_recipient_devices
    from private.pc_dest_devices_v3(p_conversation_id, v_me) d;
  v_recipient_devices := pg_catalog.coalesce(v_recipient_devices, '{}'::uuid[]);

  with member_ids(uid) as (
    select cm.user_id from public.conversation_members cm
     where cm.conversation_id = p_conversation_id
    union select v_me
  ),
  parent_ids(uid) as (
    select distinct parent.user_id
      from public.family_members child
      join public.family_members parent
        on parent.family_id = child.family_id
       and parent.role in ('dad', 'mom')
     where child.user_id = v_me and child.role = 'child'
  )
  select pg_catalog.array_agg(uid) into v_audience_users
    from (select uid from member_ids union select uid from parent_ids) s;
  v_audience_users := pg_catalog.coalesce(v_audience_users, '{}'::uuid[]);

  -- Destination fingerprint mismatch = view của client stale → client refetch
  -- và encrypt lại. Trả 'stale' thay vì raise để retry logic phân biệt được.
  v_actual_dest_fp := private.pc_dest_fingerprint_v3(
    p_conversation_id, p_sender_device_id, v_recipient_devices, v_audience_users
  );
  if v_actual_dest_fp is distinct from p_expected_destination_fingerprint then
    return jsonb_build_object(
      'status', 'stale', 'row', null, 'reason', 'destination_fingerprint_mismatch'
    );
  end if;

  -- Exact-set match: uploaded recipients phải trùng khớp server-computed set,
  -- không thiếu (honest-child oversight) không thừa (không stuff device lạ).
  if (
    select pg_catalog.count(*)
    from (select unnest(v_uploaded_devices) except select unnest(v_recipient_devices)) missing
  ) > 0 or (
    select pg_catalog.count(*)
    from (select unnest(v_recipient_devices) except select unnest(v_uploaded_devices)) extra
  ) > 0 then
    return jsonb_build_object(
      'status', 'stale', 'row', null, 'reason', 'recipient_set_mismatch'
    );
  end if;

  -- Insert message + envelopes trong cùng transaction. Trigger messages validate
  -- audience fingerprint (GUC); trigger envelopes chặn write ngoài GUC window.
  perform pg_catalog.set_config(
    'privatechat.expected_audience_v3', p_expected_audience_fingerprint, true
  );
  perform pg_catalog.set_config(
    'privatechat.mde_write_message_id', p_id::text, true
  );
  begin
    insert into public.messages (
      id, conversation_id, sender_id, ciphertext, iv, key_version,
      message_type, created_at, envelope_version, sender_device_id
    ) values (
      p_id, p_conversation_id, v_me, null, null, null,
      p_message_type, p_created_at, 3, p_sender_device_id
    )
    returning * into v_row;

    for v_env in select value from jsonb_array_elements(p_envelopes) loop
      v_recipient := (v_env->>'recipient_device_id')::uuid;
      v_envelope := pg_catalog.decode(v_env->>'envelope_hex', 'hex');
      insert into public.message_device_envelopes (
        message_id, recipient_device_id, envelope
      ) values (p_id, v_recipient, v_envelope);
      v_inserted_envs := v_inserted_envs + 1;
    end loop;
  exception when sqlstate 'P2001' then
    perform pg_catalog.set_config('privatechat.mde_write_message_id', '', true);
    return jsonb_build_object(
      'status', 'stale', 'row', null, 'reason', sqlerrm
    );
  end;
  perform pg_catalog.set_config('privatechat.mde_write_message_id', '', true);

  return jsonb_build_object(
    'status', 'inserted',
    'row', to_jsonb(v_row),
    'reason', null,
    'envelopes_inserted', v_inserted_envs
  );
end
$$;

-- ============ 9. Least privilege =============================================

revoke all on function public.mde_guard_trigger()
  from public, anon, authenticated, service_role;
revoke all on function public.pc_is_device_owner(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.pc_is_message_sender(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.pc_is_device_owner(uuid) to authenticated;
grant execute on function public.pc_is_message_sender(uuid) to authenticated;
revoke all on function private.pc_message_audience_canonical_v3(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function private.pc_message_audience_fingerprint_v3(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function private.pc_message_assert_audience_v3(uuid, uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function private.pc_dest_devices_v3(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function private.pc_dest_canonical_v3(uuid, uuid, uuid[], uuid[])
  from public, anon, authenticated, service_role;
revoke all on function private.pc_dest_fingerprint_v3(uuid, uuid, uuid[], uuid[])
  from public, anon, authenticated, service_role;

revoke all on function public.msg_insert_guarded_v3(
  uuid, uuid, text, timestamptz, uuid, jsonb, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.msg_insert_guarded_v3(
  uuid, uuid, text, timestamptz, uuid, jsonb, text, text
) to authenticated;

comment on table public.message_device_envelopes is
  'M3 per-device PCENV03 envelope copies cho messages envelope_version=3. Server opaque, không plaintext.';
