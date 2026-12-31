import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT_DIR = process.cwd();

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.next') continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

test('No inline CREATE TABLE or ALTER TABLE DDL statements exist in runtime API routes or src modules', () => {
  const runtimeFiles = [
    ...collectSourceFiles(path.join(ROOT_DIR, 'functions')),
    ...collectSourceFiles(path.join(ROOT_DIR, 'src')),
  ];

  assert.ok(runtimeFiles.length > 0, 'Expected runtime files to inspect');

  const ddlPattern = /\b(CREATE\s+TABLE|ALTER\s+TABLE)\b/i;
  const approvedSelfHealingDdl = [
    /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+app_settings\s*\([\s\S]*?\)/gi,
    /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+anime_reports\s*\([\s\S]*?\)/gi,
    /ALTER\s+TABLE\s+anime_reports\s+ADD\s+COLUMN\s+\$\{col\.name\}\s+\$\{col\.definition\}/gi,
    /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+anime_dub_matrix_v2\s*\([\s\S]*?UNIQUE\([\s\S]*?\)\s*\)/gi,
    /ALTER\s+TABLE\s+anime_dub_matrix_v2\s+RENAME\s+TO\s+anime_dub_matrix/gi,
  ];
  const offending: string[] = [];

  for (const filePath of runtimeFiles) {
    const relPath = path.relative(ROOT_DIR, filePath);
    let content = fs.readFileSync(filePath, 'utf8');
    if (relPath === 'src/server/routes/shared.ts') {
      for (const pattern of approvedSelfHealingDdl) {
        content = content.replace(pattern, '');
      }
    }
    if (ddlPattern.test(content)) {
      offending.push(relPath);
    }
  }

  assert.deepEqual(
    offending,
    [],
    `Found forbidden runtime inline DDL in: ${offending.join(', ')}`
  );
});

test('wrangler.toml configures migrations_dir and package.json exposes db:migrate', () => {
  const wranglerToml = fs.readFileSync(path.join(ROOT_DIR, 'wrangler.toml'), 'utf8');
  assert.match(wranglerToml, /\[\[d1_databases\]\]/);
  assert.match(wranglerToml, /migrations_dir\s*=\s*"migrations"/);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['db:migrate'], 'wrangler d1 migrations apply DB --local');
});

test('All versioned SQL migrations in migrations/ execute cleanly in SQLite and create core tables', async () => {
  const migrationsDir = path.join(ROOT_DIR, 'migrations');
  assert.equal(fs.existsSync(migrationsDir), true);

  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  assert.deepEqual(migrationFiles, [
    '0001_initial_schema.sql',
    '0002_add_watchlist.sql',
    '0003_add_chat_messages.sql',
    '0004_add_community_submissions.sql',
    '0005_add_reports.sql',
    '0006_add_schedule_fields.sql',
    '0007_add_watch_progress.sql',
    '0008_add_anime_metadata_fields.sql',
    '0009_sync_canonical_airing_status.sql',
    '0010_add_dub_radar_and_requests.sql',
    '0011_p0_p2_upgrades.sql',
    '0012_community_hub_phase1.sql',
    '0013_community_hub_phase2.sql',
    '0014_chat_reliability.sql',
    '0015_chat_exclusive_features.sql',
    '0016_social_graph_upgrade.sql',
    '0017_dm_and_notifications.sql',
    '0018_d1_scalability_indexes.sql',
    '0019_anime_synopsis_translations.sql',
    '0020_add_user_personal_anime.sql',
    '0021_add_anime_user_ratings.sql',
    '0022_add_app_settings.sql',
    '0023_enhance_anime_reports.sql',
    '0024_edge_analytics_v2.sql',
    '0025_add_anime_user_rating_aggregates.sql',
    '0026_half_point_ratings.sql',
    '0027_add_community_anime_catalog.sql',
    '002_anime_translations.sql',
    '003_anime_details_v2.sql',
    '004_admin_ops_pro.sql',
    '005_admin_intelligence_scale.sql',
    '006_admin_polish_ops.sql',
    '008_dub_matrix_statuses.sql',
    '009_d1_query_optimization_indexes.sql',
  ]);

  const db = new DatabaseSync(':memory:');

  for (const fileName of migrationFiles) {
    const sqlText = fs.readFileSync(path.join(migrationsDir, fileName), 'utf8');
    db.exec(sqlText);
  }

  const tablesRes = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name ASC;")
    .all() as Array<{ name: string }>;
  const tableNames = tablesRes.map((row) => String(row.name));

  for (const requiredTable of [
    'admin_activity_logs',
    'admin_recycle_bin',
    'ai_usage_daily',
    'anime',
    'anime_cast_entries',
    'anime_discussion_threads',
    'anime_dub_matrix',
    'anime_follows',
    'anime_franchise_links',
    'anime_languages',
    'anime_platforms',
    'anime_reports',
    'anime_revisions',
    'anime_synopsis_translations',
    'anime_translations',
    'anime_user_ratings',
    'analytics_events',
    'analytics_pageviews',
    'analytics_sessions',
    'app_settings',
    'chat_message_reports',
    'chat_message_translations',
    'chat_messages',
    'chat_room_reads',
    'chat_saved_messages',
    'cloudflare_logs',
    'community_anime',
    'community_anime_votes',
    'community_post_reactions',
    'community_submission_logs',
    'content_demand_events',
    'dm_conversations',
    'dm_messages',
    'dm_participant_state',
    'dub_radar',
    'dub_request_votes',
    'dub_requests',
    'dub_reviews',
    'dub_updates',
    'episodes',
    'feedback',
    'follow_requests',
    'in_app_alerts',
    'reports',
    'reviews',
    'saved_posts',
    'social_notifications',
    'translation_versions',
    'user_blocks',
    'user_mutes',
    'user_personal_anime',
    'user_privacy_settings',
    'user_ratings',
    'user_votes',
    'users',
    'watch_progress',
    'watchlist',
  ]) {
    assert.ok(
      tableNames.includes(requiredTable),
      `Expected migrated schema to include table "${requiredTable}"`
    );
  }

  const animeColumns = db
    .prepare('PRAGMA table_info(anime);')
    .all() as Array<{ name: string }>;
  const animeColNames = animeColumns.map((c) => String(c.name));
  assert.ok(animeColNames.includes('broadcast_day'));
  assert.ok(animeColNames.includes('broadcast_time'));
  assert.ok(animeColNames.includes('season_episode_count'));
  assert.ok(animeColNames.includes('official_source_url'));
  assert.ok(animeColNames.includes('last_verified_date'));

  db.close();
});
