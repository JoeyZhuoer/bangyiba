CREATE TABLE account_friendships (
  first_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  second_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL,
  accepted_at INTEGER,
  PRIMARY KEY (first_id, second_id),
  CHECK (first_id < second_id),
  CHECK (requested_by IN (first_id, second_id))
);
--> statement-breakpoint
CREATE INDEX account_friendships_second ON account_friendships (second_id);
--> statement-breakpoint
CREATE TABLE room_invitations (
  id TEXT PRIMARY KEY NOT NULL,
  sender_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  room_code TEXT NOT NULL REFERENCES online_rooms (code) ON DELETE CASCADE,
  room_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  claim_token TEXT,
  claim_expires_at INTEGER,
  UNIQUE (sender_id, recipient_id, room_id),
  CHECK (sender_id != recipient_id)
);
--> statement-breakpoint
CREATE INDEX room_invitations_recipient ON room_invitations (recipient_id, expires_at);
--> statement-breakpoint
CREATE INDEX room_invitations_expiry ON room_invitations (expires_at);
--> statement-breakpoint
CREATE INDEX room_invitations_room ON room_invitations (room_code);
