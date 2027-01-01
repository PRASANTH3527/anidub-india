import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applySeoMetaWithHtmlRewriter,
  buildAnimeExploreMoreLinks,
  buildAnimeFaqEntries,
  buildAnimeFaqJsonLd,
  buildAnimeSeoMeta,
  buildAnimeSharePayload,
  buildDefaultSiteJsonLd,
  buildDynamicSitemapXml,
  buildLanguageSeoMeta,
  escapeHtmlMeta,
  filterAnimeByLanguage,
  parseLanguageFromPath,
  type HTMLRewriterHandlerLike,
  type HTMLRewriterLike,
} from '../src/utils/seoMeta';
import { parseDubHubPath } from '../src/utils/dubHubs';
import { onRequest as onAnimePageRequest } from '../functions/anime/[id]';
import { onRequest as onLanguagePageRequest } from '../functions/dubbed-anime/[language]';
import { onRequest as onPagesMiddlewareRequest } from '../functions/_middleware';
import edgeWorker from '../src/edge-entry';

const SAMPLE_INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>ANIDUB INDIA | The Premier Destination for Anime Streaming & Dubbing in India</title>
    <meta name="description" content="Default description" />
    <link rel="canonical" href="https://anidub.in/" />
    <meta property="og:url" content="https://anidub.in/" />
    <meta property="og:title" content="ANIDUB INDIA | Anime Streaming & Dubbing" />
    <meta property="og:description" content="Default OG description" />
    <meta property="og:image" content="https://anidub.in/logo.png" />
    <meta property="og:type" content="website" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="ANIDUB INDIA | Anime Streaming & Dubbing" />
    <meta name="twitter:description" content="Default Twitter description" />
    <meta name="twitter:image" content="https://anidub.in/logo.png" />
    <script type="application/ld+json">{"@type":"WebSite"}</script>
  </head>
  <body><div id="root"></div></body>
</html>`;

/**
 * Lightweight deterministic HTMLRewriter test double simulating Cloudflare's HTMLRewriter API
 * for `title`, `meta[name|property="..."]`, and `link[rel="canonical"]`.
 */
class MockHTMLRewriter implements HTMLRewriterLike {
  private rules: Array<{ selector: string; handler: HTMLRewriterHandlerLike }> = [];

  on(selector: string, handler: HTMLRewriterHandlerLike): HTMLRewriterLike {
    this.rules.push({ selector, handler });
    return this;
  }

  transform(response: Response): Response {
    const rewritePromise = response.text().then((html) => {
      let output = html;

      for (const { selector, handler } of this.rules) {
        if (!handler.element) continue;

        if (selector === 'html') {
          output = output.replace(/<html\b[^>]*>/i, (tagHtml) => {
            let updatedTag = tagHtml;
            handler.element?.({
              setInnerContent() {},
              setAttribute(name: string, value: string) {
                const targetAttrRegex = new RegExp(`\\b${name}=["'][^"']*["']`, 'i');
                if (targetAttrRegex.test(updatedTag)) {
                  updatedTag = updatedTag.replace(targetAttrRegex, `${name}="${value}"`);
                } else {
                  updatedTag = updatedTag.replace(/>$/, ` ${name}="${value}">`);
                }
              },
            });
            return updatedTag;
          });
          continue;
        }

        if (selector === 'title') {
          output = output.replace(/<title>[\s\S]*?<\/title>/i, (full) => {
            let nextInner = '';
            handler.element?.({
              setInnerContent(content: string) {
                nextInner = content;
              },
              setAttribute() {},
            });
            return nextInner ? `<title>${nextInner}</title>` : full;
          });
          continue;
        }

        if (selector === 'head') {
          const appended: string[] = [];
          handler.element?.({
            setInnerContent() {},
            setAttribute() {},
            append(content: string) {
              appended.push(content);
            },
          });
          if (appended.length > 0) {
            output = output.replace(/<\/head>/i, `${appended.join('')}</head>`);
          }
          continue;
        }

        if (selector === 'script[type="application/ld+json"]') {
          output = output.replace(
            /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/i,
            (full) => {
              let nextInner = '';
              let removed = false;
              handler.element?.({
                setInnerContent(content: string) {
                  nextInner = content;
                },
                setAttribute() {},
                remove() {
                  removed = true;
                },
              });
              if (removed) return '';
              return nextInner
                ? `<script type="application/ld+json">${nextInner}</script>`
                : full;
            }
          );
          continue;
        }

        const attrMatch = selector.match(/^(meta|link)\[(name|property|rel)="([^"]+)"\]$/);
        if (attrMatch) {
          const [, tagName, attrKey, attrValue] = attrMatch;
          const escapedVal = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const tagRegex = new RegExp(
            `<${tagName}\\b[^>]*\\b${attrKey}=["']${escapedVal}["'][^>]*>`,
            'i'
          );

          output = output.replace(tagRegex, (tagHtml) => {
            let updatedTag = tagHtml;
            let removed = false;
            handler.element?.({
              setInnerContent() {},
              setAttribute(name: string, value: string) {
                const targetAttrRegex = new RegExp(`\\b${name}=["'][^"']*["']`, 'i');
                if (targetAttrRegex.test(updatedTag)) {
                  updatedTag = updatedTag.replace(targetAttrRegex, `${name}="${value}"`);
                } else {
                  updatedTag = updatedTag.replace(/\s*\/?>$/, ` ${name}="${value}" />`);
                }
              },
              remove() {
                removed = true;
              },
            });
            return removed ? '' : updatedTag;
          });
        }
      }

      return output;
    });

    const stream = new ReadableStream({
      async start(controller) {
        const rewritten = await rewritePromise;
        controller.enqueue(new TextEncoder().encode(rewritten));
        controller.close();
      },
    });

    return new Response(stream, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }
}

test('parseLanguageFromPath validates Indian regional language slugs and rejects invalid/excluded ones', () => {
  assert.deepEqual(parseLanguageFromPath('/dubbed-anime/hindi'), {
    slug: 'hindi',
    language: 'Hindi',
  });
  assert.deepEqual(parseLanguageFromPath('/dubbed-anime/Tamil/'), {
    slug: 'tamil',
    language: 'Tamil',
  });
  assert.deepEqual(parseLanguageFromPath('/dubbed-anime/telugu?sort=rating'), {
    slug: 'telugu',
    language: 'Telugu',
  });
  assert.deepEqual(parseLanguageFromPath('/dubbed-anime/malayalam'), {
    slug: 'malayalam',
    language: 'Malayalam',
  });
  assert.deepEqual(parseLanguageFromPath('/dubbed-anime/kannada'), {
    slug: 'kannada',
    language: 'Kannada',
  });

  // Excluded non-Indian languages & non-matching/unsafe paths
  assert.equal(parseLanguageFromPath('/dubbed-anime/japanese'), null);
  assert.equal(parseLanguageFromPath('/dubbed-anime/english'), null);
  assert.equal(parseLanguageFromPath('/dubbed-anime/%3Cscript%3E'), null);
  assert.equal(parseLanguageFromPath('/anime/solo-leveling'), null);
});

test('filterAnimeByLanguage handles comma, pipe, array, and short language code formats', () => {
  const catalog = [
    { id: 1, title: 'Solo Leveling', languages: 'Hindi, Tamil, Telugu' },
    { id: 2, title: 'Jujutsu Kaisen', languages: 'Hindi | Malayalam' },
    { id: 3, title: 'Naruto Shippuden', languages: ['TAM', 'KAN'] },
    { id: 4, title: 'Demon Slayer', languages: 'HIN,BEN' },
  ];

  assert.deepEqual(
    filterAnimeByLanguage(catalog, 'Hindi').map((a) => a.title),
    ['Solo Leveling', 'Jujutsu Kaisen', 'Demon Slayer']
  );
  assert.deepEqual(
    filterAnimeByLanguage(catalog, 'Tamil').map((a) => a.title),
    ['Solo Leveling', 'Naruto Shippuden']
  );
  assert.deepEqual(
    filterAnimeByLanguage(catalog, 'Kannada').map((a) => a.title),
    ['Naruto Shippuden']
  );
  assert.deepEqual(
    filterAnimeByLanguage(catalog, 'Bengali').map((a) => a.title),
    ['Demon Slayer']
  );
});

