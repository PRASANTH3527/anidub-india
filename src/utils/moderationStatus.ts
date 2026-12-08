/**
 * Shared moderation & visibility status helpers for AniDub India.
 *
 * Single source of truth used by:
 * - Public API routes (catalog, detail, schedule, index, summary, translations, sitemap, SEO)
 * - Admin API routes (status counts, pending queue, approve, reject)
 * - Admin Command Console UI (Catalog Matrix vs Pending Moderation Queue)
 *
 * Guarantees zero overlap between Pending Reviews and Anime Catalog, and zero
 * leakage of `pending` or `rejected` rows into any public endpoint while keeping
 * all legacy live rows (`approved`, `live`, `published`, or `NULL`) visible.
 */

export interface ModerationD1Like {
  prepare: (sql: string) => {
    all: <T = Record<string, unknown>>() => Promise<{ results?: T[] }>;
  };
}

export interface AnimeModerationSchemaCapabilities {
  hasSubmissionStatus: boolean;
  hasApprovalStatus: boolean;
  hasIsPublished: boolean;
}

const DEFAULT_CAPABILITIES: AnimeModerationSchemaCapabilities = {
  hasSubmissionStatus: true,
  hasApprovalStatus: true,
  hasIsPublished: true,
};

const schemaCapabilitiesCache = new WeakMap<object, AnimeModerationSchemaCapabilities>();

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
      // Custom mock DB that does not implement PRAGMA table_info: assume full schema
      return DEFAULT_CAPABILITIES;
    }

    const colSet = new Set(
      rows
        .map((r) => (typeof r?.name === 'string' ? r.name.trim().toLowerCase() : ''))
        .filter(Boolean)
    );

    const caps: AnimeModerationSchemaCapabilities = {
      hasSubmissionStatus: colSet.has('submissionstatus'),
      hasApprovalStatus: colSet.has('approval_status'),
      hasIsPublished: colSet.has('is_published'),
    };
    schemaCapabilitiesCache.set(db, caps);
    return caps;
  } catch {
    return DEFAULT_CAPABILITIES;
  }
}

function colRef(col: string, alias?: string): string {
  return alias ? `${alias}.${col}` : col;
}

/**
 * Builds the strict SQL WHERE predicate for PUBLIC live catalog queries.
 * - Requires `is_published = 1` (or `true`) when the column exists.
 * - Excludes any row where `status`, `submissionStatus`, or `approval_status`
 *   is `'pending'` or `'rejected'` (case-insensitive).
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
  const statusCol = colRef('status', alias);
  parts.push(`LOWER(COALESCE(${statusCol}, '')) NOT IN ('pending', 'rejected')`);

  if (caps.hasSubmissionStatus) {
    const subCol = colRef('submissionStatus', alias);
    parts.push(`LOWER(COALESCE(${subCol}, 'approved')) NOT IN ('pending', 'rejected')`);
  }
  if (caps.hasApprovalStatus) {
    const appCol = colRef('approval_status', alias);
    parts.push(`LOWER(COALESCE(${appCol}, 'approved')) NOT IN ('pending', 'rejected')`);
  }
  return parts.join(' AND ');
}

/**
 * Builds the strict SQL WHERE predicate for the Admin **Anime Catalog** tab.
 * - Excludes ALL `pending` and `rejected` entries so pending submissions NEVER
 *   appear inside `Anime Catalog` or inflate `ACTIVE ENTRIES`.
 * - Allows approved catalog entries (both published and admin-hidden `is_published = 0`)
 *   to remain manageable inside the Catalog Matrix.
 */
