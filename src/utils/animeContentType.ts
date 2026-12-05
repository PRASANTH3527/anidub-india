/**
 * Pure helpers for content-type-aware rendering (TV Series vs Movie vs Special/OVA)
 * and custom season / arc / side-story metadata normalization.
 */

export type AnimeContentMode = 'movie' | 'special' | 'tv';

export type SeasonEntryType = 'TV Season' | 'Side Story' | 'OVA' | 'Special' | 'Movie';

export const SEASON_ENTRY_TYPE_OPTIONS: SeasonEntryType[] = [
  'TV Season',
  'Side Story',
  'OVA',
  'Special',
  'Movie',
];

/**
 * Classifies an anime record into one of three layout modes:
 * - 'movie' for theatrical/feature films
 * - 'special' for OVA / Special / ONA / Side Story standalone releases
 * - 'tv' for TV Series (default)
 */
export function resolveAnimeContentMode(
  anime: Record<string, any> | { type?: unknown; format?: unknown } | null | undefined
): AnimeContentMode {
  const raw = String(anime?.type ?? anime?.format ?? '').trim().toLowerCase();
  if (!raw) return 'tv';
  if (raw === 'movie' || raw === 'film' || raw.includes('movie') || raw.includes('film')) {
    return 'movie';
  }
  if (
    raw === 'ova' ||
    raw === 'special' ||
    raw === 'specials' ||
    raw === 'ova/special' ||
    raw === 'ona' ||
    raw.includes('ova') ||
    raw.includes('special')
  ) {
    return 'special';
  }
  return 'tv';
}

export function isMovieContent(
  anime: Record<string, any> | { type?: unknown; format?: unknown } | null | undefined
): boolean {
  return resolveAnimeContentMode(anime) === 'movie';
}

/**
 * Formats a numeric duration in minutes into a clean human-readable runtime label
 * (e.g. 117 -> "1h 57m", 45 -> "45 min").
 */
export function formatMinutesToRuntime(minutes: number): string {
  const rounded = Math.round(minutes);
  if (!Number.isFinite(rounded) || rounded <= 0) return '';
  if (rounded < 60) return `${rounded} min`;
  const hrs = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

/**
 * Extracts a clean movie runtime string from an anime record when available.
 * Never fabricates a runtime or returns "Season 1 - 1 episode".
 */
export function extractMovieRuntimeLabel(
  anime: Record<string, unknown> | null | undefined
): string | null {
  if (!anime || typeof anime !== 'object') return null;

  const numericCandidate =
    anime.runtime_minutes ?? anime.runtimeMinutes ?? anime.duration_minutes ?? anime.durationMinutes;
  if (numericCandidate !== undefined && numericCandidate !== null && numericCandidate !== '') {
    const num = Number(numericCandidate);
    if (Number.isFinite(num) && num > 0 && num <= 600) {
      return formatMinutesToRuntime(num);
    }
  }

  const stringCandidates = [
    anime.runtime,
    anime.duration,
    anime.movie_runtime,
    anime.movieRuntime,
  ];
  for (const raw of stringCandidates) {
    if (raw === null || raw === undefined) continue;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0 && raw <= 600) {
      return formatMinutesToRuntime(raw);
    }
    const str = String(raw).trim();
    if (!str) continue;
    const pureNumber = str.match(/^(\d{1,3})$/);
    if (pureNumber) {
      return formatMinutesToRuntime(Number(pureNumber[1]));
    }
    const minMatch = str.match(/^(\d{1,3})\s*(?:min|mins|minute|minutes|m)\.?$/i);
    if (minMatch) {
      return formatMinutesToRuntime(Number(minMatch[1]));
    }
    if (/\d+\s*(?:h|hr|hrs|hour|hours|m|min|mins)/i.test(str)) {
      return str.replace(/\s+/g, ' ');
    }
  }

  // Also check if `season_episode_count` / `seasonEpisodeCount` explicitly stores a movie runtime
  const fallbackRaw = String(anime.seasonEpisodeCount ?? anime.season_episode_count ?? '').trim();
  if (
    fallbackRaw &&
    !/season/i.test(fallbackRaw) &&
    !/episode/i.test(fallbackRaw) &&
    /\d+\s*(?:h|hr|hrs|min|mins|m)\b/i.test(fallbackRaw)
  ) {
    const pureMins = fallbackRaw.match(/^(\d{1,3})\s*(?:min|mins|m)$/i);
    if (pureMins) return formatMinutesToRuntime(Number(pureMins[1]));
    return fallbackRaw;
  }

  return null;
}

/**
 * Normalizes any legacy or user-entered season entry type into canonical options:
 * 'TV Season' | 'Side Story' | 'OVA' | 'Special' | 'Movie'.
 */
export function normalizeSeasonEntryType(raw: unknown): SeasonEntryType {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean || clean === 'season' || clean === 'tv' || clean === 'tv season' || clean === 'tv series') {
    return 'TV Season';
  }
  if (clean.includes('side') || clean.includes('spin')) {
    return 'Side Story';
  }
  if (clean === 'ova' || clean.startsWith('ova')) {
    return 'OVA';
  }
  if (clean.includes('special')) {
    return 'Special';
  }
  if (clean.includes('movie') || clean.includes('film')) {
    return 'Movie';
  }
  return 'TV Season';
}

/**
 * Resolves the cleanest display title for a season / arc / side story entry.
 * Prefers custom display title / arc name when available instead of raw sequential numbers.
 */
export function formatSeasonEntryDisplayTitle(
  entry: {
    displayTitle?: unknown;
    display_title?: unknown;
    arcName?: unknown;
    arc_name?: unknown;
    name?: unknown;
    label?: unknown;
    title?: unknown;
    seasonNumber?: unknown;
    season?: unknown;
    entryType?: unknown;
    entry_type?: unknown;
    type?: unknown;
  },
  fallbackIndex = 0
): string {
  const custom = String(
    entry.displayTitle ?? entry.display_title ?? entry.arcName ?? entry.arc_name ?? ''
  ).trim();
  if (custom) return custom;

  const entryType = normalizeSeasonEntryType(entry.entryType ?? entry.entry_type ?? entry.type);
  const rawName = String(entry.name ?? entry.label ?? entry.title ?? '').trim();

  if (rawName) {
    // If rawName is a bare number like "1" or "2", format cleanly using entryType
    if (/^\d+$/.test(rawName)) {
      if (entryType === 'TV Season') return `Season ${rawName}`;
      return rawName === '1' ? entryType : `${entryType} ${rawName}`;
    }
    // If entryType is a non-TV entry (e.g. Side Story / OVA / Special / Movie) and rawName is generic "Season N"
    const genericSeasonMatch = rawName.match(/^season\s*(\d+)$/i);
    if (genericSeasonMatch && entryType !== 'TV Season') {
      return genericSeasonMatch[1] === '1' ? entryType : `${entryType} ${genericSeasonMatch[1]}`;
    }
    return rawName;
  }

  const rawSeason = String(entry.seasonNumber ?? entry.season ?? '').trim();
  if (rawSeason && /^\d+$/.test(rawSeason)) {
    if (entryType === 'TV Season') return `Season ${rawSeason}`;
    return rawSeason === '1' ? entryType : `${entryType} ${rawSeason}`;
  }

  return entryType === 'TV Season' ? `Season ${fallbackIndex + 1}` : entryType;
}
