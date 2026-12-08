/**
 * IMDb Telemetry & Scoring Health Engine — Pure Logic & Mainstream Rating Resolver.
 *
 * Strictly uses mainstream TV/Movie sources ONLY:
 *   1. IMDb via OMDb API (env.OMDB_API_KEY, optionally enriched with TMDB external_ids)
 *   2. TMDB API fallback (env.TMDB_API_KEY)
 *   3. TVMaze zero-key backup (TV series only)
 *
 * Zero Jikan / MyAnimeList / AniList calls or references.
 */

import { redactSensitiveTokens } from './adminLegacyRestore';

export type DiagnosticsScope = 'missing' | 'outdated' | 'all';
export type ProbeSource = 'IMDb' | 'TMDB' | 'TVMaze';
export type ProbeItemStatus = 'match' | 'mismatch' | 'missing_local' | 'not_found' | 'error';

export interface CorruptRecordItem {
  id: number;
  title: string;
  reasons: string[];
  rating: unknown;
}

export interface DiagnosticsSourcesStatus {
  hasOmdbKey: boolean;
  hasTmdbKey: boolean;
  tvMazeReady: boolean;
}

export interface DiagnosticsHealthReport {
  d1LatencyMs: number;
  totalLiveTitles: number;
  validSchemaCount: number;
  titleSchemaCoveragePct: number;
  corruptRecordsCount: number;
  corruptRecords: CorruptRecordItem[];
  scopeCounts: {
    missing: number;
    outdated: number;
    all: number;
  };
  sources: DiagnosticsSourcesStatus;
  checkedAt: string;
}

export interface DiagnosticsProbeItem {
  id: number;
  title: string;
  slug?: string | null;
  coverImage?: string | null;
  year?: number | null;
  type?: string | null;
  currentRating: number | null;
  liveRating: number | null;
  diff: number | null;
  source: ProbeSource | null;
  matchedTitle: string | null;
  imdbId?: string | null;
  externalUrl?: string | null;
  status: ProbeItemStatus;
  errorMessage?: string;
}

export interface DiagnosticsProbeEnv {
  OMDB_API_KEY?: string;
  TMDB_API_KEY?: string;
}

export interface DiagnosticsProbeOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  throttleMs?: number;
}

export const PLACEHOLDER_RATINGS = new Set([7.8]);
export const OUTDATED_VERIFICATION_DAYS = 30;
export const MAX_PROBE_BATCH_SIZE = 10;
export const DEFAULT_EXTERNAL_TIMEOUT_MS = 6000;
export const DEFAULT_PROBE_THROTTLE_MS = 280;

const ALWAYS_JSON_FIELDS = ['streaming_partners', 'streamingPartners', 'seasons'] as const;
const OPTIONAL_JSON_FIELDS = ['platforms', 'genres', 'languages', 'dub_languages'] as const;

/**
 * Validates a rating for D1 sync: strictly finite between 1.0 and 10.0, rounded to 1 decimal place.
 */
export function sanitizeSyncRating(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1.0 || num > 10.0) return null;
  return Math.round(num * 10) / 10;
}

/**
 * Validates a live rating returned from IMDb/OMDb, TMDB, or TVMaze (0.1 to 10.0, 1 decimal).
 */
export function sanitizeExternalRating(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.toUpperCase() === 'N/A') return null;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0 || num > 10) return null;
  return Math.round(num * 10) / 10;
}

/**
 * Ensures external links rendered in the UI are strictly safe https:// URLs.
 */
export function isSafeHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Checks if a stored JSON column contains malformed JSON syntax.
 */
export function detectMalformedJsonFields(row: Record<string, unknown>): string[] {
  const broken: string[] = [];

  for (const field of ALWAYS_JSON_FIELDS) {
    const val = row[field];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!trimmed) continue;
      try {
        JSON.parse(trimmed);
      } catch {
        broken.push(field);
      }
    }
  }

  for (const field of OPTIONAL_JSON_FIELDS) {
    const val = row[field];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        try {
          JSON.parse(trimmed);
        } catch {
          broken.push(field);
        }
      }
    }
  }

  return broken;
}

