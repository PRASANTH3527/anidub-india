-- Migration 0012: Community Hub Phase 1 (Profiles, Community Feed, Comments, Dub Requests)
-- Strictly additive migration using CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS.
-- Never drops or alters existing anime, franchise, OTT links, or review tables.

CREATE TABLE IF NOT EXISTS user_profiles (
  clerk_user_id TEXT PRIMARY KEY,
  handle TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  cover_theme TEXT DEFAULT 'neon',
  bio TEXT DEFAULT '',
  language_flair TEXT DEFAULT 'Tamil Dub OG',
  squad_id TEXT DEFAULT 'tamil-shinobi',
  xp INTEGER DEFAULT 0,
  streak_days INTEGER DEFAULT 1,
  favorite_anime_ids TEXT DEFAULT '[]',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_follows (
  follower_id TEXT NOT NULL,
  following_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (follower_id, following_id)
);

CREATE TABLE IF NOT EXISTS community_posts (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL,
  post_type TEXT NOT NULL,
  title TEXT,
  content TEXT NOT NULL,
  anime_id TEXT,
  intel_status TEXT DEFAULT 'RUMOR',
  tier_list_json TEXT,
  is_spoiler INTEGER DEFAULT 0,
  upvotes_count INTEGER DEFAULT 0,
  comments_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS community_post_votes (
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS community_comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  parent_comment_id TEXT,
  author_id TEXT NOT NULL,
  content TEXT NOT NULL,
  recommended_anime_id TEXT,
  is_best_pick INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS dub_requests (
  id TEXT PRIMARY KEY,
  anime_title TEXT NOT NULL,
  normalized_title TEXT DEFAULT '',
  anime_id TEXT,
  language TEXT DEFAULT '',
  vote_count INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

ALTER TABLE dub_requests ADD COLUMN target_language TEXT NOT NULL DEFAULT '';
ALTER TABLE dub_requests ADD COLUMN preferred_ott TEXT;
ALTER TABLE dub_requests ADD COLUMN requester_id TEXT NOT NULL DEFAULT '';
ALTER TABLE dub_requests ADD COLUMN reason TEXT DEFAULT '';
ALTER TABLE dub_requests ADD COLUMN upvotes_count INTEGER DEFAULT 1;
ALTER TABLE dub_requests ADD COLUMN status TEXT DEFAULT 'OPEN';

CREATE TABLE IF NOT EXISTS dub_request_votes (
  request_id TEXT NOT NULL,
  voter_hash TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

ALTER TABLE dub_request_votes ADD COLUMN user_id TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_dub_request_votes_req_user
  ON dub_request_votes(request_id, user_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_profiles_handle_lower
  ON user_profiles(LOWER(handle));

CREATE INDEX IF NOT EXISTS idx_user_follows_following
  ON user_follows(following_id);

CREATE INDEX IF NOT EXISTS idx_community_posts_type_created
  ON community_posts(post_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_community_comments_post_id
  ON community_comments(post_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_dub_requests_lang_votes
  ON dub_requests(target_language, upvotes_count DESC);
