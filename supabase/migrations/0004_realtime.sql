-- 0004_realtime.sql — publication + realtime authorization (docs/db-schema.md §0004)
--
-- postgres_changes: messages (delivery), message_reactions, call_logs (incoming
-- call trigger). contact_requests được add vào publication trong 0005 (bảng đó
-- chưa tồn tại ở đây).
--
-- Broadcast/presence topics (private channels — client phải tạo channel với
-- { config: { private: true } }):
--   conv:{id}        typing / receipts / call signaling — chỉ member join
--   family:{id}      contact_request notify — member của family (policies ở 0006,
--                    vì cần bảng family_members)
--   presence:global  presence — authenticated

do $$
declare
  t text;
begin
  foreach t in array array['messages', 'message_reactions', 'call_logs']
  loop
    if exists (select 1 from pg_tables where schemaname = 'public' and tablename = t)
       and not exists (select 1 from pg_publication_tables
                       where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;

-- ============ Realtime Authorization — policies trên realtime.messages ============
-- realtime.topic() = channel topic đang join; extension = 'broadcast'|'presence'.
-- Guard regex trước khi cast uuid (topic giả 'conv:not-a-uuid' → false thay vì lỗi).

-- conv:{id} — broadcast (typing/receipt/call signaling): member join + send.
create policy realtime_conv_select on realtime.messages
  for select to authenticated
  using (
    extension = 'broadcast'
    and (select realtime.topic()) like 'conv:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and is_conv_member(split_part((select realtime.topic()), ':', 2)::uuid));

create policy realtime_conv_insert on realtime.messages
  for insert to authenticated
  with check (
    extension = 'broadcast'
    and (select realtime.topic()) like 'conv:%'
    and split_part((select realtime.topic()), ':', 2)
        ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and is_conv_member(split_part((select realtime.topic()), ':', 2)::uuid));

-- presence:global — mọi authenticated track + listen presence.
create policy realtime_presence_select on realtime.messages
  for select to authenticated
  using (extension = 'presence' and (select realtime.topic()) = 'presence:global');

create policy realtime_presence_insert on realtime.messages
  for insert to authenticated
  with check (extension = 'presence' and (select realtime.topic()) = 'presence:global');
