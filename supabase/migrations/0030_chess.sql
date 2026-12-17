-- 0030_chess.sql — widen game_type check cho chess 2P (WAVE 8): session
-- 2P tạo qua createGameSession cần type hợp lệ ở game_sessions; game_scores
-- widen đồng bộ cho leaderboard solo nếu có variant sau.

alter table public.game_sessions
  drop constraint if exists game_sessions_game_type_check;
alter table public.game_sessions
  add constraint game_sessions_game_type_check
  check (game_type in
    ('caro3','gomoku','connect4','memory','rps','mathrace','battleship',
     'checkers','mancala','g2048','mines','flappy','quiz','wordchain',
     'sudoku','simon','snake','breakout',
     'tetris','pong','whack','stack','invaders','fruitninja','memorysolo',
     'maze','pianotiles','slide15','chess'));

alter table public.game_scores
  drop constraint if exists game_scores_game_type_check;
alter table public.game_scores
  add constraint game_scores_game_type_check
  check (game_type in
    ('caro3','gomoku','connect4','memory','rps','mathrace','battleship',
     'checkers','mancala','g2048','mines','flappy','quiz','wordchain',
     'sudoku','simon','snake','breakout',
     'tetris','pong','whack','stack','invaders','fruitninja','memorysolo',
     'maze','pianotiles','slide15','chess'));
