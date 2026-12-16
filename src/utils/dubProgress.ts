/**
 * Pure Visual Dub Progress utility for AniDub India.
 * Computes honest per-language and per-season dubbing progress from D1 anime records.
 *
 * STRICT HONESTY RULE:
 * - Never fabricates episode counts when `episodes_dubbed` is not verified in the record.
 * - Languages present without verified dubbed episode counts report `status: 'available'`
 *   with `episodesDubbed: null` and a clean `'Available'` / `'Verified'` badge.
 */

import { filterIndianDubLanguages, isExcludedLanguage, normalizeLanguageName } from './languages';
import {
  formatSeasonEntryDisplayTitle,
  normalizeSeasonEntryType,
  type SeasonEntryType,
} from './animeContentType';
import {
  normalizeCanonicalOttName,
  resolveAllPlatformWatchEntries,
  type ResolvedPlatformWatchEntry,
} from './ottHub';
import {
  getEffectivePlatformStatus,
  getEffectiveStatus,
  hasReleasedMixedEntry,
  type EffectiveStatus,
} from './animeStatus';
import { extractPersistedCurrentSeason } from './dataNormalization';
import {
  extractSeasonNumber,
  resolveSeasonReleasedEpisodes,
} from './schedule';
import {
  isUpcomingSeasonPart,
  normalizeSeasonParts,
  resolveSeasonTotalWithParts,
  type SeasonPartItem,
} from './seasonParts';

export const CORE_INDIAN_DUB_LANGUAGES = [
  'Hindi',
  'Tamil',
  'Telugu',
  'Malayalam',
  'Kannada',
] as const;

export type DubProgressStatus =
  | 'complete'
  | 'partial'
  | 'ongoing'
  | 'discontinued'
  | 'announced'
  | 'available'
  | 'unavailable';

export type DubMatrixAvailabilityStatus =
  | 'complete'
  | 'partial'
  | 'ongoing'
  | 'discontinued'
  | 'announced'
  | 'unavailable'
  | 'unverified';

/**
 * Priority order when multiple `anime_dub_matrix` rows exist for the same `(season, language)`
 * across different platforms (e.g. Complete 170/170 on JioHotstar & Crunchyroll vs Partial 63/170
 * on Ani-One India). `complete` ALWAYS ranks strictly highest.
 */
export const DUB_AVAILABILITY_STATUS_PRIORITY: Record<DubMatrixAvailabilityStatus, number> = {
  complete: 6,
  ongoing: 5,
  partial: 4,
  announced: 3,
  discontinued: 2,
  unverified: 1,
  unavailable: 0,
};

export function getDubAvailabilityStatusPriority(status: DubMatrixAvailabilityStatus | undefined): number {
  if (!status) return 0;
  return DUB_AVAILABILITY_STATUS_PRIORITY[status] ?? 0;
}

function mergeCanonicalPlatformLists(...rawSources: Array<string | string[] | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const src of rawSources) {
    if (!src) continue;
    const tokens = Array.isArray(src) ? src : String(src).split(/[,|]+/);
    for (const tok of tokens) {
      const canonical = normalizeCanonicalOttName(tok) || String(tok || '').trim();
      if (!canonical) continue;
      const key = canonical.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(canonical);
      }
    }
  }
  return out;
}

const INTERNAL_MANUAL_DEFAULT_NOTE = 'manually verified in admin dub matrix';

/**
 * Returns a clean user-facing dub note ONLY when an admin entered a custom manual note.
 * Internal markers (`'Auto-synced...'` and the default manual verification marker) are hidden.
 */
export function extractPublicDubEvidenceNote(rawNote: unknown): string | null {
  if (typeof rawNote !== 'string') return null;
  const trimmed = rawNote.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('auto-synced')) return null;
  if (lower === INTERNAL_MANUAL_DEFAULT_NOTE) return null;
  return trimmed;
}

const DUB_MATRIX_CODE_TO_LANGUAGE: Record<string, string> = {
  ta: 'Tamil',
  hi: 'Hindi',
  te: 'Telugu',
  ml: 'Malayalam',
  kn: 'Kannada',
  bn: 'Bengali',
  mr: 'Marathi',
  gu: 'Gujarati',
};

export function dubMatrixLanguageCodeToName(codeOrName: unknown): string {
  const raw = String(codeOrName || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  if (DUB_MATRIX_CODE_TO_LANGUAGE[lower]) {
    return DUB_MATRIX_CODE_TO_LANGUAGE[lower];
  }
  return normalizeLanguageName(raw);
}

export interface LanguageDubProgress {
  language: string;
  languageCode?: string;
  status: DubProgressStatus;
  availabilityStatus?: DubMatrixAvailabilityStatus;
  episodesDubbed: number | null;
  totalEpisodes: number | null;
  percent: number;
  label: string;
  badgeText: string;
  isVerified?: boolean;
  platformName?: string | null;
  platforms?: string[];
  evidenceNote?: string | null;
}

export interface SeasonDubProgress {
  entryKey?: string;
  seasonKey: string;
  seasonNumber?: number;
  seasonLabel: string;
  displayTitle?: string | null;
  entryType?: SeasonEntryType | null;
  releaseYear?: number | null;
  releaseDate?: string | null;
  isUpcoming?: boolean;
  totalEpisodes: number | null;
  hasMatrixRows?: boolean;
  languages: LanguageDubProgress[];
  parts?: SeasonPartItem[];
}

export interface DubProgressResult {
  seasons: SeasonDubProgress[];
  hasMultipleSeasons: boolean;
  overall: SeasonDubProgress;
  overallBadgeText?: string;
  statusLabel?: string;
}

interface RawSeasonDubEntry {
  season?: number | string;
  name?: string;
  label?: string;
  title?: string;
  displayTitle?: string;
  display_title?: string;
  arcName?: string;
  arc_name?: string;
  entryType?: string;
  entry_type?: string;
  type?: string;
  status?: string;
  airing_status?: string;
  airingStatus?: string;
  release_status?: string;
  releaseStatus?: string;
  releaseYear?: number | string | null;
  release_year?: number | string | null;
  year?: number | string | null;
  releaseDate?: string | null;
  release_date?: string | null;
  airingStartDate?: string | null;
  airing_start_date?: string | null;
  premiereDate?: string | null;
  premiere_date?: string | null;
  total_episodes?: number | string | null;
  totalEpisodes?: number | string | null;
  episodes?: number | string | null;
  episodes_count?: number | string | null;
  languages?: Record<string, unknown> | Array<Record<string, unknown> | string> | string;
  dubs?: Record<string, unknown> | Array<Record<string, unknown> | string>;
  parts?: SeasonPartItem[] | unknown;
}

/**
 * Strips redundant "(Upcoming)", "[Upcoming]", or "- Upcoming" markers from a season
 * display label when the UI already renders a dedicated Upcoming badge.
 */
export function stripUpcomingSeasonMarker(
  rawTitle: string | null | undefined,
  fallbackSeasonNumber?: number
): string {
  const original = String(rawTitle || '').trim();
  if (!original) {
    return fallbackSeasonNumber ? `Season ${fallbackSeasonNumber}` : '';
  }
  const stripped = original
    .replace(/\s*[\(\[]\s*upcoming\s*[\)\]]\s*/gi, ' ')
    .replace(/\s*[-–—:|•]\s*upcoming\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped) {
    return stripped;
  }
  return fallbackSeasonNumber ? `Season ${fallbackSeasonNumber}` : original;
}

export function extractSeasonReleaseDate(
  entry: Record<string, unknown> | null | undefined
): string | null {
  if (!entry || typeof entry !== 'object') return null;
  const candidates = [
    entry.releaseDate,
    entry.release_date,
    entry.airingStartDate,
    entry.airing_start_date,
    entry.premiereDate,
    entry.premiere_date,
  ];
  for (const cand of candidates) {
    if (typeof cand === 'string') {
      const trimmed = cand.trim();
      if (trimmed) return trimmed;
    }
  }
  return null;
}

export function formatUpcomingSeasonHelperText(
  season: { releaseDate?: string | null; releaseYear?: number | null } | null | undefined
): string {
  const rawDate = typeof season?.releaseDate === 'string' ? season.releaseDate.trim() : '';
  if (rawDate) {
    const isoMatch = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoMatch) {
      const parsed = new Date(
        Date.UTC(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]))
      );
      if (!Number.isNaN(parsed.getTime())) {
        const formatted = parsed.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC',
        });
        return `Announced • Release date: ${formatted}`;
      }
    }
    return `Announced • Release date: ${rawDate}`;
  }

  const releaseYear =
    typeof season?.releaseYear === 'number' && Number.isFinite(season.releaseYear) && season.releaseYear > 0
      ? Math.floor(season.releaseYear)
      : null;
  if (releaseYear) {
    return `Announced • Expected ${releaseYear}`;
  }

  return 'Announced • Release date TBA';
}

export function isUpcomingSeasonEntry(params: {
  entry?: Record<string, unknown> | null;
  parentAnime?: Record<string, unknown> | null;
  seasonNumber?: number;
  totalSeasonsCount?: number;
  hasReleasedSiblings?: boolean;
  seasonMatrixRows?: RawD1DubMatrixRow[];
  totalEpisodes?: number | null;
  now?: Date;
}): boolean {
  const {
    entry,
    parentAnime,
    totalSeasonsCount = 1,
    hasReleasedSiblings = false,
    seasonMatrixRows = [],
    totalEpisodes = null,
    now = new Date(),
  } = params;

  if (entry && typeof entry === 'object') {
    const statusToken = String(
      entry.status ??
        entry.airing_status ??
        entry.airingStatus ??
        entry.release_status ??
        entry.releaseStatus ??
        ''
    )
      .trim()
      .toLowerCase();

    if (statusToken.includes('upcoming')) {
      return true;
    }
    if (
      statusToken === 'completed' ||
      statusToken === 'finished' ||
      statusToken === 'released' ||
      statusToken === 'airing' ||
      statusToken === 'ongoing'
    ) {
      return false;
    }

    const nameCandidates = [
      entry.name,
      entry.title,
      entry.displayTitle,
      entry.display_title,
      entry.arcName,
      entry.arc_name,
      entry.label,
    ];
    for (const cand of nameCandidates) {
      if (typeof cand === 'string' && cand.toLowerCase().includes('upcoming')) {
        return true;
      }
    }

    const positiveReleasedFields = [
      entry.releasedEpisodes,
      entry.released_episodes,
      entry.airedEpisodes,
      entry.aired_episodes,
      entry.liveEpisode,
      entry.live_episode,
      entry.currentEpisode,
      entry.current_episode,
      entry.dubbedEpisodes,
      entry.dubbed_episodes,
    ];
    if (positiveReleasedFields.some((val) => parsePositiveInt(val) !== null)) {
      return false;
    }

    const entryParts = normalizeSeasonParts(entry.parts);
    if (entryParts.length > 0 && entryParts.every((part) => isUpcomingSeasonPart(part))) {
      return true;
    }
  }

  if (!parentAnime || typeof parentAnime !== 'object') {
    return false;
  }

  const parentRawStatus = String(
    parentAnime.airing_status ?? parentAnime.airingStatus ?? parentAnime.status ?? ''
  )
    .trim()
    .toLowerCase();
  const parentEffectiveStatus = getEffectiveStatus(parentAnime as Record<string, any>, now);
  const isParentUpcoming =
    parentEffectiveStatus === 'Upcoming' || parentRawStatus === 'upcoming';

  if (!isParentUpcoming) {
    return false;
  }

  const hasPositiveMatrixRelease = seasonMatrixRows.some((row) => {
    const avail = String(row.availability_status || '').trim().toLowerCase();
    if (avail !== 'complete' && avail !== 'partial' && avail !== 'ongoing') return false;
    const dubbed = parsePositiveInt(
      row.dubbed_episodes ?? row.episodes_dubbed ?? row.episodesDubbed
    );
    return dubbed !== null && dubbed > 0;
  });

  if (totalSeasonsCount > 1 && (hasReleasedSiblings || (totalEpisodes !== null && totalEpisodes > 0) || hasPositiveMatrixRelease)) {
    return false;
  }

  const parentReleasedPositive = [
    parentAnime.released_episodes,
    parentAnime.releasedEpisodes,
    parentAnime.live_episode,
    parentAnime.liveEpisode,
    parentAnime.current_episode,
    parentAnime.currentEpisode,
  ].some((val) => parsePositiveInt(val) !== null);

  if (parentReleasedPositive) {
    return false;
  }

  return true;
}

