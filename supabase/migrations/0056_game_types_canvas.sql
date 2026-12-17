-- 0056_game_types_canvas.sql — widen game_type check: + snake, breakout
-- (solo canvas 2D, Wave 0 pre-register — docs/games-polish-plan.md §3.1).
-- Renumber từ 0028_game_types_canvas.sql (file cũ giữ nguyên, superseded —
-- không apply; dùng số 0056 để tránh nhầm với các migration đã apply khác).
--
-- Solo game không tạo session row nhưng cần type hợp lệ ở game_scores
-- (submitGameScore leaderboard) — widen cả 2 constraint cho đồng bộ.
-- Constraint game_scores là inline không tên (0023) → Postgres auto-name
-- game_scores_game_type_check.

alter table public.game_sessions
  drop constraint if exists game_sessions_game_type_check;
alter table public.game_sessions
  add constraint game_sessions_game_type_check
  check (game_type in
    ('caro3','gomoku','connect4','memory','rps','mathrace','battleship',
     'checkers','mancala','g2048','mines','flappy','quiz','wordchain',
     'sudoku','simon','snake','breakout'));

alter table public.game_scores
  drop constraint if exists game_scores_game_type_check;
alter table public.game_scores
  add constraint game_scores_game_type_check
  check (game_type in
    ('caro3','gomoku','connect4','memory','rps','mathrace','battleship',
     'checkers','mancala','g2048','mines','flappy','quiz','wordchain',
     'sudoku','simon','snake','breakout'));
