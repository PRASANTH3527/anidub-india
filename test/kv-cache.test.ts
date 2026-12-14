import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[route]]';
import { clearFallbackEdgeCache } from '../functions/api/_utils/edgeCache';
import { invalidatePublicCatalogMemoryCaches } from '../src/server/routes/animeRoutes';
import type { KVNamespace, KVNamespacePutOptions } from '../src/server/routes/shared';
import {
  KV_CACHE_TTL_SECONDS,
  KV_CATALOG_VARIANT_KEYS,
  KV_KEY_CATALOG,
  KV_KEY_CATALOG_INDEX,
  KV_KEY_CATALOG_SUMMARY,
  KV_KEY_SCHEDULE,
  getAnimeDetailKvKey,
  getCatalogKvKey,
  invalidateAnimeKvCache,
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
      sub: 'admin_kv_test_1',
      sid: 'sess_admin_kv_test_1',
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
  const ops: Array<{ op: 'get' | 'put' | 'delete'; key: string; options?: KVNamespacePutOptions }> = [];

  const kv: KVNamespace = {
    async get<T = unknown>(key: string, type?: 'json' | 'text'): Promise<any> {
      ops.push({ op: 'get', key });
      const entry = store.get(key);
      if (!entry) return null;
      if (type === 'json') {
        return JSON.parse(entry.value) as T;
      }
      return entry.value;
    },
    async put(key: string, value: string, options?: KVNamespacePutOptions): Promise<void> {
      ops.push({ op: 'put', key, options });
      store.set(key, { value, options });
    },
    async delete(key: string): Promise<void> {
      ops.push({ op: 'delete', key });
      store.delete(key);
    },
  };

  return {
    kv,
    store,
    ops,
    clearOps: () => {
      ops.length = 0;
    },
  };
}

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

function createSeededDb(): DatabaseSync {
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
    201,
    'Blue Lock',
    'blue-lock',
    'Egoist strikers compete in Tamil and Hindi dub.',
    'https://example.com/bluelock.jpg',
    'https://example.com/bluelock-banner.jpg',
    8.5,
    600,
    24,
    'Airing',
    'Airing',
    'Saturday',
    '21:30',
    2025,
    'Sports, Action',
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
    202,
    'Death Note',
    'death-note',
    'Psychological cat-and-mouse thriller in Hindi dub.',
    'https://example.com/deathnote.jpg',
    'https://example.com/deathnote-banner.jpg',
    9.0,
    900,
    37,
    'Completed',
    'Completed',
    2006,
    'Thriller, Mystery',
    'Hindi',
    'Netflix',
    'TV Series'
  );

  return db;
}

test('wrangler.toml and wrangler.api.toml configure ANIDUB_CACHE KV namespace without removing existing bindings or adding preview_id', () => {
  const wranglerToml = fs.readFileSync(path.join(process.cwd(), 'wrangler.toml'), 'utf8');
  const wranglerApiToml = fs.readFileSync(path.join(process.cwd(), 'wrangler.api.toml'), 'utf8');

  for (const content of [wranglerToml, wranglerApiToml]) {
    assert.match(content, /\[\[kv_namespaces\]\]/);
    assert.match(content, /binding\s*=\s*"ANIDUB_CACHE"/);
    assert.match(content, /id\s*=\s*"778011cb068b41589fdfe205f3be4fdc"/);
    assert.doesNotMatch(content, /preview_id/);
    assert.match(content, /binding\s*=\s*"DB"/);
    assert.match(content, /compatibility_flags\s*=\s*\["nodejs_compat"\]/);
  }

  assert.match(wranglerToml, /\[ai\]/);
  assert.match(wranglerToml, /\[vars\]/);
  assert.match(wranglerApiToml, /name\s*=\s*"CHAT_ROOM"/);
  assert.match(wranglerApiToml, /\[\[migrations\]\]/);
});

