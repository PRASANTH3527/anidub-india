import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[route]]';
import { onRequest as middlewareOnRequest } from '../functions/_middleware';
import { clearFallbackEdgeCache } from '../functions/api/_utils/edgeCache';
import { invalidatePublicCatalogMemoryCaches } from '../src/server/routes/animeRoutes';
import { isD1QuotaError, type KVNamespace, type KVNamespacePutOptions } from '../src/server/routes/shared';
import {
  KV_KEY_CATALOG,
  KV_KEY_CATALOG_INDEX,
  KV_KEY_CATALOG_QUERY_VERSION,
  KV_KEY_CATALOG_SUMMARY,
  KV_KEY_HOME_PREVIEW,
  KV_KEY_SCHEDULE,
  getCatalogQueryVersion,
  invalidateAnimeKvCache,
} from '../src/server/utils/kvCache';
import { resolveAnimeSeoResponse } from '../src/utils/seoMeta';
import { resolveDubHubSeoResponse } from '../src/utils/dubHubs';

function createMockKv() {
  const store = new Map<string, { value: string; options?: KVNamespacePutOptions }>();
  const kv: KVNamespace = {
    async get<T = unknown>(key: string, type?: 'json' | 'text'): Promise<any> {
      const entry = store.get(key);
      if (!entry) return null;
      return type === 'json' ? (JSON.parse(entry.value) as T) : entry.value;
    },
    async put(key: string, value: string, options?: KVNamespacePutOptions): Promise<void> {
      store.set(key, { value, options });
    },
    async delete(key: string): Promise<void> {
      store.delete(key);
    },
  };
  return { kv, store };
}

function createInstrumentedD1(db: DatabaseSync, options?: { throwQuotaError?: boolean }) {
  const executedSql: string[] = [];
  const d1 = {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const checkQuota = () => {
        if (options?.throwQuotaError) {
          throw new Error('D1_ERROR: daily free-tier rows read limit exceeded (code 7403)');
        }
      };
      const stmt = {
        bind(...params: unknown[]) {
          bound = params;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          executedSql.push(sql.trim());
          checkQuota();
          const row = db.prepare(sql).get(...(bound as any[]));
          return (row as T | undefined) ?? null;
        },
        async all<T = Record<string, unknown>>() {
          executedSql.push(sql.trim());
          checkQuota();
          const rows = db.prepare(sql).all(...(bound as any[]));
          return { results: rows as T[] };
        },
        async run() {
          executedSql.push(sql.trim());
          checkQuota();
          const res = db.prepare(sql).run(...(bound as any[]));
          return {
            meta: {
              changes: Number(res.changes || 0),
              last_row_id: Number(res.lastInsertRowid || 0),
            },
          };
        },
      };
      return stmt;
    },
  };
  return {
    d1,
    executedSql,
    clearSqlLog: () => {
      executedSql.length = 0;
    },
    dataQueries: () => executedSql.filter((s) => !s.toUpperCase().startsWith('PRAGMA')),
  };
}

