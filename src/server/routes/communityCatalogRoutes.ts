import { getAdminAuth } from '../../utils/auth';
import {
  MAX_TRACKER_SUGGESTIONS,
  MIN_COMMUNITY_KEY_LENGTH,
  computePerFieldConsensus,
  isValidCommunityKey,
  mergeTrackerSuggestions,
  normalizeCommunityAnimeRow,
  normalizeCommunityKey,
  sanitizeCommunityEpisodes,
  sanitizeCommunityMediaType,
  sanitizeCommunityPosterUrl,
  type CommunityAnimeRecord,
  type CommunityAnimeVoteRecord,
  type TrackerSuggestionItem,
} from '../../utils/communityCatalog';
import {
  buildPublicLiveSqlClause,
  getAnimeModerationCapabilities,
} from '../../utils/moderationStatus';
import {
  getErrorMessage,
  type D1DatabaseLike,
  type RouteContext,
} from './shared';

/**
 * Checks whether an official live anime in the `anime` catalog already matches
 * the given `normalizedKey` so official titles are not duplicated into `community_anime`.
 */
async function isOfficialCatalogMatch(
  db: D1DatabaseLike,
  normalizedKey: string,
  rawTitle: string
): Promise<boolean> {
  try {
    const caps = await getAnimeModerationCapabilities(db);
    const liveClause = buildPublicLiveSqlClause(caps);
    const trimmed = rawTitle.trim();

    // Fast exact case-insensitive check first
    const exact = await db
      .prepare(`SELECT id, title FROM anime WHERE ${liveClause} AND LOWER(title) = LOWER(?) LIMIT 1`)
      .bind(trimmed)
      .first<{ id?: number; title?: string }>();
    if (exact && normalizeCommunityKey(String(exact.title || '')) === normalizedKey) {
      return true;
    }

    // Fallback candidate check using first alphanumeric token (handles "Death-Note" vs "Death Note")
    const tokenMatch = trimmed.match(/[\p{L}\p{N}]{2,}/u);
    const token = (tokenMatch ? tokenMatch[0] : normalizedKey.slice(0, 4)).toLowerCase();
    if (!token) return false;

    const candidatesRes = await db
      .prepare(`SELECT id, title FROM anime WHERE ${liveClause} AND LOWER(title) LIKE ? LIMIT 25`)
      .bind(`%${token}%`)
      .all<{ id?: number; title?: string }>();
    const rows = Array.isArray(candidatesRes?.results) ? candidatesRes.results : [];
    return rows.some((row) => normalizeCommunityKey(String(row.title || '')) === normalizedKey);
  } catch {
    // Gracefully skip if `anime` table does not exist in minimal unit-test mock DBs
    return false;
  }
}

/**
 * Recomputes a single `community_anime` entry from `community_anime_votes`.
 * Strictly invoked ONLY on write paths (save/update/delete), never during search.
 */
