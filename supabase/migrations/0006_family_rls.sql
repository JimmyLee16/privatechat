-- 0006_family_rls.sql — family helpers + policies (docs/db-schema.md §0006)
-- + realtime broadcast policies cho topic family:{id} (cần family_members).

-- ============ Helpers ============

create or replace function is_family_member(p_family uuid, p_uid uuid default auth.uid())
returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from family_members
                where family_id = p_family and user_id = p_uid)
$$;

create or replace function is_family_parent(p_family uuid, p_uid uuid default auth.uid())
returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from family_members
                where family_id = p_family and user_id = p_uid and role = 'parent')
$$;

-- ============ families ============
create policy families_select on families
  for select to authenticated
  using (is_family_member(id));
create policy families_insert on families
  for insert to authenticated
  with check (created_by = auth.uid());
create policy families_update on families
  for update to authenticated
  using (is_family_parent(id))
  with check (is_family_parent(id));

-- ============ family_members ============
-- child link qua /api/family/link dùng service role (bypass RLS)
create policy fm_select on family_members
  for select to authenticated
  using (is_family_member(family_id));
create policy fm_insert on family_members
  for insert to authenticated
  with check (is_family_parent(family_id));
create policy fm_delete on family_members
  for delete to authenticated
  using (is_family_parent(family_id));

-- ============ approved_contacts ============
create policy ac_select on approved_contacts
  for select to authenticated
  using (child_id = auth.uid() or is_parent_of(auth.uid(), child_id));
create policy ac_insert on approved_contacts
  for insert to authenticated
  with check (is_parent_of(auth.uid(), child_id));
create policy ac_delete on approved_contacts
  for delete to authenticated
  using (is_parent_of(auth.uid(), child_id));

-- ============ contact_requests ============
create policy cr_select on contact_requests
  for select to authenticated
  using (child_id = auth.uid()
         or contact_id = auth.uid()
         or is_parent_of(auth.uid(), child_id));
create policy cr_insert on contact_requests
  for insert to authenticated
  with check (child_id = auth.uid());                -- con tự tạo request
create policy cr_update on contact_requests
  for update to authenticated
  using (is_parent_of(auth.uid(), child_id))         -- parent duyệt/từ chối
  with check (is_parent_of(auth.uid(), child_id));

-- ============ child_controls ============
create policy cc_select on child_controls
  for select to authenticated
  using (child_id = auth.uid() or is_parent_of(auth.uid(), child_id));
create policy cc_insert on child_controls
  for insert to authenticated
  with check (is_parent_of(auth.uid(), child_id));   -- tạo defaults (API dùng service role)
create policy cc_update on child_controls
  for update to authenticated
  using (is_parent_of(auth.uid(), child_id))         -- chỉ parent sửa
  with check (is_parent_of(auth.uid(), child_id));

-- ============ Realtime broadcast: family:{id} — member của family ============
-- (đáng lẽ ở 0004 nhưng policy cần bảng family_members → để đây)
create policy realtime_family_select on realtime.messages
  for select to authenticated
  using (
    extension = 'broadcast'
    and (select realtime.topic()) like 'family:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and is_family_member(split_part((select realtime.topic()), ':', 2)::uuid));

create policy realtime_family_insert on realtime.messages
  for insert to authenticated
  with check (
    extension = 'broadcast'
    and (select realtime.topic()) like 'family:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and is_family_member(split_part((select realtime.topic()), ':', 2)::uuid));
