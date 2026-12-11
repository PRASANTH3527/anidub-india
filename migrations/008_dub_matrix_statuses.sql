-- ============================================================================
-- Migration 008: Expand anime_dub_matrix availability_status CHECK constraint
-- Adds 'ongoing' and 'discontinued' statuses for per-language dub tracking.
-- Safe to run on existing D1 databases that applied 004_admin_ops_pro.sql.
-- ============================================================================

CREATE TABLE IF NOT EXISTS anime_dub_matrix_v2 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  anime_id TEXT NOT NULL,
  season_number INTEGER NOT NULL DEFAULT 1,
  language_code TEXT NOT NULL,
  platform_name TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT 'IN',
  dubbed_episodes INTEGER DEFAULT NULL,
  total_episodes INTEGER DEFAULT NULL,
  availability_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (availability_status IN ('complete', 'partial', 'ongoing', 'discontinued', 'announced', 'unavailable', 'unverified')),
  source_url TEXT DEFAULT NULL,
  evidence_note TEXT DEFAULT NULL,
  verified_at TEXT DEFAULT NULL,
  verified_by TEXT DEFAULT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(anime_id, season_number, language_code, platform_name)
);

INSERT OR IGNORE INTO anime_dub_matrix_v2 (
  id, anime_id, season_number, language_code, platform_name, region,
  dubbed_episodes, total_episodes, availability_status,
  source_url, evidence_note, verified_at, verified_by, updated_at
)
SELECT
  id, anime_id, season_number, language_code, platform_name, region,
  dubbed_episodes, total_episodes, availability_status,
  source_url, evidence_note, verified_at, verified_by, updated_at
FROM anime_dub_matrix;

DROP TABLE anime_dub_matrix;
ALTER TABLE anime_dub_matrix_v2 RENAME TO anime_dub_matrix;

CREATE INDEX IF NOT EXISTS idx_dub_matrix_anime ON anime_dub_matrix(anime_id, season_number);