export async function recomputeCommunityAnimeEntry(
  db: D1DatabaseLike,
  normalizedKey: string,
  nowIso: string = new Date().toISOString()
): Promise<CommunityAnimeRecord | null> {
  if (!isValidCommunityKey(normalizedKey)) return null;

  const existing = await db
    .prepare(`SELECT * FROM community_anime WHERE normalized_key = ? LIMIT 1`)
    .bind(normalizedKey)
    .first<Record<string, unknown>>();

  const votesRes = await db
    .prepare(
      `SELECT id, normalized_key, user_id, title, poster_url, total_episodes, type, updated_at
       FROM community_anime_votes
       WHERE normalized_key = ?
       ORDER BY updated_at ASC, id ASC`
    )
    .bind(normalizedKey)
    .all<CommunityAnimeVoteRecord>();

  const votes = Array.isArray(votesRes?.results) ? votesRes.results : [];

  if (votes.length === 0) {
    if (!existing) return null;
    const isLocked = Number(existing.is_locked || 0) === 1;
    if (isLocked) {
      await db
        .prepare(
          `UPDATE community_anime
           SET contributor_count = 0, updated_at = ?
           WHERE id = ?`
        )
        .bind(nowIso, existing.id)
        .run();
      const refreshed = await db
        .prepare(`SELECT * FROM community_anime WHERE id = ? LIMIT 1`)
        .bind(existing.id)
        .first<Record<string, unknown>>();
      return normalizeCommunityAnimeRow(refreshed);
    }

    await db.prepare(`DELETE FROM community_anime WHERE id = ?`).bind(existing.id).run();
    return null;
  }

  const consensus = computePerFieldConsensus(votes);
  if (!consensus) return null;

  if (existing && Number(existing.is_locked || 0) === 1) {
    // Admin-verified locked row: ONLY update contributor_count and updated_at.
    await db
      .prepare(
        `UPDATE community_anime
         SET contributor_count = ?, updated_at = ?
         WHERE id = ?`
      )
      .bind(consensus.contributor_count, nowIso, existing.id)
      .run();
  } else if (existing) {
    await db
      .prepare(
        `UPDATE community_anime
         SET title = ?,
             poster_url = ?,
             total_episodes = ?,
             type = ?,
             contributor_count = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .bind(
        consensus.title,
        consensus.poster_url,
        consensus.total_episodes,
        consensus.type,
        consensus.contributor_count,
        nowIso,
        existing.id
      )
      .run();
  } else {
    await db
      .prepare(
        `INSERT INTO community_anime (
           normalized_key, title, poster_url, total_episodes, type,
           contributor_count, is_locked, is_hidden, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
      )
      .bind(
        consensus.normalized_key,
        consensus.title,
        consensus.poster_url,
        consensus.total_episodes,
        consensus.type,
        consensus.contributor_count,
        nowIso,
        nowIso
      )
      .run();
  }

  const saved = await db
    .prepare(`SELECT * FROM community_anime WHERE normalized_key = ? LIMIT 1`)
    .bind(normalizedKey)
    .first<Record<string, unknown>>();

  return normalizeCommunityAnimeRow(saved);
}

export interface SyncCommunityVoteInput {
  userId: string;
  title: string;
  posterUrl?: string | null;
  totalEpisodes?: number | null;
  type?: string | null;
  updatedAt?: string;
  skipOfficialCheck?: boolean;
}

/**
 * Records or updates a single user's vote (1 User = 1 Vote) for a custom Personal Tracker
 * anime and refreshes the per-field majority consensus in `community_anime`.
 */
export async function syncCommunityCatalogVote(
  db: D1DatabaseLike | null | undefined,
  input: SyncCommunityVoteInput
): Promise<CommunityAnimeRecord | null> {
  if (!db) return null;
  const userId = String(input.userId || '').trim();
  const cleanTitle = String(input.title || '').trim().replace(/\s+/g, ' ').slice(0, 140);
  const normalizedKey = normalizeCommunityKey(cleanTitle);

  if (!userId || !cleanTitle || !isValidCommunityKey(normalizedKey)) {
    return null;
  }

  if (!input.skipOfficialCheck) {
    const matchesOfficial = await isOfficialCatalogMatch(db, normalizedKey, cleanTitle);
    if (matchesOfficial) {
      return null;
    }
  }

  const cleanPoster = sanitizeCommunityPosterUrl(input.posterUrl);
  const cleanEpisodes = sanitizeCommunityEpisodes(input.totalEpisodes);
  const cleanType = sanitizeCommunityMediaType(input.type);
  const nowIso = input.updatedAt || new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO community_anime_votes (
         normalized_key, user_id, title, poster_url, total_episodes, type, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(normalized_key, user_id) DO UPDATE SET
         title = excluded.title,
         poster_url = excluded.poster_url,
         total_episodes = excluded.total_episodes,
         type = excluded.type,
         updated_at = excluded.updated_at`
    )
    .bind(normalizedKey, userId, cleanTitle, cleanPoster, cleanEpisodes, cleanType, nowIso)
    .run();

  return recomputeCommunityAnimeEntry(db, normalizedKey, nowIso);
}

export interface RemoveCommunityVoteInput {
  userId: string;
  title?: string | null;
  normalizedKey?: string | null;
}

/**
 * Removes a user's vote when they delete or rename a Personal Tracker entry
 * and recomputes the consensus (removing the row if 0 votes remain & unlocked).
 */
export async function removeCommunityCatalogVote(
  db: D1DatabaseLike | null | undefined,
  input: RemoveCommunityVoteInput
): Promise<CommunityAnimeRecord | null> {
  if (!db) return null;
  const userId = String(input.userId || '').trim();
  const normalizedKey =
    (input.normalizedKey && input.normalizedKey.trim()) ||
    normalizeCommunityKey(input.title || '');
  if (!userId || !isValidCommunityKey(normalizedKey)) {
    return null;
  }

  await db
    .prepare(`DELETE FROM community_anime_votes WHERE normalized_key = ? AND user_id = ?`)
    .bind(normalizedKey, userId)
    .run();

  return recomputeCommunityAnimeEntry(db, normalizedKey);
}

function escapeSqlLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

async function queryOfficialCatalogSuggestions(
  db: D1DatabaseLike,
  rawQuery: string,
  normalizedQuery: string
): Promise<TrackerSuggestionItem[]> {
  try {
    const caps = await getAnimeModerationCapabilities(db);
    const liveClause = buildPublicLiveSqlClause(caps);
    const lowerLike = `%${escapeSqlLike(rawQuery.toLowerCase())}%`;
    const prefixLike = `${escapeSqlLike(rawQuery.toLowerCase())}%`;
    const compactLike = `%${escapeSqlLike(normalizedQuery)}%`;

    const res = await db
      .prepare(
        `SELECT id, title, cover_image, episodes_count, type, popularity
         FROM anime
         WHERE ${liveClause}
           AND (
             LOWER(title) LIKE ? ESCAPE '\\'
             OR LOWER(REPLACE(REPLACE(REPLACE(title, ' ', ''), '-', ''), ':', '')) LIKE ? ESCAPE '\\'
           )
         ORDER BY
           CASE WHEN LOWER(title) LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END ASC,
           COALESCE(popularity, 0) DESC,
           LOWER(title) ASC
         LIMIT 10`
      )
      .bind(lowerLike, compactLike, prefixLike)
      .all<Record<string, unknown>>();

    const rows = Array.isArray(res?.results) ? res.results : [];
    const items: TrackerSuggestionItem[] = [];
    for (const row of rows) {
      const title = typeof row.title === 'string' ? row.title.trim() : '';
      const key = normalizeCommunityKey(title);
      if (!title || !isValidCommunityKey(key)) continue;
      items.push({
        source: 'official',
        animeId: row.id as number | string | undefined,
        normalized_key: key,
        title,
        poster_url: sanitizeCommunityPosterUrl(
          typeof row.cover_image === 'string' ? row.cover_image : null
        ),
        total_episodes: sanitizeCommunityEpisodes(row.episodes_count),
        type: sanitizeCommunityMediaType(row.type),
      });
    }
    return items;
  } catch {
    return [];
  }
}

async function queryCommunityCatalogSuggestions(
  db: D1DatabaseLike,
  rawQuery: string,
  normalizedQuery: string
): Promise<TrackerSuggestionItem[]> {
  try {
    const lowerLike = `%${escapeSqlLike(rawQuery.toLowerCase())}%`;
    const compactLike = `%${escapeSqlLike(normalizedQuery)}%`;

    // Strictly query `community_anime` (is_hidden = 0) — NEVER scan `community_anime_votes` on search!
    const res = await db
      .prepare(
        `SELECT id, normalized_key, title, poster_url, total_episodes, type, contributor_count, is_locked
         FROM community_anime
         WHERE is_hidden = 0
           AND (LOWER(title) LIKE ? ESCAPE '\\' OR normalized_key LIKE ? ESCAPE '\\')
         ORDER BY contributor_count DESC, updated_at DESC
         LIMIT 10`
      )
      .bind(lowerLike, compactLike)
      .all<Record<string, unknown>>();

    const rows = Array.isArray(res?.results) ? res.results : [];
    const items: TrackerSuggestionItem[] = [];
    for (const row of rows) {
      const title = typeof row.title === 'string' ? row.title.trim() : '';
      const key =
        typeof row.normalized_key === 'string' && row.normalized_key.trim()
          ? row.normalized_key.trim()
          : normalizeCommunityKey(title);
      if (!title || !isValidCommunityKey(key)) continue;
      items.push({
        source: 'community',
        normalized_key: key,
        title,
        poster_url: sanitizeCommunityPosterUrl(
          typeof row.poster_url === 'string' ? row.poster_url : null
        ),
        total_episodes: sanitizeCommunityEpisodes(row.total_episodes),
        type: sanitizeCommunityMediaType(row.type),
        contributor_count: Math.max(1, Number(row.contributor_count || 1)),
        is_locked: Number(row.is_locked || 0) === 1,
      });
    }
    return items;
  } catch {
    return [];
  }
}

export async function handleCommunityCatalogRoutes(ctx: RouteContext): Promise<Response | null> {
  const { request, env, url, path, method, jsonResponse } = ctx;

  // 1. GET /api/tracker/suggestions?q=... (Zero-external-API D1 suggestions)
  if (path === '/api/tracker/suggestions' && method === 'GET') {
    const rawQuery = (url.searchParams.get('q') || '').trim();
    const normalizedQuery = normalizeCommunityKey(rawQuery);

    if (rawQuery.length < MIN_COMMUNITY_KEY_LENGTH || normalizedQuery.length < 1 || !env.DB) {
      return jsonResponse(
        { success: true, suggestions: [], query: rawQuery },
        200,
        request,
        { 'Cache-Control': 'public, max-age=15, s-maxage=30' }
      );
    }

    try {
      const [official, community] = await Promise.all([
        queryOfficialCatalogSuggestions(env.DB, rawQuery, normalizedQuery),
        queryCommunityCatalogSuggestions(env.DB, rawQuery, normalizedQuery),
      ]);

      const suggestions = mergeTrackerSuggestions(official, community, MAX_TRACKER_SUGGESTIONS);
      return jsonResponse(
        { success: true, suggestions, query: rawQuery },
        200,
        request,
        { 'Cache-Control': 'public, max-age=15, s-maxage=30' }
      );
    } catch (err) {
      return jsonResponse(
        { success: false, error: getErrorMessage(err), suggestions: [] },
        500,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // 2. Admin Moderation Endpoints: /api/admin/community-anime and /api/admin/community-anime/:id
  const isAdminCommunityBase = path === '/api/admin/community-anime';
  const adminCommunityItemMatch = path.match(/^\/api\/admin\/community-anime\/(\d+)$/);

  if (!isAdminCommunityBase && !adminCommunityItemMatch) {
    return null;
  }

  const session = await getAdminAuth(request, env);
  if (!session.userId || !session.isAdmin) {
    const statusCode = !session.userId ? 401 : 403;
    return jsonResponse(
      {
        success: false,
        error:
          session.error ||
          (!session.userId
            ? 'Unauthorized: Missing or invalid Clerk session token'
            : 'Forbidden: Admin access required'),
      },
      statusCode,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  if (!env.DB) {
    return jsonResponse(
      { success: false, error: 'Database unavailable' },
      500,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  // GET /api/admin/community-anime
  if (isAdminCommunityBase && method === 'GET') {
    try {
      const q = (url.searchParams.get('q') || '').trim();
      const filter = (url.searchParams.get('filter') || 'all').trim().toLowerCase();
      const rawLimit = Number(url.searchParams.get('limit') || 100);
      const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.floor(rawLimit))) : 100;

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (q) {
        const lowerLike = `%${escapeSqlLike(q.toLowerCase())}%`;
        const normQuery = normalizeCommunityKey(q);
        if (normQuery) {
          conditions.push(`(LOWER(title) LIKE ? ESCAPE '\\' OR normalized_key LIKE ? ESCAPE '\\')`);
          params.push(lowerLike, `%${escapeSqlLike(normQuery)}%`);
        } else {
          conditions.push(`LOWER(title) LIKE ? ESCAPE '\\'`);
          params.push(lowerLike);
        }
      }

      if (filter === 'locked') {
        conditions.push('is_locked = 1');
      } else if (filter === 'hidden') {
        conditions.push('is_hidden = 1');
      } else if (filter === 'visible') {
        conditions.push('is_hidden = 0');
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rowsRes = await env.DB.prepare(
        `SELECT id, normalized_key, title, poster_url, total_episodes, type,
                contributor_count, is_locked, is_hidden, created_at, updated_at
         FROM community_anime
         ${whereSql}
         ORDER BY contributor_count DESC, updated_at DESC
         LIMIT ?`
      )
        .bind(...params, limit)
        .all<Record<string, unknown>>();

      const items = (Array.isArray(rowsRes?.results) ? rowsRes.results : [])
        .map((row) => normalizeCommunityAnimeRow(row))
        .filter((item): item is CommunityAnimeRecord => Boolean(item));

      const statsRow = await env.DB.prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN is_locked = 1 THEN 1 ELSE 0 END) AS locked,
           SUM(CASE WHEN is_hidden = 1 THEN 1 ELSE 0 END) AS hidden,
           SUM(CASE WHEN is_hidden = 0 THEN 1 ELSE 0 END) AS visible
         FROM community_anime`
      ).first<Record<string, unknown>>();

      return jsonResponse(
        {
          success: true,
          items,
          total: items.length,
          counts: {
            total: Number(statsRow?.total || 0),
            locked: Number(statsRow?.locked || 0),
            hidden: Number(statsRow?.hidden || 0),
            visible: Number(statsRow?.visible || 0),
          },
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse(
        { success: false, error: getErrorMessage(err) },
        500,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // PATCH /api/admin/community-anime/:id
  if (adminCommunityItemMatch && (method === 'PATCH' || method === 'PUT')) {
    try {
      const id = Number(adminCommunityItemMatch[1]);
      if (!Number.isInteger(id) || id <= 0) {
        return jsonResponse(
          { success: false, error: 'Valid positive community anime id is required' },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const existingRow = await env.DB.prepare(
        `SELECT * FROM community_anime WHERE id = ? LIMIT 1`
      )
        .bind(id)
        .first<Record<string, unknown>>();

      if (!existingRow) {
        return jsonResponse(
          { success: false, error: 'Community anime entry not found' },
          404,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const existing = normalizeCommunityAnimeRow(existingRow);
      if (!existing) {
        return jsonResponse(
          { success: false, error: 'Community anime entry is corrupted' },
          500,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        return jsonResponse(
          { success: false, error: 'Invalid JSON payload' },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      let nextTitle = existing.title;
      let nextPosterUrl = existing.poster_url;
      let nextTotalEpisodes = existing.total_episodes;
      let nextType = existing.type;
      let nextNormalizedKey = existing.normalized_key;
      let metadataEdited = false;

      if (body.title !== undefined) {
        const cleaned = String(body.title || '').trim().replace(/\s+/g, ' ').slice(0, 140);
        const keyCandidate = normalizeCommunityKey(cleaned);
        if (!cleaned || !isValidCommunityKey(keyCandidate)) {
          return jsonResponse(
            { success: false, error: 'Title must contain at least 2 alphanumeric characters.' },
            400,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }
        nextTitle = cleaned;
        metadataEdited = true;

        if (keyCandidate !== existing.normalized_key) {
          const conflict = await env.DB.prepare(
            `SELECT id FROM community_anime WHERE normalized_key = ? AND id != ? LIMIT 1`
          )
            .bind(keyCandidate, id)
            .first<{ id?: number }>();
          if (!conflict) {
            nextNormalizedKey = keyCandidate;
          }
        }
      }

      if (body.poster_url !== undefined) {
        const rawPoster = body.poster_url === null ? '' : String(body.poster_url).trim();
        if (!rawPoster) {
          nextPosterUrl = null;
        } else {
          const cleanPoster = sanitizeCommunityPosterUrl(rawPoster);
          if (!cleanPoster) {
            return jsonResponse(
              {
                success: false,
                error: 'Poster URL must be a valid http(s) URL (Base64 data URLs are not allowed).',
              },
              400,
              request,
              { 'Cache-Control': 'no-store' }
            );
          }
          nextPosterUrl = cleanPoster;
        }
        metadataEdited = true;
      }

      if (body.total_episodes !== undefined) {
        if (body.total_episodes === null || body.total_episodes === '') {
          nextTotalEpisodes = null;
        } else {
          const cleanEps = sanitizeCommunityEpisodes(body.total_episodes);
          if (cleanEps === null) {
            return jsonResponse(
              { success: false, error: 'Total episodes must be a positive integer.' },
              400,
              request,
              { 'Cache-Control': 'no-store' }
            );
          }
          nextTotalEpisodes = cleanEps;
        }
        metadataEdited = true;
      }

      if (body.type !== undefined) {
        nextType =
          body.type === null || String(body.type).trim() === ''
            ? null
            : sanitizeCommunityMediaType(body.type);
        metadataEdited = true;
      }

      const explicitLock =
        body.is_locked !== undefined
          ? body.is_locked === true || Number(body.is_locked) === 1
          : undefined;
      const explicitHidden =
        body.is_hidden !== undefined
          ? body.is_hidden === true || Number(body.is_hidden) === 1
          : undefined;

      // Saving metadata edits automatically locks the row unless explicitly unlocked
      const nextIsLocked =
        explicitLock !== undefined
          ? explicitLock
          : metadataEdited
            ? true
            : existing.is_locked;
      const nextIsHidden = explicitHidden !== undefined ? explicitHidden : existing.is_hidden;
      const nowIso = new Date().toISOString();

      if (nextNormalizedKey !== existing.normalized_key) {
        await env.DB.prepare(
          `UPDATE community_anime_votes SET normalized_key = ? WHERE normalized_key = ?`
        )
          .bind(nextNormalizedKey, existing.normalized_key)
          .run()
          .catch(() => {});
      }

      await env.DB.prepare(
        `UPDATE community_anime
         SET normalized_key = ?,
             title = ?,
             poster_url = ?,
             total_episodes = ?,
             type = ?,
             is_locked = ?,
             is_hidden = ?,
             updated_at = ?
         WHERE id = ?`
      )
        .bind(
          nextNormalizedKey,
          nextTitle,
          nextPosterUrl,
          nextTotalEpisodes,
          nextType,
          nextIsLocked ? 1 : 0,
          nextIsHidden ? 1 : 0,
          nowIso,
          id
        )
        .run();

      const updatedRow = await env.DB.prepare(
        `SELECT * FROM community_anime WHERE id = ? LIMIT 1`
      )
        .bind(id)
        .first<Record<string, unknown>>();

      return jsonResponse(
        { success: true, item: normalizeCommunityAnimeRow(updatedRow) },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse(
        { success: false, error: getErrorMessage(err) },
        500,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // DELETE /api/admin/community-anime/:id
  if (adminCommunityItemMatch && method === 'DELETE') {
    try {
      const id = Number(adminCommunityItemMatch[1]);
      if (!Number.isInteger(id) || id <= 0) {
        return jsonResponse(
          { success: false, error: 'Valid positive community anime id is required' },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const existingRow = await env.DB.prepare(
        `SELECT id, normalized_key FROM community_anime WHERE id = ? LIMIT 1`
      )
        .bind(id)
        .first<{ id?: number; normalized_key?: string }>();

      if (!existingRow) {
        return jsonResponse(
          { success: false, error: 'Community anime entry not found' },
          404,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const key = String(existingRow.normalized_key || '').trim();
      if (key) {
        await env.DB.prepare(`DELETE FROM community_anime_votes WHERE normalized_key = ?`)
          .bind(key)
          .run();
      }
      await env.DB.prepare(`DELETE FROM community_anime WHERE id = ?`).bind(id).run();

      return jsonResponse(
        { success: true, deletedId: id, normalized_key: key },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse(
        { success: false, error: getErrorMessage(err) },
        500,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  return jsonResponse(
    { success: false, error: 'Method not allowed for /api/admin/community-anime' },
    405,
    request,
    { 'Cache-Control': 'no-store' }
  );
}
