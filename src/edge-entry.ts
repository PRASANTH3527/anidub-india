import { onRequest } from '../functions/api/[[route]]';
import { onRequest as onSitemapRequest } from '../functions/sitemap.xml';
import { ChatRoom } from './chat-room';
import { isApprovedOrigin } from './utils/auth';
import {
  applySeoMetaWithHtmlRewriter,
  buildRouteSeoMeta,
  parseLanguageFromPath,
  resolveAnimeSeoResponse,
  resolveLanguageSeoResponse,
} from './utils/seoMeta';
import {
  parseDubHubPath,
  resolveDubHubSeoResponse,
} from './utils/dubHubs';

import {
  buildStandardSecurityHeaders,
  withSecurityHeaders,
  type KVNamespace,
} from './server/routes/shared';

export { ChatRoom };

interface EdgeEnv {
  DB: any;
  ANIDUB_CACHE?: KVNamespace | null;
  CHAT_ROOM?: any;
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
  [key: string]: any;
}

const ROBOTS_TXT_BODY = [
  'User-agent: *',
  'Allow: /',
  'Disallow: /admin',
  'Disallow: /api/',
  '',
  'Sitemap: https://anidub.in/sitemap.xml',
  '',
].join('\n');

function getEdgeCorsHeaders(request: Request, env: EdgeEnv): Record<string, string> {
  const origin = request.headers.get('Origin') || request.headers.get('origin') || '';
  const resolvedOrigin =
    origin && isApprovedOrigin(origin, env)
      ? origin
      : 'https://anidub.in';

  return {
    Vary: 'Origin',
    'Access-Control-Allow-Origin': resolvedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Upgrade, Connection, x-device-id',
    'Access-Control-Allow-Credentials': 'true',
    ...buildStandardSecurityHeaders('api'),
  };
}

/**
 * Unified Cloudflare Worker entry-point for `wrangler deploy`.
 * Exports `ChatRoom` Durable Object, routes `/api/*`, `/ws*`, `/sitemap.xml`,
 * and `/robots.txt` requests, and injects dynamic SEO meta tags via
 * `HTMLRewriter` for `/anime/*`, `/dubbed-anime/*`, `/dubs/*`, `/free-dubbed-anime`,
 * `/ott/*`, `/explore`, and `/schedule` routes.
 */
export default {
  async fetch(
    request: Request,
    env: EdgeEnv,
    ctx?: { waitUntil?: (promise: Promise<unknown>) => void }
  ): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: getEdgeCorsHeaders(request, env),
      });
    }

    if (url.pathname === '/sitemap.xml') {
      return onSitemapRequest({
        request,
        env,
        waitUntil: ctx?.waitUntil ? (p) => ctx.waitUntil!(p) : undefined,
      });
    }

    if (url.pathname === '/robots.txt') {
      return new Response(request.method === 'HEAD' ? null : ROBOTS_TXT_BODY, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
          ...buildStandardSecurityHeaders('api'),
        },
      });
    }

    if (
      url.pathname === '/api' ||
      url.pathname.startsWith('/api/') ||
      url.pathname === '/ws' ||
      url.pathname.startsWith('/ws/')
    ) {
      return onRequest({
        request,
        env,
        waitUntil: ctx?.waitUntil ? (p) => ctx.waitUntil!(p) : undefined,
      });
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      const isGetOrHead = request.method === 'GET' || request.method === 'HEAD';
      const fetchIndexHtml = () =>
        env.ASSETS!.fetch(
          new Request(new URL('/index.html', url.origin), {
            method: 'GET',
            headers: request.headers,
          })
        );

      if (isGetOrHead && url.pathname.startsWith('/anime/')) {
        const idOrSlug = decodeURIComponent(
          url.pathname.replace(/^\/anime\//, '').split('/')[0] || ''
        ).trim();
        const baseRes = await fetchIndexHtml();
        try {
          return withSecurityHeaders(
            await resolveAnimeSeoResponse({
              request,
              db: env.DB ?? null,
              idOrSlug,
              baseHtmlResponse: baseRes,
            }),
            'page'
          );
        } catch {
          return withSecurityHeaders(baseRes, 'page');
        }
      }

      if (isGetOrHead && url.pathname.startsWith('/dubbed-anime/')) {
        const parsedLang = parseLanguageFromPath(url.pathname);
        if (parsedLang) {
          const baseRes = await fetchIndexHtml();
          try {
            return withSecurityHeaders(
              resolveLanguageSeoResponse({
                request,
                languageSlug: parsedLang.slug,
                baseHtmlResponse: baseRes,
              }),
              'page'
            );
          } catch {
            return withSecurityHeaders(baseRes, 'page');
          }
        }
      }

      if (isGetOrHead && parseDubHubPath(url.pathname)) {
        const baseRes = await fetchIndexHtml();
        try {
          return withSecurityHeaders(
            await resolveDubHubSeoResponse({
              request,
              db: env.DB ?? null,
              baseHtmlResponse: baseRes,
            }),
            'page'
          );
        } catch {
          return withSecurityHeaders(baseRes, 'page');
        }
      }

      if (isGetOrHead && (url.pathname === '/explore' || url.pathname === '/schedule')) {
        const baseRes = await fetchIndexHtml();
        try {
          const requestedLocale = url.searchParams.get('lang') || url.searchParams.get('locale');
          const routeMeta = buildRouteSeoMeta(url.pathname, url.origin, requestedLocale);
          return withSecurityHeaders(applySeoMetaWithHtmlRewriter(baseRes, routeMeta), 'page');
        } catch {
          return withSecurityHeaders(baseRes, 'page');
        }
      }

      const assetResponse = await env.ASSETS.fetch(request);
      const assetContentType = assetResponse.headers.get('content-type') || '';
      return assetContentType.includes('text/html')
        ? withSecurityHeaders(assetResponse, 'page')
        : assetResponse;
    }

    return new Response(JSON.stringify({ ok: false, error: 'Static assets binding (ASSETS) is not configured.' }), {
      status: 404,
      headers: {
        'Content-Type': 'application/json',
        ...getEdgeCorsHeaders(request, env),
      },
    });
  },
};
