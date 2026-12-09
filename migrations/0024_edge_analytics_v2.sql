CREATE TABLE IF NOT EXISTS analytics_dismissed_searches (
  normalized_query TEXT PRIMARY KEY,
  dismissed_by TEXT,
  dismissed_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE analytics_events ADD COLUMN anime_id INTEGER;
ALTER TABLE analytics_events ADD COLUMN anime_title TEXT;
ALTER TABLE analytics_events ADD COLUMN is_bot INTEGER DEFAULT 0;
ALTER TABLE analytics_events ADD COLUMN is_admin INTEGER DEFAULT 0;
ALTER TABLE analytics_events ADD COLUMN utm_source TEXT;
ALTER TABLE analytics_sessions ADD COLUMN is_bot INTEGER DEFAULT 0;
ALTER TABLE analytics_sessions ADD COLUMN is_admin INTEGER DEFAULT 0;
ALTER TABLE analytics_sessions ADD COLUMN utm_source TEXT;

CREATE INDEX IF NOT EXISTS idx_analytics_events_timestamp_path ON analytics_events(timestamp, page_path);
CREATE INDEX IF NOT EXISTS idx_analytics_events_type_timestamp ON analytics_events(event_type, timestamp);
CREATE INDEX IF NOT EXISTS idx_analytics_events_anime_id ON analytics_events(anime_id);
CREATE INDEX IF NOT EXISTS idx_analytics_sessions_last_active ON analytics_sessions(last_active);
