import { getAuth, getAdminAuth, extractClientIp } from '../../utils/auth';
import {
  buildLanguageLikePatterns,
  buildPaginatedMeta,
  compareAnimeByExploreSort,
  parsePaginationQuery,
} from '../../utils/pagination';
import { computeDynamicLanguageFilters, extractUniqueLanguagesFromAnimeList, formatLanguagesBulletList } from '../../utils/languages';
import {
  validateExternalImageUrl,
  validateOfficialSourceUrl,
  validateCommunitySubmissionAccount,
  checkAndRecordSubmissionRateLimit,
  validateAndSanitizeCommunitySubmission,
} from '../../utils/submissionValidation';
import {
  matchCanonicalPlatformName,
  normalizeBroadcastDay,
  normalizeBroadcastScheduleDay,
  normalizeBroadcastTime,
  normalizePlatformString,
  normalizeSeasonEpisodeCount,
  normalizeStreamingPartners,
  normalizeStreamingPartnerUrlKey,
  resolveAnimeStreamingPartners,
  deriveAggregateLanguagesFromPartners,
  parseOptionalEpisodesCount,
  parseOptionalSeason,
  extractPersistedCurrentSeason,
  extractPersistedLiveEpisode,
  stampAiringDetailsIntoJsonFields,
  hasExplicitPlatformsData,
} from '../../utils/dataNormalization';
import {
  extractEffectiveAiringStartDate,
  getEffectivePlatformStatus,
  getEffectiveStatus,
  isEffectivelyAiring,
  isFinaleDayOnSchedule,
  isOpenEndedOngoingSeries,
  isPendingSubmission,
  normalizeAnimeStatusFields,
  resolveCanonicalAnimeStatus,
} from '../../utils/animeStatus';
import {
  FREE_LEGAL_PLATFORM_PATTERNS,
  TV_BROADCAST_PLATFORM_PATTERNS,
  getAiringPlatformEntries,
  getUpcomingPlatformEntries,
  getPlatformSqlAliases,
} from '../../utils/ottHub';
import { extractSeasonNumber, getScheduleDateForWeekday } from '../../utils/schedule';
import { expandSearchQueryVariants } from '../../utils/searchFilterState';
import { rankAnimeSearchResults, type SearchableAnimeRecord } from '../../utils/smartSearch';
import { mergePublishedTranslation, normalizeTranslationLocale } from '../../utils/animeTranslations';
import { autoSyncAnimeDubMatrix, languageNameToCode } from '../../utils/adminOpsPro';
import { fetchPublishedTranslationsMap } from './translationRoutes';
import { recordAdminActivityLog } from './adminOpsProRoutes';
import { archiveEntityToRecycleBin, recordAnimeRevision } from './adminPhase35Routes';
import { parseHalfPointScore } from '../../utils/animeDetailsV2';
import { checkOptimisticConcurrencyConflict, computeAnimeRevisionDiff } from '../../utils/adminPhase35Polish';
import {
  normalizeAnimeSlug,
  pickUniqueSlugFromSet,
  isSlugUniqueConstraintError,
} from '../../utils/slugUtils';
import {
  getErrorMessage,
  isD1QuotaError,
  isMissingColumnError,
  safeInternalErrorResponse,
  sendTelegramAlert,
  type D1DatabaseLike,
  type RouteContext,
} from './shared';
import { sanitizePlainText, sanitizeSafeHttpUrl } from '../../utils/securitySanitizer';
import {
  STARTER_COLLECTIONS_SETTING_KEY,
  computeStarterCollectionsSummaryPayload,
  createDefaultStarterCollectionsConfig,
  parseStarterCollectionsConfigJson,
  type StarterCollectionsConfig,
} from '../../utils/starterCollections';
import {
  KV_KEY_CATALOG,
  KV_KEY_CATALOG_INDEX,
  KV_KEY_CATALOG_SUMMARY,
  KV_KEY_SCHEDULE,
  getAnimeDetailKvKey,
  getCatalogKvKey,
  getCatalogQueryVersion,
  invalidateAnimeKvCache,
  kvGetJson,
  kvPutJson,
  withCacheInvalidatedHeader,
} from '../utils/kvCache';

import {
  BASE_PUBLISHED_CLAUSE,
  COMMUNITY_SORT_MIN_VOTES,
  buildAdminCatalogSqlClause,
  buildExploreDefaultOrderBySql,
  buildPublicLiveSqlClause,
  getAnimeModerationCapabilities,
  syncAnimeUserRatingAggregates,
  type AnimeModerationSchemaCapabilities,
} from '../../utils/moderationStatus';

export { BASE_PUBLISHED_CLAUSE };

const SQL_IS_CANONICAL_AIRING =
  "((LOWER(COALESCE(airing_status, '')) IN ('airing', 'ongoing', 'simulcast') OR LOWER(COALESCE(airing_status, '')) LIKE '%airing%' OR LOWER(COALESCE(airing_status, '')) LIKE '%ongoing%' OR LOWER(COALESCE(airing_status, '')) LIKE '%simulcast%') OR (TRIM(COALESCE(airing_status, '')) = '' AND (LOWER(COALESCE(status, '')) IN ('airing', 'ongoing', 'simulcast') OR LOWER(COALESCE(status, '')) LIKE '%airing%' OR LOWER(COALESCE(status, '')) LIKE '%ongoing%' OR LOWER(COALESCE(status, '')) LIKE '%simulcast%')))";

const SQL_HAS_PLATFORM_AIRING =
  "(LOWER(COALESCE(platforms_data, '') || ' ' || COALESCE(streaming_partners, '')) LIKE '%\"status\":\"airing\"%' OR LOWER(COALESCE(platforms_data, '') || ' ' || COALESCE(streaming_partners, '')) LIKE '%\"status\": \"airing\"%' OR LOWER(COALESCE(platforms_data, '') || ' ' || COALESCE(streaming_partners, '')) LIKE '%\"status\":\"ongoing\"%' OR LOWER(COALESCE(platforms_data, '') || ' ' || COALESCE(streaming_partners, '')) LIKE '%\"status\":\"simulcast\"%')";

const SQL_HAS_PLATFORM_UPCOMING =
  "(LOWER(COALESCE(platforms_data, '') || ' ' || COALESCE(streaming_partners, '')) LIKE '%\"status\":\"upcoming\"%' OR LOWER(COALESCE(platforms_data, '') || ' ' || COALESCE(streaming_partners, '')) LIKE '%\"status\": \"upcoming\"%' OR LOWER(COALESCE(platforms_data, '') || ' ' || COALESCE(streaming_partners, '')) LIKE '%\"airingstartdate\"%')";

const SQL_IS_EFFECTIVELY_AIRING = `(${SQL_IS_CANONICAL_AIRING} OR ${SQL_HAS_PLATFORM_AIRING})`;

const SQL_IS_CANONICAL_UPCOMING =
  "(LOWER(COALESCE(airing_status, '')) LIKE '%upcoming%' OR (TRIM(COALESCE(airing_status, '')) = '' AND LOWER(COALESCE(status, '')) LIKE '%upcoming%'))";

const SQL_IS_CANONICAL_COMPLETED =
  `(NOT ${SQL_IS_CANONICAL_AIRING} AND NOT ${SQL_IS_CANONICAL_UPCOMING} AND LOWER(COALESCE(status, '')) NOT IN ('pending', 'rejected'))`;

function hydratePersistedAiringFields<T extends Record<string, unknown>>(row: T): T {
  const persistedSeason = extractPersistedCurrentSeason(row);
  const persistedLiveEp = extractPersistedLiveEpisode(row, persistedSeason);
  if (!persistedSeason && persistedLiveEp === null) {
    return row;
  }
  return {
    ...row,
    ...(persistedSeason ? { current_season: persistedSeason } : {}),
    ...(persistedLiveEp !== null
      ? { live_episode: persistedLiveEp, liveEpisode: persistedLiveEp }
      : {}),
  };
}

function parseMixedEntriesArray(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
      }
    } catch {
      return [];
    }
  }
  return [];
}

function parsePositiveLiveEpisodeInput(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.min(5000, Math.floor(num));
}

/**
 * Keeps normalized facet tables (`anime_languages` and `anime_platforms`) in sync
 * on anime create / update / import. Safely no-ops if tables are not present on a mock DB.
 */
export async function syncAnimeFacets(
  db: D1DatabaseLike | null | undefined,
  animeId: number | string | null | undefined,
  rawLanguages: unknown,
  rawPlatforms: unknown
): Promise<void> {
  const numericId = Number(animeId);
  if (!db || !Number.isInteger(numericId) || numericId <= 0) return;

  try {
    const langTokens = (
      Array.isArray(rawLanguages)
        ? rawLanguages.map(String).join(',')
        : typeof rawLanguages === 'string'
          ? rawLanguages
          : ''
    )
      .split(/[,•|/]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const languages = Array.from(new Set(langTokens));

    const platTokens = (
      Array.isArray(rawPlatforms)
        ? rawPlatforms.map(String).join(',')
        : typeof rawPlatforms === 'string'
          ? rawPlatforms
          : ''
    )
      .split(/[,•|/]+/)
      .map((s) => {
        const trimmed = s.trim();
        if (!trimmed) return '';
        return (matchCanonicalPlatformName(trimmed) || trimmed).trim().toLowerCase();
      })
      .filter(Boolean);
    const platforms = Array.from(new Set(platTokens));

    await db.prepare('DELETE FROM anime_languages WHERE anime_id = ?').bind(numericId).run();
    for (const lang of languages) {
      await db
        .prepare('INSERT OR IGNORE INTO anime_languages (anime_id, language) VALUES (?, ?)')
        .bind(numericId, lang)
        .run();
    }

    await db.prepare('DELETE FROM anime_platforms WHERE anime_id = ?').bind(numericId).run();
    for (const plat of platforms) {
      await db
        .prepare('INSERT OR IGNORE INTO anime_platforms (anime_id, platform) VALUES (?, ?)')
        .bind(numericId, plat)
        .run();
    }
  } catch {
    // Gracefully ignore if facet tables are not migrated on an in-memory mock DB
  }
}

export async function removeAnimeFacets(
  db: D1DatabaseLike | null | undefined,
  animeId: number | string | null | undefined
): Promise<void> {
  const numericId = Number(animeId);
  if (!db || !Number.isInteger(numericId) || numericId <= 0) return;
  try {
    await db.prepare('DELETE FROM anime_languages WHERE anime_id = ?').bind(numericId).run();
    await db.prepare('DELETE FROM anime_platforms WHERE anime_id = ?').bind(numericId).run();
  } catch {
    // Safe fallback
  }
}

const PUBLIC_CATALOG_MEMORY_TTL_MS = 300_000; // 5 minutes (300s)
const catalogSummaryCacheByDb = new WeakMap<
  object,
  Map<string, { expiresAt: number; summary: Record<string, unknown> }>
>();
const franchiseLinksCacheByDb = new WeakMap<
  object,
  { expiresAt: number; map: Map<string, string> }
>();
const catalogIndexCacheByDb = new WeakMap<
  object,
  { expiresAt: number; data: Record<string, unknown>[] }
>();

export function invalidatePublicCatalogMemoryCaches(db?: object | null): void {
  if (db && typeof db === 'object') {
    catalogSummaryCacheByDb.delete(db);
    franchiseLinksCacheByDb.delete(db);
    catalogIndexCacheByDb.delete(db);
    releasedDubMatrixIdsCacheByDb.delete(db);
  }
}

/**
 * Builds a single zero-extra-query SQL WHERE predicate that excludes **purely Upcoming**
 * anime from the default public catalog and summary counts while keeping:
 * - All Completed / Ongoing / Airing titles
 * - Any Upcoming-tagged title that has an already-released/completed/ongoing entry or
 *   released episodes > 0 in `mixed_entries`
 * - Any Upcoming-tagged title that has a row in `anime_dub_matrix` with
 *   `availability_status IN ('complete', 'partial', 'completed')` and `dubbed_episodes > 0`
 * - Any Upcoming-tagged title whose platform entry is actively airing or has already
 *   reached its IST `airingStartDate`.
 *
 * Short-circuits immediately (`NOT upcoming OR ...`) for non-upcoming rows and adapts
 * cleanly to minimal test schemas via cached `PRAGMA table_info` capabilities.
 */
const RELEASED_DUB_MATRIX_CACHE_TTL_MS = 5 * 60 * 1000;
const releasedDubMatrixIdsCacheByDb = new WeakMap<
  object,
  { expiresAt: number; ids: number[] }
>();

export async function fetchReleasedDubMatrixAnimeIds(
  db: D1DatabaseLike,
  caps?: AnimeModerationSchemaCapabilities | null
): Promise<number[] | null> {
  if (!caps?.hasDubMatrixTable) return null;
  const dbKey = db as unknown as object;
  if (dbKey && typeof dbKey === 'object') {
    const hit = releasedDubMatrixIdsCacheByDb.get(dbKey);
    if (hit && Date.now() < hit.expiresAt) return hit.ids;
  }
  try {
    const res = await db
      .prepare(
        `SELECT DISTINCT anime_id FROM anime_dub_matrix
         WHERE LOWER(COALESCE(availability_status, '')) IN ('complete', 'partial', 'completed')
           AND COALESCE(dubbed_episodes, 0) > 0`
      )
      .all<{ anime_id?: unknown }>();
    const ids = Array.from(
      new Set(
        (res?.results || [])
          .map((r) => Number(r.anime_id))
          .filter((n) => Number.isInteger(n) && n > 0)
      )
    );
    if (dbKey && typeof dbKey === 'object') {
      releasedDubMatrixIdsCacheByDb.set(dbKey, {
        expiresAt: Date.now() + RELEASED_DUB_MATRIX_CACHE_TTL_MS,
        ids,
      });
    }
    return ids;
  } catch {
    return null;
  }
}

export function buildExcludePurelyUpcomingSqlClause(
  caps?: AnimeModerationSchemaCapabilities | null,
  preFetchedDubMatrixAnimeIds?: number[] | null
): string {
  const isUpcomingExpr =
    caps?.hasAiringStatus === false
      ? "(LOWER(COALESCE(status, '')) LIKE '%upcoming%')"
      : SQL_IS_CANONICAL_UPCOMING;

  const includeBranches: string[] = [`NOT (${isUpcomingExpr})`];

  if (caps?.hasPlatformsData) {
    includeBranches.push(SQL_HAS_PLATFORM_AIRING);
    includeBranches.push(
      `(json_valid(COALESCE(platforms_data, '')) = 1 AND json_type(platforms_data) = 'array' AND EXISTS (
        SELECT 1 FROM json_each(platforms_data) jp
        WHERE TRIM(COALESCE(json_extract(jp.value, '$.airingStartDate'), json_extract(jp.value, '$.airing_start_date'), '')) != ''
          AND substr(TRIM(COALESCE(json_extract(jp.value, '$.airingStartDate'), json_extract(jp.value, '$.airing_start_date'), '')), 1, 10) <= date('now', '+330 minutes')
      ))`
    );
  }

  if (caps?.hasMixedEntries) {
    includeBranches.push(
      `(json_valid(COALESCE(mixed_entries, '')) = 1 AND json_type(mixed_entries) = 'array' AND (
        EXISTS (
          SELECT 1 FROM json_each(mixed_entries) je
          WHERE LOWER(COALESCE(
            json_extract(je.value, '$.status'),
            json_extract(je.value, '$.airing_status'),
            json_extract(je.value, '$.airingStatus'),
            json_extract(je.value, '$.release_status'),
            json_extract(je.value, '$.releaseStatus'),
            ''
          )) IN ('completed', 'complete', 'finished', 'ended', 'ongoing', 'airing', 'simulcast', 'releasing', 'released', 'partial')
          OR CAST(COALESCE(
            json_extract(je.value, '$.releasedEpisodes'),
            json_extract(je.value, '$.released_episodes'),
            json_extract(je.value, '$.dubbedEpisodes'),
            json_extract(je.value, '$.dubbed_episodes'),
            json_extract(je.value, '$.liveEpisode'),
            json_extract(je.value, '$.live_episode'),
            json_extract(je.value, '$.currentEpisode'),
            json_extract(je.value, '$.current_episode'),
            json_extract(je.value, '$.airedEpisodes'),
            json_extract(je.value, '$.aired_episodes'),
            0
          ) AS INTEGER) > 0
        )
        OR (
          json_array_length(mixed_entries) > 1
          AND EXISTS (
            SELECT 1 FROM json_each(mixed_entries) je_up
            WHERE LOWER(COALESCE(json_extract(je_up.value, '$.status'), json_extract(je_up.value, '$.airing_status'), '')) LIKE '%upcoming%'
          )
          AND EXISTS (
            SELECT 1 FROM json_each(mixed_entries) je_prev
            WHERE TRIM(COALESCE(json_extract(je_prev.value, '$.status'), json_extract(je_prev.value, '$.airing_status'), '')) = ''
              AND CAST(COALESCE(json_extract(je_prev.value, '$.episodes'), json_extract(je_prev.value, '$.episodeCount'), json_extract(je_prev.value, '$.total_episodes'), 0) AS INTEGER) > 0
          )
        )
      ))`
    );
  }

  if (caps?.hasDubMatrixTable) {
    if (Array.isArray(preFetchedDubMatrixAnimeIds)) {
      if (preFetchedDubMatrixAnimeIds.length > 0) {
        const safeIds = preFetchedDubMatrixAnimeIds
          .filter((n) => Number.isInteger(n) && n > 0)
          .slice(0, 1000);
        if (safeIds.length > 0) {
          includeBranches.push(`anime.id IN (${safeIds.join(',')})`);
        }
      }
    } else {
      includeBranches.push(
        `EXISTS (
          SELECT 1 FROM anime_dub_matrix m
          WHERE m.anime_id = CAST(anime.id AS TEXT)
            AND LOWER(COALESCE(m.availability_status, '')) IN ('complete', 'partial', 'completed')
            AND COALESCE(m.dubbed_episodes, 0) > 0
        )`
      );
    }
  }

  return `(${includeBranches.join(' OR ')})`;
}

const AUTO_COMPLETE_DB_SYNC_INTERVAL_MS = 15 * 60 * 1000; // Max once per 15 minutes per worker isolate
const autoCompleteSyncLastRunAtByDb = new WeakMap<object, number>();

function parseRawPlatformJsonArray(raw: unknown): Record<string, unknown>[] | null {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('[')) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object');
      }
    } catch {
      return null;
    }
  }
  return null;
}

function classifyRawPlatformStatusForDbSync(raw: unknown): 'Airing' | 'Upcoming' | 'Completed' | 'Partial' | null {
  const token = String(raw ?? '').trim().toLowerCase();
  if (!token || token === 'default' || token === 'inherit') return null;
  if (token === 'partial' || token === 'incomplete') return 'Partial';
  if (
    token === 'airing' ||
    token === 'ongoing' ||
    token === 'simulcast' ||
    token.includes('airing') ||
    token.includes('ongoing') ||
    token.includes('simulcast') ||
    token.includes('releasing')
  ) {
    return 'Airing';
  }
  if (
    token === 'upcoming' ||
    token.includes('upcoming') ||
    token.includes('not yet aired') ||
    token.includes('announced') ||
    token === 'scheduled'
  ) {
    return 'Upcoming';
  }
  if (token === 'completed' || token === 'finished' || token.includes('complete') || token.includes('finished')) {
    return 'Completed';
  }
  return null;
}

function resolveFinishedSeasonNumberForDbSync(
  row: Record<string, unknown>,
  finishedPlatforms: Array<{ platformName: string; seasonNumber: number | null }>
): number | null {
  const fromAnimeTop = extractSeasonNumber(
    extractPersistedCurrentSeason(row) ?? row.current_season ?? row.currentSeason ?? row.season
  );
  if (fromAnimeTop !== null) return fromAnimeTop;

  for (const fp of finishedPlatforms) {
    if (fp.seasonNumber !== null) return fp.seasonNumber;
  }

  const mixed = parseMixedEntriesArray(row.mixed_entries ?? row.mixedEntries).filter((e) => {
    const t = String(e.type ?? 'season').trim().toLowerCase();
    return t !== 'movie' && t !== 'film' && t !== 'ova' && t !== 'special';
  });
  if (mixed.length > 0) {
    const current = mixed.find((e) => Boolean(e.isCurrentSeason ?? e.is_current_season));
    const target = current ?? mixed[mixed.length - 1];
    const num = extractSeasonNumber(target.number ?? target.season_number ?? target.seasonNumber ?? target.name);
    if (num !== null) return num;
    return mixed.length;
  }

  return null;
}

interface PendingAutoCompleteTransition {
  animeId: unknown;
  animeCompleted: boolean;
  animeActivated: boolean;
  platformsChanged: boolean;
  updatedPlatformsJson: string | null;
  targetSeasonNumber: number | null;
  hasMultiSeasonMixed: boolean;
  finishedPlatforms: Array<{ platformName: string; seasonNumber: number | null }>;
}

