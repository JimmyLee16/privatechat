-- 0034_disappearing.sql — tin nhắn tự huỷ (disappearing messages)
--
-- ADULTS-ONLY — QUYẾT ĐỊNH CỦA CHỦ DỰ ÁN: chỉ người lớn bật/tắt timer tự
-- huỷ của conversation (con không có entry point). Timer là metadata của
-- conv (plaintext); nội dung tin nhắn vẫn ciphertext E2E như thường.
--
-- Luồng:
--   1. RPC set_disappearing(conv, '24 hours'|'7 days'|'30 days'|null) →
--      conversations.disappearing_after (interval, null = tắt). RPC là
--      đường ghi DUY NHẤT của client: 0032_family_hotfix đã revoke
--      table-level UPDATE trên conversations và chỉ grant lại cột cụ thể
--      → cột mới disappearing_after KHÔNG nằm trong grant list → client
--      không PATCH trực tiếp được (chỉ service role / RPC definer).
--   2. Trigger BEFORE INSERT trên messages tự điền expires_at = now() +
--      timer của conv (pattern trigger-fill 0016/0023 — client không gửi
--      giá trị → không tự quyết thời điểm hết hạn).
--   3. msg_select (recreate — điều kiện gốc 0002_rls.sql giữ VERBATIM)
--      thêm filter expires_at → tin quá hạn tự ẨN với MỌI query SELECT:
--      fetch client, parent monitor view, unread_counts, realtime
--      row-level.
--   4. pg_cron quét mỗi 10 phút, DELETE vĩnh viễn row quá hạn khỏi DB.
--
-- Nghiệp vụ (chuẩn disappearing messages): tin gửi TRƯỚC khi bật timer
-- không có expires_at → không tự huỷ; tắt timer KHÔNG hoàn tác expires_at
-- của tin đã gửi (mỗi tin khoá thời điểm gửi của chính nó).
--
-- NOTE: số 0032 trùng prefix với 0032_family_hotfix (đã tồn tại trước) —
-- hai migration độc lập về schema, không ràng buộc thứ tự apply.

-- ============ 1. Cột mới ============
alter table public.conversations
  add column if not exists disappearing_after interval;  -- null = tắt

alter table public.messages
  add column if not exists expires_at timestamptz;       -- null = không tự huỷ

-- Partial index phục vụ cron sweep (expires_at < now()) — chỉ index row có
-- timer vì đa số row null. Phụ thêm so với contract (best practice: index
-- cột nằm trong predicate của job DELETE định kỳ).
create index if not exists messages_expires_at_idx
  on public.messages (expires_at)
  where expires_at is not null;

-- ============ 2. Trigger: tự tính expires_at theo timer của conv =========
-- Chỉ điền khi NEW.expires_at is null; conv không có timer (v_after null)
-- → bỏ qua, tin thường. (Nếu service-role backfill cần expires_at riêng
-- thì cung cấp sẵn tại INSERT — trigger giữ nguyên.)
create or replace function public.set_message_expiry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_after interval;
begin
  if new.expires_at is null then
    select disappearing_after into v_after
      from public.conversations
     where id = new.conversation_id;
    if v_after is not null then
      new.expires_at := now() + v_after;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists set_message_expiry_trigger on public.messages;
create trigger set_message_expiry_trigger
  before insert on public.messages
  for each row execute function public.set_message_expiry();

-- ============ 3. RPC bật/tắt timer (adults-only) ==========================
-- Pattern 0010 (set_conv_muted): security definer, chỉ đụng đúng cột
-- disappearing_after của đúng conv — không cần mở conv_update policy.
--
-- Throws (theo thứ tự guard):
--   'unauthorized' — chưa đăng nhập
--   'not_allowed'  — caller là child (adults-only)
--   'not_member'   — caller không phải member của p_conv
--   'bad_after'    — p_after ngoài whitelist ('24 hours','7 days','30 days')
create or replace function set_disappearing(p_conv uuid, p_after interval)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'unauthorized'; end if;
  if is_child(v_me) then raise exception 'not_allowed'; end if;
  if not is_conv_member(p_conv, v_me) then raise exception 'not_member'; end if;
  if p_after is not null
     and p_after not in ('24 hours', '7 days', '30 days') then
    raise exception 'bad_after';
  end if;

  update public.conversations
     set disappearing_after = p_after
   where id = p_conv;
end
$$;

