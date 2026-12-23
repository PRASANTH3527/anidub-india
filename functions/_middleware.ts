import {
  type D1SeoDbLike,
  type HTMLRewriterConstructorLike,
  resolveAnimeSeoResponse,
} from '../src/utils/seoMeta';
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

  // Never intercept API routes, WebSockets, sitemaps, or static asset files
  if (
    pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname === '/ws' ||
    pathname.startsWith('/ws/') ||
    pathname === '/sitemap.xml' ||
    pathname === '/robots.txt' ||
    STATIC_ASSET_EXTENSIONS_RE.test(pathname)
  ) {
    return next();
  }

  const publicSiteUrl =
    typeof env?.PUBLIC_SITE_URL === 'string' && env.PUBLIC_SITE_URL.trim()
      ? env.PUBLIC_SITE_URL.trim()
      : undefined;

  const animeRouteMatch = pathname.match(/^\/anime\/([^/]+)\/?$/i);
  if (!animeRouteMatch) {
    const res = await next();
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return res;
    if (publicSiteUrl && res.headers.get('X-AniDub-Seo') !== '1') {
      try {
        const { applySeoMetaWithHtmlRewriter, buildRouteSeoMeta } = await import(
          '../src/utils/seoMeta'
        );
        const requestedLocale = url.searchParams.get('lang') || url.searchParams.get('locale');
        const routeMeta = buildRouteSeoMeta(pathname, url.origin, requestedLocale, publicSiteUrl);
        return withSecurityHeaders(
          applySeoMetaWithHtmlRewriter(res, routeMeta, RewriterCtor),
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
    });
    return withSecurityHeaders(seoRes, 'page');
  } catch {
    return withSecurityHeaders(baseHtmlResponse, 'page');
  }
}
