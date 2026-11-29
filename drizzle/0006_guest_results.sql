CREATE TABLE guest_game_results (
  guest_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  play_type TEXT NOT NULL CHECK (play_type IN ('solo', 'online')),
  quiz_mode TEXT NOT NULL CHECK (quiz_mode IN ('character', 'song')),
  outcome TEXT NOT NULL CHECK (outcome IN ('win', 'loss', 'draw')),
  guesses INTEGER NOT NULL CHECK (typeof(guesses) = 'integer' AND guesses >= 0),
  correct INTEGER NOT NULL CHECK (typeof(correct) = 'integer' AND correct BETWEEN 0 AND guesses),
  completed_at INTEGER NOT NULL,
  detail TEXT,
  PRIMARY KEY (guest_id, play_type, match_id)
);
--> statement-breakpoint
CREATE INDEX guest_game_results_by_match ON guest_game_results (play_type, match_id);
--> statement-breakpoint
CREATE TABLE guest_claims (
  guest_id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  claimed_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX guest_claims_account ON guest_claims (account_id);
--> statement-breakpoint
CREATE TABLE guest_solo_rounds (
  guest_id TEXT NOT NULL,
  quiz_mode TEXT NOT NULL CHECK (quiz_mode IN ('character', 'song')),
  pool TEXT NOT NULL,
  round_id TEXT NOT NULL UNIQUE,
  revision INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL,
  PRIMARY KEY (guest_id, quiz_mode, pool)
);