export function buildAdminCatalogSqlClause(
  caps: AnimeModerationSchemaCapabilities = DEFAULT_CAPABILITIES,
  alias?: string
): string {
  const parts: string[] = [];
  const statusCol = colRef('status', alias);
  parts.push(`LOWER(COALESCE(${statusCol}, '')) NOT IN ('pending', 'rejected')`);

  if (caps.hasSubmissionStatus) {
    const subCol = colRef('submissionStatus', alias);
    parts.push(`LOWER(COALESCE(${subCol}, 'approved')) NOT IN ('pending', 'rejected')`);
  }
  if (caps.hasApprovalStatus) {
    const appCol = colRef('approval_status', alias);
    parts.push(`LOWER(COALESCE(${appCol}, 'approved')) NOT IN ('pending', 'rejected')`);
  }
  return parts.join(' AND ');
}

/**
 * Builds the strict SQL WHERE predicate for the Admin **Pending Reviews** queue.
 * - Matches entries explicitly marked `pending` in `status`, `submissionStatus`, or `approval_status`.
 * - Explicitly excludes `rejected` rows so rejected entries never linger in Pending Reviews.
 * - Mutually exclusive with `buildAdminCatalogSqlClause` and `buildPublicLiveSqlClause`.
 */
export function buildPendingModerationSqlClause(
  caps: AnimeModerationSchemaCapabilities = DEFAULT_CAPABILITIES,
  alias?: string
): string {
  const pendingChecks: string[] = [`LOWER(COALESCE(${colRef('status', alias)}, '')) = 'pending'`];
  const notRejectedChecks: string[] = [`LOWER(COALESCE(${colRef('status', alias)}, '')) != 'rejected'`];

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

  return `(${pendingChecks.join(' OR ')}) AND ${notRejectedChecks.join(' AND ')}`;
}

/**
 * Default full-schema SQL clauses (for full D1 schemas with all moderation columns).
 */
export const BASE_PUBLISHED_CLAUSE = buildPublicLiveSqlClause(DEFAULT_CAPABILITIES);
export const BASE_ADMIN_CATALOG_CLAUSE = buildAdminCatalogSqlClause(DEFAULT_CAPABILITIES);
export const BASE_PENDING_CLAUSE = buildPendingModerationSqlClause(DEFAULT_CAPABILITIES);

function normalizeModerationToken(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export interface ModerationRecordLike {
  status?: unknown;
  airing_status?: unknown;
  submissionStatus?: unknown;
  submission_status?: unknown;
  approval_status?: unknown;
  is_published?: unknown;
}

/**
 * Returns true if the record is rejected in any moderation field.
 */
export function isRejectedModerationRecord(row: ModerationRecordLike | null | undefined): boolean {
  if (!row || typeof row !== 'object') return false;
  return (
    normalizeModerationToken(row.status) === 'rejected' ||
    normalizeModerationToken(row.submissionStatus) === 'rejected' ||
    normalizeModerationToken(row.submission_status) === 'rejected' ||
    normalizeModerationToken(row.approval_status) === 'rejected'
  );
}

/**
 * Returns true if the record is pending moderation (and not rejected).
 */
export function isPendingModerationRecord(row: ModerationRecordLike | null | undefined): boolean {
  if (!row || typeof row !== 'object') return false;
  if (isRejectedModerationRecord(row)) return false;
  return (
    normalizeModerationToken(row.status) === 'pending' ||
    normalizeModerationToken(row.submissionStatus) === 'pending' ||
    normalizeModerationToken(row.submission_status) === 'pending' ||
    normalizeModerationToken(row.approval_status) === 'pending'
  );
}

/**
 * Returns true if the record belongs in the Admin Anime Catalog (not pending, not rejected).
 */
export function isApprovedCatalogRecord(row: ModerationRecordLike | null | undefined): boolean {
  if (!row || typeof row !== 'object') return false;
  return !isPendingModerationRecord(row) && !isRejectedModerationRecord(row);
}

/**
 * Returns true ONLY if the record is both approved AND published live in D1.
 * Used for both public visibility checks and the Admin `• Live D1` badge.
 */
export function isPublicLiveRecord(row: ModerationRecordLike | null | undefined): boolean {
  if (!isApprovedCatalogRecord(row)) return false;
  const pub = row?.is_published;
  if (pub === 0 || pub === false || pub === '0' || pub === 'false') {
    return false;
  }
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