function parsePositiveInt(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.floor(n);
}

function parseNonNegativeInt(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

function safeJsonParse(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) return raw;
  try {
    return JSON.parse(trimmed);
  } catch {
    return raw;
  }
}

function extractLanguageTokens(raw: unknown): string[] {
  if (!raw) return [];
  const parsed = safeJsonParse(raw);
  const rawTokens: string[] = [];

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (typeof item === 'string') {
        rawTokens.push(...item.split(/[,/|•+]+/));
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        if (typeof obj.language === 'string') rawTokens.push(obj.language);
        if (typeof obj.lang === 'string') rawTokens.push(obj.lang);
        if (typeof obj.name === 'string' && !obj.url && !obj.platform) rawTokens.push(obj.name);
        if (Array.isArray(obj.languages)) {
          for (const sub of obj.languages) {
            if (typeof sub === 'string') rawTokens.push(...sub.split(/[,/|•+]+/));
          }
        }
      }
    }
  } else if (typeof parsed === 'string') {
    rawTokens.push(...parsed.split(/[,/|•+]+/));
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const token of rawTokens) {
    const norm = normalizeLanguageName(token);
    if (!norm || isExcludedLanguage(norm)) continue;
    const key = norm.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(norm);
    }
  }
  return unique;
}

interface VerifiedLangCount {
  episodesDubbed: number | null;
  totalEpisodes: number | null;
  available: boolean;
  verified: boolean;
  availabilityStatus?: DubMatrixAvailabilityStatus;
  platformName?: string | null;
  platforms?: string[];
  evidenceNote?: string | null;
}

interface RawD1DubMatrixRow {
  id?: number;
  anime_id?: string | number;
  season_number?: number | string;
  season?: number | string;
  language_code?: string;
  language?: string;
  platform_name?: string | null;
  platform?: string | null;
  region?: string | null;
  dubbed_episodes?: number | string | null;
  episodes_dubbed?: number | string | null;
  episodesDubbed?: number | string | null;
  total_episodes?: number | string | null;
  totalEpisodes?: number | string | null;
  availability_status?: string | null;
  source_url?: string | null;
  evidence_note?: string | null;
  verified_at?: string | null;
  verified_by?: string | null;
}

function isD1DubMatrixRowArray(candidate: unknown): candidate is RawD1DubMatrixRow[] {
  return (
    Array.isArray(candidate) &&
    candidate.length > 0 &&
    candidate.some(
      (item) =>
        Boolean(
          item &&
            typeof item === 'object' &&
            ('language_code' in item ||
              'availability_status' in item ||
              'season_number' in item ||
              'dubbed_episodes' in item) &&
            !('languages' in item) &&
            !('dubs' in item)
        )
    )
  );
}

function parseLanguageMap(
  rawLangData: unknown,
  fallbackTotal: number | null
): Map<string, VerifiedLangCount> {
  const map = new Map<string, VerifiedLangCount>();
  if (!rawLangData) return map;
  const parsed = safeJsonParse(rawLangData);

  const register = (
    rawName: string,
    dubbed: number | null,
    total: number | null,
    available: boolean,
    verified: boolean
  ) => {
    const norm = normalizeLanguageName(rawName);
    if (!norm || isExcludedLanguage(norm)) return;
    const existing = map.get(norm);
    const bestDubbed =
      dubbed !== null && existing?.episodesDubbed !== null && existing?.episodesDubbed !== undefined
        ? Math.max(dubbed, existing.episodesDubbed)
        : dubbed ?? existing?.episodesDubbed ?? null;
    const bestTotal = total ?? existing?.totalEpisodes ?? fallbackTotal;
    map.set(norm, {
      episodesDubbed: bestDubbed,
      totalEpisodes: bestTotal,
      available: available || Boolean(existing?.available) || (bestDubbed !== null && bestDubbed > 0),
      verified: verified || Boolean(existing?.verified),
    });
  };

  if (Array.isArray(parsed)) {
    for (const entry of parsed) {
      if (typeof entry === 'string') {
        for (const tok of entry.split(/[,/|•+]+/)) {
          register(tok, null, fallbackTotal, true, false);
        }
      } else if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        const langName = String(obj.language || obj.lang || obj.name || '').trim();
        if (langName) {
          const dubbed = parseNonNegativeInt(
            obj.episodes_dubbed ?? obj.episodesDubbed ?? obj.dubbed_episodes ?? obj.dubbedCount
          );
          const total = parsePositiveInt(
            obj.total_episodes ?? obj.totalEpisodes ?? obj.episodes ?? obj.episodes_count
          );
          const explicitlyUnavailable =
            obj.available === false ||
            String(obj.status || '').toLowerCase() === 'unavailable';
          const isVerified = Boolean(obj.verified || obj.source_url || obj.url);
          register(langName, dubbed, total, !explicitlyUnavailable, isVerified);
        }
      }
    }
  } else if (parsed && typeof parsed === 'object') {
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof val === 'number') {
        register(key, parseNonNegativeInt(val), fallbackTotal, val > 0, true);
      } else if (typeof val === 'boolean') {
        register(key, null, fallbackTotal, val, false);
      } else if (typeof val === 'string') {
        const lower = val.trim().toLowerCase();
        const ratioMatch = lower.match(/^(\d+)\s*\/\s*(\d+)$/);
        if (ratioMatch) {
          register(key, Number(ratioMatch[1]), Number(ratioMatch[2]), Number(ratioMatch[1]) > 0, true);
        } else if (lower === 'unavailable' || lower === 'none' || lower === 'false') {
          register(key, 0, fallbackTotal, false, false);
        } else {
          register(key, null, fallbackTotal, true, lower === 'verified');
        }
      } else if (val && typeof val === 'object') {
        const obj = val as Record<string, unknown>;
        const dubbed = parseNonNegativeInt(
          obj.episodes_dubbed ?? obj.episodesDubbed ?? obj.dubbed_episodes ?? obj.dubbedCount
        );
        const total = parsePositiveInt(
          obj.total_episodes ?? obj.totalEpisodes ?? obj.episodes ?? obj.episodes_count
        );
        const explicitlyUnavailable =
          obj.available === false ||
          String(obj.status || '').toLowerCase() === 'unavailable';
        const isVerified = Boolean(obj.verified || obj.source_url || obj.url);
        register(key, dubbed, total, !explicitlyUnavailable, isVerified);
      }
    }
  } else if (typeof parsed === 'string') {
    for (const tok of parsed.split(/[,/|•+]+/)) {
      register(tok, null, fallbackTotal, true, false);
    }
  }

  return map;
}

