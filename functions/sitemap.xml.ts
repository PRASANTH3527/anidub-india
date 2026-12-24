import {
  buildDynamicSitemapXml,
  buildMinimalSitemapXml,
  type SitemapAnimeRow,
} from '../src/utils/seoMeta';
import {
  buildPublicLiveSqlClause,
  getAnimeModerationCapabilities,
} from '../src/utils/moderationStatus';
import { withEdgeCache } from './api/_utils/edgeCache';

export interface D1SitemapDbLike {
  prepare: (sql: string) => {
    all: <T = Record<string, unknown>>() => Promise<{ results?: T[] }>;
  };
}

export interface PagesSitemapContext {
  request: Request;
  env: {
    DB?: D1SitemapDbLike | null;
    PUBLIC_SITE_URL?: string | null;
  };
  waitUntil?: (promise: Promise<unknown>) => void;
}

const SITEMAP_XML_BASE_HEADERS = {
  'Content-Type': 'application/xml; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
};

function createSitemapResponse(
  xml: string,
  cacheControl: string,
  isHead = false
): Response {
  return new Response(isHead ? null : xml, {
    status: 200,
    headers: {
      ...SITEMAP_XML_BASE_HEADERS,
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
        const publishedTranslationsByAnimeId = new Map<string, string[]>();

        if (env?.DB && typeof env.DB.prepare === 'function') {
          try {
            const caps = await getAnimeModerationCapabilities(env.DB);
            const liveClause = buildPublicLiveSqlClause(caps);
            const aliasedLiveClause = buildPublicLiveSqlClause(caps, 'a');

            try {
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

            if (!hadDbError) {
              try {
                const trResult = await env.DB.prepare(
                  `SELECT at.anime_id, at.locale FROM anime_translations at INNER JOIN anime a ON CAST(a.id AS TEXT) = at.anime_id WHERE ${aliasedLiveClause} AND at.translation_status = 'published'`
                ).all<{ anime_id?: string | number; locale?: string }>();
                for (const tr of trResult?.results || []) {
                  const aId =
                    tr?.anime_id !== undefined && tr?.anime_id !== null
                      ? String(tr.anime_id)
                      : '';
                  const loc =
                    typeof tr?.locale === 'string' ? tr.locale.trim().toLowerCase() : '';
                  if (!aId || !loc) continue;
                  const list = publishedTranslationsByAnimeId.get(aId) || [];
                  if (!list.includes(loc)) list.push(loc);
                  publishedTranslationsByAnimeId.set(aId, list);
                }
              } catch {
                // Gracefully omit localized sitemap alternates if anime_translations is not yet migrated
              }
            }
          } catch {
            hadDbError = true;
            animeRows = [];
          }
        }

        const xml = hadDbError && animeRows.length === 0
          ? buildMinimalSitemapXml(origin, publicSiteUrl)
          : buildDynamicSitemapXml(
              animeRows,
              origin,
              publishedTranslationsByAnimeId,
              publicSiteUrl
            );

        // Return full XML body so edge cache never stores an empty body from HEAD requests;
        // withEdgeCache strips the body on HEAD responses when serving the client.
        return createSitemapResponse(
          xml,
          hadDbError ? 'no-store' : 'public, max-age=3600',
          hadDbError && request.method === 'HEAD'
        );
      }
    );
  } catch {
    return createSitemapResponse(
      buildMinimalSitemapXml(origin, publicSiteUrl),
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
  headers.set('Content-Type', 'application/xml; charset=utf-8');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(null, { status: 200, headers });
}

