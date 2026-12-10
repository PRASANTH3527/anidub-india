/**
 * Shared moderation, visibility, and poster validation helpers for AniDub India.
 *
 * Single source of truth used by:
 * - Public API routes (catalog, detail, schedule, index, summary, translations, sitemap, SEO)
 * - Admin API routes (status counts, pending queue, approve, reject, diagnostics)
 * - Admin Command Console UI (Catalog Matrix vs Pending Moderation Queue)
 *
 * Guarantees zero overlap between Pending Reviews and Anime Catalog, and zero
 * leakage of `pending`, `rejected`, or `is_hidden` rows into any public endpoint
 * while keeping all legacy live rows (`approved`, `live`, `published`, or `NULL`) visible.
 */

export interface ModerationD1Like {
  prepare: (sql: string) => {
    all: <T = Record<string, unknown>>() => Promise<{ results?: T[] }>;
    first?: <T = Record<string, unknown>>() => Promise<T | null>;
    run?: () => Promise<unknown>;
    bind?: (...values: unknown[]) => {
      all?: <T = Record<string, unknown>>() => Promise<{ results?: T[] }>;
      first?: <T = Record<string, unknown>>() => Promise<T | null>;
      run?: () => Promise<unknown>;
    };
  };
}

export interface AnimeModerationSchemaCapabilities {
  hasSubmissionStatus: boolean;
  hasApprovalStatus: boolean;
  hasModerationStatus?: boolean;
  hasReviewStatus?: boolean;
  hasAiringStatus?: boolean;
  hasIsPending?: boolean;
  hasIsHidden?: boolean;
  hasIsPublished: boolean;
  hasUserRatingAvg?: boolean;
  hasUserRatingCount?: boolean;
}

const DEFAULT_CAPABILITIES: AnimeModerationSchemaCapabilities = {
  hasSubmissionStatus: true,
  hasApprovalStatus: true,
  hasModerationStatus: false,
  hasReviewStatus: false,
  hasAiringStatus: false,
  hasIsPending: false,
  hasIsHidden: false,
  hasIsPublished: true,
  hasUserRatingAvg: true,
  hasUserRatingCount: true,
};

const schemaCapabilitiesCache = new WeakMap<object, AnimeModerationSchemaCapabilities>();
const ratingBackfillCompletedSet = new WeakSet<object>();

export const COMMUNITY_SORT_MIN_VOTES = 10000;

export function buildExploreDefaultOrderBySql(
  caps?: Pick<AnimeModerationSchemaCapabilities, 'hasUserRatingAvg' | 'hasUserRatingCount'> | null,
  minVotes: number = COMMUNITY_SORT_MIN_VOTES
): string {
  const safeThreshold = Math.max(1, Math.floor(Number(minVotes) || COMMUNITY_SORT_MIN_VOTES));
  if (!caps || (caps.hasUserRatingAvg !== false && caps.hasUserRatingCount !== false)) {
    return `ORDER BY CASE WHEN COALESCE(user_rating_count, 0) >= ${safeThreshold} THEN 0 ELSE 1 END ASC, CASE WHEN COALESCE(user_rating_count, 0) >= ${safeThreshold} THEN COALESCE(user_rating_avg, 0) ELSE 0 END DESC, CASE WHEN COALESCE(user_rating_count, 0) >= ${safeThreshold} THEN COALESCE(user_rating_count, 0) ELSE 0 END DESC, LOWER(title) ASC`;
  }
  return 'ORDER BY LOWER(title) ASC';
}

