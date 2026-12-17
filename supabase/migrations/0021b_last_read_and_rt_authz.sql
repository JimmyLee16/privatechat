-- 0021_last_read_and_rt_authz.sql — last_read_at RPC + realtime.messages authz gaps
--
-- (a) Badge "chưa đọc" không bao giờ tắt: markRead UPDATE trực tiếp
--     conversation_members.last_read_at, nhưng bảng này CỐ Ý không có UPDATE
--     policy (0010 — mở là member tự sửa role→admin) → update bị RLS nuốt
--     lặng lẽ (0 rows, không error) → server last_read_at mãi NULL →
--     refreshConversations tính lại unread = mọi tin của peer.
--     Fix: RPC security-definer chỉ đụng đúng cột last_read_at của caller
--     (y chang pattern set_conv_muted ở 0010).
--
-- (b) Realtime không stream tin mới trong conv đang mở: private channel join
--     cần SELECT policy trên realtime.messages. conv:% chỉ có policy cho
--     extension='broadcast' — binding postgres_changes trên cùng channel
--     không được cover → join authz có thể reject → CHANNEL_ERROR → mọi
--     delivery trên channel đó chết. Thêm policy extension='postgres_changes'
--     cho member (row-level vẫn do RLS bảng messages lọc — không lỏng bảo mật).
--
-- (user:% topics đã có policies từ migration trước — select cho chính chủ,
-- insert cho người share_conversation_with — không đụng lại.)

create or replace function set_conv_last_read(p_conv uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_conv_member(p_conv) then
    raise exception 'not_member';
  end if;
  update conversation_members
     set last_read_at = now()
   where conversation_id = p_conv
     and user_id = auth.uid();
end
$$;

grant execute on function set_conv_last_read(uuid) to authenticated;

-- (b) postgres_changes binding trên private conv channel
create policy realtime_conv_pgc_select on realtime.messages
  for select to authenticated
  using (
    extension = 'postgres_changes'
    and (select realtime.topic()) like 'conv:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and is_conv_member(split_part((select realtime.topic()), ':', 2)::uuid));
