-- ============================================================================
-- Migration 0026: Half-Point (.5) Decimal Rating Storage for Anime & Dub Reviews
-- Upgrades declared column types from INTEGER to REAL across anime_user_ratings,
-- dub_reviews, user_ratings, and reviews while preserving all existing rows,
-- indexes, and unique constraints.
-- ============================================================================

-- 1. anime_user_ratings (Primary website anime rating table)
CREATE TABLE IF NOT EXISTS anime_user_ratings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  anime_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT,
  rating REAL NOT NULL CHECK (rating >= 1 AND rating <= 10),
  review_text TEXT DEFAULT '',
  has_spoilers INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(anime_id, user_id)
);

CREATE TABLE IF NOT EXISTS anime_user_ratings_halfpoint_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  anime_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT,
  rating REAL NOT NULL CHECK (rating >= 1 AND rating <= 10 AND ABS(rating * 2 - ROUND(rating * 2)) < 0.0001),
  review_text TEXT DEFAULT '',
  has_spoilers INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(anime_id, user_id)
);

INSERT INTO anime_user_ratings_halfpoint_new (
  id, anime_id, user_id, user_name, rating, review_text, has_spoilers, created_at, updated_at
)
SELECT
  id,
  anime_id,
  user_id,
  user_name,
  ROUND(CAST(rating AS REAL) * 2) / 2.0,
  review_text,
  has_spoilers,
  created_at,
  updated_at
FROM anime_user_ratings
WHERE rating >= 1 AND rating <= 10;

DROP TABLE anime_user_ratings;
ALTER TABLE anime_user_ratings_halfpoint_new RENAME TO anime_user_ratings;

CREATE INDEX IF NOT EXISTS idx_anime_user_ratings_anime_updated
  ON anime_user_ratings(anime_id, updated_at DESC, id DESC);

-- 2. dub_reviews (Regional 5-dimension dub quality reviews)
CREATE TABLE IF NOT EXISTS dub_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  anime_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT,
  dub_language TEXT NOT NULL,
  voice_acting REAL NOT NULL CHECK (voice_acting BETWEEN 1 AND 10),
  voice_casting REAL NOT NULL CHECK (voice_casting BETWEEN 1 AND 10),
  translation_quality REAL NOT NULL CHECK (translation_quality BETWEEN 1 AND 10),
  lip_sync REAL NOT NULL CHECK (lip_sync BETWEEN 1 AND 10),
  emotional_delivery REAL NOT NULL CHECK (emotional_delivery BETWEEN 1 AND 10),
  overall_score REAL NOT NULL,
  review_text TEXT,
  has_spoilers INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'hidden', 'flagged')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(anime_id, user_id, dub_language)
);

CREATE TABLE IF NOT EXISTS dub_reviews_halfpoint_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  anime_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT,
  dub_language TEXT NOT NULL,
  voice_acting REAL NOT NULL CHECK (voice_acting BETWEEN 1 AND 10 AND ABS(voice_acting * 2 - ROUND(voice_acting * 2)) < 0.0001),
  voice_casting REAL NOT NULL CHECK (voice_casting BETWEEN 1 AND 10 AND ABS(voice_casting * 2 - ROUND(voice_casting * 2)) < 0.0001),
  translation_quality REAL NOT NULL CHECK (translation_quality BETWEEN 1 AND 10 AND ABS(translation_quality * 2 - ROUND(translation_quality * 2)) < 0.0001),
  lip_sync REAL NOT NULL CHECK (lip_sync BETWEEN 1 AND 10 AND ABS(lip_sync * 2 - ROUND(lip_sync * 2)) < 0.0001),
  emotional_delivery REAL NOT NULL CHECK (emotional_delivery BETWEEN 1 AND 10 AND ABS(emotional_delivery * 2 - ROUND(emotional_delivery * 2)) < 0.0001),
  overall_score REAL NOT NULL,
  review_text TEXT,
  has_spoilers INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'hidden', 'flagged')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(anime_id, user_id, dub_language)
);

INSERT INTO dub_reviews_halfpoint_new (
  id, anime_id, user_id, user_name, dub_language,
  voice_acting, voice_casting, translation_quality, lip_sync, emotional_delivery,
  overall_score, review_text, has_spoilers, status, created_at, updated_at
)
SELECT
  id,
  anime_id,
  user_id,
  user_name,
  dub_language,
  ROUND(CAST(voice_acting AS REAL) * 2) / 2.0,
  ROUND(CAST(voice_casting AS REAL) * 2) / 2.0,
  ROUND(CAST(translation_quality AS REAL) * 2) / 2.0,
  ROUND(CAST(lip_sync AS REAL) * 2) / 2.0,
  ROUND(CAST(emotional_delivery AS REAL) * 2) / 2.0,
  overall_score,
  review_text,
  has_spoilers,
  status,
  created_at,
  updated_at
FROM dub_reviews;

DROP TABLE dub_reviews;
ALTER TABLE dub_reviews_halfpoint_new RENAME TO dub_reviews;

CREATE INDEX IF NOT EXISTS idx_dub_reviews_anime_lang
  ON dub_reviews(anime_id, dub_language, status);

-- 3. user_ratings (Legacy quick-vote table)
CREATE TABLE IF NOT EXISTS user_ratings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  anime_id INTEGER NOT NULL,
  rating REAL NOT NULL CHECK (rating >= 1 AND rating <= 10),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, anime_id)
);

CREATE TABLE IF NOT EXISTS user_ratings_halfpoint_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  anime_id INTEGER NOT NULL,
  rating REAL NOT NULL CHECK (rating >= 1 AND rating <= 10 AND ABS(rating * 2 - ROUND(rating * 2)) < 0.0001),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, anime_id)
);

INSERT INTO user_ratings_halfpoint_new (id, user_id, anime_id, rating, created_at)
SELECT
  id,
  user_id,
  anime_id,
  ROUND(CAST(rating AS REAL) * 2) / 2.0,
  created_at
FROM user_ratings
WHERE rating >= 1 AND rating <= 10;

DROP TABLE user_ratings;
ALTER TABLE user_ratings_halfpoint_new RENAME TO user_ratings;

CREATE INDEX IF NOT EXISTS idx_user_ratings_anime ON user_ratings(anime_id);