async function backfillAnimeUserRatingAggregatesOnce(db: any): Promise<void> {
  if (!db || typeof db !== 'object' || ratingBackfillCompletedSet.has(db)) return;
  ratingBackfillCompletedSet.add(db);

  try {
    const aggregatedByAnimeId = new Map<number, { avg: number; count: number }>();

    // 1. Read grouped aggregates from anime_user_ratings (primary website rating table)
    try {
      const primaryRes = await db
        .prepare(
          `SELECT anime_id, ROUND(AVG(rating), 2) AS avg_rating, COUNT(*) AS rating_count
           FROM anime_user_ratings
           GROUP BY anime_id
           LIMIT 500`
        )
        .all();
      for (const row of primaryRes?.results || []) {
        const numericId = Number(row?.anime_id);
        const count = Number(row?.rating_count) || 0;
        const avg = Number(row?.avg_rating) || 0;
        if (Number.isInteger(numericId) && numericId > 0 && count > 0) {
          aggregatedByAnimeId.set(numericId, {
            avg: Math.round(avg * 100) / 100,
            count,
          });
        }
      }
    } catch {
      // anime_user_ratings table may not exist yet in some test mocks
    }

    // 2. Fallback to legacy user_ratings table for any anime not present in anime_user_ratings
    try {
      const legacyRes = await db
        .prepare(
          `SELECT anime_id, ROUND(AVG(rating), 2) AS avg_rating, COUNT(*) AS rating_count
           FROM user_ratings
           GROUP BY anime_id
           LIMIT 500`
        )
        .all();
      for (const row of legacyRes?.results || []) {
        const numericId = Number(row?.anime_id);
        const count = Number(row?.rating_count) || 0;
        const avg = Number(row?.avg_rating) || 0;
        if (
          Number.isInteger(numericId) &&
          numericId > 0 &&
          count > 0 &&
          !aggregatedByAnimeId.has(numericId)
        ) {
          aggregatedByAnimeId.set(numericId, {
            avg: Math.round(avg * 100) / 100,
            count,
          });
        }
      }
    } catch {
      // user_ratings table may not exist in some test mocks
    }

    if (aggregatedByAnimeId.size === 0) return;

    for (const [animeId, stats] of aggregatedByAnimeId.entries()) {
      try {
        const stmt = db.prepare(
          `UPDATE anime
           SET user_rating_avg = ?, user_rating_count = ?
           WHERE id = ? AND (COALESCE(user_rating_count, 0) != ? OR COALESCE(user_rating_avg, 0) != ?)`
        );
        if (typeof stmt?.bind === 'function') {
          await stmt.bind(stats.avg, stats.count, animeId, stats.count, stats.avg).run?.();
        }
      } catch {
        // Ignore individual row update error on mock DBs
      }
    }
  } catch {
    // Never fail catalog query if backfill encounters a mock DB
  }
}

/**
 * Inspects the `anime` table columns once per DB instance so SQL moderation
 * predicates work across production D1, legacy schemas, and minimal test DBs.
 */
export async function getAnimeModerationCapabilities(
  db?: ModerationD1Like | null
): Promise<AnimeModerationSchemaCapabilities> {
  if (!db || typeof db !== 'object' || typeof db.prepare !== 'function') {
    return DEFAULT_CAPABILITIES;
  }

  const cached = schemaCapabilitiesCache.get(db);
  if (cached) return cached;

  try {
    const res = await db.prepare('PRAGMA table_info(anime)').all<{ name?: string }>();
    const rows = Array.isArray(res?.results) ? res.results : [];
    if (rows.length === 0) {
      // Custom mock DB that does not implement PRAGMA table_info: assume base schema
      return DEFAULT_CAPABILITIES;
    }

    const colSet = new Set(
      rows
        .map((r) => (typeof r?.name === 'string' ? r.name.trim().toLowerCase() : ''))
        .filter(Boolean)
    );

    let hasUserRatingAvg = colSet.has('user_rating_avg');
    let hasUserRatingCount = colSet.has('user_rating_count');

    if (!hasUserRatingAvg) {
      try {
        const stmt = db.prepare('ALTER TABLE anime ADD COLUMN user_rating_avg REAL DEFAULT 0');
        if (typeof stmt?.run === 'function') {
          await stmt.run();
          hasUserRatingAvg = true;
        }
      } catch (err: any) {
        if (String(err?.message || err || '').toLowerCase().includes('duplicate column')) {
          hasUserRatingAvg = true;
        }
      }
    }

    if (!hasUserRatingCount) {
      try {
        const stmt = db.prepare('ALTER TABLE anime ADD COLUMN user_rating_count INTEGER DEFAULT 0');
        if (typeof stmt?.run === 'function') {
          await stmt.run();
          hasUserRatingCount = true;
        }
      } catch (err: any) {
        if (String(err?.message || err || '').toLowerCase().includes('duplicate column')) {
          hasUserRatingCount = true;
        }
      }
    }

    const caps: AnimeModerationSchemaCapabilities = {
      hasSubmissionStatus: colSet.has('submissionstatus'),
      hasApprovalStatus: colSet.has('approval_status'),
      hasModerationStatus: colSet.has('moderation_status'),
      hasReviewStatus: colSet.has('review_status'),
      hasAiringStatus: colSet.has('airing_status'),
      hasIsPending: colSet.has('is_pending'),
      hasIsHidden: colSet.has('is_hidden'),
      hasIsPublished: colSet.has('is_published'),
      hasUserRatingAvg,
      hasUserRatingCount,
    };
    schemaCapabilitiesCache.set(db, caps);

    if (hasUserRatingAvg && hasUserRatingCount) {
      await backfillAnimeUserRatingAggregatesOnce(db);
    }

    return caps;
  } catch {
    return DEFAULT_CAPABILITIES;
  }
}

