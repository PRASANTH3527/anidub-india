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
  resolveExploreDisplayCounts,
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

  // 1. Completed anime -> counts in BOTH paginationTotal & catalogCount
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

  // 2. Ongoing / Airing anime -> counts in BOTH paginationTotal & catalogCount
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

  // 3. Multi-season anime marked Upcoming for Season 2, with Season 1 Completed -> counts in BOTH paginationTotal & catalogCount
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

  // 4. Upcoming-tagged anime with NO mixed_entries, but anime_dub_matrix has partial dubbed_episodes > 0 -> counts in BOTH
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

  // 5. Purely Upcoming anime A -> SHOWN in Explore & Search (paginationTotal), EXCLUDED from catalogCount
  insertAnime.run(
    5,
    'Bride of the Barrier Master',
    'bride-of-the-barrier-master',
    'Upcoming',
    'Upcoming',
    'Hindi, Malayalam',
    'Crunchyroll',
    JSON.stringify([{ type: 'season', name: 'Season 1', episodes: 12, status: 'Upcoming' }]),
    500,
    50
  );

  // 6. Purely Upcoming anime B -> SHOWN in Explore & Search (paginationTotal), EXCLUDED from catalogCount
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

  insertMatrix.run('4', 1, 'hi', 'partial', 6, 12);
  insertMatrix.run('5', 1, 'hi', 'announced', 0, 12);

  return { sqlite, d1: createSqliteD1(sqlite) };
}

test('pure helpers accurately distinguish purely Upcoming titles and resolve Explore display counts vs pagination totals', () => {
  assert.equal(isPurelyUpcomingAnime({ status: 'Upcoming', airing_status: 'Upcoming' }), true);
  assert.equal(isPurelyUpcomingAnime({ status: 'upcoming', airing_status: '' }), true);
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

  // Completed, Ongoing, Multi-season S1 Completed, Dub Matrix Partial/Complete -> NOT purely upcoming
  assert.equal(isPurelyUpcomingAnime({ status: 'Completed', airing_status: 'Completed' }), false);
  assert.equal(isPurelyUpcomingAnime({ status: 'Ongoing', airing_status: 'Airing' }), false);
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
  assert.equal(hasReleasedMixedEntry([{ type: 'season', name: 'Season 1', episodes: 12, releasedEpisodes: 4 }]), true);
  assert.equal(hasReleasedDubMatrixRow([{ availability_status: 'complete', dubbed_episodes: 12 }]), true);
  assert.equal(hasReleasedDubMatrixRow([{ availability_status: 'partial', dubbed_episodes: 0 }]), false);
  assert.equal(shouldExcludePurelyUpcomingForStatusFilter('All Status'), true);
  assert.equal(shouldExcludePurelyUpcomingForStatusFilter('Upcoming'), false);

  // Explore display count rules:
  // 1. Default Explore page 1: 12 cards loaded, 125 paginationTotal, 120 catalogCount -> "Showing 12 of 120 titles"
  const defaultPage1 = resolveExploreDisplayCounts({
    loadedCount: 12,
    paginationTotal: 125,
    catalogCount: 120,
    hasActiveSearch: false,
    selectedStatus: 'All Status',
    isUnfilteredDefaultCatalog: true,
  });
  assert.deepEqual(defaultPage1, {
    displayedShownCount: 12,
    displayedTotalCount: 120,
    paginationTotal: 125,
    usedCatalogCount: true,
  });

  // 2. Default Explore when scrolled to very end (all 125 loaded including 5 upcoming) -> clamps shown to 120 of 120
  const defaultEnd = resolveExploreDisplayCounts({
    loadedCount: 125,
    paginationTotal: 125,
    catalogCount: 120,
    hasActiveSearch: false,
    selectedStatus: 'All Status',
    isUnfilteredDefaultCatalog: true,
  });
  assert.deepEqual(defaultEnd, {
    displayedShownCount: 120,
    displayedTotalCount: 120,
    paginationTotal: 125,
    usedCatalogCount: true,
  });

  // 3. Searching a purely Upcoming title ("Bride of the Barrier Master") -> shows 1 of 1 (NEVER 0 matches!)
  const searchUpcoming = resolveExploreDisplayCounts({
    loadedCount: 1,
    paginationTotal: 1,
    catalogCount: 0,
    hasActiveSearch: true,
    selectedStatus: 'All Status',
    isUnfilteredDefaultCatalog: false,
  });
  assert.deepEqual(searchUpcoming, {
    displayedShownCount: 1,
    displayedTotalCount: 1,
    paginationTotal: 1,
    usedCatalogCount: false,
  });

  // 4. Explicit Upcoming status filter -> displays paginationTotal (actual matching upcoming count)
  const upcomingFilter = resolveExploreDisplayCounts({
    loadedCount: 2,
    paginationTotal: 2,
    catalogCount: 0,
    hasActiveSearch: false,
    selectedStatus: 'Upcoming',
    isUnfilteredDefaultCatalog: false,
  });
  assert.deepEqual(upcomingFilter, {
    displayedShownCount: 2,
    displayedTotalCount: 2,
    paginationTotal: 2,
    usedCatalogCount: false,
  });
});

