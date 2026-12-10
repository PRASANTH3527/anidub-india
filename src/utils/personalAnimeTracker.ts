/**
 * Pure domain logic, types, validation, progress calculation, and localStorage
 * helpers for the strictly private "Personal Anime Tracker" (/personal-tracker).
 *
 * This module is 100% separate from the public `anime` catalog.
 */

export type PersonalWatchLanguage = 'Japanese Sub' | 'English Dub' | 'Other';

export type PersonalWatchStatus =
  | 'Watching'
  | 'Completed'
  | 'Plan to Watch'
  | 'On Hold'
  | 'Dropped';

export type PersonalMediaType = 'TV Series' | 'Movie' | 'OVA' | 'Special';

export interface PersonalSeasonEntry {
  seasonNumber: number;
  title: string;
  totalEpisodes: number;
  watchedEpisodes: number[];
}

export interface PersonalAnimeItem {
  id: number | string;
  user_id?: string;
  external_mal_id: number | null;
  title: string;
  poster_url: string;
  media_type: PersonalMediaType;
  watch_language: PersonalWatchLanguage;
  status: PersonalWatchStatus;
  total_episodes: number | null;
  watched_episodes: number[];
  watched_episodes_json: string;
  seasons: PersonalSeasonEntry[];
  seasons_json: string;
  personal_rating: number | null;
  personal_notes: string;
  created_at: string;
  updated_at: string;
}

export interface PersonalAnimeInput {
  id?: number | string;
  external_mal_id?: number | string | null;
  title?: string;
  poster_url?: string;
  media_type?: string;
  watch_language?: string;
  status?: string;
  total_episodes?: number | string | null;
  watched_episodes?: number[] | string;
  watched_episodes_json?: string;
  seasons?: PersonalSeasonEntry[] | string;
  seasons_json?: string;
  personal_rating?: number | string | null;
  personal_notes?: string;
}

export interface SanitizedPersonalAnimePayload {
  external_mal_id: number | null;
  title: string;
  poster_url: string;
  media_type: PersonalMediaType;
  watch_language: PersonalWatchLanguage;
  status: PersonalWatchStatus;
  total_episodes: number | null;
  watched_episodes: number[];
  watched_episodes_json: string;
  seasons: PersonalSeasonEntry[];
  seasons_json: string;
  personal_rating: number | null;
  personal_notes: string;
}

export interface PersonalAnimeProgressSummary {
  activeSeasonNumber: number;
  activeSeasonTitle: string;
  activeSeasonTotalEpisodes: number;
  activeSeasonWatchedEpisodes: number[];
  activeSeasonWatchedCount: number;
  totalWatchedCount: number;
  totalEpisodesCount: number;
  percentComplete: number;
  nextUnwatchedEpisode: number;
  isFullyWatched: boolean;
}

export interface PersonalTrackerDashboardStats {
  totalAnime: number;
  completedAnime: number;
  watchingAnime: number;
  planToWatchAnime: number;
  totalEpisodesWatched: number;
}

export interface JikanSearchCandidate {
  external_mal_id: number | null;
  title: string;
  japanese_title?: string;
  poster_url: string;
  media_type: PersonalMediaType;
  total_episodes: number | null;
  year: number | null;
  score: number | null;
}

export const PERSONAL_WATCH_LANGUAGES: readonly PersonalWatchLanguage[] = [
  'Japanese Sub',
  'English Dub',
  'Other',
] as const;

export const PERSONAL_WATCH_STATUSES: readonly PersonalWatchStatus[] = [
  'Watching',
  'Completed',
  'Plan to Watch',
  'On Hold',
  'Dropped',
] as const;

export const PERSONAL_MEDIA_TYPES: readonly PersonalMediaType[] = [
  'TV Series',
  'Movie',
  'OVA',
  'Special',
] as const;

export const PERSONAL_TRACKER_STORAGE_KEY = 'anidub_personal_anime_v1';

function stripHtmlTags(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/<[^>]*>?/gm, '').trim();
}