/**
 * Recalculates and persists `user_rating_avg` and `user_rating_count` on the `anime` row
 * whenever a visitor submits, updates, or deletes a website rating.
 */
export async function syncAnimeUserRatingAggregates(
  db: any,
  animeIdOrSlug: string | number
): Promise<{ user_rating_avg: number; user_rating_count: number }> {
  const rawKey = String(animeIdOrSlug ?? '').trim();
  if (!db || !rawKey || typeof db.prepare !== 'function') {
    return { user_rating_avg: 0, user_rating_count: 0 };
  }

  await getAnimeModerationCapabilities(db);

  let resolvedAnimeId = rawKey;
  const numericCandidate = Number(rawKey);
  if (!Number.isInteger(numericCandidate) || numericCandidate <= 0) {
    try {
      const row = await db
        .prepare('SELECT id FROM anime WHERE slug = ? OR CAST(id AS TEXT) = ? LIMIT 1')
        .bind(rawKey, rawKey)
        .first();
      if (row?.id !== undefined && row?.id !== null) {
        resolvedAnimeId = String(row.id);
      }
    } catch {
      // Keep rawKey
    }
  }

  let ratingCount = 0;
  let ratingAvg = 0;

  // 1. Check primary website ratings table (`anime_user_ratings`)
  try {
    const primaryStats = await db
      .prepare(
        `SELECT ROUND(AVG(rating), 2) AS avg_rating, COUNT(*) AS total_ratings
         FROM anime_user_ratings
         WHERE anime_id = ?`
      )
      .bind(resolvedAnimeId)
      .first();
    const cnt = Number(primaryStats?.total_ratings || 0);
    if (cnt > 0) {
      ratingCount = cnt;
      ratingAvg = Math.round((Number(primaryStats?.avg_rating) || 0) * 100) / 100;
    }
  } catch {
    // Ignore if anime_user_ratings does not exist
  }

  // 2. Fallback to `user_ratings` if `anime_user_ratings` has 0 rows for this anime
  if (ratingCount === 0) {
    try {
      const legacyStats = await db
        .prepare(
          `SELECT ROUND(AVG(rating), 2) AS avg_rating, COUNT(*) AS total_ratings
           FROM user_ratings
           WHERE CAST(anime_id AS TEXT) = ?`
        )
        .bind(resolvedAnimeId)
        .first();
      const cnt = Number(legacyStats?.total_ratings || 0);
      if (cnt > 0) {
        ratingCount = cnt;
        ratingAvg = Math.round((Number(legacyStats?.avg_rating) || 0) * 100) / 100;
      }
    } catch {
      // Ignore if user_ratings does not exist
    }
  }

  try {
    const numericId = Number(resolvedAnimeId);
    if (Number.isInteger(numericId) && numericId > 0) {
      await db
        .prepare('UPDATE anime SET user_rating_avg = ?, user_rating_count = ? WHERE id = ?')
        .bind(ratingAvg, ratingCount, numericId)
        .run();
    } else {
      await db
        .prepare(
          'UPDATE anime SET user_rating_avg = ?, user_rating_count = ? WHERE CAST(id AS TEXT) = ? OR slug = ?'
        )
        .bind(ratingAvg, ratingCount, resolvedAnimeId, resolvedAnimeId)
        .run();
    }
  } catch {
    // Ignore if columns are unavailable in a read-only test mock
  }

  return {
    user_rating_avg: ratingAvg,
    user_rating_count: ratingCount,
  };
}

function colRef(col: string, alias?: string): string {
  return alias ? `${alias}.${col}` : col;
}

/**
 * Builds the strict SQL WHERE predicate for PUBLIC live catalog queries.
 * - Requires `is_published = 1` (or `true`) when the column exists.
 * - Excludes `is_hidden = 1` (or `true`) and `is_pending = 1` (or `true`) when those columns exist.
 * - Excludes any row where `status`, `airing_status`, `submissionStatus`, `approval_status`,
 *   `moderation_status`, or `review_status` is `'pending'` or `'rejected'` (case-insensitive).
 * - Keeps all legacy live rows (`'approved'`, `'live'`, `'published'`, `''`, or `NULL`) visible.
 */
