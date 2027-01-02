import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  DEFAULT_STARTER_COLLECTIONS_CONFIG,
  STARTER_COLLECTIONS_SETTING_KEY,
  computeStarterCollectionsSummaryPayload,
  filterCatalogByStarterCollection,
  matchesStarterCollectionMeta,
  parseStarterCollectionsConfigJson,
  resolveServerStarterCollectionCounts,
  sanitizeStarterCollectionsConfig,
} from '../src/utils/starterCollections.ts';
import { handleAnimeRoutes } from '../src/server/routes/animeRoutes.ts';
import { handleAdminRoutes } from '../src/server/routes/adminRoutes.ts';
import {
  KV_KEY_CATALOG_INDEX,
  KV_KEY_CATALOG_QUERY_VERSION,
  KV_KEY_CATALOG_SUMMARY,
} from '../src/server/utils/kvCache.ts';
import type { CloudflareEnv, KVNamespace, KVNamespacePutOptions, RouteContext } from '../src/server/routes/shared.ts';

function read(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeSignedAdminJwt(email: string) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA' })
  ).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'user_admin_starter_col',
      sid: 'sess_admin_starter_col',
      azp: 'https://anidub.in',
      email,
      email_verified: true,
      public_metadata: { role: 'admin' },
      iat: nowSec - 10,
      nbf: nowSec - 10,
      exp: nowSec + 3600,
    })
  ).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const sig = crypto
    .createSign('RSA-SHA256')
    .update(signingInput)
    .end()
    .sign(privateKey)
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
  let readQueries = 0;
  return {
    getReadCount: () => readQueries,
    resetReadCount: () => {
      readQueries = 0;
    },
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...params: unknown[]) {
          bound = params;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          if (/^\s*SELECT/i.test(sql)) readQueries += 1;
          const row = db.prepare(sql).get(...(bound as any[]));
          return (row as T | undefined) ?? null;
        },
        async all<T = Record<string, unknown>>() {
          if (/^\s*SELECT/i.test(sql)) readQueries += 1;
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

function createRouteContext(urlStr: string, method: string, env: CloudflareEnv, options?: { body?: unknown; headers?: Record<string, string> }): RouteContext {
  const url = new URL(urlStr);
  const request = new Request(urlStr, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  return {
    request,
    env,
    url,
    path: url.pathname,
    method,
    jsonResponse: (data: unknown, status = 200, _req?: Request, extraHeaders?: Record<string, string>) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {
          'Content-Type': 'application/json',
          ...(extraHeaders || {}),
        },
      }),
  };
}

test('Starter Collections config sanitizer falls back safely and enforces bounds', () => {
  const fallback = parseStarterCollectionsConfigJson('{not valid json');
  assert.equal(fallback.enabled, true);
  assert.equal(fallback.collections.length, DEFAULT_STARTER_COLLECTIONS_CONFIG.collections.length);

  const sanitized = sanitizeStarterCollectionsConfig({
    enabled: false,
    collections: [
      {
        id: 'Tamil Action!!',
        label: 'Tamil Action Hits',
        icon: '🔥',
        accentClass: 'not-a-color',
        mode: 'slugs',
        enabled: true,
        slugs: ['Jujutsu-Kaisen', 'jujutsu-kaisen', '  dan da dan  '],
      },
      {
        id: 'Tamil Action!!',
        label: 'Duplicate ID Test',
        mode: 'rule',
        rule: { free: 'free-all', completed: true, minEpisodes: 20, maxEpisodes: 12, language: 'Tamil' },
      },
      { label: '' }, // invalid empty label dropped
    ],
  });

  assert.equal(sanitized.enabled, false);
  assert.equal(sanitized.collections.length, 2);
  assert.equal(sanitized.collections[0].id, 'tamil-action');
  assert.equal(sanitized.collections[0].accentClass, 'violet');
  assert.deepEqual(sanitized.collections[0].slugs, ['jujutsu-kaisen', 'dan-da-dan']);
  assert.equal(sanitized.collections[1].id, 'tamil-action-2');
  assert.equal(sanitized.collections[1].rule?.minEpisodes, 12);
  assert.equal(sanitized.collections[1].rule?.maxEpisodes, 12);
});

