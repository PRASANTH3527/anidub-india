/**
 * Cloudflare Pages / Workers Admin Diagnostics & Live IMDb Rating Probe Routes:
 *
 * - GET  /api/admin/diagnostics/health
 *   Real D1 latency probe, Title Schema Coverage (%), Corrupt Records Detected,
 *   accurate Missing / Outdated / All Titles scope counts, and source config flags.
 *
 * - POST /api/admin/diagnostics/probe
 *   Sequential throttled (280ms) live rating probe with strict 6s AbortController
 *   timeout per external fetch using ONLY IMDb via OMDb API (env.OMDB_API_KEY).
 *   Zero Jikan / MyAnimeList / AniList / TMDB / TVMaze calls.
 *
 * - POST /api/admin/diagnostics/sync-ratings
 *   Parameterized D1 batch/single rating sync validating 1.0..10.0 (1 decimal place).
 */

import { getAdminAuth } from '../../utils/auth';
import {
  buildPublicLiveSqlClause,
  getAnimeModerationCapabilities,
} from '../../utils/moderationStatus';
import { redactSensitiveTokens } from '../../utils/adminLegacyRestore';
import {
  analyzeD1HealthRows,
  MAX_PROBE_BATCH_SIZE,
  runSequentialRatingProbe,
  sanitizeSyncRating,
  selectProbeCandidates,
  type DiagnosticsProbeOptions,
  type DiagnosticsScope,
} from '../../utils/imdbDiagnostics';
import { recordAdminActivityLog } from './adminOpsProRoutes';
import { invalidatePublicCatalogMemoryCaches } from './animeRoutes';
import { invalidateAnimeKvCache, withCacheInvalidatedHeader } from '../utils/kvCache';
import { getErrorMessage, type D1DatabaseLike, type RouteContext } from './shared';

async function getAnimeTableColumns(db: D1DatabaseLike): Promise<Set<string>> {
  try {
    const res = await db.prepare('PRAGMA table_info(anime)').all<{ name?: string }>();
    const names = (res?.results || [])
      .map((r) => (typeof r?.name === 'string' ? r.name.trim().toLowerCase() : ''))
      .filter(Boolean);
    return new Set(names);
  } catch {
    return new Set();
  }
}

async function queryApprovedLiveAnimeRows(db: D1DatabaseLike): Promise<Array<Record<string, unknown>>> {
  const caps = await getAnimeModerationCapabilities(db);
  const liveClause = buildPublicLiveSqlClause(caps);
  const res = await db
    .prepare(`SELECT * FROM anime WHERE ${liveClause} ORDER BY id DESC`)
    .all<Record<string, unknown>>();
  return Array.isArray(res?.results) ? res.results : [];
}

