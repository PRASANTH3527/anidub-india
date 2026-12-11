/**
 * Pure domain helpers, strict query-parameter validation, parameterized SQL
 * builders, and row normalizers for Admin → Personal Tracker Insights
 * (`GET /api/admin/personal-tracker-top`).
 *
 * PRIVACY CONTRACT:
 * Never returns `user_id`, usernames, emails, or `personal_notes`.
 * Only strictly aggregated counts and public anime metadata are exposed.
 */

import type { PersonalMediaType } from './personalAnimeTracker';

export type PersonalTrackerLimitOption = '10' | '20' | '50' | '100' | 'all';
export type PersonalTrackerLanguageFilter = 'all' | 'Japanese Sub' | 'English Dub' | 'Other';
export type PersonalTrackerRangeFilter = 'all' | '7d' | '30d';

export const PERSONAL_TRACKER_LIMIT_OPTIONS: readonly PersonalTrackerLimitOption[] = [
  '10',
  '20',
  '50',
  '100',
  'all',
] as const;

export const PERSONAL_TRACKER_LANGUAGE_FILTERS: readonly PersonalTrackerLanguageFilter[] = [
  'all',
  'Japanese Sub',
  'English Dub',
  'Other',
] as const;

export const PERSONAL_TRACKER_RANGE_FILTERS: readonly PersonalTrackerRangeFilter[] = [
  'all',
  '30d',
  '7d',
] as const;

export const MAX_ALL_INSIGHTS_LIMIT = 500;
export const MAX_INSIGHTS_OFFSET = 5000;
export const MAX_INSIGHTS_SEARCH_LEN = 100;

export interface ParsedPersonalTrackerInsightsParams {
  limitKey: PersonalTrackerLimitOption;
  limit: number;
  offset: number;
  language: PersonalTrackerLanguageFilter;
  range: PersonalTrackerRangeFilter;
  search: string;
}

export interface PersonalTrackerInsightsSummary {
  total_entries: number;
  unique_titles: number;
  active_tracker_users: number;
}

export interface PersonalTrackerTopItem {
  rank: number;
  normalized_title: string;
  title: string;
  poster_url: string;
  media_type: PersonalMediaType;
  unique_users: number;
  total_saves: number;
  japanese_sub_count: number;
  english_dub_count: number;
  other_lang_count: number;
  watching_count: number;
  completed_count: number;
  plan_to_watch_count: number;
  avg_personal_rating: number | null;
  rated_count: number;
  in_main_catalog: boolean;
  latest_updated_at: string | null;
}

export interface PersonalTrackerInsightsResponse {
  success: boolean;
  tableReady: boolean;
  summary: PersonalTrackerInsightsSummary;
  items: PersonalTrackerTopItem[];
  pagination: {
    limitKey: PersonalTrackerLimitOption;
    limit: number;
    offset: number;
    returned: number;
    has_more: boolean;
    next_offset: number | null;
  };
  filters: {
    language: PersonalTrackerLanguageFilter;
    range: PersonalTrackerRangeFilter;
    search: string;
  };
}

/**
 * Validates and normalizes incoming query parameters for `/api/admin/personal-tracker-top`.
 */
export function parsePersonalTrackerInsightsParams(
  searchParams: URLSearchParams
): ParsedPersonalTrackerInsightsParams {
  const rawLimit = (searchParams.get('limit') || '10').trim().toLowerCase();
  let limitKey: PersonalTrackerLimitOption = '10';
  let limit = 10;

  if (rawLimit === 'all') {
    limitKey = 'all';
    limit = MAX_ALL_INSIGHTS_LIMIT;
  } else if (rawLimit === '20') {
    limitKey = '20';
    limit = 20;
  } else if (rawLimit === '50') {
    limitKey = '50';
    limit = 50;
  } else if (rawLimit === '100') {
    limitKey = '100';
    limit = 100;
  } else if (rawLimit === '10') {
    limitKey = '10';
    limit = 10;
  } else {
    const parsedNum = Math.floor(Number(rawLimit));
    if (Number.isFinite(parsedNum) && parsedNum >= 1) {
      limit = Math.min(MAX_ALL_INSIGHTS_LIMIT, parsedNum);
      limitKey =
        limit === 10
          ? '10'
          : limit === 20
            ? '20'
            : limit === 50
              ? '50'
              : limit === 100
                ? '100'
                : 'all';
    }
  }

  const rawOffset = Math.floor(Number(searchParams.get('offset') || 0));
  const offset =
    Number.isFinite(rawOffset) && rawOffset > 0 ? Math.min(MAX_INSIGHTS_OFFSET, rawOffset) : 0;

  const rawLang = (searchParams.get('language') || 'all').trim().toLowerCase();
  let language: PersonalTrackerLanguageFilter = 'all';
  if (rawLang === 'japanese sub') language = 'Japanese Sub';
  else if (rawLang === 'english dub') language = 'English Dub';
  else if (rawLang === 'other') language = 'Other';

  const rawRange = (searchParams.get('range') || 'all').trim().toLowerCase();
  let range: PersonalTrackerRangeFilter = 'all';
  if (rawRange === '7d') range = '7d';
  else if (rawRange === '30d') range = '30d';

  const search = (searchParams.get('search') || '').trim().slice(0, MAX_INSIGHTS_SEARCH_LEN);

  return {
    limitKey,
    limit,
    offset,
    language,
    range,
    search,
  };
}