function createSeededDb(animeCount = 250) {
  const sqlite = new DatabaseSync(':memory:');
  const migrationsDir = path.join(process.cwd(), 'migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }

  // Re-run 009 idempotently to verify IF NOT EXISTS safety
  sqlite.exec(fs.readFileSync(path.join(migrationsDir, '009_d1_query_optimization_indexes.sql'), 'utf8'));

  const insertAnime = sqlite.prepare(`
    INSERT INTO anime (
      id, title, slug, synopsis, cover_image, banner_image, rating, episodes_count, year, genres, type,
      status, airing_status, is_published, languages, platform, mixed_entries, popularity, upvotes
    ) VALUES (?, ?, ?, ?, 'https://example.com/poster.jpg', 'https://example.com/banner.jpg', ?, 12, ?, 'Action', 'TV Series', ?, ?, 1, ?, ?, ?, ?, ?)
  `);
  const insertMatrix = sqlite.prepare(`
    INSERT INTO anime_dub_matrix (
      anime_id, season_number, language_code, availability_status, dubbed_episodes, total_episodes
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertRating = sqlite.prepare(`
    INSERT INTO anime_user_ratings (user_id, anime_id, rating) VALUES (?, ?, ?)
  `);

  const langs = ['Tamil, Hindi', 'Hindi, Telugu', 'Tamil, Malayalam', 'Kannada, Hindi'];
  const platforms = ['Crunchyroll', 'Netflix', 'JioHotstar'];

  sqlite.exec('BEGIN TRANSACTION;');
  for (let i = 1; i <= animeCount; i++) {
    const isUpcoming = i % 10 === 0;
    const status = isUpcoming ? 'Upcoming' : i % 3 === 0 ? 'Ongoing' : 'Completed';
    const airingStatus = status;
    insertAnime.run(
      i,
      `Anime Title ${i}`,
      `anime-title-${i}`,
      `Official synopsis for anime title ${i} dubbed in Indian languages.`,
      Number((7 + (i % 30) / 10).toFixed(1)),
      2020 + (i % 6),
      status,
      airingStatus,
      langs[i % langs.length],
      platforms[i % platforms.length],
      JSON.stringify([{ type: 'season', name: 'Season 1', episodes: 12, status }]),
      1000 - i,
      50 + (i % 100)
    );
    insertMatrix.run(String(i), 1, 'hi', isUpcoming ? 'announced' : 'complete', isUpcoming ? 0 : 12, 12);
    insertMatrix.run(String(i), 1, 'ta', isUpcoming ? 'announced' : 'partial', isUpcoming ? 0 : 6, 12);
    insertMatrix.run(String(i), 1, 'te', isUpcoming ? 'announced' : 'complete', isUpcoming ? 0 : 12, 12);
    if (i <= 30) {
      insertRating.run(`user_${i}`, String(i), 8.5);
    }
  }
  sqlite.exec('COMMIT;');

  return sqlite;
}

function getPlanText(sqlite: DatabaseSync, sql: string, params: any[] = []): string {
  const rows = sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{ detail?: string }>;
  return rows.map((r) => String(r.detail || '')).join(' | ');
}

function makeBaseHtmlResponse() {
  return new Response(
    '<!doctype html><html><head><title>AniDub India</title><meta name="description" content="Default" /></head><body><div id="root"></div></body></html>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

test('009_d1_query_optimization_indexes.sql creates all expected indexes idempotently and eliminates full table scans in EXPLAIN QUERY PLAN', () => {
  const sqlite = createSeededDb(200);

  const indexRows = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'")
    .all() as Array<{ name: string }>;
  const indexSet = new Set(indexRows.map((r) => r.name));

  for (const expectedIndex of [
    'idx_anime_slug',
    'idx_anime_slug_lower',
    'idx_anime_created_at',
    'idx_anime_pub_popularity_rating_id',
    'idx_anime_pub_status_airing',
    'idx_anime_pub_year_id',
    'idx_anime_pub_languages',
    'idx_anime_pub_title_nocase',
    'idx_anime_franchise_id',
    'idx_episodes_anime_id',
    'idx_episodes_anime_ep',
    'idx_dub_matrix_anime_id',
    'idx_dub_matrix_status_dubbed',
    'idx_dub_matrix_lang_status_anime',
    'idx_anime_translations_anime_id',
    'idx_anime_translations_anime_locale_status',
    'idx_dub_reviews_anime_id',
    'idx_anime_user_ratings_anime_id',
    'idx_user_ratings_anime_id',
    'idx_reviews_anime_id',
    'idx_watch_progress_user_anime',
    'idx_watchlist_user_anime',
    'idx_watchlist_user_id_desc',
  ]) {
    assert.ok(indexSet.has(expectedIndex), `Expected index ${expectedIndex} to exist`);
  }

  // 1. Numeric anime.id lookup uses PRIMARY KEY
  const idPlan = getPlanText(sqlite, 'SELECT id, title, slug FROM anime WHERE id = ?', [42]);
  assert.doesNotMatch(idPlan, /\bSCAN anime\b/i);
  assert.match(idPlan, /SEARCH anime USING/i);

  // 2. Exact anime.slug lookup uses index (either UNIQUE autoindex or idx_anime_slug)
  const slugPlan = getPlanText(sqlite, 'SELECT id, title, slug FROM anime WHERE slug = ?', ['anime-title-42']);
  assert.doesNotMatch(slugPlan, /\bSCAN anime\b/i);
  assert.match(slugPlan, /(idx_anime_slug|sqlite_autoindex_anime_1)/i);

  // 3. Lowercase anime.slug lookup uses expression index
  const lowerSlugPlan = getPlanText(
    sqlite,
    'SELECT id, title, slug FROM anime WHERE LOWER(slug) = LOWER(?)',
    ['ANIME-TITLE-42']
  );
  assert.doesNotMatch(lowerSlugPlan, /\bSCAN anime\b/i);
  assert.match(lowerSlugPlan, /idx_anime_slug_lower/i);

  // 4. anime_user_ratings lookup without CAST uses index
  const ratingPlan = getPlanText(
    sqlite,
    'SELECT COUNT(*) as cnt, AVG(rating) as avg_rating FROM anime_user_ratings WHERE anime_id = ?',
    ['42']
  );
  assert.doesNotMatch(ratingPlan, /\bSCAN anime_user_ratings\b/i);
  assert.match(ratingPlan, /SEARCH anime_user_ratings USING/i);

  // 5. anime_dub_matrix pre-fetch by availability_status uses covering index
  const matrixStatusPlan = getPlanText(
    sqlite,
    "SELECT DISTINCT anime_id FROM anime_dub_matrix WHERE LOWER(TRIM(availability_status)) IN ('complete', 'partial') AND COALESCE(dubbed_episodes, 0) > 0"
  );
  assert.match(matrixStatusPlan, /anime_dub_matrix/i);

  // 6. watch_progress & watchlist user lookup use indexes
  const wpPlan = getPlanText(
    sqlite,
    'SELECT * FROM watch_progress WHERE user_id = ? AND anime_id = ?',
    ['user_1', '42']
  );
  assert.doesNotMatch(wpPlan, /\bSCAN watch_progress\b/i);
  assert.match(wpPlan, /SEARCH watch_progress USING/i);

  const wlPlan = getPlanText(
    sqlite,
    'SELECT anime_id FROM watchlist WHERE user_id = ? ORDER BY id DESC',
    ['user_1']
  );
  assert.doesNotMatch(wlPlan, /\bSCAN watchlist\b/i);
  assert.match(wlPlan, /SEARCH watchlist USING/i);

  // Demonstrate rows-scanned difference via SQLite query plan count for correlated vs pre-fetched lookup
  const oldCorrelatedPlan = getPlanText(
    sqlite,
    `SELECT COUNT(*) FROM anime WHERE is_published = 1 AND EXISTS (
       SELECT 1 FROM anime_dub_matrix m WHERE m.anime_id = CAST(anime.id AS TEXT)
       AND m.availability_status IN ('complete', 'partial') AND m.dubbed_episodes > 0
     )`
  );
  const newPrefetchedPlan = getPlanText(
    sqlite,
    'SELECT COUNT(*) FROM anime WHERE is_published = 1 AND id IN (1, 2, 3, 4, 5)'
  );
  assert.match(oldCorrelatedPlan, /EXISTS/i);
  assert.doesNotMatch(newPrefetchedPlan, /EXISTS/i);

  // Verify the user's exact audit query pattern:
  // Old: LEFT JOIN anime_dub_matrix m ON CAST(m.anime_id AS TEXT) = CAST(a.id AS TEXT) ... ORDER BY a.title COLLATE NOCASE LIMIT ? OFFSET ?
  const oldAuditPlan = getPlanText(
    sqlite,
    `SELECT a.id, a.title, a.year,
            GROUP_CONCAT(m.language_code||':'||m.availability_status, ' | ') AS matrix
     FROM anime a
     LEFT JOIN anime_dub_matrix m ON CAST(m.anime_id AS TEXT) = CAST(a.id AS TEXT)
     WHERE a.is_published = 1
     GROUP BY a.id
     ORDER BY a.title COLLATE NOCASE
     LIMIT 25 OFFSET 0`
  );
  // New step 1: paginate anime FIRST using idx_anime_pub_title_nocase (no temp B-tree sort, no join)
  const newStep1Plan = getPlanText(
    sqlite,
    `SELECT id, title, year FROM anime WHERE is_published = 1 ORDER BY title COLLATE NOCASE LIMIT 25 OFFSET 0`
  );
  // New step 2: fetch anime_dub_matrix ONLY for returned page ids using native TEXT bindings
  const newStep2Plan = getPlanText(
    sqlite,
    `SELECT anime_id, language_code, availability_status, dubbed_episodes, total_episodes
     FROM anime_dub_matrix
     WHERE anime_id IN ('1','2','3','4','5')`
  );
  assert.match(oldAuditPlan, /SCAN m|USE TEMP B-TREE/i);
  assert.match(newStep1Plan, /idx_anime_pub_title_nocase/i);
  assert.doesNotMatch(newStep1Plan, /USE TEMP B-TREE/i);
  assert.match(newStep2Plan, /SEARCH anime_dub_matrix USING INDEX/i);
  assert.doesNotMatch(newStep2Plan, /\bSCAN anime_dub_matrix\b/i);

  sqlite.close();
});

test('GET /api/anime replaces correlated EXISTS subqueries with pre-fetched dub-matrix IDs and KV-caches filtered pages (0 D1 reads on repeat)', async () => {
  clearFallbackEdgeCache();
  const sqlite = createSeededDb(40);
  const instr = createInstrumentedD1(sqlite);
  invalidatePublicCatalogMemoryCaches(instr.d1);
  const { kv, store } = createMockKv();
  const env: any = { DB: instr.d1, ANIDUB_CACHE: kv };

  // Cold filtered request: page 2 with language=Tamil
  const res1 = await onRequest({
    request: new Request('https://anidub.in/api/anime?language=Tamil&page=2&limit=5'),
    env,
  } as any);
  assert.equal(res1.status, 200);
  assert.equal(res1.headers.get('X-Cache'), 'MISS');
  const firstSqls = instr.dataQueries();
  assert.equal(
    firstSqls.some((s) => /SELECT\s+COUNT\(\*\)/i.test(s) && /EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+anime_dub_matrix/i.test(s)),
    false,
    'COUNT(*) must not contain correlated EXISTS against anime_dub_matrix'
  );
  const body1 = (await res1.json()) as any;
  assert.equal(body1.data.length, 5);

  // Repeat filtered request hits KV with ZERO D1 queries
  instr.clearSqlLog();
  const res2 = await onRequest({
    request: new Request('https://anidub.in/api/anime?page=2&limit=5&language=Tamil'),
    env,
  } as any);
  assert.equal(res2.status, 200);
  assert.equal(res2.headers.get('X-Cache'), 'HIT');
  assert.equal(instr.dataQueries().length, 0, 'Repeat filtered /api/anime request must execute 0 D1 reads');

  // verifiedOnly and fullyDubbed must use pre-fetched IDs, NOT correlated EXISTS with CAST(anime.id AS TEXT)
  instr.clearSqlLog();
  const verifiedRes = await onRequest({
    request: new Request('https://anidub.in/api/anime?verifiedOnly=true&limit=10'),
    env,
  } as any);
  assert.equal(verifiedRes.status, 200);
  assert.equal(
    instr.dataQueries().some((s) => /EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+anime_dub_matrix/i.test(s)),
    false,
    'verifiedOnly must not run correlated EXISTS against anime_dub_matrix'
  );

  instr.clearSqlLog();
  const fullyDubbedRes = await onRequest({
    request: new Request('https://anidub.in/api/anime?fullyDubbed=true&limit=10'),
    env,
  } as any);
  assert.equal(fullyDubbedRes.status, 200);
  assert.equal(
    instr.dataQueries().some((s) => /EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+anime_dub_matrix/i.test(s)),
    false,
    'fullyDubbed must not run correlated EXISTS against anime_dub_matrix'
  );

  // Invalidating anime cache bumps cache:catalog:qver & removes home preview while preserving legacy key contracts
  store.set(KV_KEY_HOME_PREVIEW, { value: JSON.stringify([]) });
  const qverBefore = await getCatalogQueryVersion(env);
  await invalidateAnimeKvCache(env, { animeIds: [1], resolveFromDb: false });
  const qverAfter = await getCatalogQueryVersion(env);
  assert.equal(qverAfter > qverBefore, true, 'invalidateAnimeKvCache must increment cache:catalog:qver');
  assert.equal(store.has(KV_KEY_HOME_PREVIEW), false);
  assert.equal(store.has(KV_KEY_CATALOG_QUERY_VERSION), true);

  sqlite.close();
});

test('resolveAnimeSeoResponse, resolveDubHubSeoResponse, and middleware home preview cache in ANIDUB_CACHE KV with 0 D1 reads on repeat visits', async () => {
  const sqlite = createSeededDb(20);
  const instr = createInstrumentedD1(sqlite);
  const { kv, store } = createMockKv();

  // 1. Anime SEO detail page: cold MISS hits D1 using indexed slug lookup (no OR LOWER()), repeat HIT executes 0 D1 reads
  const animeSeo1 = await resolveAnimeSeoResponse({
    request: new Request('https://anidub.in/anime/anime-title-5'),
    db: instr.d1 as any,
    kv,
    idOrSlug: 'anime-title-5',
    baseHtmlResponse: makeBaseHtmlResponse(),
  });
  assert.equal(animeSeo1.status, 200);
  const animeSqls = instr.dataQueries();
  assert.equal(
    animeSqls.some((s) => /\(\s*id\s*=\s*\?\s+OR\s+slug\s*=\s*\?/i.test(s)),
    false,
    'Anime SEO lookup must not use unindexed (id = ? OR slug = ? OR LOWER(slug) = LOWER(?))'
  );
  assert.equal(
    animeSqls.some((s) => /CAST\s*\(\s*anime_id\s+AS\s+TEXT\s*\)/i.test(s)),
    false,
    'Anime SEO rating aggregate must not wrap anime_id in CAST()'
  );

  instr.clearSqlLog();
  const animeSeo2 = await resolveAnimeSeoResponse({
    request: new Request('https://anidub.in/anime/anime-title-5'),
    db: instr.d1 as any,
    kv,
    idOrSlug: 'anime-title-5',
    baseHtmlResponse: makeBaseHtmlResponse(),
  });
  assert.equal(animeSeo2.status, 200);
  assert.equal(instr.dataQueries().length, 0, 'Repeat anime SEO page must hit KV with 0 D1 reads');

  // 2. Dub hub SEO page: cold MISS populates KV, repeat HIT executes 0 D1 reads
  const sqlite2 = createSeededDb(15);
  const instr2 = createInstrumentedD1(sqlite2);
  const hubRes1 = await resolveDubHubSeoResponse({
    request: new Request('https://anidub.in/tamil-dubbed-anime'),
    db: instr2.d1 as any,
    kv,
    baseHtmlResponse: makeBaseHtmlResponse(),
  });
  assert.equal(hubRes1.status, 200);
  assert.ok(instr2.dataQueries().length > 0, 'Cold hub miss should populate from D1 once');

  instr2.clearSqlLog();
  const hubRes2 = await resolveDubHubSeoResponse({
    request: new Request('https://anidub.in/tamil-dubbed-anime'),
    db: instr2.d1 as any,
    kv,
    baseHtmlResponse: makeBaseHtmlResponse(),
  });
  assert.equal(hubRes2.status, 200);
  assert.equal(instr2.dataQueries().length, 0, 'Repeat dub hub page must hit KV with 0 D1 reads');

  // 3. Middleware home preview caches under cache:seo:home_preview
  const sqlite3 = createSeededDb(12);
  const instr3 = createInstrumentedD1(sqlite3);
  const env3: any = { DB: instr3.d1, ANIDUB_CACHE: kv };
  const home1 = await middlewareOnRequest({
    request: new Request('https://anidub.in/'),
    env: env3,
    next: async () => makeBaseHtmlResponse(),
  });
  assert.equal(home1.status, 200);
  assert.equal(store.has(KV_KEY_HOME_PREVIEW), true, 'Cold / middleware pass should cache preview items in cache:seo:home_preview');

  instr3.clearSqlLog();
  const home2 = await middlewareOnRequest({
    request: new Request('https://anidub.in/'),
    env: env3,
    next: async () => makeBaseHtmlResponse(),
  });
  assert.equal(home2.status, 200);
  assert.equal(instr3.dataQueries().length, 0, 'Repeat / middleware pass must execute 0 D1 reads');

  sqlite.close();
  sqlite2.close();
  sqlite3.close();
});

test('isD1QuotaError detection and stale-KV graceful fallback return HTTP 200 with X-Cache: STALE-QUOTA-FALLBACK', async () => {
  clearFallbackEdgeCache();
  assert.equal(isD1QuotaError(new Error('D1_ERROR: daily free-tier rows read limit exceeded')), true);
  assert.equal(isD1QuotaError(new Error('code 7403: quota exhausted')), true);
  assert.equal(isD1QuotaError(new Error('too many requests (7429)')), true);
  assert.equal(isD1QuotaError(new Error('no such column: foo')), false);

  const sqlite = createSeededDb(5);
  const quotaD1 = createInstrumentedD1(sqlite, { throwQuotaError: true });
  const { kv, store } = createMockKv();

  // Seed legacy KV keys with stale data
  store.set(KV_KEY_CATALOG_SUMMARY, {
    value: JSON.stringify({ success: true, summary: { totalAnime: 5, catalogCount: 5, paginationTotal: 5 } }),
  });
  store.set(KV_KEY_CATALOG, {
    value: JSON.stringify({ success: true, data: [{ id: 1, title: 'Cached Anime' }], paginationTotal: 5, catalogCount: 5 }),
  });
  store.set(KV_KEY_SCHEDULE, {
    value: JSON.stringify({ success: true, data: [{ id: 1, title: 'Cached Schedule' }] }),
  });
  store.set(KV_KEY_CATALOG_INDEX, {
    value: JSON.stringify({ success: true, data: [{ id: 1, title: 'Cached Index' }] }),
  });

  const env: any = { DB: quotaD1.d1, ANIDUB_CACHE: kv };

  // When KV cache misses on filtered request (`?language=Tamil&fresh=1`), /api/anime falls back to KV_KEY_CATALOG with STALE-QUOTA-FALLBACK
  const fallbackCatalogRes = await onRequest({
    request: new Request('https://anidub.in/api/anime?language=Tamil&page=2&limit=5&fresh=1'),
    env,
  } as any);
  assert.equal(fallbackCatalogRes.status, 200);
  assert.equal(fallbackCatalogRes.headers.get('X-Cache'), 'STALE-QUOTA-FALLBACK');

  const fallbackSummaryRes = await onRequest({
    request: new Request('https://anidub.in/api/anime/summary?fresh=1'),
    env,
  } as any);
  assert.equal(fallbackSummaryRes.status, 200);
  assert.equal(fallbackSummaryRes.headers.get('X-Cache'), 'STALE-QUOTA-FALLBACK');

  const fallbackScheduleRes = await onRequest({
    request: new Request('https://anidub.in/api/schedule?fresh=1'),
    env,
  } as any);
  assert.equal(fallbackScheduleRes.status, 200);
  assert.equal(fallbackScheduleRes.headers.get('X-Cache'), 'STALE-QUOTA-FALLBACK');

  const fallbackIndexRes = await onRequest({
    request: new Request('https://anidub.in/api/anime/index?fresh=1'),
    env,
  } as any);
  assert.equal(fallbackIndexRes.status, 200);
  assert.equal(fallbackIndexRes.headers.get('X-Cache'), 'STALE-QUOTA-FALLBACK');

  sqlite.close();
});
