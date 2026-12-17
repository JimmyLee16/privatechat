-- 0010_conv_member_muted.sql — per-member conversation mute
--
-- `conversation_members.muted` — scope theo (conv, user): tắt thông báo
-- push/in-app cho 1 conv mà không ảnh hưởng member khác.
--
-- KHÔNG mở cm_update policy: cho phép UPDATE trực tiếp row của mình sẽ mở
-- đường tự sửa `role` (member → admin). Thay vào đó: RPC security definer
-- chỉ đụng đúng cột `muted` của đúng caller.
--
-- Push suppression: /api/push/send lọc member muted khi resolve conv_id.
-- Realtime/postgres_changes vẫn chạy — mute chỉ ảnh hưởng notify layer.

alter table conversation_members
  add column if not exists muted boolean not null default false;

create or replace function set_conv_muted(p_conv uuid, p_muted boolean)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_conv_member(p_conv) then
    raise exception 'not_member';
  end if;
  update conversation_members
     set muted = p_muted
   where conversation_id = p_conv
     and user_id = auth.uid();
end
$$;

grant execute on function set_conv_muted(uuid, boolean) to authenticated;
