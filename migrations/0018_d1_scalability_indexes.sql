-- ============================================================================
-- Migration 0018: D1 Scalability Composite Indexes & Normalized Facet Tables
-- Strictly additive migration (100% Cloudflare D1 Free Tier compatible)
-- ============================================================================

-- 1. Normalized Facet Lookup Tables for O(log N) Language & Platform Filtering
CREATE TABLE IF NOT EXISTS anime_languages (
  anime_id INTEGER NOT NULL,
  language TEXT NOT NULL,
  PRIMARY KEY (language, anime_id)
);

CREATE INDEX IF NOT EXISTS idx_anime_languages_anime_id
  ON anime_languages(anime_id);

CREATE TABLE IF NOT EXISTS anime_platforms (
  anime_id INTEGER NOT NULL,
  platform TEXT NOT NULL,
  PRIMARY KEY (platform, anime_id)
);

CREATE INDEX IF NOT EXISTS idx_anime_platforms_anime_id
  ON anime_platforms(anime_id);

-- 2. Published Catalog Pagination Composite Indexes (WHERE is_published = 1 + ORDER BY)
CREATE INDEX IF NOT EXISTS idx_anime_pub_popularity_id
  ON anime(is_published, popularity DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_anime_pub_rating_id
  ON anime(is_published, rating DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_anime_pub_year_id
  ON anime(is_published, year DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_anime_pub_title_id
  ON anime(is_published, title ASC, id DESC);

CREATE INDEX IF NOT EXISTS idx_anime_pub_id_desc
  ON anime(is_published, id DESC);

-- 3. Slug Lookup Indexes (Direct & Case-Insensitive Slug Resolution)
CREATE INDEX IF NOT EXISTS idx_anime_slug
  ON anime(slug);

CREATE INDEX IF NOT EXISTS idx_anime_slug_lower
  ON anime(LOWER(slug));

-- 4. Analytics Time-Range & Event Aggregation Indexes
CREATE INDEX IF NOT EXISTS idx_analytics_pageviews_created_at
  ON analytics_pageviews(created_at);

CREATE INDEX IF NOT EXISTS idx_analytics_sessions_last_active_at
  ON analytics_sessions(last_active_at);

CREATE INDEX IF NOT EXISTS idx_analytics_sessions_started_at
  ON analytics_sessions(started_at);

CREATE INDEX IF NOT EXISTS idx_analytics_events_created_type
  ON analytics_events(created_at, event_type);

-- 5. DM Conversation & Social Notification Composite Indexes
CREATE INDEX IF NOT EXISTS idx_dm_messages_conv_id_desc
  ON dm_messages(conversation_id, id DESC);

CREATE INDEX IF NOT EXISTS idx_social_notifications_recipient_read_created
  ON social_notifications(recipient_id, is_read, created_at DESC);

-- 6. Additive Phase A Social Graph Columns (ensuring zero runtime ALTER TABLE needed on migrated D1)
ALTER TABLE user_profiles ADD COLUMN primary_language TEXT DEFAULT 'Tamil';
ALTER TABLE user_profiles ADD COLUMN rank_tier TEXT DEFAULT 'Genin';
ALTER TABLE user_profiles ADD COLUMN last_active_date TEXT;
ALTER TABLE user_profiles ADD COLUMN is_private INTEGER DEFAULT 0;
ALTER TABLE user_profiles ADD COLUMN is_verified_creator INTEGER DEFAULT 0;
ALTER TABLE user_profiles ADD COLUMN watching_now_anime_id TEXT;
ALTER TABLE user_profiles ADD COLUMN watching_now_label TEXT;
ALTER TABLE user_profiles ADD COLUMN pinned_post_ids TEXT DEFAULT '[]';
ALTER TABLE user_profiles ADD COLUMN anime_collections_json TEXT DEFAULT '[]';

ALTER TABLE community_posts ADD COLUMN reactions_json TEXT DEFAULT '{}';
ALTER TABLE community_comments ADD COLUMN likes_count INTEGER DEFAULT 0;

