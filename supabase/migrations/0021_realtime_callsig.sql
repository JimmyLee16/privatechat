-- 0021_realtime_callsig.sql — realtime.messages policies cho topic callsig:{callId}
--
-- Call signaling chạy trên channel riêng `callsig:{call_id}` (mỗi cuộc gọi 1
-- topic) thay vì share `conv:{id}` với chat — realtime-js dedupe channel theo
-- topic nên share conv khiến channel signaling bị chat layer (setActiveConv/
-- dropTopic) giết lúc navigate sang /call/[id] → callee mất ICE/hangup sau
-- khi accept.
--
-- Authorization: chỉ caller/callee của call_logs row join + send được
-- (chặt hơn conv:% — member khác của conv không sniff được signaling).
-- `call:{id}` ping fallback vẫn đi qua user:{uid} (policies ở 0009).

create policy realtime_callsig_select on realtime.messages
  for select to authenticated
  using (
    extension = 'broadcast'
    and (select realtime.topic()) like 'callsig:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (
      select 1 from call_logs cl
      where cl.id = split_part((select realtime.topic()), ':', 2)::uuid
        and (cl.caller_id = auth.uid() or cl.callee_id = auth.uid())
    ));

create policy realtime_callsig_insert on realtime.messages
  for insert to authenticated
  with check (
    extension = 'broadcast'
    and (select realtime.topic()) like 'callsig:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (
      select 1 from call_logs cl
      where cl.id = split_part((select realtime.topic()), ':', 2)::uuid
        and (cl.caller_id = auth.uid() or cl.callee_id = auth.uid())
    ));
