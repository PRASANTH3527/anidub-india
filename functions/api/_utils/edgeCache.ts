/**
 * Cloudflare Free-Tier Edge Cache Helper (`caches.default`)
 *
 * STRICT PRIVACY & SAFETY GUARANTEES:
 * - NEVER caches any request with an `Authorization` header.
 * - NEVER caches private/authenticated routes (`/api/social/*`, `/api/admin/*`,
 *   `/api/profiles/me`, `/api/watchlist*`, `/api/progress*`, `/api/community/chat/*`,
 *   or `tab=following`).
 * - ONLY caches explicitly allowlisted public `GET`/`HEAD` endpoints.
 * - Adds `X-AniDub-Cache: HIT | MISS | BYPASS` observability header and `ETag` (`304 Not Modified`) support.
 */

import { invalidatePublicCatalogMemoryCaches } from '../../../src/server/routes/animeRoutes';
import { invalidateAnalyticsEdgeCache } from '../../../src/server/routes/analyticsRoutes';
import { invalidateSeoMetaMemoryCache } from '../../../src/utils/seoMeta';

export type EdgeCacheStatus = 'HIT' | 'MISS' | 'BYPASS';

export interface PublicCachePolicy {
  cacheable: boolean;
  sMaxAge: number;
  maxAge: number;
  staleWhileRevalidate: number;
  cacheControl: string;
  reason?: string;
}

export interface EdgeCacheLike {
  match: (request: Request | string) => Promise<Response | undefined>;
  put: (request: Request | string, response: Response) => Promise<void>;
  delete: (request: Request | string) => Promise<boolean>;
}

interface StoredCacheEntry {
  body: string;
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  expiresAt: number;
}

const HARMLESS_TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
  'ref',
]);

const PRIVATE_PATH_PREFIXES = [
  '/api/social/',
  '/api/admin/',
  '/api/profiles/me',
  '/api/watchlist',
  '/api/personal-anime',
  '/api/progress',
  '/api/watch-progress',
  '/api/follows',
  '/api/alerts',
  '/api/notifications',
  '/api/user/',
  '/api/chat',
  '/api/community/chat',
  '/api/community/blocks',
  '/api/community/posts/saved',
  '/api/config',
  '/api/auth-config',
  '/api/rate',
  '/api/track',
  '/api/analytics',
  '/api/telegram',
  '/api/cloudflare',
  '/api/upload',
  '/api/report',
  '/api/feedback',
];

// Scoped per-DB fallback cache for local dev & unit tests where globalThis.caches.default is absent.
// Scoping by DB object reference via WeakMap prevents cross-test state pollution when tests create fresh DB instances.
const fallbackCacheByScope = new WeakMap<object, Map<string, StoredCacheEntry>>();
const globalFallbackCache = new Map<string, StoredCacheEntry>();

let customEdgeCacheOverride: EdgeCacheLike | null = null;

export function setEdgeCacheStorageForTests(storage: EdgeCacheLike | null): void {
  customEdgeCacheOverride = storage;
}

export function clearFallbackEdgeCache(scopeKey?: object | null): void {
  if (scopeKey && fallbackCacheByScope.has(scopeKey)) {
    fallbackCacheByScope.get(scopeKey)?.clear();
  }
  globalFallbackCache.clear();
  invalidatePublicCatalogMemoryCaches(scopeKey);
  invalidateSeoMetaMemoryCache(scopeKey);
  invalidateAnalyticsEdgeCache();
}

function getScopedFallbackMap(scopeKey?: object | null): Map<string, StoredCacheEntry> {
  if (!scopeKey || typeof scopeKey !== 'object') {
    return globalFallbackCache;
  }
  let map = fallbackCacheByScope.get(scopeKey);
  if (!map) {
    map = new Map<string, StoredCacheEntry>();
    fallbackCacheByScope.set(scopeKey, map);
  }
  return map;
}

function getNativeEdgeCache(): EdgeCacheLike | null {
  if (customEdgeCacheOverride) return customEdgeCacheOverride;
  try {
    const cfCaches = (globalThis as unknown as { caches?: { default?: EdgeCacheLike } }).caches;
    if (cfCaches?.default && typeof cfCaches.default.match === 'function') {
      return cfCaches.default;
    }
  } catch {
    // Ignore in environments where globalThis.caches throws
  }
  return null;
}

/**
 * Normalizes a request URL into a canonical Cloudflare Edge Cache key URL:
 * - Lowercases host and pathname (removes trailing slash except root)
 * - Strips harmless marketing/tracking parameters
 * - Sorts query parameters deterministically
 */
