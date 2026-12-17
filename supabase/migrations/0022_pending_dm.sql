-- 0022_pending_dm.sql — conv DM chờ ba mẹ duyệt (approval-gated conversations)
--
-- Bug cũ: "Đang chờ ba mẹ duyệt" chỉ là trạng thái suy ra ở client — không ai
-- INSERT contact_requests → parent không có gì để duyệt, flow chết từ đầu.
--
-- Thiết kế mới: con bấm contact chưa duyệt → get_or_create_dm tạo conv THẬT
-- với approval_pending=true (chỉ con là member — peer chưa thấy gì, không key
-- leak) + contact_request(conversation_id=conv) → push-notify webhook báo ba
-- mẹ. Duyệt → approve route add contact vào conv + clear flag. Từ chối → conv
-- vẫn locked, con bấm lại → request mới trên cùng conv (dm_key dedup).
-- Đã duyệt (approved_contacts) → gate pass → DM bình thường, không hỏi lại.

-- ============ conversations.approval_pending ============
alter table conversations
  add column if not exists approval_pending boolean not null default false;

-- ============ helper: conv đang chờ duyệt? (definer — row có thể vô hình) ==
create or replace function is_conv_approval_pending(p_conv uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select approval_pending from conversations where id = p_conv),
    false)
$$;

-- ============ msg_insert: deny conv chờ duyệt ============
-- UI cũng ẩn composer, đây là server-side guard (child là member duy nhất nên
-- technically gửi được — chặn cho chắc: tin vào conv 1 mình vô nghĩa + rác
-- ciphertext).
drop policy if exists msg_insert on public.messages;
create policy msg_insert on public.messages
  for insert to authenticated
  with check (
    is_conv_member(conversation_id)
    and sender_id = auth.uid()
    and not is_quiet_blocked(auth.uid())
    and not is_blocked_in_dm(conversation_id, auth.uid())
    and not is_conv_approval_pending(conversation_id));

-- ============ chống duplicate pending request (double-tap / race) ===========
-- denied/approved không tính → con xin lại sau từ chối vẫn được.
create unique index if not exists contact_requests_pending_uniq
  on contact_requests (child_id, contact_id, conversation_id)
  where status = 'pending';