/**
 * Escapes `%`, `_`, and `\` for safe parameterized SQLite `LIKE ... ESCAPE '\'` matching.
 */
export function escapeSqlLikePattern(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

/**
 * Computes an ISO-8601 UTC cutoff timestamp for `7d` or `30d` range filtering.
 */
export function computeRangeCutoffIso(
  range: PersonalTrackerRangeFilter,
  nowMs: number = Date.now()
): string | null {
  if (range === '7d') {
    return new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();
  }
  if (range === '30d') {
    return new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString();
  }
  return null;
}

/**
 * Sanitizes a poster URL for the admin insights payload:
 * strictly allows non-empty HTTP/HTTPS URLs only (rejects `javascript:`, `data:`, etc.).
 */
export function pickSafeHttpPosterUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.slice(0, 1000);
  }
  return '';
}

const LATEST_TITLE_DELIMITER = '|||';

/**
 * Builds the parameterized SQLite/D1 query that aggregates `user_personal_anime`
 * by normalized title (`LOWER(TRIM(title))`) without ever touching `personal_notes`
 * or returning `user_id`.
 *
 * Fetches `limit + 1` rows so `has_more` is determined without an extra full-table count scan.
 */
export function buildPersonalTrackerTopSql(
  params: ParsedPersonalTrackerInsightsParams,
  nowMs: number = Date.now()
): { sql: string; binds: (string | number)[] } {
  const whereClauses: string[] = ["TRIM(COALESCE(title, '')) != ''"];
  const binds: (string | number)[] = [];

  if (params.language !== 'all') {
    if (params.language === 'Other') {
      whereClauses.push(
        "LOWER(TRIM(COALESCE(watch_language, ''))) NOT IN ('japanese sub', 'english dub')"
      );
    } else {
      whereClauses.push("LOWER(TRIM(COALESCE(watch_language, ''))) = ?");
      binds.push(params.language.toLowerCase());
    }
  }

  const cutoffIso = computeRangeCutoffIso(params.range, nowMs);
  if (cutoffIso) {
    whereClauses.push("COALESCE(NULLIF(TRIM(created_at), ''), updated_at, '') >= ?");
    binds.push(cutoffIso);
  }

  if (params.search) {
    whereClauses.push("LOWER(title) LIKE ? ESCAPE '\\'");
    binds.push(`%${escapeSqlLikePattern(params.search.toLowerCase())}%`);
  }

  const sql = `
    SELECT
      LOWER(TRIM(title)) AS normalized_title,
      MAX(COALESCE(updated_at, created_at, '') || '${LATEST_TITLE_DELIMITER}' || TRIM(title)) AS latest_title_packed,
      MAX(CASE
        WHEN LOWER(TRIM(COALESCE(poster_url, ''))) LIKE 'https://%'
          OR LOWER(TRIM(COALESCE(poster_url, ''))) LIKE 'http://%'
        THEN TRIM(poster_url)
        ELSE ''
      END) AS poster_url,
      SUM(CASE WHEN LOWER(TRIM(COALESCE(media_type, ''))) = 'movie' THEN 1 ELSE 0 END) AS mt_movie_count,
      SUM(CASE WHEN LOWER(TRIM(COALESCE(media_type, ''))) = 'ova' THEN 1 ELSE 0 END) AS mt_ova_count,
      SUM(CASE WHEN LOWER(TRIM(COALESCE(media_type, ''))) IN ('special', 'ona', 'tv special') THEN 1 ELSE 0 END) AS mt_special_count,
      SUM(CASE WHEN LOWER(TRIM(COALESCE(media_type, ''))) NOT IN ('movie', 'ova', 'special', 'ona', 'tv special') THEN 1 ELSE 0 END) AS mt_tv_count,
      COUNT(DISTINCT user_id) AS unique_users,
      COUNT(*) AS total_saves,
      SUM(CASE WHEN LOWER(TRIM(COALESCE(watch_language, ''))) = 'japanese sub' THEN 1 ELSE 0 END) AS japanese_sub_count,
      SUM(CASE WHEN LOWER(TRIM(COALESCE(watch_language, ''))) = 'english dub' THEN 1 ELSE 0 END) AS english_dub_count,
      SUM(CASE WHEN LOWER(TRIM(COALESCE(watch_language, ''))) NOT IN ('japanese sub', 'english dub') THEN 1 ELSE 0 END) AS other_lang_count,
      SUM(CASE WHEN LOWER(TRIM(COALESCE(status, ''))) = 'watching' THEN 1 ELSE 0 END) AS watching_count,
      SUM(CASE WHEN LOWER(TRIM(COALESCE(status, ''))) = 'completed' THEN 1 ELSE 0 END) AS completed_count,
      SUM(CASE WHEN LOWER(TRIM(COALESCE(status, ''))) = 'plan to watch' THEN 1 ELSE 0 END) AS plan_to_watch_count,
      ROUND(AVG(CASE WHEN personal_rating IS NOT NULL AND personal_rating >= 1 AND personal_rating <= 10 THEN personal_rating END), 1) AS avg_personal_rating,
      SUM(CASE WHEN personal_rating IS NOT NULL AND personal_rating >= 1 AND personal_rating <= 10 THEN 1 ELSE 0 END) AS rated_count,
      MAX(COALESCE(updated_at, created_at, '')) AS latest_updated_at
    FROM user_personal_anime
    WHERE ${whereClauses.join(' AND ')}
    GROUP BY LOWER(TRIM(title))
    ORDER BY unique_users DESC, latest_updated_at DESC, normalized_title ASC
    LIMIT ? OFFSET ?
  `.trim();

  binds.push(params.limit + 1, params.offset);
  return { sql, binds };
}

