import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { onRequest as animeRouteOnRequest } from '../functions/anime/[id]';
import { onRequest as middlewareOnRequest } from '../functions/_middleware';
import type { D1SeoDbLike } from '../src/utils/seoMeta';

const ROOT = process.cwd();
const read = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function createMockEdgeCache() {
  const store = new Map<string, Response>();
  return {
    store,
    cache: {
      async match(req: Request | string): Promise<Response | undefined> {
        const key = typeof req === 'string' ? req : req.url;
        const hit = store.get(key);
        return hit ? hit.clone() : undefined;
      },
      async put(req: Request | string, res: Response): Promise<void> {
        const key = typeof req === 'string' ? req : req.url;
        store.set(key, res.clone());
      },
      async delete(req: Request | string): Promise<boolean> {
        const key = typeof req === 'string' ? req : req.url;
        return store.delete(key);
      },
    } as unknown as Cache,
  };
}

function createMockAnimeDb(onQuery: () => void): D1SeoDbLike {
  const sampleAnime = {
    id: 42,
    slug: 'naruto',
    title: 'Naruto',
    synopsis: 'A young ninja seeks recognition.',
    poster_url: 'https://anidub.in/posters/naruto.webp',
    languages: 'Hindi,Tamil,Telugu',
    type: 'TV Series',
    year: 2002,
    studio: 'Studio Pierrot',
    platform: 'Sony LIV',
    episodes_count: 220,
    status: 'Completed',
    is_published: 1,
    moderation_status: 'approved',
  };

  return {
    prepare(sql: string) {
      const upper = sql.toUpperCase();
      return {
        bind(..._args: unknown[]) {
          return {
            async first<T = Record<string, unknown>>(): Promise<T | null> {
              if (upper.includes('FROM ANIME')) {
                onQuery();
                return (_args.some((v) => String(v).toLowerCase().includes('naruto') || String(v) === '42')
                  ? sampleAnime
                  : null) as T | null;
              }
              return null;
            },
            async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
              return { results: [] };
            },
          };
        },
        async first<T = Record<string, unknown>>(): Promise<T | null> {
          if (upper.includes('PRAGMA TABLE_INFO')) {
            return null;
          }
          return null;
        },
        async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
          if (upper.includes('PRAGMA TABLE_INFO')) {
            return {
              results: [
                { name: 'id' },
                { name: 'slug' },
                { name: 'is_published' },
                { name: 'moderation_status' },
              ] as T[],
            };
          }
          return { results: [] };
        },
      };
    },
  };
}

const BASE_HTML = `<!doctype html>
<html lang="en">
<head>
  <title>AniDub India</title>
  <meta name="description" content="Default" />
</head>
<body><div id="root"></div></body>
</html>`;

test('LCP-1: Only first 4 above-the-fold posters are prioritized across grids, and SeoDubHubView paginates', () => {
  const animeCard = read('src/components/AnimeCard.tsx');
  assert.match(animeCard, /ABOVE_THE_FOLD_PRIORITY_COUNT\s*=\s*4\b/);

  for (const rel of [
    'src/components/CatalogView.tsx',
    'src/components/SeoDubHubView.tsx',
    'src/components/LanguageLandingView.tsx',
    'src/components/SharedListView.tsx',
    'src/components/VirtualizedAnimeGrid.tsx',
  ]) {
    const src = read(rel);
    assert.equal(
      /priority=\{(?:idx|index|cardIndex)\s*<\s*8\}/.test(src),
      false,
      `${rel} must not eagerly prioritize 8 cards`
    );
    assert.match(
      src,
      /priority=\{(?:idx|index|cardIndex)\s*<\s*4\}/,
      `${rel} must prioritize only the first 4 cards`
    );
  }

  const dubHub = read('src/components/SeoDubHubView.tsx');
  assert.match(dubHub, /visibleCount/);
  assert.match(dubHub, /matchingAnime\.slice\(0,\s*visibleCount\)/);
  assert.match(dubHub, /dub-hub-load-more-btn/);
});

