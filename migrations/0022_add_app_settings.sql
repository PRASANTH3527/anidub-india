-- AniDub India — Persistent App Settings Table (Telegram Bot & Admin Runtime Config)
-- Safe idempotent migration (matches migrations/006_admin_polish_ops.sql)

CREATE TABLE IF NOT EXISTS app_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);
