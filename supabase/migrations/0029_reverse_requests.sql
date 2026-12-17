-- 0029_reverse_requests.sql — contact request 2 chiều + duyệt cả 2 phía (con↔con)
--
-- Bug (a): adult bấm DM con chưa duyệt → get_or_create_dm raise 'not_allowed'
-- (0022:109-111) → không có conv, không có contact_requests → DB webhook
-- không chạy → ba mẹ của con KHÔNG nhận push, flow chết kín.
-- Bug (b): con A DM con B tạo request 1 chiều (child_id=A, 0022:131) → ba mẹ
-- B không được hỏi; approve route upsert HAI member + clear approval_pending
-- ngay khi ba mẹ A duyệt → B có DM active dù ba mẹ B chưa đồng ý (lỗ hổng
-- cross-approval).
--
-- Fix:
-- 1. get_or_create_dm — request NGƯỢC CHIỀU / HAI CHIỀU:
--    • adult → con (T2): tạo conv approval_pending + đủ 2 member + request
--      (child_id=con, contact_id=adult) → ba mẹ PHÍA CON được hỏi + push
--      (thay cho raise 'not_allowed').
--    • con ↔ con (T3): request HAI CHIỀU (A,B)+(B,A) trên cùng conv — conv
--      chỉ mở khi ba mẹ CẢ HAI phía duyệt (approve route chỉ clear
--      approval_pending khi conv hết request pending — T4).
--    • con → adult (T1): giữ nguyên 0022.
--    • member của conv chờ duyệt mở lại được (không còn 'pending_approval').
-- 2. request_group_member(conv, user) — RPC group-add: member chưa duyệt tạo
--    request theo từng phía con, scope theo conversation (T6). Approve /
--    not-needed → client tự insert member row bình thường.
-- 3. Approve route (app code): chỉ clear approval_pending khi conv HẾT
--    request pending (T4).
-- 4. Reject route (app code): mirror-deny — từ chối 1 chiều thì chiều ngược
--    cũng denied (T5) → phía còn lại không thể duyệt đơn phương; request
--    group khác trên cùng conv không bị chạm.

-- ============ get_or_create_dm: reverse / mirror requests ============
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
      -- Con ↔ con: xin lại cũng tạo lại MIRROR row (peer, mình) — ba mẹ phía
      -- peer được hỏi lại (mirror-deny ở reject route đã set denied cả 2
      -- chiều, nên chỗ này thường chạy cặp với insert phía trên).
      if is_child(p_peer) and not exists(
        select 1 from contact_requests
        where conversation_id = v_conv and child_id = p_peer
          and status = 'pending'
      ) then
        insert into contact_requests (child_id, contact_id, conversation_id)
        values (p_peer, v_me, v_conv);
      end if;
      return v_conv;
    elsif is_conv_member(v_conv, v_me) then
      -- Member của conv chờ duyệt mà KHÔNG có request của mình ở đây (vd
      -- adult chiều ngược T2, con B được add sẵn T3) → mở lại conv, không
      -- còn lỗi 'pending_approval'. (Chủ request rơi vào nhánh trên để giữ
      -- logic xin lại sau denied.)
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
    -- Conv thật tồn tại mà gate fail (vd mình rời trước khi bị gỡ duyệt —
    -- edge hiếm): không biến conv sống thành pending.
    if v_conv is not null then
      raise exception 'not_allowed';
    end if;

    if not is_child(v_me) and not is_child(p_peer) then
      -- Gate fail khi KHÔNG ai là con: adult↔adult lẽ ra pass gate — không
      -- thể xảy ra, giữ safety net.
      raise exception 'not_allowed';
    end if;

    -- Denormalize tên/emoji peer vào conv: branch con→adult thì peer chưa
    -- phải member nên UI không resolve được (0022); branch 2 chiều có đủ
    -- member nhưng giữ conv-list hiển thị tên/emoji đồng bộ mọi pending conv.
    select display_name, avatar_emoji into v_peer_name, v_peer_emoji
      from profiles where id = p_peer;

    if not is_child(v_me) then
      -- ADULT → CON (T2, chiều NGƯỢC — thay cho raise 'not_allowed' của
      -- 0022): request do PHÍA CON giữ (child_id=p_peer) → ba mẹ CON được
      -- hỏi + push (bug a). Cả hai là member ngay từ đầu; conv locked tới
      -- khi ba mẹ con duyệt (approve route).
      insert into conversations
        (id, type, dm_key, created_by, name, avatar_emoji, approval_pending)
      values
        (gen_random_uuid(), 'dm', v_key, v_me, v_peer_name, v_peer_emoji, true)
      returning id into v_conv;
      insert into conversation_members (conversation_id, user_id, role)
      values (v_conv, v_me, 'admin'), (v_conv, p_peer, 'member');
      insert into contact_requests (child_id, contact_id, conversation_id)
      values (p_peer, v_me, v_conv);
      return v_conv;
    end if;

    if is_child(p_peer) then
      -- CON ↔ CON (T3): request HAI CHIỀU — (mình, peer) cho ba mẹ mình,
      -- (peer, mình) cho ba mẹ peer. Conv locked tới khi ba mẹ CẢ HAI phía
      -- duyệt (approve route chỉ clear khi hết request pending — bug b).
      insert into conversations
        (id, type, dm_key, created_by, name, avatar_emoji, approval_pending)
      values
        (gen_random_uuid(), 'dm', v_key, v_me, v_peer_name, v_peer_emoji, true)
      returning id into v_conv;
      insert into conversation_members (conversation_id, user_id, role)
      values (v_conv, v_me, 'admin'), (v_conv, p_peer, 'member');
      insert into contact_requests (child_id, contact_id, conversation_id)
      values (v_me, p_peer, v_conv), (p_peer, v_me, v_conv);
      return v_conv;
    end if;

    -- CON TẠO CONV CHỜ DUYỆT với NGƯỜI LỚN (T1 — giữ nguyên 0022): chỉ
    -- mình là member; peer join sau khi ba mẹ duyệt (approve route).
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

