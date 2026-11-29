CREATE TABLE oauth_connections (
  provider TEXT NOT NULL CHECK (provider IN ('google', 'qq')),
  subject_hash TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  PRIMARY KEY (provider, subject_hash),
  UNIQUE (account_id, provider)
);
--> statement-breakpoint
CREATE TABLE oauth_attempts (
  state_hash TEXT PRIMARY KEY,
  browser_hash TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'qq')),
  origin TEXT NOT NULL,
  verifier TEXT NOT NULL,
  link_account_id TEXT REFERENCES accounts (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX oauth_attempts_expiry ON oauth_attempts (expires_at);