export const MAX_PERSONAL_POSTER_DATA_URL_CHARS = 70_000;

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(?:webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/i;

/**
 * Sanitizes a Personal Anime Tracker poster reference.
 * Supports:
 * - Standard `http://` / `https://` URLs and relative `/` paths (max 1000 chars)
 * - Compact client-compressed `data:image/(webp|jpeg|jpg|png);base64,...` thumbnails (max ~51 KB binary)
 * Rejects SVG, HTML, javascript:, or oversized payloads.
 */
export function sanitizePersonalPosterUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  if (/^data:/i.test(trimmed)) {
    if (trimmed.length > MAX_PERSONAL_POSTER_DATA_URL_CHARS) {
      return '';
    }
    return SAFE_IMAGE_DATA_URL_RE.test(trimmed) ? trimmed : '';
  }

  const cleaned = stripHtmlTags(trimmed).slice(0, 1000);
  if (cleaned && (/^https?:\/\//i.test(cleaned) || cleaned.startsWith('/'))) {
    return cleaned;
  }
  return '';
}

export function normalizePersonalWatchLanguage(raw: unknown): PersonalWatchLanguage {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (value === 'english dub' || value === 'english' || value === 'en' || value === 'eng dub') {
    return 'English Dub';
  }
  if (value === 'other' || value === 'multi' || value === 'custom') {
    return 'Other';
  }
  return 'Japanese Sub';
}

export function normalizePersonalWatchStatus(raw: unknown): PersonalWatchStatus {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (value === 'watching' || value === 'current' || value === 'in progress') return 'Watching';
  if (value === 'completed' || value === 'complete' || value === 'finished') return 'Completed';
  if (value === 'on hold' || value === 'on-hold' || value === 'paused') return 'On Hold';
  if (value === 'dropped') return 'Dropped';
  return 'Plan to Watch';
}

export function normalizePersonalMediaType(raw: unknown): PersonalMediaType {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (value === 'movie' || value === 'film' || value === 'theatrical') return 'Movie';
  if (value === 'ova' || value === 'ona') return 'OVA';
  if (value === 'special' || value === 'tv special') return 'Special';
  return 'TV Series';
}

export function parseEpisodeNumbersArray(raw: unknown): number[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        list = parsed;
      }
    } catch {
      list = raw
        .split(',')
        .map((part) => Number(part.trim()))
        .filter((n) => Number.isFinite(n));
    }
  }
  const unique = new Set<number>();
  for (const item of list) {
    const num = Math.floor(Number(item));
    if (Number.isFinite(num) && num >= 1 && num <= 5000) {
      unique.add(num);
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

export function parsePersonalSeasons(raw: unknown): PersonalSeasonEntry[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        list = parsed;
      }
    } catch {
      return [];
    }
  }
  const normalized: PersonalSeasonEntry[] = [];
  list.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return;
    const rec = entry as Record<string, unknown>;
    const rawNum = Number(rec.seasonNumber ?? rec.season_number ?? index + 1);
    const seasonNumber = Number.isFinite(rawNum) && rawNum >= 1 ? Math.floor(rawNum) : index + 1;
    const rawTotal = Number(rec.totalEpisodes ?? rec.total_episodes ?? rec.episodes ?? 12);
    const totalEpisodes =
      Number.isFinite(rawTotal) && rawTotal >= 1 ? Math.min(2000, Math.floor(rawTotal)) : 12;
    const title =
      stripHtmlTags(rec.title ?? rec.name ?? `Season ${seasonNumber}`).slice(0, 80) ||
      `Season ${seasonNumber}`;
    const watchedEpisodes = parseEpisodeNumbersArray(
      rec.watchedEpisodes ?? rec.watched_episodes ?? []
    ).filter((ep) => ep <= totalEpisodes);

    normalized.push({
      seasonNumber,
      title,
      totalEpisodes,
      watchedEpisodes,
    });
  });
  return normalized;
}