test('applySeoMetaWithHtmlRewriter injects anime and language tags into raw index.html', async () => {
  const baseRes = new Response(SAMPLE_INDEX_HTML, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=UTF-8' },
  });

  const animeMeta = buildAnimeSeoMeta(
    {
      id: 42,
      slug: 'solo-leveling',
      title: 'Solo Leveling',
      languages: 'Hindi, Tamil, Telugu',
      platform: 'Crunchyroll | JioHotstar',
      synopsis: 'Sung Jinwoo rises from the weakest hunter to the shadow monarch.',
      cover_image: 'https://cdn.anidub.in/posters/solo-leveling.jpg',
      type: 'TV Series',
    },
    'https://anidub.in'
  );

  const rewrittenAnime = applySeoMetaWithHtmlRewriter(
    baseRes,
    animeMeta,
    MockHTMLRewriter
  );
  const animeHtml = await rewrittenAnime.text();

  assert.ok(
    animeHtml.includes(
      '<title>Solo Leveling (Hindi, Tamil, Telugu Dub) — Where to Watch in India | AniDub India</title>'
    )
  );
  assert.ok(
    animeHtml.includes(
      'property="og:title" content="Solo Leveling (Hindi, Tamil, Telugu Dub) — Where to Watch in India | AniDub India"'
    )
  );
  assert.ok(animeHtml.includes('property="og:image" content="https://cdn.anidub.in/posters/solo-leveling.jpg"'));
  assert.ok(animeHtml.includes('<link rel="canonical" href="https://anidub.in/anime/solo-leveling" />'));
  assert.ok(
    animeHtml.includes(
      'Watch Solo Leveling officially dubbed in Hindi, Tamil, Telugu on Crunchyroll in India. Check verified season dub counts, watch order, and episode guide.'
    )
  );

  const langRes = new Response(SAMPLE_INDEX_HTML, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=UTF-8' },
  });
  const langMeta = buildLanguageSeoMeta('Tamil', 'https://anidub.in');
  const rewrittenLang = applySeoMetaWithHtmlRewriter(
    langRes,
    langMeta,
    MockHTMLRewriter
  );
  const langHtml = await rewrittenLang.text();

  assert.ok(langHtml.includes('<html lang="ta">'));
  assert.ok(
    langHtml.includes('<title>தமிழ் டப் அனிமே - Official Tamil Audio Anime in India | AniDub India</title>')
  );
  assert.ok(langHtml.includes('<link rel="canonical" href="https://anidub.in/dubbed-anime/tamil" />'));

  const mlMeta = buildLanguageSeoMeta('Malayalam', 'https://anidub.in');
  assert.equal(mlMeta.htmlLang, 'ml');
  assert.ok(mlMeta.title.includes('മലയാളം ഡബ്ബ് ആനിമേഷൻ'));

  const knMeta = buildLanguageSeoMeta('Kannada', 'https://anidub.in');
  assert.equal(knMeta.htmlLang, 'kn');
  assert.ok(knMeta.title.includes('ಕನ್ನಡ ಡಬ್ ಅನಿಮೆ'));
});

test('functions/anime/[id].ts injects published anime metadata from D1 and never leaks unpublished rows', async () => {
  const rows = [
    {
      id: 7,
      slug: 'jujutsu-kaisen',
      title: 'Jujutsu Kaisen',
      synopsis: 'Yuji Itadori enters a world of cursed spirits.',
      cover_image: 'https://cdn.anidub.in/posters/jjk.jpg',
      languages: 'Hindi, Tamil',
      platform: 'Crunchyroll',
      type: 'TV',
      is_published: 1,
      status: 'approved',
    },
    {
      id: 88,
      slug: 'unreleased-dub',
      title: 'Top Secret Pending Anime',
      synopsis: 'Should not appear in public HTML meta.',
      cover_image: 'https://cdn.anidub.in/posters/secret.jpg',
      languages: 'Hindi',
      type: 'TV',
      is_published: 0,
      status: 'pending',
    },
  ];

  const executedQueries: string[] = [];
  const mockDb = {
    prepare(sql: string) {
      executedQueries.push(sql);
      let args: unknown[] = [];
      return {
        bind(...values: unknown[]) {
          args = values;
          return this;
        },
        async first<T = Record<string, unknown>>() {
          const target = String(args[0] ?? '');
          const matched = rows.find(
            (r) =>
              (String(r.id) === target || r.slug === target) &&
              r.is_published === 1 &&
              r.status !== 'pending'
          );
          return (matched as T | undefined) ?? null;
        },
      };
    },
  };

  // 1. Published anime by slug -> dynamic tags injected
  const publishedRes = await onAnimePageRequest({
    request: new Request('https://anidub-india-a1y.pages.dev/anime/jujutsu-kaisen'),
    env: { DB: mockDb },
    params: { id: 'jujutsu-kaisen' },
    next: async () =>
      new Response(SAMPLE_INDEX_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      }),
    RewriterCtor: MockHTMLRewriter,
  });

  assert.equal(publishedRes.status, 200);
  const publishedHtml = await publishedRes.text();
  assert.ok(
    publishedHtml.includes(
      '<title>Jujutsu Kaisen (Hindi, Tamil Dub) — Where to Watch in India | AniDub India</title>'
    )
  );
  assert.ok(publishedHtml.includes('https://cdn.anidub.in/posters/jjk.jpg'));
  assert.ok(publishedHtml.includes('<link rel="canonical" href="https://anidub-india-a1y.pages.dev/anime/jujutsu-kaisen" />'));
  const ldMatch = publishedHtml.match(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/
  );
  assert.ok(ldMatch && ldMatch[1], 'HTMLRewriter must inject JSON-LD script');
  const parsedLd = JSON.parse(ldMatch[1]);
  assert.equal(parsedLd['@type'], 'TVSeries');
  assert.equal(parsedLd.name, 'Jujutsu Kaisen');
  assert.equal(parsedLd.image, 'https://cdn.anidub.in/posters/jjk.jpg');
  assert.deepEqual(parsedLd.inLanguage, ['Hindi', 'Tamil']);
  assert.equal(parsedLd.breadcrumb['@type'], 'BreadcrumbList');
  assert.equal(parsedLd.breadcrumb.itemListElement.length, 3);
  assert.equal(parsedLd.breadcrumb.itemListElement[0].name, 'Home');
  assert.equal(parsedLd.breadcrumb.itemListElement[0].item, 'https://anidub-india-a1y.pages.dev/');
  assert.equal(parsedLd.breadcrumb.itemListElement[1].name, 'Explore');
  assert.equal(parsedLd.breadcrumb.itemListElement[1].item, 'https://anidub-india-a1y.pages.dev/explore');
  assert.equal(parsedLd.breadcrumb.itemListElement[2].name, 'Jujutsu Kaisen');
  assert.equal(parsedLd.breadcrumb.itemListElement[2].item, 'https://anidub-india-a1y.pages.dev/anime/jujutsu-kaisen');
  assert.ok(
    executedQueries.some(
      (sql) =>
        sql.includes('is_published = 1') &&
        (sql.includes("status != 'pending'") || sql.includes("NOT IN ('pending', 'rejected')"))
    )
  );

  // 2. Unpublished anime -> falls back to default metadata without leaking pending title/image
  const pendingRes = await onAnimePageRequest({
    request: new Request('https://anidub.in/anime/unreleased-dub'),
    env: { DB: mockDb },
    params: { id: 'unreleased-dub' },
    next: async () =>
      new Response(SAMPLE_INDEX_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      }),
    RewriterCtor: MockHTMLRewriter,
  });

  assert.equal(pendingRes.status, 404);
  assert.equal(pendingRes.headers.get('Cache-Control'), 'no-store');
  const pendingHtml = await pendingRes.text();
  assert.equal(pendingHtml.includes('Top Secret Pending Anime'), false);
  assert.equal(pendingHtml.includes('https://cdn.anidub.in/posters/secret.jpg'), false);
  assert.ok(pendingHtml.includes('Page Not Found | AniDub India'));
  assert.ok(pendingHtml.includes('noindex, nofollow'));

  // 3. D1 throwing an exception -> gracefully falls back to default metadata without 500
  const brokenDb = {
    prepare() {
      throw new Error('D1 connection timeout');
    },
  };
  const fallbackRes = await onAnimePageRequest({
    request: new Request('https://anidub.in/anime/jujutsu-kaisen'),
    env: { DB: brokenDb },
    params: { id: 'jujutsu-kaisen' },
    next: async () =>
      new Response(SAMPLE_INDEX_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      }),
    RewriterCtor: MockHTMLRewriter,
  });
  assert.equal(fallbackRes.status, 200);
  const fallbackHtml = await fallbackRes.text();
  assert.ok(fallbackHtml.includes('AniDub India — Official Indian-Language Anime Catalog'));
});