function hasNonEmptyLanguageOrPlatform(row: Record<string, unknown>): boolean {
  const stringOrArrayFields = [
    row.languages,
    row.dub_languages,
    row.platform,
    row.platforms,
    row.streaming_partners,
    row.streamingPartners,
  ];

  for (const val of stringOrArrayFields) {
    if (Array.isArray(val) && val.length > 0) return true;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!trimmed || trimmed === '[]' || trimmed === '{}' || trimmed.toLowerCase() === 'null') {
        continue;
      }
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed) && parsed.length > 0) return true;
        } catch {
          // Malformed JSON does not count as valid metadata
        }
        continue;
      }
      return true;
    }
  }

  return false;
}

/**
 * Returns true if the anime row has a missing/empty/zero rating.
 */
export function isMissingRatingRow(row: Record<string, unknown>): boolean {
  const raw = row.rating;
  if (raw === null || raw === undefined) return true;
  if (typeof raw === 'string' && raw.trim() === '') return true;
  const num = Number(raw);
  return !Number.isFinite(num) || num <= 0;
}

/**
 * Returns true if the anime row has an outdated rating:
 * - Default placeholder rating (e.g. 7.8)
 * - Or not verified in > 30 days (based on `last_verified_at` / `updated_at`)
 * - Or missing rating altogether
 */
export function isOutdatedRatingRow(row: Record<string, unknown>, nowMs = Date.now()): boolean {
  if (isMissingRatingRow(row)) return true;

  const num = Number(row.rating);
  const rounded = Math.round(num * 10) / 10;
  if (PLACEHOLDER_RATINGS.has(rounded)) return true;

  const rawVerified = row.last_verified_at ?? row.verified_at ?? row.updated_at;
  if (!rawVerified || typeof rawVerified !== 'string' || !rawVerified.trim()) {
    return true;
  }

  const parsedMs = Date.parse(rawVerified);
  if (!Number.isFinite(parsedMs)) return true;

  const ageMs = nowMs - parsedMs;
  return ageMs > OUTDATED_VERIFICATION_DAYS * 24 * 60 * 60 * 1000;
}

/**
 * Scans approved/live D1 `anime` rows and computes real schema coverage,
 * corrupt record diagnostics, and scope counts.
 */
export function analyzeD1HealthRows(
  rows: Array<Record<string, unknown>>,
  nowMs = Date.now()
): Omit<DiagnosticsHealthReport, 'd1LatencyMs' | 'sources' | 'checkedAt'> {
  const totalLiveTitles = rows.length;
  let validSchemaCount = 0;
  let missingCount = 0;
  let outdatedCount = 0;
  const allCorrupt: CorruptRecordItem[] = [];

  for (const row of rows) {
    const id = Number(row.id) || 0;
    const titleStr = typeof row.title === 'string' ? row.title.trim() : '';
    const typeStr = typeof row.type === 'string' ? row.type.trim() : '';
    const statusStr = typeof (row.status ?? row.airing_status) === 'string'
      ? String(row.status ?? row.airing_status).trim()
      : '';

    const rawRating = row.rating;
    const hasRawRating =
      rawRating !== null && rawRating !== undefined && String(rawRating).trim() !== '';
    const ratingNum = hasRawRating ? Number(rawRating) : NaN;
    const hasValidRating = hasRawRating && Number.isFinite(ratingNum) && ratingNum > 0 && ratingNum <= 10;

    // Corrupt record checks
    const corruptReasons: string[] = [];
    if (!titleStr) {
      corruptReasons.push('Missing title');
    }
    if (hasRawRating && (!Number.isFinite(ratingNum) || ratingNum < 0 || ratingNum > 10)) {
      corruptReasons.push(`Invalid rating (${String(rawRating)})`);
    }
    const malformedJsonFields = detectMalformedJsonFields(row);
    for (const field of malformedJsonFields) {
      corruptReasons.push(`Malformed JSON in ${field}`);
    }

    if (corruptReasons.length > 0) {
      allCorrupt.push({
        id,
        title: titleStr || `Untitled #${id}`,
        reasons: corruptReasons,
        rating: rawRating ?? null,
      });
    }

    // Title schema coverage: valid title + rating + type + status + at least 1 language/platform
    const hasLangOrPlatform = hasNonEmptyLanguageOrPlatform(row);
    if (
      titleStr &&
      hasValidRating &&
      typeStr &&
      statusStr &&
      hasLangOrPlatform &&
      malformedJsonFields.length === 0
    ) {
      validSchemaCount += 1;
    }

    if (isMissingRatingRow(row)) {
      missingCount += 1;
    }
    if (isOutdatedRatingRow(row, nowMs)) {
      outdatedCount += 1;
    }
  }

  const titleSchemaCoveragePct =
    totalLiveTitles > 0 ? Math.round((validSchemaCount / totalLiveTitles) * 100) : 100;

  return {
    totalLiveTitles,
    validSchemaCount,
    titleSchemaCoveragePct,
    corruptRecordsCount: allCorrupt.length,
    corruptRecords: allCorrupt.slice(0, 50),
    scopeCounts: {
      missing: missingCount,
      outdated: outdatedCount,
      all: totalLiveTitles,
    },
  };
}

