-- Migration 0023: Enhance anime_reports with structured metadata columns
-- Ensures full field parity between Report Incorrect Information modal and Admin Reports tab.

CREATE TABLE IF NOT EXISTS anime_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  anime_id TEXT NOT NULL,
  anime_title TEXT NOT NULL,
  issue_type TEXT NOT NULL,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT DEFAULT (datetime('now')),
  resolved_at TEXT
);

ALTER TABLE anime_reports ADD COLUMN issue_types TEXT;
ALTER TABLE anime_reports ADD COLUMN affected_season TEXT;
ALTER TABLE anime_reports ADD COLUMN affected_language TEXT;
ALTER TABLE anime_reports ADD COLUMN description TEXT;
ALTER TABLE anime_reports ADD COLUMN official_source_url TEXT;
ALTER TABLE anime_reports ADD COLUMN reporter_user_id TEXT;

CREATE INDEX IF NOT EXISTS idx_anime_reports_status_created ON anime_reports(status, created_at DESC);
