-- 0066_m3_resend.sql — M3-PR6: targeted resend write-path cho v3 envelopes
--
-- RFC 003 §14.3/§14.4: một recipient device có thể mất envelope vì offline/loss.
-- Control plane yêu cầu sender (hoặc oversight parent còn plaintext hợp lệ)
-- re-encrypt plaintext local thành PCENV03 copies mới cho đúng các device được
-- yêu cầu, rồi upload vào message_device_envelopes của message ĐÃ TỒN TẠI.
--
-- Khác msg_insert_guarded_v3 (0064):
--   * không tạo logical message mới;
--   * không đòi exact-set toàn bộ audience devices — resend là targeted repair;
--   * không có destination fingerprint/counter bound — không phải audited
--     history backfill (0065), chỉ là recovery write-path.
--
-- Vẫn giữ các server-side invariants quan trọng:
--   * caller lấy từ JWT sub, không tin input user id;
--   * caller phải thuộc conversation audience hiện tại (member hoặc oversight
--     parent) và phải là original sender hoặc oversight parent;
--   * logical message phải là v3 — legacy v1/v2 không nhận PCENV03 copies;
--   * mọi recipient phải là ACTIVE device thuộc user trong audience hiện tại;
--   * envelope writes đi qua cùng GUC fail-closed trigger của 0064;
--   * cùng key + cùng bytes là retry no-op, cùng key khác bytes là conflict.
--
-- QA: scripts/qa/m3-resend.sql

create schema if not exists private;

-- ============ 1. msg_envelope_resend_guarded ===================================

create or replace function public.msg_envelope_resend_guarded(
  p_message_id uuid,
  p_envelopes jsonb
) returns void
language plpgsql
volatile
security definer
set search_path = public
set lock_timeout = '3s'
as $$
declare
  v_me uuid := private.pc_backfill_caller_id();
  v_msg public.messages%rowtype;
  v_is_member boolean;
  v_is_oversight_parent boolean;
  v_env jsonb;
  v_env_count integer;
  v_uploaded_devices uuid[];
  v_device_owners uuid[];
  v_owner uuid;
  v_recipient uuid;
  v_envelope bytea;
  v_existing bytea;
  v_inserted integer;