export function validatePersonalAnimeInput(
  rawInput: unknown
): { ok: true; sanitized: SanitizedPersonalAnimePayload } | { ok: false; error: string } {
  if (!rawInput || typeof rawInput !== 'object') {
    return { ok: false, error: 'Invalid request payload' };
  }
  const input = rawInput as PersonalAnimeInput;
  const title = stripHtmlTags(input.title).slice(0, 180);
  if (!title) {
    return { ok: false, error: 'Anime title is required' };
  }

  let externalMalId: number | null = null;
  if (
    input.external_mal_id !== undefined &&
    input.external_mal_id !== null &&
    String(input.external_mal_id).trim() !== ''
  ) {
    const parsedMalId = Math.floor(Number(input.external_mal_id));
    if (Number.isFinite(parsedMalId) && parsedMalId > 0) {
      externalMalId = parsedMalId;
    }
  }

  const posterUrl = sanitizePersonalPosterUrl(input.poster_url);

  const mediaType = normalizePersonalMediaType(input.media_type);
  const watchLanguage = normalizePersonalWatchLanguage(input.watch_language);
  let status = normalizePersonalWatchStatus(input.status);

  const seasons = parsePersonalSeasons(input.seasons ?? input.seasons_json ?? []);
  let totalEpisodes: number | null = null;
  if (
    input.total_episodes !== undefined &&
    input.total_episodes !== null &&
    String(input.total_episodes).trim() !== ''
  ) {
    const parsedTotal = Math.floor(Number(input.total_episodes));
    if (Number.isFinite(parsedTotal) && parsedTotal >= 1) {
      totalEpisodes = Math.min(5000, parsedTotal);
    }
  } else if (mediaType === 'Movie' && seasons.length === 0) {
    totalEpisodes = 1;
  }

  if (seasons.length > 0) {
    const sumSeasons = seasons.reduce((acc, s) => acc + Math.max(1, s.totalEpisodes), 0);
    if (sumSeasons > 0) {
      totalEpisodes = sumSeasons;
    }
  }

  let watchedEpisodes = parseEpisodeNumbersArray(
    input.watched_episodes ?? input.watched_episodes_json ?? []
  );
  if (totalEpisodes && totalEpisodes > 0 && seasons.length === 0) {
    watchedEpisodes = watchedEpisodes.filter((ep) => ep <= totalEpisodes!);
  }

  // Auto-sync status to Completed if all episodes are marked watched
  const totalWatchedAcrossEntry =
    seasons.length > 0
      ? seasons.reduce((acc, s) => acc + s.watchedEpisodes.length, 0)
      : watchedEpisodes.length;

  if (
    totalEpisodes &&
    totalEpisodes > 0 &&
    totalWatchedAcrossEntry >= totalEpisodes &&
    status === 'Watching'
  ) {
    status = 'Completed';
  }

  let personalRating: number | null = null;
  if (
    input.personal_rating !== undefined &&
    input.personal_rating !== null &&
    String(input.personal_rating).trim() !== ''
  ) {
    const parsedRating = Number(input.personal_rating);
    if (Number.isFinite(parsedRating) && parsedRating >= 1 && parsedRating <= 10) {
      personalRating = Math.round(parsedRating * 10) / 10;
    }
  }

  const personalNotes = stripHtmlTags(input.personal_notes ?? '').slice(0, 1000);

  return {
    ok: true,
    sanitized: {
      external_mal_id: externalMalId,
      title,
      poster_url: posterUrl,
      media_type: mediaType,
      watch_language: watchLanguage,
      status,
      total_episodes: totalEpisodes,
      watched_episodes: watchedEpisodes,
      watched_episodes_json: JSON.stringify(watchedEpisodes),
      seasons,
      seasons_json: JSON.stringify(seasons),
      personal_rating: personalRating,
      personal_notes: personalNotes,
    },
  };
}

