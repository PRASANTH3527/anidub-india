import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[route]]';
import { clearFallbackEdgeCache } from '../functions/api/_utils/edgeCache';
import { invalidatePublicCatalogMemoryCaches } from '../src/server/routes/animeRoutes';
import {
  hasReleasedDubMatrixRow,
  hasReleasedMixedEntry,
  isPurelyUpcomingAnime,
  shouldExcludePurelyUpcomingForStatusFilter,
} from '../src/utils/animeStatus';
import type { KVNamespace, KVNamespacePutOptions } from '../src/server/routes/shared';
import {
  KV_KEY_CATALOG,
  KV_KEY_CATALOG_SUMMARY,
  getCatalogKvKey,
} from '../src/server/utils/kvCache';

function createSignedAdminJwt() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA' })
  ).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'admin_upcoming_test_1',
      sid: 'sess_admin_upcoming_test_1',
      azp: 'https://anidub.in',
      email: 'admin@anidub.in',
      email_verified: true,
      exp: now + 3600,
      iat: now - 10,
      nbf: now - 10,
    })
  ).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const sig = crypto
    .sign('RSA-SHA256', Buffer.from(signingInput), privateKey)
    .toString('base64url');
  return { token: `${signingInput}.${sig}`, publicPem: publicKey };
}

function createMockKv() {
  const store = new Map<string, { value: string; options?: KVNamespacePutOptions }>();
  const ops: Array<{ op: 'get' | 'put' | 'delete'; key: string }> = [];

  const kv: KVNamespace = {
    async get<T = unknown>(key: string, type?: 'json' | 'text'): Promise<any> {
      ops.push({ op: 'get', key });
      const entry = store.get(key);
      if (!entry) return null;
      return type === 'json' ? (JSON.parse(entry.value) as T) : entry.value;
    },
    async put(key: string, value: string, options?: KVNamespacePutOptions): Promise<void> {
      ops.push({ op: 'put', key });
      store.set(key, { value, options });
    },
    async delete(key: string): Promise<void> {
      ops.push({ op: 'delete', key });
      store.delete(key);
    },
  };

  return { kv, store, ops };
}

