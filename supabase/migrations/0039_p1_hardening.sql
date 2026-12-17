-- 0039_p1_hardening.sql — Security P1 batch (audit M16 + H5)
--
-- Gộp: H5 (gm_select leak moves plaintext), trigger join-confirm bypass
-- (old.join_mode), column-grant carve-out cho messages/call_logs/game_sessions
-- (chặn sửa metadata nhạy cảm: created_at/expires_at/caller_id/seed/join_mode...),
-- contact_requests unique pair + DELETE policy (chống flood), self-approve
-- key-reset guard, game_scores cap, storage mime whitelist.
--
-- PATTERN COLUMN-GRANT (bài học 0032): column-level REVOKE một mình KHÔNG
-- thu hẹp được table-level GRANT → phải REVOKE TABLE-LEVEL rồi GRANT lại
-- TỪNG CỘT được phép update. cột mới thêm sau này phải grant thủ công.

-- ============ (1) H5: can_view_game_session + gm_select ============
create or replace function public.can_view_game_session(p_session uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.game_sessions s
    where s.id = p_session
      and (is_conv_member(s.conversation_id)
           or is_parent_of_member(s.conversation_id)
           or (s.visibility = 'public'
               and (is_game_lobby_peer(s.created_by)
                    or auth.uid() in (s.p1_id, s.p2_id)
                    or is_parent_of(auth.uid(), s.p1_id)
                    or is_parent_of(auth.uid(), s.p2_id)))));
$$;

drop policy if exists gm_select on public.game_moves;
create policy gm_select on public.game_moves
  for select to authenticated
  using (can_view_game_session(session_id));
-- Mirror logic gs_select (không dựa nested-RLS trong subquery — audit H5:
-- production cho thấy mọi user đọc moves của mọi session, kể cả private).

-- ============ (2) Trigger join-confirm: old.join_mode → new.join_mode ============
create or replace function public.enforce_game_join_confirm()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- CHỐN 2-STEP BYPASS (audit M16): trước đây check old.join_mode →
  -- UPDATE#1 đổi join_mode='open' (trigger im) → UPDATE#2 join p2. Giờ
  -- check NEW.join_mode + đã revoke client UPDATE(join_mode) ở (5).
  if old.status = 'pending' and new.status = 'active'
     and new.join_mode = 'confirm'
     and auth.uid() is not null
     and auth.uid() is distinct from old.p1_id then
    raise exception 'host_only_confirm';
  end if;
  return new;
end $$;

