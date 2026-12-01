CREATE TABLE online_presence (
  browser_id_hash TEXT PRIMARY KEY NOT NULL,
  account_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX online_presence_expiry ON online_presence (expires_at);
--> statement-breakpoint
CREATE INDEX online_presence_account ON online_presence (account_id);
--> statement-breakpoint
CREATE TABLE presence_admin (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO presence_admin (singleton, account_id)
SELECT 1, id FROM accounts WHERE username_key = '木头';
