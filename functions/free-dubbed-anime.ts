import {
  type HTMLRewriterConstructorLike,
} from '../src/utils/seoMeta';
import {
  resolveDubHubSeoResponse,
  type D1DubHubDbLike,
} from '../src/utils/dubHubs';

export interface PagesFreeDubHubContext {
  request: Request;
  env: {
    DB?: D1DubHubDbLike | null;
    ASSETS?: { fetch: (request: Request) => Promise<Response> };
  };
  next?: () => Promise<Response>;
  RewriterCtor?: HTMLRewriterConstructorLike;
}

export async function onRequest(context: PagesFreeDubHubContext): Promise<Response> {
  const { request, env, next, RewriterCtor } = context;

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    if (typeof next === 'function') return next();
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Method Not Allowed', { status: 405 });
  }

  const url = new URL(request.url);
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

  return resolveDubHubSeoResponse({
    request,
    db: env?.DB,
    baseHtmlResponse,
    RewriterCtor,
  });
}