test('functions/dubbed-anime/[language].ts and src/edge-entry.ts rewrite language & anime pages via HTMLRewriter', async () => {
  // 1. Pages Function `/dubbed-anime/hindi`
  const hindiRes = await onLanguagePageRequest({
    request: new Request('https://anidub.in/dubbed-anime/hindi'),
    env: {},
    params: { language: 'hindi' },
    next: async () =>
      new Response(SAMPLE_INDEX_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      }),
    RewriterCtor: MockHTMLRewriter,
  });
  const hindiHtml = await hindiRes.text();
  assert.ok(hindiHtml.includes('<html lang="hi">'));
  assert.ok(
    hindiHtml.includes('<title>हिंदी डब एनीमे - Official Hindi Audio Anime in India | AniDub India</title>')
  );
  assert.ok(hindiHtml.includes('https://anidub.in/dubbed-anime/hindi'));

  // 2. Unified Worker entry (`src/edge-entry.ts`) with global HTMLRewriter stub
  const prevRewriter = (globalThis as Record<string, unknown>).HTMLRewriter;
  (globalThis as Record<string, unknown>).HTMLRewriter = MockHTMLRewriter;
  try {
    const mockAssets = {
      async fetch() {
        return new Response(SAMPLE_INDEX_HTML, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=UTF-8' },
        });
      },
    };

    const teluguWorkerRes = await edgeWorker.fetch(
      new Request('https://anidub.in/dubbed-anime/telugu'),
      { DB: null, ASSETS: mockAssets }
    );
    const teluguHtml = await teluguWorkerRes.text();
    assert.ok(teluguHtml.includes('<html lang="te">'));
    assert.ok(
      teluguHtml.includes('<title>తెలుగు డబ్ అనిమే - Official Telugu Audio Anime in India | AniDub India</title>')
    );
    assert.ok(teluguHtml.includes('https://anidub.in/dubbed-anime/telugu'));
  } finally {
    if (prevRewriter === undefined) {
      delete (globalThis as Record<string, unknown>).HTMLRewriter;
    } else {
      (globalThis as Record<string, unknown>).HTMLRewriter = prevRewriter;
    }
  }
});

test('Dynamic sitemap.xml Pages Function and Footer regional links include all primary dubbed language pages and published anime', async () => {
  assert.equal(fs.existsSync(path.join(process.cwd(), 'public/sitemap.xml')), false);

  const { onRequest } = await import('../functions/sitemap.xml');
  const mockDb = {
    prepare(sql: string) {
      assert.ok(sql.includes('is_published = 1'));
      assert.ok(sql.includes('ORDER BY id DESC'));
      return {
        async all<T = Record<string, unknown>>() {
          return {
            results: [
              {
                id: 2,
                slug: 'solo-leveling-tamil',
                updated_at: '2026-04-12T10:00:00Z',
                created_at: '2025-02-05T00:00:00Z',
              },
              {
                id: 1,
                slug: 'naruto-shippuden-hindi',
                created_at: '2025-02-01T12:00:00Z',
              },
            ] as unknown as T[],
          };
        },
      };
    },
  };

  const res = await onRequest({
    request: new Request('https://anidub.in/sitemap.xml'),
    env: { DB: mockDb },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Type'), 'application/xml; charset=utf-8');
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=3600');
  const sitemap = await res.text();
  assert.ok(sitemap.includes('<loc>https://anidub.in/</loc>'));
  assert.ok(sitemap.includes('<loc>https://anidub.in/explore</loc>'));
  assert.ok(sitemap.includes('<loc>https://anidub.in/schedule</loc>'));
  assert.ok(sitemap.includes('<loc>https://anidub.in/free-dubbed-anime</loc>'));
  assert.ok(sitemap.includes('<loc>https://anidub.in/anime/naruto-shippuden-hindi</loc>'));
  assert.ok(sitemap.includes('<loc>https://anidub.in/anime/solo-leveling-tamil</loc>'));
  assert.ok(sitemap.includes('<lastmod>2026-04-12</lastmod>'));
  assert.ok(sitemap.includes('<lastmod>2025-02-01</lastmod>'));

  for (const slug of ['hindi', 'tamil', 'telugu', 'malayalam', 'kannada']) {
    assert.ok(
      sitemap.includes(`<loc>https://anidub.in/${slug}-dubbed-anime</loc>`),
      `sitemap.xml missing canonical /${slug}-dubbed-anime`
    );
    assert.equal(
      sitemap.includes(`<loc>https://anidub.in/dubbed-anime/${slug}</loc>`),
      false,
      `sitemap.xml must not duplicate /dubbed-anime/${slug}`
    );
    assert.equal(
      sitemap.includes(`<loc>https://anidub.in/dubs/${slug}</loc>`),
      false,
      `sitemap.xml must not duplicate /dubs/${slug}`
    );
  }
  assert.ok(sitemap.includes('<loc>https://anidub.in/dubs/bengali</loc>'));
  assert.equal(sitemap.includes('<loc>https://anidub.in/dubbed-anime/bengali</loc>'), false);

  const navbar = fs.readFileSync(path.join(process.cwd(), 'src/components/Navbar.tsx'), 'utf-8');
  assert.ok(!navbar.includes('Browse Dubbed Anime by Language'));
  assert.ok(!navbar.includes('Indian Regional Dub Languages'));

  const footer = fs.readFileSync(
    path.join(process.cwd(), 'src/components/FeedbackSection.tsx'),
    'utf-8'
  );
  assert.ok(footer.includes('<footer'));
  assert.ok(footer.includes('Regional Dubbed Anime Languages'));
  assert.ok(footer.includes('/dubbed-anime/'));
});

test('functions/_middleware.ts injects rich Open Graph, Twitter Card, and live community rating meta tags for /anime/:slug without touching /api/* or static assets', async () => {
  // 1. API route pass-through
  const apiRes = await onPagesMiddlewareRequest({
    request: new Request('https://anidub.in/api/anime'),
    env: {},
    next: async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    RewriterCtor: MockHTMLRewriter,
  });
  assert.equal(apiRes.status, 200);
  assert.equal(apiRes.headers.get('Content-Type'), 'application/json');
  assert.deepEqual(await apiRes.json(), { ok: true });

  // 2. Static asset pass-through
  const staticRes = await onPagesMiddlewareRequest({
    request: new Request('https://anidub.in/assets/index.js'),
    env: {},
    next: async () =>
      new Response('console.log("asset");', {
        status: 200,
        headers: { 'Content-Type': 'application/javascript' },
      }),
    RewriterCtor: MockHTMLRewriter,
  });
  assert.equal(staticRes.status, 200);
  assert.equal(await staticRes.text(), 'console.log("asset");');

  // 3. Anime Detail route (`/anime/:slug`) queries D1 anime + anime_user_ratings + anime_dub_matrix
  const executedSql: string[] = [];
  const mockDb = {
    prepare(sql: string) {
      executedSql.push(sql);
      return {
        bind() {
          return this;
        },
        async first<T = Record<string, unknown>>() {
          if (sql.includes('FROM anime_user_ratings')) {
            return { average_rating: 9.4, rating_count: 18 } as unknown as T;
          }
          if (sql.includes('FROM anime_dub_matrix')) {
            return {
              matrix_langs: 'Hindi,Tamil,Telugu',
              matrix_platforms: 'Crunchyroll,JioHotstar',
            } as unknown as T;
          }
          if (sql.includes('FROM anime')) {
            return {
              id: 101,
              slug: 'dandadan',
              title: 'Dan Da Dan',
              release_year: 2024,
              synopsis: 'Momo and Okarun face ghosts & aliens in high-octane action.',
              cover_image: '/posters/dandadan.webp',
              languages: 'Hindi, Tamil',
              platform: 'Crunchyroll | Netflix India',
              rating: 8.7,
              type: 'TV Series',
              is_published: 1,
              status: 'approved',
            } as unknown as T;
          }
          return null;
        },
      };
    },
  };

  const animeRes = await onPagesMiddlewareRequest({
    request: new Request('https://anidub.in/anime/dandadan'),
    env: { DB: mockDb },
    next: async () =>
      new Response(SAMPLE_INDEX_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      }),
    RewriterCtor: MockHTMLRewriter,
  });

  assert.equal(animeRes.status, 200);
  assert.equal(
    animeRes.headers.get('Cache-Control'),
    'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400'
  );
  assert.equal(animeRes.headers.get('X-AniDub-Seo'), '1');

  const html = await animeRes.text();
  assert.ok(
    html.includes(
      '<title>Dan Da Dan (Hindi, Tamil, Telugu Dub) — Where to Watch in India | AniDub India</title>'
    )
  );
  assert.ok(
    html.includes('property="og:type" content="video.tv_show"'),
    'Must set og:type to video.tv_show on Anime Detail pages'
  );
  assert.ok(
    html.includes('name="twitter:card" content="summary_large_image"'),
    'Must set twitter:card to summary_large_image'
  );
  assert.ok(
    html.includes('property="og:image" content="https://anidub.in/posters/dandadan.webp"'),
    'Must convert relative poster path to absolute URL'
  );
  assert.ok(
    html.includes('property="og:url" content="https://anidub.in/anime/dandadan"')
  );
  assert.ok(
    html.includes('★ 9.4/10 (18 ratings)'),
    'Must include live community rating from anime_user_ratings in description'
  );
  assert.ok(
    executedSql.some((s) => s.includes('ROUND(AVG(rating), 1)') && s.includes('anime_user_ratings')),
    'Must query ROUND(AVG(rating), 1) and COUNT(*) from anime_user_ratings'
  );

  // 4. Safe fallback on D1 failure -> status 200 with default index.html meta tags
  const failingDb = {
    prepare() {
      throw new Error('Simulated D1 failure');
    },
  };
  const fallbackRes = await onPagesMiddlewareRequest({
    request: new Request('https://anidub.in/anime/dandadan'),
    env: { DB: failingDb },
    next: async () =>
      new Response(SAMPLE_INDEX_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      }),
    RewriterCtor: MockHTMLRewriter,
  });
  assert.equal(fallbackRes.status, 200);
  const fallbackHtml = await fallbackRes.text();
  assert.ok(fallbackHtml.includes('AniDub India — Official Indian-Language Anime Catalog'));
});

