-- 0024_realtime_pgc_fix.sql — fix postgres_changes delivery chết trong DM
--
-- Root cause (điều tra production 2026-09-28):
--   subscribeConv bind 4 tables trong MỘT postgres_changes batch:
--   messages, message_reactions, pinned_messages, conversation_members.
--   Server (Subscriptions.create) insert tất cả bindings trong 1 transaction
--   join pg_publication_tables — bảng nào không có trong supabase_realtime →
--   num_rows=0 → rollback → subscription_insert_failed (FATAL) → CẢ batch
--   rollback, kể cả messages → realtime.subscription trống → delivery chết.
--   Channel vẫn SUBSCRIBED (join OK) → client tưởng realtime sống, fallback
--   poll bị tắt → tin mới chỉ hiện khi re-open conv (resyncConv).
--   pinned_messages tạo ở 0011, conversation_members bind để syncMembers —
--   nhưng chưa migration nào add 2 bảng này vào publication.

do $$
declare t text;
begin
  foreach t in array array['pinned_messages', 'conversation_members'] loop
    if exists (select 1 from pg_tables
               where schemaname = 'public' and tablename = t)
       and not exists (select 1 from pg_publication_tables
                       where pubname = 'supabase_realtime'
                         and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;

-- ============ req:* join authz — fix Unauthorized lặp lại ================
-- Join-time authz của Realtime chỉ probe SELECT policy với
-- extension='broadcast'/'presence' — realtime_req_pgc_select (0022) dùng
-- extension='postgres_changes' nên KHÔNG BAO GIỜ được đánh giá → req:*
-- private channel join bị Unauthorized mãi → contact_requests realtime chết.
-- Policy broadcast dưới đây chỉ để qua join probe; row visibility của
-- postgres_changes vẫn do RLS contact_requests quyết (cr_select). Giữ y
-- nguyên điều kiện scope topic của 0022.
create policy realtime_req_select on realtime.messages
  for select to authenticated
  using (
    extension = 'broadcast'
    and (select realtime.topic()) like 'req:%'
    and (
      (
        -- req:me:{uid} — chính chủ theo dõi request của mình
        (select realtime.topic()) like 'req:me:%'
        and split_part((select realtime.topic()), ':', 3)
            ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and split_part((select realtime.topic()), ':', 3)::uuid = auth.uid()
      )
      or (
        -- req:fam:{fid} — member family theo dõi request của các con
        (select realtime.topic()) like 'req:fam:%'
        and split_part((select realtime.topic()), ':', 3)
            ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and is_family_member(
              split_part((select realtime.topic()), ':', 3)::uuid)
      )
    ));
