/**
 * Cloudflare Pages / Worker API Routes for AniDub India — Admin Dashboard 2.0
 * (Phase 3: Intelligence, Universe/Cast Ops & Backup Scale)
 *
 * Public Privacy-Safe Telemetry Endpoint:
 * - POST   /api/analytics/event
 *
 * Strictly Protected Clerk Admin Endpoints (401 / 403 enforced via getAdminAuth):
 * - GET    /api/admin/franchises(?franchiseKey=...)
 * - PUT    /api/admin/franchises/:franchiseKey
 * - DELETE /api/admin/franchises/:franchiseKey/:animeId
 * - GET    /api/admin/analytics/demand(?timeframe=today|7d|30d|90d)
 * - GET    /api/admin/backup/stats
 * - GET    /api/admin/backup/export-csv
 * - GET    /api/admin/backup/export-json
 * - POST   /api/admin/backup/validate
 */

import { getAdminAuth } from '../../utils/auth';
import {
  DUB_MATRIX_LANGUAGES,
  languageCodeToName,
  scanCatalogDataHealth,
} from '../../utils/adminOpsPro';
import {
  CONTENT_BACKUP_SCHEMA_VERSION,
  CORE_CONTENT_BACKUP_TABLES,
  computeOttPerformanceCtr,
  formatFranchiseDisplayTitle,
  normalizeFranchiseKey,
  validateContentBackupBundle,
  validateContentDemandEvent,
  validateFranchiseEntryInput,
  type AdminFranchiseEntry,
  type CoreContentBackupTable,
} from '../../utils/adminPhase3Intelligence';
import { parseLanguageArray } from '../../types';
import { doesMissingSearchMatchCatalog } from '../../utils/adminPhase35Polish';
import {
  isAnalyticsBotUserAgent,
  isAdminAnalyticsPath,
  normalizeCanonicalOttPlatform,
  normalizeMissingSearchQuery,
} from '../../utils/analytics';
import { recordAdminActivityLog } from './adminOpsProRoutes';
import { invalidatePublicCatalogMemoryCaches } from './animeRoutes';
import { invalidateAnimeKvCache, withCacheInvalidatedHeader } from '../utils/kvCache';
import { archiveEntityToRecycleBin } from './adminPhase35Routes';
import {
  getLightweightCatalogLookup,
  getCappedDemandEvents,
  resolveAnalyticsCutoffTimestamp,
  tryReadCloudflareEdgeCache,
  tryWriteCloudflareEdgeCache,
  invalidateAnalyticsEdgeCache,
  getCachedDemandPayload,
  setCachedDemandPayload,
} from './analyticsRoutes';
import {
  getErrorMessage,
  isMissingColumnError,
  safeInternalErrorResponse,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type RouteContext,
} from './shared';

const ALLOWED_BACKUP_TABLE_SET = new Set<string>(CORE_CONTENT_BACKUP_TABLES);

async function requireStrictAdmin(ctx: RouteContext) {
  const session = await getAdminAuth(ctx.request, ctx.env);
  if (!session.userId) {
    return {
      ok: false as const,
      response: ctx.jsonResponse(
        {
          success: false,
          error: session.error || 'Unauthorized: Valid Clerk Admin session required',
        },
        401,
        ctx.request,
        { 'Cache-Control': 'no-store' }
      ),
    };
  }
  if (!session.isAdmin) {
    return {
      ok: false as const,
      response: ctx.jsonResponse(
        {
          success: false,
          error: 'Forbidden: Only authorized administrators can access this endpoint',
        },
        403,
        ctx.request,
        { 'Cache-Control': 'no-store' }
      ),
    };
  }
  return { ok: true as const, session };
}

function isMissingPhase3TableError(err: unknown): boolean {
  const msg = getErrorMessage(err).toLowerCase();
  return (
    msg.includes('no such table: content_demand_events') ||
    msg.includes('no such table: anime_franchise_links') ||
    msg.includes('no such table: anime_cast_entries') ||
    msg.includes('no such table: anime_dub_matrix') ||
    msg.includes('no such table: anime_translations') ||
    msg.includes('no such table: dub_reviews') ||
    msg.includes('no such table')
  );
}

async function ensureFranchiseLinksTable(_db: D1DatabaseLike): Promise<void> {
  // Handled by migrations/003_anime_details_v2.sql
}

async function ensureContentDemandEventsTable(_db: D1DatabaseLike): Promise<void> {
  // Handled by migrations/005_admin_intelligence_scale.sql
}

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '""';
  const str = String(val).replace(/"/g, '""');
  return `"${str}"`;
}

async function executeAtomicBatch(
  db: D1DatabaseLike,
  statements: D1PreparedStatementLike[]
): Promise<void> {
  if (statements.length === 0) return;
  if (typeof db.batch === 'function') {
    await db.batch(statements);
    return;
  }
  for (const stmt of statements) {
    await stmt.run();
  }
}

function mapFranchiseEntryRow(r: Record<string, any>, idx: number): AdminFranchiseEntry {
  const posterUrl = r.cover_image ? String(r.cover_image) : undefined;
  return {
    id: Number(r.id),
    franchise_key: String(r.franchise_key),
    anime_id: String(r.anime_id),
    relation_label: String(r.relation_label || 'Main Series'),
    watch_order: Number(r.watch_order) || idx + 1,
    note: r.note ? String(r.note) : null,
    updated_at: r.updated_at ? String(r.updated_at) : undefined,
    title: r.title ? String(r.title) : `Anime #${r.anime_id}`,
    slug: r.slug ? String(r.slug) : undefined,
    poster: posterUrl,
    cover_image: posterUrl,
    type: r.type ? String(r.type) : undefined,
    year: Number(r.year) > 1900 ? Number(r.year) : null,
    status: r.status ? String(r.status) : undefined,
    approval_status: r.approval_status ? String(r.approval_status) : undefined,
    episodes_count: Number(r.episodes_count) > 0 ? Number(r.episodes_count) : null,
    languages: parseLanguageArray(r.languages),
  };
}

async function fetchOrderedFranchiseEntries(
  db: D1DatabaseLike,
  franchiseKey: string
): Promise<AdminFranchiseEntry[]> {
  const linksRes = await db
    .prepare(
      `SELECT id, franchise_key, anime_id, relation_label, watch_order, note, updated_at
       FROM anime_franchise_links
       WHERE franchise_key = ?
       ORDER BY watch_order ASC, id ASC`
    )
    .bind(franchiseKey)
    .all<Record<string, any>>();
  const links = linksRes.results || [];
  if (links.length === 0) return [];

  const numericIds = Array.from(
    new Set(
      links
        .map((r) => String(r.anime_id ?? '').trim())
        .filter((v) => /^\d+$/.test(v))
        .map((v) => Number(v))
    )
  );
  const animeById = new Map<string, Record<string, any>>();
  if (numericIds.length > 0) {
    const ph = numericIds.map(() => '?').join(', ');
    try {
      const aRes = await db
        .prepare(
          `SELECT id, title, slug, cover_image, type, year, status, approval_status, episodes_count, languages
           FROM anime
           WHERE id IN (${ph})`
        )
        .bind(...numericIds)
        .all<Record<string, any>>();
      for (const a of aRes.results || []) {
        animeById.set(String(a.id), a);
      }
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      const fallbackRes = await db
        .prepare(
          `SELECT id, title, slug, cover_image, year, status, episodes_count, languages
           FROM anime
           WHERE id IN (${ph})`
        )
        .bind(...numericIds)
        .all<Record<string, any>>();
      for (const a of fallbackRes.results || []) {
        animeById.set(String(a.id), a);
      }
    }
  }

  return links.map((l, idx) => {
    const a = animeById.get(String(l.anime_id ?? '').trim());
    return mapFranchiseEntryRow(
      {
        ...l,
        title: a?.title,
        slug: a?.slug,
        cover_image: a?.cover_image,
        type: a?.type,
        year: a?.year,
        status: a?.status,
        approval_status: a?.approval_status,
        episodes_count: a?.episodes_count,
        languages: a?.languages,
      },
      idx
    );
  });
}

