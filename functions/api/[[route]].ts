/**
 * Cloudflare Pages Function: /api/[[route]]
 * Native Edge Router for all API routes on Cloudflare Pages.
 * Delegates feature endpoints to modular handlers in src/server/routes/*.
 */

import { getAuth } from '../../src/utils/auth';
import { ChatRoom } from '../../src/chat-room';
import {
  type CloudflareEnv,
  type CloudflareEnvInput,
  type D1DatabaseLike,
  type PagesFunction,
  type RouteContext,
  createJsonResponder,
  safeInternalErrorResponse,
} from '../../src/server/routes/shared';
import { enforceApiSecurityGuards } from '../../src/server/routes/securityGateway';
import { handleAdminRoutes } from '../../src/server/routes/adminRoutes';
import { handleAdminOpsProRoutes } from '../../src/server/routes/adminOpsProRoutes';
import { handleAdminPhase3Routes } from '../../src/server/routes/adminPhase3Routes';
import { handleAdminPhase35Routes } from '../../src/server/routes/adminPhase35Routes';
import { handleAdminDiagnosticsRoutes } from '../../src/server/routes/adminDiagnosticsRoutes';
import { handleCommunityRoutes } from '../../src/server/routes/communityRoutes';
import { handleCommunityCatalogRoutes } from '../../src/server/routes/communityCatalogRoutes';
import { handleCommunityPhase1Routes } from '../../src/server/routes/communityPhase1Routes';
import { handleCommunityPhase2Routes } from '../../src/server/routes/communityPhase2Routes';
import { handleChatReliabilityRoutes } from './community/chatReliabilityRoutes';
import { handleChatExclusiveRoutes } from './community/chatExclusiveRoutes';
import { handleSocialGraphRoutes } from './social/socialGraphRoutes';
import { handleDmAndNotificationRoutes } from './social/dmAndNotificationRoutes';
import { handleUserRoutes } from '../../src/server/routes/userRoutes';
import { handleAnimeRoutes } from '../../src/server/routes/animeRoutes';
import { handleAnimeDetailsV2Routes } from '../../src/server/routes/animeDetailsV2Routes';
import { handleTranslationRoutes } from '../../src/server/routes/translationRoutes';
import { handleAnalyticsRoutes } from '../../src/server/routes/analyticsRoutes';
import { purgePublicCaches, withEdgeCache } from './_utils/edgeCache';
import { invalidateAnimeKvCache } from '../../src/server/utils/kvCache';

const ROUTE_HANDLERS = [
  handleAdminDiagnosticsRoutes,
  handleAdminPhase35Routes,
  handleAdminPhase3Routes,
  handleAdminOpsProRoutes,
  handleCommunityCatalogRoutes,
  handleChatExclusiveRoutes,
  handleChatReliabilityRoutes,
  handleDmAndNotificationRoutes,
  handleSocialGraphRoutes,
  handleCommunityPhase1Routes,
  handleCommunityPhase2Routes,
  handleAdminRoutes,
  handleTranslationRoutes,
  handleAnimeDetailsV2Routes,
  handleCommunityRoutes,
  handleUserRoutes,
  handleAnimeRoutes,
  handleAnalyticsRoutes,
];

export const onRequest: PagesFunction<CloudflareEnvInput> = async (context) => {
  const { request, waitUntil } = context;
  const env: CloudflareEnv = (context.env ?? { DB: null }) as CloudflareEnv;
  const jsonResponse = createJsonResponder(request, env);
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  const guardResponse = await enforceApiSecurityGuards({
    request,
    env,
    path,
    method,
    jsonResponse,
  });
  if (guardResponse) return guardResponse;

  try {
    return await withEdgeCache(
      request,
      { waitUntil, scopeKey: env.DB },
      async () => {
        // GET /api/config & /api/auth-config (Public runtime Clerk Publishable Key & safe session status)
        if ((path === '/api/config' || path === '/api/auth-config') && method === 'GET') {
          const clerkPublishableKey = String(
            env?.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
              env?.VITE_CLERK_PUBLISHABLE_KEY ||
              ''
          ).trim();
          const session = await getAuth(request, env);
          return jsonResponse(
            {
              clerkPublishableKey,
              authenticated: session.authenticated,
              isAdmin: session.isAdmin,
              userId: session.userId,
            },
            200,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        const routeContext: RouteContext = {
          request,
          env,
          url,
          path,
          method,
          jsonResponse,
          waitUntil,
        };

        const NON_MUTATING_ADMIN_PATHS = new Set([
          '/api/admin/verify',
          '/api/admin/login',
          '/api/admin/logout',
          '/api/admin/check-links',
          '/api/admin/import-csv/dry-run',
          '/api/admin/imdb-ratings/check',
          '/api/admin/diagnostics/probe',
          '/api/admin/backup/validate',
          '/api/admin/activity-logs',
        ]);

        for (const handler of ROUTE_HANDLERS) {
          const response = await handler(routeContext);
          if (response) {
            if (
              method !== 'GET' &&
              method !== 'HEAD' &&
              response.status >= 200 &&
              response.status < 300 &&
              !NON_MUTATING_ADMIN_PATHS.has(path) &&
              (path.startsWith('/api/anime') ||
                path.startsWith('/api/admin') ||
                path.startsWith('/api/community') ||
                path.startsWith('/api/reviews') ||
                path.startsWith('/api/rate'))
            ) {
              await purgePublicCaches(url.origin, [path], { waitUntil, scopeKey: env.DB });
              const alreadyInvalidated = response.headers.get('X-Cache-Invalidated') === 'true';
              if (
                !alreadyInvalidated &&
                (path.startsWith('/api/anime') ||
                  path.startsWith('/api/admin') ||
                  path.startsWith('/api/reviews') ||
                  path.startsWith('/api/rate'))
              ) {
                const idMatch = path.match(/\/api\/(?:admin\/)?anime\/([0-9a-zA-Z_-]+)/);
                const kvInvalidated = await invalidateAnimeKvCache(env, {
                  animeIds: idMatch?.[1] ? [decodeURIComponent(idMatch[1])] : [],
                });
                if (kvInvalidated && path.startsWith('/api/admin')) {
                  const headers = new Headers(response.headers);
                  headers.set('X-Cache-Invalidated', 'true');
                  return new Response(response.body, {
                    status: response.status,
                    statusText: response.statusText,
                    headers,
                  });
                }
              }
            }
            return response;
          }
        }

        return jsonResponse({ error: `Route ${path} not found` }, 404);
      }
    );
  } catch (err) {
    return safeInternalErrorResponse(jsonResponse, request, err, 'api-router');
  }
};
