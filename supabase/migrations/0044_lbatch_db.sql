-- 0044_lbatch_db.sql — L-findings batch (security audit 2026-10-01):
-- pin_insert cross-check message↔conv (L12), get_or_create_dm consent
-- hai chiều (L13), FORCE RLS bảng service-only (M2 leftover), storage
-- att_delete = owner (M16 leftover), RPC atomic TOTP fail-counter (L2).
--
-- (a) L12 — pin_insert (0011:29-34): member conv ghim được message_id của
--     conv KHÁC — FK messages(id) chỉ check tồn tại, không check conv
--     khớp → pin row giả trỏ ra ngoài conv (UI resolve message lạ +
--     metadata cross-conv). Thêm EXISTS: message_id phải thuộc đúng
--     conversation_id của pin row.
--
-- (b) L13 — get_or_create_dm: nhánh "conv tồn tại" re-insert member row
--     của PEER đã rời DM → A rời, B gọi RPC kéo A lại liên tục (harassment
--     loop — block là lối thoát duy nhất). Fix: chỉ đảm bảo member row của
--     CALLER; peer tự rejoin khi chính họ gọi RPC (consent hai chiều).
--     Conv vẫn usable cho caller; peer rejoin sau → thấy conv + history
--     y như cũ. Def copy VERBATIM từ bản 0038 (live mới nhất — đã pin
--     oracle + rls.is_child), CHỈ đổi nhánh "conv exists → ensure members"
--     (xúc 1 chỗ: bỏ tuple (v_conv, p_peer, 'member')). Các nhánh
--     approval_pending giữ nguyên — insert cả 2 chỉ khi TẠO conv mới
--     (dm_key dedup chặn tạo lại conv của peer đã rời).
--
-- (c) FORCE ROW LEVEL SECURITY — bảng service-only (0 policy, mọi đọc/ghi
--     qua service_role route): webauthn_credentials, webauthn_challenges,
--     user_key_backups (0001), family_recovery_codes (0015). service_role
--     + postgres owner đều BYPASSRLS → routes/RPC definer không ảnh hưởng;
--     force chỉ chặn "table-owner bypass" nếu ownership từng đổi về role
--     không bypass (defense-in-depth — audit M2 §roadmap P2).
--     Verify list trước khi force (grep pg_policies):
--       • webauthn_credentials   — 0 policy ✓ (revoke sẵn 0001:175)
--       • webauthn_challenges    — 0 policy ✓ (revoke sẵn 0001:176)
--       • user_key_backups       — 0 policy ✓ (revoke sẵn 0001:177)
--       • family_recovery_codes  — 0 policy ✓ (revoke sẵn 0043)
--     KHÔNG force — có policy user-facing:
--       • key_reset_requests  — krr_select owner+parent đọc (0014/0033)
--       • notify_tokens       — nt_* owner CRUD (0007)
--       • family_invites      — fi_select inviter/invitee đọc (0033)
--       • push_subscriptions / child_usage_daily / user_reports / mọi bảng
--         còn lại — đều có policy user-facing (0002/0006/…).
--       (game_secrets là Dexie client-side, không phải bảng Postgres.)
--
-- (d) storage att_delete (0003:31-39) — member conv xoá chéo object của
--     member khác (audit M16). Path convention {conv_id}/{msg_id}/{rand}
--     → owner SUY RA ĐƯỢC qua segment-2 (msg_id → messages.sender_id).
--     Siết: chỉ SENDER của message trong path xoá object (recall
--     unsendMessage là sender-only — khớp msg_update). GIỮ nhánh member
--     cho OBJECT MỒ CÔI (message đã hard-delete bởi retention 0034/0043 —
--     không còn suy owner được; member conv dọn rác vẫn được).
--     Parent-of-member mất quyền delete — cố ý: không có flow nào cho
--     parent xoá file của con (msg_update vốn sender-only).
--     att_insert/att_select + avatar_* (0036) giữ nguyên.
--
-- (e) Realtime lobby (0025/0026 + lib/games/lobby.ts): `pgc:lobby` +
--     `presence:lobby` là PUBLIC channels (config.private:false) → Realtime
--     Authorization (realtime.messages policies) KHÔNG áp cho public
--     channel — không có policy nào siết được từ phía DB.
--       • pgc:lobby (postgres_changes): row-level vẫn do gs_select lọc
--         (is_game_lobby_peer(host) / player / parent) — stranger subscribe
--         nhận đúng 0 row theo JWT mình. Chấp nhận.
--       • presence:lobby: ai cũng join/track được → online-status metadata
--         leak (audit M12). Sửa đúng = private channel + scope theo quan
--         hệ → đòi hỏi đổi client lib/games/lobby.ts (lane khác sở hữu;
--         Lane G đã bỏ track phía client). QUYẾT ĐỊNH: không thêm policy
--         realtime.messages (vô hiệu trên public channel) — ghi nhận
--         residual risk, follow-up chuyển presence:lobby sang private.
--
-- (f) Bẫy 0040/0041 — function (re)create revoke EXECUTE tường minh:
--       get_or_create_dm   → authenticated + service_role (client gọi RPC)
--       bump_recovery_fail → CHỈ service_role (route keys/reset-request)

