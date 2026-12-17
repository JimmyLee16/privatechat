-- 0032_family_hotfix.sql — vá 2 CRITICAL của audit 2026-10-01
-- (docs/security-audit-2026-10-01.md §3: C1 + C2)
--
-- C1 — family_members.fm_insert: WITH CHECK chỉ is_family_parent(family_id),
--      user_id + role hoàn toàn client-controlled → bất kỳ authenticated user
--      tự INSERT row đưa nạn nhân thành "con" của mình (PostgREST trực tiếp).
--      Toàn bộ luồng enrollment hợp lệ đã đi qua service-role routes
--      (family/child, family/link, _utils.getOrCreateParentFamily — bypass RLS)
--      → drop policy. RLS deny-by-default: authenticated vẫn còn table-level
--      INSERT grant nhưng không còn policy nào cho phép → deny.
--
-- C2 — conversations.approval_pending: policy conv_update cho member của DM
--      sửa MỌI cột → member tự PATCH approval_pending=false bypass cơ chế
--      cha mẹ duyệt DM. RLS không phân biệt cột → chặn ở lớp column-privilege.
--      Writer hợp lệ duy nhất là approve route (service role — bypass RLS,
--      không bị REVOKE tác động).
--
--      LƯU Ý KỸ THUẬT (bài học verify live 2026-10-01): column-level REVOKE
--      một mình là NO-OP khi UPDATE đến từ table-level grant (attacl NULL →
--      has_column_privilege vẫn true, PostgREST vẫn cho PATCH). Cách đúng:
--      revoke TABLE-level UPDATE + grant lại column-level mọi cột TRỪ
--      approval_pending.

drop policy if exists fm_insert on public.family_members;

revoke update on public.conversations from authenticated, anon;

grant update (id, type, name, avatar_url, avatar_emoji, theme_color, dm_key,
              created_by, last_message_at, created_at)
  on public.conversations to authenticated, anon;

-- ============ Verify sau apply (chạy tay — không tự động) ============
-- 1) Policy đã chết:
--    select policyname from pg_policies
--      where schemaname='public' and tablename='family_members';
--    → KHÔNG còn fm_insert (chỉ fm_select + fm_delete).
--
-- 2) Column privilege đã chặn (PostgREST introspect bằng cùng hàm này):
--    select has_column_privilege('authenticated','public.conversations',
--                                'approval_pending','UPDATE');
--    → false (name/theme_color/avatar_emoji... vẫn true).
--    (information_schema.column_privileges KHÔNG phản ánh đúng carve-out —
--    luôn verify bằng has_column_privilege.)
--
-- 3) Approve route vẫn ghi được (service role bypass RLS + không thuộc
--    authenticated/anon → REVOKE không tác động):
--    POST /api/family/contacts/approve → approval_pending=false hoạt động.
--
-- 4) Client cố chèn family_members (PostgREST, session thường):
--    POST /rest/v1/family_members → 42501 (RLS deny — không policy insert).
-- 5) Client cố PATCH approval_pending:
--    PATCH /rest/v1/conversations → 42501 (insufficient_privilege).