export const PERSONAL_TRACKER_SUMMARY_SQL = `
  SELECT
    COUNT(*) AS total_entries,
    COUNT(DISTINCT LOWER(TRIM(title))) AS unique_titles,
    COUNT(DISTINCT user_id) AS active_tracker_users
  FROM user_personal_anime
  WHERE TRIM(COALESCE(title, '')) != ''
`.trim();

/**
 * Unpacks the latest non-empty display title from `updated_at || '|||' || title`.
 */
export function unpackLatestTitle(packed: unknown, fallbackNormalized: string): string {
  if (typeof packed === 'string' && packed.length > 0) {
    const idx = packed.indexOf(LATEST_TITLE_DELIMITER);
    const extracted = idx >= 0 ? packed.slice(idx + LATEST_TITLE_DELIMITER.length).trim() : packed.trim();
    if (extracted) return extracted;
  }
  return fallbackNormalized;
}

/**
 * Picks the most common media type from aggregated per-type counts.
 */
export function pickDominantMediaType(counts: {
  tv: number;
  movie: number;
  ova: number;
  special: number;
}): PersonalMediaType {
  const candidates: Array<{ type: PersonalMediaType; count: number }> = [
    { type: 'TV Series', count: counts.tv },
    { type: 'Movie', count: counts.movie },
    { type: 'OVA', count: counts.ova },
    { type: 'Special', count: counts.special },
  ];
  candidates.sort((a, b) => b.count - a.count);
  return candidates[0].type;
}

/**
 * Converts a grouped D1 row into a strict, privacy-safe `PersonalTrackerTopItem`.
 */
export function normalizePersonalTrackerTopRow(
  raw: Record<string, unknown>,
  rank: number,
  catalogTitleSet: Set<string>
): PersonalTrackerTopItem {
  const normalizedTitle = String(raw.normalized_title || '').trim().toLowerCase();
  const title =
    typeof raw.title === 'string' && raw.title.trim()
      ? raw.title.trim()
      : unpackLatestTitle(raw.latest_title_packed, normalizedTitle);

  const mediaType = pickDominantMediaType({
    tv: Number(raw.mt_tv_count || 0),
    movie: Number(raw.mt_movie_count || 0),
    ova: Number(raw.mt_ova_count || 0),
    special: Number(raw.mt_special_count || 0),
  });

  const ratedCount = Math.max(0, Math.floor(Number(raw.rated_count || 0)));
  const rawAvg = raw.avg_personal_rating;
  const parsedAvg =
    ratedCount > 0 && rawAvg !== null && rawAvg !== undefined && rawAvg !== ''
      ? Number(rawAvg)
      : NaN;
  const avgPersonalRating =
    Number.isFinite(parsedAvg) && parsedAvg >= 1 && parsedAvg <= 10
      ? Math.round(parsedAvg * 10) / 10
      : null;

  const latestUpdated =
    typeof raw.latest_updated_at === 'string' && raw.latest_updated_at.trim()
      ? raw.latest_updated_at.trim()
      : null;

  return {
    rank,
    normalized_title: normalizedTitle,
    title,
    poster_url: pickSafeHttpPosterUrl(raw.poster_url),
    media_type: mediaType,
    unique_users: Math.max(0, Math.floor(Number(raw.unique_users || 0))),
    total_saves: Math.max(0, Math.floor(Number(raw.total_saves || 0))),
    japanese_sub_count: Math.max(0, Math.floor(Number(raw.japanese_sub_count || 0))),
    english_dub_count: Math.max(0, Math.floor(Number(raw.english_dub_count || 0))),
    other_lang_count: Math.max(0, Math.floor(Number(raw.other_lang_count || 0))),
    watching_count: Math.max(0, Math.floor(Number(raw.watching_count || 0))),
    completed_count: Math.max(0, Math.floor(Number(raw.completed_count || 0))),
    plan_to_watch_count: Math.max(0, Math.floor(Number(raw.plan_to_watch_count || 0))),
    avg_personal_rating: avgPersonalRating,
    rated_count: ratedCount,
    in_main_catalog: catalogTitleSet.has(normalizedTitle),
    latest_updated_at: latestUpdated,
  };
}