export function normalizeEdgeCacheKey(rawUrl: string | URL): URL {
  const parsed = typeof rawUrl === 'string' ? new URL(rawUrl, 'https://anidub.in') : new URL(rawUrl.toString());
  const canonical = new URL('https://anidub.in');
  canonical.protocol = 'https:';
  canonical.hostname = (parsed.hostname || 'anidub.in').toLowerCase();
  if (parsed.port) {
    canonical.port = parsed.port;
  }

  let cleanPath = parsed.pathname.toLowerCase();
  if (cleanPath.length > 1 && cleanPath.endsWith('/')) {
    cleanPath = cleanPath.replace(/\/+$/, '');
  }
  canonical.pathname = cleanPath;

  const entries: Array<[string, string]> = [];
  parsed.searchParams.forEach((value, key) => {
    const lowerKey = key.toLowerCase();
    if (HARMLESS_TRACKING_PARAMS.has(lowerKey) || lowerKey.startsWith('utm_')) {
      return;
    }
    entries.push([key, value]);
  });

  entries.sort((a, b) => {
    const keyCmp = a[0].localeCompare(b[0]);
    return keyCmp !== 0 ? keyCmp : a[1].localeCompare(b[1]);
  });

  for (const [k, v] of entries) {
    canonical.searchParams.append(k, v);
  }

  return canonical;
}

function buildCacheControlHeader(maxAge: number, sMaxAge: number, swr: number): string {
  const parts = ['public', `max-age=${maxAge}`, `s-maxage=${sMaxAge}`];
  if (swr > 0) {
    parts.push(`stale-while-revalidate=${swr}`);
  }
  return parts.join(', ');
}

/**
 * Determines whether a request is strictly public and eligible for Cloudflare Edge Caching,
 * and returns the endpoint-specific TTL policy.
 */
