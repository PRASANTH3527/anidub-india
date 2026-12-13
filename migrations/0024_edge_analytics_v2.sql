CREATE TABLE IF NOT EXISTS analytics_dismissed_searches (
  normalized_query TEXT PRIMARY KEY,
  dismissed_by TEXT DEFAULT 'admin',
  dismissed_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS content_demand_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL,
  anime_id TEXT,
  query_text TEXT,
  language_code TEXT,
  platform_name TEXT,
  result_count INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE analytics_sessions ADD COLUMN is_bot INTEGER DEFAULT 0;
ALTER TABLE analytics_sessions ADD COLUMN is_admin INTEGER DEFAULT 0;
ALTER TABLE analytics_sessions ADD COLUMN referrer_source TEXT;
ALTER TABLE analytics_sessions ADD COLUMN utm_source TEXT;

ALTER TABLE analytics_events ADD COLUMN anime_id TEXT;
ALTER TABLE analytics_events ADD COLUMN anime_title TEXT;
ALTER TABLE analytics_events ADD COLUMN is_bot INTEGER DEFAULT 0;
ALTER TABLE analytics_events ADD COLUMN is_admin INTEGER DEFAULT 0;
ALTER TABLE analytics_events ADD COLUMN utm_source TEXT;

UPDATE analytics_sessions SET is_bot = 0 WHERE is_bot IS NULL;
UPDATE analytics_sessions SET is_admin = 0 WHERE is_admin IS NULL;
UPDATE analytics_sessions SET is_bot = 1 WHERE LOWER(COALESCE(browser, '')) LIKE '%bot%' OR LOWER(COALESCE(browser, '')) LIKE '%headless%' OR LOWER(COALESCE(os, '')) LIKE '%bot%';
UPDATE analytics_events SET is_bot = 0 WHERE is_bot IS NULL;
UPDATE analytics_events SET is_admin = 0 WHERE is_admin IS NULL;
DELETE FROM analytics_pageviews WHERE LOWER(TRIM(path)) = '/admin' OR LOWER(TRIM(path)) LIKE '/admin/%' OR LOWER(TRIM(path)) LIKE '/admin?%';

CREATE INDEX IF NOT EXISTS idx_analytics_sessions_started_at ON analytics_sessions(started_at);
CREATE INDEX IF NOT EXISTS idx_analytics_sessions_last_active_at ON analytics_sessions(last_active_at);
CREATE INDEX IF NOT EXISTS idx_analytics_sessions_bot_admin_started ON analytics_sessions(is_bot, is_admin, started_at);
CREATE INDEX IF NOT EXISTS idx_analytics_sessions_bot_admin_active ON analytics_sessions(is_bot, is_admin, last_active_at);
CREATE INDEX IF NOT EXISTS idx_analytics_sessions_browser_os ON analytics_sessions(session_id, browser, os);

CREATE INDEX IF NOT EXISTS idx_analytics_pageviews_created_at ON analytics_pageviews(created_at);
CREATE INDEX IF NOT EXISTS idx_analytics_pageviews_session_id ON analytics_pageviews(session_id);
CREATE INDEX IF NOT EXISTS idx_analytics_pageviews_created_path ON analytics_pageviews(created_at, path);
CREATE INDEX IF NOT EXISTS idx_analytics_pageviews_session_created ON analytics_pageviews(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_analytics_pageviews_created_session ON analytics_pageviews(created_at, session_id);
CREATE INDEX IF NOT EXISTS idx_analytics_pageviews_session_path ON analytics_pageviews(session_id, path);

CREATE INDEX IF NOT EXISTS idx_analytics_events_created_at ON analytics_events(created_at);
CREATE INDEX IF NOT EXISTS idx_analytics_events_session_id ON analytics_events(session_id);
CREATE INDEX IF NOT EXISTS idx_analytics_events_type_created ON analytics_events(event_type, created_at);
CREATE INDEX IF NOT EXISTS idx_analytics_events_bot_admin_created ON analytics_events(is_bot, is_admin, created_at);
CREATE INDEX IF NOT EXISTS idx_analytics_events_anime_id ON analytics_events(anime_id);

CREATE INDEX IF NOT EXISTS idx_demand_events_created_at ON content_demand_events(created_at);
CREATE INDEX IF NOT EXISTS idx_demand_events_type_created ON content_demand_events(event_type, created_at);
CREATE INDEX IF NOT EXISTS idx_demand_events_anime_created ON content_demand_events(anime_id, created_at);