test('Public GET endpoints (/api/anime, /api/schedule, /api/anime/:id, /api/anime/index, /api/anime/summary) cache in ANIDUB_CACHE with 3600s TTL and return X-Cache MISS -> HIT with 0 D1 reads', async () => {
  clearFallbackEdgeCache();
  const db = createSeededDb();
  const d1 = createCountingSqliteD1(db);
  const mockKv = createMockKv();
  const env = { DB: d1, ANIDUB_CACHE: mockKv.kv };

  // 1. GET /api/anime (main catalog -> cache:catalog)
  const res1 = await onRequest({
    request: new Request('https://anidub.in/api/anime', { method: 'GET' }),
    env,
  });
  assert.equal(res1.status, 200);
  assert.equal(res1.headers.get('X-Cache'), 'MISS');
  assert.ok(d1.getQueryCount() > 0, 'First catalog call must query D1');
  assert.ok(mockKv.store.has(KV_KEY_CATALOG), 'Must store under cache:catalog');
  assert.equal(
    mockKv.store.get(KV_KEY_CATALOG)?.options?.expirationTtl,
    KV_CACHE_TTL_SECONDS
  );

  // Clear in-memory edge cache to prove second hit is served directly from ANIDUB_CACHE KV with 0 D1 reads
  clearFallbackEdgeCache();
  d1.resetQueryCount();

  const res2 = await onRequest({
    request: new Request('https://anidub.in/api/anime', { method: 'GET' }),
    env,
  });
  assert.equal(res2.status, 200);
  assert.equal(res2.headers.get('X-Cache'), 'HIT');
  assert.equal(d1.getQueryCount(), 0, 'KV HIT on /api/anime must perform 0 D1 queries');
  const body2 = (await res2.json()) as { data: Array<{ title: string }> };
  assert.equal(body2.data.length, 2);

  // 2. GET /api/schedule (-> cache:schedule)
  clearFallbackEdgeCache();
  d1.resetQueryCount();
  const sched1 = await onRequest({
    request: new Request('https://anidub.in/api/schedule', { method: 'GET' }),
    env,
  });
  assert.equal(sched1.status, 200);
  assert.equal(sched1.headers.get('X-Cache'), 'MISS');
  assert.ok(d1.getQueryCount() > 0);
  assert.ok(mockKv.store.has(KV_KEY_SCHEDULE));
  assert.equal(
    mockKv.store.get(KV_KEY_SCHEDULE)?.options?.expirationTtl,
    KV_CACHE_TTL_SECONDS
  );

  clearFallbackEdgeCache();
  d1.resetQueryCount();
  const sched2 = await onRequest({
    request: new Request('https://anidub.in/api/schedule', { method: 'GET' }),
    env,
  });
  assert.equal(sched2.status, 200);
  assert.equal(sched2.headers.get('X-Cache'), 'HIT');
  assert.equal(d1.getQueryCount(), 0, 'KV HIT on /api/schedule must perform 0 D1 queries');

  // 3. GET /api/anime/:id (-> cache:anime:201 and cache:anime:blue-lock)
  clearFallbackEdgeCache();
  d1.resetQueryCount();
  const detail1 = await onRequest({
    request: new Request('https://anidub.in/api/anime/201', { method: 'GET' }),
    env,
  });
  assert.equal(detail1.status, 200);
  assert.equal(detail1.headers.get('X-Cache'), 'MISS');
  assert.ok(d1.getQueryCount() > 0);
  assert.ok(mockKv.store.has(getAnimeDetailKvKey(201)));
  assert.ok(mockKv.store.has(getAnimeDetailKvKey('blue-lock')));
  assert.equal(
    mockKv.store.get(getAnimeDetailKvKey(201))?.options?.expirationTtl,
    KV_CACHE_TTL_SECONDS
  );

  clearFallbackEdgeCache();
  d1.resetQueryCount();
  const detail2ById = await onRequest({
    request: new Request('https://anidub.in/api/anime/201', { method: 'GET' }),
    env,
  });
  assert.equal(detail2ById.status, 200);
  assert.equal(detail2ById.headers.get('X-Cache'), 'HIT');
  assert.equal(d1.getQueryCount(), 0, 'KV HIT on /api/anime/201 must perform 0 D1 queries');

  clearFallbackEdgeCache();
  d1.resetQueryCount();
  const detail2BySlug = await onRequest({
    request: new Request('https://anidub.in/api/anime/blue-lock', { method: 'GET' }),
    env,
  });
  assert.equal(detail2BySlug.status, 200);
  assert.equal(detail2BySlug.headers.get('X-Cache'), 'HIT');
  assert.equal(d1.getQueryCount(), 0, 'KV HIT on /api/anime/blue-lock must perform 0 D1 queries');

  // 4. GET /api/anime/index and /api/anime/summary
  clearFallbackEdgeCache();
  invalidatePublicCatalogMemoryCaches(d1);
  d1.resetQueryCount();
  const idx1 = await onRequest({
    request: new Request('https://anidub.in/api/anime/index', { method: 'GET' }),
    env,
  });
  assert.equal(idx1.status, 200);
  assert.equal(idx1.headers.get('X-Cache'), 'MISS');
  assert.ok(mockKv.store.has(KV_KEY_CATALOG_INDEX));

  clearFallbackEdgeCache();
  d1.resetQueryCount();
  const idx2 = await onRequest({
    request: new Request('https://anidub.in/api/anime/index', { method: 'GET' }),
    env,
  });
  assert.equal(idx2.status, 200);
  assert.equal(idx2.headers.get('X-Cache'), 'HIT');
  assert.equal(d1.getQueryCount(), 0);

  clearFallbackEdgeCache();
  d1.resetQueryCount();
  const sum1 = await onRequest({
    request: new Request('https://anidub.in/api/anime/summary', { method: 'GET' }),
    env,
  });
  assert.equal(sum1.status, 200);
  assert.equal(sum1.headers.get('X-Cache'), 'MISS');
  assert.ok(mockKv.store.has(KV_KEY_CATALOG_SUMMARY));

  clearFallbackEdgeCache();
  d1.resetQueryCount();
  const sum2 = await onRequest({
    request: new Request('https://anidub.in/api/anime/summary', { method: 'GET' }),
    env,
  });
  assert.equal(sum2.status, 200);
  assert.equal(sum2.headers.get('X-Cache'), 'HIT');
  assert.equal(d1.getQueryCount(), 0);
});