-- ============ get_or_create_dm: tạo gated conv thay vì not_allowed ==========
create or replace function get_or_create_dm(p_peer uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_key text;
  v_conv uuid;
  v_pending boolean;
  v_peer_name text;
  v_peer_emoji text;
begin
  if v_me is null then raise exception 'unauthorized'; end if;
  if p_peer is null or p_peer = v_me then raise exception 'invalid_peer'; end if;

  -- pair-block: một chiều block cũng chặn DM (rule 0017)
  if exists(
    select 1 from user_blocks b
    where (b.blocker_id = v_me and b.blocked_id = p_peer)
       or (b.blocked_id = v_me and b.blocker_id = p_peer)
  ) then
    raise exception 'blocked';
  end if;

  v_key := least(v_me::text, p_peer::text) || ':' || greatest(v_me::text, p_peer::text);

  select id, approval_pending into v_conv, v_pending
    from conversations where dm_key = v_key;

  -- Conv CHỜ DUYỆT đã tồn tại cho cặp này:
  if v_conv is not null and v_pending then
    if exists(
      select 1 from contact_requests
      where conversation_id = v_conv and child_id = v_me
    ) then
      -- Request của MÌNH: đảm bảo member row (phòng mình đã rời) + nếu request
      -- mới nhất bị denied → tạo pending mới (xin lại) trên cùng conv.
      insert into conversation_members (conversation_id, user_id, role)
      values (v_conv, v_me, 'admin')
      on conflict (conversation_id, user_id) do nothing;
      if not exists(
        select 1 from contact_requests
        where conversation_id = v_conv and child_id = v_me
          and status = 'pending'
      ) then
        insert into contact_requests (child_id, contact_id, conversation_id)
        values (v_me, p_peer, v_conv);
      end if;
      return v_conv;
    else
      -- Peer/người ngoài gọi vào conv chờ duyệt của người khác → không add.
      raise exception 'pending_approval';
    end if;
  end if;

  -- child gate — giữ nguyên luật cm_insert: cùng family tin tưởng ngầm,
  -- adult↔adult tự do, child chỉ với contact đã duyệt.
  if not (
    same_family(v_me, p_peer)
    or (not is_child(v_me) and not is_child(p_peer))
    or (is_child(v_me) and is_approved_contact(v_me, p_peer))
    or (is_child(p_peer) and is_approved_contact(p_peer, v_me))
  ) then
    if not is_child(v_me) then
      -- Adult → unapproved child: request phải do con khởi xướng.
      raise exception 'not_allowed';
    end if;
    if v_conv is not null then
      -- Conv thật tồn tại mà gate fail (vd mình rời trước khi bị gỡ duyệt —
      -- edge hiếm): không biến conv sống thành pending.
      raise exception 'not_allowed';
    end if;

    -- CON TẠO CONV CHỜ DUYỆT: chỉ mình là member; peer join sau khi ba mẹ
    -- duyệt (approve route). Denormalize tên/emoji peer vào conv vì pending
    -- conv không có peer member để UI resolve.
    select display_name, avatar_emoji into v_peer_name, v_peer_emoji
      from profiles where id = p_peer;
    insert into conversations
      (id, type, dm_key, created_by, name, avatar_emoji, approval_pending)
    values
      (gen_random_uuid(), 'dm', v_key, v_me, v_peer_name, v_peer_emoji, true)
    returning id into v_conv;
    insert into conversation_members (conversation_id, user_id, role)
    values (v_conv, v_me, 'admin');
    insert into contact_requests (child_id, contact_id, conversation_id)
    values (v_me, p_peer, v_conv);
    return v_conv;
  end if;

  -- Gate pass → logic cũ y nguyên (0020).
  if v_conv is not null then
    insert into conversation_members (conversation_id, user_id, role)
    values (v_conv, v_me, 'admin'), (v_conv, p_peer, 'member')
    on conflict (conversation_id, user_id) do nothing;
    return v_conv;
  end if;

  begin
    insert into conversations (id, type, dm_key, created_by)
    values (gen_random_uuid(), 'dm', v_key, v_me)
    returning id into v_conv;
  exception when unique_violation then
    select id into v_conv from conversations where dm_key = v_key;
  end;

  insert into conversation_members (conversation_id, user_id, role)
  values (v_conv, v_me, 'admin'), (v_conv, p_peer, 'member')
  on conflict (conversation_id, user_id) do nothing;
  return v_conv;
end
$$;

-- ============ realtime authz: req:* — postgres_changes contact_requests ====
-- Private channel (PRIVATE_CHANNELS=true) → Realtime Authorization check
-- realtime.messages: thiếu policy thì subscribe bị CHANNEL_ERROR ngay khi join.
--   req:me:{uid}   — chính chủ (con) theo dõi request của mình → unlock conv
--   req:fam:{fid}  — member family (parent) theo dõi request của các con
-- Row-level scope vẫn do RLS của contact_requests quyết (cr_select).
create policy realtime_req_pgc_select on realtime.messages
  for select to authenticated
  using (
    extension = 'postgres_changes'
    and (select realtime.topic()) like 'req:%'
    and (
      (
        (select realtime.topic()) like 'req:me:%'
        and split_part((select realtime.topic()), ':', 3)
            ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and split_part((select realtime.topic()), ':', 3)::uuid = auth.uid()
      )
      or (
        (select realtime.topic()) like 'req:fam:%'
        and split_part((select realtime.topic()), ':', 3)
            ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and is_family_member(
              split_part((select realtime.topic()), ':', 3)::uuid)
      )
    ));
