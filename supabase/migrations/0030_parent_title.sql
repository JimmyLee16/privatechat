-- 0030_parent_title.sql — nhãn bố/mẹ cho phụ huynh (display-only)
--
-- `family_members.parent_title` — 'dad' (Bố) | 'mom' (Mẹ) | 'guardian'
-- (Phụ huynh khác). Chỉ là nhãn HIỂN THỊ xưng hô trong UI — KHÔNG ảnh hưởng
-- authorization: mọi check quyền vẫn dựa trên role='parent' như cũ.
-- Nullable: NULL = hiển thị "Phụ huynh" chung chung.
--
-- KHÔNG mở fm_update policy trên family_members: cho phép UPDATE trực tiếp
-- row của mình sẽ mở đường tự sửa `role`. Thay vào đó: RPC security definer
-- chỉ đụng đúng cột `parent_title` của chính caller (pattern như
-- set_conv_muted — 0010).

alter table public.family_members
  add column if not exists parent_title text
  check (parent_title in ('dad', 'mom', 'guardian'));

create or replace function public.set_own_parent_title(p_title text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_title is not null and p_title not in ('dad', 'mom', 'guardian') then
    raise exception 'bad_title';
  end if;
  if not exists (select 1 from family_members
                 where user_id = auth.uid() and role = 'parent') then
    raise exception 'not_parent';
  end if;
  update family_members
     set parent_title = p_title
   where user_id = auth.uid()
     and role = 'parent';
end
$$;

grant execute on function public.set_own_parent_title(text) to authenticated;