begin
  if v_me is null then
    raise exception 'unauthorized';
  end if;

  -- Cần conversation_id trước khi lấy fixed audience lock của 0054. Row được
  -- evaluate lại theo snapshot mới cho các bảng audience sau khi lock.
  select m.* into v_msg
    from public.messages m
   where m.id = p_message_id;
  if not found then
    raise exception 'resend_message_not_found';
  end if;
  -- Fixed lock order của 0054 đóng phantom membership/family-audience mutation
  -- trong khi resend evaluate current audience. Không dùng expected fingerprint:
  -- targeted resend bind tới current audience tại chính serialization point này.
  perform private.pc_message_lock_audience(v_msg.conversation_id);

  -- "Participant" ở write-path này là conversation audience participant: member
  -- hiện tại HOẶC oversight parent của một child member hiện tại. Parent oversight
  -- thường không nằm trong conversation_members nhưng vẫn là audience hợp lệ.
  select exists (
    select 1
      from public.conversation_members cm
     where cm.conversation_id = v_msg.conversation_id
       and cm.user_id = v_me
  ) into v_is_member;

  -- Mirror is_parent_of_member (0002/0033): parent dad/mom cùng family với ít
  -- nhất một child member của conversation. Viết trực tiếp để không phụ thuộc
  -- auth.uid-pinning của public helper khi gọi từ security-definer RPC.
  select exists (
    select 1
      from public.conversation_members cm
      join public.family_members child
        on child.user_id = cm.user_id
       and child.role = 'child'
      join public.family_members parent
        on parent.family_id = child.family_id
       and parent.role in ('dad', 'mom')
       and parent.user_id = v_me
     where cm.conversation_id = v_msg.conversation_id
  ) into v_is_oversight_parent;

  if not v_is_member and not v_is_oversight_parent then
    raise exception 'resend_not_participant';
  end if;

  -- Chỉ người có khả năng giữ plaintext hợp lệ mới được phát hành thêm copies:
  -- original sender hoặc oversight parent. Member thường (recipient) không được
  -- tự re-encrypt redistribution cho devices khác qua write-path này.
  if v_msg.sender_id is distinct from v_me and not v_is_oversight_parent then
    raise exception 'resend_not_author';
  end if;

  -- message_device_envelopes là invariant của v3 fan-out (0064). Legacy v1/v2
  -- rows vẫn decrypt bằng sender-key path riêng; resend/forward-secrecy repair
  -- không được attach PCENV03 copies vào logical message legacy.
  if v_msg.envelope_version is distinct from 3 then
    raise exception 'resend_message_not_v3';
  end if;

  -- Shape validation. Resend là targeted repair nên bound chặt hơn normal fan-out:
  -- 1..20 envelopes/call. Mọi shape violation dùng một mã fail-closed duy nhất để
  -- client không phân biệt attacker-controlled malformed input bằng side channel.
  if p_envelopes is null or jsonb_typeof(p_envelopes) is distinct from 'array' then
    raise exception 'resend_envelope_shape_invalid';
  end if;
  v_env_count := jsonb_array_length(p_envelopes);
  if v_env_count = 0 or v_env_count > 20 then
    raise exception 'resend_envelope_shape_invalid';
  end if;
  if exists (
    select 1
      from jsonb_array_elements(p_envelopes) elem
     where jsonb_typeof(elem.value) is distinct from 'object'
        or elem.value ->> 'recipient_device_id' is null
        or elem.value ->> 'envelope_hex' is null
        or elem.value ->> 'envelope_hex' !~ '^([0-9a-fA-F]{2})+$'
        -- Mirror bytea cap của message_device_envelopes (32..131072 bytes) để
        -- malformed size fail bằng mã shape deterministic trước khi decode/insert.
        or pg_catalog.char_length(elem.value ->> 'envelope_hex') < 64
        or pg_catalog.char_length(elem.value ->> 'envelope_hex') > 262144
  ) then
    raise exception 'resend_envelope_shape_invalid';
  end if;

  begin
    select pg_catalog.array_agg((elem.value ->> 'recipient_device_id')::uuid)
      into v_uploaded_devices
      from jsonb_array_elements(p_envelopes) elem;
  exception when others then
    raise exception 'resend_envelope_shape_invalid';
  end;
  if v_uploaded_devices is null
     or pg_catalog.array_length(v_uploaded_devices, 1) is distinct from v_env_count then
    raise exception 'resend_envelope_shape_invalid';
  end if;
  if (
    select pg_catalog.count(*)
      from (select distinct unnest(v_uploaded_devices) as x) s
  ) <> v_env_count then
    raise exception 'resend_envelope_shape_invalid';
  end if;

  -- Serialize với device lifecycle RPCs (0062, shared vs exclusive cùng key
  -- 470047). Lock theo sorted owner ids để deterministic; user_id là immutable
  -- theo crypto_devices guard nên owner lookup trước advisory không thể đổi.
  select pg_catalog.array_agg(owner_id order by owner_id)
    into v_device_owners
    from (
      select distinct d.user_id as owner_id
        from unnest(v_uploaded_devices) as uploaded(device_id)
        join public.crypto_devices d
          on d.id = uploaded.device_id
    ) owners;
  v_device_owners := coalesce(v_device_owners, '{}'::uuid[]);

  foreach v_owner in array v_device_owners loop
    perform pg_catalog.pg_advisory_xact_lock_shared(
      pg_catalog.hashtextextended(v_owner::text, 470047)
    );
  end loop;

  -- Row-lock các uploaded device hiện hữu theo thứ tự deterministic sau advisory.
  -- Direct service mutation không qua RPC vẫn phải chờ row locks; nonexistent
  -- devices không lock được và sẽ fail ở audience check ngay dưới.
  for v_recipient in
    select distinct uploaded.device_id
      from unnest(v_uploaded_devices) as uploaded(device_id)
     order by uploaded.device_id
  loop
    perform d.id
      from public.crypto_devices d
     where d.id = v_recipient
     for update;
  end loop;

  -- Current audience của conversation: member hiện tại + oversight parent của
  -- bất kỳ child member hiện tại nào. Đây là cùng semantics is_parent_of_member;
  -- không dùng pc_dest_devices_v3 trực tiếp vì helper đó parameterize oversight
  -- theo owner/sender, còn resend repair phải bind tới audience hiện tại của conv.
  if exists (
    with member_ids(uid) as (
      select cm.user_id
        from public.conversation_members cm
       where cm.conversation_id = v_msg.conversation_id
    ),
    parent_ids(uid) as (
      select distinct parent.user_id
        from public.conversation_members cm
        join public.family_members child
          on child.user_id = cm.user_id
         and child.role = 'child'
        join public.family_members parent
          on parent.family_id = child.family_id
         and parent.role in ('dad', 'mom')
       where cm.conversation_id = v_msg.conversation_id
    ),
    audience_ids(uid) as (
      select uid from member_ids
      union
      select uid from parent_ids
    )
    select 1
      from unnest(v_uploaded_devices) as uploaded(device_id)
      left join public.crypto_devices d
        on d.id = uploaded.device_id
      left join audience_ids audience
        on audience.uid = d.user_id
     where d.id is null
        or d.status <> 'active'
        or audience.uid is null
  ) then
    raise exception 'resend_recipient_not_in_audience';
  end if;

  -- 0064 trigger fail-closed: envelope rows chỉ được insert khi GUC khớp parent
  -- message id. Resend reuse cùng write lifecycle, không mở direct path.
  perform pg_catalog.set_config(
    'privatechat.mde_write_message_id', p_message_id::text, true
  );

  for v_env in select value from jsonb_array_elements(p_envelopes) loop
    v_recipient := (v_env ->> 'recipient_device_id')::uuid;
    v_envelope := pg_catalog.decode(v_env ->> 'envelope_hex', 'hex');

    insert into public.message_device_envelopes (
      message_id, recipient_device_id, envelope
    ) values (
      p_message_id, v_recipient, v_envelope
    )
    on conflict (message_id, recipient_device_id) do nothing;
    get diagnostics v_inserted = row_count;

    if v_inserted = 0 then
      -- Lost-response retry byte-identical là safe no-op. Cùng key nhưng bytes
      -- khác là conflict thật: không overwrite copy có thể đã deliver/decrypt.
      select e.envelope into v_existing
        from public.message_device_envelopes e
       where e.message_id = p_message_id
         and e.recipient_device_id = v_recipient;
      if v_existing is distinct from v_envelope then
        raise exception 'resend_envelope_conflict';
      end if;
    end if;
  end loop;

  perform pg_catalog.set_config('privatechat.mde_write_message_id', '', true);
end
$$;

comment on function public.msg_envelope_resend_guarded(uuid, jsonb) is
  'M3 targeted resend: original sender/oversight parent thêm PCENV03 envelope copies cho active audience devices của message hiện có. Server opaque, no plaintext.';

-- ============ 2. Least privilege ==============================================

revoke all on function public.msg_envelope_resend_guarded(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.msg_envelope_resend_guarded(uuid, jsonb)
  to authenticated;

-- ============ smoke assertions ================================================

do $$
begin
  if not has_function_privilege(
    'authenticated', 'public.msg_envelope_resend_guarded(uuid,jsonb)', 'execute'
  ) then
    raise exception 'resend RPC authenticated grant missing';
  end if;
  if has_function_privilege('anon', 'public.msg_envelope_resend_guarded(uuid,jsonb)', 'execute')
     or has_function_privilege('service_role', 'public.msg_envelope_resend_guarded(uuid,jsonb)', 'execute') then
    raise exception 'resend RPC grant mismatch';
  end if;
end $$;
