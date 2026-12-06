-- Migration 0005: Anime Issue Reports Table

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  anime_id INTEGER,
  anime_title TEXT NOT NULL,
  issue_type TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  reporter_user_id TEXT,
  status TEXT DEFAULT 'open',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_reports_created_at ON reports(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_anime_id ON reports(anime_id);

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

CREATE INDEX IF NOT EXISTS idx_anime_reports_created_at ON anime_reports(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_anime_reports_anime_id ON anime_reports(anime_id);
CREATE INDEX IF NOT EXISTS idx_anime_reports_status ON anime_reports(status);