function buildLanguageRows(
  langMap: Map<string, VerifiedLangCount>,
  fallbackTotal: number | null,
  _hasOfficialEvidence: boolean
): LanguageDubProgress[] {
  const orderedLanguages: string[] = [...CORE_INDIAN_DUB_LANGUAGES];
  for (const lang of langMap.keys()) {
    if (!orderedLanguages.includes(lang)) {
      orderedLanguages.push(lang);
    }
  }

  return orderedLanguages.map((language) => {
    const info = langMap.get(language);
    const resolvedPlatforms = mergeCanonicalPlatformLists(info?.platforms, info?.platformName);
    const resolvedPlatformName =
      resolvedPlatforms.length > 0 ? resolvedPlatforms.join(', ') : info?.platformName ?? null;
    if (!info || !info.available) {
      return {
        language,
        status: 'unavailable',
        availabilityStatus: info?.availabilityStatus,
        episodesDubbed: null,
        totalEpisodes: fallbackTotal,
        percent: 0,
        label: 'Unavailable',
        badgeText: 'Unavailable',
        isVerified: false,
        platformName: resolvedPlatformName,
        platforms: resolvedPlatforms,
      };
    }

    const total = info.totalEpisodes ?? fallbackTotal;
    const dubbed = info.episodesDubbed;
    const matrixStatus = info.availabilityStatus;

    // Explicit D1 anime_dub_matrix availability_status handling
    if (matrixStatus) {
      const isVerifiedStatus =
        matrixStatus === 'complete' ||
        matrixStatus === 'partial' ||
        matrixStatus === 'ongoing' ||
        matrixStatus === 'discontinued' ||
        matrixStatus === 'announced';
      const evidenceNote = info.evidenceNote ?? null;

      if (matrixStatus === 'complete') {
        const effTotal = total ?? (dubbed !== null && dubbed > 0 ? dubbed : null);
        const effDubbed = dubbed !== null && dubbed > 0 ? dubbed : effTotal;
        const badgeText =
          effDubbed !== null && effTotal !== null && effTotal > 0
            ? `${effDubbed}/${effTotal} eps · Complete`
            : 'Complete';
        return {
          language,
          status: 'complete',
          availabilityStatus: 'complete',
          episodesDubbed: effDubbed,
          totalEpisodes: effTotal,
          percent: 100,
          label: badgeText,
          badgeText,
          isVerified: isVerifiedStatus,
          platformName: resolvedPlatformName,
          platforms: resolvedPlatforms,
          evidenceNote,
        };
      }

      if (matrixStatus === 'partial') {
        const effDubbed = dubbed !== null && dubbed >= 0 ? dubbed : null;
        const effTotal = total !== null && total > 0 ? total : null;
        const pct =
          effDubbed !== null && effTotal !== null
            ? Math.round((Math.min(effDubbed, effTotal) / effTotal) * 100)
            : 50;
        const badgeText =
          effDubbed !== null && effTotal !== null
            ? `${effDubbed}/${effTotal} eps · Partial`
            : effDubbed !== null
              ? `${effDubbed} eps · Partial`
              : 'Partial';
        return {
          language,
          status: 'partial',
          availabilityStatus: 'partial',
          episodesDubbed: effDubbed,
          totalEpisodes: effTotal,
          percent: pct,
          label: badgeText,
          badgeText,
          isVerified: isVerifiedStatus,
          platformName: resolvedPlatformName,
          platforms: resolvedPlatforms,
          evidenceNote,
        };
      }

      if (matrixStatus === 'ongoing') {
        const effDubbed = dubbed !== null && dubbed >= 0 ? dubbed : null;
        const effTotal = total !== null && total > 0 ? total : null;
        const pct =
          effDubbed !== null && effTotal !== null
            ? Math.round((Math.min(effDubbed, effTotal) / effTotal) * 100)
            : 50;
        const badgeText =
          effDubbed !== null && effTotal !== null
            ? `${effDubbed}/${effTotal} eps · Ongoing`
            : effDubbed !== null
              ? `${effDubbed} eps · Ongoing`
              : 'Ongoing';
        return {
          language,
          status: 'ongoing',
          availabilityStatus: 'ongoing',
          episodesDubbed: effDubbed,
          totalEpisodes: effTotal,
          percent: pct,
          label: badgeText,
          badgeText,
          isVerified: isVerifiedStatus,
          platformName: resolvedPlatformName,
          platforms: resolvedPlatforms,
          evidenceNote,
        };
      }

      if (matrixStatus === 'discontinued') {
        const effDubbed = dubbed !== null && dubbed >= 0 ? dubbed : null;
        const effTotal = total !== null && total > 0 ? total : null;
        const pct =
          effDubbed !== null && effTotal !== null
            ? Math.round((Math.min(effDubbed, effTotal) / effTotal) * 100)
            : 0;
        const badgeText =
          effDubbed !== null && effTotal !== null
            ? `${effDubbed}/${effTotal} eps · Discontinued`
            : effDubbed !== null
              ? `${effDubbed} eps · Discontinued`
              : 'Discontinued';
        return {
          language,
          status: 'discontinued',
          availabilityStatus: 'discontinued',
          episodesDubbed: effDubbed,
          totalEpisodes: effTotal,
          percent: pct,
          label: badgeText,
          badgeText,
          isVerified: isVerifiedStatus,
          platformName: resolvedPlatformName,
          platforms: resolvedPlatforms,
          evidenceNote,
        };
      }

      if (matrixStatus === 'announced') {
        return {
          language,
          status: 'announced',
          availabilityStatus: 'announced',
          episodesDubbed: null,
          totalEpisodes: total,
          percent: 0,
          label: 'Announced',
          badgeText: 'Announced',
          isVerified: isVerifiedStatus,
          platformName: resolvedPlatformName,
          platforms: resolvedPlatforms,
          evidenceNote,
        };
      }

      // 'unverified' status from matrix
      return {
        language,
        status: 'available',
        availabilityStatus: 'unverified',
        episodesDubbed: null,
        totalEpisodes: total,
        percent: 100,
        label: 'Available',
        badgeText: 'Available',
        isVerified: false,
        platformName: resolvedPlatformName,
        platforms: resolvedPlatforms,
        evidenceNote,
      };
    }

    // Legacy / inline episode ratios when verified dubbed count exists
    if (dubbed !== null && total !== null && total > 0) {
      const clampedDubbed = Math.min(dubbed, total);
      const percent = Math.round((clampedDubbed / total) * 100);
      if (clampedDubbed >= total) {
        return {
          language,
          status: 'complete',
          episodesDubbed: clampedDubbed,
          totalEpisodes: total,
          percent: 100,
          label: `${clampedDubbed}/${total} episodes`,
          badgeText: 'Fully Dubbed',
          isVerified: Boolean(info.verified),
          platformName: resolvedPlatformName,
          platforms: resolvedPlatforms,
        };
      }
      if (clampedDubbed > 0) {
        return {
          language,
          status: 'partial',
          episodesDubbed: clampedDubbed,
          totalEpisodes: total,
          percent,
          label: `${clampedDubbed}/${total} episodes`,
          badgeText: 'In Progress',
          isVerified: Boolean(info.verified),
          platformName: resolvedPlatformName,
          platforms: resolvedPlatforms,
        };
      }
      return {
        language,
        status: 'unavailable',
        episodesDubbed: 0,
        totalEpisodes: total,
        percent: 0,
        label: 'Unavailable',
        badgeText: 'Unavailable',
        isVerified: false,
        platformName: resolvedPlatformName,
        platforms: resolvedPlatforms,
      };
    }

    if (dubbed !== null && dubbed > 0) {
      return {
        language,
        status: 'partial',
        episodesDubbed: dubbed,
        totalEpisodes: null,
        percent: 65,
        label: `${dubbed} ${dubbed === 1 ? 'episode' : 'episodes'} dubbed`,
        badgeText: 'Dubbed',
        isVerified: Boolean(info.verified),
        platformName: resolvedPlatformName,
        platforms: resolvedPlatforms,
      };
    }

    // Fallback: language is listed without anime_dub_matrix rows -> always "Available" (never "Verified")
    return {
      language,
      status: 'available',
      episodesDubbed: null,
      totalEpisodes: total,
      percent: 100,
      label: 'Available',
      badgeText: 'Available',
      isVerified: false,
      platformName: resolvedPlatformName,
      platforms: resolvedPlatforms,
    };
  });
}

/**
 * Builds visual dub progress breakdown (including optional multi-season tabs)
 * from any D1 anime detail or catalog record.
 */
