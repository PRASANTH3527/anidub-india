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
  RewriterCtor?: HTMLRewriterConstructorLike;
}

const STATIC_ASSET_EXTENSIONS_RE =
  /\.(?:js|mjs|cjs|css|png|jpg|jpeg|webp|gif|svg|ico|woff|woff2|ttf|otf|eot|json|webmanifest|txt|xml|map|mp4|webm)$/i;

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
  const { request, env, next, RewriterCtor } = context;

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
          const hubRes = await resolveDubHubSeoResponse({
            request,
            db: (env?.DB as unknown as D1DubHubDbLike | null) ?? null,
            baseHtmlResponse: res,
            RewriterCtor,
            publicSiteUrl,
          });
          return withSecurityHeaders(hubRes, 'page');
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
            | { get?: (key: string, type?: string) => Promise<unknown> }
            | null
            | undefined;

          if (kvBinding && typeof kvBinding.get === 'function') {
            for (const kvKey of ['cache:catalog:p1:l24', 'cache:catalog']) {
              try {
                const cached = (await kvBinding.get(kvKey, 'json')) as { data?: unknown } | null;
                if (cached && Array.isArray(cached.data) && cached.data.length > 0) {
                  previewItems = cached.data.slice(0, 24) as Array<{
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

        return withSecurityHeaders(
          applySeoMetaWithHtmlRewriter(
            res,
            {
              ...routeMeta,
              ...(noscriptHtml ? { noscriptHtml } : {}),
            },
            RewriterCtor
          ),
          'page'
        );
      } catch {
        return withSecurityHeaders(res, 'page');
      }
    }
    return withSecurityHeaders(res, 'page');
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
    return withSecurityHeaders(baseHtmlResponse, 'page');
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
    const seoRes = await resolveAnimeSeoResponse({
      request,
      db: env?.DB ?? null,
      idOrSlug,
      baseHtmlResponse,
      RewriterCtor,
      publicSiteUrl,
      sameAsUrls,
    });
    return withSecurityHeaders(seoRes, 'page');
  } catch {
    return withSecurityHeaders(baseHtmlResponse, 'page');
  }
}
