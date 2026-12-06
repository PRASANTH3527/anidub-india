import {
  applySeoMetaWithHtmlRewriter,
  buildRouteSeoMeta,
  type HTMLRewriterConstructorLike,
} from '../src/utils/seoMeta';

export interface PagesScheduleContext {
  request: Request;
  env: {
    ASSETS?: {
      fetch: (request: Request | string) => Promise<Response>;
    };
  };
  next?: () => Promise<Response>;
  RewriterCtor?: HTMLRewriterConstructorLike;
}

export async function onRequest(context: PagesScheduleContext): Promise<Response> {
  const { request, env, next, RewriterCtor } = context;

  let baseHtmlResponse: Response;
  if (typeof next === 'function') {
    baseHtmlResponse = await next();
  } else if (env?.ASSETS && typeof env.ASSETS.fetch === 'function') {
    baseHtmlResponse = await env.ASSETS.fetch(new URL('/index.html', request.url).toString());
  } else {
    return new Response('Missing ASSETS binding or next() handler', { status: 500 });
  }

  try {
    const reqUrl = new URL(request.url);
    const requestedLocale = reqUrl.searchParams.get('lang') || reqUrl.searchParams.get('locale');
    const meta = buildRouteSeoMeta('/schedule', reqUrl.origin, requestedLocale);
    return applySeoMetaWithHtmlRewriter(baseHtmlResponse, meta, RewriterCtor);
  } catch {
    return baseHtmlResponse;
  }
}
