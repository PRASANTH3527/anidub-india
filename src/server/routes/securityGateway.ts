/**
 * Centralized API Edge Security Gateway.
 * Enforces strict CORS origin validation, automated bot/scraper protection,
 * fail-closed Clerk Admin authentication on all /api/admin/* routes,
 * and KV-backed IP + user rate limiting on all public write endpoints.
 */

import { getAdminAuth, isApprovedOrigin } from '../../utils/auth';
import {
  buildRateLimitHeaders,
  checkBotAbuseRequest,
  enforcePublicWriteRateLimit,
} from '../../utils/rateLimiter';
import type { CloudflareEnv, JsonResponder } from './shared';

const PUBLIC_SAFE_ADMIN_ENDPOINTS = new Set(['/api/admin/logout']);

export async function enforceApiSecurityGuards(params: {
  request: Request;
  env: CloudflareEnv;
  path: string;
  method: string;
  jsonResponse: JsonResponder;
}): Promise<Response | null> {
  const { request, env, path, method, jsonResponse } = params;
  const requestOrigin = request.headers.get('Origin') || request.headers.get('origin');
  const isMutatingMethod = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  const isAdminPath = path === '/api/admin' || path.startsWith('/api/admin/');

  if (method === 'OPTIONS') {
    if (requestOrigin && !isApprovedOrigin(requestOrigin, env) && isAdminPath) {
      return jsonResponse(
        { ok: false, success: false, error: 'Forbidden: Cross-origin request blocked.' },
        403,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
    return jsonResponse({ ok: true }, 200, request);
  }

  // 1. Strict cross-origin rejection on admin & mutating endpoints
  if (requestOrigin && (isAdminPath || isMutatingMethod) && !isApprovedOrigin(requestOrigin, env)) {
    return jsonResponse(
      { ok: false, success: false, error: 'Forbidden: Origin not allowed.' },
      403,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  // 2. Automated scraper & malicious bot User-Agent guard on heavy / mutating API routes
  const botCheck = checkBotAbuseRequest(request, path);
  if (botCheck.blocked) {
    return jsonResponse(
      { ok: false, success: false, error: 'Forbidden: Automated access is not permitted.' },
      403,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  // 3. Centralized fail-closed Clerk Admin Auth gateway on EVERY /api/admin/* endpoint
  if (isAdminPath && !PUBLIC_SAFE_ADMIN_ENDPOINTS.has(path)) {
    const adminSession = await getAdminAuth(request, env);
    if (!adminSession.userId) {
      const errorMessage =
        adminSession.error || 'Unauthorized: Valid Clerk Admin session required';
      return jsonResponse(
        {
          ok: false,
          success: false,
          authenticated: false,
          isAdmin: false,
          error: errorMessage,
          message: errorMessage,
        },
        401,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
    if (!adminSession.isAdmin) {
      const errorMessage =
        adminSession.error || 'Forbidden: Admin access required for this account';
      return jsonResponse(
        {
          ok: false,
          success: false,
          authenticated: true,
          isAdmin: false,
          error: errorMessage,
          message: errorMessage,
        },
        403,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // 4. Centralized KV-backed (ANIDUB_CACHE / RATE_LIMIT_KV) rate limiting on all public write endpoints
  if (isMutatingMethod && !isAdminPath) {
    const rateKv = env.RATE_LIMIT_KV ?? env.ANIDUB_CACHE ?? null;
    const rateCheck = await enforcePublicWriteRateLimit({
      request,
      path,
      method,
      kv: rateKv,
    });
    if (rateCheck && !rateCheck.allowed) {
      return jsonResponse(
        {
          ok: false,
          success: false,
          code: 'RATE_LIMITED',
          error: `Too many requests. Please retry in ${rateCheck.retryAfterSeconds}s.`,
          retryAfterSeconds: rateCheck.retryAfterSeconds,
        },
        429,
        request,
        {
          ...buildRateLimitHeaders(rateCheck),
          'Cache-Control': 'no-store',
        }
      );
    }
  }

  return null;
}