export function buildDubProgressBreakdown(anime: Record<string, unknown> | null | undefined): DubProgressResult {
  if (!anime || typeof anime !== 'object') {
    const emptySeason: SeasonDubProgress = {
      seasonKey: 'overall',
      seasonLabel: 'All Seasons',
      totalEpisodes: null,
      languages: buildLanguageRows(new Map(), null, false),
    };
    return { seasons: [emptySeason], hasMultipleSeasons: false, overall: emptySeason };
  }

  const totalEpisodes = parsePositiveInt(
    anime.episodes_count ?? anime.episodes ?? anime.episode_count
  );
  const hasOfficialEvidence = Boolean(
    typeof anime.official_source_url === 'string' && anime.official_source_url.trim().startsWith('http')
  );

  // 1. Collect baseline available languages from top-level `languages` & `platforms_data`
  const baseLangMap = new Map<string, VerifiedLangCount>();
  const topTokens = [
    ...extractLanguageTokens(anime.languages),
    ...extractLanguageTokens(anime.platforms_data),
    ...extractLanguageTokens(anime.streaming_partners),
  ];

  const parsedPlatforms = safeJsonParse(anime.platforms_data ?? anime.streaming_partners);
  const platformHasVerifiedUrl = Array.isArray(parsedPlatforms)
    ? parsedPlatforms.some(
        (p) => p && typeof p === 'object' && typeof (p as Record<string, unknown>).url === 'string' && String((p as Record<string, unknown>).url).trim().startsWith('http')
      )
    : false;

  for (const lang of topTokens) {
    baseLangMap.set(lang, {
      episodesDubbed: null,
      totalEpisodes,
      available: true,
      verified: false,
    });
  }

  // Merge any per-partner episodes_dubbed info from platforms_data
  if (Array.isArray(parsedPlatforms)) {
    for (const p of parsedPlatforms) {
      if (!p || typeof p !== 'object') continue;
      const pObj = p as Record<string, unknown>;
      const pDubMatrix = pObj.dub_matrix ?? pObj.dubProgress ?? pObj.dub_progress;
      if (pDubMatrix) {
        const subMap = parseLanguageMap(pDubMatrix, totalEpisodes);
        for (const [k, v] of subMap.entries()) {
          baseLangMap.set(k, v);
        }
      }
    }
  }

  const fallbackBaseLangMap = new Map(baseLangMap);

  // 2. Inspect optional `dub_matrix` (D1 `anime_dub_matrix` rows, per-language object, OR array of season objects)
  const rawDubMatrix = safeJsonParse(anime.dub_matrix ?? anime.dubProgress ?? anime.dub_progress);
  const rawSeasons = safeJsonParse(
    anime.seasons ?? anime.mixed_entries ?? anime.mixedEntries ?? anime.seasonsList
  );
  const hasReleasedMixedSiblings = hasReleasedMixedEntry(rawSeasons);
  const seasonEntries: SeasonDubProgress[] = [];
  let releasedPartsTotalDelta = 0;

  if (isD1DubMatrixRowArray(rawDubMatrix)) {
    const matrixRowsBySeason = new Map<number, RawD1DubMatrixRow[]>();
    for (const mRow of rawDubMatrix) {
      if (!mRow || typeof mRow !== 'object') continue;
      const sNum = Math.max(1, parsePositiveInt(mRow.season_number ?? mRow.season) ?? 1);
      const bucket = matrixRowsBySeason.get(sNum) || [];
      bucket.push(mRow);
      matrixRowsBySeason.set(sNum, bucket);
    }

    const buildSlotMapFromMatrixRows = (
      rows: RawD1DubMatrixRow[],
      slotTotal: number | null
    ): { langMap: Map<string, VerifiedLangCount>; resolvedSlotTotal: number | null } => {
      const slotMap = new Map<string, VerifiedLangCount>();
      let maxMatrixTotal: number | null = null;
      for (const r of rows) {
        const t = parsePositiveInt(r.total_episodes ?? r.totalEpisodes);
        if (t !== null && (maxMatrixTotal === null || t > maxMatrixTotal)) {
          maxMatrixTotal = t;
        }
      }
      const resolvedSlotTotal = slotTotal ?? maxMatrixTotal;

      interface ParsedMatrixCandidate {
        dubbed: number | null;
        rowTotal: number | null;
        availabilityStatus: DubMatrixAvailabilityStatus;
        isVerified: boolean;
        isAvailable: boolean;
        platforms: string[];
        evidenceNote: string | null;
      }

      // 1. Group rows by normalized language name so multi-platform rows for the same
      //    (season, language) can be ranked cleanly instead of blindly overwriting.
      const candidatesByLang = new Map<string, ParsedMatrixCandidate[]>();
      for (const mRow of rows) {
        const langName = dubMatrixLanguageCodeToName(mRow.language_code ?? mRow.language);
        if (!langName || isExcludedLanguage(langName)) continue;

        const rawStatus = String(mRow.availability_status || '')
          .trim()
          .toLowerCase();
        const dubbed = parseNonNegativeInt(
          mRow.dubbed_episodes ?? mRow.episodes_dubbed ?? mRow.episodesDubbed
        );
        const rowTotal =
          parsePositiveInt(mRow.total_episodes ?? mRow.totalEpisodes) ?? resolvedSlotTotal;

        let availabilityStatus: DubMatrixAvailabilityStatus = 'unverified';
        if (
          rawStatus === 'complete' ||
          rawStatus === 'partial' ||
          rawStatus === 'ongoing' ||
          rawStatus === 'discontinued' ||
          rawStatus === 'announced' ||
          rawStatus === 'unavailable' ||
          rawStatus === 'unverified'
        ) {
          availabilityStatus = rawStatus;
        } else if (dubbed !== null && rowTotal !== null && rowTotal > 0 && dubbed >= rowTotal) {
          availabilityStatus = 'complete';
        } else if (dubbed !== null && dubbed > 0) {
          availabilityStatus = 'partial';
        }

        const isVerified =
          availabilityStatus === 'complete' ||
          availabilityStatus === 'partial' ||
          availabilityStatus === 'ongoing' ||
          availabilityStatus === 'discontinued' ||
          availabilityStatus === 'announced';
        const isAvailable = availabilityStatus !== 'unavailable';
        const rowPlatforms = mergeCanonicalPlatformLists(
          typeof (mRow.platform_name ?? mRow.platform) === 'string'
            ? String(mRow.platform_name ?? mRow.platform)
            : null
        );
        const evidenceNote = extractPublicDubEvidenceNote(mRow.evidence_note);

        const list = candidatesByLang.get(langName) || [];
        list.push({
          dubbed,
          rowTotal,
          availabilityStatus,
          isVerified,
          isAvailable,
          platforms: rowPlatforms,
          evidenceNote,
        });
        candidatesByLang.set(langName, list);
      }

      // 2. For each language in this season, pick the highest-priority row
      //    (`complete` ALWAYS ahead of `partial`/lower statuses, tie-breaking by highest `dubbed_episodes`)
      //    and merge ALL canonically deduplicated platforms from every available row.
      for (const [langName, candidates] of candidatesByLang.entries()) {
        const ranked = [...candidates].sort((a, b) => {
          const rankDiff =
            getDubAvailabilityStatusPriority(b.availabilityStatus) -
            getDubAvailabilityStatusPriority(a.availabilityStatus);
          if (rankDiff !== 0) return rankDiff;
          const dubbedDiff = (b.dubbed ?? -1) - (a.dubbed ?? -1);
          if (dubbedDiff !== 0) return dubbedDiff;
          const totalDiff = (b.rowTotal ?? -1) - (a.rowTotal ?? -1);
          if (totalDiff !== 0) return totalDiff;
          const noteDiff = (b.evidenceNote ? 1 : 0) - (a.evidenceNote ? 1 : 0);
          if (noteDiff !== 0) return noteDiff;
          return b.platforms.length - a.platforms.length;
        });

        const best = ranked[0];
        const availableCandidates = ranked.filter((c) => c.isAvailable);
        const mergedPlatforms = mergeCanonicalPlatformLists(
          ...availableCandidates.map((c) => c.platforms)
        );
        const mergedPlatformName = mergedPlatforms.length > 0 ? mergedPlatforms.join(', ') : null;
        const bestEvidenceNote =
          best.evidenceNote ??
          ranked.find(
            (c) => c.availabilityStatus === best.availabilityStatus && Boolean(c.evidenceNote)
          )?.evidenceNote ??
          null;

        slotMap.set(langName, {
          episodesDubbed: best.dubbed,
          totalEpisodes: best.rowTotal,
          available: best.isAvailable,
          verified: best.isVerified,
          availabilityStatus: best.availabilityStatus,
          platformName: mergedPlatformName,
          platforms: mergedPlatforms,
          evidenceNote: bestEvidenceNote,
        });

        // 3. Update anime-wide baseLangMap ONCE per (season, language) using the merged winner
        //    so duplicate platform rows in the same season never double-count episodes or downgrade Complete.
        if (best.isAvailable) {
          const prev = baseLangMap.get(langName);
          const hasPrevMatrix = Boolean(prev?.availabilityStatus);
          const nextDubbed =
            hasPrevMatrix && best.dubbed !== null && prev?.episodesDubbed !== null && prev?.episodesDubbed !== undefined
              ? prev.episodesDubbed + best.dubbed
              : best.dubbed ?? prev?.episodesDubbed ?? null;
          const nextTotal =
            hasPrevMatrix && best.rowTotal !== null && prev?.totalEpisodes !== null && prev?.totalEpisodes !== undefined
              ? prev.totalEpisodes + best.rowTotal
              : best.rowTotal ?? prev?.totalEpisodes ?? totalEpisodes;
          const combinedPlatforms = mergeCanonicalPlatformLists(
            prev?.platforms,
            prev?.platformName,
            mergedPlatforms
          );
          baseLangMap.set(langName, {
            episodesDubbed: nextDubbed,
            totalEpisodes: nextTotal,
            available: true,
            verified: best.isVerified || Boolean(prev?.verified),
            availabilityStatus: hasPrevMatrix
              ? prev?.availabilityStatus === 'partial' || best.availabilityStatus === 'partial'
                ? 'partial'
                : prev?.availabilityStatus === 'ongoing' || best.availabilityStatus === 'ongoing'
                  ? 'ongoing'
                  : best.availabilityStatus
              : best.availabilityStatus,
            platformName: combinedPlatforms.length > 0 ? combinedPlatforms.join(', ') : null,
            platforms: combinedPlatforms,
            evidenceNote: bestEvidenceNote ?? prev?.evidenceNote ?? null,
          });
        }
      }

      return { langMap: slotMap, resolvedSlotTotal };
    };

    const coveredSeasons = new Set<number>();
    const claimedMatrixSeasonNumbers = new Set<number>();
    const usedEntryKeys = new Set<string>();
    const makeUniqueEntryKey = (rawId: unknown, slotNum: number): string => {
      const cleaned = String(rawId ?? '').trim();
      let candidate = cleaned && !usedEntryKeys.has(cleaned) ? cleaned : `season_${slotNum}`;
      if (usedEntryKeys.has(candidate)) {
        candidate = `${candidate}_${slotNum}`;
      }
      while (usedEntryKeys.has(candidate)) {
        candidate = `${candidate}_dup`;
      }
      usedEntryKeys.add(candidate);
      return candidate;
    };

    if (Array.isArray(rawSeasons) && rawSeasons.length > 0) {
      const explicitSeasonCounts = new Map<number, number>();
      for (const rawItem of rawSeasons) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const itemRec = rawItem as Record<string, unknown>;
        const expNum = parsePositiveInt(itemRec.seasonNumber ?? itemRec.season);
        if (expNum !== null) {
          explicitSeasonCounts.set(expNum, (explicitSeasonCounts.get(expNum) || 0) + 1);
        }
      }

      rawSeasons.forEach((entry: unknown, idx: number) => {
        const slotNumber = idx + 1;
        coveredSeasons.add(slotNumber);
        const sObj =
          entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
        const entryKey = makeUniqueEntryKey(sObj.id, slotNumber);
        const explicitSeasonNum = parsePositiveInt(sObj.seasonNumber ?? sObj.season);
        const entryType =
          sObj.entryType || sObj.entry_type || sObj.type
            ? normalizeSeasonEntryType(sObj.entryType ?? sObj.entry_type ?? sObj.type)
            : null;
        const rawCustomDisplayTitle =
          String(
            sObj.displayTitle ??
              sObj.display_title ??
              sObj.arcName ??
              sObj.arc_name ??
              sObj.title ??
              sObj.name ??
              ''
          ).trim() || null;
        const rawSeasonLabel = formatSeasonEntryDisplayTitle(sObj, idx);
        const releaseYear = parsePositiveInt(sObj.releaseYear ?? sObj.release_year ?? sObj.year);
        const releaseDate = extractSeasonReleaseDate(sObj);
        const normalizedParts = normalizeSeasonParts(sObj.parts);
        const seasonPartsProp = normalizedParts.length > 0 ? { parts: normalizedParts } : {};

        const rawExplicitTotal = parsePositiveInt(
          sObj.episodes ??
            sObj.episode_count ??
            sObj.episodeCount ??
            sObj.total_episodes ??
            sObj.totalEpisodes
        );

        const isUpcomingPrecheck = isUpcomingSeasonEntry({
          entry: sObj,
          parentAnime: anime,
          seasonNumber: slotNumber,
          totalSeasonsCount: rawSeasons.length,
          hasReleasedSiblings: hasReleasedMixedSiblings,
          seasonMatrixRows: [],
          totalEpisodes: rawExplicitTotal,
        });

        const rawSlotTotal = !isUpcomingPrecheck
          ? resolveSeasonTotalWithParts(rawExplicitTotal, normalizedParts)
          : rawExplicitTotal;
        if (
          !isUpcomingPrecheck &&
          rawSlotTotal !== null &&
          rawExplicitTotal !== null &&
          rawSlotTotal > rawExplicitTotal
        ) {
          releasedPartsTotalDelta += rawSlotTotal - rawExplicitTotal;
        }

        const sharesSeasonNumWithSibling =
          explicitSeasonNum !== null && (explicitSeasonCounts.get(explicitSeasonNum) || 0) > 1;

        let matchingRows: RawD1DubMatrixRow[] = [];
        if (!isUpcomingPrecheck) {
          const directRows = matrixRowsBySeason.get(slotNumber) || [];
          if (directRows.length > 0) {
            matchingRows = directRows;
            claimedMatrixSeasonNumbers.add(slotNumber);
          } else if (
            explicitSeasonNum !== null &&
            !claimedMatrixSeasonNumbers.has(explicitSeasonNum)
          ) {
            const explicitRows = matrixRowsBySeason.get(explicitSeasonNum) || [];
            if (explicitRows.length > 0) {
              matchingRows = explicitRows;
              claimedMatrixSeasonNumbers.add(explicitSeasonNum);
              coveredSeasons.add(explicitSeasonNum);
            }
          }
        } else if (!sharesSeasonNumWithSibling) {
          const directRows = matrixRowsBySeason.get(slotNumber) || [];
          // For Upcoming entries with TBA (0/null) episodes, ignore stale complete/partial rows
          matchingRows =
            rawSlotTotal === null
              ? directRows.filter((r) => {
                  const avail = String(r.availability_status || '').trim().toLowerCase();
                  return avail === 'announced' || avail === 'unverified';
                })
              : directRows;
        }

        const isUpcoming = isUpcomingSeasonEntry({
          entry: sObj,
          parentAnime: anime,
          seasonNumber: slotNumber,
          totalSeasonsCount: rawSeasons.length,
          hasReleasedSiblings: hasReleasedMixedSiblings,
          seasonMatrixRows: matchingRows,
          totalEpisodes: rawSlotTotal,
        });
        const customDisplayTitle =
          rawCustomDisplayTitle && isUpcoming
            ? stripUpcomingSeasonMarker(rawCustomDisplayTitle, slotNumber) || null
            : rawCustomDisplayTitle;
        const seasonLabel = isUpcoming
          ? stripUpcomingSeasonMarker(rawSeasonLabel, slotNumber)
          : rawSeasonLabel;

        if (matchingRows.length > 0) {
          const { langMap, resolvedSlotTotal } = buildSlotMapFromMatrixRows(
            matchingRows,
            rawSlotTotal ?? (rawSeasons.length === 1 ? totalEpisodes : null)
          );
          for (const part of normalizedParts) {
            const partPlatList = part.platforms && part.platforms.length > 0
              ? part.platforms
              : part.platform
                ? [part.platform]
                : [];
            for (const partLang of part.languages) {
              if (!langMap.has(partLang)) {
                langMap.set(partLang, {
                  episodesDubbed: null,
                  totalEpisodes: resolvedSlotTotal,
                  available: true,
                  verified: false,
                  platformName: partPlatList.length > 0 ? partPlatList.join(', ') : null,
                  platforms: partPlatList,
                });
              }
            }
          }
          seasonEntries.push({
            entryKey,
            seasonKey: `season_${slotNumber}`,
            seasonNumber: slotNumber,
            seasonLabel,
            displayTitle: customDisplayTitle,
            entryType,
            releaseYear,
            releaseDate,
            isUpcoming,
            totalEpisodes: resolvedSlotTotal,
            hasMatrixRows: true,
            languages: buildLanguageRows(langMap, resolvedSlotTotal, false),
            ...seasonPartsProp,
          });
        } else {
          const sLangsRaw = sObj.dub_matrix ?? sObj.languages;
          const sLangMap = sLangsRaw
            ? parseLanguageMap(sLangsRaw, rawSlotTotal)
            : new Map(fallbackBaseLangMap);
          for (const part of normalizedParts) {
            for (const partLang of part.languages) {
              if (!sLangMap.has(partLang)) {
                sLangMap.set(partLang, {
                  episodesDubbed: null,
                  totalEpisodes: rawSlotTotal,
                  available: true,
                  verified: false,
                  platformName: part.platform || null,
                  platforms: part.platform ? [part.platform] : [],
                });
              }
            }
          }
          seasonEntries.push({
            entryKey,
            seasonKey: `season_${slotNumber}`,
            seasonNumber: slotNumber,
            seasonLabel,
            displayTitle: customDisplayTitle,
            entryType,
            releaseYear,
            releaseDate,
            isUpcoming,
            totalEpisodes: rawSlotTotal,
            hasMatrixRows: false,
            languages: buildLanguageRows(sLangMap, rawSlotTotal, false),
            ...seasonPartsProp,
          });
        }
      });
    }

    const sortedMatrixSeasons = Array.from(matrixRowsBySeason.keys()).sort((a, b) => a - b);
    for (const sNum of sortedMatrixSeasons) {
      if (coveredSeasons.has(sNum)) continue;
      const rows = matrixRowsBySeason.get(sNum) || [];
      const fallbackSlotTotal = sortedMatrixSeasons.length === 1 ? totalEpisodes : null;
      const { langMap, resolvedSlotTotal } = buildSlotMapFromMatrixRows(rows, fallbackSlotTotal);
      const isUpcoming = isUpcomingSeasonEntry({
        parentAnime: anime,
        seasonNumber: sNum,
        totalSeasonsCount: sortedMatrixSeasons.length,
        hasReleasedSiblings: false,
        seasonMatrixRows: rows,
        totalEpisodes: resolvedSlotTotal,
      });
      seasonEntries.push({
        entryKey: makeUniqueEntryKey(undefined, sNum),
        seasonKey: `season_${sNum}`,
        seasonNumber: sNum,
        seasonLabel: `Season ${sNum}`,
        displayTitle: null,
        entryType: 'TV Season',
        releaseYear: null,
        releaseDate: sortedMatrixSeasons.length === 1 ? extractSeasonReleaseDate(anime) : null,
        isUpcoming,
        totalEpisodes: resolvedSlotTotal,
        hasMatrixRows: true,
        languages: buildLanguageRows(langMap, resolvedSlotTotal, false),
      });
    }
  } else {
    const extractSeasonList = (candidate: unknown): RawSeasonDubEntry[] => {
      if (!candidate) return [];
      if (Array.isArray(candidate)) {
        return candidate.filter(
          (item): item is RawSeasonDubEntry =>
            Boolean(
              item &&
                typeof item === 'object' &&
                ('season' in item || 'languages' in item || 'dubs' in item || 'name' in item)
            )
        );
      }
      if (typeof candidate === 'object') {
        const obj = candidate as Record<string, unknown>;
        if (Array.isArray(obj.seasons)) {
          return extractSeasonList(obj.seasons);
        }
        const keys = Object.keys(obj);
        const looksLikeSeasonKeys =
          keys.length > 0 &&
          keys.every((k) =>
            /^(season\s*\d+|s\d+|season_\d+|movie|ova|part\s*\d+)$/i.test(k.trim())
          );
        if (looksLikeSeasonKeys) {
          return keys.map((k) => {
            const val = obj[k];
            if (val && typeof val === 'object' && !Array.isArray(val)) {
              const vObj = val as Record<string, unknown>;
              if ('languages' in vObj || 'dubs' in vObj) {
                return { name: k, ...(vObj as RawSeasonDubEntry) };
              }
              return { name: k, languages: vObj };
            }
            return { name: k, languages: val as RawSeasonDubEntry['languages'] };
          });
        }
      }
      return [];
    };

    const dubMatrixSeasons = extractSeasonList(rawDubMatrix);
    if (dubMatrixSeasons.length > 0) {
      dubMatrixSeasons.forEach((s, idx) => {
        const entryType =
          s.entryType || s.entry_type || s.type
            ? normalizeSeasonEntryType(s.entryType ?? s.entry_type ?? s.type)
            : null;
        const rawCustomDisplayTitle =
          String(
            s.displayTitle ?? s.display_title ?? s.arcName ?? s.arc_name ?? ''
          ).trim() || null;
        const rawSeasonLabel = formatSeasonEntryDisplayTitle(s, idx);
        const releaseYear = parsePositiveInt(s.releaseYear ?? s.release_year ?? s.year);
        const releaseDate = extractSeasonReleaseDate(s as Record<string, unknown>);
        const rawSTotal = parsePositiveInt(
          s.total_episodes ?? s.totalEpisodes ?? s.episodes ?? s.episodes_count
        );
        const matchingRawSeason =
          Array.isArray(rawSeasons) && rawSeasons[idx] && typeof rawSeasons[idx] === 'object'
            ? (rawSeasons[idx] as Record<string, unknown>)
            : null;
        const normalizedParts = normalizeSeasonParts(s.parts ?? matchingRawSeason?.parts);
        const isUpcomingPrecheck = isUpcomingSeasonEntry({
          entry: s as Record<string, unknown>,
          parentAnime: anime,
          seasonNumber: idx + 1,
          totalSeasonsCount: dubMatrixSeasons.length,
          hasReleasedSiblings: hasReleasedMixedSiblings,
          totalEpisodes: rawSTotal,
        });
        const sTotal = !isUpcomingPrecheck
          ? resolveSeasonTotalWithParts(rawSTotal, normalizedParts)
          : rawSTotal;
        if (
          !isUpcomingPrecheck &&
          sTotal !== null &&
          rawSTotal !== null &&
          sTotal > rawSTotal
        ) {
          releasedPartsTotalDelta += sTotal - rawSTotal;
        }
        const isUpcoming = isUpcomingSeasonEntry({
          entry: s as Record<string, unknown>,
          parentAnime: anime,
          seasonNumber: idx + 1,
          totalSeasonsCount: dubMatrixSeasons.length,
          hasReleasedSiblings: hasReleasedMixedSiblings,
          totalEpisodes: sTotal,
        });
        const customDisplayTitle =
          rawCustomDisplayTitle && isUpcoming
            ? stripUpcomingSeasonMarker(rawCustomDisplayTitle, idx + 1) || null
            : rawCustomDisplayTitle;
        const seasonLabel = isUpcoming
          ? stripUpcomingSeasonMarker(rawSeasonLabel, idx + 1)
          : rawSeasonLabel;
        const langMap = parseLanguageMap(s.languages ?? s.dubs, sTotal);
        seasonEntries.push({
          seasonKey: `season_${idx + 1}`,
          seasonNumber: idx + 1,
          seasonLabel,
          displayTitle: customDisplayTitle,
          entryType,
          releaseYear,
          releaseDate,
          isUpcoming,
          totalEpisodes: sTotal,
          hasMatrixRows: true,
          languages: buildLanguageRows(
            langMap,
            sTotal,
            hasOfficialEvidence || platformHasVerifiedUrl
          ),
          ...(normalizedParts.length > 0 ? { parts: normalizedParts } : {}),
        });
      });
    } else if (rawDubMatrix && typeof rawDubMatrix === 'object' && !Array.isArray(rawDubMatrix)) {
      const flatMap = parseLanguageMap(rawDubMatrix, totalEpisodes);
      for (const [k, v] of flatMap.entries()) {
        baseLangMap.set(k, v);
      }
    }
  }

  // 3. Also check `seasons` / `mixed_entries` if no dub_matrix seasons existed
  if (seasonEntries.length === 0) {
    if (Array.isArray(rawSeasons) && rawSeasons.length > 0) {
      const hasCustomMeta = rawSeasons.some((entry: unknown) => {
        if (!entry || typeof entry !== 'object') return false;
        const obj = entry as Record<string, unknown>;
        return Boolean(
          String(
            obj.displayTitle ??
              obj.display_title ??
              obj.arcName ??
              obj.arc_name ??
              obj.title ??
              obj.name ??
              ''
          ).trim() ||
            String(obj.entryType ?? obj.entry_type ?? obj.type ?? '').trim() ||
            String(
              obj.status ?? obj.airing_status ?? obj.airingStatus ?? obj.release_status ?? ''
            ).trim() ||
            parsePositiveInt(obj.releaseYear ?? obj.release_year ?? obj.year) ||
            extractSeasonReleaseDate(obj) ||
            normalizeSeasonParts(obj.parts).length > 0
        );
      });
      if (rawSeasons.length > 1 || hasCustomMeta) {
        const usedFallbackEntryKeys = new Set<string>();
        rawSeasons.forEach((entry: unknown, idx: number) => {
          if (!entry || typeof entry !== 'object') return;
          const sObj = entry as Record<string, unknown>;
          const rawId = String(sObj.id ?? '').trim();
          let entryKey =
            rawId && !usedFallbackEntryKeys.has(rawId) ? rawId : `season_${idx + 1}`;
          if (usedFallbackEntryKeys.has(entryKey)) {
            entryKey = `${entryKey}_${idx + 1}`;
          }
          usedFallbackEntryKeys.add(entryKey);
          const entryType =
            sObj.entryType || sObj.entry_type || sObj.type
              ? normalizeSeasonEntryType(sObj.entryType ?? sObj.entry_type ?? sObj.type)
              : null;
          const rawCustomDisplayTitle =
            String(
              sObj.displayTitle ??
                sObj.display_title ??
                sObj.arcName ??
                sObj.arc_name ??
                sObj.title ??
                sObj.name ??
                ''
            ).trim() || null;
          const rawSeasonLabel = formatSeasonEntryDisplayTitle(sObj, idx);
          const releaseYear = parsePositiveInt(sObj.releaseYear ?? sObj.release_year ?? sObj.year);
          const releaseDate = extractSeasonReleaseDate(sObj);
          const normalizedParts = normalizeSeasonParts(sObj.parts);
          const rawExplicitTotal = parsePositiveInt(
            sObj.episodes ?? sObj.episode_count ?? sObj.episodeCount
          );
          const isUpcoming = isUpcomingSeasonEntry({
            entry: sObj,
            parentAnime: anime,
            seasonNumber: idx + 1,
            totalSeasonsCount: rawSeasons.length,
            hasReleasedSiblings: hasReleasedMixedSiblings,
            totalEpisodes: rawExplicitTotal,
          });
          const sTotal = !isUpcoming
            ? resolveSeasonTotalWithParts(rawExplicitTotal, normalizedParts)
            : rawExplicitTotal;
          if (
            !isUpcoming &&
            sTotal !== null &&
            rawExplicitTotal !== null &&
            sTotal > rawExplicitTotal
          ) {
            releasedPartsTotalDelta += sTotal - rawExplicitTotal;
          }
          const customDisplayTitle =
            rawCustomDisplayTitle && isUpcoming
              ? stripUpcomingSeasonMarker(rawCustomDisplayTitle, idx + 1) || null
              : rawCustomDisplayTitle;
          const seasonLabel = isUpcoming
            ? stripUpcomingSeasonMarker(rawSeasonLabel, idx + 1)
            : rawSeasonLabel;
          const sLangsRaw = sObj.dub_matrix ?? sObj.languages;
          const sLangMap = sLangsRaw
            ? parseLanguageMap(sLangsRaw, sTotal)
            : new Map(fallbackBaseLangMap);
          for (const part of normalizedParts) {
            for (const partLang of part.languages) {
              if (!sLangMap.has(partLang)) {
                sLangMap.set(partLang, {
                  episodesDubbed: null,
                  totalEpisodes: sTotal,
                  available: true,
                  verified: false,
                  platformName: part.platform || null,
                  platforms: part.platform ? [part.platform] : [],
                });
              }
            }
          }
          seasonEntries.push({
            entryKey,
            seasonKey: `season_${idx + 1}`,
            seasonNumber: idx + 1,
            seasonLabel,
            displayTitle: customDisplayTitle,
            entryType,
            releaseYear,
            releaseDate,
            isUpcoming,
            totalEpisodes: sTotal,
            hasMatrixRows: false,
            languages: buildLanguageRows(sLangMap, sTotal, false),
            ...(normalizedParts.length > 0 ? { parts: normalizedParts } : {}),
          });
        });
      }
    }
  }

  const releasedSeasonEntriesSum = seasonEntries.reduce(
    (acc, s) =>
      acc +
      (!s.isUpcoming && typeof s.totalEpisodes === 'number' && s.totalEpisodes > 0
        ? s.totalEpisodes
        : 0),
    0
  );
  const effectiveOverallTotal =
    releasedPartsTotalDelta > 0 && releasedSeasonEntriesSum > (totalEpisodes ?? 0)
      ? releasedSeasonEntriesSum
      : totalEpisodes;

  const overallIsUpcoming = isUpcomingSeasonEntry({
    parentAnime: anime,
    seasonNumber: 1,
    totalSeasonsCount: 1,
    hasReleasedSiblings: hasReleasedMixedSiblings,
    totalEpisodes: effectiveOverallTotal,
  });
  const overallReleaseYear = parsePositiveInt(anime.release_year ?? anime.releaseYear ?? anime.year);
  const overallReleaseDate = extractSeasonReleaseDate(anime);

  const overall: SeasonDubProgress = {
    seasonKey: 'overall',
    seasonLabel: 'Overview',
    releaseYear: overallReleaseYear,
    releaseDate: overallReleaseDate,
    isUpcoming: overallIsUpcoming,
    totalEpisodes: effectiveOverallTotal,
    hasMatrixRows: isD1DubMatrixRowArray(rawDubMatrix),
    languages: buildLanguageRows(baseLangMap, effectiveOverallTotal, false),
  };

  const allEntriesUpcomingWithoutTotal =
    seasonEntries.length > 0 &&
    seasonEntries.every((s) => s.isUpcoming) &&
    !overall.totalEpisodes;

  if (seasonEntries.length > 1) {
    return {
      seasons: seasonEntries,
      hasMultipleSeasons: true,
      overall,
      overallBadgeText: overall.totalEpisodes
        ? `${overall.totalEpisodes} total episodes`
        : allEntriesUpcomingWithoutTotal
          ? 'Upcoming • Episodes TBA'
          : 'Episode count not verified',
      statusLabel: `${seasonEntries.length} Seasons`,
    };
  }

  if (seasonEntries.length === 1) {
    return {
      seasons: seasonEntries,
      hasMultipleSeasons: false,
      overall: seasonEntries[0],
      overallBadgeText: seasonEntries[0].totalEpisodes
        ? `${seasonEntries[0].totalEpisodes} episodes`
        : seasonEntries[0].isUpcoming
          ? 'Upcoming • Episodes TBA'
          : 'Episode count not verified',
      statusLabel: seasonEntries[0].seasonLabel,
    };
  }

  return {
    seasons: [overall],
    hasMultipleSeasons: false,
    overall,
    overallBadgeText: overall.totalEpisodes
      ? `${overall.totalEpisodes} episodes`
      : overall.isUpcoming
        ? 'Upcoming • Episodes TBA'
        : 'Episode count not verified',
    statusLabel: 'Regional Dub Guide',
  };
}