test('Manual slug collections preserve Admin order and rule collections filter accurately', () => {
  const catalog = [
    { id: 1, slug: 'naruto', title: 'Naruto', languages: 'Hindi, Tamil', genres: 'Action', status: 'Completed', episodes_count: 220, rating: 8.4, platform: 'Crunchyroll' },
    { id: 2, slug: 'spy-x-family', title: 'Spy x Family', languages: 'Hindi, Tamil, Telugu', genres: 'Comedy, Family', status: 'Completed', episodes_count: 12, rating: 8.7, platform: 'Muse India' },
    { id: 3, slug: 'solo-leveling', title: 'Solo Leveling', languages: 'Hindi, Telugu', genres: 'Action, Fantasy', status: 'Airing', episodes_count: 12, rating: 8.5, platform: 'Crunchyroll' },
    { id: 4, slug: 'dark-horror', title: 'Dark Horror', languages: 'Hindi', genres: 'Horror, Gore', status: 'Completed', episodes_count: 12, rating: 7.2, platform: 'Netflix' },
    { id: 5, slug: 'mx-free-show', title: 'MX Free Show', languages: 'Hindi', genres: 'Comedy', status: 'Completed', episodes_count: 24, rating: 7.9, platform: 'MX Player' },
  ];

  const manualCol = {
    id: 'editors-picks',
    label: "Editor's Picks",
    shortLabel: "Editor's",
    description: 'Hand-picked order',
    accentClass: 'amber' as const,
    icon: '🏆',
    enabled: true,
    mode: 'slugs' as const,
    slugs: ['solo-leveling', 'naruto'],
  };

  // Manual order preserved (solo-leveling first even though naruto has id 1)
  const ordered = filterCatalogByStarterCollection(catalog, 'editors-picks', 'All', [manualCol]);
  assert.deepEqual(
    ordered.map((a) => a.slug),
    ['solo-leveling', 'naruto']
  );

  // Scoped by preferred language
  const tamilOnly = filterCatalogByStarterCollection(catalog, 'editors-picks', 'Tamil', [manualCol]);
  assert.deepEqual(
    tamilOnly.map((a) => a.slug),
    ['naruto']
  );

  // free-all matches Muse India + MX Player
  const freeAllCol = {
    id: 'free-all',
    label: 'All Free',
    shortLabel: 'Free',
    description: '',
    accentClass: 'emerald' as const,
    icon: '▶️',
    enabled: true,
    mode: 'rule' as const,
    rule: { free: 'free-all' as const },
  };
  assert.equal(matchesStarterCollectionMeta(catalog[1], freeAllCol), true);
  assert.equal(matchesStarterCollectionMeta(catalog[4], freeAllCol), true);
  assert.equal(matchesStarterCollectionMeta(catalog[0], freeAllCol), false);

  // Full summary payload computes counts for ALL + every language
  const summary = computeStarterCollectionsSummaryPayload(catalog, {
    enabled: true,
    collections: [manualCol, freeAllCol],
  });
  assert.deepEqual(summary.counts, { 'editors-picks': 2, 'free-all': 2 });
  assert.deepEqual(resolveServerStarterCollectionCounts(summary, 'Tamil'), {
    'editors-picks': 1,
    'free-all': 1,
  });
  assert.deepEqual(resolveServerStarterCollectionCounts(summary, 'Kannada'), {});
});