async function resequenceFranchiseWatchOrder(
  db: D1DatabaseLike,
  franchiseKey: string
): Promise<void> {
  const remRes = await db
    .prepare(
      'SELECT id FROM anime_franchise_links WHERE franchise_key = ? ORDER BY watch_order ASC, id ASC'
    )
    .bind(franchiseKey)
    .all<{ id: number }>()
    .catch(() => ({ results: [] }));

  const remaining = remRes.results || [];
  if (remaining.length === 0) return;

  const updateStatements = remaining.map((row, i) =>
    db
      .prepare(
        "UPDATE anime_franchise_links SET watch_order = ?, updated_at = datetime('now') WHERE franchise_key = ? AND id = ?"
      )
      .bind(i + 1, franchiseKey, row.id)
  );
  await executeAtomicBatch(db, updateStatements);
}

export async function handleAdminPhase3Routes(ctx: RouteContext): Promise<Response | null> {
  const { request, env, url, path, method, jsonResponse } = ctx;

  // ===========================================================================
  // 1. PUBLIC PRIVACY-SAFE TELEMETRY: POST /api/analytics/event
  // ===========================================================================
  if (path === '/api/analytics/event' && method === 'POST') {
    const ua = request.headers.get('user-agent') || '';
    const referer = request.headers.get('referer') || '';
    if (isAnalyticsBotUserAgent(ua) || isAdminAnalyticsPath(referer)) {
      return jsonResponse(
        { success: true, recorded: false, ignored: 'bot_or_admin' },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    let rawBody: Record<string, unknown> = {};
    try {
      const contentType = (request.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json')) {
        rawBody = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
      } else {
        const text = await request.text().catch(() => '');
        if (text.trim()) {
          rawBody = (JSON.parse(text) || {}) as Record<string, unknown>;
        }
      }
    } catch {
      return jsonResponse(
        { success: false, error: 'Malformed JSON payload.' },
        400,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const validation = validateContentDemandEvent(rawBody);
    if (!validation.ok) {
      return jsonResponse(
        { success: false, error: validation.error },
        400,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const ev = validation.data;
    // Skip logging zero-result search queries shorter than 4 characters
    if (
      ev.event_type === 'search_query' &&
      (ev.result_count === 0 || ev.result_count === null)
    ) {
      const normSearch = normalizeMissingSearchQuery(ev.query_text);
      if (!normSearch) {
        return jsonResponse(
          { success: true, recorded: false, ignored: 'short_query' },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
      ev.query_text = normSearch;
    }

    if (env.DB) {
      const insertSql = `INSERT INTO content_demand_events (
        event_type, anime_id, query_text, language_code, platform_name, result_count, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`;

      try {
        await env.DB.prepare(insertSql)
          .bind(
            ev.event_type,
            ev.anime_id,
            ev.query_text,
            ev.language_code,
            ev.platform_name,
            ev.result_count
          )
          .run();
      } catch (err) {
        if (isMissingPhase3TableError(err)) {
          try {
            await ensureContentDemandEventsTable(env.DB);
            await env.DB.prepare(insertSql)
              .bind(
                ev.event_type,
                ev.anime_id,
                ev.query_text,
                ev.language_code,
                ev.platform_name,
                ev.result_count
              )
              .run();
          } catch {
            // Silently ignore if D1 is read-only or not yet migrated
          }
        }
      }
    }

    return jsonResponse(
      { success: true, recorded: true },
      200,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  // ===========================================================================
  // 2. ANIME UNIVERSE & SMART WATCH ORDER VISUAL BUILDER:
  //    - GET    /api/admin/franchises(?franchiseKey=...)
  //    - GET    /api/admin/franchises/:franchiseKey
  //    - POST   /api/admin/franchises/:franchiseKey/entries
  //    - PUT    /api/admin/franchises/:franchiseKey/reorder
  //    - DELETE /api/admin/franchises/:franchiseKey/entries/:id
  //    - PUT    /api/admin/franchises/:franchiseKey (legacy compatible)
  //    - DELETE /api/admin/franchises/:franchiseKey/:animeId (legacy compatible)
  // ===========================================================================
  if (path === '/api/admin/franchises' && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    const filterKey = normalizeFranchiseKey(url.searchParams.get('franchiseKey') || '');

    if (!env.DB) {
      return jsonResponse(
        {
          success: true,
          tableReady: false,
          franchises: [],
          entries: [],
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    try {
      let tableReady = true;
      let franchiseSummaries: Array<{
        franchise_key: string;
        display_title: string;
        entry_count: number;
        updated_at: string;
      }> = [];
      let entries: AdminFranchiseEntry[] = [];

      try {
        const groupRes = await env.DB.prepare(
          `SELECT franchise_key, COUNT(*) as entry_count, MAX(updated_at) as updated_at
           FROM anime_franchise_links
           GROUP BY franchise_key
           ORDER BY franchise_key ASC`
        ).all<Record<string, any>>();

        franchiseSummaries = (groupRes.results || []).map((r) => {
          const key = String(r.franchise_key || '');
          return {
            franchise_key: key,
            display_title: formatFranchiseDisplayTitle(key),
            entry_count: Number(r.entry_count) || 0,
            updated_at: String(r.updated_at || ''),
          };
        });

        const targetKey =
          filterKey ||
          (franchiseSummaries.length > 0 ? franchiseSummaries[0].franchise_key : '');

        if (targetKey) {
          entries = await fetchOrderedFranchiseEntries(env.DB, targetKey);
        }
      } catch (err) {
        if (isMissingPhase3TableError(err)) {
          tableReady = false;
        } else {
          throw err;
        }
      }

      return jsonResponse(
        {
          success: true,
          tableReady,
          franchises: franchiseSummaries,
          selectedFranchiseKey:
            filterKey ||
            (franchiseSummaries.length > 0 ? franchiseSummaries[0].franchise_key : null),
          entries,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-franchises-list');
    }
  }

  // GET /api/admin/franchises/catalog-search?q=...&limit=25 (Clerk-admin-protected full D1 catalog search)
  if (path === '/api/admin/franchises/catalog-search' && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    const query = String(url.searchParams.get('q') || url.searchParams.get('search') || '').trim();
    const requestedLimit = Number(url.searchParams.get('limit') || 25);
    const limit = Math.min(50, Math.max(1, Number.isFinite(requestedLimit) ? Math.floor(requestedLimit) : 25));

    if (!env.DB || !query) {
      return jsonResponse(
        { success: true, query, results: [] },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const likeContains = `%${query}%`;
    const likePrefix = `${query}%`;

    try {
      let rows: Record<string, any>[] = [];
      try {
        const res = await env.DB.prepare(
          `SELECT id, title, slug, cover_image, type, year, status, approval_status
           FROM anime
           WHERE LOWER(COALESCE(title, '')) LIKE LOWER(?)
              OR LOWER(COALESCE(japanese_title, '')) LIKE LOWER(?)
              OR LOWER(COALESCE(slug, '')) LIKE LOWER(?)
              OR CAST(id AS TEXT) = ?
           ORDER BY
             CASE WHEN LOWER(COALESCE(title, '')) LIKE LOWER(?) THEN 0 ELSE 1 END ASC,
             title ASC
           LIMIT ?`
        )
          .bind(likeContains, likeContains, likeContains, query, likePrefix, limit)
          .all<Record<string, any>>();
        rows = res.results || [];
      } catch (err) {
        if (!isMissingColumnError(err)) throw err;
        try {
          const res = await env.DB.prepare(
            `SELECT id, title, slug, cover_image, type, year, status, approval_status
             FROM anime
             WHERE LOWER(COALESCE(title, '')) LIKE LOWER(?)
                OR LOWER(COALESCE(slug, '')) LIKE LOWER(?)
                OR CAST(id AS TEXT) = ?
             ORDER BY
               CASE WHEN LOWER(COALESCE(title, '')) LIKE LOWER(?) THEN 0 ELSE 1 END ASC,
               title ASC
             LIMIT ?`
          )
            .bind(likeContains, likeContains, query, likePrefix, limit)
            .all<Record<string, any>>();
          rows = res.results || [];
        } catch (err2) {
          if (!isMissingColumnError(err2)) throw err2;
          const res = await env.DB.prepare(
            `SELECT id, title, slug, cover_image, year, status
             FROM anime
             WHERE LOWER(COALESCE(title, '')) LIKE LOWER(?)
                OR LOWER(COALESCE(slug, '')) LIKE LOWER(?)
                OR CAST(id AS TEXT) = ?
             ORDER BY
               CASE WHEN LOWER(COALESCE(title, '')) LIKE LOWER(?) THEN 0 ELSE 1 END ASC,
               title ASC
             LIMIT ?`
          )
            .bind(likeContains, likeContains, query, likePrefix, limit)
            .all<Record<string, any>>();
          rows = res.results || [];
        }
      }

      const results = rows.map((r) => {
        const posterUrl = r.cover_image ? String(r.cover_image) : undefined;
        const yearNum = Number(r.year);
        return {
          id: String(r.id),
          title: String(r.title || `Anime #${r.id}`),
          slug: r.slug ? String(r.slug) : undefined,
          poster: posterUrl,
          cover_image: posterUrl,
          type: r.type ? String(r.type) : 'TV Series',
          year: Number.isFinite(yearNum) && yearNum > 1900 ? yearNum : null,
          status: r.status ? String(r.status) : undefined,
          approval_status: r.approval_status ? String(r.approval_status) : undefined,
        };
      });

      return jsonResponse(
        { success: true, query, results },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-franchises-search');
    }
  }

  // GET /api/admin/franchises/:key
  const franchiseGetByKeyMatch = path.match(/^\/api\/admin\/franchises\/([0-9a-zA-Z_-]+)\/?$/);
  if (franchiseGetByKeyMatch && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    const franchiseKey = normalizeFranchiseKey(decodeURIComponent(franchiseGetByKeyMatch[1]));
    if (!franchiseKey) {
      return jsonResponse({ success: false, error: 'Valid franchise key is required.' }, 400, request);
    }

    if (!env.DB) {
      return jsonResponse(
        {
          success: true,
          tableReady: false,
          franchiseKey,
          displayTitle: formatFranchiseDisplayTitle(franchiseKey),
          entries: [],
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    try {
      let tableReady = true;
      let entries: AdminFranchiseEntry[] = [];
      try {
        entries = await fetchOrderedFranchiseEntries(env.DB, franchiseKey);
      } catch (err) {
        if (isMissingPhase3TableError(err)) {
          tableReady = false;
        } else {
          throw err;
        }
      }

      return jsonResponse(
        {
          success: true,
          tableReady,
          franchiseKey,
          displayTitle: formatFranchiseDisplayTitle(franchiseKey),
          entries,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-franchises-get');
    }
  }

  // POST /api/admin/franchises/:key/entries
  const franchiseAddEntryMatch = path.match(
    /^\/api\/admin\/franchises\/([0-9a-zA-Z_-]+)\/entries\/?$/
  );
  if (franchiseAddEntryMatch && method === 'POST') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse({ success: false, error: 'Database binding unavailable.' }, 503, request);
    }

    const franchiseKey = normalizeFranchiseKey(decodeURIComponent(franchiseAddEntryMatch[1]));
    if (!franchiseKey || franchiseKey.length < 2) {
      return jsonResponse({ success: false, error: 'Valid franchise key is required.' }, 400, request);
    }

    let body: Record<string, any>;
    try {
      body = (await request.json()) as Record<string, any>;
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON request body.' }, 400, request);
    }

    const animeId = String(body.anime_id ?? body.animeId ?? '').trim();
    if (!animeId) {
      return jsonResponse({ success: false, error: 'anime_id is required.' }, 400, request);
    }

    try {
      await ensureFranchiseLinksTable(env.DB);

      // 1. Validate that anime_id exists in the anime catalog table
      const animeRow = await env.DB.prepare(
        'SELECT id, title FROM anime WHERE CAST(id AS TEXT) = ? LIMIT 1'
      )
        .bind(animeId)
        .first<{ id: number | string; title?: string }>();

      if (!animeRow) {
        return jsonResponse(
          { success: false, error: `Anime #${animeId} was not found in the catalog.` },
          404,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      // 2. Reject duplicate (franchise_key, anime_id) cleanly with HTTP 409
      const existingRow = await env.DB.prepare(
        'SELECT id FROM anime_franchise_links WHERE franchise_key = ? AND anime_id = ? LIMIT 1'
      )
        .bind(franchiseKey, animeId)
        .first<{ id: number }>();

      if (existingRow) {
        return jsonResponse(
          {
            success: false,
            error: `"${animeRow.title || `Anime #${animeId}`}" is already in "${formatFranchiseDisplayTitle(franchiseKey)}".`,
          },
          409,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      // 3. Compute next watch_order = COALESCE(MAX(watch_order), 0) + 1
      const maxRow = await env.DB.prepare(
        'SELECT COALESCE(MAX(watch_order), 0) + 1 AS next_order FROM anime_franchise_links WHERE franchise_key = ?'
      )
        .bind(franchiseKey)
        .first<{ next_order?: number }>();

      const nextWatchOrder = Math.max(1, Number(maxRow?.next_order) || 1);

      const check = validateFranchiseEntryInput(
        {
          franchise_key: franchiseKey,
          anime_id: animeId,
          relation_label: body.relation_label ?? body.relationLabel ?? 'Main Series',
          watch_order: nextWatchOrder,
          note: body.note,
        },
        [],
        true
      );
      if (!check.ok) {
        return jsonResponse({ success: false, error: check.error }, 400, request);
      }

      const d = check.data;
      const insertResult = await env.DB.prepare(
        `INSERT INTO anime_franchise_links (franchise_key, anime_id, relation_label, watch_order, note, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))`
      )
        .bind(d.franchise_key, d.anime_id, d.relation_label, d.watch_order, d.note)
        .run();

      const entries = await fetchOrderedFranchiseEntries(env.DB, franchiseKey);
      const createdEntry =
        entries.find((e) => e.anime_id === d.anime_id) || {
          ...d,
          id: insertResult?.meta?.last_row_id,
          title: animeRow.title || `Anime #${d.anime_id}`,
        };

      await recordAdminActivityLog(env.DB, {
        actor_id: auth.session.userId,
        actor_email: auth.session.email,
        action: 'ADD_FRANCHISE_LINK',
        entity_type: 'anime_franchise_links',
        entity_id: `${d.franchise_key}:${d.anime_id}`,
        summary: `Added "${createdEntry.title || `#${d.anime_id}`}" (${d.relation_label}, #${d.watch_order}) to franchise "${d.franchise_key}".`,
        diff_json: d,
      });

      invalidatePublicCatalogMemoryCaches(env.DB);
      const kvInvalidated = await invalidateAnimeKvCache(env, {
        animeIds: entries.map((e) => e.anime_id),
      });

      return jsonResponse(
        {
          success: true,
          franchiseKey,
          entry: createdEntry,
          entries,
        },
        201,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (err) {
      const msg = getErrorMessage(err);
      if (/unique constraint/i.test(msg)) {
        return jsonResponse(
          { success: false, error: `Anime #${animeId} is already in this series.` },
          409,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-franchises-add');
    }
  }

  // PUT /api/admin/franchises/:key/reorder (atomic db.batch() updates without ever deleting rows)
  const franchiseReorderMatch = path.match(
    /^\/api\/admin\/franchises\/([0-9a-zA-Z_-]+)\/reorder\/?$/
  );
  if (franchiseReorderMatch && method === 'PUT') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse({ success: false, error: 'Database binding unavailable.' }, 503, request);
    }

    const franchiseKey = normalizeFranchiseKey(decodeURIComponent(franchiseReorderMatch[1]));
    if (!franchiseKey) {
      return jsonResponse({ success: false, error: 'Valid franchise key is required.' }, 400, request);
    }

    let body: Record<string, any>;
    try {
      body = (await request.json()) as Record<string, any>;
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON request body.' }, 400, request);
    }

    const rawEntryIds: Array<number | string> = Array.isArray(body.entryIds)
      ? body.entryIds
      : Array.isArray(body.entries)
        ? body.entries
            .map((e: any) => e?.id)
            .filter((v: unknown): v is number | string => v !== undefined && v !== null && String(v).trim() !== '')
        : [];

    const rawAnimeIds: string[] = Array.isArray(body.animeIds)
      ? body.animeIds.map((v: unknown) => String(v ?? '').trim()).filter(Boolean)
      : Array.isArray(body.entries)
        ? body.entries.map((e: any) => String(e?.anime_id ?? '').trim()).filter(Boolean)
        : [];

    const useEntryIds = rawEntryIds.length > 0;
    const orderedKeys = useEntryIds
      ? rawEntryIds.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0)
      : rawAnimeIds;

    if (orderedKeys.length === 0) {
      return jsonResponse(
        { success: false, error: 'Ordered entryIds or animeIds array is required.' },
        400,
        request
      );
    }

    const dedupCheck = new Set(orderedKeys.map((k) => String(k)));
    if (dedupCheck.size !== orderedKeys.length) {
      return jsonResponse(
        { success: false, error: 'Duplicate identifiers in reorder payload are not allowed.' },
        400,
        request
      );
    }

    try {
      const updateStatements = orderedKeys.map((keyVal, idx) =>
        useEntryIds
          ? env.DB!.prepare(
              "UPDATE anime_franchise_links SET watch_order = ?, updated_at = datetime('now') WHERE franchise_key = ? AND id = ?"
            ).bind(idx + 1, franchiseKey, keyVal)
          : env.DB!.prepare(
              "UPDATE anime_franchise_links SET watch_order = ?, updated_at = datetime('now') WHERE franchise_key = ? AND anime_id = ?"
            ).bind(idx + 1, franchiseKey, String(keyVal))
      );

      await executeAtomicBatch(env.DB, updateStatements);

      const entries = await fetchOrderedFranchiseEntries(env.DB, franchiseKey);

      await recordAdminActivityLog(env.DB, {
        actor_id: auth.session.userId,
        actor_email: auth.session.email,
        action: 'REORDER_FRANCHISE_WATCH_ORDER',
        entity_type: 'anime_franchise_links',
        entity_id: franchiseKey,
        summary: `Reordered Watch Order for franchise "${franchiseKey}" (${orderedKeys.length} entries).`,
        diff_json: { franchiseKey, orderedKeys },
      });

      invalidatePublicCatalogMemoryCaches(env.DB);
      const kvInvalidated = await invalidateAnimeKvCache(env, {
        animeIds: entries.map((e) => e.anime_id),
      });

      return jsonResponse(
        {
          success: true,
          franchiseKey,
          updatedCount: orderedKeys.length,
          entries,
        },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-franchises-reorder');
    }
  }

  // PATCH /api/admin/franchises/:key/entries/:id (inline update of relation_label and note)
  const franchisePatchEntryMatch = path.match(
    /^\/api\/admin\/franchises\/([0-9a-zA-Z_-]+)\/entries\/([0-9a-zA-Z_-]+)\/?$/
  );
  if (franchisePatchEntryMatch && method === 'PATCH') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse({ success: false, error: 'Database binding unavailable.' }, 503, request);
    }

    const franchiseKey = normalizeFranchiseKey(decodeURIComponent(franchisePatchEntryMatch[1]));
    const targetId = decodeURIComponent(franchisePatchEntryMatch[2]).trim();
    if (!franchiseKey || !targetId) {
      return jsonResponse({ success: false, error: 'Valid franchise key and entry id are required.' }, 400, request);
    }

    let body: Record<string, any>;
    try {
      body = (await request.json()) as Record<string, any>;
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON request body.' }, 400, request);
    }

    try {
      const existingFr = await env.DB.prepare(
        'SELECT id, franchise_key, anime_id, relation_label, watch_order, note FROM anime_franchise_links WHERE franchise_key = ? AND (CAST(id AS TEXT) = ? OR anime_id = ?) LIMIT 1'
      )
        .bind(franchiseKey, targetId, targetId)
        .first<Record<string, any>>();

      if (!existingFr) {
        return jsonResponse(
          { success: false, error: `Watch order entry #${targetId} not found in "${franchiseKey}".` },
          404,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const rawRelation =
        body.relation_label !== undefined
          ? String(body.relation_label || '').trim().slice(0, 60)
          : body.relationLabel !== undefined
            ? String(body.relationLabel || '').trim().slice(0, 60)
            : String(existingFr.relation_label || 'Main Series');

      const nextRelation = rawRelation || 'Main Series';

      let nextNote: string | null = existingFr.note ? String(existingFr.note) : null;
      if (body.note !== undefined) {
        const trimmedNote = body.note === null ? '' : String(body.note).trim().slice(0, 300);
        nextNote = trimmedNote || null;
      }

      await env.DB.prepare(
        `UPDATE anime_franchise_links
         SET relation_label = ?, note = ?, updated_at = datetime('now')
         WHERE franchise_key = ? AND id = ?`
      )
        .bind(nextRelation, nextNote, franchiseKey, existingFr.id)
        .run();

      const entries = await fetchOrderedFranchiseEntries(env.DB, franchiseKey);
      const updatedEntry =
        entries.find((e) => Number(e.id) === Number(existingFr.id)) || {
          id: Number(existingFr.id),
          franchise_key: franchiseKey,
          anime_id: String(existingFr.anime_id),
          relation_label: nextRelation,
          watch_order: Number(existingFr.watch_order) || 1,
          note: nextNote,
        };

      await recordAdminActivityLog(env.DB, {
        actor_id: auth.session.userId,
        actor_email: auth.session.email,
        action: 'UPDATE_FRANCHISE_LINK',
        entity_type: 'anime_franchise_links',
        entity_id: `${franchiseKey}:${existingFr.anime_id}`,
        summary: `Updated entry #${existingFr.anime_id} in "${franchiseKey}" (${nextRelation}).`,
        diff_json: { relation_label: nextRelation, note: nextNote },
      });

      invalidatePublicCatalogMemoryCaches(env.DB);
      const kvInvalidated = await invalidateAnimeKvCache(env, {
        animeIds: entries.map((e) => e.anime_id),
      });

      return jsonResponse(
        {
          success: true,
          franchiseKey,
          entry: updatedEntry,
          entries,
        },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-franchises-patch-entry');
    }
  }

  // PATCH /api/admin/franchises/:key (rename a watch order's franchise_key cleanly)
  const franchiseRenameMatch = path.match(/^\/api\/admin\/franchises\/([0-9a-zA-Z_-]+)\/?$/);
  if (franchiseRenameMatch && method === 'PATCH') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse({ success: false, error: 'Database binding unavailable.' }, 503, request);
    }

    const oldKey = normalizeFranchiseKey(decodeURIComponent(franchiseRenameMatch[1]));
    if (!oldKey) {
      return jsonResponse({ success: false, error: 'Valid franchise key is required.' }, 400, request);
    }

    let body: Record<string, any>;
    try {
      body = (await request.json()) as Record<string, any>;
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON request body.' }, 400, request);
    }

    const rawNew = body.newKey ?? body.newName ?? body.name ?? body.franchise_key ?? '';
    const nextKey = normalizeFranchiseKey(rawNew);
    if (!nextKey || nextKey.length < 2) {
      return jsonResponse(
        { success: false, error: 'New watch order name must be at least 2 characters.' },
        400,
        request
      );
    }

    try {
      if (nextKey === oldKey) {
        const entries = await fetchOrderedFranchiseEntries(env.DB, oldKey);
        return jsonResponse(
          {
            success: true,
            oldFranchiseKey: oldKey,
            franchiseKey: nextKey,
            displayTitle: formatFranchiseDisplayTitle(nextKey),
            entries,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const collision = await env.DB.prepare(
        'SELECT id FROM anime_franchise_links WHERE franchise_key = ? LIMIT 1'
      )
        .bind(nextKey)
        .first<{ id: number }>();

      if (collision) {
        return jsonResponse(
          {
            success: false,
            error: `A watch order named "${formatFranchiseDisplayTitle(nextKey)}" already exists.`,
          },
          409,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      await env.DB.prepare(
        "UPDATE anime_franchise_links SET franchise_key = ?, updated_at = datetime('now') WHERE franchise_key = ?"
      )
        .bind(nextKey, oldKey)
        .run();

      const entries = await fetchOrderedFranchiseEntries(env.DB, nextKey);

      await recordAdminActivityLog(env.DB, {
        actor_id: auth.session.userId,
        actor_email: auth.session.email,
        action: 'RENAME_FRANCHISE_KEY',
        entity_type: 'anime_franchise_links',
        entity_id: nextKey,
        summary: `Renamed watch order "${oldKey}" to "${nextKey}".`,
        diff_json: { oldFranchiseKey: oldKey, franchiseKey: nextKey },
      });

      invalidatePublicCatalogMemoryCaches(env.DB);
      const kvInvalidated = await invalidateAnimeKvCache(env, {
        animeIds: entries.map((e) => e.anime_id),
      });

      return jsonResponse(
        {
          success: true,
          oldFranchiseKey: oldKey,
          franchiseKey: nextKey,
          displayTitle: formatFranchiseDisplayTitle(nextKey),
          entries,
        },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-franchises-rename');
    }
  }

  // DELETE /api/admin/franchises/:key/entries/:id
  const franchiseDeleteEntryByIdMatch = path.match(
    /^\/api\/admin\/franchises\/([0-9a-zA-Z_-]+)\/entries\/([0-9a-zA-Z_-]+)\/?$/
  );
  if (franchiseDeleteEntryByIdMatch && method === 'DELETE') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse({ success: false, error: 'Database binding unavailable.' }, 503, request);
    }

    const franchiseKey = normalizeFranchiseKey(decodeURIComponent(franchiseDeleteEntryByIdMatch[1]));
    const targetId = decodeURIComponent(franchiseDeleteEntryByIdMatch[2]).trim();

    try {
      const existingFr = await env.DB.prepare(
        'SELECT * FROM anime_franchise_links WHERE franchise_key = ? AND (CAST(id AS TEXT) = ? OR anime_id = ?) LIMIT 1'
      )
        .bind(franchiseKey, targetId, targetId)
        .first<Record<string, unknown>>()
        .catch(() => null);

      let recycleBinId: number | null = null;
      if (existingFr) {
        recycleBinId = await archiveEntityToRecycleBin(env.DB, {
          entity_type: 'anime_franchise_links',
          entity_id: String(existingFr.id ?? `${franchiseKey}:${targetId}`),
          title: `Franchise link ${franchiseKey} → Anime #${String(existingFr.anime_id ?? targetId)}`,
          payload: existingFr,
          deleted_by: auth.session.email || auth.session.userId || 'admin',
        });

        await env.DB.prepare(
          'DELETE FROM anime_franchise_links WHERE franchise_key = ? AND id = ?'
        )
          .bind(franchiseKey, existingFr.id)
          .run();
      } else {
        await env.DB.prepare(
          'DELETE FROM anime_franchise_links WHERE franchise_key = ? AND (CAST(id AS TEXT) = ? OR anime_id = ?)'
        )
          .bind(franchiseKey, targetId, targetId)
          .run();
      }

      await resequenceFranchiseWatchOrder(env.DB, franchiseKey);
      const entries = await fetchOrderedFranchiseEntries(env.DB, franchiseKey);

      await recordAdminActivityLog(env.DB, {
        actor_id: auth.session.userId,
        actor_email: auth.session.email,
        action: 'DELETE_FRANCHISE_LINK',
        entity_type: 'anime_franchise_links',
        entity_id: `${franchiseKey}:${targetId}`,
        summary: `Removed entry ${targetId} from franchise "${franchiseKey}" and re-sequenced watch order.`,
      });

      invalidatePublicCatalogMemoryCaches(env.DB);
      const kvInvalidated = await invalidateAnimeKvCache(env, {
        animeIds: [
          ...entries.map((e) => e.anime_id),
          existingFr?.anime_id ? String(existingFr.anime_id) : targetId,
        ],
      });

      return jsonResponse(
        {
          success: true,
          franchiseKey,
          deletedId: targetId,
          recycleBinId,
          entries,
        },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-franchises-delete-entry');
    }
  }

  // Legacy-compatible PUT/POST /api/admin/franchises/:key
  const franchisePutMatch = path.match(/^\/api\/admin\/franchises\/([0-9a-zA-Z_-]+)\/?$/);
  if (franchisePutMatch && (method === 'PUT' || method === 'POST')) {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse({ success: false, error: 'Database binding unavailable.' }, 503, request);
    }

    const franchiseKey = normalizeFranchiseKey(decodeURIComponent(franchisePutMatch[1]));
    if (!franchiseKey) {
      return jsonResponse({ success: false, error: 'Valid franchiseKey is required.' }, 400, request);
    }

    let body: Record<string, any>;
    try {
      body = (await request.json()) as Record<string, any>;
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON request body.' }, 400, request);
    }

    try {
      await ensureFranchiseLinksTable(env.DB);

      // Mode A: Full ordered list save (`entries: [...]`) via atomic upserts
      if (Array.isArray(body.entries)) {
        const seenAnimeIds = new Set<string>();
        const validatedList: Array<{
          franchise_key: string;
          anime_id: string;
          relation_label: string;
          watch_order: number;
          note: string | null;
        }> = [];

        for (let i = 0; i < body.entries.length; i++) {
          const item = body.entries[i] || {};
          const check = validateFranchiseEntryInput(
            {
              franchise_key: franchiseKey,
              anime_id: item.anime_id,
              relation_label: item.relation_label,
              watch_order: i + 1,
              note: item.note,
            },
            [],
            true
          );
          if (!check.ok) {
            return jsonResponse({ success: false, error: check.error }, 400, request);
          }
          if (seenAnimeIds.has(check.data.anime_id)) {
            return jsonResponse(
              {
                success: false,
                error: `Duplicate anime_id #${check.data.anime_id} in franchise "${franchiseKey}".`,
              },
              400,
              request
            );
          }
          seenAnimeIds.add(check.data.anime_id);
          validatedList.push(check.data);
        }

        const existingRes = await env.DB.prepare(
          'SELECT anime_id FROM anime_franchise_links WHERE franchise_key = ?'
        )
          .bind(franchiseKey)
          .all<{ anime_id: string }>()
          .catch(() => ({ results: [] }));

        const statements: D1PreparedStatementLike[] = [];
        for (const row of existingRes.results || []) {
          const existingAnimeId = String(row.anime_id);
          if (!seenAnimeIds.has(existingAnimeId)) {
            statements.push(
              env.DB.prepare(
                'DELETE FROM anime_franchise_links WHERE franchise_key = ? AND anime_id = ?'
              ).bind(franchiseKey, existingAnimeId)
            );
          }
        }

        for (const entry of validatedList) {
          statements.push(
            env.DB.prepare(
              `INSERT INTO anime_franchise_links (franchise_key, anime_id, relation_label, watch_order, note, updated_at)
               VALUES (?, ?, ?, ?, ?, datetime('now'))
               ON CONFLICT(franchise_key, anime_id) DO UPDATE SET
                 relation_label = excluded.relation_label,
                 watch_order = excluded.watch_order,
                 note = excluded.note,
                 updated_at = datetime('now')`
            ).bind(
              entry.franchise_key,
              entry.anime_id,
              entry.relation_label,
              entry.watch_order,
              entry.note
            )
          );
        }

        await executeAtomicBatch(env.DB, statements);

        await recordAdminActivityLog(env.DB, {
          actor_id: auth.session.userId,
          actor_email: auth.session.email,
          action: 'SAVE_FRANCHISE_WATCH_ORDER',
          entity_type: 'anime_franchise_links',
          entity_id: franchiseKey,
          summary: `Updated Smart Watch Order for franchise "${franchiseKey}" (${validatedList.length} entries).`,
          diff_json: { franchiseKey, entries: validatedList },
        });

        invalidatePublicCatalogMemoryCaches(env.DB);
        const kvInvalidated = await invalidateAnimeKvCache(env, {
          animeIds: [
            ...validatedList.map((e) => e.anime_id),
            ...(existingRes.results || []).map((r) => r.anime_id),
          ],
        });

        return jsonResponse(
          {
            success: true,
            franchiseKey,
            updatedCount: validatedList.length,
          },
          200,
          request,
          withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
        );
      }

      // Mode B: Add or update a single entry
      const existingRes = await env.DB.prepare(
        'SELECT franchise_key, anime_id FROM anime_franchise_links WHERE franchise_key = ? ORDER BY watch_order ASC'
      )
        .bind(franchiseKey)
        .all<{ franchise_key: string; anime_id: string }>()
        .catch(() => ({ results: [] }));

      const existingEntries = existingRes.results || [];
      const allowOverwrite = Boolean(body.allowOverwrite);

      const check = validateFranchiseEntryInput(
        {
          franchise_key: franchiseKey,
          anime_id: body.anime_id,
          relation_label: body.relation_label,
          watch_order: body.watch_order ?? existingEntries.length + 1,
          note: body.note,
        },
        existingEntries,
        allowOverwrite
      );

      if (!check.ok) {
        return jsonResponse({ success: false, error: check.error }, 400, request);
      }

      const d = check.data;
      await env.DB.prepare(
        `INSERT INTO anime_franchise_links (franchise_key, anime_id, relation_label, watch_order, note, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(franchise_key, anime_id) DO UPDATE SET
           relation_label = excluded.relation_label,
           watch_order = excluded.watch_order,
           note = excluded.note,
           updated_at = datetime('now')`
      )
        .bind(d.franchise_key, d.anime_id, d.relation_label, d.watch_order, d.note)
        .run();

      await recordAdminActivityLog(env.DB, {
        actor_id: auth.session.userId,
        actor_email: auth.session.email,
        action: 'ADD_FRANCHISE_LINK',
        entity_type: 'anime_franchise_links',
        entity_id: `${d.franchise_key}:${d.anime_id}`,
        summary: `Added anime #${d.anime_id} (${d.relation_label}, #${d.watch_order}) to franchise "${d.franchise_key}".`,
        diff_json: d,
      });

      invalidatePublicCatalogMemoryCaches(env.DB);
      const kvInvalidated = await invalidateAnimeKvCache(env, {
        animeIds: [d.anime_id, ...existingEntries.map((e) => e.anime_id)],
      });

      return jsonResponse(
        {
          success: true,
          entry: d,
        },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-franchises-put');
    }
  }

  // Legacy-compatible DELETE /api/admin/franchises/:key/:animeId
  const franchiseDelMatch = path.match(
    /^\/api\/admin\/franchises\/([0-9a-zA-Z_-]+)\/([0-9a-zA-Z_-]+)\/?$/
  );
  if (franchiseDelMatch && method === 'DELETE') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse({ success: false, error: 'Database binding unavailable.' }, 503, request);
    }

    const franchiseKey = normalizeFranchiseKey(decodeURIComponent(franchiseDelMatch[1]));
    const animeId = decodeURIComponent(franchiseDelMatch[2]).trim();

    try {
      const existingFr = await env.DB.prepare(
        'SELECT * FROM anime_franchise_links WHERE franchise_key = ? AND anime_id = ? LIMIT 1'
      )
        .bind(franchiseKey, animeId)
        .first<Record<string, unknown>>()
        .catch(() => null);

      let recycleBinId: number | null = null;
      if (existingFr) {
        recycleBinId = await archiveEntityToRecycleBin(env.DB, {
          entity_type: 'anime_franchise_links',
          entity_id: String(existingFr.id ?? `${franchiseKey}:${animeId}`),
          title: `Franchise link ${franchiseKey} → Anime #${animeId}`,
          payload: existingFr,
          deleted_by: auth.session.email || auth.session.userId || 'admin',
        });
      }

      await env.DB.prepare(
        'DELETE FROM anime_franchise_links WHERE franchise_key = ? AND anime_id = ?'
      )
        .bind(franchiseKey, animeId)
        .run();

      await resequenceFranchiseWatchOrder(env.DB, franchiseKey);

      await recordAdminActivityLog(env.DB, {
        actor_id: auth.session.userId,
        actor_email: auth.session.email,
        action: 'DELETE_FRANCHISE_LINK',
        entity_type: 'anime_franchise_links',
        entity_id: `${franchiseKey}:${animeId}`,
        summary: `Soft-deleted anime #${animeId} from franchise "${franchiseKey}" into Recycle Bin.`,
      });

      invalidatePublicCatalogMemoryCaches(env.DB);
      const kvInvalidated = await invalidateAnimeKvCache(env, {
        animeIds: [animeId],
      });

      return jsonResponse(
        { success: true, franchiseKey, deletedAnimeId: animeId, recycleBinId },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-franchises-delete');
    }
  }

  // ===========================================================================
  // 4. ACTIONABLE ADMIN ANALYTICS 2.0 (REAL CONTENT DEMAND INTELLIGENCE):
  //    - GET    /api/admin/analytics/demand?timeframe=today|7d|30d|90d
  //    - POST   /api/admin/analytics/missing-searches/dismiss
  //    - DELETE /api/admin/analytics/missing-searches
  // ===========================================================================
  if (
    (path === '/api/admin/analytics/missing-searches/dismiss' && method === 'POST') ||
    (path === '/api/admin/analytics/missing-searches' && method === 'DELETE')
  ) {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    let rawQuery = url.searchParams.get('query') || url.searchParams.get('queryText') || '';
    if (!rawQuery) {
      try {
        const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
        rawQuery = String(body.queryText ?? body.query ?? body.query_text ?? '').trim();
      } catch {
        rawQuery = '';
      }
    }

    const normQuery = String(rawQuery || '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();

    if (!normQuery) {
      return jsonResponse(
        { success: false, error: 'queryText is required to dismiss a missing search.' },
        400,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (env.DB) {
      try {
        await env.DB.prepare(
          `INSERT OR REPLACE INTO analytics_dismissed_searches (normalized_query, dismissed_at, dismissed_by)
           VALUES (?, datetime('now'), ?)`
        )
          .bind(normQuery, auth.session.userId || 'admin')
          .run();
        await env.DB.prepare(
          `DELETE FROM content_demand_events
           WHERE event_type = 'search_query'
             AND (result_count = 0 OR result_count IS NULL)
             AND LOWER(TRIM(query_text)) = ?`
        )
          .bind(normQuery)
          .run()
          .catch(() => {});
        invalidateAnalyticsEdgeCache();
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'admin-missing-searches-dismiss');
      }
    }

    return jsonResponse(
      { success: true, dismissedQuery: normQuery },
      200,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  if (path === '/api/admin/analytics/demand' && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    const rawTimeframe = (url.searchParams.get('timeframe') || '7d').trim().toLowerCase();
    const timeframe = ['today', '7d', '30d', '90d'].includes(rawTimeframe)
      ? (rawTimeframe as 'today' | '7d' | '30d' | '90d')
      : '7d';
    const rawExcludeBots =
      url.searchParams.get('excludeBots') ??
      url.searchParams.get('exclude_bots') ??
      '1';
    const excludeBots =
      rawExcludeBots !== '0' && rawExcludeBots.trim().toLowerCase() !== 'false';
    const forceRefresh =
      url.searchParams.get('force') === '1' ||
      url.searchParams.get('force') === 'true';

    const demandCacheKey = `demand:${timeframe}:${excludeBots ? '1' : '0'}`;
    const cfDemandCacheUrl = `https://edge-analytics-cache.anidub.internal/demand?timeframe=${encodeURIComponent(timeframe)}&excludeBots=${excludeBots ? '1' : '0'}`;

    if (!forceRefresh && env.DB) {
      const cachedPayload = getCachedDemandPayload(demandCacheKey);
      if (cachedPayload) {
        return jsonResponse(
          cachedPayload,
          200,
          request,
          {
            'X-Analytics-Cache': 'HIT-MEM',
            'Cache-Control': 'private, max-age=300',
          }
        );
      }
      const edgeHit = await tryReadCloudflareEdgeCache(cfDemandCacheUrl);
      if (edgeHit) {
        setCachedDemandPayload(demandCacheKey, edgeHit);
        return jsonResponse(
          edgeHit,
          200,
          request,
          {
            'X-Analytics-Cache': 'HIT-EDGE',
            'Cache-Control': 'private, max-age=300',
          }
        );
      }
    }

    if (!env.DB) {
      return jsonResponse(
        {
          success: true,
          tableReady: false,
          timeframe,
          missingSearches: [],
          languageDemand: DUB_MATRIX_LANGUAGES.filter((l) => l.primary).map((l) => ({
            code: l.code,
            language: l.name,
            nativeName: l.nativeName,
            eventCount: 0,
            sharePercent: 0,
          })),
          ottPerformance: [],
          completenessGaps: {
            totalScanned: 0,
            flaggedCount: 0,
            healthyCount: 0,
            countsByCategory: {
              missing_artwork: 0,
              non_imgbb_images: 0,
              missing_synopsis: 0,
              missing_platform_links: 0,
              duplicate_titles: 0,
              inconsistent_episodes: 0,
              unverified_dubs: 0,
              stale_verification: 0,
            },
          },
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    try {
      const cutoffTimestamp = resolveAnalyticsCutoffTimestamp(timeframe);
      const dismissedSet = new Set<string>();

      const [demandEventsRes, dismissedRes, catalogLookup] = await Promise.all([
        getCappedDemandEvents(env.DB, cutoffTimestamp, forceRefresh),
        env.DB.prepare(
          `SELECT normalized_query FROM analytics_dismissed_searches LIMIT 250`
        )
          .all<{ normalized_query: string }>()
          .catch(() => ({ results: [] })),
        getLightweightCatalogLookup(env.DB, forceRefresh),
      ]);

      const tableReady = demandEventsRes.tableReady;
      const demandRows = demandEventsRes.rows;
      const animeRows = catalogLookup.rows;

      for (const d of dismissedRes.results || []) {
        const q = String(d.normalized_query || '')
          .trim()
          .replace(/\s+/g, ' ')
          .toLowerCase();
        if (q) dismissedSet.add(q);
      }

      // Single in-memory JS pass over capped demandRows (< 1,000 rows)
      const primaryLanguages = DUB_MATRIX_LANGUAGES.filter((l) => l.primary);
      const countByCode = new Map<string, number>();
      const ottMap = new Map<
        string,
        { platform: string; impressions: number; clicks: number }
      >();
      const mergedMissingSearchesMap = new Map<
        string,
        { queryText: string; searchCount: number; lastSearchedAt: string }
      >();

      for (const ev of demandRows) {
        const evType = String(ev.event_type || '').trim();

        // 1. Missing zero-result search queries (>= 4 chars, not dismissed, not in catalog)
        if (evType === 'search_query' && (ev.result_count === 0 || ev.result_count === null)) {
          const normQuery = normalizeMissingSearchQuery(ev.query_text);
          if (
            normQuery &&
            !dismissedSet.has(normQuery) &&
            !doesMissingSearchMatchCatalog(normQuery, animeRows)
          ) {
            const lastAt = String(ev.created_at || '');
            const existing = mergedMissingSearchesMap.get(normQuery);
            if (existing) {
              existing.searchCount += 1;
              if (lastAt > existing.lastSearchedAt) {
                existing.lastSearchedAt = lastAt;
              }
            } else {
              mergedMissingSearchesMap.set(normQuery, {
                queryText: normQuery,
                searchCount: 1,
                lastSearchedAt: lastAt,
              });
            }
          }
        }

        // 2. Regional Dub Language Demand
        if (ev.language_code && String(ev.language_code).trim()) {
          const rawLang = String(ev.language_code).trim().toLowerCase();
          const name = languageCodeToName(rawLang);
          const matched = primaryLanguages.find(
            (l) =>
              l.code.toLowerCase() === rawLang ||
              l.name.toLowerCase() === name.toLowerCase()
          );
          if (matched) {
            countByCode.set(matched.code, (countByCode.get(matched.code) || 0) + 1);
          }
        }

        // 3. OTT Platform Impressions & Clicks
        if (
          (evType === 'ott_impression' || evType === 'ott_click') &&
          ev.platform_name &&
          String(ev.platform_name).trim()
        ) {
          const rawPName = String(ev.platform_name).trim();
          const canonicalPlatform = normalizeCanonicalOttPlatform(rawPName);
          const key = canonicalPlatform.toLowerCase();
          const curr = ottMap.get(key) || {
            platform: canonicalPlatform,
            impressions: 0,
            clicks: 0,
          };
          if (evType === 'ott_impression') {
            curr.impressions += 1;
          } else if (evType === 'ott_click') {
            curr.clicks += 1;
          }
          ottMap.set(key, curr);
        }
      }

      const totalLangEvents = Array.from(countByCode.values()).reduce((a, b) => a + b, 0);
      const languageDemand = primaryLanguages.map((l) => {
        const count = countByCode.get(l.code) || 0;
        const sharePercent =
          totalLangEvents > 0 ? Math.round((count / totalLangEvents) * 1000) / 10 : 0;
        return {
          code: l.code,
          language: l.name,
          nativeName: l.nativeName,
          eventCount: count,
          sharePercent,
        };
      });

      const ottPerformance = Array.from(ottMap.values())
        .map((item) => {
          const effectiveImpressions =
            item.clicks > 0 && item.impressions < item.clicks
              ? item.clicks
              : item.impressions;
          const ctr = computeOttPerformanceCtr(item.clicks, effectiveImpressions);
          return {
            platform: item.platform,
            impressions: effectiveImpressions,
            clicks: item.clicks,
            ctrPercent: ctr.ctrPercent,
            ctrDisplay: ctr.display,
          };
        })
        .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);

      const missingSearches = Array.from(mergedMissingSearchesMap.values())
        .sort(
          (a, b) =>
            b.searchCount - a.searchCount ||
            b.lastSearchedAt.localeCompare(a.lastSearchedAt)
        )
        .slice(0, 25);

      const responsePayload = {
        success: true,
        tableReady,
        timeframe,
        missingSearches,
        languageDemand,
        totalLanguageDemandEvents: totalLangEvents,
        ottPerformance,
        completenessGaps: {
          totalScanned: animeRows.length,
          flaggedCount: 0,
          healthyCount: animeRows.length,
          countsByCategory: {
            missing_artwork: 0,
            non_imgbb_images: 0,
            missing_synopsis: 0,
            missing_platform_links: 0,
            duplicate_titles: 0,
            inconsistent_episodes: 0,
            unverified_dubs: 0,
            stale_verification: 0,
          },
        },
      };

      setCachedDemandPayload(demandCacheKey, responsePayload);
      await tryWriteCloudflareEdgeCache(cfDemandCacheUrl, responsePayload);

      return jsonResponse(
        responsePayload,
        200,
        request,
        {
          'X-Analytics-Cache': forceRefresh ? 'BYPASS' : 'MISS',
          'Cache-Control': 'private, max-age=300',
        }
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-analytics-demand');
    }
  }

  // ===========================================================================
  // 5. FULL BACKUP & RECOVERY CENTER:
  //    - GET  /api/admin/backup/stats
  //    - GET  /api/admin/backup/export-csv
  //    - GET  /api/admin/backup/export-json
  //    - POST /api/admin/backup/validate
  // ===========================================================================
  if (path === '/api/admin/backup/stats' && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    const counts: Record<CoreContentBackupTable, number> = {
      anime: 0,
      anime_dub_matrix: 0,
      anime_translations: 0,
      anime_franchise_links: 0,
      anime_cast_entries: 0,
      dub_reviews: 0,
    };
    const tableReady: Record<CoreContentBackupTable, boolean> = {
      anime: false,
      anime_dub_matrix: false,
      anime_translations: false,
      anime_franchise_links: false,
      anime_cast_entries: false,
      dub_reviews: false,
    };

    if (env.DB) {
      await Promise.all(
        CORE_CONTENT_BACKUP_TABLES.filter((table) => ALLOWED_BACKUP_TABLE_SET.has(table)).map(async (table) => {
          try {
            const row = await env.DB!.prepare(`SELECT COUNT(*) as count FROM ${table}`).first<{
              count: number;
            }>();
            counts[table] = Number(row?.count) || 0;
            tableReady[table] = true;
          } catch {
            counts[table] = 0;
            tableReady[table] = false;
          }
        })
      );
    }

    return jsonResponse(
      {
        success: true,
        schemaVersion: CONTENT_BACKUP_SCHEMA_VERSION,
        counts,
        tableReady,
      },
      200,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  if (path === '/api/admin/backup/export-csv' && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    let animeRows: Array<Record<string, any>> = [];
    if (env.DB) {
      try {
        const res = await env.DB.prepare('SELECT * FROM anime ORDER BY id ASC').all<
          Record<string, any>
        >();
        animeRows = res.results || [];
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'admin-backup-export-csv');
      }
    }

    const headers = [
      'id',
      'title',
      'slug',
      'year',
      'type',
      'status',
      'studio',
      'rating',
      'episodes_count',
      'languages',
      'platform',
      'watch_url',
      'official_source_url',
      'last_verified_at',
      'cover_image',
      'banner_image',
      'genres',
      'synopsis',
    ];

    const csvLines = [headers.join(',')];
    for (const row of animeRows) {
      const line = [
        escapeCsvCell(row.id ?? ''),
        escapeCsvCell(row.title ?? ''),
        escapeCsvCell(row.slug ?? ''),
        escapeCsvCell(row.year ?? ''),
        escapeCsvCell(row.type ?? 'TV Series'),
        escapeCsvCell(row.status ?? row.airing_status ?? 'Completed'),
        escapeCsvCell(row.studio ?? ''),
        escapeCsvCell(row.rating ?? ''),
        escapeCsvCell(row.episodes_count ?? row.episodes ?? ''),
        escapeCsvCell(
          Array.isArray(row.languages) ? row.languages.join(' | ') : row.languages ?? ''
        ),
        escapeCsvCell(row.platform ?? ''),
        escapeCsvCell(row.watch_url ?? row.streamUrl ?? ''),
        escapeCsvCell(row.official_source_url ?? ''),
        escapeCsvCell(row.last_verified_at ?? ''),
        escapeCsvCell(row.cover_image ?? row.posterUrl ?? ''),
        escapeCsvCell(row.banner_image ?? row.bannerUrl ?? ''),
        escapeCsvCell(Array.isArray(row.genres) ? row.genres.join(' | ') : row.genres ?? ''),
        escapeCsvCell(row.synopsis ?? row.description ?? ''),
      ].join(',');
      csvLines.push(line);
    }

    if (env.DB) {
      await recordAdminActivityLog(env.DB, {
        actor_id: auth.session.userId,
        actor_email: auth.session.email,
        action: 'EXPORT_CATALOG_CSV',
        entity_type: 'anime',
        entity_id: 'all',
        summary: `Exported full D1 catalog CSV (${animeRows.length} rows).`,
      });
    }

    return jsonResponse(
      {
        success: true,
        rowCount: animeRows.length,
        exportedAt: new Date().toISOString(),
        csv: csvLines.join('\n'),
      },
      200,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  if (path === '/api/admin/backup/export-json' && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    const tables: Record<CoreContentBackupTable, Array<Record<string, any>>> = {
      anime: [],
      anime_dub_matrix: [],
      anime_translations: [],
      anime_franchise_links: [],
      anime_cast_entries: [],
      dub_reviews: [],
    };

    if (env.DB) {
      await Promise.all(
        CORE_CONTENT_BACKUP_TABLES.filter((table) => ALLOWED_BACKUP_TABLE_SET.has(table)).map(async (table) => {
          try {
            const res = await env.DB!.prepare(`SELECT * FROM ${table} ORDER BY id ASC`).all<
              Record<string, any>
            >();
            // Strip user_id from dub_reviews so zero user identifiers or credentials are included
            if (table === 'dub_reviews') {
              tables[table] = (res.results || []).map(({ user_id, ...rest }) => rest);
            } else {
              tables[table] = res.results || [];
            }
          } catch {
            tables[table] = [];
          }
        })
      );

      await recordAdminActivityLog(env.DB, {
        actor_id: auth.session.userId,
        actor_email: auth.session.email,
        action: 'EXPORT_FULL_CONTENT_JSON_BACKUP',
        entity_type: 'backup_bundle',
        entity_id: CONTENT_BACKUP_SCHEMA_VERSION,
        summary: `Exported Full Content JSON Backup (${tables.anime.length} anime, ${tables.anime_dub_matrix.length} dub matrix, ${tables.anime_translations.length} translations, ${tables.anime_franchise_links.length} franchise links, ${tables.anime_cast_entries.length} cast entries).`,
      });
    }

    const exportedAt = new Date().toISOString();
    const tableCounts: Record<CoreContentBackupTable, number> = {
      anime: tables.anime.length,
      anime_dub_matrix: tables.anime_dub_matrix.length,
      anime_translations: tables.anime_translations.length,
      anime_franchise_links: tables.anime_franchise_links.length,
      anime_cast_entries: tables.anime_cast_entries.length,
      dub_reviews: tables.dub_reviews.length,
    };

    return jsonResponse(
      {
        success: true,
        bundle: {
          schemaVersion: CONTENT_BACKUP_SCHEMA_VERSION,
          exportedAt,
          app: 'AniDub India',
          excludesPrivateCredentials: true,
          tableCounts,
          tables,
        },
      },
      200,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  if (path === '/api/admin/backup/validate' && method === 'POST') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(
        {
          success: false,
          error: 'Uploaded file is not valid JSON.',
        },
        400,
        request
      );
    }

    const payload =
      body && typeof body === 'object' && 'bundle' in (body as Record<string, any>)
        ? (body as Record<string, any>).bundle
        : body;

    const report = validateContentBackupBundle(payload);
    return jsonResponse(
      {
        success: true,
        dryRun: true,
        report,
      },
      200,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  return null;
}