function createSqliteD1(db: DatabaseSync) {
  return {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...params: unknown[]) {
          bound = params;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          const row = db.prepare(sql).get(...(bound as any[]));
          return (row as T | undefined) ?? null;
        },
        async all<T = Record<string, unknown>>() {
          const rows = db.prepare(sql).all(...(bound as any[]));
          return { results: rows as T[] };
        },
        async run() {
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
}

function setupTestDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  const migrationsDir = path.join(process.cwd(), 'migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }

  const insertAnime = sqlite.prepare(`
    INSERT INTO anime (
      id, title, slug, synopsis, cover_image, banner_image, rating, episodes_count, year, genres, type,
      status, airing_status, is_published, languages, platform, mixed_entries, popularity, upvotes
    ) VALUES (?, ?, ?, 'Test synopsis', 'https://example.com/poster.jpg', 'https://example.com/banner.jpg', 8.2, 12, 2025, 'Action', 'TV Series', ?, ?, 1, ?, ?, ?, ?, ?)
  `);

  // 1. Completed anime -> MUST COUNT
  insertAnime.run(
    1,
    'Naruto Shippuden',
    'naruto-shippuden',
    'Completed',
    'Completed',
    'Hindi, Tamil, Telugu',
    'Crunchyroll',
    JSON.stringify([{ type: 'season', name: 'Season 1', episodes: 500, status: 'Completed' }]),
    900,
    90
  );

  // 2. Ongoing / Airing anime -> MUST COUNT
  insertAnime.run(
    2,
    'Solo Leveling',
    'solo-leveling',
    'Airing',
    'Ongoing',
    'Hindi, Tamil, Telugu',
    'Crunchyroll',
    JSON.stringify([{ type: 'season', name: 'Season 1', episodes: 12, status: 'Ongoing', releasedEpisodes: 8 }]),
    850,
    85
  );

  // 3. Multi-season anime marked Upcoming for Season 2, with Season 1 Completed in mixed_entries -> MUST COUNT
  insertAnime.run(
    3,
    'Jujutsu Kaisen',
    'jujutsu-kaisen',
    'Upcoming',
    'Upcoming',
    'Hindi, Tamil',
    'Crunchyroll',
    JSON.stringify([
      { type: 'season', name: 'Season 1', episodes: 24, status: 'Completed' },
      { type: 'season', name: 'Season 2', episodes: 23, status: 'Upcoming' },
    ]),
    800,
    80
  );

  // 4. Upcoming-tagged anime with NO mixed_entries, but anime_dub_matrix has partial dubbed_episodes > 0 -> MUST COUNT
  insertAnime.run(
    4,
    'Demon Slayer',
    'demon-slayer',
    'Upcoming',
    'Upcoming',
    'Hindi, Telugu',
    'Crunchyroll',
    '[]',
    750,
    75
  );

  // 5. Purely Upcoming anime A (mixed_entries Season 1 Upcoming + dub_matrix announced 0 eps) -> MUST EXCLUDE
  insertAnime.run(
    5,
    'Sakamoto Days Upcoming',
    'sakamoto-days-upcoming',
    'Upcoming',
    'Upcoming',
    'Hindi, Malayalam',
    'Netflix',
    JSON.stringify([{ type: 'season', name: 'Season 1', episodes: 12, status: 'Upcoming' }]),
    500,
    50
  );

  // 6. Purely Upcoming anime B (lowercase status='upcoming', empty airing_status, no mixed_entries, no dub_matrix) -> MUST EXCLUDE
  insertAnime.run(
    6,
    'Steel Ball Run Upcoming',
    'steel-ball-run-upcoming',
    'upcoming',
    '',
    'Kannada',
    'Netflix',
    '[]',
    400,
    40
  );

  const insertMatrix = sqlite.prepare(`
    INSERT INTO anime_dub_matrix (
      anime_id, season_number, language_code, availability_status, dubbed_episodes, total_episodes
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);

  // Anime 4 has partial Hindi dub with 6 dubbed episodes -> makes it NOT purely upcoming
  insertMatrix.run('4', 1, 'hi', 'partial', 6, 12);
  // Anime 5 only has announced 0 episodes -> stays purely upcoming
  insertMatrix.run('5', 1, 'hi', 'announced', 0, 12);

  return { sqlite, d1: createSqliteD1(sqlite) };
}

test('pure helpers accurately distinguish purely Upcoming titles from released/multi-season titles', () => {
  // Purely upcoming with no mixed_entries and no dub_matrix
  assert.equal(
    isPurelyUpcomingAnime({ status: 'Upcoming', airing_status: 'Upcoming' }),
    true
  );
  assert.equal(
    isPurelyUpcomingAnime({ status: 'upcoming', airing_status: '' }),
    true
  );

  // Purely upcoming with planned Season 1 Upcoming & announced 0-episode dub matrix
  assert.equal(
    isPurelyUpcomingAnime(
      {
        status: 'Upcoming',
        airing_status: 'Upcoming',
        mixed_entries: JSON.stringify([{ type: 'season', name: 'Season 1', episodes: 12, status: 'Upcoming' }]),
      },
      [{ availability_status: 'announced', dubbed_episodes: 0 }]
    ),
    true
  );

  // Completed & Ongoing/Airing are NEVER purely upcoming
  assert.equal(isPurelyUpcomingAnime({ status: 'Completed', airing_status: 'Completed' }), false);
  assert.equal(isPurelyUpcomingAnime({ status: 'Ongoing', airing_status: 'Airing' }), false);

  // Multi-season anime with Season 2 Upcoming + Season 1 Completed MUST be counted (not purely upcoming)
  assert.equal(
    isPurelyUpcomingAnime({
      status: 'Upcoming',
      airing_status: 'Upcoming',
      mixed_entries: [
        { type: 'season', name: 'Season 1', episodes: 24, status: 'Completed' },
        { type: 'season', name: 'Season 2', episodes: 12, status: 'Upcoming' },
      ],
    }),
    false
  );

  // Multi-season anime with Season 1 Ongoing or releasedEpisodes > 0 MUST be counted
  assert.equal(
    hasReleasedMixedEntry([{ type: 'season', name: 'Season 1', episodes: 12, status: 'Ongoing' }]),
    true
  );
  assert.equal(
    hasReleasedMixedEntry([{ type: 'season', name: 'Season 1', episodes: 12, releasedEpisodes: 4 }]),
    true
  );
  assert.equal(
    isPurelyUpcomingAnime({
      status: 'Upcoming',
      mixedEntries: [
        { type: 'season', name: 'Season 1', episodes: 24 },
        { type: 'season', name: 'Season 2', episodes: 12, status: 'Upcoming' },
      ],
    }),
    false
  );

  // Anime marked Upcoming with anime_dub_matrix partial/complete & dubbed_episodes > 0 MUST be counted
  assert.equal(hasReleasedDubMatrixRow([{ availability_status: 'complete', dubbed_episodes: 12 }]), true);
  assert.equal(hasReleasedDubMatrixRow([{ availability_status: 'partial', dubbed_episodes: 1 }]), true);
  assert.equal(hasReleasedDubMatrixRow([{ availability_status: 'partial', dubbed_episodes: 0 }]), false);
  assert.equal(hasReleasedDubMatrixRow([{ availability_status: 'announced', dubbed_episodes: 12 }]), false);
  assert.equal(
    isPurelyUpcomingAnime(
      { status: 'Upcoming', airing_status: 'Upcoming', mixed_entries: '[]' },
      [{ availability_status: 'partial', dubbed_episodes: 5 }]
    ),
    false
  );

  // Scheduled Upcoming anime whose airingStartDate <= todayIST has already flipped to Airing -> NOT purely upcoming
  assert.equal(
    isPurelyUpcomingAnime(
      { status: 'Upcoming', airing_status: 'Upcoming', airing_start_date: '2026-01-10' },
      [],
      '2026-01-10'
    ),
    false
  );

  // Status filter exclusion check
  assert.equal(shouldExcludePurelyUpcomingForStatusFilter(null), true);
  assert.equal(shouldExcludePurelyUpcomingForStatusFilter(''), true);
  assert.equal(shouldExcludePurelyUpcomingForStatusFilter('All'), true);
  assert.equal(shouldExcludePurelyUpcomingForStatusFilter('All Status'), true);
  assert.equal(shouldExcludePurelyUpcomingForStatusFilter('Upcoming'), false);
  assert.equal(shouldExcludePurelyUpcomingForStatusFilter('upcoming'), false);
  assert.equal(shouldExcludePurelyUpcomingForStatusFilter('Airing'), false);
  assert.equal(shouldExcludePurelyUpcomingForStatusFilter('Completed'), false);
});

test('GET /api/anime & /api/anime/summary exclude purely Upcoming titles, preserve multi-season/dubbed titles, support explicit status=Upcoming & Admin Console, and keep KV cache in sync', async () => {
  clearFallbackEdgeCache();
  const { d1 } = setupTestDatabase();
  invalidatePublicCatalogMemoryCaches(d1);
  const { kv, store } = createMockKv();
  const { token: adminToken, publicPem } = createSignedAdminJwt();

  const env: any = {
    DB: d1,
    ANIDUB_CACHE: kv,
    CLERK_JWT_KEY: publicPem,
    ADMIN_EMAILS: 'admin@anidub.in',
  };

  // 1. Default catalog GET /api/anime?page=1&limit=12&include_summary=1
  const catalogReq1 = new Request('https://anidub.in/api/anime?page=1&limit=12&include_summary=1');
  const catalogRes1 = await onRequest({ request: catalogReq1, env } as any);
  assert.equal(catalogRes1.status, 200);
  assert.equal(catalogRes1.headers.get('X-Cache'), 'MISS');
  const catalogBody1 = (await catalogRes1.json()) as any;

  const returnedIds1 = catalogBody1.data.map((row: any) => Number(row.id)).sort((a: number, b: number) => a - b);
  assert.deepEqual(returnedIds1, [1, 2, 3, 4], 'Should include Completed, Airing, S1-Completed multi-season, and dub-matrix partial titles while excluding purely Upcoming IDs 5 & 6');
  assert.equal(catalogBody1.meta.totalItems, 4);
  assert.equal(catalogBody1.pagination.total, 4);
  assert.equal(catalogBody1.summary.totalAnime, 4);

  // Verify KV stored the updated filtered total under cache:catalog:p1:l12:summary
  const p1SummaryKey = getCatalogKvKey(1, 12, true);
  assert.ok(p1SummaryKey);
  assert.equal(store.has(p1SummaryKey!), true);
  const cachedJson = JSON.parse(store.get(p1SummaryKey!)!.value);
  assert.equal(cachedJson.pagination.total, 4);
  assert.equal(cachedJson.summary.totalAnime, 4);

  // Second request hits KV cache with the same filtered count
  const catalogRes2 = await onRequest({
    request: new Request('https://anidub.in/api/anime?page=1&limit=12&include_summary=1'),
    env,
  } as any);
  assert.equal(catalogRes2.headers.get('X-Cache'), 'HIT');
  const catalogBody2 = (await catalogRes2.json()) as any;
  assert.equal(catalogBody2.meta.totalItems, 4);
  assert.equal(catalogBody2.data.length, 4);

  // 2. Default bare /api/anime (populates cache:catalog)
  const bareRes = await onRequest({
    request: new Request('https://anidub.in/api/anime'),
    env,
  } as any);
  assert.equal(bareRes.status, 200);
  const bareBody = (await bareRes.json()) as any;
  assert.equal(bareBody.meta.totalItems, 4);
  assert.equal(bareBody.data.length, 4);
  assert.equal(store.has(KV_KEY_CATALOG), true);

  // 3. Dedicated GET /api/anime/summary excludes purely Upcoming titles & their exclusive languages (Malayalam/Kannada)
  const summaryRes = await onRequest({
    request: new Request('https://anidub.in/api/anime/summary'),
    env,
  } as any);
  assert.equal(summaryRes.status, 200);
  const summaryBody = (await summaryRes.json()) as any;
  assert.equal(summaryBody.summary.totalAnime, 4);
  const langValues = (summaryBody.summary.languageFilters || []).map((f: any) => f.value);
  assert.equal(langValues.includes('Kannada'), false, 'Language from purely Upcoming anime #6 should not inflate main catalog facets');
  assert.equal(store.has(KV_KEY_CATALOG_SUMMARY), true);

  // 4. Pagination consistency across pages (limit=2 -> 2 pages of 2 = 4 total)
  const page1Res = await onRequest({
    request: new Request('https://anidub.in/api/anime?page=1&limit=2'),
    env,
  } as any);
  const page1Body = (await page1Res.json()) as any;
  assert.equal(page1Body.data.length, 2);
  assert.equal(page1Body.meta.totalItems, 4);
  assert.equal(page1Body.meta.totalPages, 2);

  const page2Res = await onRequest({
    request: new Request('https://anidub.in/api/anime?page=2&limit=2'),
    env,
  } as any);
  const page2Body = (await page2Res.json()) as any;
  assert.equal(page2Body.data.length, 2);
  assert.equal(page2Body.meta.totalItems, 4);
  const allPaginatedIds = [...page1Body.data, ...page2Body.data]
    .map((r: any) => Number(r.id))
    .sort((a, b) => a - b);
  assert.deepEqual(allPaginatedIds, [1, 2, 3, 4]);

  // 5. Explicit status=Upcoming filter shows & counts upcoming titles normally (including purely Upcoming IDs 5 & 6)
  const upcomingFilterRes = await onRequest({
    request: new Request('https://anidub.in/api/anime?status=Upcoming'),
    env,
  } as any);
  assert.equal(upcomingFilterRes.status, 200);
  const upcomingBody = (await upcomingFilterRes.json()) as any;
  const upcomingIds = upcomingBody.data.map((r: any) => Number(r.id)).sort((a: number, b: number) => a - b);
  assert.equal(upcomingIds.includes(5), true);
  assert.equal(upcomingIds.includes(6), true);
  assert.equal(upcomingBody.meta.totalItems, upcomingIds.length);

  // 6. Admin Console (adminCatalog=true) still sees ALL 6 titles including purely Upcoming IDs 5 & 6
  const adminCatalogRes = await onRequest({
    request: new Request('https://anidub.in/api/anime?adminCatalog=true&limit=50', {
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    env,
  } as any);
  assert.equal(adminCatalogRes.status, 200);
  const adminCatalogBody = (await adminCatalogRes.json()) as any;
  assert.equal(adminCatalogBody.meta.totalItems, 6);
  const adminIds = adminCatalogBody.data.map((r: any) => Number(r.id)).sort((a: number, b: number) => a - b);
  assert.deepEqual(adminIds, [1, 2, 3, 4, 5, 6]);

  // 7. Admin changes purely Upcoming anime #5 -> Ongoing via PUT /api/anime/5
  //    Must invalidate KV cache:catalog* & in-memory purely-Upcoming cache so default catalog immediately counts 5!
  const promoteRes = await onRequest({
    request: new Request('https://anidub.in/api/anime/5', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Sakamoto Days Upcoming',
        status: 'Ongoing',
        airing_status: 'Ongoing',
      }),
    }),
    env,
  } as any);
  assert.equal(promoteRes.status, 200);
  assert.equal(promoteRes.headers.get('X-Cache-Invalidated'), 'true');
  assert.equal(store.has(KV_KEY_CATALOG), false, 'cache:catalog should be deleted on status update');
  assert.equal(store.has(KV_KEY_CATALOG_SUMMARY), false, 'cache:catalog:summary should be deleted on status update');
  assert.equal(store.has(p1SummaryKey!), false, 'cache:catalog:p1:l12:summary should be deleted on status update');

  // Next public catalog fetch misses KV, recomputes from D1, and now counts 5 titles including #5!
  const afterPromoteRes = await onRequest({
    request: new Request('https://anidub.in/api/anime?page=1&limit=12&include_summary=1'),
    env,
  } as any);
  assert.equal(afterPromoteRes.status, 200);
  assert.equal(afterPromoteRes.headers.get('X-Cache'), 'MISS');
  const afterPromoteBody = (await afterPromoteRes.json()) as any;
  const afterPromoteIds = afterPromoteBody.data
    .map((r: any) => Number(r.id))
    .sort((a: number, b: number) => a - b);
  assert.deepEqual(afterPromoteIds, [1, 2, 3, 4, 5]);
  assert.equal(afterPromoteBody.meta.totalItems, 5);
  assert.equal(afterPromoteBody.pagination.total, 5);
  assert.equal(afterPromoteBody.summary.totalAnime, 5);
});
