-- 0040_anon_revoke.sql — đóng dứt điểm residual H6: thu EXECUTE khỏi PUBLIC
-- cho toàn bộ function schema public (giữ grantholders đúng).
--
-- Sau khi 0038 pin body, hàm is_* gọi bởi anon đã vô hại — nhưng với
-- EXECUTE từ PUBLIC, mọi function public vẫn hiện diện trong API /rpc/ của
-- PostgREST cho anon (mặt attack surface + 59 WARN advisors). Pattern
-- hardened chuẩn Supabase: revoke từ public, grant lại authenticated +
-- service_role (policy evaluate chạy với quyền authenticated; trigger trên
-- bảng public cũng fire với vai trò đó; postgres là owner luôn được).
--
-- NGOẠI LỆ: handle_new_user — trigger trên auth.users fire với vai trò
-- supabase_auth_admin (KHÔNG phải authenticated) → revoke khỏi public xong
-- phải grant riêng cho supabase_auth_admin.

do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as fn
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and p.proname not in ('handle_new_user')
  loop
    execute format('revoke execute on function %s from public', r.fn);
    execute format('grant execute on function %s to authenticated, service_role', r.fn);
  end loop;
end $$;

-- Trigger auth.users fire với supabase_auth_admin — grant riêng.
revoke execute on function public.handle_new_user() from public;
grant execute on function public.handle_new_user() to supabase_auth_admin, service_role;

-- ============ Smoke checks ============
-- A1 — anon JWT: POST /rest/v1/rpc/is_parent_of → 42501 permission denied
-- A2 — authenticated JWT: các flow app (DM, duyệt, game) vẫn chạy bình
--      thường (policy evaluate với quyền authenticated).
-- A3 — đăng ký user mới (auth signup → handle_new_user trigger) không lỗi.
-- A4 — advisors security: các WARN *_security_definer_function_executable
--      giảm mạnh (chỉ còn hàm trong schema rls nếu lint quét).
