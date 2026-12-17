-- 0048_call_authorization.sql — W1-C / SEC-06: call_logs + callsig authorization
--
-- Chỉ caller thật trong DM đúng 2 người, đã hết approval_pending và cả hai phía
-- đang được phép gọi mới tạo được row ringing. Callee phải là peer còn lại của
-- DM; parent-monitor KHÔNG được suy thành participant của callsig:{call_id}.
-- Không lưu SDP/ICE/media trong DB; signaling vẫn do HMAC client fail-closed.

-- Peer check phải dùng rls.is_child: public.is_child bị pin self từ 0038 nên
-- bản cũ làm calls_enabled của callee luôn bị bỏ qua. Giữ public helper này
-- cho cả caller/callee; privacy oracle sẽ được đóng riêng ở wave privacy.
create or replace function public.calls_allowed(p_uid uuid)
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  -- Privacy scope: authenticated chỉ probe chính mình hoặc người có conversation
  -- chung (điều kiện cần cho call authorization), không phải UUID bất kỳ.
  if auth.uid() is not null and p_uid is distinct from auth.uid() and not exists (
    select 1
      from public.conversation_members mine
      join public.conversation_members peer
        on peer.conversation_id = mine.conversation_id
     where mine.user_id = auth.uid() and peer.user_id = p_uid
  ) then
    return false;
  end if;
  return not rls.is_child(p_uid)
      or coalesce((select calls_enabled
                   from public.child_controls
                   where child_id = p_uid), true);
end
$$;

-- ============ call_logs: insert ringing được ràng toàn phần ============
drop policy if exists cl_insert on public.call_logs;
create policy cl_insert on public.call_logs
  for insert to authenticated
  with check (
    caller_id = auth.uid()
    and callee_id <> caller_id
    and status = 'ringing'
    and is_conv_member(conversation_id)
    and not is_conv_approval_pending(conversation_id)
    and calls_allowed(auth.uid())
    and calls_allowed(callee_id)
    and exists (
      select 1
      from public.conversations c
      where c.id = public.call_logs.conversation_id
        and c.type = 'dm'
        and (select count(*)
             from public.conversation_members cm
             where cm.conversation_id = c.id) = 2
        and exists (
          select 1 from public.conversation_members cm
          where cm.conversation_id = c.id
            and cm.user_id = public.call_logs.caller_id)
        and exists (
          select 1 from public.conversation_members cm
          where cm.conversation_id = c.id
            and cm.user_id = public.call_logs.callee_id)
    )
  );

-- ============ realtime callsig: chỉ 2 participant của call row ============
-- Không dùng cl_select/is_parent_of_member ở đây: quyền đọc metadata của parent
-- không bao giờ mở rộng thành quyền join/send signaling hoặc nghe cuộc gọi.
-- calls_allowed(auth.uid()) cũng chặn answer khi callee bị tắt calls_enabled.
drop policy if exists realtime_callsig_select on realtime.messages;
create policy realtime_callsig_select on realtime.messages
  for select to authenticated
  using (
    extension = 'broadcast'
    and (select realtime.topic()) like 'callsig:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and calls_allowed(auth.uid())
    and exists (
      select 1 from public.call_logs cl
      where cl.id = split_part((select realtime.topic()), ':', 2)::uuid
        and auth.uid() in (cl.caller_id, cl.callee_id)
        and not is_conv_approval_pending(cl.conversation_id)
    )
  );

drop policy if exists realtime_callsig_insert on realtime.messages;
create policy realtime_callsig_insert on realtime.messages
  for insert to authenticated
  with check (
    extension = 'broadcast'
    and (select realtime.topic()) like 'callsig:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and calls_allowed(auth.uid())
    and exists (
      select 1 from public.call_logs cl
      where cl.id = split_part((select realtime.topic()), ':', 2)::uuid
        and auth.uid() in (cl.caller_id, cl.callee_id)
        and not is_conv_approval_pending(cl.conversation_id)
    )
  );