export function normalizePersonalAnimeRow(raw: unknown): PersonalAnimeItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const title = stripHtmlTags(row.title).slice(0, 180);
  if (!title) return null;

  const seasons = parsePersonalSeasons(row.seasons ?? row.seasons_json ?? []);
  const watchedEpisodes = parseEpisodeNumbersArray(
    row.watched_episodes ?? row.watched_episodes_json ?? []
  );

  let totalEpisodes: number | null = null;
  if (row.total_episodes !== undefined && row.total_episodes !== null && row.total_episodes !== '') {
    const parsedTotal = Math.floor(Number(row.total_episodes));
    if (Number.isFinite(parsedTotal) && parsedTotal >= 1) {
      totalEpisodes = parsedTotal;
    }
  }
  if (seasons.length > 0) {
    const sum = seasons.reduce((acc, s) => acc + Math.max(1, s.totalEpisodes), 0);
    if (sum > 0) totalEpisodes = sum;
  }

  let externalMalId: number | null = null;
  if (row.external_mal_id !== undefined && row.external_mal_id !== null && row.external_mal_id !== '') {
    const parsedMal = Math.floor(Number(row.external_mal_id));
    if (Number.isFinite(parsedMal) && parsedMal > 0) {
      externalMalId = parsedMal;
    }
  }

  let personalRating: number | null = null;
  if (row.personal_rating !== undefined && row.personal_rating !== null && row.personal_rating !== '') {
    const parsedRating = Number(row.personal_rating);
    if (Number.isFinite(parsedRating) && parsedRating >= 1 && parsedRating <= 10) {
      personalRating = Math.round(parsedRating * 10) / 10;
    }
  }

  const nowIso = new Date().toISOString();

  return {
    id:
      row.id !== undefined && row.id !== null
        ? typeof row.id === 'number' || /^\d+$/.test(String(row.id))
          ? Number(row.id)
          : String(row.id)
        : `local-${Date.now()}`,
    user_id: typeof row.user_id === 'string' ? row.user_id : undefined,
    external_mal_id: externalMalId,
    title,
    poster_url: sanitizePersonalPosterUrl(row.poster_url),
    media_type: normalizePersonalMediaType(row.media_type),
    watch_language: normalizePersonalWatchLanguage(row.watch_language),
    status: normalizePersonalWatchStatus(row.status),
    total_episodes: totalEpisodes,
    watched_episodes: watchedEpisodes,
    watched_episodes_json: JSON.stringify(watchedEpisodes),
    seasons,
    seasons_json: JSON.stringify(seasons),
    personal_rating: personalRating,
    personal_notes: typeof row.personal_notes === 'string' ? row.personal_notes : '',
    created_at: typeof row.created_at === 'string' && row.created_at ? row.created_at : nowIso,
    updated_at: typeof row.updated_at === 'string' && row.updated_at ? row.updated_at : nowIso,
  };
}

