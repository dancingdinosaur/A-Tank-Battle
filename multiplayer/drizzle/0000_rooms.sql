CREATE TABLE rooms (
  code TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  host_token TEXT NOT NULL,
  guest_token TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX rooms_expiry ON rooms (expires);
