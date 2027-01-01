import {
  type D1SeoDbLike,
  type HTMLRewriterConstructorLike,
  resolveAnimeSeoResponse,
} from '../src/utils/seoMeta';
import type { D1DubHubDbLike } from '../src/utils/dubHubs';
import { withSecurityHeaders } from '../src/server/routes/shared';

export interface PagesMiddlewareContext {
  request: Request;
  env: {
    DB?: D1SeoDbLike | null;
    ASSETS?: { fetch: (request: Request | string) => Promise<Response> };
    [key: string]: unknown;
  };
  next: () => Promise<Response>;
  waitUntil?: (promise: Promise<unknown>) => void;
  RewriterCtor?: HTMLRewriterConstructorLike;
}

const STATIC_ASSET_EXTENSIONS_RE =
  /\.(?:js|mjs|cjs|css|png|jpg|jpeg|webp|gif|svg|ico|woff|woff2|ttf|otf|eot|json|webmanifest|txt|xml|map|mp4|webm)$/i;

const KNOWN_EXACT_SPA_ROUTES = new Set<string>([
  '/',
  '/home',
  '/explore',
  '/catalog',
  '/personal-tracker',
  '/watchlist',
  '/library',
  '/schedule',
  '/privacy',
  '/privacy-policy',
  '/terms',
  '/terms-of-service',
  '/copyright',
  '/dmca',
  '/takedown',
  '/feedback',
  '/compare',
  '/submit',
  '/dub-radar',
  '/radar',
  '/dub-requests',
  '/requests',
  '/chat',
  '/hub',
  '/community',
  '/tierlist',
  '/tier-list',
  '/recommendations',
  '/for-you',
  '/profile',
  '/admin',
]);