export type LiveDubScheduleStatus = 'airing' | 'upcoming';

export interface NormalizedSeasonLanguageRow {
  language: string;
  dubbedEpisodes: number | null;
  totalEpisodes: number | null;
  isComplete: boolean;
  availabilityStatus?: DubMatrixAvailabilityStatus;
  liveScheduleStatus?: LiveDubScheduleStatus;
  isVerified?: boolean;
  platformName?: string | null;
  platforms?: string[];
  evidenceNote?: string | null;
}

export interface NormalizedSeasonBreakdown {
  entryKey?: string;
  seasonNumber: number;
  title: string;
  displayTitle?: string | null;
  entryType?: SeasonEntryType | null;
  releaseYear?: number | null;
  releaseDate?: string | null;
  isUpcoming?: boolean;
  totalEpisodes: number | null;
  hasMatrixRows?: boolean;
  languages: NormalizedSeasonLanguageRow[];
  parts?: SeasonPartItem[];
}

export function formatSeasonDubEpisodeBadge(row: {
  dubbedEpisodes: number | null;
  totalEpisodes: number | null;
  isComplete?: boolean;
  availabilityStatus?: DubMatrixAvailabilityStatus;
  liveScheduleStatus?: LiveDubScheduleStatus;
  seasonIsUpcoming?: boolean;
}): {
  text: string;
  tone: 'complete' | 'partial' | 'ongoing' | 'upcoming' | 'discontinued' | 'announced' | 'available';
} {
  const dubbed =
    typeof row.dubbedEpisodes === 'number' && row.dubbedEpisodes >= 0
      ? row.dubbedEpisodes
      : null;
  const total =
    typeof row.totalEpisodes === 'number' && row.totalEpisodes > 0
      ? row.totalEpisodes
      : null;

  // Live IST schedule state takes precedence when the matched season/platform/language is actively Airing or Upcoming
  if (row.liveScheduleStatus === 'airing') {
    if (dubbed !== null && total !== null) {
      return {
        text: `${dubbed}/${total} eps · Airing`,
        tone: 'ongoing',
      };
    }
    if (dubbed !== null && dubbed > 0) {
      return {
        text: `${dubbed} eps · Airing`,
        tone: 'ongoing',
      };
    }
    return {
      text: 'Airing',
      tone: 'ongoing',
    };
  }

  if (row.liveScheduleStatus === 'upcoming') {
    if (dubbed !== null && total !== null) {
      return {
        text: `${dubbed}/${total} eps · Upcoming`,
        tone: 'upcoming',
      };
    }
    return {
      text: row.seasonIsUpcoming ? 'Upcoming • Dub TBA' : 'Upcoming',
      tone: 'upcoming',
    };
  }

  // Upcoming season without positive dubbed_episodes in anime_dub_matrix:
  // never show misleading green "Available" / "Complete Dub" badges.
  if (
    row.seasonIsUpcoming &&
    row.availabilityStatus !== 'discontinued' &&
    !(dubbed !== null && dubbed > 0)
  ) {
    if (dubbed === 0 && total !== null) {
      return {
        text: `0/${total} eps · Upcoming`,
        tone: 'upcoming',
      };
    }
    return {
      text: 'Upcoming • Dub TBA',
      tone: 'upcoming',
    };
  }

  // Explicit D1 anime_dub_matrix availability_status formatting
  if (row.availabilityStatus) {
    if (row.availabilityStatus === 'complete') {
      const effTotal = total ?? (dubbed !== null && dubbed > 0 ? dubbed : null);
      const effDubbed = dubbed !== null && dubbed > 0 ? dubbed : effTotal;
      return {
        text:
          effDubbed !== null && effTotal !== null
            ? `${effDubbed}/${effTotal} eps · Complete`
            : 'Complete',
        tone: 'complete',
      };
    }
    if (row.availabilityStatus === 'partial') {
      if (dubbed !== null && total !== null) {
        return {
          text: `${dubbed}/${total} eps · Partial`,
          tone: 'partial',
        };
      }
      if (dubbed !== null && dubbed > 0) {
        return {
          text: `${dubbed} eps · Partial`,
          tone: 'partial',
        };
      }
      return {
        text: 'Partial',
        tone: 'partial',
      };
    }
    if (row.availabilityStatus === 'ongoing') {
      if (dubbed !== null && total !== null) {
        return {
          text: `${dubbed}/${total} eps · Ongoing`,
          tone: 'ongoing',
        };
      }
      if (dubbed !== null && dubbed > 0) {
        return {
          text: `${dubbed} eps · Ongoing`,
          tone: 'ongoing',
        };
      }
      return {
        text: 'Ongoing',
        tone: 'ongoing',
      };
    }
    if (row.availabilityStatus === 'discontinued') {
      if (dubbed !== null && total !== null) {
        return {
          text: `${dubbed}/${total} eps · Discontinued`,
          tone: 'discontinued',
        };
      }
      if (dubbed !== null && dubbed > 0) {
        return {
          text: `${dubbed} eps · Discontinued`,
          tone: 'discontinued',
        };
      }
      return {
        text: 'Discontinued',
        tone: 'discontinued',
      };
    }
    if (row.availabilityStatus === 'announced') {
      return {
        text: 'Announced',
        tone: 'announced',
      };
    }
    return {
      text: 'Available',
      tone: 'available',
    };
  }

  const positiveDubbed = dubbed !== null && dubbed > 0 ? dubbed : null;

  if (row.isComplete || (positiveDubbed !== null && total !== null && positiveDubbed >= total)) {
    return {
      text: total !== null ? `Complete Dub • ${total} eps` : 'Complete Dub',
      tone: 'complete',
    };
  }

  if (positiveDubbed !== null && total !== null && positiveDubbed < total) {
    return {
      text: `${positiveDubbed} / ${total} eps dubbed`,
      tone: 'partial',
    };
  }

  if (positiveDubbed !== null) {
    return {
      text: `${positiveDubbed} eps dubbed`,
      tone: 'partial',
    };
  }

  return {
    text: 'Available',
    tone: 'available',
  };
}