export function computePersonalAnimeProgress(
  item: PersonalAnimeItem,
  requestedSeasonNumber?: number
): PersonalAnimeProgressSummary {
  const hasMultiSeasons = Array.isArray(item.seasons) && item.seasons.length > 0;

  if (hasMultiSeasons) {
    const activeSeason =
      item.seasons.find((s) => s.seasonNumber === requestedSeasonNumber) || item.seasons[0];
    const activeSeasonTotal = Math.max(1, activeSeason.totalEpisodes || 12);
    const activeSeasonWatched = parseEpisodeNumbersArray(activeSeason.watchedEpisodes).filter(
      (ep) => ep <= activeSeasonTotal
    );

    const totalEpisodesCount = item.seasons.reduce(
      (acc, s) => acc + Math.max(1, s.totalEpisodes || 12),
      0
    );
    const totalWatchedCount = item.seasons.reduce((acc, s) => {
      const cap = Math.max(1, s.totalEpisodes || 12);
      return acc + parseEpisodeNumbersArray(s.watchedEpisodes).filter((ep) => ep <= cap).length;
    }, 0);

    const percentComplete =
      totalEpisodesCount > 0
        ? Math.min(100, Math.round((totalWatchedCount / totalEpisodesCount) * 100))
        : 0;

    const watchedSet = new Set(activeSeasonWatched);
    let nextUnwatched = 1;
    for (let ep = 1; ep <= activeSeasonTotal; ep++) {
      if (!watchedSet.has(ep)) {
        nextUnwatched = ep;
        break;
      }
      nextUnwatched = activeSeasonTotal;
    }

    return {
      activeSeasonNumber: activeSeason.seasonNumber,
      activeSeasonTitle: activeSeason.title || `Season ${activeSeason.seasonNumber}`,
      activeSeasonTotalEpisodes: activeSeasonTotal,
      activeSeasonWatchedEpisodes: activeSeasonWatched,
      activeSeasonWatchedCount: activeSeasonWatched.length,
      totalWatchedCount,
      totalEpisodesCount,
      percentComplete,
      nextUnwatchedEpisode: nextUnwatched,
      isFullyWatched: totalEpisodesCount > 0 && totalWatchedCount >= totalEpisodesCount,
    };
  }

  const watchedList = parseEpisodeNumbersArray(item.watched_episodes);
  const highestWatched = watchedList.length > 0 ? watchedList[watchedList.length - 1] : 0;
  const fallbackGridCap = item.media_type === 'Movie' ? 1 : Math.max(12, highestWatched);
  const totalEpisodesCount =
    item.total_episodes && item.total_episodes > 0 ? item.total_episodes : fallbackGridCap;

  const validWatched =
    item.total_episodes && item.total_episodes > 0
      ? watchedList.filter((ep) => ep <= item.total_episodes!)
      : watchedList;

  const totalWatchedCount = validWatched.length;
  const percentComplete =
    totalEpisodesCount > 0
      ? Math.min(100, Math.round((totalWatchedCount / totalEpisodesCount) * 100))
      : 0;

  const watchedSet = new Set(validWatched);
  let nextUnwatched = 1;
  for (let ep = 1; ep <= totalEpisodesCount; ep++) {
    if (!watchedSet.has(ep)) {
      nextUnwatched = ep;
      break;
    }
    nextUnwatched = totalEpisodesCount;
  }

  return {
    activeSeasonNumber: 1,
    activeSeasonTitle: 'Season 1',
    activeSeasonTotalEpisodes: totalEpisodesCount,
    activeSeasonWatchedEpisodes: validWatched,
    activeSeasonWatchedCount: totalWatchedCount,
    totalWatchedCount,
    totalEpisodesCount,
    percentComplete,
    nextUnwatchedEpisode: nextUnwatched,
    isFullyWatched: totalEpisodesCount > 0 && totalWatchedCount >= totalEpisodesCount,
  };
}

function deriveAutoStatusAfterProgressChange(
  previousStatus: PersonalWatchStatus,
  totalWatchedCount: number,
  totalTargetEpisodes: number | null
): PersonalWatchStatus {
  if (totalTargetEpisodes && totalTargetEpisodes > 0 && totalWatchedCount >= totalTargetEpisodes) {
    return 'Completed';
  }
  if (totalWatchedCount > 0 && previousStatus === 'Plan to Watch') {
    return 'Watching';
  }
  if (
    totalTargetEpisodes &&
    totalTargetEpisodes > 0 &&
    totalWatchedCount < totalTargetEpisodes &&
    previousStatus === 'Completed'
  ) {
    return 'Watching';
  }
  return previousStatus;
}

export function togglePersonalEpisodeWatched(
  item: PersonalAnimeItem,
  episodeNumber: number,
  seasonNumber?: number
): PersonalAnimeItem {
  const ep = Math.floor(Number(episodeNumber));
  if (!Number.isFinite(ep) || ep < 1) return item;

  if (Array.isArray(item.seasons) && item.seasons.length > 0) {
    const targetSeasonNum = seasonNumber ?? item.seasons[0].seasonNumber;
    const nextSeasons = item.seasons.map((season) => {
      if (season.seasonNumber !== targetSeasonNum) return season;
      const set = new Set(parseEpisodeNumbersArray(season.watchedEpisodes));
      if (set.has(ep)) {
        set.delete(ep);
      } else if (ep <= season.totalEpisodes) {
        set.add(ep);
      }
      return {
        ...season,
        watchedEpisodes: Array.from(set).sort((a, b) => a - b),
      };
    });

    const totalTarget = nextSeasons.reduce((acc, s) => acc + Math.max(1, s.totalEpisodes), 0);
    const totalWatched = nextSeasons.reduce((acc, s) => acc + s.watchedEpisodes.length, 0);
    const nextStatus = deriveAutoStatusAfterProgressChange(item.status, totalWatched, totalTarget);

    return {
      ...item,
      status: nextStatus,
      total_episodes: totalTarget,
      seasons: nextSeasons,
      seasons_json: JSON.stringify(nextSeasons),
      updated_at: new Date().toISOString(),
    };
  }

  const maxEp = item.total_episodes && item.total_episodes > 0 ? item.total_episodes : 5000;
  if (ep > maxEp) return item;

  const set = new Set(parseEpisodeNumbersArray(item.watched_episodes));
  if (set.has(ep)) {
    set.delete(ep);
  } else {
    set.add(ep);
  }
  const nextWatched = Array.from(set).sort((a, b) => a - b);
  const nextStatus = deriveAutoStatusAfterProgressChange(
    item.status,
    nextWatched.length,
    item.total_episodes
  );

  return {
    ...item,
    status: nextStatus,
    watched_episodes: nextWatched,
    watched_episodes_json: JSON.stringify(nextWatched),
    updated_at: new Date().toISOString(),
  };
}

