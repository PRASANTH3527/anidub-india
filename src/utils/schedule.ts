import {
  CANONICAL_BROADCAST_DAYS,
  type CanonicalBroadcastDay,
  normalizeBroadcastDay,
  normalizeBroadcastTime,
  normalizePlatformString,
} from './dataNormalization';
import { isEffectivelyAiring, resolveCanonicalAnimeStatus } from './animeStatus';
import { getAiringPlatformEntries, type ResolvedPlatformWatchEntry } from './ottHub';

export { CANONICAL_BROADCAST_DAYS as SCHEDULE_DAYS, type CanonicalBroadcastDay as DayName };

export interface NormalizedScheduleItem {
  id: number | string;
  title: string;
  status: string;
  airing_status?: string;
  broadcastDay: CanonicalBroadcastDay | null;
  isDaily?: boolean;
  airTime: string | null;
  displayAirTime: string;
  currentEpisode: number | null;
  totalEpisodes: number | null;
  platform: string;
  languages: string | string[];
  genres: string;
  cover_image: string;
  rating?: number | string | null;
  airingPlatforms?: ResolvedPlatformWatchEntry[];
  [key: string]: any;
}

/**
 * Normalizes catalog/D1 anime records into verified Weekly Schedule entries.
 * - Includes anime whose main status is 'Airing' OR any platform inside `platforms_data` has `status === 'Airing'`.
 * - Preserves ONLY verified `broadcast_day`, `broadcast_time`, platform-specific schedule fields, and episode numbers.
 * - Never fabricates modulo weekdays, fake air times, or invented Episode 1 numbers.
 */
export function buildVerifiedScheduleData(rawItems: any[]): {
  allSimulcasts: NormalizedScheduleItem[];
  scheduledItems: NormalizedScheduleItem[];
  unscheduledItems: NormalizedScheduleItem[];
} {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { allSimulcasts: [], scheduledItems: [], unscheduledItems: [] };
  }

  const dedupedById = new Map<string, any>();
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const key = item.id !== undefined && item.id !== null ? String(item.id) : String(item.slug || item.title || Math.random());
    if (!dedupedById.has(key)) {
      dedupedById.set(key, item);
    }
  }

  const allSimulcasts: NormalizedScheduleItem[] = [];
  const scheduledItems: NormalizedScheduleItem[] = [];
  const unscheduledItems: NormalizedScheduleItem[] = [];

  for (const anime of dedupedById.values()) {
    const airingPlatforms = getAiringPlatformEntries(anime);
    const isOngoing = isEffectivelyAiring(anime);
    const primaryAiringPlatform =
      airingPlatforms.find((p) => Boolean(p.broadcastDay || p.broadcastTime)) || airingPlatforms[0];

    const platformRawDay = primaryAiringPlatform?.broadcastDay?.trim() || '';
    const isDaily = platformRawDay.toLowerCase() === 'daily';
    const platformCanonicalDay = platformRawDay && !isDaily
      ? normalizeBroadcastDay({ broadcast_day: platformRawDay })
      : null;
    const verifiedDay = platformCanonicalDay || normalizeBroadcastDay(anime);

    if (!isOngoing && !verifiedDay && !isDaily) {
      continue;
    }

    const platformRawTime = primaryAiringPlatform?.broadcastTime?.trim() || '';
    const verifiedTime = platformRawTime || normalizeBroadcastTime(anime);
    const totalEpsRaw = anime.episodes_count ?? anime.episodes ?? anime.totalEpisodes ?? null;
    const totalEps =
      totalEpsRaw !== null && totalEpsRaw !== undefined && Number(totalEpsRaw) > 0
        ? Math.floor(Number(totalEpsRaw))
        : null;
    const currentEp =
      anime.currentEpisode !== undefined && anime.currentEpisode !== null && Number(anime.currentEpisode) > 0
        ? Math.floor(Number(anime.currentEpisode))
        : anime.latestEpisode !== undefined && anime.latestEpisode !== null && Number(anime.latestEpisode) > 0
          ? Math.floor(Number(anime.latestEpisode))
          : null;

    const cleanPlatform =
      (airingPlatforms.length > 0 && resolveCanonicalAnimeStatus(anime) !== 'Airing'
        ? airingPlatforms[0].name
        : '') ||
      normalizePlatformString(anime.platform) ||
      (Array.isArray(anime.streaming_partners) && anime.streaming_partners.length > 0
        ? normalizePlatformString(anime.streaming_partners.map((p: any) => p?.name || p?.platform))
        : '') ||
      'OTT Simulcast';

    const canonicalStatus = resolveCanonicalAnimeStatus(anime);

    const item: NormalizedScheduleItem = {
      ...anime,
      status: canonicalStatus,
      airing_status: canonicalStatus,
      broadcastDay: verifiedDay,
      broadcast_day: isDaily ? 'Daily' : verifiedDay,
      isDaily,
      airTime: verifiedTime,
      broadcast_time: verifiedTime,
      displayAirTime: verifiedTime || 'Time TBA',
      currentEpisode: currentEp,
      totalEpisodes: totalEps,
      platform: cleanPlatform,
      ...(airingPlatforms.length > 0 ? { airingPlatforms } : {}),
    };

    allSimulcasts.push(item);
    if (verifiedDay || isDaily) {
      scheduledItems.push(item);
    } else {
      unscheduledItems.push(item);
    }
  }

  return { allSimulcasts, scheduledItems, unscheduledItems };
}

/**
 * Dynamically calculates the accurate count of currently Airing/Ongoing/Simulcast animes
 * (including titles with platform-specific Airing status) across loaded catalog entries
 * and/or authoritative backend summary metadata.
 */
export function countAiringSimulcasts(
  rawItems: any[],
  apiReportedCount?: number | null
): number {
  let localCount = 0;
  if (Array.isArray(rawItems) && rawItems.length > 0) {
    const seenKeys = new Set<string>();
    for (const item of rawItems) {
      if (!item || typeof item !== 'object') continue;
      const key =
        item.id !== undefined && item.id !== null
          ? `id:${String(item.id)}`
          : `title:${String(item.slug || item.title || '').trim().toLowerCase()}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      if (isEffectivelyAiring(item)) {
        localCount++;
      }
    }
  }

  const normalizedApiCount =
    apiReportedCount !== undefined && apiReportedCount !== null && Number.isFinite(Number(apiReportedCount))
      ? Math.max(0, Math.floor(Number(apiReportedCount)))
      : 0;

  return Math.max(localCount, normalizedApiCount);
}

