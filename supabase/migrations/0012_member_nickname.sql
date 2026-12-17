-- 0012_member_nickname.sql — biệt danh theo conv (Messenger-style)
--
-- `conversation_members.nickname` — tên hiển thị của 1 member TRONG conv đó,
-- mọi member thấy. Theo semantics Messenger: member bất kỳ đặt biệt danh cho
-- member bất kỳ (family: ba mẹ đặt tên con trong nhóm).
--
-- KHÔNG mở cm_update policy: UPDATE trực tiếp sẽ cho phép tự sửa `role`.
-- RPC security definer chỉ đụng đúng cột `nickname` — giống set_conv_muted.

alter table conversation_members
  add column if not exists nickname text;

create or replace function set_conv_nickname(
  p_conv uuid,
  p_target uuid,
  p_nickname text
)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_conv_member(p_conv) then
    raise exception 'not_member';
  end if;
  update conversation_members
     set nickname = nullif(left(btrim(p_nickname), 50), '')
   where conversation_id = p_conv
     and user_id = p_target;
  if not found then
    raise exception 'target_not_member';
  end if;
end
$$;

grant execute on function set_conv_nickname(uuid, uuid, text) to authenticated;