export function incrementPersonalAnimeEpisode(
  item: PersonalAnimeItem,
  seasonNumber?: number
): PersonalAnimeItem {
  if (Array.isArray(item.seasons) && item.seasons.length > 0) {
    const targetSeason =
      (seasonNumber !== undefined
        ? item.seasons.find((s) => s.seasonNumber === seasonNumber)
        : item.seasons.find((s) => s.watchedEpisodes.length < s.totalEpisodes)) || item.seasons[0];

    const watchedSet = new Set(parseEpisodeNumbersArray(targetSeason.watchedEpisodes));
    let nextEp: number | null = null;
    for (let ep = 1; ep <= targetSeason.totalEpisodes; ep++) {
      if (!watchedSet.has(ep)) {
        nextEp = ep;
        break;
      }
    }
    if (nextEp === null) return item;
    return togglePersonalEpisodeWatched(item, nextEp, targetSeason.seasonNumber);
  }

  const watchedList = parseEpisodeNumbersArray(item.watched_episodes);
  const watchedSet = new Set(watchedList);
  const cap = item.total_episodes && item.total_episodes > 0 ? item.total_episodes : 5000;

  let nextEp: number | null = null;
  for (let ep = 1; ep <= cap; ep++) {
    if (!watchedSet.has(ep)) {
      nextEp = ep;
      break;
    }
  }
  if (nextEp === null) return item;
  return togglePersonalEpisodeWatched(item, nextEp);
}

export function markPersonalSeasonWatched(
  item: PersonalAnimeItem,
  seasonNumber?: number
): PersonalAnimeItem {
  if (Array.isArray(item.seasons) && item.seasons.length > 0) {
    const targetSeasonNum = seasonNumber ?? item.seasons[0].seasonNumber;
    const nextSeasons = item.seasons.map((season) => {
      if (season.seasonNumber !== targetSeasonNum) return season;
      const fullList = Array.from({ length: Math.max(1, season.totalEpisodes) }, (_, idx) => idx + 1);
      return {
        ...season,
        watchedEpisodes: fullList,
      };
    });

    const totalTarget = nextSeasons.reduce((acc, s) => acc + Math.max(1, s.totalEpisodes), 0);
    const totalWatched = nextSeasons.reduce((acc, s) => acc + s.watchedEpisodes.length, 0);
    const nextStatus: PersonalWatchStatus =
      totalTarget > 0 && totalWatched >= totalTarget ? 'Completed' : 'Watching';

    return {
      ...item,
      status: nextStatus,
      total_episodes: totalTarget,
      seasons: nextSeasons,
      seasons_json: JSON.stringify(nextSeasons),
      updated_at: new Date().toISOString(),
    };
  }

  const summary = computePersonalAnimeProgress(item);
  const targetCount = Math.max(1, item.total_episodes || summary.activeSeasonTotalEpisodes);
  const fullWatched = Array.from({ length: targetCount }, (_, idx) => idx + 1);

  return {
    ...item,
    status: 'Completed',
    total_episodes: targetCount,
    watched_episodes: fullWatched,
    watched_episodes_json: JSON.stringify(fullWatched),
    updated_at: new Date().toISOString(),
  };
}