-- ============ request_group_member: group-add cần duyệt (T6) ============
-- RPC cho client thêm member vào group khi child gate chặn cm_insert:
-- tạo contact_request scope theo conversation cho TỪNG phía con. Approve
-- route xử lý tiếp (upsert member + đếm pending để clear approval_pending).
-- Throws:
--   'not_member'      — caller không phải member của p_conv
--   'already_member'  — p_user đã ở trong p_conv
--   'not_needed'      — cùng family / đã duyệt (2 chiều) / adult↔adult →
--                      client fallback insert member row bình thường
--   'already_pending' — đã có request pending trùng (child, contact, conv)
create or replace function request_group_member(p_conv uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_inserted boolean := false;
begin
  if v_me is null then raise exception 'unauthorized'; end if;
  if p_conv is null or p_user is null or p_user = v_me then
    raise exception 'invalid_peer';
  end if;

  -- 1. caller phải là member của conv
  if not exists(
    select 1 from conversation_members
    where conversation_id = p_conv and user_id = v_me
  ) then
    raise exception 'not_member';
  end if;

  -- 2. p_user đã là member của conv
  if exists(
    select 1 from conversation_members
    where conversation_id = p_conv and user_id = p_user
  ) then
    raise exception 'already_member';
  end if;

  -- 3. không cần duyệt: cùng family / đã duyệt (một trong 2 chiều) /
  --    adult↔adult → client tự insert member row.
  if same_family(v_me, p_user)
     or is_approved_contact(p_user, v_me)
     or is_approved_contact(v_me, p_user)
     or (not is_child(v_me) and not is_child(p_user)) then
    raise exception 'not_needed';
  end if;

  -- 4+5. mỗi phía là con → 1 request (child_id = phía con, contact_id =
  -- phía kia), scope theo p_conv. Trùng pending → 'already_pending'.
  -- (con↔con → 2 row; exception nào đó roll back cả function — atomic.)
  if is_child(v_me) then
    if exists(
      select 1 from contact_requests
      where conversation_id = p_conv and child_id = v_me
        and contact_id = p_user and status = 'pending'
    ) then
      raise exception 'already_pending';
    end if;
    insert into contact_requests (child_id, contact_id, conversation_id)
    values (v_me, p_user, p_conv);
    v_inserted := true;
  end if;

  if is_child(p_user) then
    if exists(
      select 1 from contact_requests
      where conversation_id = p_conv and child_id = p_user
        and contact_id = v_me and status = 'pending'
    ) then
      raise exception 'already_pending';
    end if;
    insert into contact_requests (child_id, contact_id, conversation_id)
    values (p_user, v_me, p_conv);
    v_inserted := true;
  end if;

  -- sau guard 3 thì không thể thiếu cặp — safety net cho caller (client).
  if not v_inserted then
    raise exception 'not_needed';
  end if;
end
$$;

grant execute on function request_group_member(uuid, uuid) to authenticated;

-- ============ Smoke checks T1–T6 (chạy tay sau migrate — không tự động) ====
-- Ký hiệu (thay uuid thật): ADULT_A — người lớn; CHILD_C — con của PARENT_P;
-- CHILD_B — con của PARENT_Q; conv = conversation đang kiểm.
--
-- T1 — CHILD_C → ADULT_A (chưa duyệt, khác family) — giữ nguyên 0022:
--   -- session CHILD_C:  select get_or_create_dm('<ADULT_A>');
--   select approval_pending from conversations where id = '<conv>';   -- true
--   select user_id, role from conversation_members
--     where conversation_id = '<conv>';            -- chỉ CHILD_C (admin)
--   select child_id, contact_id, status from contact_requests
--     where conversation_id = '<conv>';
--   -- kỳ vọng: đúng 1 row (CHILD_C, ADULT_A, pending) → push ba mẹ CHILD_C.
--
-- T2 — ADULT_A → CHILD_C (chưa duyệt, khác family) — bug (a) đã hết:
--   -- session ADULT_A:  select get_or_create_dm('<CHILD_C>');
--   -- (không còn exception 'not_allowed'; trả về conv)
--   select approval_pending from conversations where id = '<conv>';   -- true
--   select user_id, role from conversation_members
--     where conversation_id = '<conv>';            -- ADULT_A(admin) + CHILD_C(member)
--   select child_id, contact_id, status from contact_requests
--     where conversation_id = '<conv>';
--   -- kỳ vọng: đúng 1 row (CHILD_C, ADULT_A, pending) → push ba mẹ CHILD_C.
--   -- ADULT_A hoặc CHILD_C gọi lại get_or_create_dm (đều là member của conv
--   -- chờ duyệt) → trả về conv, không lỗi 'pending_approval'.
--
-- T3 — CHILD_C → CHILD_B (chưa duyệt, khác family) — bug (b):
--   -- session CHILD_C:  select get_or_create_dm('<CHILD_B>');
--   select approval_pending from conversations where id = '<conv>';   -- true
--   select user_id, role from conversation_members
--     where conversation_id = '<conv>';            -- CHILD_C(admin) + CHILD_B(member)
--   select child_id, contact_id, status from contact_requests
--     where conversation_id = '<conv>';
--   -- kỳ vọng: 2 rows (CHILD_C, CHILD_B) + (CHILD_B, CHILD_C), đều pending
--   -- → push ba mẹ CẢ HAI phía.
--
-- T4 — PARENT_P duyệt 1 chiều (approve route) — conv vẫn locked:
--   -- POST /api/family/contacts/approve  body {request_id: <row (CHILD_C,CHILD_B)>}
--   -- → request approved + approved_contacts (CHILD_C, CHILD_B) upsert;
--   --   member upsert idempotent; NHƯNG còn (CHILD_B, CHILD_C) pending:
--   select approval_pending from conversations where id = '<conv>';   -- true
--   select status from contact_requests
--     where conversation_id = '<conv>';            -- approved + pending
--   -- PARENT_Q duyệt row còn lại → approval_pending = false (mở khoá).
--   select approval_pending from conversations where id = '<conv>';   -- false
--
-- T5 — PARENT_P từ chối (reject route) — mirror-deny:
--   -- POST /api/family/contacts/reject  body {request_id: <row (CHILD_C,CHILD_B)>}
--   select child_id, contact_id, status, decided_by from contact_requests
--     where conversation_id = '<conv>';
--   -- kỳ vọng: (CHILD_C, CHILD_B, denied, PARENT_P) VÀ mirror
--   -- (CHILD_B, CHILD_C, denied, PARENT_P); conv vẫn approval_pending=true;
--   -- request group khác trên cùng conv (cặp khác) không bị chạm.
--
-- T6 — request_group_member (session của member host, conv là group):
--   -- host CHILD_C mời ADULT chưa duyệt:
--   select request_group_member('<conv>', '<ADULT_X>');
--   -- → 1 row (CHILD_C, ADULT_X, conv). Host ADULT mời CHILD_C (chiều
--   -- ngược) → 1 row (CHILD_C, ADULT_host, conv).
--   -- host CHILD_C mời CHILD_B → 2 rows (CHILD_C,CHILD_B,conv) +
--   -- (CHILD_B,CHILD_C,conv).
--   -- đã duyệt / cùng family / adult↔adult → exception 'not_needed'
--   -- (client fallback insert member bình thường).
--   -- pending trùng cặp trên cùng conv → 'already_pending'; caller không
--   -- phải member → 'not_member'; p_user đã member → 'already_member'.
--   select child_id, contact_id, conversation_id, status
--     from contact_requests where conversation_id = '<conv>';
