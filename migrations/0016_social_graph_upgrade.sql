-- Migration 0016: AniDub India Social Graph Upgrade (Phase A)
-- Strictly additive migration (100% Cloudflare Free Tier D1 compatible, ZERO DROP TABLE)
-- Note: Runtime ensureSocialGraphSchema() also uses PRAGMA table_info(user_profiles)
-- to add columns safely on both fresh and pre-existing production D1 databases.

CREATE TABLE IF NOT EXISTS follow_requests (
  requester_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  status TEXT DEFAULT 'PENDING',
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (requester_id, target_id)
);

CREATE INDEX IF NOT EXISTS idx_follow_requests_target_status
  ON follow_requests(target_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_follow_requests_requester
  ON follow_requests(requester_id, status);

CREATE TABLE IF NOT EXISTS user_mutes (
  muter_id TEXT NOT NULL,
  muted_user_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (muter_id, muted_user_id)
);

CREATE INDEX IF NOT EXISTS idx_user_mutes_muter
  ON user_mutes(muter_id, created_at DESC);

CREATE TABLE IF NOT EXISTS saved_posts (
  user_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, post_id)
);

CREATE INDEX IF NOT EXISTS idx_saved_posts_user_created
  ON saved_posts(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS community_post_reactions (
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  emoji TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (post_id, user_id, emoji)
);

CREATE INDEX IF NOT EXISTS idx_community_post_reactions_post
  ON community_post_reactions(post_id, emoji);

CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id TEXT NOT NULL,
  blocked_user_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (blocker_id, blocked_user_id)
);

CREATE INDEX IF NOT EXISTS idx_user_blocks_blocker
  ON user_blocks(blocker_id, blocked_user_id);

CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked
  ON user_blocks(blocked_user_id, blocker_id);
