ALTER TABLE accounts ADD COLUMN email TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX accounts_email ON accounts (email) WHERE email IS NOT NULL;
--> statement-breakpoint
CREATE TABLE account_email_codes (
  challenge_id TEXT PRIMARY KEY,
  email_key TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('register', 'reset', 'link')),
  account_id TEXT NOT NULL,
  code_digest TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_by TEXT,
  UNIQUE (email_key, purpose)
);
--> statement-breakpoint
CREATE INDEX account_email_codes_expiry ON account_email_codes (expires_at);
