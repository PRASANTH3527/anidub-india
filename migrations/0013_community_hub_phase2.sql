-- Migration 0013: Community Hub Phase 2 (Arena Polls, Dialogues, Free-Tier D1 Live Chat, Legal Watch Parties)
-- Strictly additive migration using CREATE TABLE IF NOT EXISTS & INSERT OR IGNORE.
-- Never drops or alters existing anime, Phase 1, or Admin tables.

CREATE TABLE IF NOT EXISTS community_polls (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  category TEXT DEFAULT 'dub_battle',
  options_json TEXT NOT NULL,
  is_featured INTEGER DEFAULT 0,
  ends_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS community_poll_votes (
  poll_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  option_index INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (poll_id, user_id)
);

CREATE TABLE IF NOT EXISTS community_dialogues (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL,
  anime_title TEXT NOT NULL,
  anime_id TEXT,
  language TEXT NOT NULL,
  quote_text TEXT NOT NULL,
  upvotes_count INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS community_dialogue_votes (
  dialogue_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (dialogue_id, user_id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  timestamp TEXT NOT NULL DEFAULT (datetime('now')),
  rating REAL,
  language TEXT,
  isReview INTEGER DEFAULT 0,
  clerk_user_id TEXT,
  avatar TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

ALTER TABLE chat_messages ADD COLUMN room_id TEXT NOT NULL DEFAULT 'Global';
ALTER TABLE chat_messages ADD COLUMN author_id TEXT NOT NULL DEFAULT '';
ALTER TABLE chat_messages ADD COLUMN content TEXT NOT NULL DEFAULT '';
ALTER TABLE chat_messages ADD COLUMN reply_to_id INTEGER;
ALTER TABLE chat_messages ADD COLUMN attached_anime_id TEXT;
ALTER TABLE chat_messages ADD COLUMN is_spoiler INTEGER DEFAULT 0;
ALTER TABLE chat_messages ADD COLUMN reactions_json TEXT DEFAULT '{}';

CREATE TABLE IF NOT EXISTS watch_parties (
  id TEXT PRIMARY KEY,
  host_id TEXT NOT NULL,
  anime_title TEXT NOT NULL,
  anime_id TEXT,
  episode_label TEXT NOT NULL,
  ott_platform TEXT NOT NULL,
  playback_seconds INTEGER DEFAULT 0,
  is_playing INTEGER DEFAULT 0,
  state_updated_at TEXT NOT NULL,
  is_active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_community_polls_featured
  ON community_polls(is_featured DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_community_poll_votes_poll
  ON community_poll_votes(poll_id, option_index);

CREATE INDEX IF NOT EXISTS idx_community_dialogues_votes
  ON community_dialogues(upvotes_count DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_chat_messages_room_id
  ON chat_messages(room_id, id ASC);

CREATE INDEX IF NOT EXISTS idx_watch_parties_active
  ON watch_parties(is_active, created_at DESC);

-- Starter Dub Battle & Dream Fan-Cast Polls (idempotent seeds)
INSERT OR IGNORE INTO community_polls (id, question, category, options_json, is_featured, ends_at, created_at)
VALUES
  (
    'poll_dub_battle_tamil_2026',
    'Best Tamil Dub Performance This Season?',
    'dub_battle',
    '["Solo Leveling (Sung Jin-woo)","Demon Slayer (Hashira Cast)","Jujutsu Kaisen (Gojo & Sukuna)"]',
    1,
    '2027-01-01T00:00:00Z',
    '2026-01-01T00:00:00Z'
  ),
  (
    'poll_dub_battle_hindi_2026',
    'Best Action Anime Hindi Dub Voice Acting?',
    'dub_battle',
    '["Jujutsu Kaisen — Shibuya Incident","Naruto Shippuden — Pain Arc","Solo Leveling — Arise Awakening"]',
    0,
    '2027-01-01T00:00:00Z',
    '2026-01-02T00:00:00Z'
  ),
  (
    'poll_dream_cast_zoro_tamil',
    'Dream Tamil Voice Cast for Roronoa Zoro (One Piece)?',
    'dream_cast',
    '["Deep Baritone Shonen Lead","Gritty Dark-Fantasy Swordsman","Classic Mass Hero Dubbing Style"]',
    0,
    '2027-01-01T00:00:00Z',
    '2026-01-03T00:00:00Z'
  );
