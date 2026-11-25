CREATE TABLE online_rooms (
  code TEXT PRIMARY KEY,
  revision INTEGER NOT NULL DEFAULT 0,
  payload TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX online_rooms_expiry ON online_rooms (expires_at);
--> statement-breakpoint
CREATE TABLE online_members (
  player_id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL REFERENCES online_rooms (code) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX online_members_room ON online_members (room_code);
--> statement-breakpoint
CREATE TABLE online_queue (
  player_id TEXT PRIMARY KEY,
  match_key TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX online_queue_match ON online_queue (match_key, joined_at);
--> statement-breakpoint
CREATE INDEX online_queue_expiry ON online_queue (expires_at);
