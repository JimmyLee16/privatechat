-- 0019_cm_insert_creator_fn.sql — vá lỗi cm_insert chặn MỌI tạo chat
--
-- Bug: policy 0013 check bootstrap bằng inline `exists (select from
-- conversations)` — subquery trong policy chịu RLS conv_select, mà conv mới
-- có 0 member → row vô hình → EXISTS=false → member insert bị chặn với mọi
-- user (không riêng child/approved). Bằng chứng: các conv tạo sau 0013 đều
-- có 0 member.
--
-- Fix: is_conv_creator() security definer (owner bypass RLS, như
-- is_conv_member/is_child) rồi policy dùng function thay inline subquery.

create or replace function is_conv_creator(p_conv uuid, p_uid uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists(select 1 from conversations
                where id = p_conv and created_by = p_uid);
end
$$;

drop policy if exists cm_insert on conversation_members;

create policy cm_insert on conversation_members
  for insert to authenticated
  with check (
    -- creator tự add MÌNH vào conv mình vừa tạo (bootstrap row)
    (
      user_id = auth.uid()
      and is_conv_creator(conversation_id)
    )
    -- add NGƯỜI KHÁC: phải là member (hoặc creator của conv mới) +
    -- child/approved gates — trừ khi cùng family (tin tưởng ngầm định).
    or (
      (
        is_conv_member(conversation_id)
        or is_conv_creator(conversation_id)
      )
      and (
        same_family(auth.uid(), user_id)
        or (not is_child(user_id) and not is_child(auth.uid()))
        or (is_child(auth.uid()) and is_approved_contact(auth.uid(), user_id))
        or (is_child(user_id) and is_approved_contact(user_id, auth.uid()))
      )
    )
  );