grant execute on function set_disappearing(uuid, interval) to authenticated;

-- ============ 4. msg_select: ẩn tin đã quá hạn ===========================
-- Recreate policy msg_select (def gốc 0002_rls.sql — điều kiện giữ
-- VERBATIM) + filter expires_at. Row quá hạn vô hình với MỌI SELECT của
-- authenticated: kể cả parent monitor view (is_parent_of_member) và
-- row-level filter của realtime postgres_changes.
drop policy if exists msg_select on public.messages;
create policy msg_select on public.messages
  for select to authenticated
  using (
    (is_conv_member(conversation_id) or is_parent_of_member(conversation_id))
    and (expires_at is null or expires_at > now())
  );

-- ============ 5. pg_cron: sweep & xoá vĩnh viễn tin quá hạn ==============
-- Job chạy mỗi 10 phút với owner (postgres) → không bị RLS chặn.
-- Idempotent: unschedule-if-exists rồi schedule lại (re-run migration an
-- toàn — không duplicate job).
-- LƯU Ý: storage blob attachment của message bị xoá sẽ MỒ CÔI (bucket
-- chưa có lifecycle rule dọn theo message) — defer lifecycle rule, cần
-- sweep riêng trong follow-up.
create extension if not exists pg_cron;

select cron.unschedule('pc-sweep-expired-messages')
  where exists (select 1 from cron.job where jobname = 'pc-sweep-expired-messages');
select cron.schedule('pc-sweep-expired-messages', '*/10 * * * *',
  $$delete from public.messages where expires_at is not null and expires_at < now()$$);

-- ============ Smoke checks (chạy tay sau migrate — không tự động) ==========
-- Ký hiệu: ADULT_A — người lớn, member của conv; CHILD_C — con (role
-- 'child' trong family_members); OUTSIDER — authenticated không thuộc conv.
--
-- S1 — Trigger điền expires_at khi conv có timer:
--   -- session ADULT_A:
--   select set_disappearing('<conv>', interval '24 hours');
--   select disappearing_after from conversations where id = '<conv>';
--   --   → '24:00:00' (không null)
--   -- gửi 1 tin qua app vào conv, rồi:
--   select expires_at from messages
--     where conversation_id = '<conv>' order by created_at desc limit 1;
--   --   → ≈ created_at + 24h (KHÔNG null)
--
-- S2 — Trigger bỏ qua khi conv tắt timer:
--   select set_disappearing('<conv>', null);
--   select disappearing_after from conversations where id = '<conv>';
--   --   → null
--   -- gửi tin mới vào conv → expires_at IS NULL (tin thường).
--
-- S2b — Hành vi hiện tại (documented): nếu INSERT supply sẵn expires_at
--   thì trigger GIỮ NGUYÊN (chỉ fill khi null). Client hợp lệ không bao
--   giờ gửi — xem open question về chặn client-supplied expires_at.
--
-- S3 — msg_select ẩn tin quá hạn (session ADULT_A):
--   -- service role / postgres đẩy expires_at lùi quá khứ:
--   update messages set expires_at = now() - interval '1 hour'
--     where id = '<msg>';
--   select id from messages where id = '<msg>';   -- 0 rows (RLS lọc)
--   -- SELECT privilege không bị thu hồi — chỉ RLS filter:
--   select has_column_privilege('authenticated','public.messages',
--                               'expires_at','SELECT');  -- true
--
-- S4 — set_disappearing guards (theo thứ tự):
--   -- anon (không đăng nhập):
--   --   select set_disappearing('<conv>', interval '24 hours');
--   --   → ERROR: unauthorized
--   -- session CHILD_C:   → ERROR: not_allowed
--   -- session OUTSIDER:  → ERROR: not_member
--   -- session ADULT_A:  select set_disappearing('<conv>', interval '2 days');
--   --   → ERROR: bad_after
--   -- session ADULT_A:  select set_disappearing('<conv>', null); -- OK (tắt)
--
-- S5 — cron job tồn tại:
--   select jobid, jobname, schedule, command from cron.job
--     where jobname = 'pc-sweep-expired-messages';
--   --   → 1 row, '*/10 * * * *'
--
-- LƯU Ý REALTIME: postgres_changes vẫn push row expired cho client ĐÃ
-- subscribe (event DELETE của cron sweep bị chính msg_select lọc theo
-- row cũ → client không nhận được thông báo xoá) — client filter render
-- theo expires_at là đủ cho MVP.
