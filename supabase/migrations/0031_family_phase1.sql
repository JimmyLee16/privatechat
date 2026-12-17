-- 0031_family_phase1.sql — Settings Phase 1: giới hạn màn hình + lọc nội dung
-- + server-enforce gọi điện / chơi game (docs/settings-plan.md §1.2, §1.4)
--
-- (a) child_controls += screen_time_enabled / screen_time_minutes /
--     content_filter_enabled — parent bật giới hạn phút/ngày và lọc nội dung.
--     screen_time_minutes NULL = chưa đặt (chưa giới hạn).
-- (b) child_usage_daily — usage tổng theo NGÀY của mỗi con. Con tự ping RPC
--     touch_usage (client ping 60s/tab visible); PK (child_id, date) chống
--     duplicate. Con ghi row của mình; parent chỉ đọc (select).
-- (c) touch_usage(p_delta) — RPC security definer (pattern 0010): chỉ con
--     được ghi, clamp delta ≥ 1, ngày theo giờ Việt Nam.
-- (d) calls_allowed / games_allowed — helper pattern is_child (0002):
--     người lớn luôn true; con theo công tắc calls_enabled / games_enabled
--     trong child_controls (chưa có row controls → mặc định cho phép).
-- (e) Wire server-enforce: cl_insert (call_logs) += calls_allowed;
--     gs_insert / gm_insert += games_allowed; gsc_insert (game_scores) +=
--     games_allowed (đồng bộ intent server-enforce games cho điểm solo).
--     Trước đây các công tắc chỉ là client-gate (UI ẩn nút) — giờ server
--     chặn thật.
--
--     Quan trọng: gs_insert / gm_insert được copy VERBATIM từ bản MỚI NHẤT
--     ở 0025 (có nhánh public lobby, conversation_id null) — KHÔNG dùng bản
--     0023 vì bản đó đòi is_conv_member(conversation_id) với conv null của
--     phòng public → sẽ chặn chết lobby.

-- ============ (a) child_controls: cột mới ============
alter table public.child_controls
  add column if not exists screen_time_enabled  boolean not null default false,
  add column if not exists screen_time_minutes integer,
  add column if not exists content_filter_enabled boolean not null default true;

-- ============ (b) child_usage_daily + RLS ============
create table if not exists public.child_usage_daily (
  child_id uuid not null references public.profiles(id) on delete cascade,
  date     date not null,                     -- ngày theo giờ Việt Nam (xem touch_usage)
  minutes  integer not null default 0,
  primary key (child_id, date)
);

alter table public.child_usage_daily enable row level security;

-- Con đọc row của mình; parent đọc row của con (mirror cc_select ở 0006).
-- is_parent_of(p_parent, p_child) — auth.uid() là parent, child_id là con.
-- Parent KHÔNG có insert/update policy → deny (chỉ đọc).
-- Không có delete policy → deny (row dọn theo FK cascade khi xoá profile).
drop policy if exists cud_select on public.child_usage_daily;
create policy cud_select on public.child_usage_daily
  for select to authenticated
  using (child_id = auth.uid() or is_parent_of(auth.uid(), child_id));

-- Con tự insert row của mình (đường trực tiếp ngoài RPC).
drop policy if exists cud_insert on public.child_usage_daily;
create policy cud_insert on public.child_usage_daily
  for insert to authenticated
  with check (child_id = auth.uid());

-- Con tự update row của mình (with check giữ nguyên child_id — không ghi đè
-- row người khác).
drop policy if exists cud_update on public.child_usage_daily;
create policy cud_update on public.child_usage_daily
  for update to authenticated
  using (child_id = auth.uid())
  with check (child_id = auth.uid());

-- ============ (c) RPC touch_usage (pattern set_conv_muted — 0010) ============
-- Security definer → RLS child_usage_daily không áp cho RPC; guard bên trong
-- đủ chặt: auth + is_child + chỉ đụng row của chính auth.uid().
create or replace function public.touch_usage(p_delta integer)
returns void
language plpgsql security definer set search_path = public as $$
declare
  -- Ngày "hôm nay" theo giờ VIỆT NAM (Asia/Ho_Chi_Minh, UTC+7): gia đình dùng
  -- app ở VN, tổng usage phải tính theo ngày địa phương — nếu theo UTC thì nửa
  -- đêm VN (17:00 UTC) vẫn đếm tiếp vào row "hôm trước" sai ngày.
  v_today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  if auth.uid() is null then
    raise exception 'unauthorized';
  end if;
  if not is_child(auth.uid()) then
    raise exception 'not_child';
  end if;
  -- clamp: delta null hoặc < 1 (0/âm) → tính 1 phút, chống phá số liệu.
  if p_delta is null or p_delta < 1 then
    p_delta := 1;
  end if;
  -- Upsert idempotent: conflict (child_id, date) → cộng dồn, không duplicate row.
  insert into public.child_usage_daily (child_id, date, minutes)
  values (auth.uid(), v_today, p_delta)
  on conflict (child_id, date) do update
    set minutes = public.child_usage_daily.minutes + excluded.minutes;
end
$$;

grant execute on function public.touch_usage(integer) to authenticated;

-- ============ (d) Helpers calls_allowed / games_allowed (pattern is_child — 0002) ============
-- plpgsql stable security definer: plpgsql không bị inlining vào policy,
-- definer giúp thấy row child_controls kể cả khi caller không thấy. Gọi nội
-- bộ từ policies — không cần grant riêng (PUBLIC execute mặc định là vô hại:
-- hàm thuần đọc, trả boolean, không đổi dữ liệu).
create or replace function public.calls_allowed(p_uid uuid)
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return not is_child(p_uid)
      or coalesce((select calls_enabled
                   from public.child_controls
                   where child_id = p_uid), true);