export function buildPublicLiveSqlClause(
  caps: AnimeModerationSchemaCapabilities = DEFAULT_CAPABILITIES,
  alias?: string
): string {
  const parts: string[] = [];
  if (caps.hasIsPublished) {
    const pub = colRef('is_published', alias);
    parts.push(`(${pub} = 1 OR ${pub} = true)`);
  }
  if (caps.hasIsHidden) {
    const hidden = colRef('is_hidden', alias);
    parts.push(`COALESCE(${hidden}, 0) = 0`);
  }
  if (caps.hasIsPending) {
    const pend = colRef('is_pending', alias);
    parts.push(`COALESCE(${pend}, 0) = 0`);
  }

  const statusCol = colRef('status', alias);
  parts.push(`LOWER(COALESCE(${statusCol}, '')) NOT IN ('pending', 'rejected')`);

  if (caps.hasAiringStatus) {
    const airingCol = colRef('airing_status', alias);
    parts.push(`LOWER(COALESCE(${airingCol}, '')) NOT IN ('pending', 'rejected')`);
  }
  if (caps.hasSubmissionStatus) {
    const subCol = colRef('submissionStatus', alias);
    parts.push(`LOWER(COALESCE(${subCol}, 'approved')) NOT IN ('pending', 'rejected')`);
  }
  if (caps.hasApprovalStatus) {
    const appCol = colRef('approval_status', alias);
    parts.push(`LOWER(COALESCE(${appCol}, 'approved')) NOT IN ('pending', 'rejected')`);
  }
  if (caps.hasModerationStatus) {
    const modCol = colRef('moderation_status', alias);
    parts.push(`LOWER(COALESCE(${modCol}, 'approved')) NOT IN ('pending', 'rejected')`);
  }
  if (caps.hasReviewStatus) {
    const revCol = colRef('review_status', alias);
    parts.push(`LOWER(COALESCE(${revCol}, 'approved')) NOT IN ('pending', 'rejected')`);
  }
  return parts.join(' AND ');
}

/**
 * Builds the strict SQL WHERE predicate for the Admin **Anime Catalog** tab.
 * - Excludes ALL `pending` and `rejected` entries across every moderation/status column
 *   so pending submissions NEVER appear inside `Anime Catalog` or inflate `ACTIVE ENTRIES`.
 * - Allows approved catalog entries (both published and admin-hidden `is_published = 0`)
 *   to remain manageable inside the Catalog Matrix.
 */
export function buildAdminCatalogSqlClause(
  caps: AnimeModerationSchemaCapabilities = DEFAULT_CAPABILITIES,
  alias?: string
): string {
  const parts: string[] = [];
  if (caps.hasIsPending) {
    const pend = colRef('is_pending', alias);
    parts.push(`COALESCE(${pend}, 0) = 0`);
  }

  const statusCol = colRef('status', alias);
  parts.push(`LOWER(COALESCE(${statusCol}, '')) NOT IN ('pending', 'rejected')`);

  if (caps.hasAiringStatus) {
    const airingCol = colRef('airing_status', alias);
    parts.push(`LOWER(COALESCE(${airingCol}, '')) NOT IN ('pending', 'rejected')`);
  }
  if (caps.hasSubmissionStatus) {
    const subCol = colRef('submissionStatus', alias);
    parts.push(`LOWER(COALESCE(${subCol}, 'approved')) NOT IN ('pending', 'rejected')`);
  }
  if (caps.hasApprovalStatus) {
    const appCol = colRef('approval_status', alias);
    parts.push(`LOWER(COALESCE(${appCol}, 'approved')) NOT IN ('pending', 'rejected')`);
  }
  if (caps.hasModerationStatus) {
    const modCol = colRef('moderation_status', alias);
    parts.push(`LOWER(COALESCE(${modCol}, 'approved')) NOT IN ('pending', 'rejected')`);
  }
  if (caps.hasReviewStatus) {
    const revCol = colRef('review_status', alias);
    parts.push(`LOWER(COALESCE(${revCol}, 'approved')) NOT IN ('pending', 'rejected')`);
  }
  return parts.join(' AND ');
}

/**
 * Builds the strict SQL WHERE predicate for the Admin **Pending Reviews** queue.
 * - Matches entries explicitly marked `pending` in any status/moderation column (or `is_pending = 1`).
 * - Explicitly excludes `rejected` rows so rejected entries never linger in Pending Reviews.
 * - Mutually exclusive with `buildAdminCatalogSqlClause` and `buildPublicLiveSqlClause`.
 */