export function isKnownSpaRoute(pathname: string): boolean {
  const clean = (pathname || '/').split(/[?#]/)[0].toLowerCase().replace(/\/+$/, '') || '/';
  if (KNOWN_EXACT_SPA_ROUTES.has(clean)) return true;
  if (clean.startsWith('/admin/')) return true;
  if (/^\/u\/[^/]+$/.test(clean)) return true;
  if (/^\/shared\/[^/]+$/.test(clean)) return true;
  if (/^\/list\/[^/]+$/.test(clean)) return true;
  return false;
}

/**
 * Cloudflare Pages Middleware (`functions/_middleware.ts`).
 * - Passes through `/api/*`, `/ws*`, `/sitemap.xml`, `/robots.txt`, and static assets untouched.
 * - For HTML document requests hitting `/anime/:idOrSlug`, queries Cloudflare D1 (`anime`,
 *   `anime_user_ratings`, `anime_dub_matrix`, `anime_translations`) and injects dynamic
 *   `<title>`, `<meta name="description">`, Open Graph, and Twitter Card tags via `HTMLRewriter`.
 * - Wraps all D1 lookups and HTML rewriting in a safe `try/catch` so it falls back to
 *   the default `index.html` response with zero 500 errors.
 */
export async function onRequest(context: PagesMiddlewareContext): Promise<Response> {
  const { request, env, next, waitUntil, RewriterCtor } = context;

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return next();
  }

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return next();
  }

  const pathname = url.pathname;
  const normalizedLowerPath = pathname.toLowerCase().replace(/\/+$/, '') || '/';

  // Never intercept API routes, WebSockets, sitemaps, robots.txt, or static asset files
  if (
    normalizedLowerPath === '/api' ||
    normalizedLowerPath.startsWith('/api/') ||
    normalizedLowerPath === '/ws' ||
    normalizedLowerPath.startsWith('/ws/') ||
    normalizedLowerPath === '/sitemap.xml' ||
    normalizedLowerPath === '/sitemap-index.xml' ||
    normalizedLowerPath === '/sitemap.txt' ||
    normalizedLowerPath === '/robots.txt' ||
    STATIC_ASSET_EXTENSIONS_RE.test(normalizedLowerPath)
  ) {
    return next();
  }

  const publicSiteUrl =
    typeof env?.PUBLIC_SITE_URL === 'string' && env.PUBLIC_SITE_URL.trim()
      ? env.PUBLIC_SITE_URL.trim()
      : undefined;

  const {
    applySeoMetaWithHtmlRewriter,
    buildCatalogNoScriptFallbackHtml,
    buildRouteSeoMeta,
    extractConfiguredSameAsUrls,
  } = await import('../src/utils/seoMeta');
  const sameAsUrls = extractConfiguredSameAsUrls(env);

  const canUseEdgeCache =
    request.method === 'GET' &&
    !request.headers.get('Authorization') &&
    !url.searchParams.has('fresh') &&
    !url.searchParams.has('_t');
  const edgeCache =
    canUseEdgeCache && typeof (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default?.match === 'function'
      ? (globalThis as unknown as { caches: { default: Cache } }).caches.default
      : null;
  let edgeCacheKey: Request | null = null;
  if (edgeCache) {
    try {
      const qver = await (
        env?.ANIDUB_CACHE as { get?: (key: string, type?: 'text') => Promise<string | null> } | null | undefined
      )?.get?.('cache:catalog:qver', 'text');
      const normalizedCachePath = url.pathname.replace(/\/+$/, '') || '/';
      const keyUrl = new URL(normalizedCachePath, url.origin);
      const langParam = url.searchParams.get('lang') || url.searchParams.get('locale');
      if (langParam) keyUrl.searchParams.set('lang', langParam.trim().toLowerCase());
      keyUrl.searchParams.set('__qver', typeof qver === 'string' && qver.trim() ? qver.trim() : '0');
      edgeCacheKey = new Request(keyUrl.toString(), { method: 'GET' });
      const cachedResp = await edgeCache.match(edgeCacheKey);
      if (cachedResp) {
        const hitHeaders = new Headers(cachedResp.headers);
        hitHeaders.set('X-AniDub-Edge-HTML', 'HIT');
        return new Response(cachedResp.body, {
          status: cachedResp.status,
          statusText: cachedResp.statusText,
          headers: hitHeaders,
        });
      }
    } catch {
      edgeCacheKey = null;
    }
  }

  const storeInEdgeCache = async (response: Response): Promise<Response> => {
    if (!edgeCache || !edgeCacheKey || response.status !== 200) return response;
    if (response.headers.get('X-AniDub-Edge-HTML') === 'HIT') return response;
    const ct = (response.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('text/html')) return response;
    const vary = (response.headers.get('vary') || '').trim();
    if (vary === '*') return response;
    const headers = new Headers(response.headers);
    headers.delete('Set-Cookie');
    headers.set('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
    headers.set('X-AniDub-Edge-HTML', 'MISS');
    const cacheableResp = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
    const putTask = edgeCache.put(edgeCacheKey, cacheableResp.clone()).catch(() => {});
    if (typeof waitUntil === 'function') {
      try {
        waitUntil(putTask);
      } catch {
        await putTask;
      }
    } else {
      await putTask;
    }
    return cacheableResp;
  };

  const animeRouteMatch = pathname.match(/^\/anime\/([^/]+)\/?$/i);
  if (!animeRouteMatch) {
    const res = await next();
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return res;
    if (res.headers.get('X-AniDub-Seo') !== '1') {
      try {
        const { parseDubHubPath, resolveDubHubSeoResponse } = await import(
          '../src/utils/dubHubs'
        );
        const hubRoute = parseDubHubPath(pathname);
        if (hubRoute) {
          const kvBinding = env?.ANIDUB_CACHE as
            | {
                get?: {
                  <T = unknown>(key: string, type: 'json'): Promise<T | null>;
                  (key: string, type?: 'text'): Promise<string | null>;
                };
                put?: (key: string, value: string, options?: { expirationTtl?: number }) => Promise<void>;
              }
            | null
            | undefined;
          const hubRes = await resolveDubHubSeoResponse({
            request,
            db: (env?.DB as unknown as D1DubHubDbLike | null) ?? null,
            kv: kvBinding ?? null,
            waitUntil,
            baseHtmlResponse: res,
            RewriterCtor,
            publicSiteUrl,
          });
          return storeInEdgeCache(withSecurityHeaders(hubRes, 'page'));
        }

        const { parseLanguageFromPath, buildNotFoundSeoMeta } = await import('../src/utils/seoMeta');
        const langMatch = parseLanguageFromPath(pathname);
        if (!langMatch && !isKnownSpaRoute(pathname)) {
          const notFoundMeta = buildNotFoundSeoMeta(url.origin, pathname, publicSiteUrl);
          return withSecurityHeaders(
            applySeoMetaWithHtmlRewriter(res, notFoundMeta, RewriterCtor),
            'page'
          );
        }

        const requestedLocale = url.searchParams.get('lang') || url.searchParams.get('locale');
        const routeMeta = buildRouteSeoMeta(
          pathname,
          url.origin,
          requestedLocale,
          publicSiteUrl,
          sameAsUrls
        );

        const cleanPath = pathname.replace(/\/+$/, '') || '/';
        let noscriptHtml = routeMeta.noscriptHtml;
        if (cleanPath === '/' || cleanPath === '/explore') {
          let previewItems: Array<{ id?: unknown; slug?: unknown; title?: unknown; languages?: unknown }> = [];
          const kvBinding = env?.ANIDUB_CACHE as
            | {
                get?: (key: string, type?: string) => Promise<unknown>;
                put?: (key: string, value: string, options?: { expirationTtl?: number }) => Promise<void>;
              }
            | null
            | undefined;

          if (kvBinding && typeof kvBinding.get === 'function') {
            for (const kvKey of [
              'cache:catalog:p1:l24',
              'cache:catalog',
              'cache:catalog:index',
              'cache:seo:home_preview',
            ]) {
              try {
                const cached = (await kvBinding.get(kvKey, 'json')) as
                  | { data?: unknown }
                  | Array<unknown>
                  | null;
                const list = Array.isArray(cached)
                  ? cached
                  : cached && Array.isArray(cached.data)
                    ? cached.data
                    : null;
                if (list && list.length > 0) {
                  previewItems = list.slice(0, 24) as Array<{
                    id?: unknown;
                    slug?: unknown;
                    title?: unknown;
                    languages?: unknown;
                  }>;
                  break;
                }
              } catch {
                // ignore KV errors and fall back to D1
              }
            }
          }

          if (
            previewItems.length === 0 &&
            env?.DB &&
            typeof (env.DB as unknown as { prepare?: unknown }).prepare === 'function'
          ) {
            try {
              const { buildPublicLiveSqlClause, getAnimeModerationCapabilities } = await import(
                '../src/utils/moderationStatus'
              );
              const d1 = env.DB as unknown as D1DubHubDbLike;
              const caps = await getAnimeModerationCapabilities(d1);
              const liveClause = buildPublicLiveSqlClause(caps);
              const result = await d1
                .prepare(
                  `SELECT id, slug, title, languages FROM anime WHERE ${liveClause} ORDER BY popularity DESC, rating DESC LIMIT 24`
                )
                .all<Record<string, unknown>>();
              if (Array.isArray(result?.results)) {
                previewItems = result.results;
                if (previewItems.length > 0 && kvBinding && typeof kvBinding.put === 'function') {
                  const putTask = Promise.resolve()
                    .then(() =>
                      kvBinding.put!(
                        'cache:seo:home_preview',
                        JSON.stringify(previewItems),
                        { expirationTtl: 21600 }
                      )
                    )
                    .catch(() => {});
                  if (typeof waitUntil === 'function') {
                    try {
                      waitUntil(putTask);
                    } catch {
                      await putTask;
                    }
                  } else {
                    await putTask;
                  }
                }
              }
            } catch {
              previewItems = [];
            }
          }

          const navLinks = [
            { label: 'Tamil Dubbed Anime', path: '/tamil-dubbed-anime' },
            { label: 'Hindi Dubbed Anime', path: '/hindi-dubbed-anime' },
            { label: 'Telugu Dubbed Anime', path: '/telugu-dubbed-anime' },
            { label: 'Malayalam Dubbed Anime', path: '/malayalam-dubbed-anime' },
            { label: 'Kannada Dubbed Anime', path: '/kannada-dubbed-anime' },
            { label: 'Crunchyroll Dubs', path: '/crunchyroll-dubbed-anime' },
            { label: 'Sony LIV Dubs', path: '/sonyliv-dubbed-anime' },
            { label: 'Netflix Dubs', path: '/netflix-dubbed-anime' },
            { label: 'Prime Video Dubs', path: '/prime-video-dubbed-anime' },
            { label: 'JioHotstar Dubs', path: '/jiohotstar-dubbed-anime' },
          ];
          noscriptHtml = buildCatalogNoScriptFallbackHtml(
            cleanPath === '/explore' ? 'Explore Official Indian-Language Anime' : 'AniDub India — Official Indian-Language Anime Catalog',
            routeMeta.description,
            previewItems,
            navLinks
          );
        }

        return storeInEdgeCache(
          withSecurityHeaders(
            applySeoMetaWithHtmlRewriter(
              res,
              {
                ...routeMeta,
                ...(noscriptHtml ? { noscriptHtml } : {}),
              },
              RewriterCtor
            ),
            'page'
          )
        );
      } catch {
        return withSecurityHeaders(res, 'page');
      }
    }
    return storeInEdgeCache(withSecurityHeaders(res, 'page'));
  }

  let baseHtmlResponse: Response | null = null;
  try {
    if (typeof next === 'function') {
      baseHtmlResponse = await next();
    } else if (env?.ASSETS && typeof env.ASSETS.fetch === 'function') {
      baseHtmlResponse = await env.ASSETS.fetch(
        new Request(new URL('/index.html', url.origin), {
          method: 'GET',
          headers: request.headers,
        })
      );
    }
  } catch {
    if (env?.ASSETS && typeof env.ASSETS.fetch === 'function') {
      try {
        baseHtmlResponse = await env.ASSETS.fetch(
          new Request(new URL('/index.html', url.origin), {
            method: 'GET',
            headers: request.headers,
          })
        );
      } catch {
        baseHtmlResponse = null;
      }
    }
  }

  if (!baseHtmlResponse) {
    return new Response('HTML entrypoint not found', { status: 404 });
  }

  // Never rewrite non-HTML responses (e.g., XML or plain text)
  const baseContentType = (baseHtmlResponse.headers.get('content-type') || '').toLowerCase();
  if (baseContentType && !baseContentType.includes('text/html')) {
    return baseHtmlResponse;
  }

  // Avoid duplicate rewriting if downstream route handler (`functions/anime/[id].ts`) already rewrote the HTML
  if (baseHtmlResponse.headers.get('X-AniDub-Seo') === '1') {
    return storeInEdgeCache(withSecurityHeaders(baseHtmlResponse, 'page'));
  }

  let idOrSlug = '';
  try {
    idOrSlug = decodeURIComponent(animeRouteMatch[1] || '').trim();
  } catch {
    idOrSlug = String(animeRouteMatch[1] || '').trim();
  }

  if (!idOrSlug) {
    return withSecurityHeaders(baseHtmlResponse, 'page');
  }

  try {
    const kvBinding = env?.ANIDUB_CACHE as
      | {
          get?: {
            <T = unknown>(key: string, type: 'json'): Promise<T | null>;
            (key: string, type?: 'text'): Promise<string | null>;
          };
          put?: (key: string, value: string, options?: { expirationTtl?: number }) => Promise<void>;
        }
      | null
      | undefined;
    const seoRes = await resolveAnimeSeoResponse({
      request,
      db: env?.DB ?? null,
      kv: kvBinding ?? null,
      waitUntil,
      idOrSlug,
      baseHtmlResponse,
      RewriterCtor,
      publicSiteUrl,
      sameAsUrls,
    });
    return storeInEdgeCache(withSecurityHeaders(seoRes, 'page'));
  } catch {
    return withSecurityHeaders(baseHtmlResponse, 'page');
  }
}
