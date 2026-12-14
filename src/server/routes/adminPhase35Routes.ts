import { getAdminAuth } from '../../utils/auth';
import { recordAdminActivityLog } from './adminOpsProRoutes';
import {
  safeInternalErrorResponse,
  type D1DatabaseLike,
  type RouteContext,
} from './shared';

const SAFE_SQL_IDENTIFIER_RE = /^[a-z_][a-z0-9_]*$/i;
import { invalidatePublicCatalogMemoryCaches } from './animeRoutes';
import { invalidateAnimeKvCache, withCacheInvalidatedHeader } from '../utils/kvCache';
import {
  RecycleBinEntityType,
  buildRecycleBinArchiveEntry,
  validateRecycleBinPurgeConfirmation,
} from '../../utils/adminPhase35Polish';
import {
  evaluateImdbRatingDiff,
  sanitizeRatingScore,
  redactSensitiveTokens,
  type ImdbRatingCandidate,
} from '../../utils/adminLegacyRestore';
import { runSequentialRatingProbe } from '../../utils/imdbDiagnostics';

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function archiveEntityToRecycleBin(
  db: D1DatabaseLike | null | undefined,
  input: {
    entity_type: RecycleBinEntityType;
    entity_id: string | number;
    title?: string | null;
    payload: unknown;
    deleted_by?: string | null;
  }
): Promise<number | null> {
  if (!db) return null;
  try {
    const entry = buildRecycleBinArchiveEntry(input);
    const res = await db
      .prepare(
        `INSERT INTO admin_recycle_bin (entity_type, entity_id, title, payload_json, deleted_by, deleted_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))`
      )
      .bind(
        entry.entity_type,
        entry.entity_id,
        entry.title,
        entry.payload_json,
        entry.deleted_by
      )
      .run();
    const insertedId = Number(res?.meta?.last_row_id || 0);
    return insertedId > 0 ? insertedId : null;
  } catch (e) {
    console.warn('[Phase3.5] Failed to archive entity to admin_recycle_bin:', e);
    return null;
  }
}

export async function recordTranslationVersion(
  db: D1DatabaseLike | null | undefined,
  input: {
    anime_id: number;
    language_code: string;
    synopsis_text: string;
    source_type?: string;
    saved_by?: string | null;
  }
): Promise<void> {
  if (!db || !input.synopsis_text || !String(input.synopsis_text).trim()) return;
  try {
    await db
      .prepare(
        `INSERT INTO translation_versions (anime_id, language_code, synopsis_text, source_type, saved_by, created_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))`
      )
      .bind(
        String(input.anime_id),
        String(input.language_code).trim().toLowerCase(),
        String(input.synopsis_text),
        input.source_type || 'manual',
        input.saved_by || 'admin'
      )
      .run();
  } catch (e) {
    console.warn('[Phase3.5] recordTranslationVersion fallback warning:', e);
  }
}

export async function recordAnimeRevision(
  db: D1DatabaseLike | null | undefined,
  input: {
    anime_id: number;
    revision_summary?: string | null;
    snapshot: unknown;
    edited_by?: string | null;
  }
): Promise<void> {
  if (!db || !input.anime_id) return;
  try {
    const snapshotJson =
      typeof input.snapshot === 'string'
        ? input.snapshot
        : JSON.stringify(input.snapshot ?? {});
    const summaryText = input.revision_summary || 'Saved anime snapshot';
    try {
      await db
        .prepare(
          `INSERT INTO anime_revisions (anime_id, summary, snapshot_json, edited_by, created_at)
           VALUES (?, ?, ?, ?, datetime('now'))`
        )
        .bind(
          String(input.anime_id),
          summaryText,
          snapshotJson,
          input.edited_by || 'admin'
        )
        .run();
    } catch {
      await db
        .prepare(
          `INSERT INTO anime_revisions (anime_id, revision_summary, snapshot_json, edited_by, created_at)
           VALUES (?, ?, ?, ?, datetime('now'))`
        )
        .bind(
          Number(input.anime_id),
          summaryText,
          snapshotJson,
          input.edited_by || 'admin'
        )
        .run();
    }
  } catch (e) {
    console.warn('[Phase3.5] recordAnimeRevision fallback warning:', e);
  }
}

