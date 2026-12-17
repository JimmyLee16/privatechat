-- 0027_game_scores.sql — bảng xếp hạng + 4 game mới (quiz, wordchain,
-- sudoku, simon)
--
-- game_scores: điểm SOLO (và có thể meta ván quiz) — leaderboard đọc theo
-- scope lobby peer (contact đã duyệt + family) + parent monitor. 2P wins
-- leaderboard aggregate từ game_sessions.finished — không cần row riêng.
--
-- widen game_type check trên game_sessions cho 2P mới: quiz (trắc nghiệm
-- đua điểm, async như mathrace), wordchain (nối chữ, turn-based). sudoku +
-- simon là solo → không cần session row, chỉ cần type hợp lệ ở game_scores.

-- ============ widen game_type check ============
alter table public.game_sessions
  drop constraint if exists game_sessions_game_type_check;
alter table public.game_sessions
  add constraint game_sessions_game_type_check
  check (game_type in
    ('caro3','gomoku','connect4','memory','rps','mathrace','battleship',
     'checkers','mancala','g2048','mines','flappy','quiz','wordchain',
     'sudoku','simon'));

-- ============ game_scores ============
create table if not exists public.game_scores (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles on delete cascade,
  game_type   text not null check (game_type in
              ('caro3','gomoku','connect4','memory','rps','mathrace',
               'battleship','checkers','mancala','g2048','mines','flappy',
               'quiz','wordchain','sudoku','simon')),
  score       integer not null,
  meta        jsonb,                    -- {ms, difficulty, streak…} tuỳ game
  created_at  timestamptz not null default now()
);

create index if not exists game_scores_lb_idx
  on public.game_scores (game_type, score desc, created_at desc);
create index if not exists game_scores_user_idx
  on public.game_scores (user_id, game_type, created_at desc);

alter table public.game_scores enable row level security;

-- Đọc: chính mình, lobby peer của người ghi (cùng vòng quen biết với NGƯỜI
-- CHƠI — leaderboard của một đứa trẻ chỉ cho vòng quen biết nó), parent.
create policy gsc_select on public.game_scores
  for select to authenticated
  using (
    user_id = auth.uid()
    or is_game_lobby_peer(user_id)
    or is_parent_of(auth.uid(), user_id)
  );

-- Ghi: chỉ chính mình + quiet hours (consistent game_sessions insert).
create policy gsc_insert on public.game_scores
  for insert to authenticated
  with check (user_id = auth.uid() and not is_quiet_blocked(auth.uid()));