export function buildPendingModerationSqlClause(
  caps: AnimeModerationSchemaCapabilities = DEFAULT_CAPABILITIES,
  alias?: string
): string {
  const pendingChecks: string[] = [`LOWER(COALESCE(${colRef('status', alias)}, '')) = 'pending'`];
  const notRejectedChecks: string[] = [`LOWER(COALESCE(${colRef('status', alias)}, '')) != 'rejected'`];

  if (caps.hasAiringStatus) {
    const airingCol = colRef('airing_status', alias);
    pendingChecks.push(`LOWER(COALESCE(${airingCol}, '')) = 'pending'`);
    notRejectedChecks.push(`LOWER(COALESCE(${airingCol}, '')) != 'rejected'`);
  }
  if (caps.hasSubmissionStatus) {
    const subCol = colRef('submissionStatus', alias);
    pendingChecks.push(`LOWER(COALESCE(${subCol}, '')) = 'pending'`);
    notRejectedChecks.push(`LOWER(COALESCE(${subCol}, '')) != 'rejected'`);
  }
  if (caps.hasApprovalStatus) {
    const appCol = colRef('approval_status', alias);
    pendingChecks.push(`LOWER(COALESCE(${appCol}, '')) = 'pending'`);
    notRejectedChecks.push(`LOWER(COALESCE(${appCol}, '')) != 'rejected'`);
  }
  if (caps.hasModerationStatus) {
    const modCol = colRef('moderation_status', alias);
    pendingChecks.push(`LOWER(COALESCE(${modCol}, '')) = 'pending'`);
    notRejectedChecks.push(`LOWER(COALESCE(${modCol}, '')) != 'rejected'`);
  }
  if (caps.hasReviewStatus) {
    const revCol = colRef('review_status', alias);
    pendingChecks.push(`LOWER(COALESCE(${revCol}, '')) = 'pending'`);
    notRejectedChecks.push(`LOWER(COALESCE(${revCol}, '')) != 'rejected'`);
  }
  if (caps.hasIsPending) {
    const pendCol = colRef('is_pending', alias);
    pendingChecks.push(`(${pendCol} = 1 OR ${pendCol} = true)`);
  }

  return `(${pendingChecks.join(' OR ')}) AND ${notRejectedChecks.join(' AND ')}`;
}

/**
 * Default full-schema SQL clauses (for base D1 schemas with standard moderation columns).
 */
export const BASE_PUBLISHED_CLAUSE = buildPublicLiveSqlClause(DEFAULT_CAPABILITIES);
export const BASE_ADMIN_CATALOG_CLAUSE = buildAdminCatalogSqlClause(DEFAULT_CAPABILITIES);
export const BASE_PENDING_CLAUSE = buildPendingModerationSqlClause(DEFAULT_CAPABILITIES);

function normalizeModerationToken(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function isTruthyFlag(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value === 'string') {
    const norm = value.trim().toLowerCase();
    return norm === '1' || norm === 'true' || norm === 'yes';
  }
  return false;
}

function isFalsyFlag(value: unknown): boolean {
  if (value === false || value === 0) return true;
  if (typeof value === 'string') {
    const norm = value.trim().toLowerCase();
    return norm === '0' || norm === 'false' || norm === 'no';
  }
  return false;
}

export interface ModerationRecordLike {
  status?: unknown;
  airing_status?: unknown;
  submissionStatus?: unknown;
  submission_status?: unknown;
  approval_status?: unknown;
  moderation_status?: unknown;
  moderationStatus?: unknown;
  review_status?: unknown;
  reviewStatus?: unknown;
  is_pending?: unknown;
  isPending?: unknown;
  is_hidden?: unknown;
  isHidden?: unknown;
  is_published?: unknown;
}

/**
 * Returns true if the record is rejected in any moderation or status field.
 */
export function isRejectedModerationRecord(row: ModerationRecordLike | null | undefined): boolean {
  if (!row || typeof row !== 'object') return false;
  return (
    normalizeModerationToken(row.status) === 'rejected' ||
    normalizeModerationToken(row.airing_status) === 'rejected' ||
    normalizeModerationToken(row.submissionStatus) === 'rejected' ||
    normalizeModerationToken(row.submission_status) === 'rejected' ||
    normalizeModerationToken(row.approval_status) === 'rejected' ||
    normalizeModerationToken(row.moderation_status) === 'rejected' ||
    normalizeModerationToken(row.moderationStatus) === 'rejected' ||
    normalizeModerationToken(row.review_status) === 'rejected' ||
    normalizeModerationToken(row.reviewStatus) === 'rejected'
  );
}

