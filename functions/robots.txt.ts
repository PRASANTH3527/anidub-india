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
 * Allows search crawlers, disallows `/admin` and `/api/`, and advertises
 * the canonical `Sitemap: <origin>/sitemap.xml` URL using `PUBLIC_SITE_URL`
 * when configured (falling back to the canonical site origin).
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
    typeof env?.PUBLIC_SITE_URL === 'string' ? env.PUBLIC_SITE_URL : undefined;
  const canonicalOrigin = resolveCanonicalOrigin(requestOrigin, configuredSiteUrl);

  const body = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    '',
    `Sitemap: ${canonicalOrigin}/sitemap.xml`,
    '',
  ].join('\n');

  return new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