test('Admin Starter Collections API stores in existing app_settings, enforces auth, invalidates existing KV keys, and serves warm summary with 0 D1 reads', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE anime (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT,
      title TEXT,
      cover_image TEXT,
      genres TEXT,
      languages TEXT,
      status TEXT,
      airing_status TEXT,
      rating REAL,
      type TEXT,
      year INTEGER,
      platform TEXT,
      platforms_data TEXT,
      popularity INTEGER,
      upvotes INTEGER,
      episodes_count INTEGER,
      moderation_status TEXT
    );
    CREATE TABLE app_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL,
      updated_by TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE admin_activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_email TEXT,
      action_type TEXT,
      entity_type TEXT,
      entity_id TEXT,
      summary TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // Insert 30 titles (more than a 12-item Explore page) to prove full-catalog counts work
  const insertStmt = sqlite.prepare(`
    INSERT INTO anime (slug, title, genres, languages, status, airing_status, rating, type, platform, popularity, upvotes, episodes_count, moderation_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published')
  `);
  for (let i = 1; i <= 30; i += 1) {
    const isMuse = i <= 18;
    const isTelugu = i % 3 === 0;
    insertStmt.run(
      `anime-${i}`,
      `Anime ${i}`,
      i % 2 === 0 ? 'Action, Shonen' : 'Comedy, Slice of Life',
      isTelugu ? 'Hindi, Tamil, Telugu' : 'Hindi, Tamil',
      'Completed',
      'Completed',
      8.2,
      'TV Series',
      isMuse ? 'Muse India' : 'Crunchyroll',
      100 - i,
      10,
      i <= 15 ? 12 : 24
    );
  }

  const d1 = createSqliteD1(sqlite);
  const { kv, store, ops } = createMockKv();
  const { token, publicPem } = makeSignedAdminJwt('admin@anidub.in');
  const env: CloudflareEnv = {
    DB: d1 as any,
    ANIDUB_CACHE: kv,
    CLERK_JWT_KEY: publicPem,
    ADMIN_EMAILS: 'admin@anidub.in',
  };

  // 1. Unauthenticated access blocked (401)
  const unauthGet = await handleAdminRoutes(
    createRouteContext('https://anidub.in/api/admin/starter-collections', 'GET', env)
  );
  assert.equal(unauthGet?.status, 401);

  const unauthPut = await handleAdminRoutes(
    createRouteContext('https://anidub.in/api/admin/starter-collections', 'PUT', env, {
      body: { enabled: false, collections: [] },
    })
  );
  assert.equal(unauthPut?.status, 401);

  // 2. Public /api/anime/summary returns default config + FULL 30-title counts (NOT 12)
  const summaryMissRes = await handleAnimeRoutes(
    createRouteContext('https://anidub.in/api/anime/summary', 'GET', env)
  );
  assert.equal(summaryMissRes?.status, 200);
  assert.equal(summaryMissRes?.headers.get('X-Cache'), 'MISS');
  const summaryMissJson = (await summaryMissRes!.json()) as any;
  assert.equal(summaryMissJson.summary.starterCollections.config.enabled, true);
  assert.equal(summaryMissJson.summary.starterCollections.counts['free-youtube'], 18);
  assert.equal(summaryMissJson.summary.starterCollections.counts['weekend-binge'], 15);

  // 3. Subsequent /api/anime/summary serves from warm KV with ZERO D1 reads!
  d1.resetReadCount();
  const summaryHitRes = await handleAnimeRoutes(
    createRouteContext('https://anidub.in/api/anime/summary', 'GET', env)
  );
  assert.equal(summaryHitRes?.status, 200);
  assert.equal(summaryHitRes?.headers.get('X-Cache'), 'HIT');
  assert.equal(d1.getReadCount(), 0, 'Warm summary KV hit must execute zero D1 reads');

  // 4. Authenticated Admin PUT saves custom config into existing app_settings & invalidates existing KV keys
  // Seed index key to verify it is purged too
  await kv.put(KV_KEY_CATALOG_INDEX, JSON.stringify({ data: [] }));
  ops.length = 0;

  const customConfig = {
    enabled: true,
    collections: [
      {
        id: 'telugu-muse',
        label: 'Telugu Free Gems',
        icon: '💎',
        accentClass: 'sky',
        enabled: true,
        mode: 'rule',
        rule: { free: 'youtube', language: 'Telugu' },
      },
      {
        id: 'zero-match-col',
        label: 'Empty Picks',
        icon: '🧪',
        accentClass: 'rose',
        enabled: true,
        mode: 'slugs',
        slugs: ['does-not-exist-slug'],
      },
      {
        id: 'admin-picks',
        label: 'Admin Top 2',
        icon: '🏆',
        accentClass: 'amber',
        enabled: true,
        mode: 'slugs',
        slugs: ['anime-20', 'anime-5'],
      },
    ],
  };

  const putRes = await handleAdminRoutes(
    createRouteContext('https://anidub.in/api/admin/starter-collections', 'PUT', env, {
      body: { config: customConfig },
      headers: { Authorization: `Bearer ${token}` },
    })
  );
  assert.equal(putRes?.status, 200);
  const putJson = (await putRes!.json()) as any;
  assert.equal(putJson.success, true);
  assert.equal(putJson.cacheInvalidated, true);
  assert.equal(putJson.starterCollections.counts['telugu-muse'], 6);
  assert.equal(putJson.starterCollections.counts['zero-match-col'], 0);
  assert.equal(putJson.starterCollections.counts['admin-picks'], 2);

  // Confirm stored in existing app_settings table
  const savedRow = sqlite
    .prepare('SELECT setting_value FROM app_settings WHERE setting_key = ?')
    .get(STARTER_COLLECTIONS_SETTING_KEY) as { setting_value: string } | undefined;
  assert.ok(savedRow?.setting_value, 'Config must persist in app_settings');

  // Confirm NO new KV cache key was created (only existing query version + deleted catalog variants)
  assert.equal(store.has(KV_KEY_CATALOG_SUMMARY), false, 'cache:catalog:summary must be invalidated');
  assert.equal(store.has(KV_KEY_CATALOG_INDEX), false, 'cache:catalog:index must be invalidated');
  const putKeys = Array.from(new Set(ops.filter((o) => o.op === 'put').map((o) => o.key)));
  assert.deepEqual(putKeys, [KV_KEY_CATALOG_QUERY_VERSION]);

  // 5. Public summary now returns the updated Admin config & counts
  const refreshedSummaryRes = await handleAnimeRoutes(
    createRouteContext('https://anidub.in/api/anime/summary', 'GET', env)
  );
  const refreshedSummaryJson = (await refreshedSummaryRes!.json()) as any;
  assert.equal(refreshedSummaryJson.summary.starterCollections.config.collections.length, 3);
  assert.equal(refreshedSummaryJson.summary.starterCollections.counts['telugu-muse'], 6);
  assert.equal(refreshedSummaryJson.summary.starterCollections.counts['admin-picks'], 2);
});

test('StarterCollectionsStrip & AdminDashboard wiring hides 0-match pills, avoids paginated slices, and connects master toggle', () => {
  const stripSrc = read('src/components/StarterCollectionsStrip.tsx');
  const catalogSrc = read('src/components/CatalogView.tsx');
  const adminSrc = read('src/components/AdminDashboard.tsx');
  const adminTabSrc = read('src/components/admin/AdminStarterCollectionsTab.tsx');

  assert.ok(stripSrc.includes('if (effectiveConfig.enabled === false) return null;'));
  assert.ok(stripSrc.includes('return count > 0 || activeCollection === col.id;'));
  assert.ok(catalogSrc.includes('catalogAnimePool={hasFullCatalogIndex ? fullCatalogIndex : []}'));
  assert.ok(catalogSrc.includes('resolveServerStarterCollectionCounts(scPayload, selectedLanguage)'));
  assert.ok(catalogSrc.includes("window.addEventListener('anidub:starter-collections-updated'"));
  assert.ok(adminSrc.includes('AdminStarterCollectionsTab'));
  assert.ok(adminTabSrc.includes('data-testid="starter-collections-master-toggle"'));
  assert.ok(adminTabSrc.includes('Show Starter Collections on Explore'));
});