function computeAutoCompleteTransitionForRow(
  row: Record<string, unknown>,
  now: Date
): PendingAutoCompleteTransition | null {
  if (!row || row.id === undefined || row.id === null) return null;
  if (isPendingSubmission(row as Record<string, unknown>)) return null;

  const openEndedSeries = isOpenEndedOngoingSeries(row as Record<string, unknown>);
  const platformsList = parseRawPlatformJsonArray(row.platforms_data);
  const partnersList = parseRawPlatformJsonArray(row.streaming_partners);
  const baseArray =
    platformsList && platformsList.length > 0
      ? platformsList
      : partnersList && partnersList.length > 0
        ? partnersList
        : null;

  let platformsChanged = false;
  const finishedPlatforms: Array<{ platformName: string; seasonNumber: number | null }> = [];
  let updatedPlatformsJson: string | null = null;

  if (baseArray) {
    const updatedArray = baseArray.map((entry) => {
      const rawPlatStatus = classifyRawPlatformStatusForDbSync(
        entry.status ?? entry.airing_status ?? entry.airingStatus ?? entry.platformStatus
      );
      if (rawPlatStatus !== 'Airing' && rawPlatStatus !== 'Upcoming') {
        return entry;
      }
      const effectivePlatStatus = getEffectivePlatformStatus(
        entry as unknown as Parameters<typeof getEffectivePlatformStatus>[0],
        undefined,
        now,
        row
      );

      if (rawPlatStatus === 'Upcoming' && effectivePlatStatus === 'Airing') {
        platformsChanged = true;
        const nextEntry: Record<string, unknown> = {
          ...entry,
          status: 'Airing',
        };
        if ('airing_status' in entry) nextEntry.airing_status = 'Airing';
        if ('airingStatus' in entry) nextEntry.airingStatus = 'Airing';
        if ('platformStatus' in entry) nextEntry.platformStatus = 'Airing';
        return nextEntry;
      }

      if (openEndedSeries || effectivePlatStatus !== 'Completed') {
        return entry;
      }

      platformsChanged = true;
      const platformName = String(entry.name ?? entry.platform ?? '').trim();
      const seasonNumber = extractSeasonNumber(
        entry.seasonLabel ?? entry.season_label ?? entry.currentSeason ?? entry.current_season ?? entry.label
      );
      finishedPlatforms.push({ platformName, seasonNumber });

      const nextEntry: Record<string, unknown> = {
        ...entry,
        status: 'Completed',
      };
      if ('airing_status' in entry) nextEntry.airing_status = 'Completed';
      if ('airingStatus' in entry) nextEntry.airingStatus = 'Completed';
      if ('platformStatus' in entry) nextEntry.platformStatus = 'Completed';
      return nextEntry;
    });

    if (platformsChanged) {
      updatedPlatformsJson = JSON.stringify(updatedArray);
    }
  }

  const rawCanonical = resolveCanonicalAnimeStatus(row);
  const rawMainWasAiringOrUpcoming = rawCanonical === 'Airing' || rawCanonical === 'Upcoming';
  const effectiveMainStatus = getEffectiveStatus(row, now);
  const animeCompleted =
    !openEndedSeries && rawMainWasAiringOrUpcoming && effectiveMainStatus === 'Completed';
  const animeActivated = rawCanonical === 'Upcoming' && effectiveMainStatus === 'Airing';

  if (!animeCompleted && !animeActivated && !platformsChanged) {
    return null;
  }

  const mixedSeasonEntries = parseMixedEntriesArray(row.mixed_entries ?? row.mixedEntries).filter((e) => {
    const t = String(e.type ?? 'season').trim().toLowerCase();
    return t !== 'movie' && t !== 'film' && t !== 'ova' && t !== 'special';
  });

  return {
    animeId: row.id,
    animeCompleted,
    animeActivated,
    platformsChanged,
    updatedPlatformsJson,
    targetSeasonNumber: resolveFinishedSeasonNumberForDbSync(row, finishedPlatforms),
    hasMultiSeasonMixed: mixedSeasonEntries.length > 1,
    finishedPlatforms,
  };
}

async function applyAnimeAutoCompleteUpdate(
  db: D1DatabaseLike,
  transition: PendingAutoCompleteTransition
): Promise<boolean> {
  const { animeId, animeCompleted, animeActivated, platformsChanged, updatedPlatformsJson } = transition;
  if (!animeCompleted && !animeActivated && !platformsChanged) return false;

  if (animeCompleted && platformsChanged && updatedPlatformsJson !== null) {
    try {
      await db
        .prepare(
          `UPDATE anime
           SET status = 'Completed',
               airing_status = 'Completed',
               season = NULL,
               broadcast_day = NULL,
               broadcast_time = NULL,
               platforms_data = ?,
               streaming_partners = ?
           WHERE id = ?`
        )
        .bind(updatedPlatformsJson, updatedPlatformsJson, animeId)
        .run();
      return true;
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      try {
        await db
          .prepare(
            `UPDATE anime
             SET status = 'Completed',
                 airing_status = 'Completed',
                 season = NULL,
                 platforms_data = ?,
                 streaming_partners = ?
             WHERE id = ?`
          )
          .bind(updatedPlatformsJson, updatedPlatformsJson, animeId)
          .run();
        return true;
      } catch (err2) {
        if (!isMissingColumnError(err2)) throw err2;
        await db
          .prepare(
            `UPDATE anime
             SET status = 'Completed',
                 season = NULL,
                 platforms_data = ?
             WHERE id = ?`
          )
          .bind(updatedPlatformsJson, animeId)
          .run();
        return true;
      }
    }
  }

  if (animeCompleted) {
    try {
      await db
        .prepare(
          `UPDATE anime
           SET status = 'Completed',
               airing_status = 'Completed',
               season = NULL,
               broadcast_day = NULL,
               broadcast_time = NULL
           WHERE id = ?`
        )
        .bind(animeId)
        .run();
      return true;
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      try {
        await db
          .prepare(
            `UPDATE anime
             SET status = 'Completed',
                 airing_status = 'Completed',
                 season = NULL
             WHERE id = ?`
          )
          .bind(animeId)
          .run();
        return true;
      } catch (err2) {
        if (!isMissingColumnError(err2)) throw err2;
        await db
          .prepare(
            `UPDATE anime
             SET status = 'Completed',
                 season = NULL
             WHERE id = ?`
          )
          .bind(animeId)
          .run();
        return true;
      }
    }
  }

  if (animeActivated && platformsChanged && updatedPlatformsJson !== null) {
    try {
      await db
        .prepare(
          `UPDATE anime
           SET status = 'Airing',
               airing_status = 'Airing',
               platforms_data = ?,
               streaming_partners = ?
           WHERE id = ?`
        )
        .bind(updatedPlatformsJson, updatedPlatformsJson, animeId)
        .run();
      return true;
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      try {
        await db
          .prepare(
            `UPDATE anime
             SET status = 'Airing',
                 platforms_data = ?,
                 streaming_partners = ?
             WHERE id = ?`
          )
          .bind(updatedPlatformsJson, updatedPlatformsJson, animeId)
          .run();
        return true;
      } catch (err2) {
        if (!isMissingColumnError(err2)) throw err2;
        await db
          .prepare(
            `UPDATE anime
             SET status = 'Airing',
                 platforms_data = ?
             WHERE id = ?`
          )
          .bind(updatedPlatformsJson, animeId)
          .run();
        return true;
      }
    }
  }

  if (animeActivated) {
    try {
      await db
        .prepare(
          `UPDATE anime
           SET status = 'Airing',
               airing_status = 'Airing'
           WHERE id = ?`
        )
        .bind(animeId)
        .run();
      return true;
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      await db
        .prepare(
          `UPDATE anime
           SET status = 'Airing'
           WHERE id = ?`
        )
        .bind(animeId)
        .run();
      return true;
    }
  }

  // Only platformsChanged (e.g., partial multi-platform completion/activation or secondary platform update)
  if (updatedPlatformsJson !== null) {
    try {
      await db
        .prepare(
          `UPDATE anime
           SET platforms_data = ?,
               streaming_partners = ?
           WHERE id = ?`
        )
        .bind(updatedPlatformsJson, updatedPlatformsJson, animeId)
        .run();
      return true;
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      await db
        .prepare(
          `UPDATE anime
           SET platforms_data = ?
           WHERE id = ?`
        )
        .bind(updatedPlatformsJson, animeId)
        .run();
      return true;
    }
  }

  return false;
}

async function applyDubMatrixAutoCompleteUpdate(
  db: D1DatabaseLike,
  transition: PendingAutoCompleteTransition
): Promise<void> {
  const animeIdText = String(transition.animeId ?? '').trim();
  if (!animeIdText) return;

  try {
    if (transition.animeCompleted) {
      if (transition.targetSeasonNumber !== null) {
        await db
          .prepare(
            `UPDATE anime_dub_matrix
             SET dubbed_episodes = total_episodes,
                 availability_status = 'complete'
             WHERE anime_id = ?
               AND season_number = ?
               AND total_episodes > 0
               AND availability_status IN ('ongoing', 'partial')`
          )
          .bind(animeIdText, transition.targetSeasonNumber)
          .run();
      } else {
        await db
          .prepare(
            `UPDATE anime_dub_matrix
             SET dubbed_episodes = total_episodes,
                 availability_status = 'complete'
             WHERE anime_id = ?
               AND total_episodes > 0
               AND availability_status = 'ongoing'`
          )
          .bind(animeIdText)
          .run();
        if (!transition.hasMultiSeasonMixed) {
          await db
            .prepare(
              `UPDATE anime_dub_matrix
               SET dubbed_episodes = total_episodes,
                   availability_status = 'complete'
               WHERE anime_id = ?
                 AND season_number = 1
                 AND total_episodes > 0
                 AND availability_status = 'partial'`
            )
            .bind(animeIdText)
            .run();
        }
      }
      return;
    }

    // Only specific platform(s) finished while sibling platform(s) or main anime remain active
    for (const fp of transition.finishedPlatforms) {
      if (!fp.platformName) continue;
      const canonicalPlat = matchCanonicalPlatformName(fp.platformName) || fp.platformName;
      const platMatches = Array.from(
        new Set([fp.platformName.toLowerCase(), canonicalPlat.toLowerCase()])
      );
      const placeholders = platMatches.map(() => '?').join(', ');
      const seasonNum = fp.seasonNumber ?? transition.targetSeasonNumber;

      if (seasonNum !== null) {
        await db
          .prepare(
            `UPDATE anime_dub_matrix
             SET dubbed_episodes = total_episodes,
                 availability_status = 'complete'
             WHERE anime_id = ?
               AND season_number = ?
               AND LOWER(TRIM(COALESCE(platform_name, ''))) IN (${placeholders})
               AND total_episodes > 0
               AND availability_status IN ('ongoing', 'partial')`
          )
          .bind(animeIdText, seasonNum, ...platMatches)
          .run();
      } else {
        await db
          .prepare(
            `UPDATE anime_dub_matrix
             SET dubbed_episodes = total_episodes,
                 availability_status = 'complete'
             WHERE anime_id = ?
               AND LOWER(TRIM(COALESCE(platform_name, ''))) IN (${placeholders})
               AND total_episodes > 0
               AND availability_status = 'ongoing'`
          )
          .bind(animeIdText, ...platMatches)
          .run();
      }
    }
  } catch {
    // Safe fallback if anime_dub_matrix table does not exist
  }
}

/**
 * Idempotent, throttled D1 sync for airing anime/platform entries that have finished their final episode in IST.
 * - Evaluates diffs in memory first; issues ZERO writes when nothing transitioned.
 * - Throttled to at most once every 15 minutes per worker isolate / DB instance when writes occur.
 * - Wrapped in try/catch so write errors never break public read endpoints.
 */
export async function syncAutoCompletedAnimeRowsToDb(
  db: D1DatabaseLike | null | undefined,
  rows: Record<string, unknown>[],
  now: Date = new Date()
): Promise<{ updatedAnimeIds: Array<string | number>; skippedByThrottle: boolean }> {
  const result = { updatedAnimeIds: [] as Array<string | number>, skippedByThrottle: false };
  if (!db || !Array.isArray(rows) || rows.length === 0) return result;

  try {
    const transitions: PendingAutoCompleteTransition[] = [];
    const seenIds = new Set<string>();
    for (const row of rows) {
      if (!row || row.id === undefined || row.id === null) continue;
      const idKey = String(row.id);
      if (seenIds.has(idKey)) continue;
      seenIds.add(idKey);
      const t = computeAutoCompleteTransitionForRow(row, now);
      if (t) transitions.push(t);
    }

    if (transitions.length === 0) {
      return result;
    }

    const dbKey = db as unknown as object;
    const nowMs = now.getTime();
    if (dbKey && typeof dbKey === 'object') {
      const lastSyncAt = autoCompleteSyncLastRunAtByDb.get(dbKey);
      if (lastSyncAt !== undefined && nowMs - lastSyncAt < AUTO_COMPLETE_DB_SYNC_INTERVAL_MS) {
        result.skippedByThrottle = true;
        return result;
      }
      autoCompleteSyncLastRunAtByDb.set(dbKey, nowMs);
    }

    for (const transition of transitions) {
      try {
        const updated = await applyAnimeAutoCompleteUpdate(db, transition);
        if (updated) {
          result.updatedAnimeIds.push(transition.animeId as string | number);
        }
        await applyDubMatrixAutoCompleteUpdate(db, transition);
      } catch (rowErr) {
        console.warn('[AutoComplete DB Sync Row Notice]:', getErrorMessage(rowErr));
      }
    }

    if (result.updatedAnimeIds.length > 0) {
      invalidatePublicCatalogMemoryCaches(db as unknown as object);
    }
  } catch (err) {
    console.warn('[AutoComplete DB Sync Notice]:', getErrorMessage(err));
  }

  return result;
}

export async function getCachedFranchiseLinksMap(
  db: D1DatabaseLike
): Promise<Map<string, string>> {
  const dbKey = db as unknown as object;
  if (dbKey && typeof dbKey === 'object') {
    const cached = franchiseLinksCacheByDb.get(dbKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.map;
    }
  }
  const franchiseKeyByAnimeId = new Map<string, string>();
  try {
    const franchiseRes = await db
      .prepare(`SELECT anime_id, franchise_key FROM anime_franchise_links LIMIT 1000`)
      .all();
    for (const fRow of franchiseRes.results || []) {
      if (fRow.anime_id !== undefined && fRow.franchise_key) {
        franchiseKeyByAnimeId.set(String(fRow.anime_id), String(fRow.franchise_key));
      }
    }
    if (dbKey && typeof dbKey === 'object') {
      franchiseLinksCacheByDb.set(dbKey, {
        expiresAt: Date.now() + PUBLIC_CATALOG_MEMORY_TTL_MS,
        map: franchiseKeyByAnimeId,
      });
    }
  } catch {
    // Optional table in minimal test setups
  }
  return franchiseKeyByAnimeId;
}

export async function loadStarterCollectionsConfigFromDb(
  db: D1DatabaseLike | null | undefined
): Promise<StarterCollectionsConfig> {
  if (!db) return createDefaultStarterCollectionsConfig();
  try {
    const row = await db
      .prepare('SELECT setting_value, updated_at FROM app_settings WHERE setting_key = ?')
      .bind(STARTER_COLLECTIONS_SETTING_KEY)
      .first<{ setting_value?: string | null; updated_at?: string | null }>();
    if (!row?.setting_value) {
      return createDefaultStarterCollectionsConfig();
    }
    const parsed = parseStarterCollectionsConfigJson(row.setting_value);
    return {
      ...parsed,
      ...(row.updated_at && !parsed.updatedAt ? { updatedAt: row.updated_at } : {}),
    };
  } catch {
    return createDefaultStarterCollectionsConfig();
  }
}

export async function computeCatalogSummary(
  db: D1DatabaseLike,
  includePending = false,
  fallbackTotalItems = 0,
  adminCatalog = false
): Promise<Record<string, unknown> | undefined> {
  try {
    const dbKey = db as unknown as object;
    const cacheVariant = `${adminCatalog ? 'admin' : includePending ? 'all' : 'public'}`;
    if (!adminCatalog && !includePending && dbKey && typeof dbKey === 'object') {
      const scopedMap = catalogSummaryCacheByDb.get(dbKey);
      const hit = scopedMap?.get(cacheVariant);
      if (hit && Date.now() < hit.expiresAt) {
        return hit.summary;
      }
    }

    const caps = await getAnimeModerationCapabilities(db);
    const publicLiveClause = buildPublicLiveSqlClause(caps);
    const adminCatalogClause = buildAdminCatalogSqlClause(caps);
    const releasedDubIds = await fetchReleasedDubMatrixAnimeIds(db, caps);
    const nonPurelyUpcomingClause = buildExcludePurelyUpcomingSqlClause(caps, releasedDubIds);
    const summaryWhere = adminCatalog
      ? `WHERE ${adminCatalogClause}`
      : includePending
        ? ''
        : `WHERE ${publicLiveClause}`;
    let aggRes: Record<string, unknown> | null = null;
    try {
      aggRes = await db
        .prepare(
          `SELECT
            COUNT(*) as paginationTotal,
            COALESCE(SUM(CASE WHEN ${nonPurelyUpcomingClause} THEN 1 ELSE 0 END), 0) as catalogCount,
            COALESCE(SUM(MAX(0, CASE WHEN upvotes > 0 THEN upvotes ELSE COALESCE(popularity, 0) END)), 0) as totalVotes,
            COALESCE(SUM(CASE
              WHEN ${SQL_IS_EFFECTIVELY_AIRING}
                AND LOWER(COALESCE(status, '')) NOT IN ('pending', 'rejected')
              THEN 1 ELSE 0 END), 0) as airingCount
          FROM anime ${summaryWhere}`
        )
        .first();
    } catch (aggErr) {
      if (!isMissingColumnError(aggErr)) throw aggErr;
      aggRes = await db
        .prepare(
          `SELECT
            COUNT(*) as paginationTotal,
            COUNT(*) as catalogCount,
            COALESCE(SUM(MAX(0, CASE WHEN upvotes > 0 THEN upvotes ELSE COALESCE(popularity, 0) END)), 0) as totalVotes,
            COALESCE(SUM(CASE
              WHEN ${SQL_IS_CANONICAL_AIRING}
                AND LOWER(COALESCE(status, '')) NOT IN ('pending', 'rejected')
              THEN 1 ELSE 0 END), 0) as airingCount
          FROM anime ${summaryWhere}`
        )
        .first();
    }

    let summaryCatalogRows: Record<string, unknown>[] = [];
    try {
      const fullRes = await db
        .prepare(
          `SELECT id, slug, languages, genres, status, airing_status, type, episodes_count, rating, platform, platforms_data
           FROM anime ${summaryWhere} LIMIT 1000`
        )
        .all();
      summaryCatalogRows = (fullRes?.results || []) as Record<string, unknown>[];
    } catch (fullErr) {
      if (!isMissingColumnError(fullErr)) throw fullErr;
      try {
        const midRes = await db
          .prepare(
            `SELECT id, slug, languages, genres, status, type, episodes_count, rating, platform
             FROM anime ${summaryWhere} LIMIT 1000`
          )
          .all();
        summaryCatalogRows = (midRes?.results || []) as Record<string, unknown>[];
      } catch (midErr) {
        if (!isMissingColumnError(midErr)) throw midErr;
        const langRows = await db
          .prepare(`SELECT languages FROM anime ${summaryWhere} LIMIT 1000`)
          .all();
        summaryCatalogRows = (langRows?.results || []) as Record<string, unknown>[];
      }
    }

    const langEntries = summaryCatalogRows.map((r) => ({
      languages: r.languages as string | string[] | null | undefined,
    }));
    const languagesList = extractUniqueLanguagesFromAnimeList(langEntries);
    const languageFilters = computeDynamicLanguageFilters(langEntries);

    const paginationTotal = aggRes
      ? Number(aggRes.paginationTotal ?? aggRes.totalAnime ?? 0)
      : fallbackTotalItems;
    const catalogCount =
      aggRes && aggRes.catalogCount !== undefined && aggRes.catalogCount !== null
        ? Number(aggRes.catalogCount)
        : paginationTotal;

    const summaryPayload: Record<string, unknown> = {
      totalAnime: adminCatalog || includePending ? paginationTotal : catalogCount,
      catalogCount,
      releasedTotal: catalogCount,
      paginationTotal,
      totalVotes: Number(aggRes?.totalVotes) || 0,
      airingCount: Number(aggRes?.airingCount) || 0,
      totalLanguages: languagesList.length,
      languagesList,
      languagesString: formatLanguagesBulletList(languagesList),
      languageFilters,
    };

    if (!adminCatalog && !includePending) {
      const starterConfig = await loadStarterCollectionsConfigFromDb(db);
      summaryPayload.starterCollections = computeStarterCollectionsSummaryPayload(
        summaryCatalogRows,
        starterConfig
      );
    }

    if (!adminCatalog && !includePending && dbKey && typeof dbKey === 'object') {
      let scopedMap = catalogSummaryCacheByDb.get(dbKey);
      if (!scopedMap) {
        scopedMap = new Map();
        catalogSummaryCacheByDb.set(dbKey, scopedMap);
      }
      scopedMap.set(cacheVariant, {
        expiresAt: Date.now() + PUBLIC_CATALOG_MEMORY_TTL_MS,
        summary: summaryPayload,
      });
    }

    return summaryPayload;
  } catch (err) {
    if (isD1QuotaError(err)) {
      throw err;
    }
    return undefined;
  }
}

interface PartnerEntry {
  name?: string;
  platform?: string;
  url?: string;
  languages?: string[];
  label?: string;
}

interface MixedEntry {
  type?: string;
  name?: string;
  episodes?: number | null;
  episodeCount?: number | null;
}

