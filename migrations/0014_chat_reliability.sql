-- ============================================================================
-- Migration 0014: Community Chat 3.0 Step 2 (Reliability, Moderation & Sync)
-- Strictly additive migration for Cloudflare D1 Free Tier.
-- Adds idempotent message tracking, edit/soft-delete metadata, per-room read
-- cursors & mute states, user blocks, and chat message moderation reports.
-- ============================================================================

ALTER TABLE chat_messages ADD COLUMN client_msg_id TEXT;
ALTER TABLE chat_messages ADD COLUMN edited_at TEXT;
ALTER TABLE chat_messages ADD COLUMN deleted_at TEXT;
ALTER TABLE chat_messages ADD COLUMN deleted_by TEXT;
ALTER TABLE chat_messages ADD COLUMN updated_at TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_messages_idempotent_client_msg
  ON chat_messages(room_id, author_id, client_msg_id)
  WHERE client_msg_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chat_messages_room_updated
  ON chat_messages(room_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS chat_room_reads (
  user_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  last_read_message_id INTEGER DEFAULT 0,
  is_muted INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, room_id)
);

CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id TEXT NOT NULL,
  blocked_user_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (blocker_id, blocked_user_id)
);

CREATE TABLE IF NOT EXISTS chat_message_reports (
  id TEXT PRIMARY KEY,
  message_id INTEGER NOT NULL,
  room_id TEXT NOT NULL,
  reporter_id TEXT NOT NULL,
  reported_user_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  details TEXT,
  status TEXT DEFAULT 'OPEN',
  resolved_by TEXT,
  resolved_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_chat_message_reports_status_created
  ON chat_message_reports(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_chat_message_reports_message_reporter
  ON chat_message_reports(message_id, reporter_id, status);
