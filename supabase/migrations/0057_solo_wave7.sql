-- 0057_solo_wave7.sql — widen game_type check cho 10 game solo mới (WAVE 7,
-- plan doc §14): tetris, pong, whack, stack, invaders, fruitninja, memorysolo,
-- maze, pianotiles, slide15. Solo không tạo session row nhưng cần type hợp lệ
-- ở game_scores (submitGameScore leaderboard).
-- Renumber từ 0029_solo_wave7.sql (file cũ giữ nguyên, superseded — prefix 0029
-- đã bị 0029_reverse_requests.sql chiếm và đã apply trên production).

alter table public.game_sessions
  drop constraint if exists game_sessions_game_type_check;
alter table public.game_sessions
  add constraint game_sessions_game_type_check
  check (game_type in
    ('caro3','gomoku','connect4','memory','rps','mathrace','battleship',
     'checkers','mancala','g2048','mines','flappy','quiz','wordchain',
     'sudoku','simon','snake','breakout',
     'tetris','pong','whack','stack','invaders','fruitninja','memorysolo',
     'maze','pianotiles','slide15'));

alter table public.game_scores
  drop constraint if exists game_scores_game_type_check;
alter table public.game_scores
  add constraint game_scores_game_type_check
  check (game_type in
    ('caro3','gomoku','connect4','memory','rps','mathrace','battleship',
     'checkers','mancala','g2048','mines','flappy','quiz','wordchain',
     'sudoku','simon','snake','breakout',
     'tetris','pong','whack','stack','invaders','fruitninja','memorysolo',
     'maze','pianotiles','slide15'));