test('Admin updates (PUT /api/anime/:id, POST /api/anime, DELETE /api/anime/:id, dub-matrix, franchise) auto-invalidate cache:catalog, cache:schedule, and cache:anime:<id>', async () => {
  clearFallbackEdgeCache();
  const db = createSeededDb();
  const d1 = createCountingSqliteD1(db);
  const mockKv = createMockKv();
  const { token, publicPem } = createSignedAdminJwt();
  const env = {
    DB: d1,
    ANIDUB_CACHE: mockKv.kv,
    ADMIN_EMAIL: 'admin@anidub.in',
    CLERK_JWT_KEY: publicPem,
  };

  // Warm catalog, schedule, and detail caches
  await onRequest({ request: new Request('https://anidub.in/api/anime'), env });
  await onRequest({ request: new Request('https://anidub.in/api/schedule'), env });
  await onRequest({ request: new Request('https://anidub.in/api/anime/201'), env });
  assert.ok(mockKv.store.has(KV_KEY_CATALOG));
  assert.ok(mockKv.store.has(KV_KEY_SCHEDULE));
  assert.ok(mockKv.store.has(getAnimeDetailKvKey(201)));
  assert.ok(mockKv.store.has(getAnimeDetailKvKey('blue-lock')));

  // Admin PUT /api/anime/201 updates title
  const putRes = await onRequest({
    request: new Request('https://anidub.in/api/anime/201', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        title: 'Blue Lock Season 2',
        status: 'Airing',
        languages: 'Tamil, Hindi, Telugu',
      }),
    }),
    env,
  });
  assert.equal(putRes.status, 200);
  assert.equal(
    putRes.headers.get('X-Cache-Invalidated'),
    'true',
    'Admin PUT /api/anime/:id must return X-Cache-Invalidated: true'
  );

  // Relevant KV keys must have been deleted
  assert.equal(mockKv.store.has(KV_KEY_CATALOG), false, 'cache:catalog must be invalidated');
  assert.equal(mockKv.store.has(KV_KEY_SCHEDULE), false, 'cache:schedule must be invalidated');
  assert.equal(
    mockKv.store.has(getAnimeDetailKvKey(201)),
    false,
    'cache:anime:201 must be invalidated'
  );
  assert.equal(
    mockKv.store.has(getAnimeDetailKvKey('blue-lock')),
    false,
    'cache:anime:blue-lock must be invalidated'
  );

  // Subsequent GET /api/anime/201 must MISS, serve updated title, and re-populate KV with TTL 3600
  clearFallbackEdgeCache();
  d1.resetQueryCount();
  const freshDetail = await onRequest({
    request: new Request('https://anidub.in/api/anime/201'),
    env,
  });
  assert.equal(freshDetail.status, 200);
  assert.equal(freshDetail.headers.get('X-Cache'), 'MISS');
  assert.ok(d1.getQueryCount() > 0, 'First read after invalidation must hit D1');
  const freshDetailJson = (await freshDetail.json()) as { title: string };
  assert.equal(freshDetailJson.title, 'Blue Lock Season 2');
  assert.equal(
    mockKv.store.get(getAnimeDetailKvKey(201))?.options?.expirationTtl,
    KV_CACHE_TTL_SECONDS
  );

  // Visit right after rebuild must return X-Cache: HIT with 0 D1 reads and updated title
  clearFallbackEdgeCache();
  d1.resetQueryCount();
  const rebuiltHit = await onRequest({
    request: new Request('https://anidub.in/api/anime/201'),
    env,
  });
  assert.equal(rebuiltHit.status, 200);
  assert.equal(rebuiltHit.headers.get('X-Cache'), 'HIT');
  assert.equal(d1.getQueryCount(), 0, 'Rebuilt KV HIT must perform 0 D1 queries');
  const rebuiltHitJson = (await rebuiltHit.json()) as { title: string };
  assert.equal(rebuiltHitJson.title, 'Blue Lock Season 2');

  // Re-warm catalog & schedule, then test Admin dub-matrix update invalidation
  await onRequest({ request: new Request('https://anidub.in/api/anime'), env });
  await onRequest({ request: new Request('https://anidub.in/api/schedule'), env });
  assert.ok(mockKv.store.has(KV_KEY_CATALOG));
  assert.ok(mockKv.store.has(KV_KEY_SCHEDULE));
  assert.ok(mockKv.store.has(getAnimeDetailKvKey(201)));

  const matrixRes = await onRequest({
    request: new Request('https://anidub.in/api/admin/anime/201/dub-matrix', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        entries: [
          {
            season_number: 1,
            language_code: 'ta',
            platform_name: 'Crunchyroll',
            dubbed_episodes: 12,
            total_episodes: 24,
            availability_status: 'ongoing',
          },
        ],
      }),
    }),
    env,
  });
  assert.equal(matrixRes.status, 200);
  assert.equal(matrixRes.headers.get('X-Cache-Invalidated'), 'true');
  assert.equal(mockKv.store.has(KV_KEY_CATALOG), false);
  assert.equal(mockKv.store.has(KV_KEY_SCHEDULE), false);
  assert.equal(mockKv.store.has(getAnimeDetailKvKey(201)), false);
  assert.equal(mockKv.store.has(getAnimeDetailKvKey('blue-lock')), false);

  // Re-warm and test Admin DELETE /api/anime/202 invalidation
  await onRequest({ request: new Request('https://anidub.in/api/anime'), env });
  await onRequest({ request: new Request('https://anidub.in/api/anime/202'), env });
  assert.ok(mockKv.store.has(KV_KEY_CATALOG));
  assert.ok(mockKv.store.has(getAnimeDetailKvKey(202)));
  assert.ok(mockKv.store.has(getAnimeDetailKvKey('death-note')));

  const delRes = await onRequest({
    request: new Request('https://anidub.in/api/anime/202', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.headers.get('X-Cache-Invalidated'), 'true');
  assert.equal(mockKv.store.has(KV_KEY_CATALOG), false);
  assert.equal(mockKv.store.has(getAnimeDetailKvKey(202)), false);
  assert.equal(mockKv.store.has(getAnimeDetailKvKey('death-note')), false);

  // Re-warm catalog & schedule, then test Admin POST /api/anime (create) invalidation
  await onRequest({ request: new Request('https://anidub.in/api/anime'), env });
  await onRequest({ request: new Request('https://anidub.in/api/schedule'), env });
  assert.ok(mockKv.store.has(KV_KEY_CATALOG));
  assert.ok(mockKv.store.has(KV_KEY_SCHEDULE));

  const postRes = await onRequest({
    request: new Request('https://anidub.in/api/anime', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        title: 'Dandadan',
        status: 'Airing',
        languages: 'Hindi, Tamil',
        platform: 'Crunchyroll',
        year: 2025,
        genres: 'Action, Comedy',
        broadcast_day: 'Thursday',
        broadcast_time: '21:30',
      }),
    }),
    env,
  });
  assert.equal(postRes.status, 201);
  assert.equal(postRes.headers.get('X-Cache-Invalidated'), 'true');
  assert.equal(mockKv.store.has(KV_KEY_CATALOG), false);
  assert.equal(mockKv.store.has(KV_KEY_SCHEDULE), false);

  // Re-warm catalog, schedule & detail, then test Admin franchise watch-order update invalidation
  await onRequest({ request: new Request('https://anidub.in/api/anime'), env });
  await onRequest({ request: new Request('https://anidub.in/api/schedule'), env });
  await onRequest({ request: new Request('https://anidub.in/api/anime/201'), env });
  assert.ok(mockKv.store.has(KV_KEY_CATALOG));
  assert.ok(mockKv.store.has(KV_KEY_SCHEDULE));
  assert.ok(mockKv.store.has(getAnimeDetailKvKey(201)));

  const franchiseRes = await onRequest({
    request: new Request('https://anidub.in/api/admin/franchise/blue-lock', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        anime_id: '201',
        relation_label: 'Season 1',
        watch_order: 1,
      }),
    }),
    env,
  });
  assert.equal(franchiseRes.status, 200);
  assert.equal(franchiseRes.headers.get('X-Cache-Invalidated'), 'true');
  assert.equal(mockKv.store.has(KV_KEY_CATALOG), false);
  assert.equal(mockKv.store.has(KV_KEY_SCHEDULE), false);
  assert.equal(mockKv.store.has(getAnimeDetailKvKey(201)), false);
  assert.equal(mockKv.store.has(getAnimeDetailKvKey('blue-lock')), false);
});