export async function handleAnimeRoutes(ctx: RouteContext): Promise<Response | null> {
  const { request, env, url, path, method, jsonResponse } = ctx;

  // 0a. GET /api/anime/summary (Dedicated lightweight catalog summary & language facet counts)
  if (method === 'GET' && (path === '/api/anime/summary' || path === '/api/anime/summary/')) {
    try {
      if (!env.DB) {
        return jsonResponse(
          {
            success: true,
            summary: {
              totalAnime: 0,
              catalogCount: 0,
              releasedTotal: 0,
              paginationTotal: 0,
              totalVotes: 0,
              airingCount: 0,
              totalLanguages: 0,
              languagesList: [],
              languagesString: '',
              languageFilters: [],
              starterCollections: computeStarterCollectionsSummaryPayload(
                [],
                createDefaultStarterCollectionsConfig()
              ),
            },
          },
          200,
          request
        );
      }
      const bypassSummaryCache = url.searchParams.has('_t') || url.searchParams.get('fresh') === '1';
      if (!bypassSummaryCache) {
        const cachedSummary = await kvGetJson<Record<string, unknown>>(env, KV_KEY_CATALOG_SUMMARY);
        if (cachedSummary) {
          return jsonResponse(cachedSummary, 200, request, {
            'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
            'X-Cache': 'HIT',
          });
        }
      }
      const summary = await computeCatalogSummary(env.DB, false, 0);
      const summaryPayload = {
        success: true,
        summary: summary || {
          totalAnime: 0,
          totalVotes: 0,
          airingCount: 0,
          totalLanguages: 0,
          languagesList: [],
          languagesString: '',
          languageFilters: [],
          starterCollections: computeStarterCollectionsSummaryPayload(
            [],
            await loadStarterCollectionsConfigFromDb(env.DB)
          ),
        },
      };
      if (!bypassSummaryCache) {
        await kvPutJson(env, KV_KEY_CATALOG_SUMMARY, summaryPayload);
      }
      return jsonResponse(
        summaryPayload,
        200,
        request,
        {
          'Cache-Control': bypassSummaryCache
            ? 'no-store'
            : 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
          ...(!bypassSummaryCache ? { 'X-Cache': 'MISS' } : {}),
        }
      );
    } catch (err) {
      if (isD1QuotaError(err)) {
        const staleSummary = await kvGetJson<Record<string, unknown>>(env, KV_KEY_CATALOG_SUMMARY);
        if (staleSummary) {
          return jsonResponse(staleSummary, 200, request, {
            'Cache-Control': 'public, max-age=60, s-maxage=300',
            'X-Cache': 'STALE-QUOTA-FALLBACK',
          });
        }
      }
      return safeInternalErrorResponse(jsonResponse, request, err, 'anime-summary');
    }
  }

  // 0b. GET /api/schedule (Dedicated lightweight airing simulcast schedule endpoint)
  if (method === 'GET' && (path === '/api/schedule' || path === '/api/schedule/')) {
    try {
      if (!env.DB) {
        return jsonResponse({ success: true, count: 0, data: [] }, 200, request);
      }
      const bypassScheduleCache = url.searchParams.has('_t') || url.searchParams.get('fresh') === '1';
      if (!bypassScheduleCache) {
        const cachedSchedule = await kvGetJson<Record<string, unknown>>(env, KV_KEY_SCHEDULE);
        if (cachedSchedule) {
          return jsonResponse(cachedSchedule, 200, request, {
            'Cache-Control': 'public, max-age=20, s-maxage=60, stale-while-revalidate=120',
            'X-Cache': 'HIT',
          });
        }
      }
      const scheduleCaps = await getAnimeModerationCapabilities(env.DB);
      const scheduleLiveClause = buildPublicLiveSqlClause(scheduleCaps);
      let rawRows: Record<string, unknown>[] = [];
      try {
        const res = await env.DB.prepare(
          `SELECT * FROM anime WHERE ${scheduleLiveClause} AND (${SQL_IS_EFFECTIVELY_AIRING} OR ${SQL_IS_CANONICAL_UPCOMING} OR ${SQL_HAS_PLATFORM_UPCOMING}) ORDER BY popularity DESC, id DESC LIMIT 160`
        ).all();
        rawRows = res.results || [];
      } catch (schedErr) {
        if (!isMissingColumnError(schedErr)) throw schedErr;
        const fallbackRes = await env.DB.prepare(
          `SELECT * FROM anime WHERE ${scheduleLiveClause} AND (${SQL_IS_CANONICAL_AIRING} OR ${SQL_IS_CANONICAL_UPCOMING}) ORDER BY popularity DESC, id DESC LIMIT 160`
        ).all();
        rawRows = fallbackRes.results || [];
      }
      const dubMatrixByAnimeId = new Map<string, Record<string, unknown>[]>();
      const scheduleAnimeIds = Array.from(
        new Set(
          rawRows
            .map((r) => (r.id !== undefined && r.id !== null ? String(r.id) : ''))
            .filter(Boolean)
        )
      );
      if (scheduleAnimeIds.length > 0) {
        try {
          const CHUNK_SIZE = 75;
          for (let i = 0; i < scheduleAnimeIds.length; i += CHUNK_SIZE) {
            const chunk = scheduleAnimeIds.slice(i, i + CHUNK_SIZE);
            const placeholders = chunk.map(() => '?').join(', ');
            const matrixRes = await env.DB.prepare(
              `SELECT anime_id, season_number, language_code, total_episodes, dubbed_episodes, availability_status, platform_name
               FROM anime_dub_matrix
               WHERE anime_id IN (${placeholders})
               ORDER BY season_number ASC, language_code ASC`
            )
              .bind(...chunk)
              .all();
            for (const mRow of matrixRes.results || []) {
              const key = String((mRow as Record<string, unknown>).anime_id ?? '');
              if (!key) continue;
              const existing = dubMatrixByAnimeId.get(key) || [];
              existing.push(mRow as Record<string, unknown>);
              dubMatrixByAnimeId.set(key, existing);
            }
          }
        } catch {
          // Safe fallback when anime_dub_matrix table is not present
        }
      }

      const scheduleNow = new Date();
      const rowsForDbSync = rawRows.map((row) => {
        const rowMatrix = dubMatrixByAnimeId.get(String(row.id ?? '')) || [];
        return rowMatrix.length > 0 ? { ...row, dub_matrix: rowMatrix } : row;
      });
      await syncAutoCompletedAnimeRowsToDb(env.DB, rowsForDbSync, scheduleNow);

      const weekEndIso = getScheduleDateForWeekday('Sunday', scheduleNow).isoDate;
      const results = rawRows
        .map((row) => {
          const { last_verified_date: _ignoredLastVerified, ...cleanRow } = row;
          const rowMatrix = dubMatrixByAnimeId.get(String(row.id ?? '')) || [];
          const cleanWithMatrix = rowMatrix.length > 0 ? { ...cleanRow, dub_matrix: rowMatrix } : cleanRow;
          const canonicalRow = normalizeAnimeStatusFields(cleanWithMatrix, scheduleNow);
          const parsedPartners = resolveAnimeStreamingPartners(canonicalRow, {
            defaultWhenEmpty: false,
            includePlatformNamesFallback: false,
          });
          const baseRow =
            parsedPartners.length === 0
              ? canonicalRow
              : {
                  ...canonicalRow,
                  streaming_partners: parsedPartners,
                  platforms_data: parsedPartners,
                  watch_providers: parsedPartners,
                };
          const hydratedRow = hydratePersistedAiringFields(baseRow);
          return rowMatrix.length > 0 ? { ...hydratedRow, dub_matrix: rowMatrix } : hydratedRow;
        })
        .filter((row) => {
          const rec = row as Record<string, unknown>;
          if (isEffectivelyAiring(rec, scheduleNow)) return true;
          if (isFinaleDayOnSchedule(rec, scheduleNow)) return true;
          const upcomingStart =
            getUpcomingPlatformEntries(rec, scheduleNow).find((p) => Boolean(p.airingStartDate))
              ?.airingStartDate ||
            (getEffectiveStatus(rec, scheduleNow) === 'Upcoming'
              ? extractEffectiveAiringStartDate(rec)
              : null);
          return Boolean(upcomingStart && upcomingStart <= weekEndIso);
        });
      const schedulePayload = {
        success: true,
        count: results.length,
        data: results,
      };
      if (!bypassScheduleCache) {
        await kvPutJson(env, KV_KEY_SCHEDULE, schedulePayload);
      }
      return jsonResponse(
        schedulePayload,
        200,
        request,
        {
          'Cache-Control': bypassScheduleCache
            ? 'no-store'
            : 'public, max-age=20, s-maxage=60, stale-while-revalidate=120',
          ...(!bypassScheduleCache ? { 'X-Cache': 'MISS' } : {}),
        }
      );
    } catch (err) {
      if (isD1QuotaError(err)) {
        const staleSchedule = await kvGetJson<Record<string, unknown>>(env, KV_KEY_SCHEDULE);
        if (staleSchedule) {
          return jsonResponse(staleSchedule, 200, request, {
            'Cache-Control': 'public, max-age=60, s-maxage=300',
            'X-Cache': 'STALE-QUOTA-FALLBACK',
          });
        }
      }
      return safeInternalErrorResponse(jsonResponse, request, err, 'anime-schedule', { data: [] });
    }
  }

  // 0. GET /api/anime/index, GET /api/anime/search-index OR GET /api/anime?mode=index (Lightweight full published catalog index)
  if (
    method === 'GET' &&
    (path === '/api/anime/index' ||
      path === '/api/anime/index/' ||
      path === '/api/anime/search-index' ||
      path === '/api/anime/search-index/' ||
      (path === '/api/anime' && url.searchParams.get('mode') === 'index'))
  ) {
    try {
      if (env.DB) {
        const bypassIndexCache = url.searchParams.has('_t') || url.searchParams.get('fresh') === '1';
        const dbObj = env.DB as unknown as object;
        if (!bypassIndexCache) {
          if (env.ANIDUB_CACHE) {
            const cachedIndexPayload = await kvGetJson<Record<string, unknown>>(
              env,
              KV_KEY_CATALOG_INDEX
            );
            if (cachedIndexPayload) {
              return jsonResponse(cachedIndexPayload, 200, request, {
                'Cache-Control': 'public, max-age=120, s-maxage=300, stale-while-revalidate=600',
                'X-Cache': 'HIT',
              });
            }
          } else if (dbObj && typeof dbObj === 'object') {
            const cachedIdx = catalogIndexCacheByDb.get(dbObj);
            if (cachedIdx && Date.now() < cachedIdx.expiresAt) {
              return jsonResponse(
                {
                  data: cachedIdx.data,
                  total: cachedIdx.data.length,
                  mode: 'index',
                },
                200,
                request,
                {
                  'Cache-Control': 'public, max-age=120, s-maxage=300, stale-while-revalidate=600',
                }
              );
            }
          }
        }

        const indexCaps = await getAnimeModerationCapabilities(env.DB);
        const indexLiveClause = buildPublicLiveSqlClause(indexCaps);
        const indexOrderSql = buildExploreDefaultOrderBySql(indexCaps);
        let rows: Record<string, unknown>[] = [];
        try {
          const res = await env.DB.prepare(
            `SELECT id, slug, title, cover_image, genres, languages, status, airing_status, rating, user_rating_avg, user_rating_count, type, year, platform, platforms_data, popularity, episodes_count, studio, mixed_entries
             FROM anime
             WHERE ${indexLiveClause}
             ${indexOrderSql}`
          ).all();
          rows = res.results || [];
        } catch (colErr) {
          if (!isMissingColumnError(colErr)) throw colErr;
          try {
            const midRes = await env.DB.prepare(
              `SELECT id, slug, title, cover_image, genres, languages, status, airing_status, rating, user_rating_avg, user_rating_count, type, year, platform, popularity, episodes_count, studio, mixed_entries
               FROM anime
               WHERE ${indexLiveClause}
               ${indexOrderSql}`
            ).all();
            rows = midRes.results || [];
          } catch (midErr) {
            if (!isMissingColumnError(midErr)) throw midErr;
            try {
              const basicRes = await env.DB.prepare(
                `SELECT id, slug, title, cover_image, genres, languages, status, airing_status, rating, type, year, platform, popularity, episodes_count
                 FROM anime
                 WHERE ${indexLiveClause}
                 ORDER BY LOWER(title) ASC`
              ).all();
              rows = basicRes.results || [];
            } catch (basicErr) {
              if (!isMissingColumnError(basicErr)) throw basicErr;
              const fallbackRes = await env.DB.prepare(
                `SELECT id, slug, title, cover_image, genres, languages, status, rating, type, year, platform, popularity
                 FROM anime
                 WHERE ${indexLiveClause}
                 ORDER BY LOWER(title) ASC`
              ).all();
              rows = fallbackRes.results || [];
            }
          }
        }

        const franchiseKeyByAnimeId = await getCachedFranchiseLinksMap(env.DB);

        const indexNow = new Date();
        // Lightweight D1 sync check: only re-fetch full rows for candidates that may have finished
        // and when this isolate hasn't synced in the last 15 minutes.
        const indexDbKey = env.DB as unknown as object;
        const lastIndexSyncAt =
          indexDbKey && typeof indexDbKey === 'object'
            ? autoCompleteSyncLastRunAtByDb.get(indexDbKey)
            : undefined;
        const isThrottleActive =
          lastIndexSyncAt !== undefined &&
          indexNow.getTime() - lastIndexSyncAt < AUTO_COMPLETE_DB_SYNC_INTERVAL_MS;
        if (!isThrottleActive) {
          const candidateIds = rows
            .filter((row) => {
              const rawC = resolveCanonicalAnimeStatus(row);
              if (rawC === 'Airing' || rawC === 'Upcoming') {
                return computeAutoCompleteTransitionForRow(row, indexNow) !== null;
              }
              const platLower =
                typeof row.platforms_data === 'string' ? row.platforms_data.toLowerCase() : '';
              return platLower.includes('"airing"') || platLower.includes('"upcoming"');
            })
            .map((row) => row.id)
            .filter((idVal) => idVal !== undefined && idVal !== null)
            .slice(0, 25);
          if (candidateIds.length > 0) {
            try {
              const placeholders = candidateIds.map(() => '?').join(', ');
              const fullCandidateRes = await env.DB.prepare(
                `SELECT * FROM anime WHERE id IN (${placeholders})`
              )
                .bind(...candidateIds)
                .all();
              await syncAutoCompletedAnimeRowsToDb(
                env.DB,
                fullCandidateRes.results || [],
                indexNow
              );
            } catch {
              // Ignore sync read errors on minimal schemas
            }
          }
        }

        const lightweight = rows
          .map((row) => {
            const rowRec = row as Record<string, unknown>;
            const effectiveStatus = getEffectiveStatus(rowRec, indexNow);
            const canonicalStatus =
              effectiveStatus === 'Airing' || effectiveStatus === 'Upcoming'
                ? effectiveStatus
                : 'Completed';
            const effectiveStartDate = extractEffectiveAiringStartDate(rowRec);
            const coverUrl = typeof row.cover_image === 'string' ? row.cover_image : '';
            const releaseYear = row.year ?? null;
            const fKey = franchiseKeyByAnimeId.get(String(row.id)) || null;
            const userRatingAvg = Number(row.user_rating_avg) || 0;
            const userRatingCount = Math.max(0, Math.floor(Number(row.user_rating_count) || 0));
            const formatCompactPlatform = (
              entry: ReturnType<typeof getAiringPlatformEntries>[number],
              statusVal: 'Airing' | 'Upcoming'
            ) => ({
              name: entry.name,
              status: statusVal,
              ...(entry.languages && entry.languages.length > 0 ? { languages: entry.languages } : {}),
              ...(entry.broadcastDay ? { broadcastDay: entry.broadcastDay } : {}),
              ...(entry.broadcastTime ? { broadcastTime: entry.broadcastTime } : {}),
              ...(entry.note ? { note: entry.note } : {}),
              ...(entry.episodeCount !== undefined && entry.episodeCount !== null
                ? { episodeCount: entry.episodeCount }
                : {}),
              ...(entry.currentEpisode !== undefined ? { currentEpisode: entry.currentEpisode } : {}),
              ...(entry.startEpisode !== undefined ? { startEpisode: entry.startEpisode } : {}),
              ...(entry.airingStartDate ? { airingStartDate: entry.airingStartDate } : {}),
              ...(entry.episodeOffset !== undefined ? { episodeOffset: entry.episodeOffset } : {}),
              ...(entry.episodesPerAir !== undefined && entry.episodesPerAir > 1
                ? { episodesPerAir: entry.episodesPerAir }
                : {}),
              ...(entry.seasonLabel ? { seasonLabel: entry.seasonLabel } : {}),
              ...(entry.entryIndex !== undefined ? { entryIndex: entry.entryIndex } : {}),
            });
            const airingPlatforms = [
              ...getAiringPlatformEntries(rowRec, indexNow).map((e) => formatCompactPlatform(e, 'Airing')),
              ...getUpcomingPlatformEntries(rowRec, indexNow).map((e) => formatCompactPlatform(e, 'Upcoming')),
            ];
            return {
              id: row.id,
              slug: row.slug || null,
              title: row.title,
              cover_url: coverUrl,
              cover_image: coverUrl,
              genres: row.genres || '',
              languages: row.languages || '',
              status: canonicalStatus,
              airing_status: canonicalStatus,
              ...(effectiveStartDate ? { airing_start_date: effectiveStartDate } : {}),
              rating: row.rating !== undefined && row.rating !== null ? Number(row.rating) : 0,
              user_rating_avg: userRatingAvg,
              user_rating_count: userRatingCount,
              type: row.type || 'TV Series',
              release_year: releaseYear,
              year: releaseYear,
              platform: row.platform || '',
              popularity: Number(row.popularity) || 0,
              episodes_count: row.episodes_count !== undefined ? row.episodes_count : null,
              studio: typeof row.studio === 'string' ? row.studio : '',
              ...(fKey ? { franchise_key: fKey } : {}),
              ...(row.mixed_entries !== undefined ? { mixed_entries: row.mixed_entries } : {}),
              ...(airingPlatforms.length > 0 ? { airing_platforms: airingPlatforms } : {}),
            };
          })
          .sort((a, b) => compareAnimeByExploreSort(a, b, 'default'));

        const indexPayload = {
          data: lightweight,
          total: lightweight.length,
          mode: 'index',
        };

        if (dbObj && typeof dbObj === 'object') {
          catalogIndexCacheByDb.set(dbObj, {
            expiresAt: Date.now() + PUBLIC_CATALOG_MEMORY_TTL_MS,
            data: lightweight,
          });
        }

        if (!bypassIndexCache) {
          await kvPutJson(env, KV_KEY_CATALOG_INDEX, indexPayload);
        }

        return jsonResponse(
          indexPayload,
          200,
          request,
          {
            'Cache-Control': bypassIndexCache
              ? 'no-store'
              : 'public, max-age=120, s-maxage=300, stale-while-revalidate=600',
            ...(!bypassIndexCache ? { 'X-Cache': 'MISS' } : {}),
          }
        );
      }

      return jsonResponse({ data: [], total: 0, mode: 'index' }, 200, request);
    } catch (err) {
      if (isD1QuotaError(err)) {
        const staleIndex = await kvGetJson<Record<string, unknown>>(env, KV_KEY_CATALOG_INDEX);
        if (staleIndex) {
          return jsonResponse(staleIndex, 200, request, {
            'Cache-Control': 'public, max-age=60, s-maxage=300',
            'X-Cache': 'STALE-QUOTA-FALLBACK',
          });
        }
      }
      return safeInternalErrorResponse(jsonResponse, request, err, 'anime-index', {
        data: [],
        total: 0,
        mode: 'index',
      });
    }
  }

  // 1. GET /api/anime (Catalog with server-side LIMIT/OFFSET pagination, filtering & search)
  if (path === '/api/anime' && method === 'GET') {
    try {
      const adminCatalog =
        url.searchParams.get('adminCatalog') === 'true' ||
        url.searchParams.get('adminCatalog') === '1';
      const includePending = !adminCatalog && url.searchParams.get('includePending') === 'true';
      if (includePending || adminCatalog) {
        const session = await getAdminAuth(request, env);
        if (!session.userId || !session.isAdmin) {
          return jsonResponse(
            {
              error:
                session.error ||
                (!session.userId
                  ? 'Unauthorized: Valid Clerk Admin session required to view pending/unpublished entries'
                  : 'Forbidden: Admin access required to view pending/unpublished entries'),
            },
            !session.userId ? 401 : 403,
            request
          );
        }
      }

      const { page, limit, offset } = parsePaginationQuery(url.searchParams, {
        defaultLimit: 12,
        maxLimit: includePending || adminCatalog ? 500 : 100,
      });

      const idsParam = url.searchParams.get('ids');
      const requestedIds = idsParam
        ? Array.from(
            new Set(
              idsParam
                .split(',')
                .map((s) => Number(s.trim()))
                .filter((n) => Number.isInteger(n) && n > 0)
            )
          ).slice(0, 200)
        : [];

      if (idsParam !== null && requestedIds.length === 0) {
        const emptyIdsMeta = buildPaginatedMeta(0, 1, 1);
        return jsonResponse(
          {
            data: [],
            meta: emptyIdsMeta,
            pagination: { page: 1, limit: 1, total: 0, totalPages: 1 },
          },
          200,
          request
        );
      }

      const genre = url.searchParams.get('genre');
      const language = url.searchParams.get('language');
      const platform = url.searchParams.get('platform');
      const platformsParam = url.searchParams.get('platforms');
      const animeType = url.searchParams.get('type');
      const status = url.searchParams.get('status');
      const episodeLength = url.searchParams.get('episodeLength');
      const minRatingRaw = url.searchParams.get('minRating');
      const minRating = minRatingRaw !== null && minRatingRaw !== '' ? Number(minRatingRaw) : 0;
      const fullyDubbed =
        url.searchParams.get('fullyDubbed') === 'true' ||
        url.searchParams.get('fullyDubbedOnly') === 'true';
      const verifiedOnly =
        url.searchParams.get('verifiedOnly') === 'true' ||
        url.searchParams.get('verified') === 'true';
      const freeLegal = url.searchParams.get('freeLegal') === 'true';
      const tvBroadcast = url.searchParams.get('tvBroadcast') === 'true';
      const rawSearch = url.searchParams.get('search') || url.searchParams.get('q');
      const search = rawSearch && !rawSearch.trim().toLowerCase().startsWith('/admin') ? rawSearch.trim() : '';
      const rawSortParam = (url.searchParams.get('sort') || '').trim().toLowerCase();
      const sort = rawSortParam || (adminCatalog || includePending ? 'id_desc' : 'default');
      const selectedMatrixLangCode =
        language &&
        language !== 'All' &&
        language !== 'All Languages' &&
        language.trim().toLowerCase() !== 'unverified'
          ? languageNameToCode(language).toLowerCase()
          : '';

      const wantsSummary =
        url.searchParams.get('include_summary') === '1' ||
        url.searchParams.get('include_summary') === 'true' ||
        url.searchParams.get('includeSummary') === '1' ||
        url.searchParams.get('includeSummary') === 'true';
      const localeParam = normalizeTranslationLocale(
        url.searchParams.get('locale') || url.searchParams.get('lang')
      );
      const bypassCatalogCache =
        includePending || adminCatalog || url.searchParams.has('_t') || url.searchParams.get('fresh') === '1';

      const isUnfilteredPublicCatalog =
        !bypassCatalogCache &&
        idsParam === null &&
        (!genre || genre === 'All' || genre === 'All Genres') &&
        (!language || language === 'All' || language === 'All Languages') &&
        (!platform || platform === 'All' || platform === 'All Platforms') &&
        (!platformsParam || !platformsParam.trim()) &&
        (!animeType || animeType === 'All' || animeType === 'All Types') &&
        (!status || status === 'All' || status === 'All Status') &&
        (!episodeLength || episodeLength === 'any') &&
        !(Number.isFinite(minRating) && minRating > 0) &&
        !fullyDubbed &&
        !verifiedOnly &&
        !freeLegal &&
        !tvBroadcast &&
        !search &&
        sort === 'default' &&
        (!localeParam || localeParam === 'en');
      const catalogKvKey = isUnfilteredPublicCatalog
        ? getCatalogKvKey(page, limit, wantsSummary)
        : null;
      let filteredCatalogKvKey: string | null = null;
      if (!bypassCatalogCache && !catalogKvKey && idsParam === null && !search && env.ANIDUB_CACHE) {
        const qver = await getCatalogQueryVersion(env);
        const normalizedParams = Array.from(url.searchParams.entries())
          .filter(([k]) => k !== '_t' && k !== 'fresh')
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => `${k}=${v.trim().toLowerCase()}`)
          .join('&');
        filteredCatalogKvKey = `cache:catalog:v${qver}:q:${normalizedParams || 'default'}`;
      }
      const activeCatalogKvKey = catalogKvKey || filteredCatalogKvKey;

      if (env.DB) {
        if (activeCatalogKvKey) {
          const cachedCatalog = await kvGetJson<Record<string, unknown>>(env, activeCatalogKvKey);
          if (cachedCatalog) {
            return jsonResponse(cachedCatalog, 200, request, {
              'Cache-Control': 'public, max-age=60, s-maxage=120, stale-while-revalidate=300',
              'X-Cache': 'HIT',
            });
          }
        }
        try {
          const catalogCaps = await getAnimeModerationCapabilities(env.DB);
          const basePublishedClause = buildPublicLiveSqlClause(catalogCaps);
          const adminCatalogClause = buildAdminCatalogSqlClause(catalogCaps);

          if (requestedIds.length > 0) {
            const placeholders = requestedIds.map(() => '?').join(', ');
            const idsWhere = adminCatalog
              ? `WHERE ${adminCatalogClause} AND id IN (${placeholders})`
              : includePending
                ? `WHERE id IN (${placeholders})`
                : `WHERE ${basePublishedClause} AND id IN (${placeholders})`;
            const dataRes = await env.DB.prepare(`SELECT * FROM anime ${idsWhere}`)
              .bind(...requestedIds)
              .all();
            const batchNow = new Date();
            await syncAutoCompletedAnimeRowsToDb(env.DB, dataRes.results || [], batchNow);
            const rowMap = new Map<number, Record<string, unknown>>();
            for (const row of dataRes.results || []) {
              const { last_verified_date: _ignoredLastVerified, ...cleanRow } = row;
              const canonicalRow = normalizeAnimeStatusFields(cleanRow, batchNow);
              const parsedPartners = resolveAnimeStreamingPartners(canonicalRow, {
                defaultWhenEmpty: false,
                includePlatformNamesFallback: false,
              });
              const normalizedRow =
                parsedPartners.length === 0
                  ? canonicalRow
                  : {
                      ...canonicalRow,
                      streaming_partners: parsedPartners,
                      platforms_data: parsedPartners,
                      watch_providers: parsedPartners,
                    };
              rowMap.set(Number(row.id), hydratePersistedAiringFields(normalizedRow));
            }
            const orderedResults = requestedIds
              .map((idNum) => rowMap.get(idNum))
              .filter((item): item is Record<string, unknown> => Boolean(item));
            const batchMeta = buildPaginatedMeta(orderedResults.length, 1, Math.max(1, orderedResults.length));
            return jsonResponse(
              {
                data: orderedResults,
                meta: batchMeta,
                pagination: {
                  page: 1,
                  limit: batchMeta.limit,
                  total: orderedResults.length,
                  totalPages: 1,
                },
              },
              200,
              request,
              { 'Cache-Control': 'no-store' }
            );
          }

          const whereClauses: string[] = [];
          const params: unknown[] = [];

          if (adminCatalog) {
            whereClauses.push(adminCatalogClause);
          } else if (!includePending) {
            whereClauses.push(basePublishedClause);
          }

          if (language && language !== 'All' && language !== 'All Languages') {
            if (language.trim().toLowerCase() === 'unverified') {
              whereClauses.push("TRIM(COALESCE(languages, '')) = ''");
            } else if (!verifiedOnly && !fullyDubbed) {
              const langPatterns = buildLanguageLikePatterns(language);
              if (langPatterns.length > 0) {
                const langOr = langPatterns.map(() => "LOWER(COALESCE(languages, '')) LIKE ?").join(' OR ');
                whereClauses.push(`(${langOr})`);
                params.push(...langPatterns);
              }
            }
          }

          if (genre && genre !== 'All' && genre !== 'All Genres') {
            whereClauses.push("LOWER(COALESCE(genres, '')) LIKE ?");
            params.push(`%${genre.trim().toLowerCase()}%`);
          }

          if (platform && platform !== 'All' && platform !== 'All Platforms') {
            const platAliases = getPlatformSqlAliases(platform);
            const platOr = platAliases
              .map(
                () =>
                  "LOWER(COALESCE(platform, '') || ' ' || COALESCE(platforms_data, '') || ' ' || COALESCE(streaming_partners, '')) LIKE ?"
              )
              .join(' OR ');
            whereClauses.push(`(${platOr})`);
            params.push(...platAliases.map((a) => `%${a}%`));
          }

          if (platformsParam && platformsParam.trim()) {
            const requestedPlatforms = platformsParam
              .split(',')
              .map((p) => p.trim())
              .filter(Boolean);
            const allAliases = Array.from(
              new Set(requestedPlatforms.flatMap((p) => getPlatformSqlAliases(p)))
            );
            if (allAliases.length > 0) {
              const multiOr = allAliases
                .map(
                  () =>
                    "LOWER(COALESCE(platform, '') || ' ' || COALESCE(platforms_data, '') || ' ' || COALESCE(streaming_partners, '')) LIKE ?"
                )
                .join(' OR ');
              whereClauses.push(`(${multiOr})`);
              params.push(...allAliases.map((a) => `%${a}%`));
            }
          }

          if (animeType && animeType !== 'All' && animeType !== 'All Types') {
            const normType = animeType.trim().toLowerCase();
            if (normType === 'movies' || normType === 'movie') {
              whereClauses.push("LOWER(COALESCE(type, 'TV Series')) LIKE ?");
              params.push('%movie%');
            } else {
              whereClauses.push("LOWER(COALESCE(type, 'TV Series')) LIKE ?");
              params.push(`%${normType}%`);
            }
          }

          if (status && status !== 'All' && status !== 'All Status') {
            const normStatus = status.trim().toLowerCase();
            if (normStatus === 'airing' || normStatus === 'ongoing' || normStatus === 'simulcast') {
              whereClauses.push(`${SQL_IS_EFFECTIVELY_AIRING} AND LOWER(COALESCE(status, '')) != 'pending'`);
            } else if (normStatus === 'upcoming') {
              whereClauses.push(`${SQL_IS_CANONICAL_UPCOMING} AND LOWER(COALESCE(status, '')) != 'pending'`);
            } else if (normStatus === 'completed' || normStatus === 'finished') {
              whereClauses.push(SQL_IS_CANONICAL_COMPLETED);
            } else {
              whereClauses.push("(LOWER(COALESCE(airing_status, '')) = ? OR LOWER(COALESCE(status, '')) = ?)");
              params.push(normStatus, normStatus);
            }
          }

          if (episodeLength && episodeLength !== 'any') {
            if (episodeLength === '1-13') {
              whereClauses.push('COALESCE(episodes_count, 0) >= 1 AND COALESCE(episodes_count, 0) <= 13');
            } else if (episodeLength === '14-26') {
              whereClauses.push('COALESCE(episodes_count, 0) >= 14 AND COALESCE(episodes_count, 0) <= 26');
            } else if (episodeLength === '27-100') {
              whereClauses.push('COALESCE(episodes_count, 0) >= 27 AND COALESCE(episodes_count, 0) <= 100');
            } else if (episodeLength === '100+') {
              whereClauses.push('COALESCE(episodes_count, 0) >= 100');
            }
          }

          if (Number.isFinite(minRating) && minRating > 0) {
            whereClauses.push('COALESCE(rating, 0) >= ?');
            params.push(minRating);
          }

          if (verifiedOnly || fullyDubbed) {
            const matrixConditions: string[] = [];
            const matrixParams: unknown[] = [];
            if (verifiedOnly && fullyDubbed) {
              matrixConditions.push("availability_status = 'complete'");
              matrixConditions.push('dubbed_episodes = total_episodes');
              matrixConditions.push('total_episodes > 0');
            } else if (fullyDubbed) {
              matrixConditions.push("availability_status = 'complete'");
              matrixConditions.push('dubbed_episodes = total_episodes');
              matrixConditions.push('total_episodes > 0');
            } else {
              matrixConditions.push(
                "availability_status IN ('complete', 'partial', 'ongoing', 'discontinued', 'announced')"
              );
            }
            if (selectedMatrixLangCode) {
              matrixConditions.push('language_code = ?');
              matrixParams.push(selectedMatrixLangCode);
            }
            try {
              const matrixRes = await env.DB.prepare(
                `SELECT DISTINCT anime_id FROM anime_dub_matrix WHERE ${matrixConditions.join(' AND ')}`
              )
                .bind(...matrixParams)
                .all<{ anime_id?: unknown }>();
              const matchedIds = Array.from(
                new Set(
                  (matrixRes?.results || [])
                    .map((r) => Number(r.anime_id))
                    .filter((n) => Number.isInteger(n) && n > 0)
                )
              );
              if (matchedIds.length === 0) {
                whereClauses.push('1 = 0');
              } else {
                // Inline strictly validated positive integers (0 bound params) to stay well
                // under Cloudflare D1's 100-variable limit when combined with freeLegal/other
                // filters, while avoiding correlated EXISTS subqueries against anime_dub_matrix.
                const safeIdList = matchedIds.map((n) => String(Math.floor(n))).join(', ');
                whereClauses.push(`anime.id IN (${safeIdList})`);
              }
            } catch {
              whereClauses.push('1 = 0');
            }
          }

          if (freeLegal) {
            const freeOr = FREE_LEGAL_PLATFORM_PATTERNS.map(
              () =>
                "LOWER(COALESCE(platform, '') || ' ' || COALESCE(platforms_data, '') || ' ' || COALESCE(streaming_partners, '')) LIKE ?"
            ).join(' OR ');
            whereClauses.push(`(${freeOr})`);
            params.push(...FREE_LEGAL_PLATFORM_PATTERNS.map((p) => `%${p}%`));
          }

          if (tvBroadcast) {
            const platformHaystackExpr =
              "LOWER(COALESCE(platform, '') || ' ' || COALESCE(platforms_data, '') || ' ' || COALESCE(streaming_partners, ''))";
            const tvOr = TV_BROADCAST_PLATFORM_PATTERNS.map(
              () => `${platformHaystackExpr} LIKE ?`
            ).join(' OR ');
            const ottExclusions = [
              'crunchyroll',
              'netflix',
              'hotstar',
              'jiocinema',
              'prime video',
              'amazon',
              'anime times',
              'muse',
              'ani-one',
              'youtube',
              'sony liv',
              'sonyliv',
              'zee5',
              'bilibili',
              'hidive',
            ];
            const notOttAnd = ottExclusions
              .map(() => `${platformHaystackExpr} NOT LIKE ?`)
              .join(' AND ');
            whereClauses.push(`((${tvOr}) AND (${notOttAnd}))`);
            params.push(
              ...TV_BROADCAST_PLATFORM_PATTERNS.map((p) => `%${p}%`),
              ...ottExclusions.map((p) => `%${p}%`)
            );
          }

          const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
          let orderSql = buildExploreDefaultOrderBySql(catalogCaps, COMMUNITY_SORT_MIN_VOTES);
          if (sort === 'community' || sort === 'community_rated' || sort === 'user_rating') {
            orderSql = buildExploreDefaultOrderBySql(catalogCaps, 1);
          } else if (sort === 'rating' || sort === 'imdb' || sort === 'top_rated_imdb') {
            orderSql = 'ORDER BY COALESCE(rating, 0) DESC, LOWER(title) ASC, id DESC';
          } else if (sort === 'newest' || sort === 'release_year' || sort === 'year') {
            orderSql = 'ORDER BY COALESCE(year, 0) DESC, LOWER(title) ASC, id DESC';
          } else if (sort === 'title' || sort === 'a_to_z' || sort === 'az') {
            orderSql = 'ORDER BY LOWER(title) ASC, id DESC';
          } else if (sort === 'title_desc' || sort === 'z_to_a' || sort === 'za') {
            orderSql = 'ORDER BY LOWER(title) DESC, id DESC';
          } else if (sort === 'recently_added' || sort === 'latest' || sort === 'id_desc') {
            orderSql = 'ORDER BY id DESC';
          } else if (sort === 'id_asc') {
            orderSql = 'ORDER BY id ASC';
          } else if (sort === 'popularity') {
            orderSql = 'ORDER BY COALESCE(popularity, 0) DESC, LOWER(title) ASC, id DESC';
          }

          const releasedDubIdsForCatalog = await fetchReleasedDubMatrixAnimeIds(env.DB, catalogCaps);
          const nonPurelyUpcomingClause = buildExcludePurelyUpcomingSqlClause(
            catalogCaps,
            releasedDubIdsForCatalog
          );
          let totalItems = 0;
          let catalogCount = 0;
          let meta = buildPaginatedMeta(0, page, limit);
          let results: Record<string, unknown>[] = [];

          if (search) {
            // 100% Automatic Full-Catalog Search: evaluate all rows matching the non-search filters
            // (including purely Upcoming titles) using scoreAnimeMatch / rankAnimeSearchResults.
            let candidateRows: Record<string, unknown>[] = [];
            try {
              const allCandidatesRes = await env.DB.prepare(
                `SELECT anime.*, CASE WHEN ${nonPurelyUpcomingClause} THEN 1 ELSE 0 END AS __in_catalog_count FROM anime ${whereSql} ${orderSql} LIMIT 500`
              )
                .bind(...params)
                .all();
              candidateRows = allCandidatesRes.results || [];
            } catch (orderErr) {
              if (!isMissingColumnError(orderErr)) throw orderErr;
              const fallbackCandidatesRes = await env.DB.prepare(
                `SELECT * FROM anime ${whereSql} ORDER BY LOWER(title) ASC LIMIT 500`
              )
                .bind(...params)
                .all();
              candidateRows = fallbackCandidatesRes.results || [];
            }

            const franchiseKeyByAnimeId = await getCachedFranchiseLinksMap(env.DB);

            const translationsByAnimeId =
              localeParam && localeParam !== 'en' && candidateRows.length > 0
                ? await fetchPublishedTranslationsMap(
                    env.DB,
                    candidateRows.map((r) => String(r.id)),
                    localeParam
                  )
                : new Map();

            const catalogSearchNow = new Date();
            await syncAutoCompletedAnimeRowsToDb(env.DB, candidateRows, catalogSearchNow);

            const normalizedCandidates = candidateRows.map((row) => {
              const {
                last_verified_date: _ignoredLastVerified,
                __in_catalog_count: rawInCatalogCount,
                ...cleanRow
              } = row;
              const canonicalRow = normalizeAnimeStatusFields(cleanRow, catalogSearchNow);
              const parsedPartners = resolveAnimeStreamingPartners(canonicalRow, {
                defaultWhenEmpty: false,
                includePlatformNamesFallback: false,
              });
              const fKey = franchiseKeyByAnimeId.get(String(row.id));
              const userRatingAvg = Number(row.user_rating_avg) || 0;
              const userRatingCount = Math.max(0, Math.floor(Number(row.user_rating_count) || 0));
              const baseRow =
                parsedPartners.length === 0
                  ? {
                      ...canonicalRow,
                      user_rating_avg: userRatingAvg,
                      user_rating_count: userRatingCount,
                      ...(fKey ? { franchise_key: fKey } : {}),
                    }
                  : {
                      ...canonicalRow,
                      user_rating_avg: userRatingAvg,
                      user_rating_count: userRatingCount,
                      ...(fKey ? { franchise_key: fKey } : {}),
                      streaming_partners: parsedPartners,
                      platforms_data: parsedPartners,
                      watch_providers: parsedPartners,
                    };
              const hydratedRow = hydratePersistedAiringFields(baseRow);
              const localizedRow =
                !localeParam || localeParam === 'en'
                  ? hydratedRow
                  : mergePublishedTranslation(hydratedRow, translationsByAnimeId.get(String(row.id)), localeParam);
              return {
                ...localizedRow,
                __in_catalog_count: rawInCatalogCount,
              };
            });

            const ranked = rankAnimeSearchResults(
              normalizedCandidates as Array<Record<string, unknown> & SearchableAnimeRecord>,
              search,
              { sort }
            );
            totalItems = ranked.length;
            catalogCount = ranked.reduce((sum, row) => {
              const flag = (row as Record<string, unknown>).__in_catalog_count;
              if (flag === undefined || flag === null) return sum + 1;
              return sum + (Number(flag) ? 1 : 0);
            }, 0);
            meta = buildPaginatedMeta(totalItems, page, limit);
            results = ranked.slice(offset, offset + limit).map((row) => {
              const { __in_catalog_count: _stripFlag, ...cleanResult } = row as Record<string, unknown>;
              return cleanResult;
            });
          } else {
            let countRes: Record<string, unknown> | null = null;
            try {
              countRes = await env.DB.prepare(
                `SELECT COUNT(*) as total, COALESCE(SUM(CASE WHEN ${nonPurelyUpcomingClause} THEN 1 ELSE 0 END), 0) as catalogCount FROM anime ${whereSql}`
              )
                .bind(...params)
                .first();
            } catch (countErr) {
              if (!isMissingColumnError(countErr)) throw countErr;
              countRes = await env.DB.prepare(`SELECT COUNT(*) as total FROM anime ${whereSql}`)
                .bind(...params)
                .first();
            }
            totalItems = countRes ? Number(countRes.total ?? 0) : 0;
            catalogCount =
              countRes && countRes.catalogCount !== undefined && countRes.catalogCount !== null
                ? Number(countRes.catalogCount)
                : totalItems;
            meta = buildPaginatedMeta(totalItems, page, limit);

            if (totalItems > 0) {
              const queryParams = [...params, limit, offset];
              let rawRows: Record<string, unknown>[] = [];
              try {
                const dataRes = await env.DB.prepare(
                  `SELECT * FROM anime ${whereSql} ${orderSql} LIMIT ? OFFSET ?`
                )
                  .bind(...queryParams)
                  .all();
                rawRows = dataRes.results || [];
              } catch (orderErr) {
                if (!isMissingColumnError(orderErr)) throw orderErr;
                const fallbackDataRes = await env.DB.prepare(
                  `SELECT * FROM anime ${whereSql} ORDER BY LOWER(title) ASC LIMIT ? OFFSET ?`
                )
                  .bind(...queryParams)
                  .all();
                rawRows = fallbackDataRes.results || [];
              }

              const catalogListNow = new Date();
              await syncAutoCompletedAnimeRowsToDb(env.DB, rawRows, catalogListNow);

              const translationsByAnimeId =
                localeParam && localeParam !== 'en'
                  ? await fetchPublishedTranslationsMap(
                      env.DB,
                      rawRows.map((r) => String(r.id)),
                      localeParam
                    )
                  : new Map();
              results = rawRows.map((row) => {
                const { last_verified_date: _ignoredLastVerified, ...cleanRow } = row;
                const canonicalRow = normalizeAnimeStatusFields(cleanRow, catalogListNow);
                const parsedPartners = resolveAnimeStreamingPartners(canonicalRow, {
                  defaultWhenEmpty: false,
                  includePlatformNamesFallback: false,
                });
                const userRatingAvg = Number(row.user_rating_avg) || 0;
                const userRatingCount = Math.max(0, Math.floor(Number(row.user_rating_count) || 0));
                const baseRow =
                  parsedPartners.length === 0
                    ? {
                        ...canonicalRow,
                        user_rating_avg: userRatingAvg,
                        user_rating_count: userRatingCount,
                      }
                    : {
                        ...canonicalRow,
                        user_rating_avg: userRatingAvg,
                        user_rating_count: userRatingCount,
                        streaming_partners: parsedPartners,
                        platforms_data: parsedPartners,
                        watch_providers: parsedPartners,
                      };
                const hydratedRow = hydratePersistedAiringFields(baseRow);
                if (!localeParam || localeParam === 'en') return hydratedRow;
                return mergePublishedTranslation(hydratedRow, translationsByAnimeId.get(String(row.id)), localeParam);
              });
            }
          }

          let summary: Record<string, unknown> | undefined;
          if (wantsSummary) {
            summary = await computeCatalogSummary(env.DB, includePending, totalItems, adminCatalog);
          }

          const enrichedMeta = {
            ...meta,
            paginationTotal: totalItems,
            catalogCount,
            releasedTotal: catalogCount,
          };

          const catalogPayload = {
            data: results,
            paginationTotal: totalItems,
            catalogCount,
            releasedTotal: catalogCount,
            meta: enrichedMeta,
            pagination: {
              page: meta.currentPage,
              limit: meta.limit,
              total: meta.totalItems,
              paginationTotal: totalItems,
              catalogCount,
              releasedTotal: catalogCount,
              totalPages: meta.totalPages,
            },
            ...(summary ? { summary } : {}),
          };

          if (activeCatalogKvKey) {
            await kvPutJson(env, activeCatalogKvKey, catalogPayload);
          }

          return jsonResponse(
            catalogPayload,
            200,
            request,
            {
              'Cache-Control': bypassCatalogCache
                ? 'no-store'
                : 'public, max-age=60, s-maxage=120, stale-while-revalidate=300',
              ...(activeCatalogKvKey ? { 'X-Cache': 'MISS' } : {}),
            }
          );
        } catch (dbErr) {
          if (isD1QuotaError(dbErr)) {
            const fallbackPayload =
              (activeCatalogKvKey ? await kvGetJson<Record<string, unknown>>(env, activeCatalogKvKey) : null) ||
              (await kvGetJson<Record<string, unknown>>(env, KV_KEY_CATALOG));
            if (fallbackPayload) {
              return jsonResponse(fallbackPayload, 200, request, {
                'Cache-Control': 'public, max-age=60, s-maxage=300',
                'X-Cache': 'STALE-QUOTA-FALLBACK',
              });
            }
          }
          const errMeta = buildPaginatedMeta(0, page, limit);
          return safeInternalErrorResponse(jsonResponse, request, dbErr, 'anime-catalog', {
            data: [],
            paginationTotal: 0,
            catalogCount: 0,
            releasedTotal: 0,
            meta: {
              ...errMeta,
              paginationTotal: 0,
              catalogCount: 0,
              releasedTotal: 0,
            },
            pagination: {
              page: errMeta.currentPage,
              limit: errMeta.limit,
              total: 0,
              paginationTotal: 0,
              catalogCount: 0,
              releasedTotal: 0,
              totalPages: errMeta.totalPages,
            },
          });
        }
      }

      const emptyMeta = buildPaginatedMeta(0, page, limit);
      return jsonResponse(
        {
          data: [],
          meta: emptyMeta,
          pagination: {
            page: emptyMeta.currentPage,
            limit: emptyMeta.limit,
            total: 0,
            totalPages: emptyMeta.totalPages,
          },
        },
        200,
        request,
        {
          'Cache-Control': 'public, max-age=60, s-maxage=120, stale-while-revalidate=300',
        }
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'anime-catalog-outer');
    }
  }

  // 2. POST /api/anime (Admin creation)
  if (path === '/api/anime' && method === 'POST') {
    const session = await getAdminAuth(request, env);
    if (!session.userId) {
      return jsonResponse({ error: session.error || 'Unauthorized: Valid Clerk Admin session required' }, 401, request);
    }
    if (!session.isAdmin) {
      return jsonResponse({ error: 'Forbidden: Only the authorized Admin user can create anime entries' }, 403, request);
    }
    try {
      const body = (await request.json()) as Record<string, unknown>;
      if (!body.title || !String(body.title).trim()) {
        return jsonResponse({ error: 'Anime title is required' }, 400, request);
      }
      const coverCheck = validateExternalImageUrl(body.cover_image ?? body.poster_url ?? body.posterUrl, {
        required: false,
        fieldName: 'Cover Image URL',
      });
      if (!coverCheck.ok) {
        return jsonResponse({ error: coverCheck.error }, 400, request);
      }
      const bannerCheck = validateExternalImageUrl(body.banner_image ?? body.bannerUrl, {
        required: false,
        fieldName: 'Banner Image URL',
      });
      if (!bannerCheck.ok) {
        return jsonResponse({ error: bannerCheck.error }, 400, request);
      }
      const safeCoverUrl = coverCheck.url || '';
      const safeBannerUrl = bannerCheck.url || safeCoverUrl;

      let createdId: number | null = null;
      const incomingStatus = String(body.status || body.airing_status || '').trim();
      const resolvedType = String(body.type || body.Type || 'TV Series');
      const finalStatus =
        incomingStatus && incomingStatus.toLowerCase() !== 'pending'
          ? incomingStatus
          : resolvedType === 'Movie'
            ? 'Completed'
            : 'Airing';
      const finalSubmissionStatus = String(body.submissionStatus || 'approved');

      const hasExplicitPartnersInBody =
        body.streaming_partners !== undefined ||
        body.platforms_data !== undefined ||
        body.watch_providers !== undefined ||
        body.platform_links !== undefined ||
        body.streaming_links !== undefined ||
        (Array.isArray(body.platforms) && body.platforms.some((p) => p && typeof p === 'object'));
      const rawPartnersList = hasExplicitPartnersInBody
        ? resolveAnimeStreamingPartners(body, {
            defaultWhenEmpty: false,
            includePlatformNamesFallback: false,
          })
        : [];
      const rawMixed =
        body.mixed_entries !== undefined
          ? body.mixed_entries
          : body.mixedEntries !== undefined
            ? body.mixedEntries
            : null;
      const parsedCreateMixed = parseMixedEntriesArray(rawMixed);
      const parsedSeason = parseOptionalSeason(body);
      const parsedCreateLiveEp = parsePositiveLiveEpisodeInput(body.live_episode ?? body.liveEpisode);
      const isCreateAiring = /airing|ongoing|simulcast/i.test(finalStatus);
      const stampedCreate =
        isCreateAiring && (parsedSeason || parsedCreateLiveEp !== null)
          ? stampAiringDetailsIntoJsonFields({
              partners: rawPartnersList,
              mixedEntries: parsedCreateMixed,
              currentSeason: parsedSeason,
              liveEpisode: parsedCreateLiveEp,
              isAiring: true,
            })
          : { partners: rawPartnersList, mixedEntries: parsedCreateMixed };
      const normalizedPartners = stampedCreate.partners;
      const partnersJson = normalizedPartners.length > 0 ? JSON.stringify(normalizedPartners) : '';
      const resolvedWatchUrl = String(
        body.watch_url || normalizedPartners.find((p) => p.url)?.url || ''
      ).trim();
      const derivedPartnerLanguages = deriveAggregateLanguagesFromPartners(normalizedPartners);
      const resolvedLanguages =
        (typeof body.languages === 'string' && body.languages.trim()) ||
        (Array.isArray(body.languages) && body.languages.length > 0 ? body.languages.join(', ') : '') ||
        derivedPartnerLanguages ||
        '';

      const mixedJson =
        stampedCreate.mixedEntries.length > 0
          ? JSON.stringify(stampedCreate.mixedEntries)
          : rawMixed !== undefined && rawMixed !== null
            ? typeof rawMixed === 'string'
              ? rawMixed
              : JSON.stringify(rawMixed)
            : '';
      const episodesPerSeasonStr =
        body.episodes_per_season !== undefined
          ? String(body.episodes_per_season)
          : stampedCreate.mixedEntries.length > 0
            ? (stampedCreate.mixedEntries as MixedEntry[]).map((m) => m.episodes || m.episodeCount || 0).join('|')
            : '';

      const officialSourceCheck = validateOfficialSourceUrl(
        body.official_source_url ?? body.officialSourceUrl ?? body['Official Source Link'],
        'Official Source Link'
      );
      if (!officialSourceCheck.ok) {
        return jsonResponse({ error: officialSourceCheck.error }, 400, request);
      }
      const seasonEpisodeCount = normalizeSeasonEpisodeCount(body);
      const officialSourceUrl = officialSourceCheck.url || '';

      const parsedEpisodes = parseOptionalEpisodesCount(body);
      const broadcastDay = normalizeBroadcastScheduleDay(body);
      const broadcastTime = normalizeBroadcastTime(body);
      const partnerNamesFromBody = normalizedPartners.map((p) => p.name).filter(Boolean);
      const normalizedPlatform =
        normalizePlatformString(
          body.platform ??
            (Array.isArray(body.platforms) && body.platforms.every((p) => typeof p === 'string')
              ? body.platforms
              : partnerNamesFromBody.length > 0
                ? partnerNamesFromBody
                : '')
        ) || null;

      const parsedReleaseYear =
        parseInt(String(body.year ?? body.releaseYear ?? body.release_year ?? ''), 10) || 2026;
      const baseSlugInput = String(body.slug || body.title);
      let resolvedSlug = normalizeAnimeSlug(baseSlugInput);

      if (env.DB) {
        const existingSlugs = new Set<string>();
        try {
          const slugRows = await env.DB.prepare(
            'SELECT slug FROM anime WHERE LOWER(slug) LIKE LOWER(?)'
          )
            .bind(`${resolvedSlug}%`)
            .all<{ slug?: string }>();
          for (const r of slugRows?.results || []) {
            if (r?.slug) existingSlugs.add(String(r.slug).toLowerCase());
          }
        } catch {
          // Safe fallback if mock DB does not return slug list
        }
        resolvedSlug = pickUniqueSlugFromSet(baseSlugInput, existingSlugs, parsedReleaseYear);

        const finalIsPublished =
          body.is_published === false ||
          body.is_published === 0 ||
          finalSubmissionStatus.toLowerCase() === 'pending'
            ? 0
            : 1;

        const runPrimaryInsert = async (slugToUse: string) =>
          env.DB!.prepare(`
            INSERT INTO anime (title, slug, synopsis, cover_image, banner_image, rating, episodes_count, status, submissionStatus, season, year, genres, popularity, languages, platform, type, platforms_data, watch_url, studio, mixedEntries, mixed_entries, episodes_per_season, broadcast_day, broadcast_time, season_episode_count, official_source_url, approval_status, is_published, airing_status, streaming_partners)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
            .bind(
              body.title,
              slugToUse,
              body.synopsis || '',
              safeCoverUrl,
              safeBannerUrl,
              parseFloat(String(body.rating)) || 8.5,
              parsedEpisodes,
              finalStatus,
              finalSubmissionStatus,
              parsedSeason,
              parsedReleaseYear,
              body.genres || 'Action',
              0,
              resolvedLanguages,
              normalizedPlatform,
              resolvedType,
              partnersJson,
              resolvedWatchUrl,
              String(body.studio || 'Unknown Studio').trim() || 'Unknown Studio',
              mixedJson,
              mixedJson,
              episodesPerSeasonStr,
              broadcastDay,
              broadcastTime,
              seasonEpisodeCount,
              officialSourceUrl,
              finalSubmissionStatus,
              finalIsPublished,
              finalStatus,
              partnersJson
            )
            .run();

        const runFallbackInsert = async (slugToUse: string) =>
          env.DB!.prepare(`
            INSERT INTO anime (title, slug, synopsis, cover_image, banner_image, rating, episodes_count, status, submissionStatus, season, year, genres, popularity, languages, platform, type, platforms_data, watch_url, studio, mixedEntries, mixed_entries, episodes_per_season, approval_status, is_published, streaming_partners)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
            .bind(
              body.title,
              slugToUse,
              body.synopsis || '',
              safeCoverUrl,
              safeBannerUrl,
              parseFloat(String(body.rating)) || 8.5,
              parsedEpisodes,
              finalStatus,
              finalSubmissionStatus,
              parsedSeason,
              parsedReleaseYear,
              body.genres || 'Action',
              0,
              resolvedLanguages,
              normalizedPlatform,
              resolvedType,
              partnersJson,
              resolvedWatchUrl,
              String(body.studio || 'Unknown Studio').trim() || 'Unknown Studio',
              mixedJson,
              mixedJson,
              episodesPerSeasonStr,
              finalSubmissionStatus,
              finalIsPublished,
              partnersJson
            )
            .run();

        const runMinimalFallbackInsert = async (slugToUse: string) =>
          env.DB!.prepare(`
            INSERT INTO anime (title, slug, synopsis, cover_image, banner_image, rating, episodes_count, status, submissionStatus, season, year, genres, popularity, languages, platform, type, platforms_data, watch_url, studio, mixedEntries, mixed_entries, episodes_per_season, approval_status, is_published)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
            .bind(
              body.title,
              slugToUse,
              body.synopsis || '',
              safeCoverUrl,
              safeBannerUrl,
              parseFloat(String(body.rating)) || 8.5,
              parsedEpisodes,
              finalStatus,
              finalSubmissionStatus,
              parsedSeason,
              parsedReleaseYear,
              body.genres || 'Action',
              0,
              resolvedLanguages,
              normalizedPlatform,
              resolvedType,
              partnersJson,
              resolvedWatchUrl,
              String(body.studio || 'Unknown Studio').trim() || 'Unknown Studio',
              mixedJson,
              mixedJson,
              episodesPerSeasonStr,
              finalSubmissionStatus,
              finalIsPublished
            )
            .run();

        try {
          const insertRes = await runPrimaryInsert(resolvedSlug);
          createdId = insertRes.meta?.last_row_id || null;
        } catch (primaryInsertErr) {
          if (isSlugUniqueConstraintError(primaryInsertErr)) {
            existingSlugs.add(resolvedSlug);
            resolvedSlug = pickUniqueSlugFromSet(baseSlugInput, existingSlugs, parsedReleaseYear);
            const retryRes = await runPrimaryInsert(resolvedSlug);
            createdId = retryRes.meta?.last_row_id || null;
          } else if (isMissingColumnError(primaryInsertErr)) {
            try {
              const insertRes = await runFallbackInsert(resolvedSlug);
              createdId = insertRes.meta?.last_row_id || null;
            } catch (fallbackErr) {
              if (isSlugUniqueConstraintError(fallbackErr)) {
                existingSlugs.add(resolvedSlug);
                resolvedSlug = pickUniqueSlugFromSet(baseSlugInput, existingSlugs, parsedReleaseYear);
                const retryRes = await runFallbackInsert(resolvedSlug);
                createdId = retryRes.meta?.last_row_id || null;
              } else if (isMissingColumnError(fallbackErr)) {
                const retryRes = await runMinimalFallbackInsert(resolvedSlug);
                createdId = retryRes.meta?.last_row_id || null;
              } else {
                throw fallbackErr;
              }
            }
          } else {
            throw primaryInsertErr;
          }
        }
        if (createdId) {
          await syncAnimeFacets(env.DB, createdId, resolvedLanguages, normalizedPlatform);
          if (finalIsPublished === 1 || finalSubmissionStatus.toLowerCase() === 'approved') {
            try {
              await autoSyncAnimeDubMatrix(env.DB, {
                id: createdId,
                status: finalStatus,
                airing_status: finalStatus,
                type: resolvedType,
                languages: resolvedLanguages,
                platform: normalizedPlatform,
                watch_url: resolvedWatchUrl,
                platforms_data: normalizedPartners,
                episodes_count: parsedEpisodes,
                mixed_entries: rawMixed,
              });
            } catch (syncErr) {
              console.warn('[autoSyncAnimeDubMatrix create]:', syncErr);
            }
          }
        }
      }

      const tgMsg =
        `🔥 *NEW ANIME / DUB SUBMISSION ADDED*\n\n` +
        `📌 *Title:* ${body.title}\n` +
        `⭐ *Rating:* ${body.rating || 8.5}/10\n` +
        `📊 *Status:* ${finalStatus}\n` +
        `🎙 *Languages:* ${resolvedLanguages}\n` +
        `📺 *Platform:* ${normalizedPlatform || 'Not specified'}\n\n` +
        `💬 _"${String(body.synopsis || '').slice(0, 120)}"_`;
      await sendTelegramAlert(env, tgMsg);

      await recordAdminActivityLog(env.DB, {
        actor_email: session.email || session.userId,
        action_type: 'CREATE_ANIME',
        entity_type: 'anime',
        entity_id: String(createdId || body.title),
        summary: `Created anime "${String(body.title).trim()}" (${finalStatus})`,
        payload_json: {
          title: body.title,
          slug: resolvedSlug,
          status: finalStatus,
          languages: resolvedLanguages,
          platform: normalizedPlatform,
        },
      });

      invalidatePublicCatalogMemoryCaches(env.DB);
      const kvInvalidated = await invalidateAnimeKvCache(env, {
        animeIds: createdId ? [createdId] : [],
        slugs: [resolvedSlug],
        resolveFromDb: false,
      });

      return jsonResponse(
        {
          success: true,
          animeId: createdId,
          id: createdId,
          slug: resolvedSlug,
          status: finalStatus,
          airing_status: finalStatus,
          platform: normalizedPlatform,
          languages: resolvedLanguages,
          broadcast_day: broadcastDay,
          broadcast_time: broadcastTime,
          season_episode_count: seasonEpisodeCount,
          official_source_url: officialSourceUrl,
          platforms_data: normalizedPartners,
          streaming_partners: normalizedPartners,
          watch_providers: normalizedPartners,
        },
        201,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'anime-create');
    }
  }

  // 3. POST /api/anime/submit (Community submission with verified email & spam checks)
  if (path === '/api/anime/submit' && method === 'POST') {
    const session = await getAuth(request, env);
    if (!session.userId) {
      return jsonResponse({ error: 'Unauthorized: Active Clerk user session required to submit anime' }, 401, request);
    }

    const accountCheck = validateCommunitySubmissionAccount(session);
    if (!accountCheck.ok) {
      return jsonResponse({ error: accountCheck.error }, accountCheck.status, request);
    }

    try {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const validation = validateAndSanitizeCommunitySubmission(body);
      if (!validation.ok || !validation.data) {
        return jsonResponse({ error: validation.error || 'Invalid submission data' }, validation.status, request);
      }

      const submission = validation.data;
      const clientIp = extractClientIp(request);

      if (env.DB) {
        const existingAnime = await env.DB.prepare(
          'SELECT id FROM anime WHERE LOWER(title) = LOWER(?) OR slug = ? LIMIT 1'
        )
          .bind(submission.title, submission.slug)
          .first()
          .catch(() => null);

        if (existingAnime) {
          return jsonResponse(
            { error: 'This anime already exists or is already pending review in our database.' },
            409,
            request
          );
        }
      }

      const rateLimitCheck = await checkAndRecordSubmissionRateLimit({
        userId: session.userId,
        clientIp,
        titleSlug: submission.slug,
        db: env.DB,
        isAdmin: session.isAdmin,
      });

      if (!rateLimitCheck.ok) {
        const rlHeaders: Record<string, string> = {
          'X-RateLimit-Limit': '3',
          'X-RateLimit-Remaining': '0',
          ...(rateLimitCheck.retryAfterSeconds
            ? { 'Retry-After': String(rateLimitCheck.retryAfterSeconds) }
            : {}),
        };
        return jsonResponse(
          { success: false, code: 'RATE_LIMITED', error: rateLimitCheck.error },
          rateLimitCheck.status,
          request,
          rlHeaders
        );
      }

      let createdId: number | null = null;
      if (env.DB) {
        // Ensure NOT NULL D1 columns (cover_image, banner_image, genres) always receive safe strings ('' when omitted)
        const safeCover = submission.cover_image ?? '';
        const safeBanner = submission.banner_image ?? safeCover;
        const safeGenres = submission.genres ?? '';
        try {
          const insertRes = await env.DB.prepare(`
            INSERT INTO anime (title, slug, synopsis, cover_image, banner_image, rating, episodes_count, status, submissionStatus, approval_status, is_published, season, year, genres, popularity, languages, platform, type, studio, broadcast_day, broadcast_time, watch_url, streaming_partners, platforms_data, mixed_entries, episodes_per_season)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', 'pending', 0, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
            .bind(
              submission.title,
              submission.slug,
              submission.synopsis,
              safeCover,
              safeBanner,
              submission.rating,
              submission.episodes_count,
              submission.season,
              submission.year,
              safeGenres,
              submission.languages,
              submission.platform,
              submission.type,
              submission.studio,
              submission.broadcast_day,
              submission.broadcast_time,
              submission.watch_url,
              submission.streaming_partners,
              submission.streaming_partners,
              submission.mixed_entries,
              submission.episodes_per_season
            )
            .run();
          createdId = insertRes.meta?.last_row_id || null;
        } catch (submitErr) {
          if (!isMissingColumnError(submitErr)) {
            throw submitErr;
          }
          try {
            const insertRes = await env.DB.prepare(`
              INSERT INTO anime (title, slug, synopsis, cover_image, banner_image, rating, episodes_count, status, submissionStatus, approval_status, is_published, season, year, genres, popularity, languages, platform, type, studio, broadcast_day, broadcast_time)
              VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', 'pending', 0, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
            `)
              .bind(
                submission.title,
                submission.slug,
                submission.synopsis,
                safeCover,
                safeBanner,
                submission.rating,
                submission.episodes_count,
                submission.season,
                submission.year,
                safeGenres,
                submission.languages,
                submission.platform,
                submission.type,
                submission.studio,
                submission.broadcast_day,
                submission.broadcast_time
              )
              .run();
            createdId = insertRes.meta?.last_row_id || null;
          } catch (fallbackErr) {
            if (!isMissingColumnError(fallbackErr)) {
              throw fallbackErr;
            }
            const insertRes = await env.DB.prepare(`
              INSERT INTO anime (title, slug, synopsis, cover_image, banner_image, rating, episodes_count, status, submissionStatus, approval_status, is_published, season, year, genres, popularity, languages, platform, type, studio)
              VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', 'pending', 0, ?, ?, ?, 0, ?, ?, ?, ?)
            `)
              .bind(
                submission.title,
                submission.slug,
                submission.synopsis,
                safeCover,
                safeBanner,
                submission.rating,
                submission.episodes_count,
                submission.season,
                submission.year,
                safeGenres,
                submission.languages,
                submission.platform,
                submission.type,
                submission.studio
              )
              .run();
            createdId = insertRes.meta?.last_row_id || null;
          }
        }
        if (createdId) {
          await syncAnimeFacets(env.DB, createdId, submission.languages, submission.platform);
        }
      }

      return jsonResponse(
        {
          success: true,
          id: createdId,
          message: 'Anime submitted successfully for admin review.',
          submissionStatus: 'pending',
          broadcast_day: submission.broadcast_day,
          broadcast_time: submission.broadcast_time,
        },
        201,
        request
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'anime-submit');
    }
  }

  // 4. GET / PUT / PATCH / DELETE /api/anime/:id
  const animeIdMatch = path.match(/^\/api\/anime\/([0-9a-zA-Z_-]+)\/?$/);
  if (animeIdMatch) {
    const id = animeIdMatch[1];
    if (method === 'GET') {
      try {
        if (env.DB) {
          const session = await getAuth(request, env);
          const cleanLookup = decodeURIComponent(id).trim();
          const detailLocaleParam = normalizeTranslationLocale(
            url.searchParams.get('locale') || url.searchParams.get('lang')
          );
          const isPublicDetailKvCacheable =
            !session.isAdmin &&
            !url.searchParams.get('fresh') &&
            !url.searchParams.has('_t') &&
            (!detailLocaleParam || detailLocaleParam === 'en');

          if (isPublicDetailKvCacheable && cleanLookup) {
            const cachedDetail = await kvGetJson<Record<string, unknown>>(
              env,
              getAnimeDetailKvKey(cleanLookup)
            );
            if (cachedDetail) {
              return jsonResponse(cachedDetail, 200, request, {
                'Cache-Control': 'no-cache',
                'X-Cache': 'HIT',
              });
            }
          }

          const detailCaps = await getAnimeModerationCapabilities(env.DB);
          const detailLiveClause = buildPublicLiveSqlClause(detailCaps);
          const primaryQuery = session.isAdmin
            ? 'SELECT * FROM anime WHERE id = ? OR slug = ? LIMIT 1'
            : `SELECT * FROM anime WHERE (id = ? OR slug = ?) AND ${detailLiveClause} LIMIT 1`;
          let anime = await env.DB.prepare(primaryQuery).bind(cleanLookup, cleanLookup).first();
          if (!anime && cleanLookup) {
            const ciQuery = session.isAdmin
              ? 'SELECT * FROM anime WHERE LOWER(slug) = LOWER(?) LIMIT 1'
              : `SELECT * FROM anime WHERE LOWER(slug) = LOWER(?) AND ${detailLiveClause} LIMIT 1`;
            anime = await env.DB.prepare(ciQuery).bind(cleanLookup).first();
          }
          if (anime) {
            const hasAuthoritativePlatformsData = hasExplicitPlatformsData(anime);
            const streamingPartners = resolveAnimeStreamingPartners(anime, {
              defaultWhenEmpty: false,
              includePlatformNamesFallback: false,
              authoritativeOnly: true,
            });
            let dubMatrixRows: Record<string, unknown>[] = [];
            try {
              const matrixRes = await env.DB.prepare(
                'SELECT * FROM anime_dub_matrix WHERE anime_id = ? ORDER BY season_number ASC, language_code ASC'
              )
                .bind(String(anime.id))
                .all<Record<string, unknown>>();
              dubMatrixRows = matrixRes.results || [];
            } catch {
              // Safe fallback if anime_dub_matrix table does not exist
              dubMatrixRows = [];
            }

            if (
              !hasAuthoritativePlatformsData &&
              dubMatrixRows.length > 0 &&
              (streamingPartners.length === 0 || streamingPartners.some((p) => !p.url))
            ) {
              for (const mRow of dubMatrixRows) {
                const mPlat = matchCanonicalPlatformName(
                  typeof mRow.platform_name === 'string' ? mRow.platform_name : undefined
                );
                const mUrl = String(mRow.source_url || '').trim();
                if (!mPlat || !mUrl) continue;
                const mUrlKey = normalizeStreamingPartnerUrlKey(mUrl);
                const alreadyHasUrl = streamingPartners.some(
                  (p) => normalizeStreamingPartnerUrlKey(p.url) === mUrlKey
                );
                if (alreadyHasUrl) continue;
                const emptyMatch = streamingPartners.find(
                  (p) =>
                    !p.url &&
                    matchCanonicalPlatformName(p.name).toLowerCase() === mPlat.toLowerCase()
                );
                if (emptyMatch) {
                  emptyMatch.url = mUrl;
                } else if (
                  !streamingPartners.some(
                    (p) => matchCanonicalPlatformName(p.name).toLowerCase() === mPlat.toLowerCase()
                  )
                ) {
                  streamingPartners.push({
                    name: mPlat,
                    platform: mPlat,
                    url: mUrl,
                    languages: [],
                  });
                }
              }
            }
            let mixedEntries: MixedEntry[] = [];
            const rawMixed = anime.mixed_entries || anime.mixedEntries;
            if (rawMixed) {
              try {
                mixedEntries = typeof rawMixed === 'string' ? (JSON.parse(rawMixed) as MixedEntry[]) : (rawMixed as MixedEntry[]);
              } catch {
                mixedEntries = [];
              }
            }
            const episodes = await env.DB.prepare('SELECT * FROM episodes WHERE anime_id = ? ORDER BY episode_number ASC')
              .bind(anime.id)
              .all();
            let reviewRows: Record<string, unknown>[] = [];
            try {
              const reviewsRes = await env.DB.prepare(
                'SELECT id, anime_id, user_id, user_name, user_avatar, rating, language, comment, is_spoiler, created_at FROM reviews WHERE anime_id = ? ORDER BY id DESC'
              )
                .bind(anime.id)
                .all();
              reviewRows = (reviewsRes.results || []).map((r) => ({
                ...r,
                is_spoiler: Boolean(r.is_spoiler),
                spoilers: Boolean(r.is_spoiler),
              }));
            } catch (revErr) {
              if (!isMissingColumnError(revErr)) throw revErr;
              const fallbackReviews = await env.DB.prepare(
                'SELECT id, anime_id, user_id, user_name, user_avatar, rating, language, comment, created_at FROM reviews WHERE anime_id = ? ORDER BY id DESC'
              )
                .bind(anime.id)
                .all();
              reviewRows = (fallbackReviews.results || []).map((r) => ({
                ...r,
                is_spoiler: false,
                spoilers: false,
              }));
            }

            let franchiseEntries: Record<string, unknown>[] = [];
            const rawFranchiseId = typeof anime.franchise_id === 'string' ? anime.franchise_id.trim() : '';
            if (rawFranchiseId) {
              try {
                const franchiseRes = await env.DB.prepare(
                  `SELECT id, title, slug, cover_image, year, type, languages, relation_type, sequence_number, status
                   FROM anime
                   WHERE LOWER(TRIM(franchise_id)) = LOWER(TRIM(?)) AND ${detailLiveClause}
                   ORDER BY COALESCE(sequence_number, 9999) ASC, COALESCE(year, 9999) ASC, id ASC`
                )
                  .bind(rawFranchiseId)
                  .all();
                franchiseEntries = (franchiseRes.results || []).map((entry) => ({
                  id: entry.id,
                  title: entry.title,
                  slug: entry.slug,
                  cover_image: entry.cover_image,
                  year: entry.year,
                  type: entry.type,
                  languages: entry.languages,
                  relation_type: entry.relation_type || 'Main series',
                  sequence_number: entry.sequence_number ?? null,
                  status: entry.status,
                }));
              } catch {
                franchiseEntries = [];
              }
            }

            let communityRating = 0;
            let communityVotes = 0;
            try {
              const statsRes = await env.DB.prepare(
                'SELECT AVG(rating) as average_score, COUNT(rating) as total_votes FROM user_ratings WHERE anime_id = ?'
              )
                .bind(anime.id)
                .first();
              if (statsRes) {
                communityRating = statsRes.average_score != null ? Number(Number(statsRes.average_score).toFixed(1)) : 0;
                communityVotes = Number(statsRes.total_votes || 0);
              }
            } catch {
              // Optional rating aggregate fallback
            }

            const detailNow = new Date();
            const detailSyncRow =
              dubMatrixRows.length > 0 ? { ...anime, dub_matrix: dubMatrixRows } : anime;
            await syncAutoCompletedAnimeRowsToDb(env.DB, [detailSyncRow], detailNow);

            const { last_verified_date: rawLegacyVerifiedDate, ...cleanAnimeRaw } = anime;
            const cleanAnimeWithMatrix =
              dubMatrixRows.length > 0 ? { ...cleanAnimeRaw, dub_matrix: dubMatrixRows } : cleanAnimeRaw;
            const cleanAnime = normalizeAnimeStatusFields(cleanAnimeWithMatrix, detailNow);
            if ('dub_matrix' in cleanAnime && !('dub_matrix' in cleanAnimeRaw)) {
              delete (cleanAnime as Record<string, unknown>).dub_matrix;
            }
            const resolvedLastVerified =
              (typeof anime.last_verified_at === 'string' && anime.last_verified_at.trim()) ||
              (typeof rawLegacyVerifiedDate === 'string' && rawLegacyVerifiedDate.trim()) ||
              (typeof anime.updated_at === 'string' && anime.updated_at.trim()) ||
              (typeof anime.created_at === 'string' && anime.created_at.trim()) ||
              null;

            const localeParam = detailLocaleParam;
            let publishedTranslation = null;
            if (localeParam && localeParam !== 'en') {
              const trMap = await fetchPublishedTranslationsMap(env.DB, [String(anime.id)], localeParam);
              publishedTranslation = trMap.get(String(anime.id)) || null;
            }

            const basePayload = hydratePersistedAiringFields({
              ...cleanAnime,
              last_verified_at: resolvedLastVerified,
              franchise_id: rawFranchiseId || '',
              relation_type: anime.relation_type || '',
              sequence_number: anime.sequence_number ?? null,
              franchise_entries: franchiseEntries,
              streaming_partners: streamingPartners,
              platforms_data: streamingPartners,
              watch_providers: streamingPartners,
              dub_matrix: dubMatrixRows,
              mixed_entries: mixedEntries,
              mixedEntries,
              episodes: episodes.results || [],
              reviews: reviewRows,
              average_score: communityRating,
              averageScore: communityRating,
              community_rating: communityRating,
              communityRating,
              total_votes: communityVotes,
              totalVotes: communityVotes,
              community_votes: communityVotes,
              communityVotes,
            });

            const finalPayload =
              localeParam && localeParam !== 'en'
                ? mergePublishedTranslation(basePayload, publishedTranslation, localeParam)
                : basePayload;

            if (isPublicDetailKvCacheable) {
              const keysToStore = new Set<string>();
              if (anime.id !== undefined && anime.id !== null && String(anime.id).trim()) {
                keysToStore.add(getAnimeDetailKvKey(String(anime.id)));
              }
              if (typeof anime.slug === 'string' && anime.slug.trim()) {
                keysToStore.add(getAnimeDetailKvKey(anime.slug));
              }
              if (cleanLookup) {
                keysToStore.add(getAnimeDetailKvKey(cleanLookup));
              }
              await Promise.all(
                Array.from(keysToStore).map((k) => kvPutJson(env, k, finalPayload))
              );
            }

            return jsonResponse(
              finalPayload,
              200,
              request,
              {
                'Cache-Control': url.searchParams.get('fresh') ? 'no-store' : 'no-cache',
                ...(isPublicDetailKvCacheable ? { 'X-Cache': 'MISS' } : {}),
              }
            );
          }
        }
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'anime-detail');
      }

      return jsonResponse({ error: 'Anime not found' }, 404, request);
    }

    if (method === 'PUT' || method === 'PATCH') {
      const session = await getAdminAuth(request, env);
      if (!session.userId) {
        return jsonResponse({ error: session.error || 'Unauthorized: Valid Clerk Admin session required' }, 401, request);
      }
      if (!session.isAdmin) {
        return jsonResponse({ error: 'Forbidden: Only the authorized Admin user can update anime entries' }, 403, request);
      }
      if (env.DB) {
        try {
          const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
          const existingRecordBeforeUpdate = await env.DB.prepare('SELECT * FROM anime WHERE id = ? OR slug = ? LIMIT 1')
            .bind(id, id)
            .first<Record<string, unknown>>()
            .catch(() => null);

          if (body.expected_updated_at && existingRecordBeforeUpdate) {
            const dbTimestamp = String(
              existingRecordBeforeUpdate.updated_at || existingRecordBeforeUpdate.last_verified_at || ''
            ).trim();
            const conflictCheck = checkOptimisticConcurrencyConflict(
              String(body.expected_updated_at),
              dbTimestamp
            );
            if (conflictCheck.conflict) {
              return jsonResponse(
                {
                  error: 'Conflict: This anime was modified in another session since you loaded it. Please review or reload the latest version before saving.',
                  conflict: true,
                  expectedUpdatedAt: conflictCheck.expectedUpdatedAt,
                  currentUpdatedAt: conflictCheck.currentDbUpdatedAt,
                  currentRecord: existingRecordBeforeUpdate,
                },
                409,
                request
              );
            }
          }

          if (body.slug !== undefined && body.slug !== null && String(body.slug).trim() !== '') {
            const requestedSlug = normalizeAnimeSlug(String(body.slug));
            const conflictRow = await env.DB.prepare(
              'SELECT id, slug FROM anime WHERE LOWER(slug) = LOWER(?) LIMIT 1'
            )
              .bind(requestedSlug)
              .first<{ id?: unknown; slug?: unknown }>()
              .catch(() => null);
            const targetId = existingRecordBeforeUpdate?.id ?? id;
            const targetSlug = existingRecordBeforeUpdate?.slug ?? id;
            if (
              conflictRow &&
              String(conflictRow.id) !== String(targetId) &&
              String(conflictRow.slug || '').toLowerCase() !== String(targetSlug || '').toLowerCase()
            ) {
              return jsonResponse(
                {
                  success: false,
                  error: `An anime with slug "${requestedSlug}" already exists.`,
                },
                409,
                request
              );
            }
          }

          if (body.cover_image !== undefined) {
            const coverCheck = validateExternalImageUrl(body.cover_image, { required: false, fieldName: 'Cover Image URL' });
            if (!coverCheck.ok) {
              return jsonResponse({ error: coverCheck.error }, 400, request);
            }
          }
          if (body.banner_image !== undefined) {
            const bannerCheck = validateExternalImageUrl(body.banner_image, { required: false, fieldName: 'Banner Image URL' });
            if (!bannerCheck.ok) {
              return jsonResponse({ error: bannerCheck.error }, 400, request);
            }
          }
          const incomingStatus = String(body.status || body.airing_status || '').trim();
          const resolvedType = body.type || body.Type || null;

          const rawPartners =
            body.platforms_data !== undefined
              ? body.platforms_data
              : body.streaming_partners !== undefined
                ? body.streaming_partners
                : body.watch_providers !== undefined
                  ? body.watch_providers
                  : body.platform_links !== undefined
                    ? body.platform_links
                    : body.streaming_links !== undefined
                      ? body.streaming_links
                      : Array.isArray(body.platforms) && body.platforms.some((p) => p && typeof p === 'object')
                        ? body.platforms
                        : undefined;
          const hasPartnersUpdate = rawPartners !== undefined;
          const existingSavedPartners = existingRecordBeforeUpdate
            ? resolveAnimeStreamingPartners(existingRecordBeforeUpdate, {
                defaultWhenEmpty: false,
                includePlatformNamesFallback: false,
                authoritativeOnly: true,
              })
            : [];
          // Full array replacement: when the client sends `platforms_data` (or an explicit partner list),
          // normalize ONLY `rawPartners` directly—never merge with other body fields or backfill URLs
          // from previously saved/deleted platforms.
          const baseNormalizedPartners = hasPartnersUpdate
            ? normalizeStreamingPartners(rawPartners)
            : [];

          const rawMixed =
            body.mixed_entries !== undefined
              ? body.mixed_entries
              : body.mixedEntries !== undefined
                ? body.mixedEntries
                : null;
          const existingMixedArray = existingRecordBeforeUpdate
            ? parseMixedEntriesArray(
                existingRecordBeforeUpdate.mixed_entries ?? existingRecordBeforeUpdate.mixedEntries
              )
            : [];
          const incomingMixedArray = rawMixed !== null ? parseMixedEntriesArray(rawMixed) : null;

          const hasCurrentSeasonUpdate =
            body.current_season !== undefined ||
            body.currentSeason !== undefined ||
            body.season !== undefined ||
            body.release_season !== undefined;
          const hasLiveEpisodeUpdate =
            body.live_episode !== undefined || body.liveEpisode !== undefined;
          const updatedSeason = hasCurrentSeasonUpdate ? parseOptionalSeason(body) : null;
          const parsedIncomingLiveEp = hasLiveEpisodeUpdate
            ? parsePositiveLiveEpisodeInput(body.live_episode ?? body.liveEpisode)
            : null;

          const lowerIncomingStatus = incomingStatus.toLowerCase();
          const isNonAiringStatus =
            lowerIncomingStatus.includes('complete') ||
            lowerIncomingStatus === 'finished' ||
            lowerIncomingStatus === 'ended' ||
            lowerIncomingStatus.includes('upcoming');
          const effectiveStatusForStamp =
            incomingStatus ||
            String(
              existingRecordBeforeUpdate?.airing_status ||
                existingRecordBeforeUpdate?.status ||
                ''
            );
          const isEffectivelyAiringForStamp =
            !isNonAiringStatus && /airing|ongoing|simulcast/i.test(effectiveStatusForStamp);

          const explicitSeasonClear =
            body.season === null ||
            body.season === '' ||
            body.current_season === null ||
            body.current_season === '' ||
            body.currentSeason === null ||
            body.currentSeason === '';
          const seasonBindValue =
            isNonAiringStatus && (explicitSeasonClear || !hasCurrentSeasonUpdate)
              ? ''
              : explicitSeasonClear
                ? ''
                : updatedSeason;

          const effectiveCurrentSeasonForStamp = isNonAiringStatus || explicitSeasonClear
            ? null
            : updatedSeason ??
              (existingRecordBeforeUpdate
                ? extractPersistedCurrentSeason(existingRecordBeforeUpdate)
                : null);
          const effectiveLiveEpisodeForStamp = isNonAiringStatus
            ? null
            : hasLiveEpisodeUpdate
              ? parsedIncomingLiveEp
              : existingRecordBeforeUpdate
                ? extractPersistedLiveEpisode(
                    existingRecordBeforeUpdate,
                    effectiveCurrentSeasonForStamp
                  )
                : null;

          const shouldStampAiringJson =
            hasLiveEpisodeUpdate || hasCurrentSeasonUpdate || isNonAiringStatus;
          const partnersForStamp = hasPartnersUpdate
            ? baseNormalizedPartners
            : existingSavedPartners;
          const mixedForStamp =
            incomingMixedArray !== null ? incomingMixedArray : existingMixedArray;

          // Preserve explicit per-partner currentEpisode overrides when the client sent a distinct value
          const preservePartnerEpIndices = new Set<number>();
          if (hasPartnersUpdate && effectiveLiveEpisodeForStamp !== null) {
            baseNormalizedPartners.forEach((p, idx) => {
              if (
                p.currentEpisode !== undefined &&
                p.currentEpisode !== effectiveLiveEpisodeForStamp &&
                p.liveEpisode === effectiveLiveEpisodeForStamp
              ) {
                preservePartnerEpIndices.add(idx);
              }
            });
          }

          const stampedAiringJson = shouldStampAiringJson
            ? stampAiringDetailsIntoJsonFields({
                partners: partnersForStamp,
                mixedEntries: mixedForStamp,
                currentSeason: effectiveCurrentSeasonForStamp,
                liveEpisode: effectiveLiveEpisodeForStamp,
                isAiring: isEffectivelyAiringForStamp,
                preserveCurrentEpisodeIndices: preservePartnerEpIndices,
              })
            : { partners: baseNormalizedPartners, mixedEntries: incomingMixedArray ?? [] };

          const shouldPersistPartners =
            hasPartnersUpdate || (shouldStampAiringJson && stampedAiringJson.partners.length > 0);
          const normalizedPartners = shouldPersistPartners
            ? stampedAiringJson.partners
            : baseNormalizedPartners;
          const partnersJson = shouldPersistPartners
            ? JSON.stringify(normalizedPartners)
            : null;
          const derivedPartnerLangs = shouldPersistPartners
            ? deriveAggregateLanguagesFromPartners(normalizedPartners)
            : '';
          const resolvedUpdateLanguages =
            (typeof body.languages === 'string' && body.languages.trim()) ||
            (Array.isArray(body.languages) && body.languages.length > 0 ? body.languages.join(', ') : '') ||
            (derivedPartnerLangs || null);

          let resolvedWatchUrl: string | null = null;
          if (hasPartnersUpdate) {
            // Recompute primary watch_url strictly from the remaining normalized partners.
            // Use '' (not null) when no remaining partner has a URL so D1 overwrites any deleted primary URL.
            const candidatePartnerUrl = String(
              normalizedPartners.find((p) => p.url?.trim())?.url || normalizedPartners[0]?.url || ''
            ).trim();
            resolvedWatchUrl = candidatePartnerUrl;
          } else if (body.watch_url !== undefined) {
            resolvedWatchUrl = body.watch_url !== null ? String(body.watch_url).trim() : '';
          }

          const shouldPersistMixed =
            rawMixed !== null || (shouldStampAiringJson && stampedAiringJson.mixedEntries.length > 0);
          const finalMixedOutput = shouldPersistMixed
            ? stampedAiringJson.mixedEntries.length > 0 || incomingMixedArray !== null
              ? stampedAiringJson.mixedEntries
              : rawMixed
            : rawMixed;
          const mixedJson = shouldPersistMixed
            ? typeof finalMixedOutput === 'string'
              ? finalMixedOutput
              : JSON.stringify(finalMixedOutput)
            : null;
          const episodesPerSeasonStr =
            body.episodes_per_season !== undefined
              ? String(body.episodes_per_season)
              : Array.isArray(finalMixedOutput)
                ? (finalMixedOutput as MixedEntry[]).map((m) => m.episodes || m.episodeCount || 0).join('|')
                : null;

          const normalizedPlatformUpdate: string | null = hasPartnersUpdate
            ? normalizePlatformString(normalizedPartners.map((p) => p.name).filter(Boolean))
            : body.platform !== undefined ||
                (Array.isArray(body.platforms) && body.platforms.every((p) => typeof p === 'string')) ||
                typeof body.platforms === 'string'
              ? normalizePlatformString(body.platform ?? body.platforms)
              : normalizedPartners.length > 0
                ? normalizePlatformString(normalizedPartners.map((p) => p.name).filter(Boolean))
                : null;
          const updatedEpisodes =
            body.episodes_count !== undefined || body.episodes !== undefined
              ? parseOptionalEpisodesCount(body)
              : null;
          const parsedUpdateYear =
            body.year !== undefined && body.year !== null && String(body.year).trim() !== ''
              ? parseInt(String(body.year), 10)
              : null;

          const hasSeasonEpisodeCountUpdate =
            body.season_episode_count !== undefined ||
            body.seasonEpisodeCount !== undefined ||
            body['Season & Episode Count'] !== undefined;
          const hasOfficialSourceUpdate =
            body.official_source_url !== undefined ||
            body.officialSourceUrl !== undefined ||
            body['Official Source Link'] !== undefined;

          let updatedOfficialSourceUrl = '';
          if (hasOfficialSourceUpdate) {
            const officialCheck = validateOfficialSourceUrl(
              body.official_source_url ?? body.officialSourceUrl ?? body['Official Source Link'],
              'Official Source Link'
            );
            if (!officialCheck.ok) {
              return jsonResponse({ error: officialCheck.error }, 400, request);
            }
            updatedOfficialSourceUrl = hasPartnersUpdate
              ? officialCheck.url || resolvedWatchUrl || ''
              : officialCheck.url ||
                resolvedWatchUrl ||
                (typeof existingRecordBeforeUpdate?.official_source_url === 'string'
                  ? existingRecordBeforeUpdate.official_source_url.trim()
                  : '') ||
                '';
          }
          const updatedSeasonEpisodeCount = hasSeasonEpisodeCountUpdate
            ? normalizeSeasonEpisodeCount(body)
            : '';

          const hasBroadcastDayUpdate =
            isNonAiringStatus ||
            body.broadcast_day !== undefined ||
            body.broadcastDay !== undefined ||
            body.releaseDay !== undefined ||
            body.release_day !== undefined;
          const hasBroadcastTimeUpdate =
            isNonAiringStatus ||
            body.broadcast_time !== undefined ||
            body.broadcastTime !== undefined ||
            body.airTime !== undefined ||
            body.air_time !== undefined;
          const updatedBroadcastDay = isNonAiringStatus
            ? null
            : hasBroadcastDayUpdate
              ? normalizeBroadcastScheduleDay(body)
              : null;
          const updatedBroadcastTime = isNonAiringStatus
            ? null
            : hasBroadcastTimeUpdate
              ? normalizeBroadcastTime(body)
              : null;

          let updateRes: { meta?: { changes?: number } } | undefined;
          try {
            updateRes = await env.DB.prepare(
              `UPDATE anime SET 
                title = COALESCE(?, title),
                synopsis = COALESCE(?, synopsis),
                cover_image = COALESCE(?, cover_image),
                banner_image = COALESCE(?, banner_image),
                rating = COALESCE(?, rating),
                episodes_count = COALESCE(?, episodes_count),
                status = COALESCE(?, status),
                submissionStatus = COALESCE(?, submissionStatus),
                season = NULLIF(COALESCE(?, season), ''),
                year = COALESCE(?, year),
                genres = COALESCE(?, genres),
                languages = COALESCE(?, languages),
                platform = CASE WHEN ? IS NOT NULL THEN ? ELSE platform END,
                type = COALESCE(?, type),
                studio = COALESCE(?, studio),
                platforms_data = CASE WHEN ? IS NOT NULL THEN ? ELSE platforms_data END,
                watch_url = CASE WHEN ? IS NOT NULL THEN ? ELSE watch_url END,
                mixedEntries = CASE WHEN ? IS NOT NULL THEN ? ELSE mixedEntries END,
                mixed_entries = CASE WHEN ? IS NOT NULL THEN ? ELSE mixed_entries END,
                episodes_per_season = CASE WHEN ? IS NOT NULL THEN ? ELSE episodes_per_season END,
                broadcast_day = CASE WHEN ? = 1 THEN ? ELSE broadcast_day END,
                broadcast_time = CASE WHEN ? = 1 THEN ? ELSE broadcast_time END,
                season_episode_count = CASE WHEN ? = 1 THEN ? ELSE season_episode_count END,
                official_source_url = CASE WHEN ? = 1 THEN ? ELSE official_source_url END,
                last_verified_at = COALESCE(?, last_verified_at),
                airing_status = COALESCE(?, airing_status),
                streaming_partners = CASE WHEN ? IS NOT NULL THEN ? ELSE streaming_partners END
              WHERE id = ? OR slug = ?`
            )
              .bind(
                body.title || null,
                body.synopsis || null,
                body.cover_image || null,
                body.banner_image || null,
                body.rating !== undefined && body.rating !== null && String(body.rating).trim() !== '' ? parseFloat(String(body.rating)) : null,
                updatedEpisodes,
                incomingStatus || null,
                body.submissionStatus || null,
                seasonBindValue,
                parsedUpdateYear !== null && Number.isFinite(parsedUpdateYear) ? parsedUpdateYear : null,
                body.genres || null,
                resolvedUpdateLanguages,
                normalizedPlatformUpdate,
                normalizedPlatformUpdate,
                resolvedType,
                body.studio || null,
                partnersJson,
                partnersJson,
                resolvedWatchUrl,
                resolvedWatchUrl,
                mixedJson,
                mixedJson,
                mixedJson,
                mixedJson,
                episodesPerSeasonStr,
                episodesPerSeasonStr,
                hasBroadcastDayUpdate ? 1 : 0,
                updatedBroadcastDay,
                hasBroadcastTimeUpdate ? 1 : 0,
                updatedBroadcastTime,
                hasSeasonEpisodeCountUpdate ? 1 : 0,
                updatedSeasonEpisodeCount,
                hasOfficialSourceUpdate ? 1 : 0,
                updatedOfficialSourceUrl,
                body.last_verified_at !== undefined
                  ? String(body.last_verified_at || '').trim().slice(0, 40) || null
                  : (resolvedUpdateLanguages || normalizedPlatformUpdate !== null || updatedEpisodes !== null
                      ? new Date().toISOString().slice(0, 10)
                      : null),
                incomingStatus || null,
                partnersJson,
                partnersJson,
                id,
                id
              )
              .run();
          } catch (updErr) {
            if (!isMissingColumnError(updErr)) {
              throw updErr;
            }
            try {
              updateRes = await env.DB.prepare(
                `UPDATE anime SET 
                  title = COALESCE(?, title),
                  synopsis = COALESCE(?, synopsis),
                  cover_image = COALESCE(?, cover_image),
                  banner_image = COALESCE(?, banner_image),
                  rating = COALESCE(?, rating),
                  episodes_count = COALESCE(?, episodes_count),
                  status = COALESCE(?, status),
                  submissionStatus = COALESCE(?, submissionStatus),
                  season = NULLIF(COALESCE(?, season), ''),
                  year = COALESCE(?, year),
                  genres = COALESCE(?, genres),
                  languages = COALESCE(?, languages),
                  platform = CASE WHEN ? IS NOT NULL THEN ? ELSE platform END,
                  type = COALESCE(?, type),
                  studio = COALESCE(?, studio),
                  platforms_data = CASE WHEN ? IS NOT NULL THEN ? ELSE platforms_data END,
                  watch_url = CASE WHEN ? IS NOT NULL THEN ? ELSE watch_url END,
                  mixedEntries = CASE WHEN ? IS NOT NULL THEN ? ELSE mixedEntries END,
                  mixed_entries = CASE WHEN ? IS NOT NULL THEN ? ELSE mixed_entries END,
                  episodes_per_season = CASE WHEN ? IS NOT NULL THEN ? ELSE episodes_per_season END,
                  airing_status = COALESCE(?, airing_status),
                  streaming_partners = CASE WHEN ? IS NOT NULL THEN ? ELSE streaming_partners END
                WHERE id = ? OR slug = ?`
              )
                .bind(
                  body.title || null,
                  body.synopsis || null,
                  body.cover_image || null,
                  body.banner_image || null,
                  body.rating !== undefined && body.rating !== null && String(body.rating).trim() !== '' ? parseFloat(String(body.rating)) : null,
                  updatedEpisodes,
                  incomingStatus || null,
                  body.submissionStatus || null,
                  seasonBindValue,
                  parsedUpdateYear !== null && Number.isFinite(parsedUpdateYear) ? parsedUpdateYear : null,
                  body.genres || null,
                  resolvedUpdateLanguages,
                  normalizedPlatformUpdate,
                  normalizedPlatformUpdate,
                  resolvedType,
                  body.studio || null,
                  partnersJson,
                  partnersJson,
                  resolvedWatchUrl,
                  resolvedWatchUrl,
                  mixedJson,
                  mixedJson,
                  mixedJson,
                  mixedJson,
                  episodesPerSeasonStr,
                  episodesPerSeasonStr,
                  incomingStatus || null,
                  partnersJson,
                  partnersJson,
                  id,
                  id
                )
                .run();
            } catch (legacyUpdErr) {
              if (!isMissingColumnError(legacyUpdErr)) {
                throw legacyUpdErr;
              }
              try {
                updateRes = await env.DB.prepare(
                  `UPDATE anime SET 
                    title = COALESCE(?, title),
                    synopsis = COALESCE(?, synopsis),
                    cover_image = COALESCE(?, cover_image),
                    banner_image = COALESCE(?, banner_image),
                    rating = COALESCE(?, rating),
                    episodes_count = COALESCE(?, episodes_count),
                    status = COALESCE(?, status),
                    submissionStatus = COALESCE(?, submissionStatus),
                    season = NULLIF(COALESCE(?, season), ''),
                    year = COALESCE(?, year),
                    genres = COALESCE(?, genres),
                    languages = COALESCE(?, languages),
                    platform = CASE WHEN ? IS NOT NULL THEN ? ELSE platform END,
                    type = COALESCE(?, type),
                    studio = COALESCE(?, studio),
                    platforms_data = CASE WHEN ? IS NOT NULL THEN ? ELSE platforms_data END,
                    watch_url = CASE WHEN ? IS NOT NULL THEN ? ELSE watch_url END,
                    mixedEntries = CASE WHEN ? IS NOT NULL THEN ? ELSE mixedEntries END,
                    mixed_entries = CASE WHEN ? IS NOT NULL THEN ? ELSE mixed_entries END,
                    episodes_per_season = CASE WHEN ? IS NOT NULL THEN ? ELSE episodes_per_season END,
                    streaming_partners = CASE WHEN ? IS NOT NULL THEN ? ELSE streaming_partners END
                  WHERE id = ? OR slug = ?`
                )
                  .bind(
                    body.title || null,
                    body.synopsis || null,
                    body.cover_image || null,
                    body.banner_image || null,
                    body.rating !== undefined && body.rating !== null && String(body.rating).trim() !== '' ? parseFloat(String(body.rating)) : null,
                    updatedEpisodes,
                    incomingStatus || null,
                    body.submissionStatus || null,
                    seasonBindValue,
                    parsedUpdateYear !== null && Number.isFinite(parsedUpdateYear) ? parsedUpdateYear : null,
                    body.genres || null,
                    resolvedUpdateLanguages,
                    normalizedPlatformUpdate,
                    normalizedPlatformUpdate,
                    resolvedType,
                    body.studio || null,
                    partnersJson,
                    partnersJson,
                    resolvedWatchUrl,
                    resolvedWatchUrl,
                    mixedJson,
                    mixedJson,
                    mixedJson,
                    mixedJson,
                    episodesPerSeasonStr,
                    episodesPerSeasonStr,
                    partnersJson,
                    partnersJson,
                    id,
                    id
                  )
                  .run();
              } catch (minimalUpdErr) {
                if (!isMissingColumnError(minimalUpdErr)) {
                  throw minimalUpdErr;
                }
                updateRes = await env.DB.prepare(
                  `UPDATE anime SET 
                    title = COALESCE(?, title),
                    synopsis = COALESCE(?, synopsis),
                    cover_image = COALESCE(?, cover_image),
                    banner_image = COALESCE(?, banner_image),
                    rating = COALESCE(?, rating),
                    episodes_count = COALESCE(?, episodes_count),
                    status = COALESCE(?, status),
                    submissionStatus = COALESCE(?, submissionStatus),
                    season = NULLIF(COALESCE(?, season), ''),
                    year = COALESCE(?, year),
                    genres = COALESCE(?, genres),
                    languages = COALESCE(?, languages),
                    platform = CASE WHEN ? IS NOT NULL THEN ? ELSE platform END,
                    type = COALESCE(?, type),
                    studio = COALESCE(?, studio),
                    platforms_data = CASE WHEN ? IS NOT NULL THEN ? ELSE platforms_data END,
                    watch_url = CASE WHEN ? IS NOT NULL THEN ? ELSE watch_url END,
                    mixedEntries = CASE WHEN ? IS NOT NULL THEN ? ELSE mixedEntries END,
                    mixed_entries = CASE WHEN ? IS NOT NULL THEN ? ELSE mixed_entries END,
                    episodes_per_season = CASE WHEN ? IS NOT NULL THEN ? ELSE episodes_per_season END
                  WHERE id = ? OR slug = ?`
                )
                  .bind(
                    body.title || null,
                    body.synopsis || null,
                    body.cover_image || null,
                    body.banner_image || null,
                    body.rating !== undefined && body.rating !== null && String(body.rating).trim() !== '' ? parseFloat(String(body.rating)) : null,
                    updatedEpisodes,
                    incomingStatus || null,
                    body.submissionStatus || null,
                    seasonBindValue,
                    parsedUpdateYear !== null && Number.isFinite(parsedUpdateYear) ? parsedUpdateYear : null,
                    body.genres || null,
                    resolvedUpdateLanguages,
                    normalizedPlatformUpdate,
                    normalizedPlatformUpdate,
                    resolvedType,
                    body.studio || null,
                    partnersJson,
                    partnersJson,
                    resolvedWatchUrl,
                    resolvedWatchUrl,
                    mixedJson,
                    mixedJson,
                    mixedJson,
                    mixedJson,
                    episodesPerSeasonStr,
                    episodesPerSeasonStr,
                    id,
                    id
                  )
                  .run();
              }
            }
          }

          if (updateRes?.meta?.changes === 0) {
            return jsonResponse({ success: false, error: 'Anime not found' }, 404, request);
          }

          // Optional P2 Franchise & Verification metadata update (preserves legacy bind param positions)
          const hasFranchiseUpdate =
            body.franchise_id !== undefined ||
            body.relation_type !== undefined ||
            body.sequence_number !== undefined ||
            body.last_verified_at !== undefined;
          const cleanFranchiseId =
            body.franchise_id !== undefined ? String(body.franchise_id || '').trim().slice(0, 120) : null;
          const cleanRelationType =
            body.relation_type !== undefined ? String(body.relation_type || '').trim().slice(0, 40) : null;
          const parsedSequence =
            body.sequence_number !== undefined && body.sequence_number !== null && String(body.sequence_number).trim() !== ''
              ? Math.floor(Number(body.sequence_number))
              : null;
          const cleanSequenceNumber =
            parsedSequence !== null && Number.isFinite(parsedSequence) && parsedSequence > 0 ? parsedSequence : null;
          const cleanLastVerifiedAt =
            body.last_verified_at !== undefined
              ? String(body.last_verified_at || '').trim().slice(0, 40)
              : new Date().toISOString().slice(0, 10);

          if (hasFranchiseUpdate) {
            try {
              await env.DB.prepare(
                `UPDATE anime SET
                  franchise_id = CASE WHEN ? = 1 THEN ? ELSE franchise_id END,
                  relation_type = CASE WHEN ? = 1 THEN ? ELSE relation_type END,
                  sequence_number = CASE WHEN ? = 1 THEN ? ELSE sequence_number END,
                  last_verified_at = ?
                WHERE id = ? OR slug = ?`
              )
                .bind(
                  body.franchise_id !== undefined ? 1 : 0,
                  cleanFranchiseId ?? '',
                  body.relation_type !== undefined ? 1 : 0,
                  cleanRelationType ?? '',
                  body.sequence_number !== undefined ? 1 : 0,
                  cleanSequenceNumber,
                  cleanLastVerifiedAt,
                  id,
                  id
                )
                .run();
            } catch {
              // Ignore if migration 0011 columns are not yet applied
            }
          }

          // P2 #2 & #5: Auto-log dub update history & notify followers when dubs/episodes/platform/status change
          const updateSummaries: string[] = [];
          let updateType = 'catalog_update';
          if (resolvedUpdateLanguages) {
            updateType = 'dub_language';
            updateSummaries.push(`Languages: ${resolvedUpdateLanguages}`);
          }
          if (updatedEpisodes !== null && updatedEpisodes > 0) {
            if (updateType === 'catalog_update') updateType = 'episode_update';
            updateSummaries.push(`Episodes: ${updatedEpisodes}`);
          } else if (hasSeasonEpisodeCountUpdate && updatedSeasonEpisodeCount) {
            if (updateType === 'catalog_update') updateType = 'episode_update';
            updateSummaries.push(`Episodes: ${updatedSeasonEpisodeCount}`);
          }
          if (normalizedPlatformUpdate) {
            if (updateType === 'catalog_update') updateType = 'platform_update';
            updateSummaries.push(`OTT: ${normalizedPlatformUpdate.split('|').join(', ')}`);
          }
          if (incomingStatus) {
            if (updateType === 'catalog_update') updateType = 'status_update';
            updateSummaries.push(`Status: ${incomingStatus}`);
          }

          if (updateSummaries.length > 0) {
            try {
              let resolvedNumericAnimeId: number | null = /^\d+$/.test(id) ? Number(id) : null;
              let resolvedAnimeTitle = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : '';
              if (!resolvedNumericAnimeId || !resolvedAnimeTitle) {
                const lookup = await env.DB.prepare('SELECT id, title FROM anime WHERE id = ? OR slug = ? LIMIT 1')
                  .bind(id, id)
                  .first();
                if (lookup) {
                  resolvedNumericAnimeId = Number(lookup.id) || resolvedNumericAnimeId;
                  resolvedAnimeTitle = resolvedAnimeTitle || String(lookup.title || '').trim();
                }
              }
              if (resolvedAnimeTitle) {
                const summaryText = updateSummaries.slice(0, 3).join(' • ').slice(0, 280);
                await env.DB.prepare(
                  'INSERT INTO dub_updates (anime_id, anime_title, update_type, summary) VALUES (?, ?, ?, ?)'
                )
                  .bind(resolvedNumericAnimeId, resolvedAnimeTitle.slice(0, 160), updateType, summaryText)
                  .run();

                // Fan out real in-app alerts to users following this anime
                if (resolvedNumericAnimeId) {
                  const followers = await env.DB.prepare(
                    'SELECT user_id FROM anime_follows WHERE anime_id = ?'
                  )
                    .bind(resolvedNumericAnimeId)
                    .all();
                  const followerRows = followers.results || [];
                  for (const follower of followerRows) {
                    const followerUserId = String(follower.user_id || '').trim();
                    if (!followerUserId) continue;
                    await env.DB.prepare(
                      'INSERT INTO in_app_alerts (user_id, anime_id, anime_title, update_type, message, is_read) VALUES (?, ?, ?, ?, ?, 0)'
                    )
                      .bind(
                        followerUserId,
                        resolvedNumericAnimeId,
                        resolvedAnimeTitle.slice(0, 160),
                        updateType,
                        `${resolvedAnimeTitle}: ${summaryText}`.slice(0, 320)
                      )
                      .run();
                  }
                }
              }
            } catch {
              // Safe no-op if dub_updates / anime_follows / in_app_alerts tables are not yet created
            }
          }

          const updatedRecordSnapshot = await env.DB.prepare('SELECT * FROM anime WHERE id = ? OR slug = ? LIMIT 1')
            .bind(id, id)
            .first<Record<string, unknown>>()
            .catch(() => null);

          if (updatedRecordSnapshot && updatedRecordSnapshot.id) {
            await syncAnimeFacets(
              env.DB,
              Number(updatedRecordSnapshot.id),
              updatedRecordSnapshot.languages ?? resolvedUpdateLanguages,
              updatedRecordSnapshot.platform ?? normalizedPlatformUpdate
            );
            const isPublishedOrApproved =
              updatedRecordSnapshot.is_published === 1 ||
              updatedRecordSnapshot.is_published === true ||
              ((updatedRecordSnapshot.is_published === undefined ||
                updatedRecordSnapshot.is_published === null) &&
                String(updatedRecordSnapshot.status || '').toLowerCase() !== 'pending' &&
                String(
                  updatedRecordSnapshot.submissionStatus ||
                    updatedRecordSnapshot.approval_status ||
                    'approved'
                ).toLowerCase() === 'approved');
            if (isPublishedOrApproved) {
              try {
                await autoSyncAnimeDubMatrix(env.DB, updatedRecordSnapshot);
              } catch (syncErr) {
                console.warn('[autoSyncAnimeDubMatrix update]:', syncErr);
              }
            }
            const diffInfo = computeAnimeRevisionDiff(existingRecordBeforeUpdate, updatedRecordSnapshot);
            await recordAnimeRevision(env.DB, {
              anime_id: Number(updatedRecordSnapshot.id),
              revision_summary:
                typeof body.revision_summary === 'string' && body.revision_summary.trim()
                  ? body.revision_summary.trim()
                  : diffInfo.summary,
              snapshot: updatedRecordSnapshot,
              edited_by: session.email || session.userId || 'admin',
            });
          }

          await recordAdminActivityLog(env.DB, {
            actor_email: session.email || session.userId,
            action_type: 'UPDATE_ANIME',
            entity_type: 'anime',
            entity_id: String(id),
            summary: `Updated anime #${id}${body.title ? ` ("${String(body.title).trim()}")` : ''}`,
            payload_json: {
              id,
              title: body.title,
              status: incomingStatus || undefined,
              languages: resolvedUpdateLanguages || undefined,
              platform: normalizedPlatformUpdate || undefined,
            },
          });

          const persistedPartnersForResponse = shouldPersistPartners
            ? normalizedPartners
            : updatedRecordSnapshot
              ? resolveAnimeStreamingPartners(updatedRecordSnapshot, {
                  defaultWhenEmpty: false,
                  includePlatformNamesFallback: false,
                  authoritativeOnly: true,
                })
              : existingSavedPartners;
          const persistedWatchUrlForResponse =
            resolvedWatchUrl !== null
              ? resolvedWatchUrl
              : String(updatedRecordSnapshot?.watch_url || '');
          const persistedOfficialSourceForResponse = hasOfficialSourceUpdate
            ? updatedOfficialSourceUrl
            : String(updatedRecordSnapshot?.official_source_url || '');

          invalidatePublicCatalogMemoryCaches(env.DB);
          const kvInvalidated = await invalidateAnimeKvCache(env, {
            animeIds: [
              id,
              existingRecordBeforeUpdate?.id as string | number | undefined,
              updatedRecordSnapshot?.id as string | number | undefined,
            ],
            slugs: [
              typeof existingRecordBeforeUpdate?.slug === 'string'
                ? existingRecordBeforeUpdate.slug
                : null,
              typeof updatedRecordSnapshot?.slug === 'string'
                ? updatedRecordSnapshot.slug
                : null,
            ],
            resolveFromDb: false,
          });

          return jsonResponse(
            {
              success: true,
              id,
              updated_at: updatedRecordSnapshot?.updated_at || updatedRecordSnapshot?.last_verified_at || new Date().toISOString(),
              status: incomingStatus,
              airing_status: incomingStatus,
              languages: resolvedUpdateLanguages,
              platform: normalizedPlatformUpdate,
              broadcast_day: updatedBroadcastDay,
              broadcast_time: updatedBroadcastTime,
              season: seasonBindValue === '' ? null : seasonBindValue,
              current_season: effectiveCurrentSeasonForStamp,
              live_episode: effectiveLiveEpisodeForStamp,
              liveEpisode: effectiveLiveEpisodeForStamp,
              ...(hasSeasonEpisodeCountUpdate ? { season_episode_count: updatedSeasonEpisodeCount } : {}),
              official_source_url: persistedOfficialSourceForResponse,
              ...(body.franchise_id !== undefined ? { franchise_id: cleanFranchiseId } : {}),
              ...(body.relation_type !== undefined ? { relation_type: cleanRelationType } : {}),
              ...(body.sequence_number !== undefined ? { sequence_number: cleanSequenceNumber } : {}),
              last_verified_at: cleanLastVerifiedAt,
              platforms_data: persistedPartnersForResponse,
              streaming_partners: persistedPartnersForResponse,
              watch_providers: persistedPartnersForResponse,
              watch_url: persistedWatchUrlForResponse,
              mixed_entries: finalMixedOutput,
              mixedEntries: finalMixedOutput,
              episodes_per_season: episodesPerSeasonStr,
            },
            200,
            request,
            withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
          );
        } catch (err) {
          return safeInternalErrorResponse(jsonResponse, request, err, 'anime-update');
        }
      }
      return jsonResponse({ success: true, id }, 200, request);
    }

    if (method === 'DELETE') {
      const session = await getAdminAuth(request, env);
      if (!session.userId) {
        return jsonResponse({ error: session.error || 'Unauthorized: Valid Clerk Admin session required' }, 401, request);
      }
      if (!session.isAdmin) {
        return jsonResponse({ error: 'Forbidden: Only the authorized Admin user can delete anime entries' }, 403, request);
      }
      try {
        let recycleBinId: number | null = null;
        let kvInvalidated = false;
        if (env.DB) {
          const existingRow = await env.DB.prepare('SELECT * FROM anime WHERE id = ? OR slug = ? LIMIT 1')
            .bind(id, id)
            .first<Record<string, unknown>>()
            .catch(() => null);
          if (!existingRow) {
            return jsonResponse({ success: false, error: 'Anime not found' }, 404, request);
          }
          recycleBinId = await archiveEntityToRecycleBin(env.DB, {
            entity_type: 'anime',
            entity_id: String(existingRow.id ?? id),
            title: String(existingRow.title || `Anime #${id}`),
            payload: existingRow,
            deleted_by: session.email || session.userId || 'admin',
          });
          const delRes = await env.DB.prepare('DELETE FROM anime WHERE id = ? OR slug = ?').bind(id, id).run();
          if (delRes?.meta?.changes === 0) {
            return jsonResponse({ success: false, error: 'Anime not found' }, 404, request);
          }
          await removeAnimeFacets(env.DB, String(existingRow.id ?? id));
          await recordAdminActivityLog(env.DB, {
            actor_email: session.email || session.userId,
            action_type: 'DELETE_ANIME',
            entity_type: 'anime',
            entity_id: String(existingRow.id ?? id),
            summary: `Soft-deleted anime #${existingRow.id ?? id}${existingRow?.title ? ` ("${String(existingRow.title)}")` : ''} into Recycle Bin`,
          });
          invalidatePublicCatalogMemoryCaches(env.DB);
          kvInvalidated = await invalidateAnimeKvCache(env, {
            animeIds: [id, existingRow.id as string | number | undefined],
            slugs: [typeof existingRow.slug === 'string' ? existingRow.slug : null],
            resolveFromDb: false,
          });
        }
        return jsonResponse(
          { success: true, id, recycleBinId },
          200,
          request,
          withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'anime-delete');
      }
    }
  }

  // 5. Sub-routes: /api/anime/:id/(reviews|like|likes|vote|upvote|vote-status)
  const animeSubMatch = path.match(/^\/api\/anime\/([0-9a-zA-Z_-]+)\/(reviews|like|likes|vote|upvote|vote-status)\/?$/);
  if (animeSubMatch) {
    const id = animeSubMatch[1];
    const sub = animeSubMatch[2];

    let numericId = parseInt(id, 10);
    if (isNaN(numericId) && env.DB) {
      try {
        const row = await env.DB.prepare('SELECT id FROM anime WHERE slug = ?').bind(id).first();
        if (row && row.id) numericId = Number(row.id);
      } catch {
        // Ignore slug lookup miss
      }
    }

    if (sub === 'reviews' && method === 'POST') {
      try {
        const session = await getAuth(request, env);
        if (!session.userId) {
          return jsonResponse({ error: 'Authentication required', requiresAuth: true }, 401, request);
        }
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const comment = sanitizePlainText(body.comment || '', 2000);
        const hasRatingInput =
          body.rating !== undefined && body.rating !== null && String(body.rating).trim() !== '';
        const parsedHalfRating = hasRatingInput ? parseHalfPointScore(body.rating) : null;
        if (hasRatingInput && parsedHalfRating === null) {
          return jsonResponse(
            { success: false, error: 'Rating must be between 1 and 10 in 0.5 increments.' },
            400,
            request
          );
        }
        if (!comment && parsedHalfRating === null) {
          return jsonResponse(
            { success: false, error: 'Review comment or valid rating (1-10 in 0.5 increments) is required' },
            400,
            request
          );
        }

        const cleanUserName =
          sanitizePlainText(body.user_name || session.username || 'Anonymous', 50) || 'Anonymous';
        const cleanUserAvatar = sanitizeSafeHttpUrl(body.user_avatar || '', 500);
        const cleanRating = parsedHalfRating ?? 10;
        const cleanLanguage =
          sanitizePlainText(body.language || body.dub_language || 'Hindi', 40) || 'Hindi';
        const cleanComment = comment;
        const isSpoilerBool = Boolean(body.spoiler ?? body.spoilers ?? body.is_spoiler ?? body.isSpoiler);
        const isSpoilerInt = isSpoilerBool ? 1 : 0;
        let createdReviewId: number | null = null;

        if (env.DB) {
          if (!numericId || isNaN(numericId)) {
            return jsonResponse({ success: false, error: 'Anime not found' }, 404, request);
          }
          try {
            const ins = await env.DB.prepare(
              'INSERT INTO reviews (anime_id, user_id, user_name, user_avatar, rating, language, comment, is_spoiler) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            )
              .bind(
                numericId,
                session.userId,
                cleanUserName,
                cleanUserAvatar,
                cleanRating,
                cleanLanguage,
                cleanComment,
                isSpoilerInt
              )
              .run();
            createdReviewId = Number(ins.meta?.last_row_id || 0) || null;
          } catch (revInsErr) {
            if (!isMissingColumnError(revInsErr)) throw revInsErr;
            try {
              const ins = await env.DB.prepare(
                'INSERT INTO reviews (anime_id, user_id, user_name, user_avatar, rating, language, comment) VALUES (?, ?, ?, ?, ?, ?, ?)'
              )
                .bind(numericId, session.userId, cleanUserName, cleanUserAvatar, cleanRating, cleanLanguage, cleanComment)
                .run();
              createdReviewId = Number(ins.meta?.last_row_id || 0) || null;
            } catch (revLegacyErr) {
              if (!isMissingColumnError(revLegacyErr)) throw revLegacyErr;
              const ins = await env.DB.prepare(
                'INSERT INTO reviews (anime_id, user_id, user_name, user_avatar, rating, comment) VALUES (?, ?, ?, ?, ?, ?)'
              )
                .bind(numericId, session.userId, cleanUserName, cleanUserAvatar, cleanRating, cleanComment)
                .run();
              createdReviewId = Number(ins.meta?.last_row_id || 0) || null;
            }
          }
          invalidatePublicCatalogMemoryCaches(env.DB);
          await invalidateAnimeKvCache(env, { animeIds: [numericId || id] });
        }
        return jsonResponse(
          {
            success: true,
            message: 'Review posted successfully',
            review: {
              id: createdReviewId,
              anime_id: numericId || id,
              user_id: session.userId,
              user_name: cleanUserName,
              user_avatar: cleanUserAvatar,
              rating: cleanRating,
              language: cleanLanguage,
              comment: cleanComment,
              is_spoiler: isSpoilerBool,
              spoilers: isSpoilerBool,
              created_at: new Date().toISOString(),
            },
          },
          201,
          request
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'anime-review-create');
      }
    }

    if (sub === 'vote-status' && method === 'GET') {
      let hasLiked = false;
      let hasUpvoted = false;
      const session = await getAuth(request, env);
      const userId = session.userId;
      if (env.DB && numericId && userId) {
        try {
          const likeCheck = await env.DB.prepare(
            "SELECT id FROM user_votes WHERE anime_id = ? AND user_id = ? AND vote_type = 'like'"
          )
            .bind(numericId, userId)
            .first();
          const upvoteCheck = await env.DB.prepare(
            "SELECT id FROM user_votes WHERE anime_id = ? AND user_id = ? AND vote_type = 'upvote'"
          )
            .bind(numericId, userId)
            .first();
          hasLiked = Boolean(likeCheck);
          hasUpvoted = Boolean(upvoteCheck);
        } catch {
          // Ignore optional table lookup failure
        }
      }
      return jsonResponse({ animeId: numericId || id, hasLiked, hasUpvoted });
    }

    if ((sub === 'vote' || sub === 'upvote') && method === 'POST') {
      try {
        const session = await getAuth(request, env);
        const userId = session.userId;

        if (!userId) {
          return jsonResponse(
            {
              error: 'Authentication required',
              message: 'Please sign in to upvote anime titles.',
              requiresAuth: true,
            },
            401
          );
        }

        if (env.DB && numericId) {
          const existing = await env.DB.prepare(
            "SELECT id FROM user_votes WHERE anime_id = ? AND user_id = ? AND vote_type = 'upvote'"
          )
            .bind(numericId, userId)
            .first();

          if (existing) {
            return jsonResponse(
              {
                error: 'Already voted',
                message: 'You have already upvoted this anime.',
                alreadyVoted: true,
                animeId: numericId,
              },
              400
            );
          }

          try {
            await env.DB.prepare("INSERT INTO user_votes (anime_id, user_id, vote_type) VALUES (?, ?, 'upvote')")
              .bind(numericId, userId)
              .run();
          } catch (uErr) {
            if (getErrorMessage(uErr).toLowerCase().includes('unique')) {
              return jsonResponse(
                {
                  error: 'Already voted',
                  message: 'You have already upvoted this anime.',
                  alreadyVoted: true,
                  animeId: numericId,
                },
                400
              );
            }
            throw uErr;
          }

          await env.DB.prepare(
            'UPDATE anime SET upvotes = MAX(0, COALESCE(upvotes, 0) + 1), popularity = MAX(0, COALESCE(popularity, 0) + 1) WHERE id = ?'
          )
            .bind(numericId)
            .run();

          const updated = await env.DB.prepare('SELECT upvotes, popularity FROM anime WHERE id = ?').bind(numericId).first();
          const newUpvotes = updated?.upvotes ?? updated?.popularity ?? 1;

          invalidatePublicCatalogMemoryCaches(env.DB);
          await invalidateAnimeKvCache(env, { animeIds: [numericId] });

          return jsonResponse({
            success: true,
            upvotes: newUpvotes,
            popularity: newUpvotes,
            animeId: numericId,
            message: 'Upvote recorded successfully',
          });
        }
        return jsonResponse({ success: true, upvotes: 1, popularity: 1 });
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'anime-upvote');
      }
    }

    if ((sub === 'like' || sub === 'likes') && method === 'POST') {
      try {
        const session = await getAuth(request, env);
        const userId = session.userId;

        if (!userId) {
          return jsonResponse(
            {
              error: 'Authentication required',
              message: 'Please sign in to like anime titles.',
              requiresAuth: true,
            },
            401
          );
        }

        if (env.DB && numericId) {
          const existing = await env.DB.prepare(
            "SELECT id FROM user_votes WHERE anime_id = ? AND user_id = ? AND vote_type = 'like'"
          )
            .bind(numericId, userId)
            .first();

          if (existing) {
            return jsonResponse(
              {
                error: 'Already voted',
                message: 'You have already liked this anime.',
                alreadyVoted: true,
                animeId: numericId,
              },
              400
            );
          }

          try {
            await env.DB.prepare("INSERT INTO user_votes (anime_id, user_id, vote_type) VALUES (?, ?, 'like')")
              .bind(numericId, userId)
              .run();
          } catch (uErr) {
            if (getErrorMessage(uErr).toLowerCase().includes('unique')) {
              return jsonResponse(
                {
                  error: 'Already voted',
                  message: 'You have already liked this anime.',
                  alreadyVoted: true,
                  animeId: numericId,
                },
                400
              );
            }
            throw uErr;
          }

          await env.DB.prepare(
            'UPDATE anime SET likes = MAX(0, COALESCE(likes, 0) + 1), likesCount = MAX(0, COALESCE(likesCount, 0) + 1) WHERE id = ?'
          )
            .bind(numericId)
            .run();

          const updated = await env.DB.prepare('SELECT likes, likesCount FROM anime WHERE id = ?').bind(numericId).first();
          const newLikes = updated?.likes ?? updated?.likesCount ?? 1;

          invalidatePublicCatalogMemoryCaches(env.DB);
          await invalidateAnimeKvCache(env, { animeIds: [numericId] });

          return jsonResponse({
            success: true,
            likes: newLikes,
            likesCount: newLikes,
            animeId: numericId,
            message: 'Like recorded successfully',
          });
        }
        return jsonResponse({ success: true, likes: 1, likesCount: 1 });
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'anime-like');
      }
    }
  }

  // 6. Community 10-Point Rating System: POST/GET /api/rate & /api/anime/:id/rate
  if (path === '/api/rate' || (path.startsWith('/api/anime/') && path.endsWith('/rate'))) {
    if (method === 'POST') {
      try {
        const session = await getAuth(request, env);
        if (!session.userId) {
          return jsonResponse({ error: 'Unauthorized: Active Clerk user session required to submit ratings' }, 401, request);
        }
        const userId = session.userId;

        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        let animeId = Number(body.anime_id || body.animeId);
        if (!animeId && path.startsWith('/api/anime/')) {
          const match = path.match(/^\/api\/anime\/([0-9]+)\/rate/);
          if (match) animeId = Number(match[1]);
        }
        const parsedRating = parseHalfPointScore(body.rating);

        if (!animeId || isNaN(animeId)) {
          return jsonResponse({ error: 'Valid anime_id is required' }, 400, request);
        }
        if (parsedRating === null) {
          return jsonResponse(
            { error: 'Rating must be between 1 and 10 in 0.5 increments.' },
            400,
            request
          );
        }

        if (env.DB) {
          await env.DB.prepare(
            `INSERT INTO user_ratings (user_id, anime_id, rating, created_at)
             VALUES (?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(user_id, anime_id) DO UPDATE SET
               rating = excluded.rating,
               created_at = CURRENT_TIMESTAMP;`
          )
            .bind(userId, animeId, parsedRating)
            .run();

          const statsRes = await env.DB.prepare(
            'SELECT AVG(rating) as average_score, COUNT(rating) as total_votes FROM user_ratings WHERE anime_id = ?'
          )
            .bind(animeId)
            .first();

          const avgScore =
            statsRes?.average_score != null
              ? Number(Number(statsRes.average_score).toFixed(1))
              : parsedRating;
          const totalVotes = Number(statsRes?.total_votes || 1);

          await syncAnimeUserRatingAggregates(env.DB, animeId);
          invalidatePublicCatalogMemoryCaches(env.DB);
          await invalidateAnimeKvCache(env, { animeIds: [animeId] });

          return jsonResponse(
            {
              success: true,
              anime_id: animeId,
              rating: parsedRating,
              average_score: avgScore,
              averageScore: avgScore,
              communityRating: avgScore,
              community_rating: avgScore,
              total_votes: totalVotes,
              totalVotes,
              userRating: parsedRating,
            },
            200,
            request
          );
        }

        return jsonResponse(
          {
            success: true,
            anime_id: animeId,
            rating: parsedRating,
            average_score: parsedRating,
            averageScore: parsedRating,
            communityRating: parsedRating,
            community_rating: parsedRating,
            total_votes: 1,
            totalVotes: 1,
            userRating: parsedRating,
          },
          200,
          request
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'anime-rate-post');
      }
    }

    if (method === 'GET') {
      try {
        const animeId = Number(url.searchParams.get('anime_id') || url.searchParams.get('id'));
        const session = await getAuth(request, env);
        const userId = session.userId;

        if (!animeId || isNaN(animeId)) {
          return jsonResponse({ error: 'anime_id query parameter is required' }, 400, request);
        }

        let avgScore = 0;
        let totalVotes = 0;
        let userRating: number | null = null;

        if (env.DB) {
          const statsRes = await env.DB.prepare(
            'SELECT AVG(rating) as average_score, COUNT(rating) as total_votes FROM user_ratings WHERE anime_id = ?'
          )
            .bind(animeId)
            .first();

          if (statsRes) {
            avgScore = statsRes.average_score != null ? Number(Number(statsRes.average_score).toFixed(1)) : 0;
            totalVotes = Number(statsRes.total_votes || 0);
          }

          if (userId) {
            const uRes = await env.DB.prepare('SELECT rating FROM user_ratings WHERE anime_id = ? AND user_id = ?')
              .bind(animeId, userId)
              .first();
            if (uRes) {
              userRating = Number(uRes.rating);
            }
          }
        }

        return jsonResponse(
          {
            anime_id: animeId,
            average_score: avgScore,
            averageScore: avgScore,
            communityRating: avgScore,
            community_rating: avgScore,
            total_votes: totalVotes,
            totalVotes,
            userRating,
          },
          200,
          request
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'anime-rate-get');
      }
    }
  }

  return null;
}
