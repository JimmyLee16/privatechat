-- 0023_games.sql — mini-game trong conversation (game_sessions + game_moves)
--
-- Mô hình: session = metadata ván (ai chơi, trạng thái, kết quả), moves =
-- APPEND-ONLY log — client replay moves để suy ra board state (không có cột
-- state mutable → không race "ai ghi đè ai"). PK (session_id, seq) chống
-- duplicate khi 2 client cùng insert 1 seq.
--
-- Payload plaintext jsonb (KHÔNG ciphertext): nước cờ không phải nội dung
-- riêng tư, RLS lo quyền đọc; plaintext cho parent monitor xem được cả 2
-- phía ván của con. Invite/kết quả ván vẫn đi qua messages.message_type='game'
-- (ciphertext E2E như mọi tin nhắn khác).
--
-- Hidden-info games (oẳn tù tì, bắn tàu) dùng commit–reveal: kind='commit'
-- chứa sha256(secret), secret chỉ lộ ở kind='reveal' sau khi cả 2 commit —
-- chống đối thủ đọc trước, không phải bảo mật server.
--
-- Realtime: postgres_changes trên channel conv:{id} (policy
-- realtime_conv_pgc_select ở 0021 cover mọi table trên channel đó — không
-- cần policy realtime.messages mới; row-level vẫn do RLS bảng này quyết).
-- game_moves.conversation_id trigger-fill từ session (client không gửi →
-- không gian lận được filter — pattern 0016).

create table if not exists public.game_sessions (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations on delete cascade,
  game_type       text not null check (game_type in
                  ('caro3','gomoku','connect4','memory','rps','mathrace',
                   'battleship','checkers','mancala','g2048','mines','flappy')),
  created_by      uuid not null references public.profiles,
  p1_id           uuid not null references public.profiles,   -- luôn = created_by
  p2_id           uuid references public.profiles,            -- null tới khi claim ghế
  status          text not null default 'pending'
                  check (status in ('pending','active','finished','cancelled')),
  winner_id       uuid references public.profiles,            -- null = hoà/chưa xong
  result          text,                                       -- 'win','draw','resign','score'…
  seed            int,                                        -- RNG chung: mathrace đề, memory shuffle
  config          jsonb,                                      -- board size, best-of-N… (tùy game)
  created_at      timestamptz not null default now(),
  started_at      timestamptz,
  finished_at     timestamptz
);

create index if not exists game_sessions_conv_idx
  on public.game_sessions (conversation_id);
-- Lobby "đang chơi của tôi": where (p1_id=me or p2_id=me) and status='active'
create index if not exists game_sessions_p1_idx on public.game_sessions (p1_id);
create index if not exists game_sessions_p2_idx on public.game_sessions (p2_id);

create table if not exists public.game_moves (
  session_id      uuid not null references public.game_sessions on delete cascade,
  seq             int  not null,                              -- 1,2,3… per session
  conversation_id uuid not null references public.conversations on delete cascade,
  player_id       uuid not null references public.profiles,
  kind            text not null default 'move'
                  check (kind in ('move','commit','reveal','setup','resign',
                                  'draw_offer','draw_accept','done')),
  payload         jsonb not null,
  created_at      timestamptz not null default now(),
  primary key (session_id, seq)
);

create index if not exists game_moves_conv_idx
  on public.game_moves (conversation_id);

-- conv_id điền từ session trước insert — chạy trước WITH CHECK nên gm_insert
-- thấy được conv_id (pattern set_reaction_conv ở 0016).
create or replace function public.set_game_move_conv()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select conversation_id into new.conversation_id
    from public.game_sessions
   where id = new.session_id;
  return new;
end $$;

drop trigger if exists trg_game_move_conv on public.game_moves;
create trigger trg_game_move_conv
  before insert on public.game_moves
  for each row execute function public.set_game_move_conv();

-- ============ message_type + 'game' (invite/kết quả ván = tin nhắn) =========
alter table public.messages drop constraint if exists messages_message_type_check;
alter table public.messages add constraint messages_message_type_check
  check (message_type in ('text','system','file','call','game'));

-- ============ child_controls.games_enabled — parent tắt game của con ======
-- Client-gate như calls_enabled: UI ẩn entry points; không cần server-side
-- enforce (gửi game khi bị tắt chỉ là vi phạm UX, không phải lỗ bảo mật).
alter table public.child_controls
  add column if not exists games_enabled boolean not null default true;

-- ============ RLS ============
alter table public.game_sessions enable row level security;
alter table public.game_moves    enable row level security;

-- Member conv đọc; parent monitor đọc ván của con (cả 2 phía — plaintext).
create policy gs_select on public.game_sessions
  for select to authenticated
  using (is_conv_member(conversation_id) or is_parent_of_member(conversation_id));

-- Tạo session: chỉ chính mình là p1, member conv, quiet hours chặn như msg,
-- conv chờ duyệt cũng chặn (mirror msg_insert ở 0022).
create policy gs_insert on public.game_sessions
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and p1_id = auth.uid()
    and is_conv_member(conversation_id)
    and not is_quiet_blocked(auth.uid())
    and not is_conv_approval_pending(conversation_id));

-- Update: player của ván (p1/p2). Ngoại lệ claim ghế: session pending thì
-- member conv nào cũng update được (accept → set p2_id=self; cancel/decline).
-- Column-level guard (không được sửa p1…) không làm được bằng RLS — chấp nhận:
-- family app, peer replay vẫn flag kết quả gian lận phía client.
create policy gs_update on public.game_sessions
  for update to authenticated
  using (
    auth.uid() in (p1_id, p2_id)
    or (status = 'pending' and is_conv_member(conversation_id))
  )
  with check (
    auth.uid() in (p1_id, p2_id)
    or (status = 'cancelled' and is_conv_member(conversation_id))
  );

-- Moves: member đọc, parent đọc. Insert: chỉ player của session ACTIVE,
-- tự khai player_id=auth.uid(), quiet hours chặn. KHÔNG update/delete policy
-- → append-only.
create policy gm_select on public.game_moves
  for select to authenticated
  using (is_conv_member(conversation_id) or is_parent_of_member(conversation_id));

create policy gm_insert on public.game_moves
  for insert to authenticated
  with check (
    player_id = auth.uid()
    and is_conv_member(conversation_id)
    and not is_quiet_blocked(auth.uid())
    and exists (select 1 from public.game_sessions s
                where s.id = session_id
                  and s.status = 'active'
                  and auth.uid() in (s.p1_id, s.p2_id)));

-- ============ realtime publication (pattern do-block ở 0004) ============
do $$
declare
  t text;
begin
  foreach t in array array['game_sessions', 'game_moves']
  loop
    if exists (select 1 from pg_tables where schemaname = 'public' and tablename = t)
       and not exists (select 1 from pg_publication_tables
                       where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;
