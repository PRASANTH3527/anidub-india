CREATE TABLE IF NOT EXISTS anime_synopsis_translations (
  anime_id TEXT NOT NULL,
  lang TEXT NOT NULL,
  synopsis TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'auto',
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (anime_id, lang)
);

CREATE INDEX IF NOT EXISTS idx_anime_synopsis_translations_lang
  ON anime_synopsis_translations(lang);
