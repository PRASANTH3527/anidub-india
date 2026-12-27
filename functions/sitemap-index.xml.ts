import { buildSitemapIndexXml } from '../src/utils/seoMeta';
import { withEdgeCache } from './api/_utils/edgeCache';

export interface PagesSitemapIndexContext {
  request: Request;
  env?: {
    PUBLIC_SITE_URL?: string | null;
    [key: string]: unknown;
  };
  waitUntil?: (promise: Promise<unknown>) => void;
}

const utf8Encoder = new TextEncoder();

function getSafeRequestOrigin(request: Request): string | undefined {
  try {
    return new URL(request.url).origin;
  } catch {
    return undefined;
  }
}

function createSitemapIndexResponse(xml: string, isHead = false): Response {
  const byteLength = String(utf8Encoder.encode(xml).byteLength);
  return new Response(isHead ? null : xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Content-Length': byteLength,
      'Cache-Control': 'public, max-age=3600',
      'X-Robots-Tag': 'noindex',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function onRequest(
  context: PagesSitemapIndexContext
): Promise<Response> {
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

  return withEdgeCache(
    request,
    { waitUntil },
    async () => {
      const xml = buildSitemapIndexXml(origin, publicSiteUrl);
      // Always return full XML into the cache; withEdgeCache strips body for HEAD
      return createSitemapIndexResponse(xml, false);
    }
  );
}

export async function onRequestHead(
  context: PagesSitemapIndexContext
): Promise<Response> {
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
