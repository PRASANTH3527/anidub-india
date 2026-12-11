/**
 * Cloudflare Pages / Worker API Routes for AniDub India — Admin Dashboard 2.0 (Phase 2: Content Operations Pro)
 *
 * Endpoints (ALL strictly protected by Clerk Admin Auth via getAdminAuth):
 * - GET    /api/admin/metadata-search?q=...&provider=anilist|jikan
 * - GET    /api/admin/dub-matrix(?animeId=...)
 * - PUT    /api/admin/dub-matrix/bulk
 * - GET    /api/admin/data-health
 * - GET    /api/admin/moderation-inbox
 * - PATCH  /api/admin/dub-reviews/:id
 * - PATCH  /api/admin/reviews/:id
 * - POST   /api/admin/import-csv/dry-run
 * - GET    /api/admin/activity-logs
 * - POST   /api/admin/activity-logs
 * - GET    /api/admin/personal-tracker-top
 */

import { getAdminAuth } from '../../utils/auth';
import {
  DUB_MATRIX_LANGUAGES,
  MANUAL_DUB_MATRIX_DEFAULT_NOTE,
  isAutoSyncedEvidenceNote,
  languageCodeToName,
  normalizeAniListCandidate,
  normalizeJikanCandidate,
  scanCatalogDataHealth,
  validateCsvDryRunRows,
  validateDubMatrixEntry,
  type DubMatrixRowInput,
  type ExternalMetadataCandidate,
  type NormalizedDubMatrixRow,
} from '../../utils/adminOpsPro';
import {
  normalizeStreamingPartners,
  normalizeStreamingPartnerUrlKey,
} from '../../utils/dataNormalization';
import { scanExtendedDataHealth } from '../../utils/adminPhase35Polish';
import { archiveEntityToRecycleBin } from './adminPhase35Routes';
import {
  getErrorMessage,
  isMissingColumnError,
  type D1DatabaseLike,
  type RouteContext,
} from './shared';
import {
  buildPendingModerationSqlClause,
  buildPublicLiveSqlClause,
  getAnimeModerationCapabilities,
} from '../../utils/moderationStatus';
import {
  PERSONAL_TRACKER_SUMMARY_SQL,
  buildPersonalTrackerTopSql,
  normalizePersonalTrackerTopRow,
  parsePersonalTrackerInsightsParams,
} from '../../utils/personalTrackerInsights';

export interface AdminActivityLogInput {
  actor_id?: string | null;
  actor_email?: string | null;
  action?: string;
  action_type?: string;
  entity_type: string;
  entity_id: string | number;
  summary: string;
  diff_json?: unknown;
  payload_json?: unknown;
}

export function isMissingOpsProTableError(err: unknown): boolean {
  const msg = getErrorMessage(err).toLowerCase();
  return (
    msg.includes('no such table: anime_dub_matrix') ||
    msg.includes('no such table: admin_activity_logs') ||
    msg.includes('no such table: dub_reviews') ||
    msg.includes('no such table')
  );
}

function isDubMatrixCheckConstraintError(err: unknown): boolean {
  const msg = getErrorMessage(err).toLowerCase();
  return msg.includes('check constraint failed') || msg.includes('constraint failed: availability_status');
}

/**
 * Transparently widens the legacy SQLite CHECK constraint on `anime_dub_matrix`
 * (from migration 004) so `'ongoing'` and `'discontinued'` statuses can be saved
 * without manual D1 Console intervention.
 */
