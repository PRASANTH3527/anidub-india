-- ============================================================================
-- Migration 0020: Strictly Private User Personal Anime Tracker
-- Stores non-Indian-dubbed anime (Japanese Sub, English Dub, Other) privately
-- per authenticated user (user_id). Never mixed with public `anime` catalog.
-- ============================================================================

CREATE TABLE IF NOT EXISTS user_personal_anime (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  external_mal_id INTEGER,
  title TEXT NOT NULL,
  poster_url TEXT DEFAULT '',
  media_type TEXT DEFAULT 'TV Series',
  watch_language TEXT DEFAULT 'Japanese Sub',
  status TEXT DEFAULT 'Plan to Watch',
  total_episodes INTEGER,
  watched_episodes_json TEXT DEFAULT '[]',
  seasons_json TEXT DEFAULT '[]',
  personal_rating REAL,
  personal_notes TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_user_personal_anime_user_id
  ON user_personal_anime(user_id, updated_at DESC);