interface ClassifiedSchedulePlatformEntry {
  entry: ResolvedPlatformWatchEntry;
  effectiveStatus: EffectiveStatus | undefined;
  canonicalNameLower: string;
  entryLanguages: string[];
  explicitSeasonNum: number | null;
  isSyntheticAnimeFallback?: boolean;
}

function doesPlatformEntryMatchSeason(
  explicitSeasonNum: number | null,
  seasonNumber: number,
  totalSeasons: number,
  animeExplicitCurrentSeason: number | null
): boolean {
  if (explicitSeasonNum !== null) {
    return explicitSeasonNum === seasonNumber;
  }
  if (totalSeasons <= 1) {
    return seasonNumber === 1;
  }
  if (animeExplicitCurrentSeason !== null) {
    return seasonNumber === animeExplicitCurrentSeason;
  }
  return seasonNumber === totalSeasons;
}

/**
 * Synchronizes Seasons & Dubs rows with the same live IST schedule calculation
 * used by Release Schedule and Watch Progress.
 */
export function applyLiveScheduleToDubSeasonBreakdowns(
  seasons: NormalizedSeasonBreakdown[],
  anime: Record<string, unknown> | null | undefined,
  now: Date = new Date()
): NormalizedSeasonBreakdown[] {
  if (!anime || typeof anime !== 'object' || seasons.length === 0) {
    return seasons;
  }

  const animeObj = anime as Record<string, any>;
  const rawType = String(animeObj.type ?? animeObj.Type ?? '').trim().toLowerCase();
  if (rawType === 'movie' || rawType === 'film') {
    return seasons;
  }

  const effectiveMainStatus = getEffectiveStatus(animeObj, now);
  const allPlatforms = resolveAllPlatformWatchEntries(animeObj);
  const hasExplicitActivePlatform = allPlatforms.some((entry) => {
    const st = String(entry.status || '').trim().toLowerCase();
    return st === 'airing' || st === 'ongoing' || st === 'upcoming';
  });

  const fallbackStatusForUntagged: 'Airing' | 'Upcoming' | undefined =
    effectiveMainStatus === 'Upcoming'
      ? 'Upcoming'
      : !hasExplicitActivePlatform && effectiveMainStatus === 'Airing'
        ? 'Airing'
        : undefined;

  const classifiedPlatforms: ClassifiedSchedulePlatformEntry[] = allPlatforms.map((entry) => ({
    entry,
    effectiveStatus: getEffectivePlatformStatus(entry, fallbackStatusForUntagged, now, animeObj),
    canonicalNameLower: (normalizeCanonicalOttName(entry.name) || entry.name).toLowerCase(),
    entryLanguages: filterIndianDubLanguages(entry.languages).map((l) => l.toLowerCase()),
    explicitSeasonNum: extractSeasonNumber(entry.seasonLabel || entry.label),
  }));

  // Legacy anime-level fallback when no structured platform entries exist
  if (
    classifiedPlatforms.length === 0 &&
    (effectiveMainStatus === 'Airing' || effectiveMainStatus === 'Upcoming')
  ) {
    const animeLangs = extractLanguageTokens(animeObj.languages).map((l) => l.toLowerCase());
    const syntheticEntry: ResolvedPlatformWatchEntry = {
      key: 'anime-level-schedule',
      name: '',
      directUrl: null,
      isTvBroadcast: false,
      isExplicitTvChannel: false,
      hasValidUrl: false,
      status: effectiveMainStatus,
      languages: animeLangs,
    };
    classifiedPlatforms.push({
      entry: syntheticEntry,
      effectiveStatus: effectiveMainStatus,
      canonicalNameLower: '',
      entryLanguages: animeLangs,
      explicitSeasonNum: null,
      isSyntheticAnimeFallback: true,
    });
  }

  const activeEntries = classifiedPlatforms.filter(
    (cp) => cp.effectiveStatus === 'Airing' || cp.effectiveStatus === 'Upcoming'
  );
  if (activeEntries.length === 0) {
    return seasons;
  }

  const totalSeasons = Math.max(1, seasons.length);
  const animeExplicitCurrentSeason = extractSeasonNumber(
    extractPersistedCurrentSeason(animeObj) ?? animeObj.current_season ?? animeObj.season
  );
  const animeTotalEpisodes = parsePositiveInt(
    animeObj.episodes_count ?? animeObj.episodes ?? animeObj.episode_count
  );

  const computeEntryReleasedForSeason = (
    cp: ClassifiedSchedulePlatformEntry,
    seasonNumber: number,
    seasonTotalEps: number | null
  ): { status: LiveDubScheduleStatus; released: number } | null => {
    if (cp.effectiveStatus === 'Upcoming') {
      const rawStartEp = cp.entry.startEpisode;
      const startEp =
        typeof rawStartEp === 'number' && Number.isFinite(rawStartEp) && rawStartEp >= 1
          ? Math.floor(rawStartEp)
          : 1;
      const prePremiere =
        startEp > 1
          ? seasonTotalEps !== null
            ? Math.min(seasonTotalEps, startEp - 1)
            : startEp - 1
          : 0;
      if (seasonTotalEps !== null && prePremiere >= seasonTotalEps) {
        return null;
      }
      return { status: 'upcoming', released: prePremiere };
    }

    if (cp.effectiveStatus === 'Airing') {
      const scopedAnime: Record<string, any> = cp.isSyntheticAnimeFallback
        ? {
            ...animeObj,
            status: 'Airing',
            airing_status: 'Airing',
            dub_matrix: undefined,
            dubMatrix: undefined,
          }
        : {
            ...animeObj,
            status: 'Airing',
            airing_status: 'Airing',
            platforms_data: [
              {
                ...cp.entry,
                url: cp.entry.directUrl || '',
                status: cp.entry.status || 'Airing',
              },
            ],
            streaming_partners: [
              {
                ...cp.entry,
                url: cp.entry.directUrl || '',
                status: cp.entry.status || 'Airing',
              },
            ],
            dub_matrix: undefined,
            dubMatrix: undefined,
          };

      const rel = resolveSeasonReleasedEpisodes({
        anime: scopedAnime,
        seasonNumber,
        totalEpisodes: seasonTotalEps,
        seasonBreakdown: null,
        totalSeasons,
        now,
      });

      if (
        !rel.isRestricted ||
        rel.releasedEpisodes === null ||
        seasonTotalEps === null ||
        rel.releasedEpisodes >= seasonTotalEps
      ) {
        return null;
      }

      return { status: 'airing', released: rel.releasedEpisodes };
    }

    return null;
  };

  return seasons.map((season) => {
    const seasonActiveEntries = activeEntries.filter((cp) =>
      doesPlatformEntryMatchSeason(
        cp.explicitSeasonNum,
        season.seasonNumber,
        totalSeasons,
        animeExplicitCurrentSeason
      )
    );
    if (seasonActiveEntries.length === 0) {
      return season;
    }

    const updatedLanguages = season.languages.map((row) => {
      // Preserve explicitly discontinued rows
      if (row.availabilityStatus === 'discontinued') {
        return row;
      }

      const langKey = row.language.toLowerCase();
      const rowPlatforms = mergeCanonicalPlatformLists(row.platforms, row.platformName).map((p) =>
        p.toLowerCase()
      );

      // Match ALL active platform entries for this language (and platform, when specified on the row)
      let matchingActive = seasonActiveEntries.filter((cp) => {
        const langMatches =
          cp.entryLanguages.length === 0 || cp.entryLanguages.includes(langKey);
        if (!langMatches) return false;
        if (cp.isSyntheticAnimeFallback || rowPlatforms.length === 0 || !cp.canonicalNameLower) {
          return true;
        }
        return rowPlatforms.includes(cp.canonicalNameLower);
      });

      // If no exact platform match (e.g. auto-seeded matrix row defaulted platform_name to a different
      // sibling platform that doesn't have this language completed), still match active entries that
      // explicitly list this language as long as no Completed entry on rowPlatforms covers this language.
      if (matchingActive.length === 0 && rowPlatforms.length > 0) {
        const explicitLangActive = seasonActiveEntries.filter(
          (cp) => cp.entryLanguages.length > 0 && cp.entryLanguages.includes(langKey)
        );
        if (explicitLangActive.length > 0) {
          const hasCompletedOnRowPlatform = classifiedPlatforms.some((cp) => {
            if (cp.effectiveStatus !== 'Completed') return false;
            if (
              !doesPlatformEntryMatchSeason(
                cp.explicitSeasonNum,
                season.seasonNumber,
                totalSeasons,
                animeExplicitCurrentSeason
              )
            ) {
              return false;
            }
            if (!cp.canonicalNameLower || !rowPlatforms.includes(cp.canonicalNameLower)) {
              return false;
            }
            return cp.entryLanguages.length === 0 || cp.entryLanguages.includes(langKey);
          });
          if (!hasCompletedOnRowPlatform) {
            matchingActive = explicitLangActive;
          }
        }
      }

      if (matchingActive.length === 0) {
        return row;
      }

      // If a DIFFERENT platform (or explicit same-season Completed entry) already completed this language
      // in this season, do not downgrade an already-complete multi-platform dub row
      const hasCompletedSiblingPlatform = classifiedPlatforms.some((cp) => {
        if (cp.effectiveStatus !== 'Completed') return false;
        if (
          !doesPlatformEntryMatchSeason(
            cp.explicitSeasonNum,
            season.seasonNumber,
            totalSeasons,
            animeExplicitCurrentSeason
          )
        ) {
          return false;
        }
        const langMatches =
          cp.entryLanguages.length === 0 || cp.entryLanguages.includes(langKey);
        if (!langMatches) return false;
        // An untagged Completed entry on the same platform (e.g. S1-S2 archive) must NOT mask a season-tagged S3 Airing entry
        const allActiveAreSeasonTagged = matchingActive.every((a) => a.explicitSeasonNum !== null);
        if (allActiveAreSeasonTagged && cp.explicitSeasonNum === null) {
          return false;
        }
        const activeNames = new Set(matchingActive.map((a) => a.canonicalNameLower));
        if (cp.canonicalNameLower && activeNames.has(cp.canonicalNameLower)) {
          return cp.explicitSeasonNum === season.seasonNumber;
        }
        return rowPlatforms.length === 0 || rowPlatforms.includes(cp.canonicalNameLower);
      });

      if (hasCompletedSiblingPlatform) {
        return row;
      }

      // Evaluate live schedule counts for all matching active entries; prefer Airing over Upcoming and highest released count
      let bestLive: { status: LiveDubScheduleStatus; released: number; total: number | null } | null =
        null;

      for (const cp of matchingActive) {
        const resolvedTotal =
          row.totalEpisodes ??
          season.totalEpisodes ??
          cp.entry.episodeCount ??
          (totalSeasons === 1 ? animeTotalEpisodes : null);
        const evaluated = computeEntryReleasedForSeason(cp, season.seasonNumber, resolvedTotal);
        if (!evaluated) continue;

        if (
          !bestLive ||
          (bestLive.status === 'upcoming' && evaluated.status === 'airing') ||
          (bestLive.status === evaluated.status && evaluated.released > bestLive.released)
        ) {
          bestLive = {
            status: evaluated.status,
            released: evaluated.released,
            total: resolvedTotal,
          };
        }
      }

      if (!bestLive) {
        return row;
      }

      // Preserve explicit admin partial counts if they are already at or below the live released count (never inflate)
      if (row.availabilityStatus === 'partial') {
        if (row.dubbedEpisodes === null || row.dubbedEpisodes <= bestLive.released) {
          return row;
        }
        return {
          ...row,
          dubbedEpisodes: bestLive.released,
          totalEpisodes: bestLive.total ?? row.totalEpisodes,
          isComplete: false,
        };
      }

      return {
        ...row,
        dubbedEpisodes: bestLive.released,
        totalEpisodes: bestLive.total ?? row.totalEpisodes,
        isComplete: false,
        liveScheduleStatus: bestLive.status,
      };
    });

    return {
      ...season,
      languages: updatedLanguages,
    };
  });
}

