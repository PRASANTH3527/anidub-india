-- ============================================================================
-- Migration 0021: Website User Anime Ratings (1–10) with Community Average
-- Separate from legacy user_ratings (quick votes) and dub_reviews (5-slider regional dubs).
-- One rating + optional review per user per anime (UNIQUE(anime_id, user_id)).
-- ============================================================================

CREATE TABLE IF NOT EXISTS anime_user_ratings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  anime_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 10),
  review_text TEXT DEFAULT '',
  has_spoilers INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(anime_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_anime_user_ratings_anime_updated
  ON anime_user_ratings(anime_id, updated_at DESC, id DESC);
