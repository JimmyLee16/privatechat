-- 0018_same_family.sql — member cùng family = trusted contact ngầm định
--
-- Bug: link family không seed approved_contacts → parent tạo DM với con ruột
-- bị cm_insert chặn (child phải "duyệt" cha mẹ), con thấy cha mẹ mình hiện
-- "Đang chờ ba mẹ duyệt". Contact approval chỉ nên gate người NGOÀI family.

-- hai uid có chung ≥1 family? (bất kể role — cha/mẹ/con đều tin tưởng lẫn nhau)
create or replace function same_family(p_a uuid, p_b uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists(
    select 1 from family_members a
    join family_members b on b.family_id = a.family_id
    where a.user_id = p_a and b.user_id = p_b);
end
$$;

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
    -- add NGƯỜI KHÁC: phải là member (hoặc creator của conv mới) +
    -- child/approved gates — trừ khi cùng family (tin tưởng ngầm định).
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
        same_family(auth.uid(), user_id)
        or (not is_child(user_id) and not is_child(auth.uid()))
        or (is_child(auth.uid()) and is_approved_contact(auth.uid(), user_id))
        or (is_child(user_id) and is_approved_contact(user_id, auth.uid()))
      )
    )
  );