export async function handleAdminPhase35Routes(ctx: RouteContext): Promise<Response | null> {
  const { request, env, path, method, url, jsonResponse } = ctx;

  const isPhase35Route =
    path === '/api/admin/recycle-bin' ||
    path.startsWith('/api/admin/recycle-bin/') ||
    (path.startsWith('/api/admin/anime/') && path.includes('/revisions')) ||
    path.startsWith('/api/admin/dub-reviews/') ||
    path === '/api/admin/imdb-ratings/check' ||
    path === '/api/admin/imdb-ratings/apply';

  if (!isPhase35Route) {
    return null;
  }

  // Strict server-side Clerk admin verification on EVERY /api/admin/* endpoint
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

  const adminActor = session.email || session.userId || 'admin';

  // =========================================================================
  // 1. RECYCLE BIN: List, 1-Click Restore, Permanent Purge
  // =========================================================================
  if (path === '/api/admin/recycle-bin' && method === 'GET') {
    const entityType = (url.searchParams.get('entity_type') || '').trim();
    const showRestored = url.searchParams.get('include_restored') === '1';

    if (!env.DB) {
      return jsonResponse({ success: true, items: [] }, 200, request);
    }

    try {
      const conditions: string[] = [];
      const params: unknown[] = [];

      if (!showRestored) {
        conditions.push('restored_at IS NULL');
      }
      if (entityType && entityType !== 'all') {
        conditions.push('entity_type = ?');
        params.push(entityType);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await env.DB.prepare(
        `SELECT id, entity_type, entity_id, title, payload_json, deleted_by, deleted_at, restored_at
         FROM admin_recycle_bin
         ${whereSql}
         ORDER BY id DESC
         LIMIT 200`
      )
        .bind(...params)
        .all<Record<string, unknown>>();

      const items = (res.results || []).map((row) => ({
        ...row,
        payload: safeJsonParse(row.payload_json, {}),
      }));

      return jsonResponse({ success: true, items }, 200, request, { 'Cache-Control': 'no-store' });
    } catch {
      return jsonResponse({ success: true, items: [] }, 200, request);
    }
  }

  const restoreMatch = path.match(/^\/api\/admin\/recycle-bin\/(\d+)\/restore$/);
  if (restoreMatch && method === 'POST') {
    if (!env.DB) {
      return jsonResponse({ error: 'D1 database binding unavailable' }, 503, request);
    }
    const binId = parseInt(restoreMatch[1], 10);
    try {
      const binRow = await env.DB.prepare(`SELECT * FROM admin_recycle_bin WHERE id = ?`)
        .bind(binId)
        .first<Record<string, unknown>>();

      if (!binRow) {
        return jsonResponse({ error: 'Recycle bin entry not found' }, 404, request);
      }
      if (binRow.restored_at) {
        return jsonResponse({ error: 'This item has already been restored' }, 400, request);
      }

      const payload = safeJsonParse<Record<string, unknown>>(binRow.payload_json, {});
      const entityType = String(binRow.entity_type) as RecycleBinEntityType;

      if (entityType === 'anime') {
        const title = String(payload.title || binRow.title || 'Restored Anime');
        const slug = String(
          payload.slug ||
            title
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-|-$/g, '')
        );

        // Try restoring using dynamic columns present in payload and anime table
        const tableInfo = await env.DB.prepare(`PRAGMA table_info(anime)`).all<Record<string, unknown>>();
        const validColumns = new Set(
          (tableInfo.results || [])
            .map((col) => String(col.name || ''))
            .filter((name) => SAFE_SQL_IDENTIFIER_RE.test(name))
        );

        const insertCols: string[] = [];
        const insertVals: unknown[] = [];

        for (const [k, v] of Object.entries(payload)) {
          if (validColumns.has(k) && v !== undefined) {
            insertCols.push(k);
            insertVals.push(typeof v === 'object' && v !== null ? JSON.stringify(v) : v);
          }
        }

        if (!insertCols.includes('title') && validColumns.has('title')) {
          insertCols.push('title');
          insertVals.push(title);
        }
        if (!insertCols.includes('slug') && validColumns.has('slug')) {
          insertCols.push('slug');
          insertVals.push(slug);
        }

        if (insertCols.length > 0) {
          const placeholders = insertCols.map(() => '?').join(', ');
          await env.DB.prepare(
            `INSERT OR REPLACE INTO anime (${insertCols.join(', ')}) VALUES (${placeholders})`
          )
            .bind(...insertVals)
            .run();
        }
      } else if (entityType === 'reviews') {
        await env.DB.prepare(
          `INSERT OR REPLACE INTO reviews (id, anime_id, user_id, username, rating, comment, created_at)
           VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`
        )
          .bind(
            payload.id ? Number(payload.id) : null,
            Number(payload.anime_id),
            String(payload.user_id || 'restored'),
            String(payload.username || payload.user_name || 'User'),
            Number(payload.rating) || 5,
            String(payload.comment || ''),
            payload.created_at || null
          )
          .run()
          .catch(async () => {
            await env.DB!.prepare(
              `INSERT OR REPLACE INTO reviews (id, anime_id, user_id, user_name, rating, comment, created_at)
               VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`
            )
              .bind(
                payload.id ? Number(payload.id) : null,
                Number(payload.anime_id),
                String(payload.user_id || 'restored'),
                String(payload.user_name || payload.username || 'User'),
                Number(payload.rating) || 5,
                String(payload.comment || ''),
                payload.created_at || null
              )
              .run();
          });
      } else if (entityType === 'dub_reviews') {
        await env.DB.prepare(
          `INSERT OR REPLACE INTO dub_reviews (
            id, anime_id, user_id, user_name, dub_language, platform,
            voice_acting_score, translation_fidelity_score, audio_mix_score,
            localization_feel_score, consistency_score, overall_score,
            review_text, spoiler, helpful_count, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), datetime('now'))`
        )
          .bind(
            payload.id ? Number(payload.id) : null,
            Number(payload.anime_id),
            String(payload.user_id || 'restored'),
            String(payload.user_name || 'User'),
            String(payload.dub_language || 'Hindi'),
            payload.platform || null,
            Number(payload.voice_acting_score) || 4,
            Number(payload.translation_fidelity_score) || 4,
            Number(payload.audio_mix_score) || 4,
            Number(payload.localization_feel_score) || 4,
            Number(payload.consistency_score) || 4,
            Number(payload.overall_score) || 4,
            payload.review_text || null,
            payload.spoiler ? 1 : 0,
            Number(payload.helpful_count) || 0,
            payload.created_at || null
          )
          .run();
      } else if (entityType === 'anime_franchise_links') {
        await env.DB.prepare(
          `INSERT OR REPLACE INTO anime_franchise_links (
            id, franchise_key, franchise_title, anime_id, relation_type,
            watch_order, is_recommended_entry, note, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`
        )
          .bind(
            payload.id ? Number(payload.id) : null,
            String(payload.franchise_key || 'restored-franchise'),
            String(payload.franchise_title || 'Restored Franchise'),
            Number(payload.anime_id),
            String(payload.relation_type || 'Season'),
            Number(payload.watch_order) || 1,
            payload.is_recommended_entry ? 1 : 0,
            payload.note || null,
            payload.created_at || null
          )
          .run();
      } else if (entityType === 'anime_cast_entries') {
        await env.DB.prepare(
          `INSERT OR REPLACE INTO anime_cast_entries (
            id, anime_id, character_name, character_role, character_image_url,
            language, voice_actor_name, voice_actor_image_url, studio_or_platform,
            source_note, verified, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`
        )
          .bind(
            payload.id ? Number(payload.id) : null,
            Number(payload.anime_id),
            String(payload.character_name || 'Character'),
            String(payload.character_role || 'Main'),
            payload.character_image_url || null,
            String(payload.language || 'Hindi'),
            String(payload.voice_actor_name || 'Voice Actor'),
            payload.voice_actor_image_url || null,
            payload.studio_or_platform || null,
            payload.source_note || null,
            payload.verified ? 1 : 0,
            payload.created_at || null
          )
          .run();
      } else {
        return jsonResponse({ error: `Unsupported entity_type: ${entityType}` }, 400, request);
      }

      await env.DB.prepare(`UPDATE admin_recycle_bin SET restored_at = datetime('now') WHERE id = ?`)
        .bind(binId)
        .run();

      await recordAdminActivityLog(env.DB, {
        actor_email: adminActor,
        action_type: 'RECYCLE_BIN_RESTORE',
        entity_type: entityType,
        entity_id: String(binRow.entity_id),
        summary: `Restored ${entityType} #${binRow.entity_id} (${binRow.title || 'item'}) from Recycle Bin`,
      });

      invalidatePublicCatalogMemoryCaches(env.DB);
      const kvInvalidated = await invalidateAnimeKvCache(env, {
        animeIds: [
          entityType === 'anime'
            ? (binRow.entity_id as string | number | undefined)
            : (payload.anime_id as string | number | undefined),
        ],
        slugs: [typeof payload.slug === 'string' ? payload.slug : null],
      });

      return jsonResponse(
        {
          success: true,
          restoredId: binId,
          entity_type: entityType,
          entity_id: binRow.entity_id,
        },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (e) {
      return safeInternalErrorResponse(jsonResponse, request, e, 'admin-recycle-bin-restore');
    }
  }

  const purgeMatch = path.match(/^\/api\/admin\/recycle-bin\/(\d+)$/);
  if (purgeMatch && method === 'DELETE') {
    if (!env.DB) {
      return jsonResponse({ error: 'D1 database binding unavailable' }, 503, request);
    }
    const binId = parseInt(purgeMatch[1], 10);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const confirmCheck = validateRecycleBinPurgeConfirmation(
      body?.confirm || url.searchParams.get('confirm')
    );

    if (!confirmCheck.valid) {
      return jsonResponse({ error: confirmCheck.error }, 400, request);
    }

    try {
      const binRow = await env.DB.prepare(
        `SELECT id, entity_type, entity_id, title FROM admin_recycle_bin WHERE id = ?`
      )
        .bind(binId)
        .first<Record<string, unknown>>();

      if (!binRow) {
        return jsonResponse({ error: 'Recycle bin entry not found' }, 404, request);
      }

      await env.DB.prepare(`DELETE FROM admin_recycle_bin WHERE id = ?`).bind(binId).run();

      await recordAdminActivityLog(env.DB, {
        actor_email: adminActor,
        action_type: 'RECYCLE_BIN_PURGE',
        entity_type: String(binRow.entity_type),
        entity_id: String(binRow.entity_id),
        summary: `Permanently purged ${binRow.entity_type} #${binRow.entity_id} (${binRow.title || 'item'})`,
      });

      return jsonResponse({ success: true, purgedId: binId }, 200, request);
    } catch (e) {
      return safeInternalErrorResponse(jsonResponse, request, e, 'admin-recycle-bin-purge');
    }
  }

  // =========================================================================
  // 4. ANIME REVISION HISTORY & 1-CLICK RESTORE (anime_revisions)
  // =========================================================================
  const revListMatch = path.match(/^\/api\/admin\/anime\/(\d+)\/revisions$/);
  if (revListMatch && method === 'GET') {
    const animeId = parseInt(revListMatch[1], 10);
    if (!env.DB) {
      return jsonResponse({ success: true, revisions: [] }, 200, request);
    }
    try {
      const res = await env.DB.prepare(
        `SELECT *
         FROM anime_revisions
         WHERE anime_id = ?
         ORDER BY id DESC
         LIMIT 35`
      )
        .bind(String(animeId))
        .all<Record<string, unknown>>();

      const revisions = (res.results || []).map((r) => ({
        ...r,
        revision_summary: r.summary || r.revision_summary || 'Saved anime snapshot',
        snapshot: safeJsonParse(r.snapshot_json, {}),
      }));

      return jsonResponse({ success: true, revisions }, 200, request);
    } catch {
      return jsonResponse({ success: true, revisions: [] }, 200, request);
    }
  }

  const revRestoreMatch = path.match(/^\/api\/admin\/anime\/(\d+)\/revisions\/(\d+)\/restore$/);
  if (revRestoreMatch && method === 'POST') {
    if (!env.DB) {
      return jsonResponse({ error: 'D1 database binding unavailable' }, 503, request);
    }
    const animeId = parseInt(revRestoreMatch[1], 10);
    const revisionId = parseInt(revRestoreMatch[2], 10);

    try {
      const revRow = await env.DB.prepare(
        `SELECT * FROM anime_revisions WHERE id = ? AND anime_id = ?`
      )
        .bind(revisionId, animeId)
        .first<Record<string, unknown>>();

      if (!revRow) {
        return jsonResponse({ error: 'Revision not found' }, 404, request);
      }

      const snap = safeJsonParse<Record<string, unknown>>(revRow.snapshot_json, {});
      if (!snap || !snap.title) {
        return jsonResponse({ error: 'Invalid revision snapshot payload' }, 400, request);
      }

      const currentAnime = await env.DB.prepare(`SELECT * FROM anime WHERE id = ?`)
        .bind(animeId)
        .first<Record<string, unknown>>();
      if (currentAnime) {
        await recordAnimeRevision(env.DB, {
          anime_id: animeId,
          revision_summary: `Auto-backup before restoring revision #${revisionId}`,
          snapshot: currentAnime,
          edited_by: adminActor,
        });
      }

      const tableInfo = await env.DB.prepare(`PRAGMA table_info(anime)`).all<Record<string, unknown>>();
      const validColumns = new Set(
        (tableInfo.results || [])
          .map((col) => String(col.name || ''))
          .filter((name) => SAFE_SQL_IDENTIFIER_RE.test(name))
      );

      const updateAssignments: string[] = [];
      const updateVals: unknown[] = [];

      for (const [k, v] of Object.entries(snap)) {
        if (k === 'id' || k === 'created_at' || k === 'updated_at') continue;
        if (validColumns.has(k) && v !== undefined) {
          updateAssignments.push(`${k} = ?`);
          updateVals.push(typeof v === 'object' && v !== null ? JSON.stringify(v) : v);
        }
      }

      if (validColumns.has('updated_at')) {
        updateAssignments.push(`updated_at = datetime('now')`);
      }

      if (updateAssignments.length > 0) {
        updateVals.push(animeId);
        await env.DB.prepare(
          `UPDATE anime SET ${updateAssignments.join(', ')} WHERE id = ?`
        )
          .bind(...updateVals)
          .run();
      }

      const updatedAnime = await env.DB.prepare(`SELECT * FROM anime WHERE id = ?`)
        .bind(animeId)
        .first<Record<string, unknown>>();

      await recordAdminActivityLog(env.DB, {
        actor_email: adminActor,
        action_type: 'ANIME_REVISION_RESTORE',
        entity_type: 'anime',
        entity_id: String(animeId),
        summary: `Restored anime #${animeId} (${snap.title}) to revision #${revisionId}`,
      });

      invalidatePublicCatalogMemoryCaches(env.DB);
      const kvInvalidated = await invalidateAnimeKvCache(env, {
        animeIds: [animeId],
        slugs: [
          typeof currentAnime?.slug === 'string' ? currentAnime.slug : null,
          typeof updatedAnime?.slug === 'string' ? updatedAnime.slug : null,
        ],
      });

      return jsonResponse(
        {
          success: true,
          restoredRevisionId: revisionId,
          anime: updatedAnime,
        },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (e) {
      return safeInternalErrorResponse(jsonResponse, request, e, 'admin-anime-revision-restore');
    }
  }

  // =========================================================================
  // 5. DUB REVIEW SOFT-DELETE (DELETE /api/admin/dub-reviews/:id)
  // =========================================================================
  const dubRevDeleteMatch = path.match(/^\/api\/admin\/dub-reviews\/(\d+)$/);
  if (dubRevDeleteMatch && method === 'DELETE') {
    if (!env.DB) {
      return jsonResponse({ error: 'D1 database binding unavailable' }, 503, request);
    }
    const dubReviewId = parseInt(dubRevDeleteMatch[1], 10);
    try {
      const existing = await env.DB.prepare(`SELECT * FROM dub_reviews WHERE id = ?`)
        .bind(dubReviewId)
        .first<Record<string, unknown>>();
      if (!existing) {
        return jsonResponse({ error: 'Dub review not found' }, 404, request);
      }

      const recycleBinId = await archiveEntityToRecycleBin(env.DB, {
        entity_type: 'dub_reviews',
        entity_id: dubReviewId,
        title: `${existing.dub_language || 'Dub'} review by ${existing.user_name || 'User'} (Anime #${existing.anime_id})`,
        payload: existing,
        deleted_by: adminActor,
      });

      await env.DB.prepare(`DELETE FROM dub_reviews WHERE id = ?`).bind(dubReviewId).run();

      await recordAdminActivityLog(env.DB, {
        actor_email: adminActor,
        action_type: 'DELETE_DUB_REVIEW',
        entity_type: 'dub_reviews',
        entity_id: String(dubReviewId),
        summary: `Soft-deleted dub review #${dubReviewId} into Recycle Bin`,
      });

      const kvInvalidated = await invalidateAnimeKvCache(env, {
        animeIds: existing.anime_id ? [existing.anime_id as string | number] : [],
      });

      return jsonResponse(
        { success: true, recycleBinId },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (e) {
      return safeInternalErrorResponse(jsonResponse, request, e, 'admin-dub-review-delete');
    }
  }

  // =========================================================================
  // 6. IMDb RATINGS CHECKER & SYNC (Mainstream IMDb/OMDb -> TMDB -> TVMaze ONLY)
  //    - POST /api/admin/imdb-ratings/check
  //    - POST /api/admin/imdb-ratings/apply
  // =========================================================================
  if (path === '/api/admin/imdb-ratings/check' && method === 'POST') {
    if (!env.DB) {
      return jsonResponse({ success: true, checkedAt: new Date().toISOString(), results: [] }, 200, request);
    }

    try {
      const body = (await request.json().catch(() => ({}))) as {
        animeIds?: number[];
        filter?: 'missing' | 'default' | 'all';
        limit?: number;
        offset?: number;
        search?: string;
      };

      const limit = Math.min(10, Math.max(1, Number(body.limit) || 8));
      const offset = Math.max(0, Number(body.offset) || 0);
      const filter = body.filter || 'missing';
      const search = typeof body.search === 'string' ? body.search.trim() : '';

      let rows: Array<Record<string, unknown>> = [];

      const selectCols = 'id, title, slug, year, type, rating, cover_image, external_id';
      const fallbackSelectCols = 'id, title, slug, year, rating, cover_image';

      const queryCatalogRows = async (cols: string) => {
        if (Array.isArray(body.animeIds) && body.animeIds.length > 0) {
          const cleanIds = body.animeIds
            .map((id) => Number(id))
            .filter((id) => Number.isInteger(id) && id > 0)
            .slice(0, 10);
          if (cleanIds.length === 0) return [];
          const placeholders = cleanIds.map(() => '?').join(', ');
          const res = await env.DB!.prepare(
            `SELECT ${cols} FROM anime WHERE id IN (${placeholders}) ORDER BY id DESC`
          )
            .bind(...cleanIds)
            .all<Record<string, unknown>>();
          return res?.results || [];
        }

        const whereClauses: string[] = [];
        const params: unknown[] = [];

        if (search) {
          whereClauses.push('LOWER(title) LIKE ?');
          params.push(`%${search.toLowerCase()}%`);
        }

        if (filter === 'missing') {
          whereClauses.push('(rating IS NULL OR rating = 0 OR CAST(rating AS TEXT) = "")');
        } else if (filter === 'default') {
          whereClauses.push('(rating IS NULL OR rating = 0 OR rating = 7.8 OR rating = 8.0 OR rating = 8.5)');
        }

        const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
        const res = await env.DB!.prepare(
          `SELECT ${cols} FROM anime ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`
        )
          .bind(...params, limit, offset)
          .all<Record<string, unknown>>();
        return res?.results || [];
      };

      try {
        rows = await queryCatalogRows(selectCols);
      } catch {
        rows = await queryCatalogRows(fallbackSelectCols);
      }

      const omdbKey = String(env.OMDB_API_KEY || '').trim();
      const probed = await runSequentialRatingProbe(rows, {
        OMDB_API_KEY: env.OMDB_API_KEY,
      });

      const results: ImdbRatingCandidate[] = probed.map((item) => {
        const evalDiff = evaluateImdbRatingDiff(item.currentRating, item.liveRating);
        return {
          animeId: item.id,
          title: item.title,
          slug: item.slug ?? null,
          coverImage: item.coverImage ?? null,
          year: item.year ?? null,
          currentRating: evalDiff.currentRating,
          fetchedRating: evalDiff.fetchedRating,
          delta: evalDiff.delta,
          source: item.source || 'Not Found',
          externalId: item.imdbId ?? null,
          externalUrl: item.externalUrl ?? null,
          status: evalDiff.status,
          note:
            item.source && item.matchedTitle
              ? `Matched "${item.matchedTitle}" via ${item.source}`
              : item.errorMessage || 'No verified rating found from IMDb.',
        };
      });

      return jsonResponse(
        {
          success: true,
          checkedAt: new Date().toISOString(),
          omdbConfigured: Boolean(omdbKey),
          results,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (e) {
      return safeInternalErrorResponse(jsonResponse, request, e, 'admin-imdb-ratings-check');
    }
  }

  if (path === '/api/admin/imdb-ratings/apply' && method === 'POST') {
    if (!env.DB) {
      return jsonResponse({ success: false, error: 'D1 database binding unavailable' }, 503, request);
    }

    try {
      const body = (await request.json().catch(() => null)) as {
        updates?: Array<{ animeId?: number; rating?: number; externalId?: string }>;
      } | null;

      const rawUpdates = Array.isArray(body?.updates) ? body.updates.slice(0, 50) : [];
      if (rawUpdates.length === 0) {
        return jsonResponse(
          { success: false, error: 'Provide at least one validated rating update.' },
          400,
          request
        );
      }

      const updatedIds: number[] = [];
      for (const item of rawUpdates) {
        const animeId = Number(item.animeId);
        const validRating = sanitizeRatingScore(item.rating);
        if (!Number.isInteger(animeId) || animeId <= 0 || validRating === null) continue;

        const extId =
          typeof item.externalId === 'string' && item.externalId.trim()
            ? item.externalId.trim().slice(0, 64)
            : null;

        if (extId) {
          try {
            await env.DB.prepare(
              `UPDATE anime
               SET rating = ?,
                   external_id = COALESCE(NULLIF(TRIM(external_id), ''), ?)
               WHERE id = ?`
            )
              .bind(validRating, extId, animeId)
              .run();
          } catch {
            await env.DB.prepare('UPDATE anime SET rating = ? WHERE id = ?')
              .bind(validRating, animeId)
              .run();
          }
        } else {
          await env.DB.prepare('UPDATE anime SET rating = ? WHERE id = ?')
            .bind(validRating, animeId)
            .run();
        }
        updatedIds.push(animeId);
      }

      let kvInvalidated = false;
      if (updatedIds.length > 0) {
        await recordAdminActivityLog(env.DB, {
          actor_email: adminActor,
          action_type: 'SYNC_IMDB_RATINGS',
          entity_type: 'anime',
          entity_id: updatedIds.join(','),
          summary: `Synced verified external ratings for ${updatedIds.length} anime title(s)`,
        });
        invalidatePublicCatalogMemoryCaches(env.DB);
        kvInvalidated = await invalidateAnimeKvCache(env, {
          animeIds: updatedIds,
        });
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
    } catch (e) {
      return safeInternalErrorResponse(jsonResponse, request, e, 'admin-imdb-ratings-apply');
    }
  }

  return null;
}