/**
 * Shared canonical helper: returns true if the record is pending moderation (and not rejected).
 * Inspects all status/moderation fields case-insensitively plus `is_pending` / `isPending`.
 */
export function isPendingSubmission(row: ModerationRecordLike | null | undefined): boolean {
  if (!row || typeof row !== 'object') return false;
  if (isRejectedModerationRecord(row)) return false;
  if (isTruthyFlag(row.is_pending) || isTruthyFlag(row.isPending)) {
    return true;
  }
  return (
    normalizeModerationToken(row.status) === 'pending' ||
    normalizeModerationToken(row.airing_status) === 'pending' ||
    normalizeModerationToken(row.submissionStatus) === 'pending' ||
    normalizeModerationToken(row.submission_status) === 'pending' ||
    normalizeModerationToken(row.approval_status) === 'pending' ||
    normalizeModerationToken(row.moderation_status) === 'pending' ||
    normalizeModerationToken(row.moderationStatus) === 'pending' ||
    normalizeModerationToken(row.review_status) === 'pending' ||
    normalizeModerationToken(row.reviewStatus) === 'pending'
  );
}

/**
 * Alias for `isPendingSubmission` for backward compatibility across existing callers.
 */
export const isPendingModerationRecord = isPendingSubmission;

/**
 * Shared canonical helper: returns true ONLY if the record belongs in the Admin Anime Catalog.
 * Strictly returns `false` for ANY pending or rejected entry.
 */
export function isLiveCatalogEntry(row: ModerationRecordLike | null | undefined): boolean {
  if (!row || typeof row !== 'object') return false;
  return !isPendingSubmission(row) && !isRejectedModerationRecord(row);
}

/**
 * Alias for `isLiveCatalogEntry` for backward compatibility across existing callers.
 */
export const isApprovedCatalogRecord = isLiveCatalogEntry;

/**
 * Returns true ONLY if the record is approved, NOT hidden, AND published live in D1.
 * Used for both public visibility checks and the Admin `• Live D1` badge.
 */
export function isPublicLiveRecord(row: ModerationRecordLike | null | undefined): boolean {
  if (!isLiveCatalogEntry(row)) return false;
  if (isFalsyFlag(row?.is_published)) return false;
  if (isTruthyFlag(row?.is_hidden) || isTruthyFlag(row?.isHidden)) return false;
  return true;
}

/**
 * Ensures approving a pending entry never accidentally keeps `'pending'` or `'rejected'`
 * as the broadcast `status` / `airing_status`.
 */
export function resolveSafeApprovalStatus(rawStatus: unknown, animeType?: unknown): string {
  const cleaned = typeof rawStatus === 'string' ? rawStatus.trim() : '';
  const lower = cleaned.toLowerCase();
  if (cleaned && lower !== 'pending' && lower !== 'rejected') {
    return cleaned;
  }
  const typeLower = typeof animeType === 'string' ? animeType.trim().toLowerCase() : '';
  return typeLower === 'movie' ? 'Completed' : 'Completed';
}

const DISALLOWED_PLACEHOLDER_HOSTS = [
  'picsum.photos',
  'unsplash.com',
  'source.unsplash.com',
  'images.unsplash.com',
];

/**
 * Returns true ONLY if `rawUrl` is a real, non-empty poster image URL and NOT a
 * fallback site logo or random stock photo placeholder (`picsum.photos`, `unsplash.com`).
 */
export function isValidPosterUrl(rawUrl: unknown): boolean {
  const cleaned = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!cleaned) return false;
  const lower = cleaned.toLowerCase();
  if (lower === '/logo.png' || lower === 'logo.png' || lower === 'null' || lower === 'undefined') {
    return false;
  }
  const hasSafeScheme =
    lower.startsWith('https://') ||
    lower.startsWith('http://') ||
    (cleaned.startsWith('/') && !cleaned.startsWith('//'));
  if (!hasSafeScheme) return false;
  for (const host of DISALLOWED_PLACEHOLDER_HOSTS) {
    if (lower.includes(host)) return false;
  }
  return true;
}

/**
 * Extracts clean 1-2 character uppercase initials from an anime title for dark poster placeholders.
 */
export function getPosterInitials(title: unknown): string {
  const words = String(title || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'AN';
  return (
    words
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'AN'
  );
}