test('escapeHtmlMeta and buildAnimeSharePayload generate clean WhatsApp, Telegram, and Formatted Post share links', () => {
  assert.equal(
    escapeHtmlMeta('Rurouni Kenshin: "Kyoto Disturbance" & <Arc>'),
    'Rurouni Kenshin: &quot;Kyoto Disturbance&quot; &amp; &lt;Arc&gt;'
  );

  const share = buildAnimeSharePayload({
    title: 'Solo Leveling',
    slug: 'solo-leveling',
    id: 42,
    releaseYear: 2024,
    dubLanguages: ['Hindi', 'Tamil', 'Telugu'],
    platforms: ['Crunchyroll', 'JioHotstar'],
    rating: 9.3,
    ratingCount: 24,
    origin: 'https://anidub.in',
  });

  assert.equal(share.shareUrl, 'https://anidub.in/anime/solo-leveling');
  assert.ok(share.whatsappUrl.startsWith('https://wa.me/?text='));
  assert.ok(share.telegramUrl.startsWith('https://t.me/share/url?url='));
  assert.ok(share.formattedPostText.includes('🎬 *Solo Leveling (2024)*'));
  assert.ok(share.formattedPostText.includes('🎙️ *Indian Dubs:* Hindi, Tamil, Telugu'));
  assert.ok(share.formattedPostText.includes('📺 *Watch in India:* Crunchyroll, JioHotstar'));
  assert.ok(share.formattedPostText.includes('⭐ *AniDub Score:* 9.3/10 (24 ratings)'));
  assert.ok(share.formattedPostText.includes('🔗 https://anidub.in/anime/solo-leveling'));

  const modalSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/details/AnimeShareSheetModal.tsx'),
    'utf-8'
  );
  assert.ok(modalSrc.includes('data-testid="anime-share-sheet-modal"'));
  assert.ok(modalSrc.includes('data-testid="share-sheet-live-preview-card"'));
  assert.ok(modalSrc.includes('data-testid="share-whatsapp-btn"'));
  assert.ok(modalSrc.includes('data-testid="share-telegram-btn"'));
  assert.ok(modalSrc.includes('data-testid="share-copy-formatted-post-btn"'));
  assert.ok(modalSrc.includes('data-testid="share-copy-link-btn"'));

  const detailSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/AnimeDetailPage.tsx'),
    'utf-8'
  );
  assert.ok(detailSrc.includes('AnimeShareSheetModal'));
  assert.ok(detailSrc.includes('setIsShareSheetOpen(true)'));
});

test('index.html, robots.txt function, sitemap.xml, and middleware enforce AniDub India branding and PUBLIC_SITE_URL support', async () => {
  const indexHtml = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf-8');
  assert.ok(
    indexHtml.includes(
      '<title>AniDub India — Official Indian-Language Anime Catalog</title>'
    )
  );
  assert.ok(
    indexHtml.includes(
      'Track 380+ officially licensed anime in Tamil, Hindi, Telugu, Malayalam &amp; Kannada across Crunchyroll, Netflix, Prime Video, JioHotstar &amp; Muse India.'
    )
  );
  assert.ok(indexHtml.includes('<meta property="og:site_name" content="AniDub India" />'));
  assert.ok(indexHtml.includes('<meta name="application-name" content="AniDub India" />'));
  assert.ok(indexHtml.includes('<meta name="twitter:card" content="summary_large_image" />'));

  // Branding guardrails in title, description, OG, Twitter, and JSON-LD
  const titleMatch = indexHtml.match(/<title>([\s\S]*?)<\/title>/i);
  const descMatch = indexHtml.match(/<meta\s+name="description"\s+content="([^"]*)"/i);
  assert.ok(titleMatch && descMatch);
  assert.ok(titleMatch[1].length < 58, `Title too long: ${titleMatch[1].length}`);
  assert.equal(/dubbed anime|anime streaming|cloudflare|100\+/i.test(titleMatch[1]), false);
  assert.equal(/anime streaming|cloudflare|100\+/i.test(descMatch[1]), false);

  const ldMatch = indexHtml.match(
    /<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/i
  );
  assert.ok(ldMatch && ldMatch[1], 'index.html must contain valid application/ld+json');
  const parsedLd = JSON.parse(ldMatch[1]);
  assert.equal(parsedLd['@context'], 'https://schema.org');
  assert.ok(Array.isArray(parsedLd['@graph']));
  const websiteNode = parsedLd['@graph'].find((n: any) => n['@type'] === 'WebSite');
  const orgNode = parsedLd['@graph'].find((n: any) => n['@type'] === 'Organization');
  assert.ok(websiteNode, 'JSON-LD must include WebSite node');
  assert.equal(websiteNode.name, 'AniDub India');
  assert.deepEqual(websiteNode.alternateName, ['ANIDUB INDIA', 'AniDub']);
  assert.equal(websiteNode.potentialAction['@type'], 'SearchAction');
  assert.ok(orgNode, 'JSON-LD must include Organization node');
  assert.equal(orgNode.name, 'AniDub India');
  assert.ok(String(orgNode.logo).endsWith('/anidub-icon-512.png?v=3'));

  // Dynamic functions/robots.txt.ts
  const { onRequest: onRobotsRequest } = await import('../functions/robots.txt');
  const defaultRobotsRes = await onRobotsRequest({
    request: new Request('https://anidub-india-a1y.pages.dev/robots.txt'),
    env: {},
  });
  assert.equal(defaultRobotsRes.status, 200);
  const defaultRobotsBody = await defaultRobotsRes.text();
  assert.ok(defaultRobotsBody.includes('User-agent: *'));
  assert.ok(defaultRobotsBody.includes('Allow: /'));
  assert.ok(defaultRobotsBody.includes('Allow: /api/anime'));
  assert.ok(defaultRobotsBody.includes('Disallow: /admin'));
  assert.ok(defaultRobotsBody.includes('Disallow: /api/admin'));
  assert.equal(/\nDisallow:\s*\/api\/\s*\n/.test(`\n${defaultRobotsBody}\n`), false);
  assert.ok(defaultRobotsBody.includes('Sitemap: https://anidub-india-a1y.pages.dev/sitemap.xml'));

  const customRobotsRes = await onRobotsRequest({
    request: new Request('https://preview.example.com/robots.txt'),
    env: { PUBLIC_SITE_URL: 'https://custom.anidub.example' },
  });
  const customRobotsBody = await customRobotsRes.text();
  assert.ok(customRobotsBody.includes('Sitemap: https://custom.anidub.example/sitemap.xml'));

  // Dynamic sitemap honors PUBLIC_SITE_URL
  const { onRequest: onSitemapRequest } = await import('../functions/sitemap.xml');
  const customSitemapRes = await onSitemapRequest({
    request: new Request('https://preview.example.com/sitemap.xml'),
    env: { DB: null, PUBLIC_SITE_URL: 'https://custom.anidub.example' },
  });
  assert.equal(customSitemapRes.status, 200);
  assert.equal(customSitemapRes.headers.get('Cache-Control'), 'public, max-age=3600');
  const customSitemapXml = await customSitemapRes.text();
  assert.ok(customSitemapXml.includes('<loc>https://custom.anidub.example/</loc>'));
  assert.ok(customSitemapXml.includes('<loc>https://custom.anidub.example/explore</loc>'));
  assert.ok(customSitemapXml.includes('<loc>https://custom.anidub.example/schedule</loc>'));
});