/**
 * Selects a bounded slice of live anime rows matching the requested scope, search, offset, and batchSize.
 */
export function selectProbeCandidates(
  rows: Array<Record<string, unknown>>,
  params: {
    scope: DiagnosticsScope;
    search?: string;
    batchSize: number;
    offset?: number;
    nowMs?: number;
  }
): {
  candidates: Array<Record<string, unknown>>;
  totalMatching: number;
  hasMore: boolean;
} {
  const safeBatch = Math.min(MAX_PROBE_BATCH_SIZE, Math.max(1, Math.floor(params.batchSize || 8)));
  const safeOffset = Math.max(0, Math.floor(params.offset || 0));
  const searchLower = (params.search || '').trim().toLowerCase();
  const nowMs = params.nowMs ?? Date.now();

  const matching = rows.filter((row) => {
    const title = String(row.title || '').trim();
    if (!title) return false;
    if (searchLower && !title.toLowerCase().includes(searchLower)) {
      return false;
    }
    if (params.scope === 'missing') {
      return isMissingRatingRow(row);
    }
    if (params.scope === 'outdated') {
      return isOutdatedRatingRow(row, nowMs);
    }
    return true;
  });

  const candidates = matching.slice(safeOffset, safeOffset + safeBatch);
  return {
    candidates,
    totalMatching: matching.length,
    hasMore: safeOffset + candidates.length < matching.length,
  };
}

/**
 * Computes diff and status for a single probed anime item.
 */
export function evaluateProbeItemStatus(
  currentRating: number | null,
  liveRating: number | null
): { diff: number | null; status: ProbeItemStatus } {
  if (liveRating === null) {
    return { diff: null, status: 'not_found' };
  }
  if (currentRating === null) {
    return { diff: null, status: 'missing_local' };
  }
  const diff = Math.round((liveRating - currentRating) * 10) / 10;
  return {
    diff,
    status: Math.abs(diff) < 0.05 ? 'match' : 'mismatch',
  };
}