export function resetPersonalSeasonProgress(
  item: PersonalAnimeItem,
  seasonNumber?: number
): PersonalAnimeItem {
  if (Array.isArray(item.seasons) && item.seasons.length > 0) {
    const targetSeasonNum = seasonNumber ?? item.seasons[0].seasonNumber;
    const nextSeasons = item.seasons.map((season) =>
      season.seasonNumber === targetSeasonNum ? { ...season, watchedEpisodes: [] } : season
    );
    const totalWatched = nextSeasons.reduce((acc, s) => acc + s.watchedEpisodes.length, 0);
    const nextStatus: PersonalWatchStatus =
      totalWatched === 0 && item.status === 'Completed' ? 'Plan to Watch' : item.status === 'Completed' ? 'Watching' : item.status;

    return {
      ...item,
      status: nextStatus,
      seasons: nextSeasons,
      seasons_json: JSON.stringify(nextSeasons),
      updated_at: new Date().toISOString(),
    };
  }

  const nextStatus: PersonalWatchStatus =
    item.status === 'Completed' ? 'Plan to Watch' : item.status;

  return {
    ...item,
    status: nextStatus,
    watched_episodes: [],
    watched_episodes_json: '[]',
    updated_at: new Date().toISOString(),
  };
}

export function computePersonalTrackerDashboardStats(
  items: PersonalAnimeItem[]
): PersonalTrackerDashboardStats {
  let totalAnime = 0;
  let completedAnime = 0;
  let watchingAnime = 0;
  let planToWatchAnime = 0;
  let totalEpisodesWatched = 0;

  for (const item of items) {
    totalAnime += 1;
    const progress = computePersonalAnimeProgress(item);
    totalEpisodesWatched += progress.totalWatchedCount;

    if (item.status === 'Completed') {
      completedAnime += 1;
    } else if (item.status === 'Watching') {
      watchingAnime += 1;
    } else if (item.status === 'Plan to Watch') {
      planToWatchAnime += 1;
    }
  }

  return {
    totalAnime,
    completedAnime,
    watchingAnime,
    planToWatchAnime,
    totalEpisodesWatched,
  };
}

export function filterPersonalAnimeList(
  items: PersonalAnimeItem[],
  filters: {
    search?: string;
    status?: 'All' | PersonalWatchStatus;
    language?: 'All' | PersonalWatchLanguage;
    sortBy?: 'updated' | 'title' | 'rating' | 'progress';
  }
): PersonalAnimeItem[] {
  const query = (filters.search || '').trim().toLowerCase();
  const statusFilter = filters.status || 'All';
  const langFilter = filters.language || 'All';
  const sortBy = filters.sortBy || 'updated';

  const filtered = items.filter((item) => {
    if (statusFilter !== 'All' && item.status !== statusFilter) return false;
    if (langFilter !== 'All' && item.watch_language !== langFilter) return false;
    if (query) {
      const titleMatch = item.title.toLowerCase().includes(query);
      const notesMatch = (item.personal_notes || '').toLowerCase().includes(query);
      if (!titleMatch && !notesMatch) return false;
    }
    return true;
  });

  return filtered.slice().sort((a, b) => {
    if (sortBy === 'title') {
      return a.title.localeCompare(b.title);
    }
    if (sortBy === 'rating') {
      const rA = a.personal_rating ?? -1;
      const rB = b.personal_rating ?? -1;
      if (rB !== rA) return rB - rA;
    }
    if (sortBy === 'progress') {
      const pA = computePersonalAnimeProgress(a).percentComplete;
      const pB = computePersonalAnimeProgress(b).percentComplete;
      if (pB !== pA) return pB - pA;
    }
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });
}

