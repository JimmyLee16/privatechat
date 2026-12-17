-- 0051_game_authz_moves.sql — W1-G/C7: chốt vòng đời session và cấp seq server.
--
-- Không apply từ agent (R3/R10). Không validate luật game server-side: RPC chỉ
-- kiểm actor/session active, structural caps và sequence. Engine client vẫn là
-- nơi replay/validate luật và quyết outcome (client-trust theo contract).

-- ============ 1. Session: initial state + actor/visibility guards ============

create or replace function public.enforce_game_session_initial()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and public.pc_account_deletion_active(auth.uid()) then
    raise exception 'account_deletion_active';
  end if;
  -- service_role/migration (auth.uid() null) giữ quyền backfill. Mọi insert
  -- client phải bắt đầu là lời mời pending, ghế p2 trống, chưa có kết quả.
  if auth.uid() is not null and (
       new.status <> 'pending'
       or new.p2_id is not null
       or new.winner_id is not null
       or new.result is not null
       or new.started_at is not null
       or new.finished_at is not null
     ) then
    raise exception 'invalid_initial_session';
  end if;
  return new;
end $$;

drop trigger if exists trg_game_session_initial on public.game_sessions;
create trigger trg_game_session_initial
  before insert on public.game_sessions
  for each row execute function public.enforce_game_session_initial();

create or replace function public.enforce_game_session_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then return new; end if;

  -- Column grant bên dưới là barrier chính; trigger này chốt thêm trước mọi
  -- definer/role có UPDATE để private không thể lọt ra lobby scope.
  if new.visibility is distinct from old.visibility then
    raise exception 'visibility_immutable';
  end if;

  if old.status in ('finished', 'cancelled') then
    raise exception 'session_closed';
  end if;

  -- Claim ghế: chỉ chính joiner, không host tự chiếm cả hai ghế, không đổi
  -- người đang ngồi. Trả ghế: CHỈ host hoặc chính p2 hiện tại.
  if new.p2_id is distinct from old.p2_id then
    if old.status <> 'pending' then
      raise exception 'players_immutable';
    elsif old.p2_id is null and new.p2_id is not null then
      if new.p2_id is distinct from auth.uid() or new.p2_id = old.p1_id then
        raise exception 'invalid_join_actor';
      end if;
    elsif old.p2_id is not null and new.p2_id is null then
      if auth.uid() is distinct from old.p1_id
         and auth.uid() is distinct from old.p2_id then
        raise exception 'release_actor_only';
      end if;
      if new.status <> 'pending' then
        raise exception 'invalid_release';
      end if;
    else
      raise exception 'invalid_seat_change';
    end if;
  end if;

  if new.status is distinct from old.status then
    if old.status = 'pending' and new.status = 'active' then
      if new.p2_id is null or new.started_at is null then
        raise exception 'invalid_start_state';
      end if;
      -- join_mode='confirm' tiếp tục do trg_game_join_confirm chặn non-host.
    elsif old.status = 'pending' and new.status = 'cancelled' then
      if auth.uid() is distinct from old.p1_id then
        raise exception 'cancel_host_only';
      end if;
    elsif old.status = 'active' and new.status = 'finished' then
      if auth.uid() is distinct from old.p1_id
         and auth.uid() is distinct from old.p2_id then
        raise exception 'finish_player_only';
      end if;
      if new.result is null or new.finished_at is null
         or (new.winner_id is not null
             and new.winner_id not in (old.p1_id, old.p2_id)) then
        raise exception 'invalid_finish_state';
      end if;
    else
      raise exception 'invalid_session_transition';
    end if;
  end if;

  if new.status in ('pending', 'active')
     and (new.winner_id is not null or new.result is not null
          or new.finished_at is not null) then
    raise exception 'invalid_result_state';
  end if;

  return new;
end $$;

drop trigger if exists trg_game_session_update on public.game_sessions;
create trigger trg_game_session_update
  before update on public.game_sessions
  for each row execute function public.enforce_game_session_update();

-- 0039 từng grant cả visibility. Phải revoke TABLE-level rồi grant lại từng
-- cột; một REVOKE UPDATE(visibility) đơn lẻ không thắng table-level grant.
revoke update on public.game_sessions from authenticated, anon;
grant update (p2_id, status, winner_id, result, config, started_at, finished_at)
  on public.game_sessions to authenticated;

revoke execute on function public.enforce_game_session_initial() from public, anon, authenticated;
revoke execute on function public.enforce_game_session_update() from public, anon, authenticated;