-- ============ (a) L12: pin_insert cross-check message↔conv ============
drop policy if exists pin_insert on public.pinned_messages;
create policy pin_insert on public.pinned_messages
  for insert to authenticated
  with check (
    is_conv_member(conversation_id)
    and pinned_by = auth.uid()
    and exists (
      select 1 from public.messages m
      where m.id = pinned_messages.message_id
        and m.conversation_id = pinned_messages.conversation_id));

-- ============ (b) L13: get_or_create_dm — rejoin consent hai chiều =====
create or replace function public.get_or_create_dm(p_peer uuid)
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
      if rls.is_child(p_peer) and not exists(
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
    or (not is_child(v_me) and not rls.is_child(p_peer))
    or (is_child(v_me) and is_approved_contact(v_me, p_peer))
    or (rls.is_child(p_peer) and is_approved_contact(p_peer, v_me))
  ) then
    -- Conv thật tồn tại mà gate fail (vd mình rời trước khi bị gỡ duyệt —
    -- edge hiếm): không biến conv sống thành pending.
    if v_conv is not null then
      raise exception 'not_allowed';
    end if;

    if not is_child(v_me) and not rls.is_child(p_peer) then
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
      -- hỏi + push. Cả hai là member ngay từ đầu; conv locked tới khi ba mẹ
      -- con duyệt (approve route).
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

    if rls.is_child(p_peer) then
      -- CON ↔ CON (T3): request HAI CHIỀU — (mình, peer) cho ba mẹ mình,
      -- (peer, mình) cho ba mẹ peer. Conv locked tới khi ba mẹ CẢ HAI phía
      -- duyệt (approve route chỉ clear khi hết request pending).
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

  -- Gate pass, conv đã tồn tại → L13 FIX: chỉ đảm bảo member row của
  -- CALLER. Peer đã rời DM KHÔNG bị re-insert (trước đây re-add peer →
  -- harassment loop: A rời, B gọi RPC kéo A lại mãi). Peer tự rejoin bằng
  -- cách gọi RPC từ phía mình — consent hai chiều. Conv vẫn usable ngay
  -- cho caller; khi peer rejoin sau thì conv + history nguyên vẹn.
  if v_conv is not null then
    insert into conversation_members (conversation_id, user_id, role)
    values (v_conv, v_me, 'admin')
    on conflict (conversation_id, user_id) do nothing;
    return v_conv;
  end if;

  begin
    insert into conversations (id, type, dm_key, created_by)
    values (gen_random_uuid(), 'dm', v_key, v_me)
    returning id into v_conv;
  exception when unique_violation then
    -- race: peer vừa tạo DM cùng cặp → lấy conv đó.
    select id into v_conv from conversations where dm_key = v_key;
  end;

  insert into conversation_members (conversation_id, user_id, role)
  values (v_conv, v_me, 'admin'), (v_conv, p_peer, 'member')
  on conflict (conversation_id, user_id) do nothing;
  return v_conv;
end $$;

-- Bẫy 0040/0041 — client gọi RPC này → authenticated cần giữ EXECUTE.
revoke execute on function public.get_or_create_dm(uuid) from anon, public;
grant execute on function public.get_or_create_dm(uuid)
  to authenticated, service_role;

-- ============ (c) FORCE RLS — bảng service-only (0 policy) =============
-- Verify list trong header. service_role/postgres BYPASSRLS → routes và
-- definer RPC (bump_recovery_fail, approve/deny_key_reset…) vẫn chạy.
alter table public.webauthn_credentials  force row level security;
alter table public.webauthn_challenges   force row level security;
alter table public.user_key_backups      force row level security;
alter table public.family_recovery_codes force row level security;

