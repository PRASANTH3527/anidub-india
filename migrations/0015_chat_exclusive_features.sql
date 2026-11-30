-- ============================================================================
-- Migration 0015: Community Chat 3.0 Step 3 (AniDub India Exclusive Features)
-- Strictly additive migration for Cloudflare D1 Free Tier.
-- Adds Episode-Based Smart Spoiler metadata, Pinned Messages, Thread Replies,
-- @handle Mentions, Structured Dub Radar Cards, On-Demand Cached Message
-- Translations, Saved Messages, and Lazy Anime Discussion Threads.
-- ============================================================================

ALTER TABLE chat_messages ADD COLUMN spoiler_anime_id TEXT;
ALTER TABLE chat_messages ADD COLUMN spoiler_season INTEGER;
ALTER TABLE chat_messages ADD COLUMN spoiler_episode INTEGER;
ALTER TABLE chat_messages ADD COLUMN is_pinned INTEGER DEFAULT 0;
ALTER TABLE chat_messages ADD COLUMN pinned_by TEXT;
ALTER TABLE chat_messages ADD COLUMN pinned_at TEXT;
ALTER TABLE chat_messages ADD COLUMN thread_root_id INTEGER;
ALTER TABLE chat_messages ADD COLUMN mentions_json TEXT DEFAULT '[]';
ALTER TABLE chat_messages ADD COLUMN card_payload_json TEXT;

CREATE INDEX IF NOT EXISTS idx_chat_messages_room_pinned
  ON chat_messages(room_id, is_pinned)
  WHERE is_pinned = 1;

CREATE INDEX IF NOT EXISTS idx_chat_messages_thread_root
  ON chat_messages(room_id, thread_root_id)
  WHERE thread_root_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS chat_message_translations (
  message_id INTEGER NOT NULL,
  target_lang TEXT NOT NULL,
  translated_text TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (message_id, target_lang)
);

CREATE TABLE IF NOT EXISTS chat_saved_messages (
  user_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_saved_messages_user
  ON chat_saved_messages(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS anime_discussion_threads (
  anime_id TEXT PRIMARY KEY,
  room_id TEXT UNIQUE NOT NULL,
  last_message_at TEXT DEFAULT (datetime('now')),
  message_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_anime_discussion_threads_last_msg
  ON anime_discussion_threads(last_message_at DESC);