export function normalizeDubSeasonBreakdowns(
  anime: Record<string, unknown> | null | undefined,
  now: Date = new Date()
): NormalizedSeasonBreakdown[] {
  const breakdown = buildDubProgressBreakdown(anime);
  const normalized: NormalizedSeasonBreakdown[] = breakdown.seasons.map((s, idx) => ({
    entryKey: s.entryKey ?? s.seasonKey ?? `season_${s.seasonNumber ?? idx + 1}`,
    seasonNumber: s.seasonNumber ?? idx + 1,
    title: s.seasonKey === 'overall' ? 'Season 1' : s.seasonLabel,
    displayTitle: s.displayTitle ?? null,
    entryType: s.entryType ?? null,
    releaseYear: s.releaseYear ?? null,
    releaseDate: s.releaseDate ?? null,
    isUpcoming: Boolean(s.isUpcoming),
    totalEpisodes: s.totalEpisodes,
    hasMatrixRows: Boolean(s.hasMatrixRows),
    languages: s.languages
      .filter((l) => l.status !== 'unavailable')
      .map((l) => ({
        language: l.language,
        dubbedEpisodes:
          typeof l.episodesDubbed === 'number' &&
          (l.episodesDubbed > 0 || (l.episodesDubbed === 0 && Boolean(l.availabilityStatus)))
            ? l.episodesDubbed
            : null,
        totalEpisodes: l.totalEpisodes,
        isComplete: l.status === 'complete',
        availabilityStatus: l.availabilityStatus,
        isVerified: Boolean(l.isVerified),
        platformName: l.platformName ?? null,
        platforms: l.platforms ?? [],
        evidenceNote: l.evidenceNote ?? null,
      })),
    ...(s.parts && s.parts.length > 0 ? { parts: s.parts } : {}),
  }));

  return applyLiveScheduleToDubSeasonBreakdowns(normalized, anime, now);
}