test('Admin, user-specific, and chat routes NEVER read or write ANIDUB_CACHE', async () => {
  clearFallbackEdgeCache();
  const db = createSeededDb();
  const d1 = createCountingSqliteD1(db);
  const mockKv = createMockKv();
  const { token, publicPem } = createSignedAdminJwt();
  const env = {
    DB: d1,
    ANIDUB_CACHE: mockKv.kv,
    ADMIN_EMAIL: 'admin@anidub.in',
    CLERK_JWT_KEY: publicPem,
  };

  // Admin catalog preview
  const adminCat = await onRequest({
    request: new Request('https://anidub.in/api/anime?adminCatalog=true', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  });
  assert.equal(adminCat.status, 200);
  assert.equal(adminCat.headers.get('X-Cache'), null);

  // Admin detail preview
  const adminDetail = await onRequest({
    request: new Request('https://anidub.in/api/anime/201', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  });
  assert.equal(adminDetail.status, 200);
  assert.equal(adminDetail.headers.get('X-Cache'), null);

  // User-specific watchlist & user-ratings
  const watchlistRes = await onRequest({
    request: new Request('https://anidub.in/api/watchlist', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  });
  assert.equal(watchlistRes.headers.get('X-Cache'), null);

  const userRatingsRes = await onRequest({
    request: new Request('https://anidub.in/api/anime/201/user-ratings'),
    env,
  });
  assert.equal(userRatingsRes.headers.get('X-Cache'), null);

  // Chat endpoint
  const chatRes = await onRequest({
    request: new Request('https://anidub.in/api/community/chat'),
    env,
  });
  assert.equal(chatRes.headers.get('X-Cache'), null);

  assert.equal(
    mockKv.ops.length,
    0,
    `Admin, user, and chat GET routes must not touch ANIDUB_CACHE (got ${JSON.stringify(mockKv.ops)})`
  );
});

test('Safe fallback: missing ANIDUB_CACHE binding or throwing KV methods fall back to D1 silently', async () => {
  clearFallbackEdgeCache();
  const db = createSeededDb();
  const d1 = createCountingSqliteD1(db);

  // Case 1: ANIDUB_CACHE is undefined
  const noKvRes = await onRequest({
    request: new Request('https://anidub.in/api/anime'),
    env: { DB: d1 },
  });
  assert.equal(noKvRes.status, 200);
  const noKvBody = (await noKvRes.json()) as { data: unknown[] };
  assert.equal(noKvBody.data.length, 2);

  // Case 2: ANIDUB_CACHE throws on every get / put / delete
  clearFallbackEdgeCache();
  const brokenKv: KVNamespace = {
    async get() {
      throw new Error('KV read outage');
    },
    async put() {
      throw new Error('KV write outage');
    },
    async delete() {
      throw new Error('KV delete outage');
    },
  };
  const { token, publicPem } = createSignedAdminJwt();
  const brokenEnv = {
    DB: d1,
    ANIDUB_CACHE: brokenKv,
    ADMIN_EMAIL: 'admin@anidub.in',
    CLERK_JWT_KEY: publicPem,
  };

  const catalogFallback = await onRequest({
    request: new Request('https://anidub.in/api/anime'),
    env: brokenEnv,
  });
  assert.equal(catalogFallback.status, 200);

  const scheduleFallback = await onRequest({
    request: new Request('https://anidub.in/api/schedule'),
    env: brokenEnv,
  });
  assert.equal(scheduleFallback.status, 200);

  const detailFallback = await onRequest({
    request: new Request('https://anidub.in/api/anime/201'),
    env: brokenEnv,
  });
  assert.equal(detailFallback.status, 200);

  const adminWriteFallback = await onRequest({
    request: new Request('https://anidub.in/api/anime/201', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ title: 'Blue Lock Fallback Safe' }),
    }),
    env: brokenEnv,
  });
  assert.equal(adminWriteFallback.status, 200);
  assert.equal(
    adminWriteFallback.headers.get('X-Cache-Invalidated'),
    null,
    'X-Cache-Invalidated must NOT be emitted when KV delete throws'
  );

  // Case 3: Admin write without ANIDUB_CACHE binding must not emit X-Cache-Invalidated
  const noKvAdminWrite = await onRequest({
    request: new Request('https://anidub.in/api/anime/201', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ status: 'Completed' }),
    }),
    env: {
      DB: d1,
      ADMIN_EMAIL: 'admin@anidub.in',
      CLERK_JWT_KEY: publicPem,
    },
  });
  assert.equal(noKvAdminWrite.status, 200);
  assert.equal(noKvAdminWrite.headers.get('X-Cache-Invalidated'), null);
});

