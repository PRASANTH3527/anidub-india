import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { onRequest as apiOnRequest } from '../functions/api/[[route]]';
import { onRequest as sitemapOnRequest } from '../functions/sitemap.xml';
import {
  clearFallbackEdgeCache,
  normalizeEdgeCacheKey,
  purgePublicCaches,
  resolvePublicCachePolicy,
  setEdgeCacheStorageForTests,
  withEdgeCache,
  type EdgeCacheLike,
} from '../functions/api/_utils/edgeCache';
import { QueryCacheService, queryCache } from '../src/services/queryCache';
import { cloudflareApi, isPublicCacheableGet } from '../src/services/cloudflareApi';
import { shouldLoadFullCatalogIndex } from '../src/utils/catalogLoadingPolicy';

function createCountingSqliteD1(db: DatabaseSync) {
  let queryCount = 0;
  return {
    getQueryCount: () => queryCount,
    resetQueryCount: () => {
      queryCount = 0;
    },
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...params: unknown[]) {
          bound = params;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          queryCount += 1;
          const row = db.prepare(sql).get(...(bound as any[]));
          return (row as T | undefined) ?? null;
        },
        async all<T = Record<string, unknown>>() {
          queryCount += 1;
          const rows = db.prepare(sql).all(...(bound as any[]));
          return { results: rows as T[] };
        },
        async run() {
          queryCount += 1;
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

function createMigratedDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  const migrationsDir = path.join(process.cwd(), 'migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    db.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }

  db.prepare(
    `INSERT INTO anime (
      id, title, slug, synopsis, cover_image, banner_image, rating, popularity,
      episodes_count, status, airing_status, broadcast_day, broadcast_time,
      year, genres, languages, platform, type, is_published
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(
    101,
    'Solo Leveling',
    'solo-leveling',
    'Weakest hunter rises in Tamil and Hindi dub.',
    'https://example.com/solo.jpg',
    'https://example.com/solo-banner.jpg',
    8.9,
    500,
    12,
    'Airing',
    'Airing',
    'Saturday',
    '22:00',
    2025,
    'Action, Fantasy',
    'Tamil, Hindi, Telugu',
    'Crunchyroll',
    'TV Series'
  );

  db.prepare(
    `INSERT INTO anime (
      id, title, slug, synopsis, cover_image, banner_image, rating, popularity,
      episodes_count, status, airing_status, year, genres, languages,
      platform, type, is_published
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(
    102,
    'Naruto Shippuden',
    'naruto-shippuden',
    'Classic shinobi epic in Indian regional dubs.',
    'https://example.com/naruto.jpg',
    'https://example.com/naruto-banner.jpg',
    8.7,
    800,
    500,
    'Completed',
    'Completed',
    2007,
    'Action, Adventure',
    'Hindi, Tamil, Telugu',
    'Netflix',
    'TV Series'
  );

  return db;
}

function createMockEdgeCache(): {
  cache: EdgeCacheLike;
  puts: string[];
  deletes: string[];
} {
  const store = new Map<string, Response>();
  const puts: string[] = [];
  const deletes: string[] = [];
  const keyOf = (req: Request | string) => (typeof req === 'string' ? req : req.url);

  return {
    puts,
    deletes,
    cache: {
      async match(req) {
        const hit = store.get(keyOf(req));
        return hit ? hit.clone() : undefined;
      },
      async put(req, res) {
        const k = keyOf(req);
        puts.push(k);
        store.set(k, res.clone());
      },
      async delete(req) {
        const k = keyOf(req);
        deletes.push(k);
        return store.delete(k);
      },
    },
  };
}

test('Phase 2 Edge Cache: private, authenticated, and personalized routes ALWAYS bypass caches.default', async () => {
  const mock = createMockEdgeCache();
  setEdgeCacheStorageForTests(mock.cache);

  try {
    const privateUrls = [
      'https://anidub.in/api/social/dm/conversations',
      'https://anidub.in/api/social/notifications',
      'https://anidub.in/api/profiles/me',
      'https://anidub.in/api/admin/verify',
      'https://anidub.in/api/admin/analytics',
      'https://anidub.in/api/watchlist',
      'https://anidub.in/api/community/posts?tab=following',
      'https://anidub.in/api/community/posts?feed=following',
      'https://anidub.in/api/anime/101/vote-status',
      'https://anidub.in/api/anime?fresh=1',
      'https://anidub.in/api/anime?includePending=true',
    ];

    for (const url of privateUrls) {
      const req = new Request(url, { method: 'GET' });
      const policy = resolvePublicCachePolicy(req);
      assert.equal(policy.cacheable, false, `Expected ${url} to NOT be cacheable`);

      const res = await withEdgeCache(req, {}, async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
      assert.equal(res.headers.get('X-AniDub-Cache'), 'BYPASS', `Expected BYPASS for ${url}`);
    }

    // Even public catalog endpoints MUST bypass if Authorization header is present
    const authPublicReq = new Request('https://anidub.in/api/anime?page=1&limit=12', {
      method: 'GET',
      headers: { Authorization: 'Bearer secret-clerk-jwt' },
    });
    assert.equal(resolvePublicCachePolicy(authPublicReq).cacheable, false);
    const authRes = await withEdgeCache(
      authPublicReq,
      {},
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
    );
    assert.equal(authRes.headers.get('X-AniDub-Cache'), 'BYPASS');

    // Never wrote a single entry to caches.default
    assert.equal(mock.puts.length, 0);
  } finally {
    setEdgeCacheStorageForTests(null);
  }
});

test('Phase 2 Edge Cache: public endpoints attach exact TTL headers, normalize keys, serve HIT with 0 D1 queries, and support ETag 304', async () => {
  const db = createMigratedDb();
  const d1 = createCountingSqliteD1(db);
  const mock = createMockEdgeCache();
  setEdgeCacheStorageForTests(mock.cache);
  clearFallbackEdgeCache(d1);

  const waitPromises: Promise<unknown>[] = [];
  const waitUntil = (p: Promise<unknown>) => {
    waitPromises.push(p);
  };

  try {
    // 1. Key normalization check (sorted query params + stripped tracking params + lowercase host/path)
    const k1 = normalizeEdgeCacheKey('https://AniDub.in/API/Anime/?limit=12&page=1&utm_source=reddit&fbclid=xyz');
    const k2 = normalizeEdgeCacheKey('https://anidub.in/api/anime?page=1&limit=12');
    assert.equal(k1.toString(), k2.toString());

    // 2. Public catalog GET -> MISS -> HIT with 0 extra D1 queries -> 304 Not Modified on ETag match
    d1.resetQueryCount();
    const res1 = await apiOnRequest({
      request: new Request('https://anidub.in/api/anime?page=1&limit=12&include_summary=1'),
      env: { DB: d1 },
      waitUntil,
    });
    await Promise.all(waitPromises.splice(0));

    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('X-AniDub-Cache'), 'MISS');
    assert.equal(res1.headers.get('Cache-Control'), 'public, max-age=30, s-maxage=120, stale-while-revalidate=300');
    const etag = res1.headers.get('ETag');
    assert.ok(etag && etag.startsWith('W/"'), 'Expected weak ETag on public catalog response');
    const queriesOnMiss = d1.getQueryCount();
    assert.ok(queriesOnMiss > 0, 'Expected D1 queries on cache MISS');

    // Reordered params + tracking param hits the exact same normalized cache entry with 0 D1 queries
    d1.resetQueryCount();
    const res2 = await apiOnRequest({
      request: new Request('https://anidub.in/api/anime?include_summary=1&limit=12&page=1&utm_medium=social'),
      env: { DB: d1 },
      waitUntil,
    });
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get('X-AniDub-Cache'), 'HIT');
    assert.equal(d1.getQueryCount(), 0, 'Expected 0 D1 queries on Edge Cache HIT');

    // ETag conditional request returns 304 Not Modified with 0 D1 queries
    d1.resetQueryCount();
    const res304 = await apiOnRequest({
      request: new Request('https://anidub.in/api/anime?page=1&limit=12&include_summary=1', {
        headers: { 'If-None-Match': etag! },
      }),
      env: { DB: d1 },
      waitUntil,
    });
    assert.equal(res304.status, 304);
    assert.equal(res304.headers.get('X-AniDub-Cache'), 'HIT');
    assert.equal(d1.getQueryCount(), 0);

    // 3. Verify per-endpoint TTL policies across index, summary, detail, schedule, dub-radar, pulse, and sitemap
    const indexRes = await apiOnRequest({
      request: new Request('https://anidub.in/api/anime/index'),
      env: { DB: d1 },
      waitUntil,
    });
    assert.equal(indexRes.status, 200);
    assert.equal(indexRes.headers.get('Cache-Control'), 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');

    const summaryRes = await apiOnRequest({
      request: new Request('https://anidub.in/api/anime/summary'),
      env: { DB: d1 },
      waitUntil,
    });
    assert.equal(summaryRes.status, 200);
    assert.equal(summaryRes.headers.get('Cache-Control'), 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');

    const detailRes = await apiOnRequest({
      request: new Request('https://anidub.in/api/anime/solo-leveling'),
      env: { DB: d1 },
      waitUntil,
    });
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.headers.get('Cache-Control'), 'public, max-age=60, s-maxage=180, stale-while-revalidate=300');

    const scheduleRes = await apiOnRequest({
      request: new Request('https://anidub.in/api/schedule'),
      env: { DB: d1 },
      waitUntil,
    });
    assert.equal(scheduleRes.status, 200);
    assert.equal(scheduleRes.headers.get('Cache-Control'), 'public, max-age=20, s-maxage=60, stale-while-revalidate=120');
    const scheduleJson: any = await scheduleRes.json();
    assert.equal(scheduleJson.data.length, 1);
    assert.equal(scheduleJson.data[0].title, 'Solo Leveling');

    const dubRadarRes = await apiOnRequest({
      request: new Request('https://anidub.in/api/dub-radar'),
      env: { DB: d1 },
      waitUntil,
    });
    assert.equal(dubRadarRes.status, 200);
    assert.equal(dubRadarRes.headers.get('Cache-Control'), 'public, max-age=20, s-maxage=60, stale-while-revalidate=120');

    const pulseRes = await apiOnRequest({
      request: new Request('https://anidub.in/api/community/pulse'),
      env: { DB: d1 },
      waitUntil,
    });
    assert.equal(pulseRes.status, 200);
    assert.equal(pulseRes.headers.get('Cache-Control'), 'public, max-age=20, s-maxage=60, stale-while-revalidate=120');

    const sitemapRes1 = await sitemapOnRequest({
      request: new Request('https://anidub.in/sitemap.xml'),
      env: { DB: d1 },
      waitUntil,
    });
    await Promise.all(waitPromises.splice(0));
    assert.equal(sitemapRes1.status, 200);
    assert.equal(sitemapRes1.headers.get('X-AniDub-Cache'), 'MISS');
    assert.equal(sitemapRes1.headers.get('Cache-Control'), 'public, max-age=600, s-maxage=3600');

    d1.resetQueryCount();
    const sitemapRes2 = await sitemapOnRequest({
      request: new Request('https://anidub.in/sitemap.xml'),
      env: { DB: d1 },
      waitUntil,
    });
    assert.equal(sitemapRes2.status, 200);
    assert.equal(sitemapRes2.headers.get('X-AniDub-Cache'), 'HIT');
    assert.equal(d1.getQueryCount(), 0);

    // 4. Purge public caches invalidates stored entries cleanly
    await purgePublicCaches('https://anidub.in', ['/api/anime?page=1&limit=12&include_summary=1', '/api/anime/index'], {
      waitUntil,
      scopeKey: d1,
    });
    await Promise.all(waitPromises.splice(0));

    const resAfterPurge = await apiOnRequest({
      request: new Request('https://anidub.in/api/anime?page=1&limit=12&include_summary=1'),
      env: { DB: d1 },
      waitUntil,
    });
    assert.equal(resAfterPurge.headers.get('X-AniDub-Cache'), 'MISS');
  } finally {
    setEdgeCacheStorageForTests(null);
    db.close();
  }
});

test('Phase 2 Client QueryCache: deduplicates concurrent in-flight promises, caches within TTL, and invalidates by prefix', async () => {
  const cache = new QueryCacheService();
  let calls = 0;

  const slowFetcher = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 15));
    return { items: [1, 2, 3], callNumber: calls };
  };

  // Fire 4 concurrent requests for the same key -> only 1 underlying network call
  const [a, b, c, d] = await Promise.all([
    cache.fetchDeduped('catalog:/api/anime?page=1&limit=12', slowFetcher, { ttlMs: 60_000 }),
    cache.fetchDeduped('catalog:/api/anime?page=1&limit=12', slowFetcher, { ttlMs: 60_000 }),
    cache.fetchDeduped('catalog:/api/anime?page=1&limit=12', slowFetcher, { ttlMs: 60_000 }),
    cache.fetchDeduped('catalog:/api/anime?page=1&limit=12', slowFetcher, { ttlMs: 60_000 }),
  ]);

  assert.equal(calls, 1);
  assert.deepEqual(a, b);
  assert.deepEqual(c, d);

  // Subsequent read within TTL hits memory cache with 0 extra network calls
  const cached = await cache.fetchDeduped('catalog:/api/anime?page=1&limit=12', slowFetcher, { ttlMs: 60_000 });
  assert.equal(calls, 1);
  assert.equal(cached.callNumber, 1);

  // Prefix invalidation clears catalog keys
  cache.invalidatePrefix('catalog:');
  const refetched = await cache.fetchDeduped('catalog:/api/anime?page=1&limit=12', slowFetcher, { ttlMs: 60_000 });
  assert.equal(calls, 2);
  assert.equal(refetched.callNumber, 2);
});

test('Phase 2 Frontend API: removes cache: no-store on public GETs, keeps no-store on private routes, and deduplicates concurrent catalog calls', async () => {
  assert.equal(isPublicCacheableGet('/api/anime?page=1&limit=12', 'GET'), true);
  assert.equal(isPublicCacheableGet('/api/anime/index', 'GET'), true);
  assert.equal(isPublicCacheableGet('/api/schedule', 'GET'), true);
  assert.equal(isPublicCacheableGet('/api/dub-radar', 'GET'), true);
  assert.equal(isPublicCacheableGet('/api/anime/solo-leveling', 'GET'), true);
  assert.equal(isPublicCacheableGet('/api/community/pulse', 'GET'), true);

  assert.equal(isPublicCacheableGet('/api/admin/pending', 'GET'), false);
  assert.equal(isPublicCacheableGet('/api/social/dm/conversations', 'GET'), false);
  assert.equal(isPublicCacheableGet('/api/social/notifications', 'GET'), false);
  assert.equal(isPublicCacheableGet('/api/profiles/me', 'GET'), false);
  assert.equal(isPublicCacheableGet('/api/watchlist', 'GET'), false);
  assert.equal(isPublicCacheableGet('/api/anime/101/vote-status', 'GET'), false);
  assert.equal(isPublicCacheableGet('/api/anime?page=1&fresh=1', 'GET'), false);
  assert.equal(isPublicCacheableGet('/api/anime', 'POST'), false);

  const originalFetch = globalThis.fetch;
  const recordedCalls: Array<{ url: string; cache?: RequestCache; auth?: string | null }> = [];
  queryCache.invalidateAll();
  cloudflareApi.clearCatalogIndexCache();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers || {});
    recordedCalls.push({
      url,
      cache: init?.cache,
      auth: headers.get('Authorization'),
    });
    await new Promise((r) => setTimeout(r, 10));
    if (url.includes('/api/schedule')) {
      return new Response(JSON.stringify({ success: true, data: [{ id: 101, title: 'Solo Leveling', status: 'Airing' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        data: [{ id: 101, title: 'Solo Leveling', slug: 'solo-leveling' }],
        meta: { currentPage: 1, totalPages: 1, totalItems: 1, limit: 12, hasNextPage: false, hasPrevPage: false },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    // Concurrent Explore catalog fetches deduplicate into 1 network request and use cache: 'default'
    const [r1, r2] = await Promise.all([
      cloudflareApi.fetchCatalog({ page: 1, limit: 12, includeSummary: true }),
      cloudflareApi.fetchCatalog({ page: 1, limit: 12, includeSummary: true }),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(recordedCalls.length, 1, 'Expected 2 concurrent fetchCatalog calls to deduplicate into 1 network request');
    assert.equal(recordedCalls[0].cache, 'default', 'Public catalog GET must NOT force cache: no-store');
    assert.equal(recordedCalls[0].auth, null, 'Public catalog GET must NOT attach Authorization header');

    // Schedule fetch uses /api/schedule with cache: 'default' and caches for 5m
    const s1 = await cloudflareApi.fetchSchedule();
    const s2 = await cloudflareApi.fetchSchedule();
    assert.equal(s1.length, 1);
    assert.equal(s2.length, 1);
    const scheduleCalls = recordedCalls.filter((c) => c.url.includes('/api/schedule'));
    assert.equal(scheduleCalls.length, 1);
    assert.equal(scheduleCalls[0].cache, 'default');
  } finally {
    globalThis.fetch = originalFetch;
    queryCache.invalidateAll();
    cloudflareApi.clearCatalogIndexCache();
  }
});

test('Phase 2 Lazy Catalog Index Policy: Explore, Schedule, Hub (chat), and Profile NEVER trigger /api/anime/index eagerly', () => {
  // Primary tabs must NOT trigger /api/anime/index
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'explore', feedView: 'library' }), false);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'catalog', feedView: 'library' }), false);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'schedule' }), false);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'chat' }), false);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'profile' }), false);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'watchlist' }), false);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'library' }), false);

  // On-demand discovery tools & modals DO trigger /api/anime/index
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'recommendations' }), true);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'foryou' }), true);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'explore', feedView: 'foryou' }), true);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'tierlist' }), true);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'dubhub' }), true);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'language' }), true);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'explore', isRouletteOpen: true }), true);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'explore', isCollectionOpen: true }), true);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'explore', isCompareOpen: true }), true);
  assert.equal(shouldLoadFullCatalogIndex({ activeTab: 'explore', isOttHubOpen: true }), true);

  // Verify App.tsx has removed both the eager setTimeout /api/anime/index fallback and unconditional mount fetchCatalogList()
  const appSource = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.equal(
    appSource.includes('setTimeout(() => {\n      void ensureFullCatalogIndex();'),
    false,
    'App.tsx must not schedule an eager background setTimeout to fetch /api/anime/index'
  );
  assert.equal(
    /useEffect\(\(\) => \{\s*fetchCatalogList\(\);\s*\}, \[\]\);/.test(appSource),
    false,
    'App.tsx must not eagerly call fetchCatalogList() on mount alongside CatalogView'
  );
});