export function resolvePublicCachePolicy(request: Request): PublicCachePolicy {
  const method = (request.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return {
      cacheable: false,
      sMaxAge: 0,
      maxAge: 0,
      staleWhileRevalidate: 0,
      cacheControl: 'no-store',
      reason: 'non-get-method',
    };
  }

  const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
  if (authHeader && authHeader.trim().length > 0) {
    return {
      cacheable: false,
      sMaxAge: 0,
      maxAge: 0,
      staleWhileRevalidate: 0,
      cacheControl: 'private, no-store',
      reason: 'authenticated-request',
    };
  }

  let url: URL;
  try {
    url = new URL(request.url, 'https://anidub.in');
  } catch {
    return {
      cacheable: false,
      sMaxAge: 0,
      maxAge: 0,
      staleWhileRevalidate: 0,
      cacheControl: 'no-store',
      reason: 'invalid-url',
    };
  }

  const rawPath = url.pathname.toLowerCase();
  const path = rawPath.length > 1 && rawPath.endsWith('/') ? rawPath.replace(/\/+$/, '') : rawPath;

  // Explicit cache-busting or admin-preview query params must ALWAYS bypass edge cache
  if (
    url.searchParams.get('fresh') === '1' ||
    url.searchParams.get('fresh') === 'true' ||
    url.searchParams.get('includePending') === 'true' ||
    url.searchParams.get('includePending') === '1' ||
    url.searchParams.get('adminCatalog') === 'true' ||
    url.searchParams.get('adminCatalog') === '1' ||
    url.searchParams.has('_t') ||
    url.searchParams.has('ids')
  ) {
    return {
      cacheable: false,
      sMaxAge: 0,
      maxAge: 0,
      staleWhileRevalidate: 0,
      cacheControl: 'no-store',
      reason: 'explicit-fresh-bypass',
    };
  }

  // Never cache private, personalized, or admin paths
  for (const prefix of PRIVATE_PATH_PREFIXES) {
    if (path === prefix || path.startsWith(prefix)) {
      return {
        cacheable: false,
        sMaxAge: 0,
        maxAge: 0,
        staleWhileRevalidate: 0,
        cacheControl: 'no-store',
        reason: 'private-route',
      };
    }
  }

  // 1. /sitemap.xml, /sitemap-index.xml & /sitemap.txt -> public, max-age=3600
  if (
    path === '/sitemap.xml' ||
    path === '/sitemap-index.xml' ||
    path === '/sitemap.txt'
  ) {
    return {
      cacheable: true,
      sMaxAge: 3600,
      maxAge: 3600,
      staleWhileRevalidate: 0,
      cacheControl: 'public, max-age=3600',
    };
  }

  // 2. /api/anime/index, /api/anime/search-index & /api/anime/summary (and /api/anime?mode=index)
  // -> s-maxage=300, max-age=60, stale-while-revalidate=600
  if (
    path === '/api/anime/index' ||
    path === '/api/anime/search-index' ||
    path === '/api/anime/summary' ||
    (path === '/api/anime' && url.searchParams.get('mode') === 'index')
  ) {
    return {
      cacheable: true,
      sMaxAge: 300,
      maxAge: 60,
      staleWhileRevalidate: 600,
      cacheControl: buildCacheControlHeader(60, 300, 600),
    };
  }

  // 3. /api/anime (paginated/filtered public catalog)
  // -> s-maxage=120, max-age=30, stale-while-revalidate=300
  if (path === '/api/anime') {
    return {
      cacheable: true,
      sMaxAge: 120,
      maxAge: 30,
      staleWhileRevalidate: 300,
      cacheControl: buildCacheControlHeader(30, 120, 300),
    };
  }

  // 4. /api/anime/:idOrSlug (and public detail sub-endpoints)
  // -> s-maxage=180, max-age=60, stale-while-revalidate=300
  if (path.startsWith('/api/anime/')) {
    if (
      path.endsWith('/vote-status') ||
      path.endsWith('/vote') ||
      path.endsWith('/like') ||
      path.endsWith('/rate') ||
      path.endsWith('/user-ratings') ||
      path.endsWith('/dub-reviews') ||
      path.endsWith('/synopsis') ||
      path === '/api/anime/submit'
    ) {
      return {
        cacheable: false,
        sMaxAge: 0,
        maxAge: 0,
        staleWhileRevalidate: 0,
        cacheControl: 'no-store',
        reason: 'personalized-anime-subroute',
      };
    }
    return {
      cacheable: true,
      sMaxAge: 180,
      maxAge: 60,
      staleWhileRevalidate: 300,
      cacheControl: buildCacheControlHeader(60, 180, 300),
    };
  }

  // 5. /api/schedule, /api/dub-radar, /api/dub-updates & public Pulse / Arena / Feed read endpoints
  // -> s-maxage=60, max-age=20, stale-while-revalidate=120
  if (
    path === '/api/schedule' ||
    path === '/api/dub-radar' ||
    path === '/api/dub-updates' ||
    path === '/api/community/pulse' ||
    path === '/api/community/polls' ||
    path === '/api/community/dialogues' ||
    path === '/api/community/squads' ||
    path === '/api/community/watch-parties' ||
    path === '/api/community/dub-requests' ||
    path === '/api/community/anime-threads'
  ) {
    return {
      cacheable: true,
      sMaxAge: 60,
      maxAge: 20,
      staleWhileRevalidate: 120,
      cacheControl: buildCacheControlHeader(20, 60, 120),
    };
  }

  // Public community feed posts (ONLY when not personalized `following` tab/feed)
  if (path === '/api/community/posts') {
    const tab = (url.searchParams.get('tab') || '').toLowerCase();
    const feed = (url.searchParams.get('feed') || '').toLowerCase();
    if (tab === 'following' || feed === 'following') {
      return {
        cacheable: false,
        sMaxAge: 0,
        maxAge: 0,
        staleWhileRevalidate: 0,
        cacheControl: 'private, no-store',
        reason: 'personalized-following-feed',
      };
    }
    return {
      cacheable: true,
      sMaxAge: 60,
      maxAge: 20,
      staleWhileRevalidate: 120,
      cacheControl: buildCacheControlHeader(20, 60, 120),
    };
  }

  return {
    cacheable: false,
    sMaxAge: 0,
    maxAge: 0,
    staleWhileRevalidate: 0,
    cacheControl: 'no-store',
    reason: 'unlisted-route',
  };
}

/**
 * Fast FNV-1a 32-bit hash for weak ETag generation (`W/"..."`).
 */
export function computeWeakETag(payload: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const unsigned = hash >>> 0;
  return `W/"${unsigned.toString(16)}-${payload.length.toString(16)}"`;
}

