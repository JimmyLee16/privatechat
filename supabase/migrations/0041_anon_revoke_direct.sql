-- 0041_anon_revoke_direct.sql — thu EXECUTE khỏi ANON (grant TRỰC TIẾP)
--
-- Bài học từ 0040: proacl cho thấy Supabase default privileges
-- (pg_default_acl, FOR ROLE postgres, schema public, type 'f') grant
-- EXECUTE TRỰC TIẾP cho anon với mọi function mới — revoke từ PUBLIC
-- không đủ. Migration này:
--   1. REVOKE EXECUTE từ anon (và public cho chắc) trên mọi function
--      schema public hiện hữu — trừ handle_new_user (trigger auth.users
--      fire với supabase_auth_admin, đã được 0040 grant riêng).
--   2. Sửa DEFAULT PRIVILEGES cho function tương lai trong public —
--      function của migration sau không tự lộ cho anon nữa.
--   3. Giữ grant cho authenticated + service_role (policy/trigger/app).
--
-- Kết quả kỳ vọng: /rpc/* với anon JWT → permission denied toàn bộ;
-- advisors 35 WARN anon_security_definer_function_executable biến mất.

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
    execute format('revoke execute on function %s from anon, public', r.fn);
    execute format('grant execute on function %s to authenticated, service_role', r.fn);
  end loop;
end $$;

-- Function tương lai: default privileges theo CURRENT ROLE (role chạy
-- migration qua endpoint này = role sẽ sở hữu function mới) — "FOR ROLE
-- postgres" bị từ chối (endpoint role không phải postgres/superuser).
alter default privileges in schema public
  revoke execute on functions from anon;
-- Ghi chú vận hành: nếu function mới tạo bởi role KHÁC (dashboard SQL
-- editor chạy as postgres) thì migration đó phải tự
-- `revoke execute on function ... from anon;` — thêm vào checklist review.

-- Trigger auth.users: anon không cần; supabase_auth_admin giữ (0040).
revoke execute on function public.handle_new_user() from anon, public;
grant execute on function public.handle_new_user() to supabase_auth_admin, service_role;

-- ============ Smoke checks ============
-- A1 — has_function_privilege('anon','public.is_parent_of(uuid,uuid)','EXECUTE') → false
-- A2 — authenticated/service_role → true (app + admin không vỡ)
-- A3 — signup user mới (handle_new_user trigger) không lỗi
