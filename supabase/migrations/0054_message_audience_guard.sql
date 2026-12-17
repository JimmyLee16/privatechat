-- 0054_message_audience_guard.sql — W5 TOCTOU: expected audience + guarded writes
-- KHÔNG apply từ lane lên remote/local. Coordinator apply sau 0053, rồi chạy
-- scripts/qa/w5-message-audience.sql trên local/staging (single-session + races).
-- Server chỉ thấy ciphertext/public JWK; không plaintext hoặc private key.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- Không expose schema/helper qua Data API. Trigger definer (owner) là caller duy
-- nhất của các private helper; public RPC SECURITY INVOKER không cần EXECUTE chúng.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated, service_role;

-- ============ 1. Fixed lock order + canonical PCAUD01 ========================

create or replace function private.pc_message_lock_audience(p_conversation_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_conv public.conversations%rowtype;
begin
  -- Thứ tự duy nhất cho cả guarded RPC (qua trigger) và direct/dynamic writes.
  lock table public.messages in row exclusive mode;

  select c.* into v_conv
    from public.conversations c
   where c.id = p_conversation_id
   for update;
  if not found then
    raise exception 'conversation_not_found';
  end if;

  -- SHARE table locks đóng phantom insert/delete/update của audience. VOLATILE
  -- queries sau lock-wait lấy snapshot mới ở READ COMMITTED.
  lock table public.conversation_members in share mode;
  lock table public.conversation_member_keys in share mode;
  lock table public.family_members in share mode;
  lock table public.profiles in share mode;
end
$$;

create or replace function private.pc_message_p256_coordinate(p_value text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_decoded bytea;
begin
  if p_value is null
     or pg_catalog.char_length(p_value) <> 43
     or p_value !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'invalid_identity_public_key';
  end if;

  v_decoded := pg_catalog.decode(
    pg_catalog.rpad(pg_catalog.translate(p_value, '-_', '+/'), 44, '='),
    'base64'
  );
  if pg_catalog.octet_length(v_decoded) <> 32 then
    raise exception 'invalid_identity_public_key';
  end if;

  -- Canonical wire form = đúng 43 ký tự base64url không padding, decode 32B.
  -- Giữ golden PCAUD01 (B/C lặp) tương thích TS/SQL; không thêm pad-bit rule
  -- ngoài contract vì rule đó sẽ reject chính golden vector bắt buộc.
  return p_value;
end
$$;

create or replace function private.pc_message_identity_key(p_jwk jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  -- Theo contract TS/SQL: crv + canonical x/y là bắt buộc; invalid non-null
  -- là lỗi, không được degrade thành missing-key/missing-profile.
  if p_jwk is null
     or pg_catalog.jsonb_typeof(p_jwk) is distinct from 'object'
     or p_jwk ->> 'crv' is distinct from 'P-256' then
    raise exception 'invalid_identity_public_key';
  end if;
  return 'P-256.'
    || private.pc_message_p256_coordinate(p_jwk ->> 'x')
    || '.'
    || private.pc_message_p256_coordinate(p_jwk ->> 'y');
end
$$;

create or replace function private.pc_message_audience_canonical(
  p_conversation_id uuid,
  p_owner uuid,
  p_key_version integer
) returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_members text;
  v_parents text;
  v_keys text;
begin
  if p_conversation_id is null or p_owner is null
     or p_key_version is null or p_key_version <= 0 then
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
  ),
  audience_ids(uid) as (
    select uid from member_ids
    union
    select uid from parent_ids
  ),
  key_entries(uid, entry) as (
    select
      pg_catalog.lower(a.uid::text),
      case
        when p.id is null then 'missing-profile'
        when p.identity_public_key is null then 'missing-key'
        else private.pc_message_identity_key(p.identity_public_key)
      end
    from audience_ids a
    left join public.profiles p on p.id = a.uid
  )
  select
    pg_catalog.coalesce((
      select pg_catalog.string_agg(uid, ',' order by uid collate "C")
      from member_text
    ), ''),
    pg_catalog.coalesce((
      select pg_catalog.string_agg(uid, ',' order by uid collate "C")
      from parent_text
    ), ''),
    pg_catalog.coalesce((
      select pg_catalog.string_agg(uid || ':' || entry, ',' order by uid collate "C")
      from key_entries
    ), '')
  into v_members, v_parents, v_keys;

  return 'PCAUD01' || pg_catalog.chr(10)
    || 'conv=' || pg_catalog.lower(p_conversation_id::text) || pg_catalog.chr(10)
    || 'owner=' || pg_catalog.lower(p_owner::text) || pg_catalog.chr(10)
    || 'sender_key_version=' || p_key_version::text || pg_catalog.chr(10)
    || 'members=' || v_members || pg_catalog.chr(10)
    || 'parents=' || v_parents || pg_catalog.chr(10)
    || 'keys=' || v_keys;
end
$$;

create or replace function private.pc_message_audience_fingerprint(
  p_conversation_id uuid,
  p_owner uuid,
  p_key_version integer
) returns text
language sql
volatile
security definer
set search_path = ''
as $$
  select pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        private.pc_message_audience_canonical(
          p_conversation_id, p_owner, p_key_version
        ),
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );
$$;

-- ============ 2. Fail-closed audience + write gates ==========================

create or replace function private.pc_message_assert_audience(
  p_conversation_id uuid,
  p_owner uuid,
  p_key_version integer,
  p_expected text
) returns void
language plpgsql
volatile
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_latest integer;
  v_actual text;
  v_coverage_ok boolean;
begin
  if p_expected is null or p_expected !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_expected_audience';
  end if;
  if p_owner is distinct from (select auth.uid()) then
    raise exception 'unauthorized';
  end if;

  perform private.pc_message_lock_audience(p_conversation_id);

  -- pc_request_account_deletion đã giữ exclusive advisory lock cùng key tới
  -- commit. Shared lock này cho một thứ tự rõ ràng: deletion commit trước thì
  -- gate thấy job; send lock trước thì deletion request phải chờ send commit.
  perform pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtext(p_owner::text)
  );

  -- Update crypto phải giữ toàn bộ gates của insert, không chỉ sender/RLS.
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

  select max(cmk.key_version) into v_latest
    from public.conversation_member_keys cmk
   where cmk.conversation_id = p_conversation_id
     and cmk.owner_id = p_owner;
  if v_latest is null or p_key_version is distinct from v_latest then
    raise exception using errcode = 'P2001', message = 'sender_key_version_stale';
  end if;

  v_actual := private.pc_message_audience_fingerprint(
    p_conversation_id, p_owner, p_key_version
  );
  if v_actual is distinct from p_expected then
    raise exception using errcode = 'P2001', message = 'audience_fingerprint_mismatch';
  end if;

  -- Exact wrap coverage tại latest: mọi UID có published JWK (bao gồm self),
  -- không thiếu và không thừa. DB không chứng minh cùng sender key; client
  -- vẫn phải giữ crypto read-back để loại wrap đúng UID nhưng sai key.
  with audience_ids(uid) as (
    select cm.user_id
      from public.conversation_members cm
     where cm.conversation_id = p_conversation_id
    union
    select p_owner
    union
    select parent.user_id
      from public.family_members child
      join public.family_members parent
        on parent.family_id = child.family_id
       and parent.role in ('dad', 'mom')
     where child.user_id = p_owner
       and child.role = 'child'
  ), published(uid) as (
    select a.uid
      from audience_ids a
      join public.profiles p on p.id = a.uid
     where p.identity_public_key is not null
  )
  select
    not exists (
      select 1 from published pub
       where not exists (
         select 1 from public.conversation_member_keys cmk
          where cmk.conversation_id = p_conversation_id
            and cmk.owner_id = p_owner
            and cmk.audience_id = pub.uid
            and cmk.key_version = p_key_version
       )
    )
    and not exists (
      select 1 from public.conversation_member_keys cmk
       where cmk.conversation_id = p_conversation_id
         and cmk.owner_id = p_owner
         and cmk.key_version = p_key_version
         and not exists (
           select 1 from published pub where pub.uid = cmk.audience_id
         )
    )
  into v_coverage_ok;

  if v_coverage_ok is not true then
    raise exception using errcode = 'P2001', message = 'sender_key_wrap_coverage';
  end if;