test('Programmatic SEO: FAQPage JSON-LD, noscript semantic fallback, Explore More links, and Organization sameAs', async () => {
  // 1. Strict D1-backed FAQs (excludes upcoming parts & never hallucinates missing languages/platforms)
  const sparseFaqs = buildAnimeFaqEntries({
    id: 901,
    slug: 'tba-series',
    title: 'TBA Mystery Anime',
    type: 'TV',
    languages: '',
    platform: '',
    episodes_count: 0,
  });
  assert.equal(sparseFaqs.length, 3);
  assert.equal(sparseFaqs[0].question, 'Is TBA Mystery Anime available in Tamil, Telugu, or Hindi dub?');
  assert.ok(sparseFaqs[0].answer.includes('currently being verified'));
  assert.equal(sparseFaqs[1].question, 'Where can I legally watch TBA Mystery Anime dubbed in India?');
  assert.ok(sparseFaqs[1].answer.includes('currently being verified'));
  assert.equal(sparseFaqs[2].question, 'How many seasons and episodes of TBA Mystery Anime are available?');
  assert.ok(sparseFaqs[2].answer.includes('TBA'));

  const multiPartAnime = {
    id: 42,
    slug: 'demon-slayer',
    title: 'Demon Slayer',
    synopsis: 'Tanjiro fights demons to save his sister.',
    cover_image: 'https://i.ibb.co/example/ds.jpg',
    languages: 'Tamil, Hindi, Telugu',
    platform: 'Crunchyroll, Sony LIV',
    type: 'TV',
    year: 2019,
    episodes_count: 12,
    mixed_entries: JSON.stringify([
      {
        type: 'TV Season',
        season: 1,
        parts: [
          { label: 'Part 1', status: 'Completed', episodes: 12 },
          { label: 'Part 2', status: 'Completed', episodes: 14 },
          { label: 'Part 3', status: 'Upcoming', episodes: 12 },
        ],
      },
    ]),
    is_published: 1,
    status: 'approved',
  };

  const faqEntries = buildAnimeFaqEntries(multiPartAnime);
  assert.equal(faqEntries.length, 3);
  assert.ok(faqEntries[0].answer.includes('Tamil, Hindi, and Telugu'));
  assert.ok(faqEntries[1].answer.includes('Crunchyroll and Sony LIV'));
  assert.ok(faqEntries[2].answer.includes('1 season'));
  assert.ok(faqEntries[2].answer.includes('26 episodes'));
  assert.equal(faqEntries[2].answer.includes('38 episodes'), false);

  const faqJsonLd = JSON.parse(buildAnimeFaqJsonLd(multiPartAnime));
  assert.equal(faqJsonLd['@type'], 'FAQPage');
  assert.equal(faqJsonLd.mainEntity.length, 3);
  assert.equal(faqJsonLd.mainEntity[0].acceptedAnswer.text, faqEntries[0].answer);

  const exploreLinks = buildAnimeExploreMoreLinks(multiPartAnime);
  assert.deepEqual(
    exploreLinks.map((l) => l.path),
    [
      '/tamil-dubbed-anime',
      '/hindi-dubbed-anime',
      '/telugu-dubbed-anime',
      '/crunchyroll-dubbed-anime',
      '/sonyliv-dubbed-anime',
    ]
  );

  // 2. Middleware injects TVSeries, BreadcrumbList, FAQPage, and <noscript> summary on /anime/:slug
  const mockDb = {
    prepare(sql: string) {
      let args: unknown[] = [];
      return {
        bind(...values: unknown[]) {
          args = values;
          return this;
        },
        async first<T = Record<string, unknown>>() {
          if (sql.includes('FROM anime ') && String(args[0]) === 'demon-slayer') {
            return multiPartAnime as unknown as T;
          }
          return null;
        },
      };
    },
  };

  const mwRes = await onPagesMiddlewareRequest({
    request: new Request('https://anidub.in/anime/demon-slayer'),
    env: { DB: mockDb },
    next: async () =>
      new Response(SAMPLE_INDEX_HTML, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      }),
  });
  const mwHtml = await mwRes.text();
  assert.ok(mwHtml.includes('data-seo-breadcrumb="true"'));
  assert.ok(mwHtml.includes('data-seo-faq="true"'));
  assert.ok(mwHtml.includes('"@type":"FAQPage"'));
  assert.ok(mwHtml.includes('<noscript><main><h1>Demon Slayer</h1>'));
  assert.ok(mwHtml.includes('Crunchyroll, Sony LIV'));
  assert.ok(mwHtml.includes('Frequently Asked Questions'));
  assert.ok(mwHtml.includes('href="/sonyliv-dubbed-anime"'));

  // 3. Organization.sameAs omitted when unset, included when valid HTTPS URLs configured
  const defaultGraph = JSON.parse(buildDefaultSiteJsonLd('https://anidub.in'));
  const defaultOrg = defaultGraph['@graph'].find((n: any) => n['@type'] === 'Organization');
  assert.equal(defaultOrg.sameAs, undefined);

  const sameAsGraph = JSON.parse(
    buildDefaultSiteJsonLd('https://anidub.in', undefined, undefined, {
      PUBLIC_INSTAGRAM_URL: 'https://instagram.com/anidubindia',
      PUBLIC_TELEGRAM_URL: 'https://t.me/anidubindia',
      PUBLIC_YOUTUBE_URL: 'javascript:alert(1)',
    })
  );
  const sameAsOrg = sameAsGraph['@graph'].find((n: any) => n['@type'] === 'Organization');
  assert.deepEqual(sameAsOrg.sameAs, [
    'https://instagram.com/anidubindia',
    'https://t.me/anidubindia',
  ]);
});

