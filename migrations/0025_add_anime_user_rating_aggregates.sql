-- ============================================================================
-- Migration 0025: Pre-aggregated Website User Ratings on Anime Catalog
-- Stores lightweight user_rating_avg and user_rating_count directly on the
-- anime table so Explore sorting requires zero extra D1 JOINs or subqueries.
-- ============================================================================

ALTER TABLE anime ADD COLUMN user_rating_avg REAL DEFAULT 0;
ALTER TABLE anime ADD COLUMN user_rating_count INTEGER DEFAULT 0;

-- Backfill from anime_user_ratings (primary website 1-10 user ratings table)
UPDATE anime
SET
  user_rating_count = COALESCE(
    (SELECT COUNT(*) FROM anime_user_ratings r WHERE r.anime_id = CAST(anime.id AS TEXT)),
    0
  ),
  user_rating_avg = COALESCE(
    (SELECT ROUND(AVG(r.rating), 2) FROM anime_user_ratings r WHERE r.anime_id = CAST(anime.id AS TEXT)),
    0
  )
WHERE EXISTS (
  SELECT 1 FROM anime_user_ratings r WHERE r.anime_id = CAST(anime.id AS TEXT)
);

-- Fallback backfill from legacy user_ratings table for any anime without anime_user_ratings rows
UPDATE anime
SET
  user_rating_count = COALESCE(
    (SELECT COUNT(*) FROM user_ratings ur WHERE CAST(ur.anime_id AS TEXT) = CAST(anime.id AS TEXT)),
    0
  ),
  user_rating_avg = COALESCE(
    (SELECT ROUND(AVG(ur.rating), 2) FROM user_ratings ur WHERE CAST(ur.anime_id AS TEXT) = CAST(anime.id AS TEXT)),
    0
  )
WHERE COALESCE(user_rating_count, 0) = 0
  AND EXISTS (
    SELECT 1 FROM user_ratings ur WHERE CAST(ur.anime_id AS TEXT) = CAST(anime.id AS TEXT)
  );

-- Composite index for Smart Default Explore Sort (user-rated first -> highest avg -> vote count -> A-Z)
CREATE INDEX IF NOT EXISTS idx_anime_user_rating_explore_sort
  ON anime(user_rating_count DESC, user_rating_avg DESC, title ASC);
