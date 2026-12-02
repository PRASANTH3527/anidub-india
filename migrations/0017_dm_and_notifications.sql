-- =============================================================================
-- Migration 0017: Social Community 4.0 Phase B
-- Private 1-to-1 Direct Messages (with Message Requests & Safety Controls)
-- & Database-Backed Instagram-Style Social Notification Center (Activity)
-- Strictly additive schema (zero DROP TABLE statements)
-- =============================================================================

-- 1. User DM Privacy Settings
CREATE TABLE IF NOT EXISTS user_privacy_settings (
  user_id TEXT PRIMARY KEY,
  dm_permission TEXT DEFAULT 'everyone', -- 'everyone' | 'followers_only' | 'nobody'
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- 2. Canonical 1-to-1 Direct Message Conversations
-- Stores canonical sorted user IDs (participant_a < participant_b) so each pair has at most 1 row
CREATE TABLE IF NOT EXISTS dm_conversations (
  id TEXT PRIMARY KEY,
  participant_a TEXT NOT NULL,
  participant_b TEXT NOT NULL,
  initiated_by TEXT NOT NULL,
  request_status TEXT DEFAULT 'ACCEPTED', -- 'ACCEPTED' | 'PENDING' | 'DECLINED'
  last_message_id INTEGER,
  last_message_preview TEXT,
  last_message_at TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(participant_a, participant_b)
);

CREATE INDEX IF NOT EXISTS idx_dm_conversations_participant_a
  ON dm_conversations(participant_a, last_message_at DESC);

CREATE INDEX IF NOT EXISTS idx_dm_conversations_participant_b
  ON dm_conversations(participant_b, last_message_at DESC);

-- 3. Per-Participant Read Cursor, Mute & Archive State
CREATE TABLE IF NOT EXISTS dm_participant_state (
  conversation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  last_read_message_id INTEGER DEFAULT 0,
  is_muted INTEGER DEFAULT 0,
  is_archived INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_dm_participant_state_user
  ON dm_participant_state(user_id, conversation_id);

-- 4. Private 1-to-1 Direct Messages
CREATE TABLE IF NOT EXISTS dm_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  content TEXT NOT NULL,
  attached_anime_id TEXT,
  reply_to_id INTEGER,
  reactions_json TEXT DEFAULT '{}',
  client_msg_id TEXT,
  deleted_at TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_dm_messages_conv_id
  ON dm_messages(conversation_id, id ASC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_dm_messages_client_msg_id
  ON dm_messages(conversation_id, sender_id, client_msg_id)
  WHERE client_msg_id IS NOT NULL;

-- 5. Database-Backed Social Notification Center (Activity)
CREATE TABLE IF NOT EXISTS social_notifications (
  id TEXT PRIMARY KEY,
  recipient_id TEXT NOT NULL,
  actor_id TEXT,
  type TEXT NOT NULL, -- 'follow' | 'follow_request' | 'follow_accept' | 'post_like' | 'comment_reply' | 'mention' | 'dm_request' | 'dub_update'
  entity_id TEXT,
  entity_url TEXT,
  title TEXT NOT NULL,
  body TEXT,
  is_read INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_social_notifications_recipient_read_created
  ON social_notifications(recipient_id, is_read, created_at DESC);
