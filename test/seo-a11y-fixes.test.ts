import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { onRequest as onRobotsRequest } from '../functions/robots.txt.ts';
import {
  isKnownSpaRoute,
  onRequest as onPagesMiddlewareRequest,
} from '../functions/_middleware.ts';
import {
  applySeoMetaWithHtmlRewriter,
  buildAnimeSeoMeta,
  buildNotFoundSeoMeta,
} from '../src/utils/seoMeta';
import { buildDubHubSeoMeta, parseDubHubPath } from '../src/utils/dubHubs';

const SAMPLE_HTML = `<!doctype html>
<html lang="en">
<head>
  <title>AniDub India</title>
  <meta name="description" content="Default desc" />
  <link rel="canonical" href="https://anidub.in/" />
  <meta property="og:title" content="Default" />
  <meta property="og:description" content="Default desc" />
  <meta property="og:image" content="https://anidub.in/social-banner.png" />
  <meta property="og:url" content="https://anidub.in/" />
  <meta property="og:type" content="website" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="Default" />
  <meta name="twitter:description" content="Default desc" />
  <meta name="twitter:image" content="https://anidub.in/social-banner.png" />
  <script type="application/ld+json">{"@type":"WebSite"}</script>
</head>
<body><div id="root"></div></body>
</html>`;

test('robots.txt removes dead /api/catalog rule and preserves onRequest export', async () => {
  const res = await onRobotsRequest({
    request: new Request('https://anidub.in/robots.txt', { method: 'GET' }),
  });
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.ok(!body.includes('/api/catalog'), 'robots.txt must not reference dead /api/catalog');
  assert.ok(body.includes('Allow: /api/anime'));
  assert.ok(body.includes('Allow: /api/schedule'));

  const headRes = await onRobotsRequest({
    request: new Request('https://anidub.in/robots.txt', { method: 'HEAD' }),
  });
  assert.equal(headRes.status, 200);
});

test('Unknown catch-all route returns HTTP 404 with noindex, nofollow, no canonical, and no-store', async () => {
  assert.equal(isKnownSpaRoute('/random-broken-path'), false);
  assert.equal(isKnownSpaRoute('/explore'), true);
  assert.equal(isKnownSpaRoute('/tamil-dubbed-anime'), false); // handled by dubhub/language parser
  assert.equal(isKnownSpaRoute('/u/someuser'), true);

  const res = await onPagesMiddlewareRequest({
    request: new Request('https://anidub.in/random-broken-path'),
    env: {},
    next: async () =>
      new Response(SAMPLE_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      }),
  });
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  const html = await res.text();
  assert.ok(html.includes('<meta name="robots" content="noindex, nofollow" />'));
  assert.ok(!html.includes('rel="canonical"'), '404 page must omit canonical link');
});

test('Missing /anime/:slug lookup against D1 returns HTTP 404 with noindex and no-store', async () => {
  const emptyDb = {
    prepare: () => ({
      all: async () => ({ results: [{ name: 'is_published' }] }),
      bind: () => ({
        first: async () => null,
      }),
    }),
  };

  const res = await onPagesMiddlewareRequest({
    request: new Request('https://anidub.in/anime/does-not-exist-99999'),
    env: { DB: emptyDb },
    next: async () =>
      new Response(SAMPLE_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      }),
  });
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  const html = await res.text();
  assert.ok(html.includes('noindex, nofollow'));
  assert.ok(!html.includes('rel="canonical"'));
});

test('Valid anime SSR sets s-maxage=3600, marks all 3 JSON-LD blocks data-ssr-jsonld, and trims meta description <=155 chars at word boundary', async () => {
  const meta = buildAnimeSeoMeta(
    {
      id: 42,
      slug: 'solo-leveling-season-2-arise-from-the-shadow',
      title: 'Solo Leveling Season 2: Arise from the Shadow',
      year: 2025,
      languages: 'Tamil, Hindi, Telugu, Malayalam, Kannada',
      platform: 'Crunchyroll',
      platforms_data: JSON.stringify([{ name: 'Crunchyroll' }, { name: 'JioHotstar' }]),
      rating: 8.9,
      episodes_count: 13,
      type: 'TV Series',
    },
    'https://anidub.in'
  );
  assert.ok(meta.description.length <= 155, `meta description too long: ${meta.description.length}`);
  assert.ok(!/\bepi\.\.\.$/.test(meta.description), 'must not truncate mid-word at ...epi...');
  assert.ok(!meta.description.includes(' ...'), 'must not leave stray space before ellipsis');

  const res = applySeoMetaWithHtmlRewriter(
    new Response(SAMPLE_HTML, {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=UTF-8' },
    }),
    meta
  );
  assert.equal(res.status, 200);
  assert.ok((res.headers.get('Cache-Control') || '').includes('s-maxage=3600'));
  const html = await res.text();
  const ssrScripts = html.match(/<script\b[^>]*type="application\/ld\+json"[^>]*data-ssr-jsonld="true"[^>]*>/g) || [];
  assert.equal(ssrScripts.length, 3, 'valid anime SSR must emit exactly 3 data-ssr-jsonld scripts');
});

test('Hub SEO title uses dynamic current year', () => {
  const hub = parseDubHubPath('/tamil-dubbed-anime');
  assert.ok(hub);
  const meta = buildDubHubSeoMeta(hub, 'https://anidub.in');
  assert.ok(meta.title.includes(`(${new Date().getFullYear()})`));
});

test('buildNotFoundSeoMeta produces clean 404 metadata', () => {
  const nf = buildNotFoundSeoMeta('https://anidub.in', '/nope');
  assert.equal(nf.status, 404);
  assert.equal(nf.robots, 'noindex, nofollow');
  assert.equal(nf.omitCanonical, true);
  assert.equal(nf.alternates?.length, 0);
});

test('chatExclusiveRoutes anime SELECT queries use schema.sql columns (no releaseYear or poster)', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'functions/api/community/chatExclusiveRoutes.ts'),
    'utf-8'
  );
  const sqlMatches = src.match(/SELECT[^`]+FROM anime/gi) || [];
  assert.ok(sqlMatches.length >= 4);
  for (const sql of sqlMatches) {
    assert.ok(!/\breleaseYear\b/.test(sql), `must not select nonexistent releaseYear: ${sql}`);
    assert.ok(!/\bposter\b/.test(sql), `must not select nonexistent poster: ${sql}`);
  }
});

test('manifest.webmanifest splits icon purposes into separate any and maskable entries', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'public/manifest.webmanifest'), 'utf-8')
  );
  assert.equal(manifest.icons.length, 8);
  assert.ok(manifest.icons.every((i: any) => i.purpose === 'any' || i.purpose === 'maskable'));
  assert.ok(!manifest.icons.some((i: any) => String(i.purpose).includes(' ')));
});