export function mapJikanAnimeToPersonalDraft(raw: unknown): JikanSearchCandidate | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, any>;

  const titleEnglish = typeof item.title_english === 'string' ? item.title_english.trim() : '';
  const titleDefault = typeof item.title === 'string' ? item.title.trim() : '';
  const title = stripHtmlTags(titleEnglish || titleDefault).slice(0, 180);
  if (!title) return null;

  const posterUrl =
    item?.images?.webp?.large_image_url ||
    item?.images?.jpg?.large_image_url ||
    item?.images?.jpg?.image_url ||
    item?.coverImage?.large ||
    '';

  const rawType = String(item.type || item.format || 'TV').toUpperCase();
  let mediaType: PersonalMediaType = 'TV Series';
  if (rawType === 'MOVIE') mediaType = 'Movie';
  else if (rawType === 'OVA' || rawType === 'ONA') mediaType = 'OVA';
  else if (rawType === 'SPECIAL' || rawType === 'TV_SPECIAL') mediaType = 'Special';

  const rawEpisodes = Number(item.episodes);
  const totalEpisodes =
    Number.isFinite(rawEpisodes) && rawEpisodes >= 1
      ? Math.floor(rawEpisodes)
      : mediaType === 'Movie'
        ? 1
        : null;

  const malIdNum = Number(item.mal_id ?? item.idMal);
  const externalMalId = Number.isFinite(malIdNum) && malIdNum > 0 ? Math.floor(malIdNum) : null;

  const rawYear = Number(item.year ?? item?.aired?.prop?.from?.year ?? item.seasonYear);
  const year = Number.isFinite(rawYear) && rawYear > 1900 ? Math.floor(rawYear) : null;

  const rawScore = Number(item.score ?? (item.averageScore ? Number(item.averageScore) / 10 : NaN));
  const score =
    Number.isFinite(rawScore) && rawScore > 0 ? Math.round(rawScore * 10) / 10 : null;

  return {
    external_mal_id: externalMalId,
    title,
    japanese_title: titleDefault && titleDefault !== title ? titleDefault : undefined,
    poster_url: typeof posterUrl === 'string' ? posterUrl : '',
    media_type: mediaType,
    total_episodes: totalEpisodes,
    year,
    score,
  };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors in private browsing / SSR
  }
  return null;
}

export function readGuestPersonalAnime(storage: StorageLike | null = getDefaultStorage()): PersonalAnimeItem[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(PERSONAL_TRACKER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => normalizePersonalAnimeRow(entry))
      .filter((entry): entry is PersonalAnimeItem => entry !== null);
  } catch {
    return [];
  }
}

export function writeGuestPersonalAnime(
  items: PersonalAnimeItem[],
  storage: StorageLike | null = getDefaultStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(PERSONAL_TRACKER_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore quota errors
  }
}

export function upsertGuestPersonalAnime(
  input: PersonalAnimeInput,
  storage: StorageLike | null = getDefaultStorage()
): { ok: true; item: PersonalAnimeItem; items: PersonalAnimeItem[] } | { ok: false; error: string } {
  const validation = validatePersonalAnimeInput(input);
  if (!validation.ok) return validation;

  const existing = readGuestPersonalAnime(storage);
  const nowIso = new Date().toISOString();
  const targetId = input.id !== undefined && input.id !== null ? String(input.id) : null;

  let savedItem: PersonalAnimeItem | null = null;
  const nextItems = existing.slice();

  const existingIdx =
    targetId !== null ? nextItems.findIndex((item) => String(item.id) === targetId) : -1;

  if (existingIdx >= 0) {
    const prev = nextItems[existingIdx];
    savedItem = {
      ...prev,
      ...validation.sanitized,
      id: prev.id,
      updated_at: nowIso,
    };
    nextItems[existingIdx] = savedItem;
  } else {
    const newId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    savedItem = {
      id: newId,
      ...validation.sanitized,
      created_at: nowIso,
      updated_at: nowIso,
    };
    nextItems.unshift(savedItem);
  }

  writeGuestPersonalAnime(nextItems, storage);
  return { ok: true, item: savedItem, items: nextItems };
}

export function deleteGuestPersonalAnime(
  id: number | string,
  storage: StorageLike | null = getDefaultStorage()
): PersonalAnimeItem[] {
  const existing = readGuestPersonalAnime(storage);
  const target = String(id);
  const next = existing.filter((item) => String(item.id) !== target);
  writeGuestPersonalAnime(next, storage);
  return next;
}
