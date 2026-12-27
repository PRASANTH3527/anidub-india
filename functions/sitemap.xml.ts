import {
  buildDynamicSitemapXml,
  buildMinimalSitemapXml,
  resolveCanonicalOrigin,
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

export interface KvSitemapLike {
  get?: (key: string, type?: 'text') => Promise<string | null>;
  put?: (
    key: string,
    value: string,
    options?: { expirationTtl?: number }
  ) => Promise<void>;
}

export interface PagesSitemapContext {
  request: Request;
  env: {
    DB?: D1SitemapDbLike | null;
    ANIDUB_CACHE?: KvSitemapLike | null;
    PUBLIC_SITE_URL?: string | null;
  };
  waitUntil?: (promise: Promise<unknown>) => void;
}

const SITEMAP_KV_TTL_SECONDS = 3600;
const utf8Encoder = new TextEncoder();

const SITEMAP_XML_BASE_HEADERS = {
  'Content-Type': 'application/xml; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
};

function getUtf8ByteLength(value: string): string {
  return String(utf8Encoder.encode(value).byteLength);
}

function getSitemapKvKey(canonicalOrigin: string): string {
  return `sitemap:xml:v1:${canonicalOrigin}`;
}

function createSitemapResponse(
  xml: string,
  cacheControl: string,
  isHead = false
): Response {
  return new Response(isHead ? null : xml, {
    status: 200,
    headers: {
      ...SITEMAP_XML_BASE_HEADERS,
      'Content-Length': getUtf8ByteLength(xml),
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
  const canonicalOrigin = resolveCanonicalOrigin(origin, publicSiteUrl);
  const kvKey = getSitemapKvKey(canonicalOrigin);
  const kv = env?.ANIDUB_CACHE;

  try {
    return await withEdgeCache(
      request,
      { waitUntil, scopeKey: env?.DB ?? null },
      async () => {
        // 1. Fast path: serve pre-built XML straight from ANIDUB_CACHE KV (sub-50ms edge hit)
        if (kv && typeof kv.get === 'function') {
          try {
            const cachedXml = await kv.get(kvKey, 'text');
            if (
              typeof cachedXml === 'string' &&
              cachedXml.trimStart().startsWith('<?xml') &&
              cachedXml.includes('<urlset')
            ) {
              return createSitemapResponse(cachedXml, 'public, max-age=3600', false);
            }
          } catch {
            // Silently fall back to D1 if KV read fails
          }
        }

        // 2. Cold build from D1 (single lean query, no translations join)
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

        const xml =
          hadDbError && animeRows.length === 0
            ? buildMinimalSitemapXml(origin, publicSiteUrl)
            : buildDynamicSitemapXml(animeRows, origin, undefined, publicSiteUrl);

        // 3. Persist valid XML in ANIDUB_CACHE KV for 1 hour (never cache error fallback)
        if (!hadDbError && kv && typeof kv.put === 'function') {
          const kvPutTask = Promise.resolve()
            .then(() =>
              kv.put!(kvKey, xml, { expirationTtl: SITEMAP_KV_TTL_SECONDS })
            )
            .catch(() => {
              // Silent fallback if KV write fails
            });
          if (typeof waitUntil === 'function') {
            try {
              waitUntil(kvPutTask);
            } catch {
              await kvPutTask;
            }
          } else {
            await kvPutTask;
          }
        }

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
  headers.set('X-Robots-Tag', 'noindex');
  return new Response(null, { status: 200, headers });
}