test('GET /api/anime & /api/anime/summary keep purely Upcoming titles visible in Explore and Search while separating catalogCount from paginationTotal and caching both in KV', async () => {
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

  // 1. Default Explore catalog returns ALL 6 published titles (including purely Upcoming #5 & #6),
  //    with paginationTotal = 6 and catalogCount = 4 (excluding purely Upcoming #5 & #6)
  const catalogRes1 = await onRequest({
    request: new Request('https://anidub.in/api/anime?page=1&limit=12&include_summary=1'),
    env,
  } as any);
  assert.equal(catalogRes1.status, 200);
  assert.equal(catalogRes1.headers.get('X-Cache'), 'MISS');
  const catalogBody1 = (await catalogRes1.json()) as any;

  const returnedIds1 = catalogBody1.data.map((row: any) => Number(row.id)).sort((a: number, b: number) => a - b);
  assert.deepEqual(
    returnedIds1,
    [1, 2, 3, 4, 5, 6],
    'Explore grid must still return purely Upcoming titles (including Bride of the Barrier Master)'
  );
  assert.equal(catalogBody1.paginationTotal, 6);
  assert.equal(catalogBody1.meta.totalItems, 6);
  assert.equal(catalogBody1.meta.paginationTotal, 6);
  assert.equal(catalogBody1.pagination.total, 6);
  assert.equal(catalogBody1.pagination.paginationTotal, 6);

  assert.equal(catalogBody1.catalogCount, 4);
  assert.equal(catalogBody1.releasedTotal, 4);
  assert.equal(catalogBody1.meta.catalogCount, 4);
  assert.equal(catalogBody1.meta.releasedTotal, 4);
  assert.equal(catalogBody1.pagination.catalogCount, 4);
  assert.equal(catalogBody1.summary.totalAnime, 4);
  assert.equal(catalogBody1.summary.catalogCount, 4);
  assert.equal(catalogBody1.summary.paginationTotal, 6);

  // Verify KV cache stores BOTH catalogCount and paginationTotal
  const p1SummaryKey = getCatalogKvKey(1, 12, true);
  assert.ok(p1SummaryKey);
  assert.equal(store.has(p1SummaryKey!), true);
  const cachedJson = JSON.parse(store.get(p1SummaryKey!)!.value);
  assert.equal(cachedJson.paginationTotal, 6);
  assert.equal(cachedJson.catalogCount, 4);
  assert.equal(cachedJson.releasedTotal, 4);
  assert.equal(cachedJson.summary.catalogCount, 4);
  assert.equal(cachedJson.summary.paginationTotal, 6);

  // Second request hits KV cache with both counts intact
  const catalogRes2 = await onRequest({
    request: new Request('https://anidub.in/api/anime?page=1&limit=12&include_summary=1'),
    env,
  } as any);
  assert.equal(catalogRes2.headers.get('X-Cache'), 'HIT');
  const catalogBody2 = (await catalogRes2.json()) as any;
  assert.equal(catalogBody2.paginationTotal, 6);
  assert.equal(catalogBody2.catalogCount, 4);
  assert.equal(catalogBody2.data.length, 6);

  // 2. Bare GET /api/anime caches under cache:catalog with both counts
  const bareRes = await onRequest({
    request: new Request('https://anidub.in/api/anime'),
    env,
  } as any);
  assert.equal(bareRes.status, 200);
  const bareBody = (await bareRes.json()) as any;
  assert.equal(bareBody.paginationTotal, 6);
  assert.equal(bareBody.catalogCount, 4);
  assert.equal(store.has(KV_KEY_CATALOG), true);

  // 3. GET /api/anime/summary returns both catalogCount (4) and paginationTotal (6)
  const summaryRes = await onRequest({
    request: new Request('https://anidub.in/api/anime/summary'),
    env,
  } as any);
  assert.equal(summaryRes.status, 200);
  const summaryBody = (await summaryRes.json()) as any;
  assert.equal(summaryBody.summary.totalAnime, 4);
  assert.equal(summaryBody.summary.catalogCount, 4);
  assert.equal(summaryBody.summary.releasedTotal, 4);
  assert.equal(summaryBody.summary.paginationTotal, 6);
  assert.equal(store.has(KV_KEY_CATALOG_SUMMARY), true);

  // 4. Pagination uses paginationTotal (6 -> 3 pages of 2) so all 6 titles including purely Upcoming remain reachable
  const allPagedIds: number[] = [];
  for (const p of [1, 2, 3]) {
    const res = await onRequest({
      request: new Request(`https://anidub.in/api/anime?page=${p}&limit=2`),
      env,
    } as any);
    const body = (await res.json()) as any;
    assert.equal(body.paginationTotal, 6);
    assert.equal(body.catalogCount, 4);
    assert.equal(body.meta.totalPages, 3);
    assert.equal(body.data.length, 2);
    allPagedIds.push(...body.data.map((r: any) => Number(r.id)));
  }
  assert.deepEqual(allPagedIds.sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);

  // 5. Searching a purely Upcoming anime ("Bride of the Barrier Master") returns the card + paginationTotal = 1
  const searchRes = await onRequest({
    request: new Request('https://anidub.in/api/anime?search=Bride%20of%20the%20Barrier%20Master'),
    env,
  } as any);
  assert.equal(searchRes.status, 200);
  const searchBody = (await searchRes.json()) as any;
  assert.equal(searchBody.data.length, 1);
  assert.equal(searchBody.data[0].title, 'Bride of the Barrier Master');
  assert.equal(searchBody.paginationTotal, 1);
  assert.equal(searchBody.meta.totalItems, 1);
  assert.equal(searchBody.catalogCount, 0);
  assert.equal(searchBody.data[0].__in_catalog_count, undefined, 'Internal SQL flag must never leak into API response');

  // 6. Explicit status=Upcoming returns upcoming titles with accurate paginationTotal
  const upcomingFilterRes = await onRequest({
    request: new Request('https://anidub.in/api/anime?status=Upcoming'),
    env,
  } as any);
  assert.equal(upcomingFilterRes.status, 200);
  const upcomingBody = (await upcomingFilterRes.json()) as any;
  const upcomingIds = upcomingBody.data.map((r: any) => Number(r.id));
  assert.equal(upcomingIds.includes(5), true);
  assert.equal(upcomingIds.includes(6), true);
  assert.equal(upcomingBody.paginationTotal, upcomingIds.length);

  // 7. Admin promotes purely Upcoming #5 -> Ongoing via PUT /api/anime/5
  //    Invalidates cache:catalog* and increments catalogCount from 4 -> 5 while paginationTotal stays 6!
  const promoteRes = await onRequest({
    request: new Request('https://anidub.in/api/anime/5', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Bride of the Barrier Master',
        status: 'Ongoing',
        airing_status: 'Ongoing',
      }),
    }),
    env,
  } as any);
  assert.equal(promoteRes.status, 200);
  assert.equal(promoteRes.headers.get('X-Cache-Invalidated'), 'true');
  assert.equal(store.has(KV_KEY_CATALOG), false);
  assert.equal(store.has(KV_KEY_CATALOG_SUMMARY), false);
  assert.equal(store.has(p1SummaryKey!), false);

  const afterPromoteRes = await onRequest({
    request: new Request('https://anidub.in/api/anime?page=1&limit=12&include_summary=1'),
    env,
  } as any);
  assert.equal(afterPromoteRes.status, 200);
  assert.equal(afterPromoteRes.headers.get('X-Cache'), 'MISS');
  const afterPromoteBody = (await afterPromoteRes.json()) as any;
  assert.equal(afterPromoteBody.data.length, 6);
  assert.equal(afterPromoteBody.paginationTotal, 6);
  assert.equal(afterPromoteBody.catalogCount, 5);
  assert.equal(afterPromoteBody.releasedTotal, 5);
  assert.equal(afterPromoteBody.summary.totalAnime, 5);
  assert.equal(afterPromoteBody.summary.catalogCount, 5);
  assert.equal(afterPromoteBody.summary.paginationTotal, 6);
});