test('All 10 indexable language & OTT landing pages parse cleanly, emit CollectionPage + ItemList JSON-LD, and appear at priority 0.9 in sitemap.xml', async () => {
  const flatRoutes = [
    '/tamil-dubbed-anime',
    '/hindi-dubbed-anime',
    '/telugu-dubbed-anime',
    '/malayalam-dubbed-anime',
    '/kannada-dubbed-anime',
    '/crunchyroll-dubbed-anime',
    '/sonyliv-dubbed-anime',
    '/netflix-dubbed-anime',
    '/prime-video-dubbed-anime',
    '/jiohotstar-dubbed-anime',
  ];

  const sitemapXml = buildDynamicSitemapXml([], 'https://anidub.in');
  const mockHubDb = {
    prepare() {
      return {
        bind() {
          return {
            async first<T = Record<string, unknown>>() {
              return null as T | null;
            },
          };
        },
        async all<T = Record<string, unknown>>() {
          return {
            results: [
              {
                id: 1,
                slug: 'solo-leveling',
                title: 'Solo Leveling',
                languages: 'Tamil, Hindi, Telugu',
                platform: 'Crunchyroll',
                type: 'TV',
                rating: 8.9,
                popularity: 100,
              },
              {
                id: 2,
                slug: 'spy-x-family',
                title: 'SPY x FAMILY',
                languages: 'Tamil, Hindi, Malayalam, Kannada',
                platform: 'Sony LIV, Netflix, Crunchyroll, Prime Video, JioHotstar',
                type: 'TV',
                rating: 8.5,
                popularity: 95,
              },
            ] as unknown as T[],
          };
        },
      };
    },
  };

  for (const route of flatRoutes) {
    const parsed = parseDubHubPath(route);
    assert.ok(parsed, `parseDubHubPath must match ${route}`);
    assert.equal(parsed.path, route);

    // Check sitemap includes canonical landing route with strict <loc> + <lastmod> only
    const escapedLoc = `<loc>https://anidub.in${route}</loc>`;
    assert.ok(sitemapXml.includes(escapedLoc), `sitemap.xml must include ${route}`);
    const entryBlockMatch = sitemapXml.match(
      new RegExp(`<url>\\s*<loc>https://anidub\\.in${route}</loc>\\s*<lastmod>(\\d{4}-\\d{2}-\\d{2})</lastmod>\\s*</url>`)
    );
    assert.ok(entryBlockMatch?.[1], `${route} must have strict <loc> and <lastmod> entry`);

    // Check middleware rewriting with CollectionPage + ItemList JSON-LD
    const res = await onPagesMiddlewareRequest({
      request: new Request(`https://anidub.in${route}`),
      env: { DB: mockHubDb },
      next: async () =>
        new Response(SAMPLE_INDEX_HTML, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=UTF-8' },
        }),
    });
    const html = await res.text();
    assert.ok(html.includes(`Dubbed Anime List (${new Date().getFullYear()}) — Official OTT Guide | AniDub India`), route);
    assert.ok(html.includes(`<link rel="canonical" href="https://anidub.in${route}" />`), route);
    const ldMatch = html.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/);
    assert.ok(ldMatch && ldMatch[1], `${route} must include JSON-LD`);
    const ld = JSON.parse(ldMatch[1]);
    assert.equal(ld['@type'], 'CollectionPage');
    assert.equal(ld.mainEntity?.['@type'], 'ItemList');
    assert.ok(ld.mainEntity.itemListElement.length >= 1, `${route} ItemList must have entries`);
  }
});

test('Detail page and catalog cards implement FAQ section, Explore More links, and Image SEO attributes', () => {
  const detailSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/AnimeDetailPage.tsx'),
    'utf-8'
  );
  assert.ok(detailSrc.includes('buildAnimeFaqJsonLd'));
  assert.ok(detailSrc.includes('buildAnimeFaqEntries'));
  assert.ok(detailSrc.includes('buildAnimeExploreMoreLinks'));
  assert.ok(detailSrc.includes('data-testid="detail-explore-more"'));
  assert.ok(detailSrc.includes('data-testid="detail-faq-section"'));
  assert.ok(detailSrc.includes('Frequently Asked Questions'));
  assert.ok(detailSrc.includes('loading="eager"'));
  assert.ok(detailSrc.includes('fetchPriority="high"'));
  assert.ok(detailSrc.includes('official Indian dubbed anime poster'));

  const cardSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/AnimeCard.tsx'),
    'utf-8'
  );
  assert.ok(cardSrc.includes('official Indian dubbed anime poster'));
});

test('GSC Live Test fixes: active origin rewriting on /, KV noscript catalog links, public API robots.txt, and zero duplicate hreflang', async () => {
  const htmlWithDuplicateHreflang = SAMPLE_INDEX_HTML.replace(
    '</head>',
    `  <link rel="alternate" hreflang="x-default" href="https://anidub.in/" />\n  <link rel="alternate" hreflang="en-IN" href="https://anidub.in/" />\n  <link rel="alternate" hreflang="ta-IN" href="https://anidub.in/?lang=ta" />\n  </head>`
  );

  const mockKv = {
    async get(key: string) {
      if (key === 'cache:catalog:p1:l24') {
        return {
          data: [
            { id: 101, slug: 'solo-leveling', title: 'Solo Leveling', languages: 'Tamil, Hindi' },
            { id: 102, slug: 'dandadan', title: 'Dan Da Dan', languages: 'Hindi, Telugu' },
          ],
        };
      }
      return null;
    },
  };

  const homeRes = await onPagesMiddlewareRequest({
    request: new Request('https://anidub-india-a1y.pages.dev/'),
    env: { ANIDUB_CACHE: mockKv },
    next: async () =>
      new Response(htmlWithDuplicateHreflang, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      }),
  });
  const homeHtml = await homeRes.text();

  // Active origin used everywhere (no stale https://anidub.in when PUBLIC_SITE_URL is unset)
  assert.ok(homeHtml.includes('<link rel="canonical" href="https://anidub-india-a1y.pages.dev/" />'));
  assert.ok(homeHtml.includes('property="og:url" content="https://anidub-india-a1y.pages.dev/"'));
  assert.ok(homeHtml.includes('property="og:image" content="https://anidub-india-a1y.pages.dev/social-banner.png"'));
  assert.ok(homeHtml.includes('name="twitter:image" content="https://anidub-india-a1y.pages.dev/social-banner.png"'));

  const ldMatch = homeHtml.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(ldMatch && ldMatch[1]);
  const ld = JSON.parse(ldMatch[1]);
  const wsNode = ld['@graph'].find((n: any) => n['@type'] === 'WebSite');
  const orgNode = ld['@graph'].find((n: any) => n['@type'] === 'Organization');
  assert.equal(wsNode.url, 'https://anidub-india-a1y.pages.dev/');
  assert.equal(orgNode.url, 'https://anidub-india-a1y.pages.dev/');
  assert.equal(orgNode.logo, 'https://anidub-india-a1y.pages.dev/anidub-icon-512.png?v=3');

  // Strictly zero duplicate hreflang links, all matching active origin
  const hreflangMatches = [...homeHtml.matchAll(/<link\b[^>]*hreflang="([^"]+)"[^>]*href="([^"]+)"/gi)];
  const seenHl = new Set<string>();
  for (const m of hreflangMatches) {
    assert.equal(seenHl.has(m[1]), false, `duplicate hreflang detected: ${m[1]}`);
    seenHl.add(m[1]);
    assert.ok(m[2].startsWith('https://anidub-india-a1y.pages.dev/'), `stale hreflang origin: ${m[2]}`);
  }
  assert.ok(seenHl.has('x-default'));
  assert.ok(seenHl.has('en-IN'));
  assert.ok(seenHl.has('ta-IN'));

  // KV-backed <noscript> catalog links summary injected on /
  assert.ok(homeHtml.includes('<noscript><main>'));
  assert.ok(homeHtml.includes('href="/anime/solo-leveling"'));
  assert.ok(homeHtml.includes('href="/anime/dandadan"'));
  assert.ok(homeHtml.includes('href="/tamil-dubbed-anime"'));
});