test('Perf-2: CatalogView deduplicates cold-load /api/anime fetches and Clerk defers for guests', () => {
  const catalog = read('src/components/CatalogView.tsx');
  assert.match(catalog, /inFlightResetSignatureRef/);

  const clerk = read('src/lib/clerk.tsx');
  assert.match(clerk, /export function hasClerkSessionHint\(\)/);
  assert.match(clerk, /export function requestClerkLoad\(/);
  assert.match(clerk, /requestIdleCallback/);
  assert.match(clerk, /CLERK_LOAD_TIMEOUT_MS\s*=\s*8000/);
  assert.match(clerk, /handleUnhandledRejection/);
  assert.match(clerk, /handleWindowError/);
});

test('EdgeCache-1: functions/anime/[id].ts caches valid 200 SSR HTML in caches.default and skips 404/bypassed requests', async () => {
  const origCaches = (globalThis as { caches?: unknown }).caches;
  const mock = createMockEdgeCache();
  (globalThis as { caches?: unknown }).caches = { default: mock.cache };

  try {
    let dbQueries = 0;
    const db = createMockAnimeDb(() => {
      dbQueries += 1;
    });
    const kv = {
      async get() {
        return '7';
      },
      async put() {},
    };
    const makeBaseHtml = async () =>
      new Response(BASE_HTML, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Set-Cookie': 'session=should_be_stripped',
        },
      });

    // 1st request -> MISS, populates caches.default, strips Set-Cookie, sets s-maxage=3600
    const res1 = await animeRouteOnRequest({
      request: new Request('https://anidub.in/anime/naruto'),
      env: { DB: db, ANIDUB_CACHE: kv },
      params: { id: 'naruto' },
      next: makeBaseHtml,
    });
    assert.equal(res1.status, 200);
    assert.equal(res1.headers.get('X-AniDub-Edge-HTML'), 'MISS');
    assert.equal(res1.headers.get('Set-Cookie'), null);
    assert.match(res1.headers.get('Cache-Control') || '', /s-maxage=3600/);
    const queriesAfterFirst = dbQueries;
    assert.ok(queriesAfterFirst >= 1, 'Expected initial D1 lookup for /anime/naruto');

    // 2nd request (including trailing slash) -> HIT, zero additional D1 queries
    const res2 = await animeRouteOnRequest({
      request: new Request('https://anidub.in/anime/naruto/'),
      env: { DB: db, ANIDUB_CACHE: kv },
      params: { id: 'naruto' },
      next: makeBaseHtml,
    });
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get('X-AniDub-Edge-HTML'), 'HIT');
    assert.equal(dbQueries, queriesAfterFirst, 'Cache HIT must not hit D1 again');

    // Authenticated request bypasses cache
    const resAuth = await animeRouteOnRequest({
      request: new Request('https://anidub.in/anime/naruto', {
        headers: { Authorization: 'Bearer test-token' },
      }),
      env: { DB: db, ANIDUB_CACHE: kv },
      params: { id: 'naruto' },
      next: makeBaseHtml,
    });
    assert.notEqual(resAuth.headers.get('X-AniDub-Edge-HTML'), 'HIT');

    // ?fresh=1 bypasses cache
    const resFresh = await animeRouteOnRequest({
      request: new Request('https://anidub.in/anime/naruto?fresh=1'),
      env: { DB: db, ANIDUB_CACHE: kv },
      params: { id: 'naruto' },
      next: makeBaseHtml,
    });
    assert.notEqual(resFresh.headers.get('X-AniDub-Edge-HTML'), 'HIT');

    // 404 anime slug must never be cached
    const cacheSizeBefore404 = mock.store.size;
    const res404 = await animeRouteOnRequest({
      request: new Request('https://anidub.in/anime/definitely-missing-slug'),
      env: { DB: db, ANIDUB_CACHE: kv },
      params: { id: 'definitely-missing-slug' },
      next: makeBaseHtml,
    });
    assert.equal(res404.status, 404);
    assert.equal(mock.store.size, cacheSizeBefore404);
  } finally {
    (globalThis as { caches?: unknown }).caches = origCaches;
  }
});

test('EdgeCache-2: functions/_middleware.ts caches downstream X-AniDub-Seo=1 /anime/:slug responses', async () => {
  const origCaches = (globalThis as { caches?: unknown }).caches;
  const mock = createMockEdgeCache();
  (globalThis as { caches?: unknown }).caches = { default: mock.cache };

  try {
    let nextCalls = 0;
    const next = async () => {
      nextCalls += 1;
      return new Response(BASE_HTML, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'X-AniDub-Seo': '1',
          'Set-Cookie': 'tracking=drop-me',
        },
      });
    };

    const kv = {
      async get() {
        return '3';
      },
    };

    const r1 = await middlewareOnRequest({
      request: new Request('https://anidub.in/anime/solo-leveling'),
      env: { ANIDUB_CACHE: kv },
      next,
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('X-AniDub-Edge-HTML'), 'MISS');
    assert.equal(r1.headers.get('Set-Cookie'), null);
    assert.match(r1.headers.get('Cache-Control') || '', /s-maxage=3600/);
    assert.equal(nextCalls, 1);

    const r2 = await middlewareOnRequest({
      request: new Request('https://anidub.in/anime/solo-leveling/'),
      env: { ANIDUB_CACHE: kv },
      next,
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get('X-AniDub-Edge-HTML'), 'HIT');
    assert.equal(nextCalls, 1, 'Second request must serve directly from caches.default');
  } finally {
    (globalThis as { caches?: unknown }).caches = origCaches;
  }
});

test('A11y & Nav: >=44px touch targets and OTT/language hub Explore nav highlight', () => {
  const voiceBar = read('src/components/VoiceSearchBar.tsx');
  assert.equal(voiceBar.includes('min-w-[40px]'), false);
  assert.equal(voiceBar.includes('min-h-[40px]'), false);
  assert.ok(voiceBar.includes('min-w-[44px] min-h-[44px]'));

  const pwaBtn = read('src/components/PWAInstallButton.tsx');
  assert.equal(pwaBtn.includes('min-h-[38px]'), false);
  assert.ok(pwaBtn.includes('min-h-[44px]'));
  assert.equal(pwaBtn.includes('w-8 h-8'), false);

  const pwaBanner = read('src/components/PwaInstallBanner.tsx');
  assert.ok(pwaBanner.includes('min-h-[44px] min-w-[44px]'));

  const navbar = read('src/components/Navbar.tsx');
  assert.match(navbar, /isHubPath/);
  assert.match(navbar, /isHubRouteActive/);
  assert.match(navbar, /isExploreActive\s*=\s*\n?\s*isHubRouteActive/);

  const app = read('src/App.tsx');
  assert.match(app, /if \(parseDubHubPath\(p\)\) return 'dubhub';/);
  assert.match(app, /if \(parseLanguageFromPath\(p\)\) return 'language';/);
});
