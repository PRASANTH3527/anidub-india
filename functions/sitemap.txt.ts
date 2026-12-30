import {
  buildDynamicSitemapTxt,
  buildMinimalSitemapTxt,
  type SitemapAnimeRow,
} from '../src/utils/seoMeta';
import {
  buildPublicLiveSqlClause,
  getAnimeModerationCapabilities,
} from '../src/utils/moderationStatus';
import { withEdgeCache } from './api/_utils/edgeCache';
import type { PagesSitemapContext } from './sitemap.xml';

const SITEMAP_TXT_BASE_HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
};

function createSitemapTxtResponse(
  body: string,
  cacheControl: string,
  isHead = false
): Response {
  return new Response(isHead ? null : body, {
    status: 200,
    headers: {
      ...SITEMAP_TXT_BASE_HEADERS,
      'Cache-Control': cacheControl,
    },
  });
}

function getSafeRequestOrigin(request: Request): string | undefined {
  try {
    return new URL(request.url).origin;
  } catch {
    return undefined;
  }
}

export async function onRequest(context: PagesSitemapContext): Promise<Response> {
  const { request, env, waitUntil } = context;

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: {
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const origin = getSafeRequestOrigin(request);
  const publicSiteUrl =
    typeof env?.PUBLIC_SITE_URL === 'string' && env.PUBLIC_SITE_URL.trim()
      ? env.PUBLIC_SITE_URL.trim()
      : undefined;

  try {
    return await withEdgeCache(
      request,
      { waitUntil, scopeKey: env?.DB ?? null },
      async () => {
        let animeRows: SitemapAnimeRow[] = [];
        let hadDbError = false;

        if (env?.DB && typeof env.DB.prepare === 'function') {
          try {
            const caps = await getAnimeModerationCapabilities(env.DB);
            const liveClause = buildPublicLiveSqlClause(caps);

            let result: { results?: SitemapAnimeRow[] } | null = null;
            try {
              result = await env.DB.prepare(
                `SELECT id, slug, updated_at, created_at FROM anime WHERE ${liveClause} ORDER BY id DESC`
              ).all<SitemapAnimeRow>();
            } catch {
              result = await env.DB.prepare(
                `SELECT id, slug, created_at FROM anime WHERE ${liveClause} ORDER BY id DESC`
              ).all<SitemapAnimeRow>();
            }
            if (Array.isArray(result?.results)) {
              animeRows = result.results;
            }
          } catch {
            hadDbError = true;
            animeRows = [];
          }
        }

        const body =
          hadDbError && animeRows.length === 0
            ? buildMinimalSitemapTxt(origin, publicSiteUrl)
            : buildDynamicSitemapTxt(animeRows, origin, publicSiteUrl);

        // Return full body so edge cache never stores an empty body from HEAD requests;
        // withEdgeCache strips the body on HEAD responses when serving the client.
        return createSitemapTxtResponse(
          body,
          hadDbError ? 'no-store' : 'public, max-age=3600',
          hadDbError && request.method === 'HEAD'
        );
      }
    );
  } catch {
    return createSitemapTxtResponse(
      buildMinimalSitemapTxt(origin, publicSiteUrl),
      'no-store',
      request.method === 'HEAD'
    );
  }
}

export async function onRequestHead(context: PagesSitemapContext): Promise<Response> {
  const res = await onRequest({
    ...context,
    request: new Request(context.request.url, {
      method: 'HEAD',
      headers: context.request.headers,
    }),
  });
  const headers = new Headers(res.headers);
  headers.set('Content-Type', 'text/plain; charset=utf-8');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Robots-Tag', 'noindex');
  return new Response(null, { status: 200, headers });
}
