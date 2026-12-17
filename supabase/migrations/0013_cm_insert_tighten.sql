-- 0013_cm_insert_tighten.sql — vá lỗ hổng self-join conversation_members
--
-- Policy cũ (0002): `user_id = auth.uid()` cho phép BẤT KỲ ai tự join BẤT KỲ
-- conv nào biết id — outsider tự add mình vào nhóm người lạ (đọc được member
-- list + metadata + tin system mới). Smoke test batch 3 phát hiện.
--
-- Policy mới:
--   (a) creator của conv add bất kỳ ai (bootstrap conv mới — gồm cả self),
--   (b) member đang trong conv add người khác, giữ nguyên child/approved gates.
-- Outsider không còn tự join được; member bị kick/leave phải được add lại.

drop policy if exists cm_insert on conversation_members;

create policy cm_insert on conversation_members
  for insert to authenticated
  with check (
    -- creator tự add MÌNH vào conv mình vừa tạo (bootstrap row)
    (
      user_id = auth.uid()
      and exists (
        select 1 from conversations c
        where c.id = conversation_id
          and c.created_by = auth.uid()
      )
    )
    -- add NGƯỜI KHÁC: phải là member (hoặc creator của conv mới) + giữ nguyên
    -- child/approved gates — con không tự tạo conv với người chưa được duyệt.
    or (
      (
        is_conv_member(conversation_id)
        or exists (
          select 1 from conversations c
          where c.id = conversation_id
            and c.created_by = auth.uid()
        )
      )
      and (
        (not is_child(user_id) and not is_child(auth.uid()))
        or (is_child(auth.uid()) and is_approved_contact(auth.uid(), user_id))
        or (is_child(user_id) and is_approved_contact(user_id, auth.uid()))
      )
    )
  );