function normalizeTitleForComparison(title: string): string {
  return title
    .toLowerCase()
    .replace(/\b(season\s*\d+|part\s*\d+|cour\s*\d+|s\d+|ova|ona|dub|sub)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function stripSeasonSuffixForSearch(title: string): string {
  const cleaned = title
    .replace(/\s*[:\-–—]?\s*\b(?:season\s*\d+|part\s*\d+|cour\s*\d+|the\s+final\s+season)\b.*$/i, '')
    .replace(/\s*\((?:tv|movie|dub|hindi|tamil|telugu|\d{4})\)\s*$/i, '')
    .trim();
  return cleaned.length >= 2 ? cleaned : title.trim();
}

function resolveTypeHint(rawType: unknown): 'movie' | 'series' {
  const s = String(rawType || '').trim().toLowerCase();
  return s.includes('movie') || s.includes('film') ? 'movie' : 'series';
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<{ ok: boolean; status: number; data: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

interface TmdbCandidate {
  id: number;
  mediaType: 'tv' | 'movie';
  title: string;
  voteAverage: number | null;
  imdbId: string | null;
}

function pickBestTmdbCandidate(
  rawResults: unknown,
  targetTitle: string,
  preferredMedia: 'tv' | 'movie'
): Omit<TmdbCandidate, 'imdbId'> | null {
  if (!Array.isArray(rawResults) || rawResults.length === 0) return null;

  const normTarget = normalizeTitleForComparison(targetTitle);
  let best: Omit<TmdbCandidate, 'imdbId'> | null = null;
  let bestScore = -1;

  for (const item of rawResults) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, any>;
    const id = Number(rec.id);
    if (!Number.isInteger(id) || id <= 0) continue;

    const mediaType: 'tv' | 'movie' =
      rec.media_type === 'movie'
        ? 'movie'
        : rec.media_type === 'tv'
          ? 'tv'
          : preferredMedia;

    if (rec.media_type && rec.media_type !== 'tv' && rec.media_type !== 'movie') {
      continue;
    }

    const title = String(rec.name || rec.title || rec.original_name || rec.original_title || '').trim();
    if (!title) continue;

    const voteAverage = sanitizeExternalRating(rec.vote_average);
    const voteCount = Number(rec.vote_count) || 0;
    const genreIds = Array.isArray(rec.genre_ids) ? rec.genre_ids : [];
    const isAnimation = genreIds.includes(16);

    const normCandidate = normalizeTitleForComparison(title);
    const normOriginal = normalizeTitleForComparison(
      String(rec.original_name || rec.original_title || '')
    );

    let score = 0;
    if (normCandidate === normTarget || normOriginal === normTarget) score += 100;
    else if (normCandidate.includes(normTarget) || normTarget.includes(normCandidate)) score += 50;
    if (isAnimation) score += 25;
    if (mediaType === preferredMedia) score += 10;
    if (voteAverage !== null) score += 15;
    score += Math.min(20, Math.log10(voteCount + 1) * 5);

    if (score > bestScore) {
      bestScore = score;
      best = { id, mediaType, title, voteAverage };
    }
  }

  return best;
}

async function lookupTmdbCandidate(
  queryTitle: string,
  typeHint: 'movie' | 'series',
  tmdbKey: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  fetchExternalImdbId: boolean
): Promise<TmdbCandidate | null> {
  const preferredMedia: 'tv' | 'movie' = typeHint === 'movie' ? 'movie' : 'tv';
  const primaryEndpoint = preferredMedia === 'movie' ? 'search/movie' : 'search/tv';

  const primaryUrl = `https://api.themoviedb.org/3/${primaryEndpoint}?api_key=${encodeURIComponent(tmdbKey)}&query=${encodeURIComponent(queryTitle)}&include_adult=false`;
  let picked: Omit<TmdbCandidate, 'imdbId'> | null = null;

  const primaryRes = await fetchJsonWithTimeout(primaryUrl, timeoutMs, fetchImpl);
  if (primaryRes.ok && primaryRes.data?.results) {
    picked = pickBestTmdbCandidate(primaryRes.data.results, queryTitle, preferredMedia);
  }

  if (!picked) {
    const multiUrl = `https://api.themoviedb.org/3/search/multi?api_key=${encodeURIComponent(tmdbKey)}&query=${encodeURIComponent(queryTitle)}&include_adult=false`;
    const multiRes = await fetchJsonWithTimeout(multiUrl, timeoutMs, fetchImpl);
    if (multiRes.ok && multiRes.data?.results) {
      picked = pickBestTmdbCandidate(multiRes.data.results, queryTitle, preferredMedia);
    }
  }

  if (!picked) return null;

  let imdbId: string | null = null;
  if (fetchExternalImdbId) {
    try {
      const extUrl = `https://api.themoviedb.org/3/${picked.mediaType}/${picked.id}/external_ids?api_key=${encodeURIComponent(tmdbKey)}`;
      const extRes = await fetchJsonWithTimeout(extUrl, timeoutMs, fetchImpl);
      if (extRes.ok && typeof extRes.data?.imdb_id === 'string' && /^tt\d{5,}$/i.test(extRes.data.imdb_id.trim())) {
        imdbId = extRes.data.imdb_id.trim();
      }
    } catch {
      // Non-fatal: still have TMDB candidate
    }
  }

  return { ...picked, imdbId };
}

/**
 * Resolves a live rating for a single anime record using ONLY mainstream sources:
 *   1. IMDb via OMDb (optionally using TMDB external_ids to get exact tt... ID)
 *   2. TMDB Fallback (vote_average)
 *   3. TVMaze Zero-Key Backup (TV series only)
 *
 * Strictly enforces a 6-second AbortController timeout per external fetch and
 * never throws—always returns a structured DiagnosticsProbeItem.
 */
export async function resolveLiveRatingForAnime(
  row: Record<string, unknown>,
  env: DiagnosticsProbeEnv,
  options: DiagnosticsProbeOptions = {}
): Promise<DiagnosticsProbeItem> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_EXTERNAL_TIMEOUT_MS;

  const id = Number(row.id) || 0;
  const title = String(row.title || '').trim();
  const slug = row.slug ? String(row.slug) : null;
  const coverImage = row.cover_image ? String(row.cover_image) : null;
  const year = row.year ? Number(row.year) : null;
  const type = row.type ? String(row.type) : null;
  const currentRating = sanitizeExternalRating(row.rating);

  const typeHint = resolveTypeHint(type);
  const searchTitle = stripSeasonSuffixForSearch(title);
  const omdbKey = String(env.OMDB_API_KEY || '').trim();
  const tmdbKey = String(env.TMDB_API_KEY || '').trim();

  const existingImdbCandidate = String(row.imdb_id || row.imdbId || row.external_id || '').trim();
  let resolvedImdbId: string | null = /^tt\d{5,}$/i.test(existingImdbCandidate)
    ? existingImdbCandidate
    : null;

  let tmdbCandidate: TmdbCandidate | null = null;
  let lastError: string | undefined;

  // -------------------------------------------------------------------------
  // 1. IMDb via OMDb (optionally resolving exact tt... IMDb ID via TMDB first)
  // -------------------------------------------------------------------------
  if (omdbKey && title) {
    try {
      if (!resolvedImdbId && tmdbKey) {
        try {
          tmdbCandidate = await lookupTmdbCandidate(
            searchTitle,
            typeHint,
            tmdbKey,
            timeoutMs,
            fetchImpl,
            true
          );
          if (tmdbCandidate?.imdbId) {
            resolvedImdbId = tmdbCandidate.imdbId;
          }
        } catch (tmdbErr) {
          lastError = redactSensitiveTokens(
            tmdbErr instanceof Error ? tmdbErr.message : String(tmdbErr)
          );
        }
      }

      const queryOmdb = async (params: URLSearchParams) => {
        const res = await fetchJsonWithTimeout(
          `https://www.omdbapi.com/?${params.toString()}`,
          timeoutMs,
          fetchImpl
        );
        if (!res.ok || !res.data || res.data.Response !== 'True') {
          return null;
        }
        const liveRating = sanitizeExternalRating(res.data.imdbRating);
        if (liveRating === null) return null;
        const imdbId =
          typeof res.data.imdbID === 'string' && /^tt\d{5,}$/i.test(res.data.imdbID.trim())
            ? res.data.imdbID.trim()
            : resolvedImdbId;
        return {
          liveRating,
          imdbId,
          matchedTitle: typeof res.data.Title === 'string' ? res.data.Title.trim() : title,
          externalUrl: imdbId ? `https://www.imdb.com/title/${imdbId}/` : null,
        };
      };

      let omdbMatch: {
        liveRating: number;
        imdbId: string | null;
        matchedTitle: string;
        externalUrl: string | null;
      } | null = null;

      if (resolvedImdbId) {
        const p = new URLSearchParams({ i: resolvedImdbId, apikey: omdbKey });
        omdbMatch = await queryOmdb(p);
      }

      if (!omdbMatch) {
        // Query with &type=series|movie first
        const typedParams = new URLSearchParams({
          t: searchTitle,
          type: typeHint,
          apikey: omdbKey,
        });
        omdbMatch = await queryOmdb(typedParams);

        // Retry without &type if not found
        if (!omdbMatch) {
          const untypedParams = new URLSearchParams({
            t: searchTitle,
            apikey: omdbKey,
          });
          omdbMatch = await queryOmdb(untypedParams);
        }
      }

      if (omdbMatch) {
        const evaluated = evaluateProbeItemStatus(currentRating, omdbMatch.liveRating);
        return {
          id,
          title,
          slug,
          coverImage,
          year: Number.isFinite(year) ? year : null,
          type,
          currentRating,
          liveRating: omdbMatch.liveRating,
          diff: evaluated.diff,
          source: 'IMDb',
          matchedTitle: omdbMatch.matchedTitle,
          imdbId: omdbMatch.imdbId,
          externalUrl: omdbMatch.externalUrl,
          status: evaluated.status,
        };
      }
    } catch (err) {
      lastError = redactSensitiveTokens(err instanceof Error ? err.message : String(err));
    }
  }

  // -------------------------------------------------------------------------
  // 2. TMDB Fallback (vote_average)
  // -------------------------------------------------------------------------
  if (tmdbKey && title) {
    try {
      if (!tmdbCandidate) {
        tmdbCandidate = await lookupTmdbCandidate(
          searchTitle,
          typeHint,
          tmdbKey,
          timeoutMs,
          fetchImpl,
          false
        );
      }
      if (tmdbCandidate && tmdbCandidate.voteAverage !== null) {
        const evaluated = evaluateProbeItemStatus(currentRating, tmdbCandidate.voteAverage);
        return {
          id,
          title,
          slug,
          coverImage,
          year: Number.isFinite(year) ? year : null,
          type,
          currentRating,
          liveRating: tmdbCandidate.voteAverage,
          diff: evaluated.diff,
          source: 'TMDB',
          matchedTitle: tmdbCandidate.title,
          imdbId: tmdbCandidate.imdbId ?? resolvedImdbId,
          externalUrl: `https://www.themoviedb.org/${tmdbCandidate.mediaType}/${tmdbCandidate.id}`,
          status: evaluated.status,
        };
      }
    } catch (err) {
      lastError = redactSensitiveTokens(err instanceof Error ? err.message : String(err));
    }
  }

  // -------------------------------------------------------------------------
  // 3. TVMaze Zero-Key Backup (TV Series Only)
  // -------------------------------------------------------------------------
  if (typeHint !== 'movie' && title) {
    try {
      const tvMazeUrl = `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(searchTitle)}`;
      const res = await fetchJsonWithTimeout(tvMazeUrl, timeoutMs, fetchImpl);
      if (res.ok && res.data && typeof res.data === 'object') {
        const liveRating = sanitizeExternalRating(res.data?.rating?.average);
        if (liveRating !== null) {
          const tvMazeImdb =
            typeof res.data?.externals?.imdb === 'string' &&
            /^tt\d{5,}$/i.test(res.data.externals.imdb.trim())
              ? res.data.externals.imdb.trim()
              : resolvedImdbId;
          const externalUrl = tvMazeImdb
            ? `https://www.imdb.com/title/${tvMazeImdb}/`
            : isSafeHttpsUrl(res.data?.url)
              ? String(res.data.url)
              : null;
          const matchedTitle =
            typeof res.data?.name === 'string' && res.data.name.trim()
              ? res.data.name.trim()
              : title;
          const evaluated = evaluateProbeItemStatus(currentRating, liveRating);
          return {
            id,
            title,
            slug,
            coverImage,
            year: Number.isFinite(year) ? year : null,
            type,
            currentRating,
            liveRating,
            diff: evaluated.diff,
            source: 'TVMaze',
            matchedTitle,
            imdbId: tvMazeImdb,
            externalUrl,
            status: evaluated.status,
          };
        }
      }
    } catch (err) {
      lastError = redactSensitiveTokens(err instanceof Error ? err.message : String(err));
    }
  }

  return {
    id,
    title,
    slug,
    coverImage,
    year: Number.isFinite(year) ? year : null,
    type,
    currentRating,
    liveRating: null,
    diff: null,
    source: null,
    matchedTitle: null,
    imdbId: resolvedImdbId,
    externalUrl: null,
    status: lastError ? 'error' : 'not_found',
    ...(lastError ? { errorMessage: lastError } : {}),
  };
}

/**
 * Sequentially probes a bounded list of anime rows with a configurable throttle
 * (default 280ms) so Cloudflare Workers stay well within CPU/wall limits and
 * upstream APIs never rate-limit.
 */
export async function runSequentialRatingProbe(
  candidates: Array<Record<string, unknown>>,
  env: DiagnosticsProbeEnv,
  options: DiagnosticsProbeOptions = {}
): Promise<DiagnosticsProbeItem[]> {
  const throttleMs = options.throttleMs ?? DEFAULT_PROBE_THROTTLE_MS;
  const results: DiagnosticsProbeItem[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const item = await resolveLiveRatingForAnime(candidates[i], env, options);
    results.push(item);

    if (throttleMs > 0 && i < candidates.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, throttleMs));
    }
  }

  return results;
}
