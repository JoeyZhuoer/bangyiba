CREATE TABLE game_results_next (
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  match_id TEXT NOT NULL,
  play_type TEXT NOT NULL CHECK (play_type IN ('solo', 'online')),
  quiz_mode TEXT NOT NULL CHECK (quiz_mode IN ('character', 'song', 'voice')),
  outcome TEXT NOT NULL CHECK (outcome IN ('win', 'loss', 'draw')),
  guesses INTEGER NOT NULL CHECK (typeof(guesses) = 'integer' AND guesses >= 0),
  correct INTEGER NOT NULL CHECK (typeof(correct) = 'integer' AND correct BETWEEN 0 AND guesses),
  completed_at INTEGER NOT NULL,
  detail TEXT,
  PRIMARY KEY (account_id, play_type, match_id)
);
--> statement-breakpoint
INSERT INTO game_results_next (account_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at, detail)
  SELECT account_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at, detail FROM game_results;
--> statement-breakpoint
DROP TABLE game_results;
--> statement-breakpoint
ALTER TABLE game_results_next RENAME TO game_results;
--> statement-breakpoint
CREATE INDEX game_results_leaderboard ON game_results (play_type, quiz_mode, account_id);
--> statement-breakpoint
CREATE TABLE guest_game_results_next (
  guest_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  play_type TEXT NOT NULL CHECK (play_type IN ('solo', 'online')),
  quiz_mode TEXT NOT NULL CHECK (quiz_mode IN ('character', 'song', 'voice')),
  outcome TEXT NOT NULL CHECK (outcome IN ('win', 'loss', 'draw')),
  guesses INTEGER NOT NULL CHECK (typeof(guesses) = 'integer' AND guesses >= 0),
  correct INTEGER NOT NULL CHECK (typeof(correct) = 'integer' AND correct BETWEEN 0 AND guesses),
  completed_at INTEGER NOT NULL,
  detail TEXT,
  PRIMARY KEY (guest_id, play_type, match_id)
);
--> statement-breakpoint
INSERT INTO guest_game_results_next (guest_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at, detail)
  SELECT guest_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at, detail FROM guest_game_results;
--> statement-breakpoint
DROP TABLE guest_game_results;
--> statement-breakpoint
ALTER TABLE guest_game_results_next RENAME TO guest_game_results;
--> statement-breakpoint
CREATE INDEX guest_game_results_by_match ON guest_game_results (play_type, match_id);
--> statement-breakpoint
CREATE TABLE solo_rounds_next (
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  quiz_mode TEXT NOT NULL CHECK (quiz_mode IN ('character', 'song', 'voice')),
  pool TEXT NOT NULL,
  round_id TEXT NOT NULL UNIQUE,
  revision INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL,
  PRIMARY KEY (account_id, quiz_mode, pool)
);
--> statement-breakpoint
INSERT INTO solo_rounds_next (account_id, quiz_mode, pool, round_id, revision, payload)
  SELECT account_id, quiz_mode, pool, round_id, revision, payload FROM solo_rounds;
--> statement-breakpoint
DROP TABLE solo_rounds;
--> statement-breakpoint
ALTER TABLE solo_rounds_next RENAME TO solo_rounds;
--> statement-breakpoint
CREATE TABLE guest_solo_rounds_next (
  guest_id TEXT NOT NULL,
  quiz_mode TEXT NOT NULL CHECK (quiz_mode IN ('character', 'song', 'voice')),
  pool TEXT NOT NULL,
  round_id TEXT NOT NULL UNIQUE,
  revision INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL,
  PRIMARY KEY (guest_id, quiz_mode, pool)
);
--> statement-breakpoint
INSERT INTO guest_solo_rounds_next (guest_id, quiz_mode, pool, round_id, revision, payload)
  SELECT guest_id, quiz_mode, pool, round_id, revision, payload FROM guest_solo_rounds;
--> statement-breakpoint
DROP TABLE guest_solo_rounds;
--> statement-breakpoint
ALTER TABLE guest_solo_rounds_next RENAME TO guest_solo_rounds;
