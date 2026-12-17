-- 0020_dm_recreate.sql — DM bị "xoá" (rời) không tạo lại được
--
-- Bug: leave DM chỉ xoá member row — conv row + dm_key unique còn nguyên.
-- createConversation select theo dm_key nhưng conv_select RLS ẩn conv với
-- người đã rời → tưởng chưa có → insert → unique violation → re-select vẫn
-- mù → fail vĩnh viễn (kể cả cả 2 cùng xoá).
--
-- Fix: get_or_create_dm(p_peer) security definer — dedup theo dm_key,
-- rejoin member còn thiếu trên conv cũ (unarchive), hoặc tạo mới. Giữ
-- nguyên block rule 0017 + child/approved gate của cm_insert.

create or replace function get_or_create_dm(p_peer uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_key text;
  v_conv uuid;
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

  -- child gate — giữ nguyên luật cm_insert: cùng family tin tưởng ngầm,
  -- adult↔adult tự do, child chỉ với contact đã duyệt.
  if not (
    same_family(v_me, p_peer)
    or (not is_child(v_me) and not is_child(p_peer))
    or (is_child(v_me) and is_approved_contact(v_me, p_peer))
    or (is_child(p_peer) and is_approved_contact(p_peer, v_me))
  ) then
    raise exception 'not_allowed';
  end if;

  v_key := least(v_me::text, p_peer::text) || ':' || greatest(v_me::text, p_peer::text);

  select id into v_conv from conversations where dm_key = v_key;
  if v_conv is not null then
    -- conv cũ còn dm_key (ai đó đã xoá = rời): rejoin — add lại member còn
    -- thiếu, người xoá thấy conv sống lại kèm history.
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
    -- race: peer vừa tạo DM cùng cặp → lấy conv đó.
    select id into v_conv from conversations where dm_key = v_key;
  end;

  insert into conversation_members (conversation_id, user_id, role)
  values (v_conv, v_me, 'admin'), (v_conv, p_peer, 'member')
  on conflict (conversation_id, user_id) do nothing;
  return v_conv;
end
$$;