export type DubMatrixCellStatus = 'complete' | 'partial' | 'unverified_count' | 'unavailable';

export interface DubMatrixCell {
  status: DubMatrixCellStatus;
  episodesDubbed: number | null;
  totalEpisodes: number | null;
  displayText: string;
}

export interface DubAvailabilityMatrix {
  seasons: Array<{
    seasonKey: string;
    seasonLabel: string;
    totalEpisodes: number | null;
  }>;
  languages: string[];
  cells: Record<string, Record<string, DubMatrixCell>>;
  platforms: string[];
  region: string;
  lastVerifiedDate: string | null;
  hasAnyVerifiedCount: boolean;
}

function formatVerifiedDate(raw: unknown): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  return parsed.toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function extractVerifiedPlatformsFromRecord(anime: Record<string, unknown>): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  const add = (val: string) => {
    const clean = val.trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    if (lower === 'unknown' || lower === 'not verified' || lower === 'n/a') return;
    if (!seen.has(lower)) {
      seen.add(lower);
      names.push(clean);
    }
  };

  const parsedPartners = safeJsonParse(anime.platforms_data ?? anime.streaming_partners ?? anime.watch_providers);
  if (Array.isArray(parsedPartners)) {
    for (const p of parsedPartners) {
      if (p && typeof p === 'object') {
        const name = String((p as Record<string, unknown>).name || (p as Record<string, unknown>).platform || '').trim();
        if (name) add(name);
      }
    }
  }
  if (typeof anime.platform === 'string') {
    for (const tok of anime.platform.split(/[|,]+/)) {
      add(tok);
    }
  }
  return names;
}

/**
 * Builds a normalized Season x Language x OTT availability matrix.
 * Strictly honest: displays "12/12" (complete) or "8/12" (partial) ONLY when
 * verified in D1; otherwise shows "Count not verified" for available dubs
 * and "—" for unavailable cells.
 */
export function buildDubAvailabilityMatrix(
  anime: Record<string, unknown> | null | undefined
): DubAvailabilityMatrix {
  const breakdown = buildDubProgressBreakdown(anime);
  const rawRecord = (anime && typeof anime === 'object' ? anime : {}) as Record<string, unknown>;

  const seasons = breakdown.seasons.map((s) => ({
    seasonKey: s.seasonKey,
    seasonLabel: s.seasonKey === 'overall' ? 'Season 1 / Series' : s.seasonLabel,
    totalEpisodes: s.totalEpisodes,
  }));

  // Collect all languages that appear across any season, keeping core Indian order first
  const activeLanguageSet = new Set<string>();
  for (const s of breakdown.seasons) {
    for (const l of s.languages) {
      if (l.status !== 'unavailable') {
        activeLanguageSet.add(l.language);
      }
    }
  }

  const orderedLanguages: string[] = [];
  for (const core of CORE_INDIAN_DUB_LANGUAGES) {
    if (activeLanguageSet.has(core)) orderedLanguages.push(core);
  }
  for (const lang of activeLanguageSet) {
    if (!orderedLanguages.includes(lang)) orderedLanguages.push(lang);
  }
  // If no languages were marked available at all, still show Hindi/Tamil/Telugu as Unknown rows
  const languages = orderedLanguages.length > 0 ? orderedLanguages : ['Hindi', 'Tamil', 'Telugu'];

  const cells: Record<string, Record<string, DubMatrixCell>> = {};
  let hasAnyVerifiedCount = false;

  for (const lang of languages) {
    cells[lang] = {};
    for (const season of breakdown.seasons) {
      const row = season.languages.find((l) => l.language === lang);
      if (!row || row.status === 'unavailable') {
        cells[lang][season.seasonKey] = {
          status: 'unavailable',
          episodesDubbed: null,
          totalEpisodes: season.totalEpisodes,
          displayText: 'Unknown',
        };
      } else if (row.status === 'complete' && row.episodesDubbed !== null && row.totalEpisodes !== null) {
        hasAnyVerifiedCount = true;
        cells[lang][season.seasonKey] = {
          status: 'complete',
          episodesDubbed: row.episodesDubbed,
          totalEpisodes: row.totalEpisodes,
          displayText: `${row.episodesDubbed}/${row.totalEpisodes}`,
        };
      } else if (row.status === 'partial' && row.episodesDubbed !== null) {
        hasAnyVerifiedCount = true;
        cells[lang][season.seasonKey] = {
          status: 'partial',
          episodesDubbed: row.episodesDubbed,
          totalEpisodes: row.totalEpisodes,
          displayText:
            row.totalEpisodes !== null
              ? `${row.episodesDubbed}/${row.totalEpisodes}`
              : `${row.episodesDubbed} eps`,
        };
      } else {
        cells[lang][season.seasonKey] = {
          status: 'unverified_count',
          episodesDubbed: null,
          totalEpisodes: row.totalEpisodes ?? season.totalEpisodes,
          displayText: 'Count not verified',
        };
      }
    }
  }

  const lastVerifiedDate = formatVerifiedDate(
    rawRecord.last_verified_at ??
      rawRecord.last_verified_date ??
      rawRecord.updated_at ??
      rawRecord.created_at
  );

  return {
    seasons,
    languages,
    cells,
    platforms: extractVerifiedPlatformsFromRecord(rawRecord),
    region: 'India',
    lastVerifiedDate,
    hasAnyVerifiedCount,
  };
}