end
$$;

-- ============ 3. One-shot BEFORE INSERT / crypto UPDATE trigger ==============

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
  v_expected := pg_catalog.nullif(
    pg_catalog.current_setting('privatechat.expected_audience', true), ''
  );
  -- Consume trước validation: một GUC chỉ bảo vệ đúng một row write. Multi-row
  -- hoặc statement kế tiếp không thể tái dùng fingerprint ngoài RPC.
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
    -- edited_at không còn direct column grant; chỉ RPC đặt GUC và trigger gán.
    new.edited_at := v_edited_at::timestamptz;
  end if;
  return new;
end
$$;

drop trigger if exists trg_messages_audience_insert on public.messages;
create trigger trg_messages_audience_insert
  before insert on public.messages
  for each row execute function public.pc_message_audience_trigger();

drop trigger if exists trg_messages_audience_crypto_update on public.messages;
create trigger trg_messages_audience_crypto_update
  before update of ciphertext, iv, key_version on public.messages
  for each row execute function public.pc_message_audience_trigger();

-- ============ 4. SECURITY INVOKER guarded RPCs ===============================

create or replace function public.msg_insert_guarded(
  p_id uuid,
  p_conversation_id uuid,
  p_ciphertext bytea,
  p_iv bytea,
  p_key_version integer,
  p_message_type text,
  p_created_at timestamptz,
  p_expected_audience_fingerprint text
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
begin
  if v_me is null then raise exception 'unauthorized'; end if;
  if p_id is null or p_conversation_id is null
     or p_ciphertext is null or p_iv is null
     or p_key_version is null or p_key_version <= 0
     or p_message_type is null or p_created_at is null then
    raise exception 'invalid_message';
  end if;
  if p_expected_audience_fingerprint is null
     or p_expected_audience_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_expected_audience';
  end if;

  -- Exact lost-response retry đứng TRƯỚC mọi current-audience rejection.
  select m.* into v_row from public.messages m
   where m.id = p_id and m.conversation_id = p_conversation_id
     and m.sender_id = v_me;
  if found then
    if v_row.ciphertext = p_ciphertext and v_row.iv = p_iv
       and v_row.key_version = p_key_version
       and v_row.message_type = p_message_type
       and v_row.created_at = p_created_at then
      return jsonb_build_object(
        'status', 'already_present', 'row', to_jsonb(v_row), 'reason', null
      );
    end if;
    return jsonb_build_object(
      'status', 'conflict', 'row', null, 'reason', 'id_conflict'
    );
  end if;

  perform pg_catalog.set_config('privatechat.message_edited_at', '', true);
  perform pg_catalog.set_config(
    'privatechat.expected_audience', p_expected_audience_fingerprint, true
  );
  begin
    insert into public.messages (
      id, conversation_id, sender_id, ciphertext, iv, key_version,
      message_type, created_at
    ) values (
      p_id, p_conversation_id, v_me, p_ciphertext, p_iv, p_key_version,
      p_message_type, p_created_at
    ) on conflict (id) do nothing
    returning * into v_row;
    get diagnostics v_count = row_count;
  exception when sqlstate 'P2001' then
    perform pg_catalog.set_config('privatechat.expected_audience', '', true);
    return jsonb_build_object(
      'status', 'stale', 'row', null, 'reason', sqlerrm
    );
  end;
  perform pg_catalog.set_config('privatechat.expected_audience', '', true);

  if v_count = 1 then
    return jsonb_build_object(
      'status', 'inserted', 'row', to_jsonb(v_row), 'reason', null
    );
  end if;

  -- ON CONFLICT có thể thắng race với row chưa visible ở snapshot đầu. Chỉ
  -- scoped readback; không SELECT theo ID trần nên không leak row người khác.
  select m.* into v_row from public.messages m
   where m.id = p_id and m.conversation_id = p_conversation_id
     and m.sender_id = v_me;
  if found
     and v_row.ciphertext = p_ciphertext and v_row.iv = p_iv
     and v_row.key_version = p_key_version
     and v_row.message_type = p_message_type
     and v_row.created_at = p_created_at then
    return jsonb_build_object(
      'status', 'already_present', 'row', to_jsonb(v_row), 'reason', null
    );
  end if;
  return jsonb_build_object(
    'status', 'conflict', 'row', null, 'reason', 'id_conflict'
  );
end
$$;

create or replace function public.msg_update_guarded(
  p_id uuid,
  p_ciphertext bytea,
  p_iv bytea,
  p_key_version integer,
  p_edited_at timestamptz,
  p_expected_previous_edited_at timestamptz default null,
  p_expected_audience_fingerprint text default null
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
begin
  if v_me is null then raise exception 'unauthorized'; end if;
  if p_id is null or p_ciphertext is null or p_iv is null
     or p_key_version is null or p_key_version <= 0 or p_edited_at is null then
    raise exception 'invalid_message_edit';
  end if;
  if p_expected_audience_fingerprint is null
     or p_expected_audience_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_expected_audience';
  end if;

  -- Exact retry của edit đã commit vẫn thành công sau audience drift.
  select m.* into v_row from public.messages m
   where m.id = p_id and m.sender_id = v_me;
  if found and v_row.deleted_at is null
     and v_row.ciphertext = p_ciphertext and v_row.iv = p_iv
     and v_row.key_version = p_key_version
     and v_row.edited_at = p_edited_at then
    return jsonb_build_object(
      'status', 'already_applied', 'row', to_jsonb(v_row), 'reason', null
    );
  end if;

  perform pg_catalog.set_config(
    'privatechat.expected_audience', p_expected_audience_fingerprint, true
  );
  perform pg_catalog.set_config(
    'privatechat.message_edited_at', p_edited_at::text, true
  );
  begin
    -- Một CAS UPDATE duy nhất. Không SET edited_at ở đây: trigger lấy từ GUC.
    update public.messages
       set ciphertext = p_ciphertext, iv = p_iv, key_version = p_key_version
     where id = p_id
       and sender_id = v_me
       and edited_at is not distinct from p_expected_previous_edited_at
       and deleted_at is null
    returning * into v_row;
    get diagnostics v_count = row_count;
  exception when sqlstate 'P2001' then
    perform pg_catalog.set_config('privatechat.expected_audience', '', true);
    perform pg_catalog.set_config('privatechat.message_edited_at', '', true);
    return jsonb_build_object(
      'status', 'stale', 'row', null, 'reason', sqlerrm
    );
  end;
  perform pg_catalog.set_config('privatechat.expected_audience', '', true);
  perform pg_catalog.set_config('privatechat.message_edited_at', '', true);

  if v_count = 1 then
    return jsonb_build_object(
      'status', 'updated', 'row', to_jsonb(v_row), 'reason', null
    );
  end if;

  -- Concurrent identical edit cũng là already_applied; vẫn scoped theo sender.
  select m.* into v_row from public.messages m
   where m.id = p_id and m.sender_id = v_me;
  if found and v_row.deleted_at is null
     and v_row.ciphertext = p_ciphertext and v_row.iv = p_iv
     and v_row.key_version = p_key_version
     and v_row.edited_at = p_edited_at then
    return jsonb_build_object(
      'status', 'already_applied', 'row', to_jsonb(v_row), 'reason', null
    );
  end if;
  if found and v_row.deleted_at is null
     and v_row.edited_at is distinct from p_expected_previous_edited_at then
    return jsonb_build_object(
      'status', 'stale', 'row', null, 'reason', 'edited_at_conflict'
    );
  end if;
  return jsonb_build_object(
    'status', 'conflict', 'row', null, 'reason', 'not_found_or_cas_conflict'
  );
end
$$;

-- ============ 5. Least privilege =============================================

-- Column-level grant chỉ hiệu lực sau khi revoke table-level UPDATE (0039).
-- direct unsend UPDATE(deleted_at) vẫn đi; direct edited_at/crypto write bị chặn
-- bởi grant và/hoặc trigger. Không có service-role/message-type bypass trigger.
revoke update on public.messages from authenticated, anon;
revoke update (edited_at) on public.messages from authenticated, anon;
grant update (ciphertext, iv, key_version, deleted_at)
  on public.messages to authenticated;

revoke all on function private.pc_message_lock_audience(uuid)
  from public, anon, authenticated, service_role;
revoke all on function private.pc_message_p256_coordinate(text)
  from public, anon, authenticated, service_role;
revoke all on function private.pc_message_identity_key(jsonb)
  from public, anon, authenticated, service_role;
revoke all on function private.pc_message_audience_canonical(uuid, uuid, integer)
  from public, anon, authenticated, service_role;
revoke all on function private.pc_message_audience_fingerprint(uuid, uuid, integer)
  from public, anon, authenticated, service_role;
revoke all on function private.pc_message_assert_audience(uuid, uuid, integer, text)
  from public, anon, authenticated, service_role;
revoke all on function public.pc_message_audience_trigger()
  from public, anon, authenticated, service_role;

revoke all on function public.msg_insert_guarded(
  uuid, uuid, bytea, bytea, integer, text, timestamptz, text
) from public, anon, authenticated, service_role;
revoke all on function public.msg_update_guarded(
  uuid, bytea, bytea, integer, timestamptz, timestamptz, text
) from public, anon, authenticated, service_role;
grant execute on function public.msg_insert_guarded(
  uuid, uuid, bytea, bytea, integer, text, timestamptz, text
) to authenticated;
grant execute on function public.msg_update_guarded(
  uuid, bytea, bytea, integer, timestamptz, timestamptz, text
) to authenticated;