function etagMatches(ifNoneMatchHeader: string | null, currentEtag: string | null): boolean {
  if (!ifNoneMatchHeader || !currentEtag) return false;
  const trimmed = ifNoneMatchHeader.trim();
  if (trimmed === '*') return true;
  const candidates = trimmed.split(',').map((s) => s.trim());
  const normalizeTag = (t: string) => t.replace(/^W\//i, '').replace(/^"|"$/g, '');
  const target = normalizeTag(currentEtag);
  return candidates.some((c) => normalizeTag(c) === target);
}

function createNotModifiedResponse(sourceHeaders: Headers, cacheStatus: EdgeCacheStatus): Response {
  const headers = new Headers();
  const passthrough = [
    'Cache-Control',
    'ETag',
    'Vary',
    'Access-Control-Allow-Origin',
    'Access-Control-Allow-Methods',
    'Access-Control-Allow-Headers',
  ];
  for (const name of passthrough) {
    const val = sourceHeaders.get(name);
    if (val) headers.set(name, val);
  }
  headers.set('X-AniDub-Cache', cacheStatus);
  return new Response(null, { status: 304, headers });
}

export interface WithEdgeCacheOptions {
  waitUntil?: (promise: Promise<unknown>) => void;
  scopeKey?: object | null;
}

/**
 * Wraps a request handler with Cloudflare Edge Cache (`caches.default`) lookup,
 * ETag (`304 Not Modified`) handling, and non-blocking `waitUntil(cache.put(...))`.
 */
export async function withEdgeCache(
  request: Request,
  options: WithEdgeCacheOptions,
  handler: () => Promise<Response>
): Promise<Response> {
  const policy = resolvePublicCachePolicy(request);
  if (!policy.cacheable) {
    const response = await handler();
    const headers = new Headers(response.headers);
    headers.set('X-AniDub-Cache', 'BYPASS');
    if (!headers.has('Cache-Control')) {
      headers.set('Cache-Control', policy.cacheControl || 'no-store');
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  const canonicalUrl = normalizeEdgeCacheKey(request.url);
  const cacheKeyString = canonicalUrl.toString();
  const cacheKeyRequest = new Request(cacheKeyString, { method: 'GET' });
  const ifNoneMatch = request.headers.get('If-None-Match') || request.headers.get('if-none-match');
  const nativeCache = getNativeEdgeCache();
  const scopedFallback = getScopedFallbackMap(options.scopeKey);

  // 1. Attempt Edge Cache lookup
  try {
    if (nativeCache) {
      const cachedRes = await nativeCache.match(cacheKeyRequest);
      if (cachedRes) {
        const cachedEtag = cachedRes.headers.get('ETag');
        if (etagMatches(ifNoneMatch, cachedEtag)) {
          return createNotModifiedResponse(cachedRes.headers, 'HIT');
        }
        const hitHeaders = new Headers(cachedRes.headers);
        hitHeaders.set('X-AniDub-Cache', 'HIT');
        if (hitHeaders.has('X-Cache')) {
          hitHeaders.set('X-Cache', 'HIT');
        }
        return new Response(request.method === 'HEAD' ? null : cachedRes.body, {
          status: cachedRes.status,
          statusText: cachedRes.statusText,
          headers: hitHeaders,
        });
      }
    } else {
      const entry = scopedFallback.get(cacheKeyString);
      if (entry) {
        if (Date.now() <= entry.expiresAt) {
          const hitHeaders = new Headers(entry.headers);
          hitHeaders.set('X-AniDub-Cache', 'HIT');
          if (hitHeaders.has('X-Cache')) {
            hitHeaders.set('X-Cache', 'HIT');
          }
          const cachedEtag = hitHeaders.get('ETag');
          if (etagMatches(ifNoneMatch, cachedEtag)) {
            return createNotModifiedResponse(hitHeaders, 'HIT');
          }
          return new Response(request.method === 'HEAD' ? null : entry.body, {
            status: entry.status,
            statusText: entry.statusText,
            headers: hitHeaders,
          });
        } else {
          scopedFallback.delete(cacheKeyString);
        }
      }
    }
  } catch {
    // Never fail request if caches.default lookup throws
  }

  // 2. Cache MISS -> Execute handler
  const freshResponse = await handler();
  const responseHeaders = new Headers(freshResponse.headers);

  // Respect explicit no-store returned by handler or non-200 responses
  const handlerCacheControl = (responseHeaders.get('Cache-Control') || '').toLowerCase();
  if (freshResponse.status !== 200 || handlerCacheControl.includes('no-store')) {
    responseHeaders.set('X-AniDub-Cache', 'BYPASS');
    return new Response(freshResponse.body, {
      status: freshResponse.status,
      statusText: freshResponse.statusText,
      headers: responseHeaders,
    });
  }

  const bodyText = await freshResponse.text();
  const etag = responseHeaders.get('ETag') || computeWeakETag(bodyText);

  responseHeaders.set('Cache-Control', policy.cacheControl);
  responseHeaders.set('ETag', etag);
  responseHeaders.set('X-AniDub-Cache', 'MISS');

  // 3. Store in Edge Cache asynchronously via waitUntil
  const putTask = async () => {
    try {
      if (nativeCache) {
        const cacheableHeaders = new Headers(responseHeaders);
        cacheableHeaders.delete('X-AniDub-Cache');
        const responseToCache = new Response(bodyText, {
          status: 200,
          statusText: freshResponse.statusText || 'OK',
          headers: cacheableHeaders,
        });
        await nativeCache.put(cacheKeyRequest, responseToCache);
      } else {
        const headerPairs: Array<[string, string]> = [];
        responseHeaders.forEach((val, key) => {
          if (key.toLowerCase() !== 'x-anidub-cache') {
            headerPairs.push([key, val]);
          }
        });
        scopedFallback.set(cacheKeyString, {
          body: bodyText,
          status: 200,
          statusText: freshResponse.statusText || 'OK',
          headers: headerPairs,
          expiresAt: Date.now() + policy.sMaxAge * 1000,
        });
      }
    } catch {
      // Never crash if cache.put fails in local dev / non-CF environments
    }
  };

  if (typeof options.waitUntil === 'function') {
    try {
      options.waitUntil(putTask());
    } catch {
      await putTask();
    }
  } else {
    await putTask();
  }

  if (etagMatches(ifNoneMatch, etag)) {
    return createNotModifiedResponse(responseHeaders, 'MISS');
  }

  return new Response(request.method === 'HEAD' ? null : bodyText, {
    status: 200,
    statusText: freshResponse.statusText,
    headers: responseHeaders,
  });
}

const DEFAULT_PUBLIC_PURGE_PATHS = [
  '/api/anime',
  '/api/anime?page=1&limit=12',
  '/api/anime?page=1&limit=12&include_summary=1',
  '/api/anime?page=1&limit=12&includeSummary=true',
  '/api/anime?page=1&limit=24',
  '/api/anime?page=1&limit=24&include_summary=1',
  '/api/anime?mode=index',
  '/api/anime/index',
  '/api/anime/search-index',
  '/api/anime/summary',
  '/api/schedule',
  '/api/dub-radar',
  '/api/dub-updates',
  '/api/community/pulse',
  '/sitemap.xml',
  '/sitemap-index.xml',
  '/sitemap.txt',
];

/**
 * Purges canonical public cache keys from `caches.default` (current PoP) and fallback storage.
 * Safe to invoke via `waitUntil(purgePublicCaches(origin, extraKeys, { scopeKey }))` inside Admin mutations.
 */
export async function purgePublicCaches(
  origin: string,
  extraPaths: string[] = [],
  options?: { waitUntil?: (promise: Promise<unknown>) => void; scopeKey?: object | null }
): Promise<void> {
  const safeOrigin = origin && origin.startsWith('http') ? origin : 'https://anidub.in';
  const allPaths = Array.from(new Set([...DEFAULT_PUBLIC_PURGE_PATHS, ...extraPaths]));
  const nativeCache = getNativeEdgeCache();
  const scopedFallback = getScopedFallbackMap(options?.scopeKey);

  const purgeTask = async () => {
    try {
      // Clear in-memory fallback entries for this DB scope so subsequent reads see fresh D1 data immediately
      scopedFallback.clear();
      globalFallbackCache.clear();
      invalidatePublicCatalogMemoryCaches(options?.scopeKey);
      invalidateSeoMetaMemoryCache(options?.scopeKey);
      invalidateAnalyticsEdgeCache();

      if (nativeCache) {
        await Promise.all(
          allPaths.map(async (p) => {
            try {
              const fullUrl = p.startsWith('http')
                ? p
                : `${safeOrigin.replace(/\/+$/, '')}${p.startsWith('/') ? p : `/${p}`}`;
              const canonical = normalizeEdgeCacheKey(fullUrl);
              await nativeCache.delete(new Request(canonical.toString(), { method: 'GET' }));
            } catch {
              // Ignore individual key deletion errors
            }
          })
        );
      }
    } catch {
      // Swallow cache purge errors in non-CF environments
    }
  };

  if (typeof options?.waitUntil === 'function') {
    try {
      options.waitUntil(purgeTask());
      return;
    } catch {
      // Fall through to await
    }
  }
  await purgeTask();
}
