-- Migration 0027: Community Anime Catalog with Per-Field Majority Voting
-- Builds an internal D1-backed suggestion catalog from authenticated users'
-- custom Personal Tracker entries while resisting typos, spam, and fake data.

CREATE TABLE IF NOT EXISTS community_anime (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  normalized_key TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  poster_url TEXT,
  total_episodes INTEGER,
  type TEXT,
  contributor_count INTEGER NOT NULL DEFAULT 1,
  is_locked INTEGER NOT NULL DEFAULT 0,
  is_hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS community_anime_votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  normalized_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  poster_url TEXT,
  total_episodes INTEGER,
  type TEXT,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(normalized_key, user_id)
);

CREATE INDEX IF NOT EXISTS idx_community_anime_normalized_key
  ON community_anime(normalized_key);

CREATE INDEX IF NOT EXISTS idx_community_anime_visible_rank
  ON community_anime(is_hidden, contributor_count DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_community_anime_votes_key
  ON community_anime_votes(normalized_key);
