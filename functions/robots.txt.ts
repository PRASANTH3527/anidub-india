import { resolveCanonicalOrigin } from '../src/utils/seoMeta';

export interface PagesRobotsContext {
  request: Request;
  env?: {
    PUBLIC_SITE_URL?: string | null;
    [key: string]: unknown;
  };
}

/**
 * Dynamic `/robots.txt` Cloudflare Pages Function.
 * Allows search crawlers and public read-only catalog API routes (`/api/anime`,
 * `/api/catalog`, `/api/schedule`), disallows `/admin` and private/admin API routes,
 * and advertises `Sitemap: <origin>/sitemap.xml` using `PUBLIC_SITE_URL` when
 * configured (otherwise the active request origin).
 */
export async function onRequest(context: PagesRobotsContext): Promise<Response> {
  const { request, env } = context;

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  let requestOrigin: string | undefined;
  try {
    requestOrigin = new URL(request.url).origin;
  } catch {
    requestOrigin = undefined;
  }

  const configuredSiteUrl =
    typeof env?.PUBLIC_SITE_URL === 'string' && env.PUBLIC_SITE_URL.trim()
      ? env.PUBLIC_SITE_URL.trim()
      : undefined;
  const canonicalOrigin = resolveCanonicalOrigin(requestOrigin, configuredSiteUrl);

  const body = [
    'User-agent: *',
    'Allow: /',
    'Allow: /api/anime',
    'Allow: /api/catalog',
    'Allow: /api/schedule',
    'Allow: /anidub-icon.svg',
    'Allow: /anidub-icon-48.png',
    'Allow: /anidub-icon-96.png',
    'Allow: /anidub-icon-192.png',
    'Allow: /anidub-icon-512.png',
    'Allow: /apple-touch-icon.png',
    'Allow: /favicon.ico',
    'Disallow: /admin',
    'Disallow: /api/admin',
    'Disallow: /api/user',
    'Disallow: /api/watchlist',
    'Disallow: /api/progress',
    'Disallow: /api/upload',
    'Disallow: /api/feedback',
    'Disallow: /api/report',
    'Disallow: /api/chat',
    'Disallow: /api/notifications',
    '',
    'User-agent: Googlebot-Image',
    'Allow: /',
    '',
    `Sitemap: ${canonicalOrigin}/sitemap-index.xml`,
    `Sitemap: ${canonicalOrigin}/sitemap.xml`,
    `Sitemap: ${canonicalOrigin}/sitemap.txt`,
    '',
  ].join('\n');

  return new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}

export async function onRequestHead(context: PagesRobotsContext): Promise<Response> {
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
  return new Response(null, { status: 200, headers });
}