export async function handleAdminDiagnosticsRoutes(
  ctx: RouteContext,
  probeOptions?: DiagnosticsProbeOptions
): Promise<Response | null> {
  const { request, env, path, method, jsonResponse } = ctx;

  const isDiagnosticsRoute =
    path === '/api/admin/diagnostics/health' ||
    path === '/api/admin/diagnostics/probe' ||
    path === '/api/admin/diagnostics/sync-ratings';

  if (!isDiagnosticsRoute) {
    return null;
  }

  // Strict Clerk Admin JWT verification on every diagnostics endpoint
  const session = await getAdminAuth(request, env);
  if (!session.userId) {
    return jsonResponse(
      {
        success: false,
        error: session.error || 'Unauthorized: Valid Clerk Admin session required',
      },
      401,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }
  if (!session.isAdmin) {
    return jsonResponse(
      {
        success: false,
        error: session.error || 'Forbidden: Admin privileges required',
      },
      403,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  const adminActor = session.email || session.userId;
  const hasOmdbKey = Boolean(String(env.OMDB_API_KEY || '').trim());
  const sources = {
    hasOmdbKey,
  };

  // =========================================================================
  // 1. GET /api/admin/diagnostics/health
  // =========================================================================
  if (path === '/api/admin/diagnostics/health' && method === 'GET') {
    if (!env.DB) {
      return jsonResponse(
        {
          success: true,
          d1LatencyMs: 0,
          totalLiveTitles: 0,
          validSchemaCount: 0,
          titleSchemaCoveragePct: 100,
          corruptRecordsCount: 0,
          corruptRecords: [],
          scopeCounts: { missing: 0, outdated: 0, all: 0 },
          sources,
          checkedAt: new Date().toISOString(),
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    try {
      const startedAt = Date.now();
      const liveRows = await queryApprovedLiveAnimeRows(env.DB);
      const d1LatencyMs = Math.max(1, Date.now() - startedAt);
      const metrics = analyzeD1HealthRows(liveRows);

      return jsonResponse(
        {
          success: true,
          d1LatencyMs,
          ...metrics,
          sources,
          checkedAt: new Date().toISOString(),
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse(
        {
          success: false,
          error: redactSensitiveTokens(getErrorMessage(err)),
          sources,
        },
        500,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // =========================================================================
  // 2. POST /api/admin/diagnostics/probe
  // =========================================================================
  if (path === '/api/admin/diagnostics/probe' && method === 'POST') {
    if (!env.DB) {
      return jsonResponse(
        {
          success: true,
          checkedAt: new Date().toISOString(),
          scope: 'outdated',
          offset: 0,
          batchSize: 0,
          totalMatching: 0,
          hasMore: false,
          sources,
          results: [],
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    try {
      const body = (await request.json().catch(() => ({}))) as {
        scope?: string;
        search?: string;
        batchSize?: number;
        offset?: number;
      };

      const rawScope = String(body.scope || 'outdated').trim().toLowerCase();
      const scope: DiagnosticsScope =
        rawScope === 'missing' || rawScope === 'all' ? rawScope : 'outdated';
      const search = typeof body.search === 'string' ? body.search.trim().slice(0, 120) : '';
      const batchSize = Math.min(
        MAX_PROBE_BATCH_SIZE,
        Math.max(1, Math.floor(Number(body.batchSize) || 8))
      );
      const offset = Math.max(0, Math.floor(Number(body.offset) || 0));

      const startedAt = Date.now();
      const liveRows = await queryApprovedLiveAnimeRows(env.DB);
      const d1LatencyMs = Math.max(1, Date.now() - startedAt);

      const { candidates, totalMatching, hasMore } = selectProbeCandidates(liveRows, {
        scope,
        search,
        batchSize,
        offset,
      });

      const results = await runSequentialRatingProbe(
        candidates,
        {
          OMDB_API_KEY: env.OMDB_API_KEY,
        },
        probeOptions
      );

      return jsonResponse(
        {
          success: true,
          checkedAt: new Date().toISOString(),
          d1LatencyMs,
          scope,
          offset,
          batchSize,
          totalMatching,
          hasMore,
          sources,
          results,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse(
        {
          success: false,
          error: redactSensitiveTokens(getErrorMessage(err)),
          sources,
          results: [],
        },
        500,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // =========================================================================
  // 3. POST /api/admin/diagnostics/sync-ratings
  // =========================================================================
  if (path === '/api/admin/diagnostics/sync-ratings' && method === 'POST') {
    if (!env.DB) {
      return jsonResponse(
        { success: false, error: 'D1 database binding unavailable' },
        503,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    try {
      const body = (await request.json().catch(() => null)) as {
        updates?: Array<{ id?: number | string; rating?: number | string; imdbId?: string | null }>;
      } | null;

      const rawUpdates = Array.isArray(body?.updates) ? body.updates.slice(0, 50) : [];
      if (rawUpdates.length === 0) {
        return jsonResponse(
          { success: false, error: 'Provide at least one rating update to sync.' },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const validUpdates: Array<{ id: number; rating: number; imdbId: string | null }> = [];
      for (const item of rawUpdates) {
        const id = Number(item?.id);
        const rating = sanitizeSyncRating(item?.rating);
        if (!Number.isInteger(id) || id <= 0 || rating === null) {
          continue;
        }
        const rawImdb = typeof item?.imdbId === 'string' ? item.imdbId.trim() : '';
        const imdbId = /^tt\d{5,}$/i.test(rawImdb) ? rawImdb : null;
        validUpdates.push({ id, rating, imdbId });
      }

      if (validUpdates.length === 0) {
        return jsonResponse(
          {
            success: false,
            error: 'No valid updates provided. Ratings must be between 1.0 and 10.0.',
          },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const cols = await getAnimeTableColumns(env.DB);
      const caps = await getAnimeModerationCapabilities(env.DB);
      const liveClause = buildPublicLiveSqlClause(caps);
      const hasLastVerified = cols.has('last_verified_at');
      const hasUpdatedAt = cols.has('updated_at');
      const hasExternalId = cols.has('external_id');
      const hasImdbId = cols.has('imdb_id');

      const updatedIds: number[] = [];

      for (const upd of validUpdates) {
        const setParts: string[] = ['rating = ?'];
        const bindings: unknown[] = [upd.rating];

        if (hasLastVerified) {
          setParts.push("last_verified_at = datetime('now')");
        }
        if (hasUpdatedAt) {
          setParts.push("updated_at = datetime('now')");
        }
        if (upd.imdbId && hasImdbId) {
          setParts.push("imdb_id = COALESCE(NULLIF(TRIM(imdb_id), ''), ?)");
          bindings.push(upd.imdbId);
        }
        if (upd.imdbId && hasExternalId) {
          setParts.push("external_id = COALESCE(NULLIF(TRIM(external_id), ''), ?)");
          bindings.push(upd.imdbId);
        }

        bindings.push(upd.id);

        const sql = `UPDATE anime SET ${setParts.join(', ')} WHERE id = ? AND ${liveClause}`;
        const runRes = await env.DB.prepare(sql).bind(...bindings).run();
        const changes = runRes?.meta?.changes;
        if (changes === undefined || changes > 0) {
          updatedIds.push(upd.id);
        }
      }

      let kvInvalidated = false;
      if (updatedIds.length > 0) {
        await recordAdminActivityLog(env.DB, {
          actor_email: adminActor,
          action_type: 'SYNC_IMDB_RATINGS',
          entity_type: 'anime',
          entity_id: updatedIds.join(','),
          summary: `Synced ${updatedIds.length} live rating(s) via IMDb/TMDB/TVMaze diagnostics`,
        });
        invalidatePublicCatalogMemoryCaches(env.DB);
        kvInvalidated = await invalidateAnimeKvCache(env, { animeIds: updatedIds });
      }

      return jsonResponse(
        {
          success: true,
          updatedCount: updatedIds.length,
          updatedIds,
        },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (err) {
      return jsonResponse(
        {
          success: false,
          error: redactSensitiveTokens(getErrorMessage(err)),
        },
        500,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  return null;
}