end
$$;

create or replace function public.games_allowed(p_uid uuid)
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return not is_child(p_uid)
      or coalesce((select games_enabled
                   from public.child_controls
                   where child_id = p_uid), true);
end
$$;

-- ============ (e) Wire policies: drop + recreate (điều kiện cũ VERBATIM + 1 clause mới) ============

-- call_logs.cl_insert — bản gốc 0002:182 + calls_allowed:
-- parent tắt calls_enabled của con → con không ghi được call log (server-side
-- guard thật; UI đã ẩn nút gọi từ trước).
drop policy if exists cl_insert on public.call_logs;
create policy cl_insert on public.call_logs
  for insert to authenticated
  with check (
    is_conv_member(conversation_id)
    and caller_id = auth.uid()
    and calls_allowed(auth.uid())
  );

-- game_sessions.gs_insert — copy VERBATIM bản MỚI NHẤT 0025:91 (đủ nhánh
-- public lobby) + games_allowed.
drop policy if exists gs_insert on public.game_sessions;
create policy gs_insert on public.game_sessions
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and p1_id = auth.uid()
    and not is_quiet_blocked(auth.uid())
    and games_allowed(auth.uid())
    and (
      (visibility = 'private'
        and conversation_id is not null
        and is_conv_member(conversation_id)
        and not is_conv_approval_pending(conversation_id))
      or (visibility = 'public' and conversation_id is null)
    ));

-- game_moves.gm_insert — copy VERBATIM bản MỚI NHẤT 0025:134 (nhánh public
-- conv null) + games_allowed.
drop policy if exists gm_insert on public.game_moves;
create policy gm_insert on public.game_moves
  for insert to authenticated
  with check (
    player_id = auth.uid()
    and (conversation_id is null or is_conv_member(conversation_id))
    and not is_quiet_blocked(auth.uid())
    and games_allowed(auth.uid())
    and exists (select 1 from public.game_sessions s
                where s.id = session_id
                  and s.status = 'active'
                  and auth.uid() in (s.p1_id, s.p2_id)));

-- game_scores.gsc_insert — copy VERBATIM bản gốc 0027:53 + games_allowed:
-- chặn luôn điểm solo khi parent tắt game (đồng bộ intent với gs_insert).
drop policy if exists gsc_insert on public.game_scores;
create policy gsc_insert on public.game_scores
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and not is_quiet_blocked(auth.uid())
    and games_allowed(auth.uid())
  );

-- ============ Smoke-check (chạy sau khi coordinator apply) ============
--
-- 1) Cột mới tồn tại + default đúng (kỳ vọng 3 rows):
--      select column_name, data_type, column_default
--        from information_schema.columns
--       where table_schema = 'public' and table_name = 'child_controls'
--         and column_name in ('screen_time_enabled','screen_time_minutes',
--                             'content_filter_enabled');
--      -- screen_time_enabled   boolean  false
--      -- screen_time_minutes   integer  (null)
--      -- content_filter_enabled boolean true
--
-- 2) RLS child_usage_daily isolate (test với 2 user thật hoặc set jwt claims):
--      -- con A:   select * from public.child_usage_daily;          → chỉ row của A
--      -- con B:   select * from public.child_usage_daily
--            where child_id = '<uid_A>';                            → 0 rows
--      -- parent A: select * from public.child_usage_daily
--            where child_id = '<uid_A>';                           → thấy row của con
--      -- parent A: insert/update → RLS chặn (không có policy nào cho parent)
--      -- con A: update public.child_usage_daily set minutes = 0
--            where child_id = '<uid_B>';  → USING không match → 0 rows (im lặng)
--
-- 3) touch_usage upsert idempotent cộng dồn (JWT của con):
--      select public.touch_usage(1);    -- lần 1: insert row hôm nay minutes = 1
--      select public.touch_usage(1);    -- lần 2: upsert → minutes = 2 (vẫn 1 row)
--      select public.touch_usage(null); -- clamp → minutes = 3, không lỗi
--      select minutes from public.child_usage_daily
--       where child_id = auth.uid()
--         and date = (now() at time zone 'Asia/Ho_Chi_Minh')::date;  -- = 3
--      -- JWT của parent: select public.touch_usage(1); → exception 'not_child'
--
-- 4) Policies recreated với điều kiện mới (giữ nguyên điều kiện cũ):
--      select policyname, with_check from pg_policies
--       where schemaname = 'public'
--         and policyname in ('cl_insert','gs_insert','gm_insert','gsc_insert');
--      -- cl_insert : with_check chứa 'calls_allowed(auth.uid())'
--                   + đủ is_conv_member/caller_id như 0002
--      -- gs_insert : chứa 'games_allowed(auth.uid())'
--                   + đủ nhánh private/public + quiet như 0025
--      -- gm_insert : chứa 'games_allowed(auth.uid())'
--                   + (conversation_id is null or is_conv_member…) + exists
--                   active-session như 0025
--      -- gsc_insert: chứa 'games_allowed(auth.uid())'
--                   + user_id/quiet như 0027
--
-- 5) Server-enforce thật (tuỳ chọn — cần user con có row child_controls):
--      -- parent: update public.child_controls set games_enabled = false
--      --          where child_id = '<uid_con>';
--      -- con (JWT con): insert public.game_scores … → RLS violation;
--      --                set games_enabled = true lại → insert được.
