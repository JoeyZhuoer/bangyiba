CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_key TEXT NOT NULL UNIQUE,
  password_digest TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE account_sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX account_sessions_expiry ON account_sessions (expires_at);
--> statement-breakpoint
CREATE TABLE account_attempts (
  bucket TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX account_attempts_reset ON account_attempts (reset_at);
--> statement-breakpoint
CREATE TABLE game_results (
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  match_id TEXT NOT NULL,
  play_type TEXT NOT NULL CHECK (play_type IN ('solo', 'online')),
  quiz_mode TEXT NOT NULL CHECK (quiz_mode IN ('character', 'song')),
  outcome TEXT NOT NULL CHECK (outcome IN ('win', 'loss', 'draw')),
  guesses INTEGER NOT NULL CHECK (typeof(guesses) = 'integer' AND guesses >= 0),
  correct INTEGER NOT NULL CHECK (typeof(correct) = 'integer' AND correct BETWEEN 0 AND guesses),
  completed_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, play_type, match_id)
);
--> statement-breakpoint
CREATE INDEX game_results_leaderboard ON game_results (play_type, quiz_mode, account_id);