async function upgradeDubMatrixStatusConstraint(db: D1DatabaseLike): Promise<boolean> {
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS anime_dub_matrix_v2 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          anime_id TEXT NOT NULL,
          season_number INTEGER NOT NULL DEFAULT 1,
          language_code TEXT NOT NULL,
          platform_name TEXT NOT NULL DEFAULT '',
          region TEXT NOT NULL DEFAULT 'IN',
          dubbed_episodes INTEGER DEFAULT NULL,
          total_episodes INTEGER DEFAULT NULL,
          availability_status TEXT NOT NULL DEFAULT 'unverified'
            CHECK (availability_status IN ('complete', 'partial', 'ongoing', 'discontinued', 'announced', 'unavailable', 'unverified')),
          source_url TEXT DEFAULT NULL,
          evidence_note TEXT DEFAULT NULL,
          verified_at TEXT DEFAULT NULL,
          verified_by TEXT DEFAULT NULL,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(anime_id, season_number, language_code, platform_name)
        )`
      )
      .run();
    await db
      .prepare(
        `INSERT OR IGNORE INTO anime_dub_matrix_v2 (
          id, anime_id, season_number, language_code, platform_name, region,
          dubbed_episodes, total_episodes, availability_status,
          source_url, evidence_note, verified_at, verified_by, updated_at
        )
        SELECT
          id, anime_id, season_number, language_code, platform_name, region,
          dubbed_episodes, total_episodes, availability_status,
          source_url, evidence_note, verified_at, verified_by, updated_at
        FROM anime_dub_matrix`
      )
      .run();
    await db.prepare('DROP TABLE anime_dub_matrix').run();
    await db.prepare('ALTER TABLE anime_dub_matrix_v2 RENAME TO anime_dub_matrix').run();
    await db
      .prepare(
        'CREATE INDEX IF NOT EXISTS idx_dub_matrix_anime ON anime_dub_matrix(anime_id, season_number)'
      )
      .run();
    return true;
  } catch (err) {
    console.warn('[upgradeDubMatrixStatusConstraint failed]:', getErrorMessage(err));
    return false;
  }
}

async function runWithDubMatrixConstraintRetry<T>(
  db: D1DatabaseLike,
  operation: () => Promise<T>
): Promise<T> {
  try {
    return await operation();
  } catch (err) {
    if (!isDubMatrixCheckConstraintError(err)) {
      throw err;
    }
    const upgraded = await upgradeDubMatrixStatusConstraint(db);
    if (!upgraded) {
      throw err;
    }
    return await operation();
  }
}

/**
 * Safely records an admin activity log entry into D1 `admin_activity_logs`.
 * Auto-creates the table if missing or swallows errors so production operations never crash.
 */
export async function recordAdminActivityLog(
  db: D1DatabaseLike | null | undefined,
  entry: AdminActivityLogInput
): Promise<void> {
  if (!db) return;
  const rawDiff = entry.diff_json !== undefined ? entry.diff_json : entry.payload_json;
  const diffStr =
    rawDiff !== undefined && rawDiff !== null
      ? typeof rawDiff === 'string'
        ? rawDiff
        : JSON.stringify(rawDiff)
      : null;
  const actionVal = String(entry.action || entry.action_type || 'ADMIN_ACTION').trim();

  const insertSql = `INSERT INTO admin_activity_logs (actor_id, actor_email, action, entity_type, entity_id, summary, diff_json, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`;
  try {
    await db
      .prepare(insertSql)
      .bind(
        String(entry.actor_id || 'admin'),
        entry.actor_email ? String(entry.actor_email) : null,
        actionVal,
        String(entry.entity_type).trim(),
        String(entry.entity_id).trim(),
        String(entry.summary || '').trim(),
        diffStr
      )
      .run();
  } catch (err) {
    if (!isMissingOpsProTableError(err)) {
      // Safe non-blocking fallback if D1 is read-only or mock
    }
  }
}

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
          error: 'Forbidden: Only authorized administrators can access Content Operations Pro',
        },
        403,
        ctx.request,
        { 'Cache-Control': 'no-store' }
      ),
    };
  }
  return { ok: true as const, session };
}

const ANILIST_SEARCH_QUERY = `
query ($search: String) {
  Page(page: 1, perPage: 8) {
    media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
      id
      title {
        romaji
        english
        native
      }
      synonyms
      coverImage {
        extraLarge
        large
      }
      bannerImage
      seasonYear
      startDate {
        year
      }
      format
      episodes
      genres
      description(asHtml: false)
      studios(isMain: true) {
        nodes {
          name
        }
      }
    }
  }
}
`;

async function searchAniListCandidates(query: string): Promise<ExternalMetadataCandidate[]> {
  const res = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      query: ANILIST_SEARCH_QUERY,
      variables: { search: query },
    }),
    signal: AbortSignal.timeout(5500),
  });
  if (!res.ok) {
    throw new Error(`AniList API returned HTTP ${res.status}`);
  }
  const json: any = await res.json();
  const list = json?.data?.Page?.media;
  if (!Array.isArray(list)) return [];
  return list.map((m: Record<string, any>) => normalizeAniListCandidate(m));
}

async function searchJikanCandidates(query: string): Promise<ExternalMetadataCandidate[]> {
  const url = `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(query)}&limit=8&sfw=true`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(5500),
  });
  if (!res.ok) {
    throw new Error(`Jikan API returned HTTP ${res.status}`);
  }
  const json: any = await res.json();
  const list = json?.data;
  if (!Array.isArray(list)) return [];
  return list.map((item: Record<string, any>) => normalizeJikanCandidate(item));
}

/**
 * Syncs verified dub matrix entries back to the parent `anime` catalog row
 * so public Explore and Anime Details 2.0 pages reflect verified dub languages,
 * OTT platforms, and verification timestamps immediately.
 */
async function syncDubMatrixToPublicAnimeRow(
  db: D1DatabaseLike,
  animeId: string,
  allAnimeMatrixRows: NormalizedDubMatrixRow[],
  verifiedTimestamp: string
): Promise<void> {
  try {
    const animeRow = await db
      .prepare('SELECT id, languages, platform, platforms_data, official_source_url FROM anime WHERE id = ? LIMIT 1')
      .bind(animeId)
      .first<Record<string, any>>();
    if (!animeRow) return;

    // Collect verified languages ('complete', 'partial', 'ongoing', 'discontinued', or 'announced')
    const verifiedMatrixRows = allAnimeMatrixRows.filter(
      (r) =>
        r.availability_status === 'complete' ||
        r.availability_status === 'partial' ||
        r.availability_status === 'ongoing' ||
        r.availability_status === 'discontinued' ||
        r.availability_status === 'announced'
    );

    const langSet = new Set<string>();
    const platformMap = new Map<
      string,
      {
        name: string;
        url: string;
        languages: Set<string>;
        episodeCount: number | null;
        label?: string;
      }
    >();
    let primarySourceUrl = String(animeRow.official_source_url || '').trim();

    // Preserve existing streaming partners (including multiple entries for the same platform with distinct URLs)
    const existingPartners = normalizeStreamingPartners(animeRow.platforms_data);
    existingPartners.forEach((p, idx) => {
      if (!p.name) return;
      const pAny = p as unknown as Record<string, unknown>;
      const urlKey = normalizeStreamingPartnerUrlKey(p.url);
      const mapKey = urlKey
        ? `${p.name.toLowerCase()}::${urlKey}`
        : `${p.name.toLowerCase()}::blank::${idx}`;
      platformMap.set(mapKey, {
        name: p.name,
        url: p.url || '',
        languages: new Set(Array.isArray(p.languages) ? p.languages : []),
        episodeCount: typeof pAny.episodeCount === 'number' ? pAny.episodeCount : null,
        ...(p.label ? { label: p.label } : {}),
      });
    });

    for (const row of verifiedMatrixRows) {
      const langName = languageCodeToName(row.language_code);
      if (langName) langSet.add(langName);
      if (row.source_url && !primarySourceUrl) {
        primarySourceUrl = row.source_url;
      }
      if (row.platform_name) {
        const rowUrlKey = normalizeStreamingPartnerUrlKey(row.source_url || '');
        const platLower = row.platform_name.toLowerCase();
        // Match existing entry by (name + URL) first, then fall back to a single-entry platform match
        let matchedKey: string | null = null;
        if (rowUrlKey) {
          const exactKey = `${platLower}::${rowUrlKey}`;
          if (platformMap.has(exactKey)) matchedKey = exactKey;
        }
        if (!matchedKey) {
          const samePlatKeys = Array.from(platformMap.entries())
            .filter(([, val]) => val.name.toLowerCase() === platLower)
            .map(([k]) => k);
          if (samePlatKeys.length === 1 && (!rowUrlKey || !platformMap.get(samePlatKeys[0])?.url)) {
            matchedKey = samePlatKeys[0];
          }
        }

        const key = matchedKey || (rowUrlKey ? `${platLower}::${rowUrlKey}` : `${platLower}::matrix`);
        const existing = platformMap.get(key) || {
          name: row.platform_name,
          url: row.source_url || '',
          languages: new Set<string>(),
          episodeCount: row.dubbed_episodes,
        };
        if (langName) existing.languages.add(langName);
        if (row.source_url && !existing.url) existing.url = row.source_url;
        if (row.dubbed_episodes !== null) existing.episodeCount = row.dubbed_episodes;
        platformMap.set(key, existing);
      }
    }

    // Remove languages explicitly marked 'unavailable' or 'unverified' if no other season/platform verifies them
    const nextLanguagesStr = Array.from(langSet).join(', ');
    const mergedPartners = Array.from(platformMap.values()).map((p) => ({
      name: p.name,
      platform: p.name,
      url: p.url,
      languages: Array.from(p.languages),
      ...(p.label ? { label: p.label } : {}),
      ...(p.episodeCount !== null ? { episodeCount: p.episodeCount } : {}),
    }));
    const nextPlatformStr =
      mergedPartners.map((p) => p.name).join(' | ') || String(animeRow.platform || '').trim();
    const partnersJson = JSON.stringify(mergedPartners);

    try {
      await db
        .prepare(
          `UPDATE anime
           SET languages = ?,
               platform = ?,
               platforms_data = ?,
               streaming_partners = ?,
               official_source_url = COALESCE(NULLIF(?, ''), official_source_url),
               last_verified_at = ?
           WHERE id = ?`
        )
        .bind(
          nextLanguagesStr,
          nextPlatformStr || null,
          partnersJson,
          partnersJson,
          primarySourceUrl,
          verifiedTimestamp,
          animeId
        )
        .run();
    } catch (colErr) {
      if (isMissingColumnError(colErr)) {
        await db
          .prepare('UPDATE anime SET languages = ?, platform = ? WHERE id = ?')
          .bind(nextLanguagesStr, nextPlatformStr || null, animeId)
          .run();
      }
    }
  } catch (err) {
    console.warn('[syncDubMatrixToPublicAnimeRow fallback]:', getErrorMessage(err));
  }
}

export async function handleAdminOpsProRoutes(ctx: RouteContext): Promise<Response | null> {
  const { request, env, url, path, method, jsonResponse } = ctx;

  // ===========================================================================
  // 1. 1-CLICK METADATA AUTO-FILL: GET /api/admin/metadata-search
  // ===========================================================================
  if (path === '/api/admin/metadata-search' && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    const query = (url.searchParams.get('q') || '').trim();
    const providerParam = (url.searchParams.get('provider') || 'anilist').trim().toLowerCase();
    const provider: 'anilist' | 'jikan' = providerParam === 'jikan' ? 'jikan' : 'anilist';

    if (!query || query.length < 2) {
      return jsonResponse(
        {
          success: false,
          error: 'Please enter at least 2 characters to search external anime metadata.',
          candidates: [],
        },
        400,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    try {
      let candidates: ExternalMetadataCandidate[] = [];
      let usedProvider: 'anilist' | 'jikan' = provider;
      let fallbackNotice: string | null = null;

      try {
        candidates =
          provider === 'anilist'
            ? await searchAniListCandidates(query)
            : await searchJikanCandidates(query);
      } catch (primaryErr) {
        // Rate-limit / timeout safety: automatically try secondary provider
        try {
          usedProvider = provider === 'anilist' ? 'jikan' : 'anilist';
          candidates =
            usedProvider === 'anilist'
              ? await searchAniListCandidates(query)
              : await searchJikanCandidates(query);
          fallbackNotice = `Primary provider (${provider}) timed out or rate-limited; fetched from ${usedProvider}.`;
        } catch (secondaryErr) {
          return jsonResponse(
            {
              success: false,
              error: `External metadata search unavailable (${getErrorMessage(primaryErr)} / ${getErrorMessage(secondaryErr)}).`,
              candidates: [],
            },
            502,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }
      }

      return jsonResponse(
        {
          success: true,
          provider: usedProvider,
          query,
          notice: fallbackNotice,
          candidates,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse(
        { success: false, error: getErrorMessage(err), candidates: [] },
        500,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // ===========================================================================
  // 2. BULK DUB INTELLIGENCE & EPISODE MATRIX: GET /api/admin/dub-matrix
  // ===========================================================================
  if (path === '/api/admin/dub-matrix' && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse(
        {
          success: true,
          tableReady: false,
          rows: [],
          languages: DUB_MATRIX_LANGUAGES,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const animeIdFilter = (url.searchParams.get('animeId') || '').trim();
    const langFilter = (url.searchParams.get('language') || '').trim().toLowerCase();

    try {
      let matrixRows: Array<Record<string, any>> = [];
      let tableReady = true;

      try {
        if (animeIdFilter) {
          const res = await env.DB.prepare(
            'SELECT * FROM anime_dub_matrix WHERE anime_id = ? ORDER BY season_number ASC, language_code ASC'
          )
            .bind(animeIdFilter)
            .all();
          matrixRows = res.results || [];
        } else if (langFilter && langFilter !== 'all') {
          const res = await env.DB.prepare(
            'SELECT * FROM anime_dub_matrix WHERE LOWER(language_code) = ? ORDER BY updated_at DESC, id DESC LIMIT 500'
          )
            .bind(langFilter)
            .all();
          matrixRows = res.results || [];
        } else {
          const res = await env.DB.prepare(
            'SELECT * FROM anime_dub_matrix ORDER BY updated_at DESC, id DESC LIMIT 1000'
          ).all();
          matrixRows = res.results || [];
        }
      } catch (tableErr) {
        if (isMissingOpsProTableError(tableErr)) {
          tableReady = false;
          matrixRows = [];
        } else {
          throw tableErr;
        }
      }

      return jsonResponse(
        {
          success: true,
          tableReady,
          rows: matrixRows,
          languages: DUB_MATRIX_LANGUAGES,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse(
        { success: false, error: getErrorMessage(err), rows: [] },
        500,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // ===========================================================================
  // 2B. BULK SAVE DUB MATRIX: PUT /api/admin/dub-matrix/bulk
  // ===========================================================================
  if (path === '/api/admin/dub-matrix/bulk' && (method === 'PUT' || method === 'POST')) {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse(
        { success: false, error: 'Cloudflare D1 database binding is not configured.' },
        503,
        request
      );
    }

    let body: Record<string, any>;
    try {
      body = (await request.json()) as Record<string, any>;
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON payload.' }, 400, request);
    }

    const rawEntries: DubMatrixRowInput[] = Array.isArray(body?.entries)
      ? body.entries
      : Array.isArray(body?.rows)
        ? body.rows
        : [];

    if (rawEntries.length === 0) {
      return jsonResponse(
        { success: false, error: 'No dub matrix entries provided in payload.' },
        400,
        request
      );
    }

    const validatedEntries: NormalizedDubMatrixRow[] = [];
    for (let i = 0; i < rawEntries.length; i++) {
      const check = validateDubMatrixEntry(rawEntries[i]);
      if (!check.ok) {
        return jsonResponse(
          {
            success: false,
            error: `Row #${i + 1} (${rawEntries[i]?.language_code || 'unknown'}): ${check.error}`,
          },
          400,
          request
        );
      }
      validatedEntries.push(check.data);
    }

    const nowIso = new Date().toISOString();
    const actorEmail = auth.session.email || auth.session.userId || 'admin';

    try {
      const affectedAnimeIds = new Set<string>();

      for (const entry of validatedEntries) {
        affectedAnimeIds.add(entry.anime_id);
        const isVerifiedStatus =
          entry.availability_status === 'complete' ||
          entry.availability_status === 'partial' ||
          entry.availability_status === 'ongoing' ||
          entry.availability_status === 'discontinued' ||
          entry.availability_status === 'announced';
        const resolvedVerifiedAt =
          entry.verified_at || (isVerifiedStatus ? nowIso : null);
        const resolvedVerifiedBy =
          entry.verified_by || (isVerifiedStatus ? actorEmail : null);
        const sanitizedEvidenceNote =
          entry.evidence_note && !isAutoSyncedEvidenceNote(entry.evidence_note)
            ? entry.evidence_note
            : MANUAL_DUB_MATRIX_DEFAULT_NOTE;

        await runWithDubMatrixConstraintRetry(env.DB, () =>
          env.DB!
            .prepare(
              `INSERT INTO anime_dub_matrix (
                anime_id, season_number, language_code, platform_name, region,
                dubbed_episodes, total_episodes, availability_status,
                source_url, evidence_note, verified_at, verified_by, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
              ON CONFLICT(anime_id, season_number, language_code, platform_name) DO UPDATE SET
                region = excluded.region,
                dubbed_episodes = excluded.dubbed_episodes,
                total_episodes = excluded.total_episodes,
                availability_status = excluded.availability_status,
                source_url = excluded.source_url,
                evidence_note = excluded.evidence_note,
                verified_at = COALESCE(excluded.verified_at, anime_dub_matrix.verified_at),
                verified_by = COALESCE(excluded.verified_by, anime_dub_matrix.verified_by),
                updated_at = datetime('now')`
            )
            .bind(
              entry.anime_id,
              entry.season_number,
              entry.language_code,
              entry.platform_name || '',
              entry.region,
              entry.dubbed_episodes,
              entry.total_episodes,
              entry.availability_status,
              entry.source_url,
              sanitizedEvidenceNote,
              resolvedVerifiedAt,
              resolvedVerifiedBy
            )
            .run()
        );
      }

      // Sync verified dub updates back to public `anime` rows for full backward compatibility
      for (const animeId of affectedAnimeIds) {
        const allForAnimeRes = await env.DB.prepare(
          'SELECT * FROM anime_dub_matrix WHERE anime_id = ?'
        )
          .bind(animeId)
          .all<Record<string, any>>()
          .catch(() => ({ results: [] }));
        const normalizedForSync: NormalizedDubMatrixRow[] = (allForAnimeRes.results || []).map(
          (r) => ({
            anime_id: String(r.anime_id),
            season_number: Number(r.season_number) || 1,
            language_code: String(r.language_code),
            platform_name: String(r.platform_name || ''),
            region: String(r.region || 'IN'),
            dubbed_episodes:
              r.dubbed_episodes !== null && r.dubbed_episodes !== undefined
                ? Number(r.dubbed_episodes)
                : null,
            total_episodes:
              r.total_episodes !== null && r.total_episodes !== undefined
                ? Number(r.total_episodes)
                : null,
            availability_status: (r.availability_status as any) || 'unverified',
            source_url: r.source_url ? String(r.source_url) : null,
            evidence_note: r.evidence_note ? String(r.evidence_note) : null,
            verified_at: r.verified_at ? String(r.verified_at) : null,
            verified_by: r.verified_by ? String(r.verified_by) : null,
          })
        );
        await syncDubMatrixToPublicAnimeRow(env.DB, animeId, normalizedForSync, nowIso);
      }

      await recordAdminActivityLog(env.DB, {
        actor_id: auth.session.userId,
        actor_email: auth.session.email,
        action: 'BULK_DUB_MATRIX_UPDATE',
        entity_type: 'anime_dub_matrix',
        entity_id: Array.from(affectedAnimeIds).join(','),
        summary: `Updated ${validatedEntries.length} regional dub matrix record(s) across ${affectedAnimeIds.size} anime.`,
        diff_json: {
          updatedCount: validatedEntries.length,
          animeIds: Array.from(affectedAnimeIds),
          sample: validatedEntries.slice(0, 5),
        },
      });

      return jsonResponse(
        {
          success: true,
          updatedCount: validatedEntries.length,
          affectedAnimeIds: Array.from(affectedAnimeIds),
          verifiedAt: nowIso,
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

  // ===========================================================================
  // 2C. PER-ANIME DUB MATRIX EDITOR: GET & PUT /api/admin/anime/:id/dub-matrix
  // ===========================================================================
  const animeDubMatrixMatch = path.match(/^\/api\/admin\/anime\/([^/]+)\/dub-matrix\/?$/);
  if (animeDubMatrixMatch && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    let animeId = '';
    try {
      animeId = decodeURIComponent(animeDubMatrixMatch[1]).trim();
    } catch {
      animeId = animeDubMatrixMatch[1].trim();
    }
    if (!animeId) {
      return jsonResponse(
        { success: false, error: 'Invalid anime ID.', rows: [] },
        400,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (!env.DB) {
      return jsonResponse(
        {
          success: true,
          tableReady: false,
          animeId,
          rows: [],
          languages: DUB_MATRIX_LANGUAGES,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    try {
      let matrixRows: Array<Record<string, any>> = [];
      let tableReady = true;

      try {
        const res = await env.DB.prepare(
          `SELECT id, anime_id, season_number, language_code, platform_name, region,
                  dubbed_episodes, total_episodes, availability_status,
                  source_url, evidence_note, verified_at, verified_by, updated_at
           FROM anime_dub_matrix
           WHERE anime_id = ?
           ORDER BY season_number ASC, language_code ASC, id ASC`
        )
          .bind(animeId)
          .all<Record<string, any>>();
        matrixRows = res.results || [];
      } catch (tableErr) {
        if (isMissingOpsProTableError(tableErr)) {
          tableReady = false;
          matrixRows = [];
        } else {
          throw tableErr;
        }
      }

      return jsonResponse(
        {
          success: true,
          tableReady,
          animeId,
          rows: matrixRows,
          languages: DUB_MATRIX_LANGUAGES,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse(
        { success: false, error: getErrorMessage(err), rows: [] },
        500,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  if (animeDubMatrixMatch && method === 'PUT') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    let animeId = '';
    try {
      animeId = decodeURIComponent(animeDubMatrixMatch[1]).trim();
    } catch {
      animeId = animeDubMatrixMatch[1].trim();
    }
    if (!animeId) {
      return jsonResponse(
        { success: false, error: 'Invalid anime ID.' },
        400,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (!env.DB) {
      return jsonResponse(
        { success: false, error: 'Cloudflare D1 database binding is not configured.' },
        503,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    let body: Record<string, any>;
    try {
      body = (await request.json()) as Record<string, any>;
    } catch {
      return jsonResponse(
        { success: false, error: 'Invalid JSON payload.' },
        400,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const rawEntries: DubMatrixRowInput[] = Array.isArray(body?.entries)
      ? body.entries
      : Array.isArray(body?.rows)
        ? body.rows
        : [];
    const rawDeletedIds: unknown[] = Array.isArray(body?.deletedIds) ? body.deletedIds : [];
    const deletedIds = Array.from(
      new Set(
        rawDeletedIds
          .map((val) => Number(val))
          .filter((n) => Number.isInteger(n) && n > 0)
      )
    );

    if (rawEntries.length === 0 && deletedIds.length === 0) {
      return jsonResponse(
        { success: false, error: 'No dub matrix changes provided.' },
        400,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const validatedEntries: Array<{
      id: number | null;
      data: NormalizedDubMatrixRow;
    }> = [];
    const seenCompositeKeys = new Set<string>();

    for (let i = 0; i < rawEntries.length; i++) {
      const rawEntry = rawEntries[i] || ({} as DubMatrixRowInput);
      const check = validateDubMatrixEntry({
        ...rawEntry,
        anime_id: animeId,
      });
      if (!check.ok) {
        return jsonResponse(
          {
            success: false,
            error: `Row #${i + 1} (${rawEntry.language_code || 'unknown'}): ${check.error}`,
          },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const compositeKey = `${check.data.season_number}::${check.data.language_code.toLowerCase()}::${check.data.platform_name.toLowerCase()}`;
      if (seenCompositeKeys.has(compositeKey)) {
        return jsonResponse(
          {
            success: false,
            error: `Duplicate entry for Season ${check.data.season_number}, ${languageCodeToName(check.data.language_code)} (${check.data.platform_name || 'No platform'}).`,
          },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
      seenCompositeKeys.add(compositeKey);

      const parsedId =
        rawEntry.id !== undefined && rawEntry.id !== null && Number.isInteger(Number(rawEntry.id)) && Number(rawEntry.id) > 0
          ? Number(rawEntry.id)
          : null;

      validatedEntries.push({
        id: parsedId,
        data: check.data,
      });
    }

    const verifiedDate = new Date().toISOString().slice(0, 10);
    const verifiedBy = 'admin';

    try {
      let deletedCount = 0;
      for (const delId of deletedIds) {
        const delRes = await env.DB.prepare(
          'DELETE FROM anime_dub_matrix WHERE id = ? AND anime_id = ?'
        )
          .bind(delId, animeId)
          .run();
        deletedCount += Number(delRes?.meta?.changes || 0);
      }

      const upsertRow = async (entry: NormalizedDubMatrixRow, note: string) => {
        await env.DB!
          .prepare(
            `INSERT INTO anime_dub_matrix (
              anime_id, season_number, language_code, platform_name, region,
              dubbed_episodes, total_episodes, availability_status,
              source_url, evidence_note, verified_at, verified_by, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(anime_id, season_number, language_code, platform_name) DO UPDATE SET
              region = excluded.region,
              dubbed_episodes = excluded.dubbed_episodes,
              total_episodes = excluded.total_episodes,
              availability_status = excluded.availability_status,
              source_url = excluded.source_url,
              evidence_note = excluded.evidence_note,
              verified_at = excluded.verified_at,
              verified_by = excluded.verified_by,
              updated_at = datetime('now')`
          )
          .bind(
            animeId,
            entry.season_number,
            entry.language_code,
            entry.platform_name || '',
            entry.region,
            entry.dubbed_episodes,
            entry.total_episodes,
            entry.availability_status,
            entry.source_url,
            note,
            verifiedDate,
            verifiedBy
          )
          .run();
      };

      for (const item of validatedEntries) {
        const entry = item.data;
        const cleanNote =
          entry.evidence_note && !isAutoSyncedEvidenceNote(entry.evidence_note)
            ? entry.evidence_note
            : MANUAL_DUB_MATRIX_DEFAULT_NOTE;

        await runWithDubMatrixConstraintRetry(env.DB, async () => {
          if (item.id !== null) {
            try {
              const updateRes = await env.DB!
                .prepare(
                  `UPDATE anime_dub_matrix
                   SET season_number = ?,
                       language_code = ?,
                       platform_name = ?,
                       region = ?,
                       dubbed_episodes = ?,
                       total_episodes = ?,
                       availability_status = ?,
                       source_url = ?,
                       evidence_note = ?,
                       verified_at = ?,
                       verified_by = ?,
                       updated_at = datetime('now')
                   WHERE id = ? AND anime_id = ?`
                )
                .bind(
                  entry.season_number,
                  entry.language_code,
                  entry.platform_name || '',
                  entry.region,
                  entry.dubbed_episodes,
                  entry.total_episodes,
                  entry.availability_status,
                  entry.source_url,
                  cleanNote,
                  verifiedDate,
                  verifiedBy,
                  item.id,
                  animeId
                )
                .run();
              if (Number(updateRes?.meta?.changes || 0) > 0) {
                return;
              }
            } catch (updateErr) {
              const errMsg = getErrorMessage(updateErr).toLowerCase();
              if (errMsg.includes('unique')) {
                await env.DB!
                  .prepare('DELETE FROM anime_dub_matrix WHERE id = ? AND anime_id = ?')
                  .bind(item.id, animeId)
                  .run();
              } else {
                throw updateErr;
              }
            }
          }
          await upsertRow(entry, cleanNote);
        });
      }

      const freshRes = await env.DB.prepare(
        `SELECT id, anime_id, season_number, language_code, platform_name, region,
                dubbed_episodes, total_episodes, availability_status,
                source_url, evidence_note, verified_at, verified_by, updated_at
         FROM anime_dub_matrix
         WHERE anime_id = ?
         ORDER BY season_number ASC, language_code ASC, id ASC`
      )
        .bind(animeId)
        .all<Record<string, any>>();
      const freshRows = freshRes.results || [];

      const normalizedForSync: NormalizedDubMatrixRow[] = freshRows.map((r) => ({
        anime_id: String(r.anime_id),
        season_number: Number(r.season_number) || 1,
        language_code: String(r.language_code),
        platform_name: String(r.platform_name || ''),
        region: String(r.region || 'IN'),
        dubbed_episodes:
          r.dubbed_episodes !== null && r.dubbed_episodes !== undefined
            ? Number(r.dubbed_episodes)
            : null,
        total_episodes:
          r.total_episodes !== null && r.total_episodes !== undefined
            ? Number(r.total_episodes)
            : null,
        availability_status: (r.availability_status as any) || 'unverified',
        source_url: r.source_url ? String(r.source_url) : null,
        evidence_note: r.evidence_note ? String(r.evidence_note) : null,
        verified_at: r.verified_at ? String(r.verified_at) : null,
        verified_by: r.verified_by ? String(r.verified_by) : null,
      }));
      await syncDubMatrixToPublicAnimeRow(env.DB, animeId, normalizedForSync, verifiedDate);

      await recordAdminActivityLog(env.DB, {
        actor_id: auth.session.userId,
        actor_email: auth.session.email,
        action: 'UPDATE_ANIME_DUB_MATRIX',
        entity_type: 'anime_dub_matrix',
        entity_id: animeId,
        summary: `Saved ${validatedEntries.length} dub matrix row(s)${deletedCount > 0 ? ` and removed ${deletedCount}` : ''} for anime #${animeId}.`,
        diff_json: {
          animeId,
          savedCount: validatedEntries.length,
          deletedCount,
        },
      });

      return jsonResponse(
        {
          success: true,
          animeId,
          savedCount: validatedEntries.length,
          deletedCount,
          verifiedAt: verifiedDate,
          rows: freshRows,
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

  // ===========================================================================
  // 3. CATALOG DATA HEALTH & QA SCANNER: GET /api/admin/data-health
  // ===========================================================================
  if (path === '/api/admin/data-health' && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      const emptyReport = scanCatalogDataHealth([], [], []);
      return jsonResponse({ success: true, report: emptyReport }, 200, request, {
        'Cache-Control': 'no-store',
      });
    }

    try {
      let animeRows: Array<Record<string, any>> = [];
      const filterPublishedRows = (rows: Array<Record<string, any>>) => {
        const published = rows.filter(
          (row) =>
            row.is_published === undefined ||
            row.is_published === null ||
            Number(row.is_published) === 1 ||
            row.is_published === true
        );
        return published.length > 0 ? published : rows;
      };

      try {
        const res = await env.DB.prepare(
          `SELECT id, title, slug, cover_image, banner_image, synopsis, platform, watch_url, platforms_data, episodes_count, episodes_per_season, mixed_entries, languages, last_verified_date, last_verified_at, is_published
           FROM anime
           ORDER BY id DESC
           LIMIT 1000`
        ).all();
        animeRows = filterPublishedRows(res.results || []);
      } catch (colErr) {
        if (!isMissingColumnError(colErr)) throw colErr;
        try {
          const fallback = await env.DB.prepare(
            `SELECT id, title, slug, cover_image, banner_image, synopsis, platform, watch_url, platforms_data, episodes_count, episodes_per_season, mixed_entries, languages, last_verified_date, is_published
             FROM anime
             ORDER BY id DESC
             LIMIT 1000`
          ).all();
          animeRows = filterPublishedRows(fallback.results || []);
        } catch {
          const legacyFallback = await env.DB.prepare(
            `SELECT id, title, slug, cover_image, banner_image, synopsis, platform, watch_url, platforms_data, episodes_count, episodes_per_season, mixed_entries, languages, last_verified_at, is_published
             FROM anime
             ORDER BY id DESC
             LIMIT 1000`
          ).all();
          animeRows = filterPublishedRows(legacyFallback.results || []);
        }
      }

      const [dmRes, frRes] = await Promise.all([
        env.DB.prepare(
          'SELECT anime_id, availability_status, verified_at FROM anime_dub_matrix LIMIT 2000'
        )
          .all<{ anime_id: string; availability_status: string; verified_at: string | null }>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          'SELECT id, franchise_key, anime_id, relation_label, watch_order FROM anime_franchise_links LIMIT 2000'
        )
          .all<Record<string, any>>()
          .catch(() => ({ results: [] })),
      ]);

      const baseReport = scanCatalogDataHealth(
        animeRows,
        [],
        dmRes.results || []
      );

      const extendedReport = scanExtendedDataHealth({
        animeRows: animeRows.map((a) => ({
          id: Number(a.id),
          title: String(a.title || ''),
          slug: a.slug ? String(a.slug) : null,
        })),
        franchiseRows: (frRes.results || []).map((f) => ({
          id: Number(f.id) || undefined,
          franchise_key: String(f.franchise_key || ''),
          franchise_title: null,
          anime_id: Number(f.anime_id),
          relation_type: f.relation_label ? String(f.relation_label) : null,
          watch_order: Number(f.watch_order) || 1,
        })),
      });

      const liveAnimeIdSet = new Set(animeRows.map((a) => String(a.id)));
      const flaggedAnimeIdSet = new Set(baseReport.items.map((item) => String(item.animeId)));
      for (const conflict of extendedReport.conflictingWatchOrders) {
        for (const aid of conflict.anime_ids) {
          if (liveAnimeIdSet.has(String(aid))) {
            flaggedAnimeIdSet.add(String(aid));
          }
        }
      }
      const computedHealthyCount = Math.max(0, animeRows.length - flaggedAnimeIdSet.size);
      const computedFlaggedCount =
        flaggedAnimeIdSet.size + extendedReport.orphanFranchiseLinks.length;

      const report = {
        ...baseReport,
        healthyCount: computedHealthyCount,
        flaggedCount: computedFlaggedCount,
        categoryCounts: {
          ...baseReport.categoryCounts,
          orphan_franchise_links: extendedReport.orphanFranchiseLinks.length,
          conflicting_watch_order: extendedReport.conflictingWatchOrders.length,
        },
        countsByCategory: {
          ...baseReport.countsByCategory,
          orphan_franchise_links: extendedReport.orphanFranchiseLinks.length,
          conflicting_watch_order: extendedReport.conflictingWatchOrders.length,
        },
        extended: extendedReport,
      };

      return jsonResponse(
        {
          success: true,
          report,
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

  // ===========================================================================
  // 5. UNIFIED MODERATION INBOX:
  //    - GET   /api/admin/moderation-inbox
  //    - PATCH /api/admin/dub-reviews/:id
  //    - PATCH /api/admin/reviews/:id
  // ===========================================================================
  if (path === '/api/admin/moderation-inbox' && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse(
        {
          success: true,
          generalReviews: [],
          dubReviews: [],
          feedback: [],
          pendingAnime: [],
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    try {
      const [genRevRes, dubRevRes, fbRes, pendingRes] = await Promise.all([
        env.DB.prepare(
          `SELECT r.*, a.title as anime_title
           FROM reviews r
           LEFT JOIN anime a ON CAST(a.id AS TEXT) = CAST(r.anime_id AS TEXT)
           ORDER BY r.id DESC LIMIT 100`
        )
          .all<Record<string, any>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT dr.*, a.title as anime_title
           FROM dub_reviews dr
           LEFT JOIN anime a ON CAST(a.id AS TEXT) = CAST(dr.anime_id AS TEXT)
           ORDER BY dr.updated_at DESC, dr.id DESC LIMIT 100`
        )
          .all<Record<string, any>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          "SELECT id, name_or_insta, email, feedback_text, created_at, status FROM feedback WHERE UPPER(TRIM(COALESCE(feedback_text, ''))) NOT LIKE '[REPORT:%' ORDER BY id DESC LIMIT 100"
        )
          .all<Record<string, any>>()
          .catch(() =>
            env.DB!.prepare(
              "SELECT id, name_or_insta, email, feedback_text, created_at FROM feedback WHERE UPPER(TRIM(COALESCE(feedback_text, ''))) NOT LIKE '[REPORT:%' ORDER BY id DESC LIMIT 100"
            )
              .all<Record<string, any>>()
              .catch(() => ({ results: [] }))
          ),
        (async () => {
          const pendingCaps = await getAnimeModerationCapabilities(env.DB);
          const pendingClause = buildPendingModerationSqlClause(pendingCaps);
          return env.DB!.prepare(
            `SELECT * FROM anime WHERE ${pendingClause} ORDER BY id DESC LIMIT 100`
          )
            .all<Record<string, any>>()
            .catch(() => ({ results: [] }));
        })(),
      ]);

      const normalizedFeedback = (fbRes.results || []).map((row: Record<string, any>) => {
        const nameOrInsta = typeof row.name_or_insta === 'string' ? row.name_or_insta.trim() : '';
        const feedbackText = typeof row.feedback_text === 'string' ? row.feedback_text : '';
        const rawStatus =
          typeof row.status === 'string'
            ? row.status.trim().toLowerCase().replace(/[\s-]+/g, '_')
            : 'open';
        const status = ['open', 'in_progress', 'resolved'].includes(rawStatus) ? rawStatus : 'open';
        return {
          ...row,
          id: Number(row.id ?? 0),
          name_or_insta: nameOrInsta,
          email: typeof row.email === 'string' ? row.email.trim() : '',
          feedback_text: feedbackText,
          created_at: typeof row.created_at === 'string' ? row.created_at : '',
          status,
          name: nameOrInsta || 'Anonymous User',
          message: feedbackText,
          feedback: feedbackText,
        };
      });

      return jsonResponse(
        {
          success: true,
          generalReviews: genRevRes.results || [],
          dubReviews: dubRevRes.results || [],
          feedback: normalizedFeedback,
          pendingAnime: pendingRes.results || [],
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse({ success: false, error: getErrorMessage(err) }, 500, request);
    }
  }

  const dubReviewModMatch = path.match(/^\/api\/admin\/dub-reviews\/([0-9]+)\/?$/);
  if (dubReviewModMatch && (method === 'PATCH' || method === 'PUT')) {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    const revId = Number(dubReviewModMatch[1]);
    const body = (await request.json().catch(() => ({}))) as Record<string, any>;
    const rawStatus = body.status ? String(body.status).trim().toLowerCase() : undefined;
    if (rawStatus && !['published', 'hidden', 'flagged'].includes(rawStatus)) {
      return jsonResponse(
        { success: false, error: "status must be 'published', 'hidden', or 'flagged'." },
        400,
        request
      );
    }

    const hasSpoilers =
      body.has_spoilers !== undefined ? (Boolean(body.has_spoilers) ? 1 : 0) : undefined;

    if (env.DB) {
      try {
        if (rawStatus !== undefined && hasSpoilers !== undefined) {
          await env.DB.prepare(
            "UPDATE dub_reviews SET status = ?, has_spoilers = ?, updated_at = datetime('now') WHERE id = ?"
          )
            .bind(rawStatus, hasSpoilers, revId)
            .run();
        } else if (rawStatus !== undefined) {
          await env.DB.prepare(
            "UPDATE dub_reviews SET status = ?, updated_at = datetime('now') WHERE id = ?"
          )
            .bind(rawStatus, revId)
            .run();
        } else if (hasSpoilers !== undefined) {
          await env.DB.prepare(
            "UPDATE dub_reviews SET has_spoilers = ?, updated_at = datetime('now') WHERE id = ?"
          )
            .bind(hasSpoilers, revId)
            .run();
        }

        await recordAdminActivityLog(env.DB, {
          actor_id: auth.session.userId,
          actor_email: auth.session.email,
          action: 'MODERATE_DUB_REVIEW',
          entity_type: 'dub_reviews',
          entity_id: revId,
          summary: `Updated 5-slider dub review #${revId} (${rawStatus ? `status=${rawStatus}` : ''}${hasSpoilers !== undefined ? ` spoilers=${Boolean(hasSpoilers)}` : ''}).`,
        });
      } catch (err) {
        if (!isMissingOpsProTableError(err)) {
          return jsonResponse({ success: false, error: getErrorMessage(err) }, 500, request);
        }
      }
    }

    return jsonResponse(
      {
        success: true,
        id: revId,
        ...(rawStatus ? { status: rawStatus } : {}),
        ...(hasSpoilers !== undefined ? { has_spoilers: Boolean(hasSpoilers) } : {}),
      },
      200,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  const genReviewModMatch = path.match(/^\/api\/admin\/reviews\/([0-9]+)\/?$/);
  if (genReviewModMatch && (method === 'PATCH' || method === 'DELETE')) {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    const revId = Number(genReviewModMatch[1]);
    if (method === 'DELETE') {
      let recycleBinId: number | null = null;
      if (env.DB) {
        const existingRev = await env.DB.prepare(
          'SELECT id, anime_id, user_id, user_name, user_avatar, rating, language, comment, created_at FROM reviews WHERE id = ?'
        )
          .bind(revId)
          .first<Record<string, unknown>>()
          .catch(() => null);

        if (existingRev) {
          recycleBinId = await archiveEntityToRecycleBin(env.DB, {
            entity_type: 'reviews',
            entity_id: revId,
            title: `Review by ${existingRev.username || existingRev.user_name || 'User'} (Anime #${existingRev.anime_id})`,
            payload: existingRev,
            deleted_by: auth.session.email || auth.session.userId || 'admin',
          });
        }

        await env.DB.prepare('DELETE FROM reviews WHERE id = ?')
          .bind(revId)
          .run()
          .catch(() => {});
        await recordAdminActivityLog(env.DB, {
          actor_id: auth.session.userId,
          actor_email: auth.session.email,
          action: 'DELETE_GENERAL_REVIEW',
          entity_type: 'reviews',
          entity_id: revId,
          summary: `Soft-deleted general community review #${revId} into Recycle Bin.`,
        });
      }
      return jsonResponse({ success: true, id: revId, deleted: true, recycleBinId }, 200, request);
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, any>;
    const isSpoiler = body.is_spoiler !== undefined ? (Boolean(body.is_spoiler) ? 1 : 0) : undefined;
    const status = body.status ? String(body.status).trim().toLowerCase() : undefined;

    if (env.DB) {
      try {
        if (isSpoiler !== undefined) {
          await env.DB.prepare('UPDATE reviews SET is_spoiler = ? WHERE id = ?')
            .bind(isSpoiler, revId)
            .run()
            .catch(() => {});
        }
        if (status !== undefined) {
          try {
            await env.DB.prepare('UPDATE reviews SET status = ? WHERE id = ?')
              .bind(status, revId)
              .run();
          } catch (colErr) {
            if (!isMissingColumnError(colErr)) {
              throw colErr;
            }
          }
        }
        await recordAdminActivityLog(env.DB, {
          actor_id: auth.session.userId,
          actor_email: auth.session.email,
          action: 'MODERATE_GENERAL_REVIEW',
          entity_type: 'reviews',
          entity_id: revId,
          summary: `Moderated general review #${revId} (${status ? `status=${status}` : ''}${isSpoiler !== undefined ? ` spoiler=${Boolean(isSpoiler)}` : ''}).`,
        });
      } catch (err) {
        return jsonResponse({ success: false, error: getErrorMessage(err) }, 500, request);
      }
    }

    return jsonResponse(
      {
        success: true,
        id: revId,
        ...(status ? { status } : {}),
        ...(isSpoiler !== undefined ? { is_spoiler: Boolean(isSpoiler) } : {}),
      },
      200,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  // ===========================================================================
  // 6. SAFE CSV IMPORT DRY-RUN: POST /api/admin/import-csv/dry-run
  // ===========================================================================
  if (path === '/api/admin/import-csv/dry-run' && method === 'POST') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    try {
      const body = (await request.json().catch(() => ({}))) as Record<string, any>;
      const rawRows: Array<Record<string, any>> = Array.isArray(body)
        ? body
        : Array.isArray(body?.animeList)
          ? body.animeList
          : Array.isArray(body?.rows)
            ? body.rows
            : [];

      const existingTitles = new Set<string>();
      if (env.DB) {
        const res = await env.DB.prepare('SELECT title FROM anime')
          .all<{ title?: string }>()
          .catch(() => ({ results: [] }));
        for (const r of res.results || []) {
          if (r.title) existingTitles.add(String(r.title).trim().toLowerCase());
        }
      }

      const summary = validateCsvDryRunRows(rawRows, existingTitles);
      return jsonResponse(
        {
          success: true,
          dryRun: true,
          ...summary,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse({ success: false, error: getErrorMessage(err) }, 500, request);
    }
  }

  // ===========================================================================
  // 7. ADMIN ACTIVITY LOG: GET & POST /api/admin/activity-logs
  // ===========================================================================
  if (path === '/api/admin/activity-logs' && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse(
        { success: true, tableReady: false, logs: [] },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const actionFilter = (url.searchParams.get('action') || '').trim();
    const entityFilter = (url.searchParams.get('entityType') || '').trim();
    const searchFilter = (url.searchParams.get('search') || '').trim().toLowerCase();
    const rawLimit = Number(url.searchParams.get('limit') || 100);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 1), 250) : 100;

    try {
      let tableReady = true;
      let logs: Array<Record<string, any>> = [];
      try {
        const res = await env.DB.prepare(
          'SELECT * FROM admin_activity_logs ORDER BY created_at DESC, id DESC LIMIT ?'
        )
          .bind(limit)
          .all();
        logs = res.results || [];
      } catch (tableErr) {
        if (isMissingOpsProTableError(tableErr)) {
          tableReady = false;
          logs = [];
        } else {
          throw tableErr;
        }
      }

      const filtered = logs.filter((log) => {
        if (actionFilter && actionFilter !== 'all' && String(log.action) !== actionFilter) {
          return false;
        }
        if (entityFilter && entityFilter !== 'all' && String(log.entity_type) !== entityFilter) {
          return false;
        }
        if (searchFilter) {
          const hay = `${log.action || ''} ${log.entity_type || ''} ${log.entity_id || ''} ${log.summary || ''} ${log.actor_email || ''}`.toLowerCase();
          if (!hay.includes(searchFilter)) return false;
        }
        return true;
      });

      return jsonResponse(
        {
          success: true,
          tableReady,
          logs: filtered,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse({ success: false, error: getErrorMessage(err), logs: [] }, 500, request);
    }
  }

  if (path === '/api/admin/activity-logs' && method === 'POST') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    const body = (await request.json().catch(() => ({}))) as Record<string, any>;
    if (!body.action || !body.entity_type) {
      return jsonResponse(
        { success: false, error: 'action and entity_type are required.' },
        400,
        request
      );
    }

    await recordAdminActivityLog(env.DB, {
      actor_id: auth.session.userId,
      actor_email: auth.session.email,
      action: String(body.action),
      entity_type: String(body.entity_type),
      entity_id: String(body.entity_id ?? 'global'),
      summary: String(body.summary || ''),
      diff_json: body.diff_json,
    });

    return jsonResponse({ success: true }, 200, request, { 'Cache-Control': 'no-store' });
  }

  // ===========================================================================
  // 8. PERSONAL TRACKER INSIGHTS (TOP TRACKED ANIME):
  //    GET /api/admin/personal-tracker-top
  //    Strictly aggregated counts only — NEVER queries or exposes `personal_notes`,
  //    `user_id`, usernames, or emails.
  // ===========================================================================
  if (path === '/api/admin/personal-tracker-top' && method === 'GET') {
    const auth = await requireStrictAdmin(ctx);
    if (!auth.ok) return auth.response;

    const params = parsePersonalTrackerInsightsParams(url.searchParams);
    const emptyResponse = (tableReady: boolean) =>
      jsonResponse(
        {
          success: true,
          tableReady,
          summary: {
            total_entries: 0,
            unique_titles: 0,
            active_tracker_users: 0,
          },
          items: [],
          pagination: {
            limitKey: params.limitKey,
            limit: params.limit,
            offset: params.offset,
            returned: 0,
            has_more: false,
            next_offset: null,
          },
          filters: {
            language: params.language,
            range: params.range,
            search: params.search,
          },
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );

    if (!env.DB) {
      return emptyResponse(false);
    }

    try {
      const { sql, binds } = buildPersonalTrackerTopSql(params);
      let summaryRow: Record<string, unknown> | null = null;
      let groupedRows: Array<Record<string, unknown>> = [];

      try {
        const [sumRes, topRes] = await Promise.all([
          env.DB.prepare(PERSONAL_TRACKER_SUMMARY_SQL).first<Record<string, unknown>>(),
          env.DB.prepare(sql)
            .bind(...binds)
            .all<Record<string, unknown>>(),
        ]);
        summaryRow = sumRes || null;
        groupedRows = Array.isArray(topRes.results) ? topRes.results : [];
      } catch (tableErr) {
        if (isMissingOpsProTableError(tableErr)) {
          return emptyResponse(false);
        }
        throw tableErr;
      }

      const hasMore = groupedRows.length > params.limit;
      const pageRows = hasMore ? groupedRows.slice(0, params.limit) : groupedRows;

      // Cross-check returned normalized titles against `anime.title` in safe chunks of 80 binds
      // so large limits (100 or 500) never exceed SQLite/D1's 100-parameter limit.
      const normalizedTitles = Array.from(
        new Set(
          pageRows
            .map((r) => String(r.normalized_title || '').trim().toLowerCase())
            .filter(Boolean)
        )
      );
      const catalogTitleSet = new Set<string>();
      const CHUNK_SIZE = 80;
      for (let i = 0; i < normalizedTitles.length; i += CHUNK_SIZE) {
        const chunk = normalizedTitles.slice(i, i + CHUNK_SIZE);
        const placeholders = chunk.map(() => '?').join(', ');
        const catalogRes = await env.DB.prepare(
          `SELECT LOWER(TRIM(title)) AS norm_title FROM anime WHERE LOWER(TRIM(title)) IN (${placeholders})`
        )
          .bind(...chunk)
          .all<{ norm_title?: string }>()
          .catch(() => ({ results: [] }));
        for (const row of catalogRes.results || []) {
          const norm = String(row.norm_title || '').trim().toLowerCase();
          if (norm) catalogTitleSet.add(norm);
        }
      }

      const items = pageRows.map((row, idx) =>
        normalizePersonalTrackerTopRow(row, params.offset + idx + 1, catalogTitleSet)
      );

      return jsonResponse(
        {
          success: true,
          tableReady: true,
          summary: {
            total_entries: Math.max(0, Math.floor(Number(summaryRow?.total_entries || 0))),
            unique_titles: Math.max(0, Math.floor(Number(summaryRow?.unique_titles || 0))),
            active_tracker_users: Math.max(
              0,
              Math.floor(Number(summaryRow?.active_tracker_users || 0))
            ),
          },
          items,
          pagination: {
            limitKey: params.limitKey,
            limit: params.limit,
            offset: params.offset,
            returned: items.length,
            has_more: hasMore,
            next_offset: hasMore ? params.offset + items.length : null,
          },
          filters: {
            language: params.language,
            range: params.range,
            search: params.search,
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

  return null;
}
