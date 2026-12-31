-- ============================================================================
-- Migration 0028: D1 Query Optimization Indexes (Eliminate Full Table Scans)
-- Strictly idempotent and additive (safe to run directly in Cloudflare D1 Console)
-- ============================================================================

-- 1. anime catalog lookup, sorting & moderation indexes
CREATE INDEX IF NOT EXISTS idx_anime_slug
  ON anime(slug);

CREATE INDEX IF NOT EXISTS idx_anime_slug_lower
  ON anime(LOWER(slug));

CREATE INDEX IF NOT EXISTS idx_anime_created_at
  ON anime(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_anime_pub_popularity_rating_id
  ON anime(is_published, popularity DESC, rating DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_anime_pub_status_airing
  ON anime(is_published, status, airing_status);

CREATE INDEX IF NOT EXISTS idx_anime_pub_year_id
  ON anime(is_published, year DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_anime_pub_languages
  ON anime(is_published, languages);

CREATE INDEX IF NOT EXISTS idx_anime_pub_title_nocase
  ON anime(is_published, title COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_anime_franchise_id
  ON anime(franchise_id);

-- 2. 1-to-many child tables joined / queried by anime_id
CREATE INDEX IF NOT EXISTS idx_episodes_anime_id
  ON episodes(anime_id);

CREATE INDEX IF NOT EXISTS idx_episodes_anime_ep
  ON episodes(anime_id, episode_number);

CREATE INDEX IF NOT EXISTS idx_dub_matrix_anime_id
  ON anime_dub_matrix(anime_id);

CREATE INDEX IF NOT EXISTS idx_dub_matrix_status_dubbed
  ON anime_dub_matrix(availability_status, dubbed_episodes, anime_id);

CREATE INDEX IF NOT EXISTS idx_dub_matrix_lang_status_anime
  ON anime_dub_matrix(language_code, availability_status, anime_id);

CREATE INDEX IF NOT EXISTS idx_anime_translations_anime_id
  ON anime_translations(anime_id);

CREATE INDEX IF NOT EXISTS idx_anime_translations_anime_locale_status
  ON anime_translations(anime_id, locale, translation_status);

CREATE INDEX IF NOT EXISTS idx_dub_reviews_anime_id
  ON dub_reviews(anime_id);

CREATE INDEX IF NOT EXISTS idx_anime_user_ratings_anime_id
  ON anime_user_ratings(anime_id);

CREATE INDEX IF NOT EXISTS idx_user_ratings_anime_id
  ON user_ratings(anime_id);

CREATE INDEX IF NOT EXISTS idx_reviews_anime_id
  ON reviews(anime_id);

-- 3. User-scoped library & watch progress indexes
CREATE INDEX IF NOT EXISTS idx_watch_progress_user_anime
  ON watch_progress(user_id, anime_id);

CREATE INDEX IF NOT EXISTS idx_watchlist_user_anime
  ON watchlist(user_id, anime_id);

CREATE INDEX IF NOT EXISTS idx_watchlist_user_id_desc
  ON watchlist(user_id, id DESC);