-- ============ (3) messages: pin created_at + expires_at (+ cột khoá) ============
-- sender được UPDATE: ciphertext, iv, key_version, deleted_at (recall),
-- edited_at (edit). KHÔNG: created_at (pin mốc gửi — chống xoay timestamps),
-- expires_at (chống sender kéo dài/khử tin nhắn tự huỷ — D1 open #3),
-- conversation_id/sender_id/message_type/id (định danh row).
revoke update on public.messages from authenticated, anon;
grant update (ciphertext, iv, key_version, deleted_at, edited_at)
  on public.messages to authenticated;

-- ============ (4) call_logs: caller/callee chỉ sửa vòng đời cuộc gọi ============
revoke update on public.call_logs from authenticated, anon;
grant update (status, answered_at, ended_at)
  on public.call_logs to authenticated;

-- ============ (5) game_sessions: chặn poison cột game ============
-- player được UPDATE: p2_id (join/rút ghế), status (pending/active/finished),
-- winner_id + result (finish flow — race-safe WHERE status='active' client),
-- config, started_at, finished_at, visibility.
-- KHÔNG: game_type, created_by, p1_id, seed (chống chế RNG), join_mode
-- (đóng bypass trigger), created_at, id, conversation_id.
revoke update on public.game_sessions from authenticated, anon;
grant update (p2_id, status, winner_id, result, config,
              started_at, finished_at, visibility)
  on public.game_sessions to authenticated;

-- ============ (6) contact_requests: unique per PAIR + child cancel ============
-- Index cũ (child_id, contact_id, conversation_id) vô hiệu với DM request
-- (conversation_id NULL) → flood được. Pair-unique khớp mô hình: 1 pair
-- pending tại một thời điểm — duyệt pair thì mở mọi conv.
drop index if exists public.contact_requests_pending_uniq;
create unique index contact_requests_pending_uniq
  on public.contact_requests (child_id, contact_id)
  where status = 'pending';

-- Con được huỷ request pending CỦA MÌNH (giảm spam + nhầm lẫn).
-- (DELETE policy chỉ có USING — Postgres không hỗ trợ WITH CHECK cho DELETE.)
drop policy if exists cr_delete on public.contact_requests;
create policy cr_delete on public.contact_requests
  for delete to authenticated
  using (child_id = auth.uid() and status = 'pending');

-- ============ (7) approve/deny_key_reset: chặn self-approve ============
-- Parent tự duyệt request của chính mình = bypass cooldown 24h (audit M16).

create or replace function public.approve_key_reset(p_req uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_req record;
  v_ok boolean;
begin
  select * into v_req from key_reset_requests where id = p_req;
  if not found then raise exception 'not_found'; end if;
  if v_req.status <> 'pending' then raise exception 'not_pending'; end if;
  if v_req.user_id = auth.uid() then
    raise exception 'self_not_allowed';
  end if;

  select exists (
    select 1 from family_members fm1
    join family_members fm2 on fm2.family_id = fm1.family_id
    where fm1.user_id = auth.uid() and fm1.role in ('dad', 'mom')
      and fm2.user_id = v_req.user_id
  ) into v_ok;
  if not v_ok then raise exception 'not_family_parent'; end if;

  update key_reset_requests
     set status = 'approved', approver_id = auth.uid(), resolved_at = now()
   where id = p_req;
end $$;

create or replace function public.deny_key_reset(p_req uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_req record;
  v_ok boolean;
begin
  select * into v_req from key_reset_requests where id = p_req;
  if not found then raise exception 'not_found'; end if;
  if v_req.status <> 'pending' then raise exception 'not_pending'; end if;
  if v_req.user_id = auth.uid() then
    raise exception 'self_not_allowed';
  end if;

  select exists (
    select 1 from family_members fm1
    join family_members fm2 on fm2.family_id = fm1.family_id
    where fm1.user_id = auth.uid() and fm1.role in ('dad', 'mom')
      and fm2.user_id = v_req.user_id
  ) into v_ok;
  if not v_ok then raise exception 'not_family_parent'; end if;

  update key_reset_requests
     set status = 'denied', approver_id = auth.uid(), resolved_at = now()
   where id = p_req;
end $$;

-- ============ (8) game_scores: cap chống flood leaderboard ============
drop policy if exists gsc_insert on public.game_scores;
create policy gsc_insert on public.game_scores
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and not is_quiet_blocked(auth.uid())
    and games_allowed(auth.uid())
    and (
      select count(*) from public.game_scores gs2
      where gs2.user_id = auth.uid()
        and gs2.created_at > now() - interval '24 hours'
    ) < 200
  );

-- ============ (9) storage: mime whitelist cho bucket attachments ============
-- Encrypted attachments upload 'application/octet-stream' (mime không leak —
-- audit INFO), avatar upload 'image/jpeg' (canvas resize). Khác 2 loại này
-- bị storage từ chối từ giờ.
update storage.buckets
   set allowed_mime_types = '{application/octet-stream,image/jpeg}'::text[]
 where id = 'attachments';

-- ============ Smoke checks (chạy tay sau migrate) ============
-- H5-1: outsider KHÔNG còn đọc moves của private session giữa 2 người lạ
--   (trước: EXISTS chỉ kiểm session tồn tại — moves công khai toàn app).
-- M16-1 (messages): session sender:
--   update messages set expires_at = now() + interval '99 days'
--     where id = '<msg mình>';     -- → permission denied (cột không grant)
--   update messages set created_at = now();  -- → permission denied
--   update messages set edited_at = now() where id = '<msg mình>';  -- → OK
-- M16-2 (game poison): session player:
--   update game_sessions set seed = 12345 where id = '<s>';  -- permission denied
--   update game_sessions set join_mode = 'open' where id = '<s>'; -- denied
--   update game_sessions set p2_id = auth.uid()
--     where id = '<s join_mode=confirm>';  -- trigger host_only_confirm OK
--   -- 2-step bypass: UPDATE join_mode='open' giờ chết ở grant + trigger NEW.
-- M16-3 (self-approve): parent P có request pending của chính P:
--   select approve_key_reset('<req của P>');  -- → ERROR self_not_allowed
-- M16-4 (pair unique): child A xin X pending → xin X lần nữa (conv khác/DM)
--   → unique violation (contact_requests_pending_uniq)
-- M16-5 (cr_delete): child A delete request pending của mình → OK;
--   delete request approved → 0 row (USING lọc)
-- M16-6 (gsc cap): chèn 201 score trong 24h → row 201 RLS violation
-- M16-7 (mime): upload file text/plain lên bucket → storage từ chối
