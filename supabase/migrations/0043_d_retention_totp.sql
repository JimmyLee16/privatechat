-- 0043_d_retention_totp.sql — guard TOTP secret (privilege layer) + retention
-- cleanup định kỳ (contact_requests, game_sessions, safety-net messages).
--
-- (a) family_recovery_codes (0015): thiết kế = 0 policy → RLS deny-all, mọi
--     đọc/ghi qua service-role routes (api/family/recovery-code,
--     api/keys/reset-request — verify smoke 5 trong scripts/smoke-recovery.mjs).
--     GAP: table-level grant mặc định Supabase (ALL cho anon+authenticated)
--     vẫn còn → nếu migration tương lai lỡ thêm 1 SELECT policy là secret
--     TOTP lộ ngay qua PostgREST. Chặn ở lớp PRIVILEGE (pattern revoke
--     table-level 0032/0033): revoke ALL khỏi anon+authenticated, grant
--     tường minh lại cho service_role (routes admin bypass RLS + cần
--     privilege — grant tường minh để không phụ thuộc default ACL).
--
-- (b) Retention (pc_daily_retention + cron job 'pc-daily-retention'):
--     • messages.expires_at < now()        → hard delete. ĐÃ có job
--       'pc-sweep-expired-messages' mỗi 10 phút (0034:124-129) — đoạn này chỉ
--       là safety net nếu job kia bị unschedule (DELETE idempotent, chạy 2
--       nơi không hại). pinned_messages cascade theo FK (0011:9, 0001:80).
--     • contact_requests status != 'pending' + decided_at > 90 ngày → delete.
--       decided_at NULL (không nên xảy ra — approve/reject route luôn set,
--       app/api/family/contacts/*) thì GIỮ, an toàn hơn mất audit.
--     • game_sessions status 'finished'/'cancelled' (0023:33) quá 30 ngày →
--       delete; game_moves cascade theo FK (0023:50). Session 'pending'/
--       'active' cũ CỐ Ý giữ — tránh xoá nhầm ván đang chơi/mở; dọn pending
--       bỏ quên là follow-up riêng.
--
-- (c) pg_cron: 0034 đã `create extension if not exists pg_cron` (chạy trước
--     theo thứ tự migration) → ở đây CHỈ schedule, bọc guard pg_extension:
--     thiếu ext thì warn + skip thay vì fail migration (Supabase free có
--     pg_cron nhưng phải enable; môi trường dev có thể không cài).
--
-- (d) Bẫy 0040/0041: Supabase default ACL grant EXECUTE cho anon trên mọi
--     function mới (dashboard SQL chạy as postgres → default privileges
--     0041 của role khác không cứu) → function tạo trong migration này
--     revoke EXECUTE tường minh, chỉ service_role giữ (cron chạy as owner
--     postgres — revoke không ảnh hưởng).

-- ============ (a) family_recovery_codes: khoá privilege layer ============
-- 0 policy giữ nguyên (RLS deny-all vẫn là chốt chính). Revoke này là lớp
-- thứ hai: policy lỡ thêm sau này cũng không đủ để đọc/ghi vì thiếu grant.
revoke all on public.family_recovery_codes from anon, authenticated;
grant select, insert, update, delete
  on public.family_recovery_codes to service_role;

-- ============ (b) pc_daily_retention — dọn dữ liệu hết hạn =============
-- security definer (owner postgres) → bypass RLS, chỉ cron/service_role
-- gọi. Trả void; đếm xoá qua RAISE LOG (xem trong cron.job_run_details /
-- pg logs — không đổi thành TABLE để khỏi phải grant select cho caller).
create or replace function public.pc_daily_retention()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_msg int;
  v_req int;
  v_gs  int;
begin
  -- Safety net cho job 10-phút của 0034 (idempotent overlap).
  delete from public.messages
   where expires_at is not null and expires_at < now();
  get diagnostics v_msg = row_count;

  -- Contact request đã quyết (approved/denied) quá 90 ngày. Row pending
  -- dù cũ vẫn giữ — con có thể đang chờ; decided_at NULL giữ (audit).
  delete from public.contact_requests
   where status <> 'pending'
     and decided_at is not null
     and decided_at < now() - interval '90 days';
  get diagnostics v_req = row_count;

  -- Ván game kết thúc/huỷ quá 30 ngày — moves cascade (0023:50).
  -- coalesce: finished_at null (vd cancel sớm) → fallback created_at.
  delete from public.game_sessions
   where status in ('finished', 'cancelled')
     and coalesce(finished_at, created_at) < now() - interval '30 days';
  get diagnostics v_gs = row_count;

  raise log 'pc_daily_retention: messages=%, contact_requests=%, game_sessions=%',
    v_msg, v_req, v_gs;
end
$$;

-- Bẫy 0040/0041 — tường minh, không trông chờ default privileges.
revoke execute on function public.pc_daily_retention()
  from anon, authenticated, public;
grant execute on function public.pc_daily_retention() to service_role;

-- ============ (c) pg_cron schedule — guard ext ==========================
-- Job chạy 03:17 hằng ngày (giờ server/UTC — giờ thấp điểm). Idempotent:
-- unschedule nếu đã có rồi schedule lại (re-run migration không duplicate).
-- pg_cron đã được 0034 enable; guard phòng môi trường thiếu ext → warn,
-- KHÔNG fail migration (vẫn có thể chạy tay: select pc_daily_retention()).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job
               where jobname = 'pc-daily-retention') then
      perform cron.unschedule('pc-daily-retention');
    end if;
    perform cron.schedule('pc-daily-retention', '17 3 * * *',
      'select public.pc_daily_retention()');
  else
    raise warning 'pg_cron chưa bật — bỏ qua schedule pc-daily-retention. '
      'Bật extension rồi chạy tay: select cron.schedule(''pc-daily-retention'', '
      '''17 3 * * *'', ''select public.pc_daily_retention()''); '
      'hoặc gọi trực tiếp: select public.pc_daily_retention();';
  end if;
end
$$;

-- ============ Smoke checks (chạy tay sau migrate — không tự động) ========
-- S1 — Privilege layer (PostgREST introspect bằng cùng hàm):
--   select has_table_privilege('authenticated',
--     'public.family_recovery_codes', 'SELECT');        -- false
--   select has_table_privilege('anon',
--     'public.family_recovery_codes', 'SELECT');        -- false
--   select has_table_privilege('service_role',
--     'public.family_recovery_codes', 'SELECT');        -- true
--   -- 0 policy giữ nguyên:
--   select policyname from pg_policies
--     where schemaname='public' and tablename='family_recovery_codes';
--   -- → 0 rows
--
-- S2 — Function không lộ cho anon (bẫy 0040/0041):
--   select has_function_privilege('anon',
--     'public.pc_daily_retention()', 'EXECUTE');        -- false
--   select has_function_privilege('authenticated',
--     'public.pc_daily_retention()', 'EXECUTE');        -- false
--   select has_function_privilege('service_role',
--     'public.pc_daily_retention()', 'EXECUTE');        -- true
--
-- S3 — Chạy tay retention (service role / postgres):
--   select public.pc_daily_retention();                 -- void, không lỗi
--   -- kiểm LOG/notice: 'pc_daily_retention: messages=N, ...'
--
-- S4 — Cron job tồn tại (chỉ khi pg_cron enabled):
--   select jobid, jobname, schedule, command from cron.job
--     where jobname = 'pc-daily-retention';
--   -- → 1 row, '17 3 * * *', command 'select public.pc_daily_retention()'
--   -- verify lần chạy gần nhất:
--   select status, return_message, start_time from cron.job_run_details
--     where jobid = (select jobid from cron.job
--                    where jobname='pc-daily-retention')
--     order by start_time desc limit 3;
--
-- S5 — Seed + verify xoá đúng scope (service role):
--   insert into contact_requests (child_id, contact_id, status, decided_at)
--     values ('<CHILD>', '<CONTACT>', 'approved', now() - interval '91 days');
--   insert into contact_requests (child_id, contact_id, status, decided_at)
--     values ('<CHILD>', '<CONTACT>', 'denied', now() - interval '10 days');
--   select public.pc_daily_retention();
--   select status, decided_at from contact_requests
--     where child_id='<CHILD>' and contact_id='<CONTACT>';
--   -- → chỉ còn row 'denied' 10 ngày; row 91 ngày đã mất.
--   -- Tương tự game_sessions: row finished_at>30d mất + moves cascade;
--   --   row 'pending'/'active' cũ vẫn còn (cố ý).