test('Sitemap XML hardening: valid headers, ISO lastmod on every url, XML escaping, HEAD safety, D1 error fallback, and middleware skip', async () => {
  const { onRequest: onSitemapRequest } = await import('../functions/sitemap.xml');

  // 1. Strict minimal XML + headers + every <url> has ONLY <loc> and ISO YYYY-MM-DD <lastmod>
  const specialSlugDb = {
    prepare() {
      return {
        async all<T = Record<string, unknown>>() {
          return {
            results: [
              { id: 11, slug: "rock-&-roll<test>'\"ep", updated_at: '2026-08-19T12:30:00Z' },
              { id: 12, slug: 'no-date-anime' },
            ] as unknown as T[],
          };
        },
      };
    },
  };
  const validRes = await onSitemapRequest({
    request: new Request('https://anidub-india-a1y.pages.dev/sitemap.xml'),
    env: { DB: specialSlugDb },
  });
  assert.equal(validRes.status, 200);
  assert.equal(validRes.headers.get('Content-Type'), 'application/xml; charset=utf-8');
  assert.equal(validRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(validRes.headers.get('X-Robots-Tag'), 'noindex');
  assert.equal(validRes.headers.get('Cache-Control'), 'public, max-age=3600');
  const validXml = await validRes.text();
  assert.equal(validRes.headers.get('Content-Length'), null);
  assert.ok(validXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'));
  assert.ok(validXml.trimEnd().endsWith('</urlset>'));
  assert.equal(validXml.includes('xmlns:xhtml'), false);
  assert.equal(validXml.includes('<xhtml:link'), false);
  assert.equal(validXml.includes('<changefreq>'), false);
  assert.equal(validXml.includes('<priority>'), false);

  const urlBlocks = [...validXml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
  assert.ok(urlBlocks.length >= 10);
  for (const block of urlBlocks) {
    assert.match(block, /^\s*<loc>https:\/\/anidub-india-a1y\.pages\.dev\/[^<]*<\/loc>\s*<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>\s*$/);
  }
  assert.ok(validXml.includes('<lastmod>2026-08-19</lastmod>'));
  assert.equal(validXml.includes('rock-&-roll<test>'), false);

  // 2. D1 error returns HTTP 200 valid minimal XML (not text/plain 500) and avoids long caching
  const failingDb = {
    prepare() {
      throw new Error('D1_ERROR: database temporarily unavailable');
    },
  };
  const fallbackRes = await onSitemapRequest({
    request: new Request('https://preview.example.com/sitemap.xml'),
    env: { DB: failingDb, PUBLIC_SITE_URL: 'https://anidub-india-a1y.pages.dev/' },
  });
  assert.equal(fallbackRes.status, 200);
  assert.equal(fallbackRes.headers.get('Content-Type'), 'application/xml; charset=utf-8');
  assert.equal(fallbackRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(fallbackRes.headers.get('Cache-Control'), 'no-store');
  const fallbackXml = await fallbackRes.text();
  assert.ok(fallbackXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
  assert.ok(fallbackXml.includes('<loc>https://anidub-india-a1y.pages.dev/</loc>'));
  assert.ok(fallbackXml.includes('<loc>https://anidub-india-a1y.pages.dev/explore</loc>'));
  assert.match(fallbackXml, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
  assert.equal(fallbackXml.includes('D1_ERROR'), false);

  // 3. HEAD followed by GET does not poison edge cache with empty body
  const headDb = {
    prepare() {
      return {
        async all<T = Record<string, unknown>>() {
          return { results: [{ id: 99, slug: 'head-cache-test', created_at: '2026-05-01T00:00:00Z' }] as unknown as T[] };
        },
      };
    },
  };
  const headRes = await onSitemapRequest({
    request: new Request('https://headtest.example.com/sitemap.xml', { method: 'HEAD' }),
    env: { DB: headDb },
  });
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get('Content-Type'), 'application/xml; charset=utf-8');
  assert.equal(headRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(await headRes.text(), '');

  const getAfterHeadRes = await onSitemapRequest({
    request: new Request('https://headtest.example.com/sitemap.xml', { method: 'GET' }),
    env: { DB: headDb },
  });
  assert.equal(getAfterHeadRes.status, 200);
  const getAfterHeadXml = await getAfterHeadRes.text();
  assert.ok(getAfterHeadXml.includes('<loc>https://headtest.example.com/anime/head-cache-test</loc>'));

  // 4. Middleware skips /sitemap.xml, /sitemap.xml/, /SITEMAP.XML, /sitemap-index.xml, /sitemap.txt, /robots.txt untouched
  for (const pathVariant of ['/sitemap.xml', '/sitemap.xml/', '/SITEMAP.XML', '/sitemap-index.xml', '/SITEMAP-INDEX.XML/', '/sitemap.txt', '/SITEMAP.TXT/', '/robots.txt', '/ROBOTS.TXT/']) {
    let nextCalled = false;
    const rawXml = '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>';
    const res = await onPagesMiddlewareRequest({
      request: new Request(`https://anidub-india-a1y.pages.dev${pathVariant}`),
      env: {},
      next: async () => {
        nextCalled = true;
        return new Response(rawXml, {
          status: 200,
          headers: { 'Content-Type': pathVariant.toLowerCase().includes('robots') ? 'text/plain; charset=utf-8' : 'application/xml; charset=utf-8' },
        });
      },
    });
    assert.equal(nextCalled, true, `middleware must pass through ${pathVariant}`);
    assert.equal(await res.text(), rawXml, `middleware must not alter ${pathVariant}`);
  }

  // 5. applySeoMetaWithHtmlRewriter leaves application/xml responses completely untouched
  const { buildRouteSeoMeta } = await import('../src/utils/seoMeta');
  const rawXmlResponse = new Response(
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://anidub.in/</loc></url></urlset>',
    { status: 200, headers: { 'Content-Type': 'application/xml; charset=utf-8' } }
  );
  const untouched = applySeoMetaWithHtmlRewriter(rawXmlResponse, buildRouteSeoMeta('/', 'https://anidub.in'));
  assert.equal(untouched, rawXmlResponse);

  // 6. Explicit onRequestHead exports for /sitemap.xml, /sitemap-index.xml, and /robots.txt
  const { onRequestHead: onSitemapHead } = await import('../functions/sitemap.xml');
  const sitemapHeadRes = await onSitemapHead({
    request: new Request('https://anidub-india-a1y.pages.dev/sitemap.xml', { method: 'HEAD' }),
    env: { DB: headDb },
  });
  assert.equal(sitemapHeadRes.status, 200);
  assert.equal(sitemapHeadRes.headers.get('Content-Type'), 'application/xml; charset=utf-8');
  assert.equal(sitemapHeadRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(sitemapHeadRes.headers.get('X-Robots-Tag'), 'noindex');
  assert.equal(sitemapHeadRes.headers.get('Cache-Control'), 'public, max-age=3600');
  assert.equal(sitemapHeadRes.headers.get('Content-Length'), null);
  assert.equal(await sitemapHeadRes.text(), '');

  // 6b. ANIDUB_CACHE KV caches /sitemap.xml with 1-hour TTL and serves subsequent cold hits with 0 D1 reads
  const kvStore = new Map<string, string>();
  let kvPutTtl: number | undefined;
  let d1Calls = 0;
  const kvMock = {
    async get(key: string) {
      return kvStore.get(key) ?? null;
    },
    async put(key: string, value: string, options?: { expirationTtl?: number }) {
      kvStore.set(key, value);
      kvPutTtl = options?.expirationTtl;
    },
  };
  const countedDb1 = {
    prepare() {
      d1Calls += 1;
      return {
        async all<T = Record<string, unknown>>() {
          return { results: [{ id: 201, slug: 'kv-cached-anime', updated_at: '2026-09-01T00:00:00Z' }] as unknown as T[] };
        },
      };
    },
  };
  const kvMissRes = await onSitemapRequest({
    request: new Request('https://kvtest.example.com/sitemap.xml'),
    env: { DB: countedDb1, ANIDUB_CACHE: kvMock },
  });
  assert.equal(kvMissRes.status, 200);
  assert.ok((await kvMissRes.text()).includes('/anime/kv-cached-anime'));
  assert.equal(kvPutTtl, 3600);
  assert.ok(d1Calls >= 1);

  let d1CallsSecond = 0;
  const countedDb2 = {
    prepare() {
      d1CallsSecond += 1;
      return {
        async all<T = Record<string, unknown>>() {
          return { results: [] as unknown as T[] };
        },
      };
    },
  };
  const kvHitRes = await onSitemapRequest({
    request: new Request('https://kvtest.example.com/sitemap.xml'),
    env: { DB: countedDb2, ANIDUB_CACHE: kvMock },
  });
  assert.equal(kvHitRes.status, 200);
  assert.ok((await kvHitRes.text()).includes('/anime/kv-cached-anime'));
  assert.equal(d1CallsSecond, 0, 'fresh DB scope must hit ANIDUB_CACHE KV with 0 D1 reads');

  // 6c. /sitemap-index.xml GET and HEAD return valid sitemapindex XML with strict headers
  const { onRequest: onSitemapIndexGet, onRequestHead: onSitemapIndexHead } = await import(
    '../functions/sitemap-index.xml'
  );
  const idxGetRes = await onSitemapIndexGet({
    request: new Request('https://anidub-india-a1y.pages.dev/sitemap-index.xml'),
    env: {},
  });
  assert.equal(idxGetRes.status, 200);
  assert.equal(idxGetRes.headers.get('Content-Type'), 'application/xml; charset=utf-8');
  assert.equal(idxGetRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(idxGetRes.headers.get('X-Robots-Tag'), 'noindex');
  assert.equal(idxGetRes.headers.get('Cache-Control'), 'public, max-age=3600');
  const idxXml = await idxGetRes.text();
  assert.equal(idxGetRes.headers.get('Content-Length'), null);
  assert.ok(idxXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
  assert.ok(idxXml.includes('<loc>https://anidub-india-a1y.pages.dev/sitemap.xml</loc>'));
  assert.match(idxXml, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);

  const idxHeadRes = await onSitemapIndexHead({
    request: new Request('https://anidub-india-a1y.pages.dev/sitemap-index.xml', { method: 'HEAD' }),
    env: {},
  });
  assert.equal(idxHeadRes.status, 200);
  assert.equal(idxHeadRes.headers.get('Content-Type'), 'application/xml; charset=utf-8');
  assert.equal(idxHeadRes.headers.get('X-Robots-Tag'), 'noindex');
  assert.equal(idxHeadRes.headers.get('Cache-Control'), 'public, max-age=3600');
  assert.equal(idxHeadRes.headers.get('Content-Length'), null);
  assert.equal(await idxHeadRes.text(), '');

  // 6d. /sitemap.txt GET, HEAD, and D1 fallback return plain canonical URLs without manual Content-Length
  const { onRequest: onSitemapTxtGet, onRequestHead: onSitemapTxtHead } = await import(
    '../functions/sitemap.txt'
  );
  const txtGetRes = await onSitemapTxtGet({
    request: new Request('https://anidub-india-a1y.pages.dev/sitemap.txt'),
    env: { DB: specialSlugDb },
  });
  assert.equal(txtGetRes.status, 200);
  assert.equal(txtGetRes.headers.get('Content-Type'), 'text/plain; charset=utf-8');
  assert.equal(txtGetRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(txtGetRes.headers.get('Cache-Control'), 'public, max-age=3600');
  assert.equal(txtGetRes.headers.get('Content-Length'), null);
  const txtBody = await txtGetRes.text();
  assert.equal(txtBody.includes('<'), false, 'sitemap.txt must contain zero XML/HTML markup');
  const txtLines = txtBody.trimEnd().split('\n');
  assert.ok(txtLines.includes('https://anidub-india-a1y.pages.dev/'));
  assert.ok(txtLines.includes('https://anidub-india-a1y.pages.dev/tamil-dubbed-anime'));
  assert.ok(txtLines.includes('https://anidub-india-a1y.pages.dev/ott/crunchyroll/tamil'));
  assert.ok(
    txtLines.includes(
      `https://anidub-india-a1y.pages.dev/anime/${encodeURIComponent("rock-&-roll<test>'\"ep")}`
    )
  );
  assert.ok(txtLines.includes('https://anidub-india-a1y.pages.dev/anime/no-date-anime'));
  for (const line of txtLines) {
    assert.match(line, /^https:\/\/anidub-india-a1y\.pages\.dev\//);
  }

  const txtHeadRes = await onSitemapTxtHead({
    request: new Request('https://anidub-india-a1y.pages.dev/sitemap.txt', { method: 'HEAD' }),
    env: { DB: headDb },
  });
  assert.equal(txtHeadRes.status, 200);
  assert.equal(txtHeadRes.headers.get('Content-Type'), 'text/plain; charset=utf-8');
  assert.equal(txtHeadRes.headers.get('Cache-Control'), 'public, max-age=3600');
  assert.equal(txtHeadRes.headers.get('Content-Length'), null);
  assert.equal(await txtHeadRes.text(), '');

  const txtFallbackRes = await onSitemapTxtGet({
    request: new Request('https://preview.example.com/sitemap.txt'),
    env: { DB: failingDb, PUBLIC_SITE_URL: 'https://anidub-india-a1y.pages.dev/' },
  });
  assert.equal(txtFallbackRes.status, 200);
  assert.equal(txtFallbackRes.headers.get('Content-Type'), 'text/plain; charset=utf-8');
  assert.equal(txtFallbackRes.headers.get('Cache-Control'), 'no-store');
  assert.equal(txtFallbackRes.headers.get('Content-Length'), null);
  const txtFallbackBody = await txtFallbackRes.text();
  assert.ok(txtFallbackBody.includes('https://anidub-india-a1y.pages.dev/explore'));
  assert.equal(txtFallbackBody.includes('D1_ERROR'), false);

  const { onRequestHead: onRobotsHead } = await import('../functions/robots.txt');
  const robotsHeadRes = await onRobotsHead({
    request: new Request('https://anidub-india-a1y.pages.dev/robots.txt', { method: 'HEAD' }),
    env: {},
  });
  assert.equal(robotsHeadRes.status, 200);
  assert.equal(robotsHeadRes.headers.get('Content-Type'), 'text/plain; charset=utf-8');
  assert.equal(robotsHeadRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(await robotsHeadRes.text(), '');

  const { onRequest: onRobotsGet } = await import('../functions/robots.txt');
  const robotsGetBody = await (
    await onRobotsGet({
      request: new Request('https://anidub-india-a1y.pages.dev/robots.txt'),
      env: {},
    })
  ).text();
  assert.ok(robotsGetBody.includes('Allow: /anidub-icon.svg'));
  assert.ok(robotsGetBody.includes('Allow: /anidub-icon-48.png'));
  assert.ok(robotsGetBody.includes('Allow: /favicon.ico'));
  assert.ok(robotsGetBody.includes('User-agent: Googlebot-Image'));
  assert.ok(robotsGetBody.includes('Sitemap: https://anidub-india-a1y.pages.dev/sitemap-index.xml'));
  assert.ok(robotsGetBody.includes('Sitemap: https://anidub-india-a1y.pages.dev/sitemap.xml'));
  assert.ok(robotsGetBody.includes('Sitemap: https://anidub-india-a1y.pages.dev/sitemap.txt'));

  // 7. Full-bleed favicons & manifest v3 wiring
  const faviconSvg = fs.readFileSync(path.join(process.cwd(), 'public/anidub-icon.svg'), 'utf-8');
  assert.ok(faviconSvg.includes('rx="0"'));
  assert.equal(fs.existsSync(path.join(process.cwd(), 'public/anidub-icon-48.png')), true);
  assert.equal(fs.existsSync(path.join(process.cwd(), 'public/anidub-icon-96.png')), true);
  assert.equal(fs.existsSync(path.join(process.cwd(), 'public/anidub-icon-192.png')), true);
  assert.equal(fs.existsSync(path.join(process.cwd(), 'public/anidub-icon-512.png')), true);
  assert.equal(fs.existsSync(path.join(process.cwd(), 'public/apple-touch-icon.png')), true);
  assert.equal(fs.existsSync(path.join(process.cwd(), 'public/favicon.ico')), true);

  const indexHtml = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf-8');
  assert.ok(indexHtml.includes('/anidub-icon.svg?v=3'));
  assert.ok(indexHtml.includes('/anidub-icon-48.png?v=3'));
  assert.ok(indexHtml.includes('/anidub-icon-96.png?v=3'));
  assert.ok(indexHtml.includes('/apple-touch-icon.png?v=3'));
  assert.ok(indexHtml.includes('/manifest.webmanifest?v=3'));
  assert.ok(indexHtml.includes('https://anidub.in/anidub-icon-512.png?v=3'));

  const manifest = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'public/manifest.webmanifest'), 'utf-8')
  );
  assert.equal(manifest.background_color, '#0B0914');
  assert.ok(manifest.icons.some((i: any) => i.src === '/anidub-icon-192.png?v=3' && i.purpose === 'any'));
  assert.ok(manifest.icons.some((i: any) => i.src === '/anidub-icon-192.png?v=3' && i.purpose === 'maskable'));
  assert.ok(manifest.icons.some((i: any) => i.src === '/anidub-icon-512.png?v=3' && i.purpose === 'any'));
  assert.ok(manifest.icons.some((i: any) => i.src === '/anidub-icon-512.png?v=3' && i.purpose === 'maskable'));
  assert.ok(manifest.icons.every((i: any) => i.purpose === 'any' || i.purpose === 'maskable'));
});