-- ============ 2. append_game_move: lock + server seq + structural caps ======

create or replace function public.append_game_move(
  p_session_id uuid,
  p_kind text,
  p_payload jsonb
)
returns public.game_moves
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_session public.game_sessions%rowtype;
  v_move public.game_moves%rowtype;
  v_count bigint;
  v_last_seq bigint;
  v_next_seq bigint;
  v_move_cap integer;
begin
  if v_me is null then raise exception 'unauthorized'; end if;
  if public.pc_account_deletion_active(v_me) then
    raise exception 'account_deletion_active';
  end if;
  if p_session_id is null then raise exception 'session_not_found'; end if;
  if p_kind is null or p_kind not in
     ('move','commit','reveal','setup','resign','draw_offer','draw_accept','done') then
    raise exception 'invalid_move_kind';
  end if;
  if p_payload is null then raise exception 'invalid_payload'; end if;
  if pg_catalog.octet_length(pg_catalog.convert_to(p_payload::text, 'UTF8')) > 16384 then
    raise exception 'payload_too_large';
  end if;

  -- Serialize mọi RPC append của cùng session. max(seq)+1 và INSERT nằm trong
  -- cùng transaction nên hai client không thể nhận cùng seq.
  select * into v_session
    from public.game_sessions
   where id = p_session_id
   for update;
  if not found then raise exception 'session_not_found'; end if;
  if v_session.status <> 'active' then raise exception 'session_not_active'; end if;
  if v_session.p2_id is null
     or (v_me is distinct from v_session.p1_id
         and v_me is distinct from v_session.p2_id) then
    raise exception 'not_active_player';
  end if;
  if v_session.conversation_id is not null
     and not public.is_conv_member(v_session.conversation_id, v_me) then
    raise exception 'not_conversation_member';
  end if;
  if public.is_quiet_blocked(v_me) then raise exception 'quiet_hours'; end if;
  if not public.games_allowed(v_me) then raise exception 'games_disabled'; end if;

  -- Cap theo shape game, không theo luật nước đi. Các game async ít move có
  -- cap thấp hơn; mặc định 512 đủ cho turn-based hiện có.
  v_move_cap := case v_session.game_type
    when 'mathrace' then 16
    when 'quiz' then 16
    when 'rps' then 64
    when 'battleship' then 512
    else 512
  end;

  select count(*), coalesce(max(seq), 0)
    into v_count, v_last_seq
    from public.game_moves
   where session_id = p_session_id;

  if v_count >= v_move_cap then raise exception 'move_cap_exceeded'; end if;
  -- Chặn cả legacy row INT_MAX/INT_MAX-1 trước phép cộng và trước INSERT.
  if v_last_seq >= 2147483646 then raise exception 'seq_exhausted'; end if;
  v_next_seq := v_last_seq + 1;
  if v_next_seq < 1 or v_next_seq > 2147483646 then
    raise exception 'seq_exhausted';
  end if;

  insert into public.game_moves
    (session_id, seq, conversation_id, player_id, kind, payload)
  values
    (p_session_id, v_next_seq, v_session.conversation_id, v_me, p_kind, p_payload)
  returning * into v_move;

  return v_move;
end $$;

-- Direct insert từ client phải đóng, nếu không vẫn ghi được INT_MAX và bypass
-- cap/lock. SECURITY DEFINER owner của RPC vẫn insert được; auth checks ở trên
-- bắt buộc vì definer bypass RLS.
revoke insert on public.game_moves from authenticated, anon;
revoke execute on function public.append_game_move(uuid, text, jsonb) from public, anon;
grant execute on function public.append_game_move(uuid, text, jsonb)
  to authenticated, service_role;

-- Local/staging negative checklist (không chạy production từ lane):
--  1. player UPDATE visibility private→public → permission denied for column;
--     definer update cũng gặp visibility_immutable nếu auth.uid() tồn tại.
--  2. non-p1 pending→cancelled → cancel_host_only; lobby peer thứ ba trả ghế
--     → release_actor_only; host và p2 hiện tại release thành công.
--  3. INSERT game_moves trực tiếp → permission denied; RPC anonymous → 42501.
--  4. Seed row seq=INT_MAX (service_role) rồi gọi RPC → seq_exhausted, không
--     có row mới. Hai RPC song song nhận seq liên tiếp, không duplicate.
--  5. payload >16KiB → payload_too_large; vượt per-game cap → move_cap_exceeded.
--  6. INSERT active/p2/winner/result → invalid_initial_session.
