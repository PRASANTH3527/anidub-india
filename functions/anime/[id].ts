import {
  type D1SeoDbLike,
  type HTMLRewriterConstructorLike,
  resolveAnimeSeoResponse,
} from '../../src/utils/seoMeta';

export interface PagesSeoContext {
  request: Request;
  env: {
    DB?: D1SeoDbLike | null;
    ASSETS?: { fetch: (request: Request) => Promise<Response> };
    ANIDUB_CACHE?: {
      get?: {
        <T = unknown>(key: string, type: 'json'): Promise<T | null>;
        (key: string, type?: 'text'): Promise<string | null>;
      };
      put?: (key: string, value: string, options?: { expirationTtl?: number }) => Promise<void>;
    } | null;
    PUBLIC_SITE_URL?: string | null;
  };
  params?: { id?: string };
  next?: () => Promise<Response>;
  waitUntil?: (promise: Promise<unknown>) => void;
  RewriterCtor?: HTMLRewriterConstructorLike;
}

export async function onRequest(context: PagesSeoContext): Promise<Response> {
  const { request, env, params, next, waitUntil, RewriterCtor } = context;

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    if (typeof next === 'function') return next();
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Method Not Allowed', { status: 405 });
  }

  const url = new URL(request.url);
  const canUseEdgeCache =
    request.method === 'GET' &&
    !request.headers.get('Authorization') &&
    !url.searchParams.has('fresh') &&
    !url.searchParams.has('_t');
  const edgeCache =
    canUseEdgeCache &&
    typeof (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default?.match ===
      'function'
      ? (globalThis as unknown as { caches: { default: Cache } }).caches.default
      : null;
  let edgeCacheKey: Request | null = null;
  if (edgeCache) {
    try {
      const qver = await env?.ANIDUB_CACHE?.get?.('cache:catalog:qver', 'text');
      const normalizedPath = url.pathname.replace(/\/+$/, '') || '/';
      const keyUrl = new URL(normalizedPath, url.origin);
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

  const pathSegment = url.pathname.replace(/^\/anime\//, '').split('/')[0] || '';
  const idOrSlug = decodeURIComponent(String(params?.id || pathSegment)).trim();

  let baseHtmlResponse: Response | null = null;
  if (typeof next === 'function') {
    baseHtmlResponse = await next();
  } else if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
    baseHtmlResponse = await env.ASSETS.fetch(
      new Request(new URL('/index.html', url.origin), {
        method: 'GET',
        headers: request.headers,
      })
    );
  }

  if (!baseHtmlResponse) {
    return new Response('HTML entrypoint not found', { status: 404 });
  }

  const seoRes = await resolveAnimeSeoResponse({
    request,
    db: env.DB ?? null,
    kv: env.ANIDUB_CACHE ?? null,
    waitUntil,
    idOrSlug,
    baseHtmlResponse,
    RewriterCtor,
    publicSiteUrl: typeof env.PUBLIC_SITE_URL === 'string' ? env.PUBLIC_SITE_URL : undefined,
  });

  if (edgeCache && edgeCacheKey && seoRes.status === 200) {
    const ct = (seoRes.headers.get('content-type') || '').toLowerCase();
    const vary = (seoRes.headers.get('vary') || '').trim();
    if (ct.includes('text/html') && vary !== '*') {
      const headers = new Headers(seoRes.headers);
      headers.delete('Set-Cookie');
      headers.set('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
      headers.set('X-AniDub-Edge-HTML', 'MISS');
      const cacheableResp = new Response(seoRes.body, {
        status: seoRes.status,
        statusText: seoRes.statusText,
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
    }
  }

  return seoRes;
}