test('Audit coverage: diagnostics sync-ratings, cast delete, review moderation, dub-review moderation/delete, paginated catalog variants, non-mutating admin POSTs, and >25 chunked slug invalidation', async () => {
  clearFallbackEdgeCache();
  const db = createSeededDb();
  const d1 = createCountingSqliteD1(db);
  const mockKv = createMockKv();
  const { token, publicPem } = createSignedAdminJwt();
  const env = {
    DB: d1,
    ANIDUB_CACHE: mockKv.kv,
    ADMIN_EMAIL: 'admin@anidub.in',
    CLERK_JWT_KEY: publicPem,
  };

  // Seed cast, review, and dub_review rows for anime 201
  const castIns = db
    .prepare(
      `INSERT INTO anime_cast_entries (anime_id, character_name, role, voice_actor_name, dub_language, verified)
       VALUES ('201', 'Isagi Yoichi', 'Main', 'Test VA', 'Tamil', 1)`
    )
    .run();
  const castId = Number(castIns.lastInsertRowid);

  const revIns = db
    .prepare(
      `INSERT INTO reviews (anime_id, user_id, user_name, rating, comment)
       VALUES (201, 'user_1', 'TestFan', 9, 'Great Tamil dub!')`
    )
    .run();
  const reviewId = Number(revIns.lastInsertRowid);

  const dubRevIns = db
    .prepare(
      `INSERT INTO dub_reviews (
        anime_id, user_id, user_name, dub_language,
        voice_acting, voice_casting, translation_quality, lip_sync, emotional_delivery, overall_score
       ) VALUES ('201', 'user_1', 'TestFan', 'Tamil', 5, 5, 4, 4, 5, 4.6)`
    )
    .run();
  const dubReviewId = Number(dubRevIns.lastInsertRowid);

  const warmAllPublicKeys = async () => {
    clearFallbackEdgeCache();
    invalidatePublicCatalogMemoryCaches(d1);
    await onRequest({ request: new Request('https://anidub.in/api/anime'), env });
    await onRequest({ request: new Request('https://anidub.in/api/anime?page=1&limit=12&include_summary=1'), env });
    await onRequest({ request: new Request('https://anidub.in/api/anime?page=1&limit=24'), env });
    await onRequest({ request: new Request('https://anidub.in/api/anime?page=1&limit=24&include_summary=1'), env });
    await onRequest({ request: new Request('https://anidub.in/api/anime/index'), env });
    await onRequest({ request: new Request('https://anidub.in/api/anime/summary'), env });
    await onRequest({ request: new Request('https://anidub.in/api/schedule'), env });
    await onRequest({ request: new Request('https://anidub.in/api/anime/201'), env });

    // Confirm EVERY static/paginated catalog variant + schedule + anime detail keys are warmed
    for (const key of [
      ...KV_CATALOG_VARIANT_KEYS,
      KV_KEY_SCHEDULE,
      getAnimeDetailKvKey(201),
      getAnimeDetailKvKey('blue-lock'),
    ]) {
      assert.ok(mockKv.store.has(key), `Expected key ${key} to be warmed`);
    }
    assert.equal(getCatalogKvKey(1, 12, false), KV_KEY_CATALOG);
    assert.equal(getCatalogKvKey(1, 12, true), 'cache:catalog:p1:l12:summary');
    assert.equal(getCatalogKvKey(1, 24, false), 'cache:catalog:p1:l24');
    assert.equal(getCatalogKvKey(1, 24, true), 'cache:catalog:p1:l24:summary');
  };

  const assertAllPublicKeysCleared = (label: string) => {
    for (const key of [
      ...KV_CATALOG_VARIANT_KEYS,
      KV_KEY_SCHEDULE,
      getAnimeDetailKvKey(201),
      getAnimeDetailKvKey('blue-lock'),
    ]) {
      assert.equal(
        mockKv.store.has(key),
        false,
        `${label} must clear KV key ${key}`
      );
    }
  };

  // 1. POST /api/admin/diagnostics/sync-ratings
  await warmAllPublicKeys();
  const syncRes = await onRequest({
    request: new Request('https://anidub.in/api/admin/diagnostics/sync-ratings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        updates: [{ id: 201, rating: 8.9 }],
      }),
    }),
    env,
  });
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.headers.get('X-Cache-Invalidated'), 'true');
  assertAllPublicKeysCleared('POST /api/admin/diagnostics/sync-ratings');

  // 2. DELETE /api/admin/cast/:castId (resolves anime_id -> clears anime:201 and anime:blue-lock)
  await warmAllPublicKeys();
  const castDelRes = await onRequest({
    request: new Request(`https://anidub.in/api/admin/cast/${castId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  });
  assert.equal(castDelRes.status, 200);
  assert.equal(castDelRes.headers.get('X-Cache-Invalidated'), 'true');
  assertAllPublicKeysCleared('DELETE /api/admin/cast/:castId');

  // 3. PATCH /api/admin/reviews/:id (resolves anime_id -> clears anime:201 and anime:blue-lock)
  await warmAllPublicKeys();
  const revPatchRes = await onRequest({
    request: new Request(`https://anidub.in/api/admin/reviews/${reviewId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ is_spoiler: true }),
    }),
    env,
  });
  assert.equal(revPatchRes.status, 200);
  assert.equal(revPatchRes.headers.get('X-Cache-Invalidated'), 'true');
  assertAllPublicKeysCleared('PATCH /api/admin/reviews/:id');

  // 4. PATCH & DELETE /api/admin/dub-reviews/:id
  await warmAllPublicKeys();
  const dubRevPatchRes = await onRequest({
    request: new Request(`https://anidub.in/api/admin/dub-reviews/${dubReviewId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ status: 'hidden' }),
    }),
    env,
  });
  assert.equal(dubRevPatchRes.status, 200);
  assert.equal(dubRevPatchRes.headers.get('X-Cache-Invalidated'), 'true');
  assertAllPublicKeysCleared('PATCH /api/admin/dub-reviews/:id');

  await warmAllPublicKeys();
  const dubRevDelRes = await onRequest({
    request: new Request(`https://anidub.in/api/admin/dub-reviews/${dubReviewId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  });
  assert.equal(dubRevDelRes.status, 200);
  assert.equal(dubRevDelRes.headers.get('X-Cache-Invalidated'), 'true');
  assertAllPublicKeysCleared('DELETE /api/admin/dub-reviews/:id');

  // 5. Non-mutating Admin POSTs (e.g. /api/admin/import-csv/dry-run) must NOT delete KV keys
  await warmAllPublicKeys();
  mockKv.clearOps();
  const dryRunRes = await onRequest({
    request: new Request('https://anidub.in/api/admin/import-csv/dry-run', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ rows: [{ title: 'Dry Run Test', languages: 'Hindi' }] }),
    }),
    env,
  });
  assert.equal(dryRunRes.status, 200);
  assert.equal(dryRunRes.headers.get('X-Cache-Invalidated'), null);
  assert.equal(
    mockKv.ops.filter((o) => o.op === 'delete').length,
    0,
    'Non-mutating admin dry-run POST must not delete KV keys'
  );
  assert.ok(mockKv.store.has(KV_KEY_CATALOG));

  // 6. Bulk invalidation > 25 anime resolves paired slugs beyond the old 25-item slice
  const bulkIds: number[] = [];
  for (let i = 1; i <= 30; i++) {
    const bulkId = 500 + i;
    const bulkSlug = `bulk-anime-${i}`;
    db.prepare(
      `INSERT INTO anime (
        id, title, slug, synopsis, cover_image, banner_image, rating, popularity,
        episodes_count, status, airing_status, year, genres, languages, platform, type, is_published
      ) VALUES (?, ?, ?, ?, ?, ?, 8.0, 100, 12, 'Completed', 'Completed', 2024, 'Action', 'Hindi', 'Crunchyroll', 'TV Series', 1)`
    ).run(
      bulkId,
      `Bulk Anime ${i}`,
      bulkSlug,
      `Bulk synopsis ${i}`,
      `https://example.com/${bulkSlug}.jpg`,
      `https://example.com/${bulkSlug}-banner.jpg`
    );
    bulkIds.push(bulkId);
    await mockKv.kv.put(getAnimeDetailKvKey(bulkId), JSON.stringify({ id: bulkId }));
    await mockKv.kv.put(getAnimeDetailKvKey(bulkSlug), JSON.stringify({ id: bulkId }));
  }
  const bulkInvalidated = await invalidateAnimeKvCache(env, { animeIds: bulkIds });
  assert.equal(bulkInvalidated, true);
  assert.equal(
    mockKv.store.has(getAnimeDetailKvKey('bulk-anime-30')),
    false,
    '30th anime paired slug must be cleared without 25-item truncation'
  );
});
