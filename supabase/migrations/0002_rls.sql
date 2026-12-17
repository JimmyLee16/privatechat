-- 0002_rls.sql — security-definer helpers + core policies (docs/db-schema.md §0002)
--
-- NOTE: helpers tham chiếu bảng family (family_members, approved_contacts,
-- child_controls — tạo ở 0005) dùng `language plpgsql` thay vì `language sql`,
-- vì plpgsql bodies KHÔNG được validate lúc CREATE FUNCTION (chỉ khi gọi) →
-- tránh phụ thuộc thứ tự migration, không cần SET check_function_bodies.
-- Các function chỉ thực sự được gọi sau khi 0005 chạy (bảng family chưa có →
-- policies không match được gì trước đó).

-- ============ SQL helpers (security definer, stable) ============

-- tôi có phải member conv? (chỉ đụng core table → giữ language sql, inlinable)
create or replace function is_conv_member(p_conv uuid, p_uid uuid default auth.uid())
returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from conversation_members
                where conversation_id = p_conv and user_id = p_uid)
$$;

-- uid có phải child? (trong bất kỳ family nào, role child)
create or replace function is_child(p_uid uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists(select 1 from family_members
                where user_id = p_uid and role = 'child');
end
$$;

-- p_parent có phải parent của p_child? (cùng family)
create or replace function is_parent_of(p_parent uuid, p_child uuid)
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists(
    select 1 from family_members c
    join family_members p on p.family_id = c.family_id
    where c.user_id = p_child and c.role = 'child'
      and p.user_id = p_parent and p.role = 'parent');
end
$$;

-- parent xem conv nếu conv có ≥1 member là con mình
create or replace function is_parent_of_member(p_conv uuid, p_parent uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists(
    select 1 from conversation_members cm
    join family_members c on c.user_id = cm.user_id and c.role = 'child'
    join family_members p on p.family_id = c.family_id
                         and p.role = 'parent' and p.user_id = p_parent
    where cm.conversation_id = p_conv);
end
$$;

create or replace function is_approved_contact(p_child uuid, p_contact uuid)
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists(select 1 from approved_contacts
                where child_id = p_child and contact_id = p_contact);
end
$$;

-- quiet hours: xử lý range qua đêm (vd 21:00–06:00)
create or replace function is_quiet_blocked(p_uid uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce((
    select quiet_hours_enabled and
      case when quiet_from <= quiet_to
           then (now() at time zone quiet_timezone)::time
                between quiet_from and quiet_to
           else (now() at time zone quiet_timezone)::time >= quiet_from
             or (now() at time zone quiet_timezone)::time <= quiet_to
      end
    from child_controls where child_id = p_uid), false);
end
$$;

-- ============ profiles ============
-- authenticated đọc (cần pubkey để wrap sender key), sửa chính mình
create policy profiles_select on profiles
  for select to authenticated using (true);
create policy profiles_insert on profiles
  for insert to authenticated with check (id = auth.uid());
create policy profiles_update on profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- ============ conversations ============
create policy conv_select on conversations
  for select to authenticated
  using (is_conv_member(id) or is_parent_of_member(id));
create policy conv_insert on conversations
  for insert to authenticated
  with check (created_by = auth.uid());
create policy conv_update on conversations
  for update to authenticated
  using (
    is_conv_member(id) and (
      type = 'dm'                                   -- member bất kỳ đổi theme/name của DM
      or exists (select 1 from conversation_members me
                 where me.conversation_id = conversations.id
                   and me.user_id = auth.uid()
                   and me.role = 'admin')           -- group: chỉ admin
    ));

-- ============ conversation_members ============
create policy cm_select on conversation_members
  for select to authenticated
  using (is_conv_member(conversation_id) or is_parent_of_member(conversation_id));
create policy cm_insert on conversation_members
  for insert to authenticated
  with check (
    user_id = auth.uid()                                                    -- self join
    or (not is_child(user_id) and not is_child(auth.uid()))                 -- adult↔adult
    or (is_child(auth.uid()) and is_approved_contact(auth.uid(), user_id))  -- tôi là con, peer được duyệt
    or (is_child(user_id) and is_approved_contact(user_id, auth.uid()))     -- peer là con, tôi được duyệt
  );
create policy cm_delete on conversation_members
  for delete to authenticated
  using (
    user_id = auth.uid()                                                    -- tự rời
    or exists (select 1 from conversation_members me
               where me.conversation_id = conversation_members.conversation_id
                 and me.user_id = auth.uid()
                 and me.role = 'admin'));                                   -- admin kick

-- ============ conversation_member_keys ============
-- audience_id=self tự nhiên chặn parent đọc key của peer; chỉ owner wrap key của mình
create policy cmk_select on conversation_member_keys
  for select to authenticated
  using (audience_id = auth.uid());
create policy cmk_insert on conversation_member_keys
  for insert to authenticated
  with check (owner_id = auth.uid());
create policy cmk_update on conversation_member_keys
  for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy cmk_delete on conversation_member_keys
  for delete to authenticated
  using (owner_id = auth.uid());

-- ============ messages ============
create policy msg_select on messages
  for select to authenticated
  using (is_conv_member(conversation_id) or is_parent_of_member(conversation_id));
create policy msg_insert on messages
  for insert to authenticated
  with check (
    is_conv_member(conversation_id)
    and sender_id = auth.uid()                  -- parent không gửi giả mạo con
    and not is_quiet_blocked(auth.uid()));      -- quiet hours chặn gửi server-side
create policy msg_update on messages
  for update to authenticated
  using (sender_id = auth.uid())                -- edit / soft-delete
  with check (sender_id = auth.uid());

-- ============ message_reactions ============
create policy mr_select on message_reactions
  for select to authenticated
  using (exists (select 1 from messages m
                 where m.id = message_reactions.message_id
                   and (is_conv_member(m.conversation_id)
                        or is_parent_of_member(m.conversation_id))));
create policy mr_insert on message_reactions
  for insert to authenticated
  with check (user_id = auth.uid()
              and exists (select 1 from messages m
                          where m.id = message_reactions.message_id
                            and is_conv_member(m.conversation_id)));
create policy mr_delete on message_reactions
  for delete to authenticated
  using (user_id = auth.uid());

-- ============ call_logs ============
create policy cl_select on call_logs
  for select to authenticated
  using (is_conv_member(conversation_id) or is_parent_of_member(conversation_id));
create policy cl_insert on call_logs
  for insert to authenticated
  with check (is_conv_member(conversation_id) and caller_id = auth.uid());
create policy cl_update on call_logs
  for update to authenticated
  using (caller_id = auth.uid() or callee_id = auth.uid())  -- answer/decline/hangup
  with check (caller_id = auth.uid() or callee_id = auth.uid());

-- ============ push_subscriptions ============
-- owner manage own; send-push đọc qua service role (bypass RLS)
create policy ps_select on push_subscriptions
  for select to authenticated using (user_id = auth.uid());
create policy ps_insert on push_subscriptions
  for insert to authenticated with check (user_id = auth.uid());
create policy ps_update on push_subscriptions
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy ps_delete on push_subscriptions
  for delete to authenticated using (user_id = auth.uid());

-- ============ View: unread badge ============
-- messages sau last_read_at của tôi trong conv. security_invoker → RLS của caller
-- áp dụng cho các bảng bên trong (không leak cho người ngoài).
create or replace view unread_counts
with (security_invoker = true) as
  select cm.user_id, cm.conversation_id, count(m.id) as unread
  from conversation_members cm
  join messages m on m.conversation_id = cm.conversation_id
     and m.created_at > coalesce(cm.last_read_at, '-infinity')
     and m.sender_id <> cm.user_id
     and m.deleted_at is null
  group by 1, 2;