-- ============ (d) storage: att_delete = owner (sender của message) =====
-- Path {conv_id}/{msg_id}/{rand}: owner = sender của message segment-2.
-- Nhánh 2: message đã hard-delete (retention) → member conv dọn object
-- mồ côi (nếu siết tuyệt đối thì rác storage không ai dọn được).
drop policy if exists att_delete on storage.objects;
create policy att_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'attachments'
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part(name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (
      exists (select 1 from public.messages m
              where m.id = split_part(name, '/', 2)::uuid
                and m.conversation_id = split_part(name, '/', 1)::uuid
                and m.sender_id = auth.uid())
      or (not exists (select 1 from public.messages m
                      where m.id = split_part(name, '/', 2)::uuid)
          and is_conv_member(split_part(name, '/', 1)::uuid))));

-- ============ (e) L2: bump_recovery_fail — TOTP fail-counter atomic ====
-- Route keys/reset-request trước đây read fail_count → ++ → update
-- (read-modify-write): 2 request song song cùng đọc N cùng ghi N+1 →
-- counter trôi, vượt MAX_CODE_FAILS. 1 UPDATE ... RETURNING là atomic —
-- giá trị trả về là giá trị SAU increment để route check cap.
-- fail_step reset theo window TOTP: step khác → counter về 1 (thay vì +1).
create or replace function public.bump_recovery_fail(p_family uuid, p_step bigint)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count int;
begin
  update public.family_recovery_codes
     set fail_count = case when fail_step = p_step
                           then coalesce(fail_count, 0) + 1
                           else 1 end,
         fail_step = p_step
   where family_id = p_family
  returning fail_count into v_count;
  return v_count;  -- null nếu row không tồn tại → caller skip family đó
end $$;

-- Chỉ route admin (service_role) gọi — revoke mọi vai trò client.
revoke execute on function public.bump_recovery_fail(uuid, bigint)
  from anon, authenticated, public;
grant execute on function public.bump_recovery_fail(uuid, bigint)
  to service_role;

-- ============ Smoke checks (chạy tay sau migrate — không tự động) ======
-- S1 (L12): member của CẢ conv X và conv Y thử ghim message của Y vào X:
--   insert into pinned_messages (conversation_id, message_id, pinned_by)
--     values ('<X>', '<msg thuộc Y>', auth.uid());   -- → RLS violation
--   pin message đúng conv X                          -- → OK
-- S2 (L13): A+B có DM (cả 2 member). A rời:
--   delete from conversation_members
--     where conversation_id='<conv>' and user_id='<A>';
--   -- session B: select get_or_create_dm('<A>');    -- → conv id
--   select user_id from conversation_members
--     where conversation_id='<conv>';                -- → CHỈ B
--   -- session A: select get_or_create_dm('<B>');    -- A tự rejoin → 2 rows
--   -- regression smoke 0029: T1/T2/T3 (pending conv mới) vẫn pass —
--   -- các nhánh pending không đổi.
-- S3 (c): select relname, relrowsecurity, relforcerowsecurity
--     from pg_class where relname in ('webauthn_credentials',
--       'webauthn_challenges','user_key_backups','family_recovery_codes');
--   → (t,t) cả 4. Routes admin vẫn đọc/ghi (service_role bypass RLS).
-- S4 (d): session user A (member conv X, không phải sender msg M của B):
--   -- storage remove '{X}/{M}/{rand}' → 0 object bị xoá (RLS lọc)
--   session B (sender của M) remove path đó           -- → xoá được
--   object mồ côi '{X}/{msg đã xoá cứng}/{rand}': member X vẫn xoá được.
-- S5 (f): select has_function_privilege('anon',
--     'public.bump_recovery_fail(uuid,bigint)','EXECUTE');       -- false
--   select has_function_privilege('authenticated',
--     'public.bump_recovery_fail(uuid,bigint)','EXECUTE');       -- false
--   select has_function_privilege('service_role',
--     'public.bump_recovery_fail(uuid,bigint)','EXECUTE');       -- true
--   select has_function_privilege('authenticated',
--     'public.get_or_create_dm(uuid)','EXECUTE');                -- true
-- S6 (L2 e2e): POST /api/keys/reset-request với recovery_code sai 11 lần
--   liên tiếp trong cùng step → fail_count=11, lần 11 đã bị skip verify;
--   2 request song song bắn 20 lần → counter tăng đều, không kẹt N.
