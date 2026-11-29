CREATE TABLE solo_rounds (
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  quiz_mode TEXT NOT NULL CHECK (quiz_mode IN ('character', 'song')),
  pool TEXT NOT NULL,
  round_id TEXT NOT NULL UNIQUE,
  revision INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL,
  PRIMARY KEY (account_id, quiz_mode, pool)
);
