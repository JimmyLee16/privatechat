-- 0009_realtime_user.sql — realtime.messages policies cho topic user:{uid}
-- Inbox cá nhân: call.incoming ping (callee nhận ring), new_message notify cho
-- /chats list. Thiếu policies này → private channel join bị CHANNEL_ERROR và
-- httpSend broadcast bị Unauthorized (đã verify trên project thật).

-- sender và target share ≥1 conversation? (dùng cho user:{uid} insert check —
-- chỉ conv peer/family mới ping được inbox nhau, chặn spam tới user lạ)
create or replace function shares_conversation_with(p_other uuid, p_me uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists(
    select 1 from conversation_members a
    join conversation_members b on b.conversation_id = a.conversation_id
    where a.user_id = p_me and b.user_id = p_other);
end
$$;

-- select (receive): chỉ chủ sở hữu join được inbox của mình
create policy realtime_user_select on realtime.messages
  for select to authenticated
  using (
    extension = 'broadcast'
    and (select realtime.topic()) like 'user:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part((select realtime.topic()), ':', 2)::uuid = auth.uid());

-- insert (send): authenticated gửi broadcast vào inbox của conv peer
create policy realtime_user_insert on realtime.messages
  for insert to authenticated
  with check (
    extension = 'broadcast'
    and (select realtime.topic()) like 'user:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and shares_conversation_with(split_part((select realtime.topic()), ':', 2)::uuid));
