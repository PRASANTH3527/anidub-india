import type { WatchlistStatus } from '../types';
import { normalizeDubSeasonBreakdowns } from './dubProgress';
import {
  EPISODE_SET_STORAGE_KEY,
  PERSONAL_STATUS_STORAGE_KEY,
  readStoredWatchedEpisodesBySeason,
  writePersonalWatchStatus,
  writeStoredWatchedEpisodesBySeason,
} from './animeDetailIntelligence';
import {
  computePersonalAnimeProgress,
  incrementPersonalAnimeEpisode,
  type PersonalAnimeItem,
} from './personalAnimeTracker';
import { getAllWatchProgress, saveAnimeWatchProgress } from './watchProgress';

export const CONTINUE_WATCHING_MAX_ITEMS = 10;
export const CATALOG_PROGRESS_UPDATED_AT_KEY = 'anidub_catalog_progress_updated_at_v1';
export const CONTINUE_WATCHING_SYNC_EVENT = 'anidub:continue-watching-updated';
export const CONTINUE_WATCHING_DISMISSED_KEY = 'anidub_continue_watching_dismissed_v1';

export type ContinueWatchingSource = 'catalog' | 'personal';

export function getDismissedContinueWatchingMap(
  storage?: Storage | null,
  userId?: string | null
): Record<string, number> {
  const targetStorage = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!targetStorage) return {};
  const map = readJsonMap<Record<string, number>>(CONTINUE_WATCHING_DISMISSED_KEY, targetStorage);
  if (userId) {
    const scopedMap = map[String(userId)];
    return scopedMap && typeof scopedMap === 'object' && !Array.isArray(scopedMap) ? scopedMap : (map as any);
  }
  return map;
}

export function isAnimeDismissedFromContinueWatching(
  source: ContinueWatchingSource,
  id: number | string,
  updatedAtMs: number,
  storage?: Storage | null,
  userId?: string | null
): boolean {
  const dismissedMap = getDismissedContinueWatchingMap(storage, userId);
  const compositeKey = `${source}:${id}`;
  const dismissedAtMs = Number(dismissedMap[compositeKey]) || Number(dismissedMap[String(id)]) || 0;
  if (dismissedAtMs <= 0) return false;
  // If progress was updated AFTER the dismissal timestamp, auto-reappear!
  if (updatedAtMs > dismissedAtMs) {
    return false;
  }
  return true;
}

export function dismissAnimeFromContinueWatching(
  source: ContinueWatchingSource,
  id: number | string,
  storage?: Storage | null,
  userId?: string | null
): void {
  const targetStorage = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!targetStorage) return;
  const rawMap = readJsonMap<Record<string, any>>(CONTINUE_WATCHING_DISMISSED_KEY, targetStorage);
  const compositeKey = `${source}:${id}`;
  const nowMs = Date.now();
  if (userId) {
    const userKey = String(userId);
    const userMap = rawMap[userKey] && typeof rawMap[userKey] === 'object' ? { ...rawMap[userKey] } : {};
    userMap[compositeKey] = nowMs;
    userMap[String(id)] = nowMs;
    rawMap[userKey] = userMap;
  } else {
    rawMap[compositeKey] = nowMs;
    rawMap[String(id)] = nowMs;
  }
  try {
    targetStorage.setItem(CONTINUE_WATCHING_DISMISSED_KEY, JSON.stringify(rawMap));
  } catch {
    // ignore
  }
}

export function clearContinueWatchingDismissal(
  source: ContinueWatchingSource,
  id: number | string,
  storage?: Storage | null,
  userId?: string | null
): void {
  const targetStorage = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!targetStorage) return;
  const rawMap = readJsonMap<Record<string, any>>(CONTINUE_WATCHING_DISMISSED_KEY, targetStorage);
  const compositeKey = `${source}:${id}`;
  let changed = false;
  if (userId) {
    const userKey = String(userId);
    if (rawMap[userKey] && typeof rawMap[userKey] === 'object') {
      const userMap = { ...rawMap[userKey] };
      if (userMap[compositeKey]) {
        delete userMap[compositeKey];
        changed = true;
      }
      if (userMap[String(id)]) {
        delete userMap[String(id)];
        changed = true;
      }
      rawMap[userKey] = userMap;
    }
  } else {
    if (rawMap[compositeKey]) {
      delete rawMap[compositeKey];
      changed = true;
    }
    if (rawMap[String(id)]) {
      delete rawMap[String(id)];
      changed = true;
    }
  }
  if (changed) {
    try {
      targetStorage.setItem(CONTINUE_WATCHING_DISMISSED_KEY, JSON.stringify(rawMap));
    } catch {
      // ignore
    }
  }
}

export interface ContinueWatchingItem {
  /** Unique composite key (`catalog:12` or `personal:45`) */
  key: string;
  source: ContinueWatchingSource;
  id: number | string;
  title: string;
  posterUrl: string;
  mediaType: string;
  status: string;
  watchedEpisodes: number;
  totalEpisodes: number;
  activeSeasonNumber: number;
  activeSeasonEpisode: number;
  activeSeasonTotal: number;
  hasMultipleSeasons: boolean;
  progressLabel: string;
  progressPercent: number;
  updatedAtMs: number;
  /** Original catalog anime object when `source === 'catalog'` */
  catalogAnime?: any;
  /** Original personal tracker item when `source === 'personal'` */
  personalItem?: PersonalAnimeItem;
}

export interface CatalogIncrementSnapshot {
  animeId: number;
  previousWatchedTotal: number;
  previousStatus: WatchlistStatus;
  previousSeasonSets: Record<number, number[]>;
  previousSeasonCounts: Record<number, number>;
  previousUpdatedAtMs: number;
  nextWatchedTotal: number;
  nextEpisodeLabelNumber: number;
  nextStatus: WatchlistStatus;
  completedNow: boolean;
}

export interface PersonalIncrementSnapshot {
  itemId: number | string;
  previousItem: PersonalAnimeItem;
  nextItem: PersonalAnimeItem;
  nextWatchedTotal: number;
  nextEpisodeLabelNumber: number;
  completedNow: boolean;
}

/**
 * Determines whether a status + episode progress pair qualifies as actively "in progress"
 * for the Continue Watching quick-resume strip.
 */
export function isInProgressEntry(params: {
  status?: string | null;
  watchedEpisodes: number;
  totalEpisodes: number;
}): boolean {
  const statusNorm = String(params.status || '').trim().toLowerCase();
  const watched = Math.max(0, Math.floor(Number(params.watchedEpisodes) || 0));
  const total = Math.max(0, Math.floor(Number(params.totalEpisodes) || 0));

  // Never show items explicitly marked Completed, Dropped, or On Hold
  if (statusNorm === 'completed' || statusNorm === 'dropped' || statusNorm === 'on hold') {
    return false;
  }

  // If totalEpisodes is known and user has already watched all episodes, it is completed
  if (total > 0 && watched >= total) {
    return false;
  }

  // Matches requirement: status === 'watching' OR (watchedEpisodes > 0 && (totalEpisodes === 0 || watchedEpisodes < totalEpisodes))
  if (statusNorm === 'watching' || statusNorm === 'rewatching') {
    return true;
  }

  return watched > 0 && (total === 0 || watched < total);
}

/**
 * Formats a concise mobile-friendly progress label (`Ep 7 / 12` or `S2 • Ep 4 / 12` or `Ep 4`).
 */
export function formatContinueWatchingProgressLabel(params: {
  watchedEpisodes: number;
  totalEpisodes: number;
  activeSeasonNumber?: number;
  activeSeasonEpisode?: number;
  activeSeasonTotal?: number;
  hasMultipleSeasons?: boolean;
}): string {
  const watched = Math.max(0, Math.floor(Number(params.watchedEpisodes) || 0));
  const total = Math.max(0, Math.floor(Number(params.totalEpisodes) || 0));
  const sNum = Math.max(1, Math.floor(Number(params.activeSeasonNumber) || 1));
  const sEp = Math.max(0, Math.floor(Number(params.activeSeasonEpisode ?? watched) || 0));
  const sTotal = Math.max(0, Math.floor(Number(params.activeSeasonTotal ?? total) || 0));

  if (params.hasMultipleSeasons && sNum >= 1) {
    if (sTotal > 0) {
      return `S${sNum} • Ep ${sEp} / ${sTotal}`;
    }
    return `S${sNum} • Ep ${sEp}`;
  }

  if (total > 0) {
    return `Ep ${watched} / ${total}`;
  }
  return `Ep ${watched}`;
}

/**
 * Computes progress bar percentage (0–100) with a smooth visual minimum for started series.
 */
export function computeContinueWatchingPercent(
  watchedEpisodes: number,
  totalEpisodes: number
): number {
  const watched = Math.max(0, Number(watchedEpisodes) || 0);
  const total = Math.max(0, Number(totalEpisodes) || 0);
  if (watched <= 0) return 4;
  if (total > 0) {
    return Math.min(100, Math.max(6, Math.round((watched / total) * 100)));
  }
  // When total episodes is unknown (0), scale gently up to 88%
  return Math.min(88, Math.max(8, watched * 7));
}

function readJsonMap<T = Record<string, any>>(
  key: string,
  storage?: Pick<Storage, 'getItem'> | null
): T {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!target) return {} as T;
  try {
    const parsed = JSON.parse(target.getItem(key) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as T) : ({} as T);
  } catch {
    return {} as T;
  }
}

export function resolveCatalogTotalEpisodes(anime: any): {
  totalEpisodes: number;
  seasons: Array<{ seasonNumber: number; totalEpisodes: number }>;
} {
  if (!anime || typeof anime !== 'object') {
    return { totalEpisodes: 0, seasons: [{ seasonNumber: 1, totalEpisodes: 0 }] };
  }

  const breakdowns = normalizeDubSeasonBreakdowns(anime);
  const normalizedSeasons =
    Array.isArray(breakdowns) && breakdowns.length > 0
      ? breakdowns.map((s, idx) => ({
          seasonNumber: Number(s.seasonNumber) || idx + 1,
          totalEpisodes: Math.max(0, Number(s.totalEpisodes) || 0),
        }))
      : [];

  const sumSeasons = normalizedSeasons.reduce((acc, s) => acc + s.totalEpisodes, 0);
  const rawTotal = Number(
    anime.episodes_count ?? anime.episodesCount ?? anime.episodes ?? anime.episode_count ?? 0
  );
  const explicitTotal = Number.isFinite(rawTotal) && rawTotal > 0 ? Math.floor(rawTotal) : 0;
  const totalEpisodes = explicitTotal > 0 ? explicitTotal : sumSeasons;

  if (normalizedSeasons.length === 0) {
    return {
      totalEpisodes,
      seasons: [{ seasonNumber: 1, totalEpisodes }],
    };
  }

  return {
    totalEpisodes,
    seasons: normalizedSeasons,
  };
}

/**
 * Builds the unified, deduplicated, most-recently-updated list of in-progress
 * Catalog and Private Personal Tracker items (capped at top 10).
 */
export function buildContinueWatchingList(params: {
  catalogAnimePool: any[];
  watchlistIds?: Array<number | string>;
  personalItems?: PersonalAnimeItem[];
  storage?: Storage | null;
  userId?: string | null;
  maxItems?: number;
}): ContinueWatchingItem[] {
  const targetStorage =
    params.storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  const maxItems = params.maxItems ?? CONTINUE_WATCHING_MAX_ITEMS;

  const statusMapV2 = readJsonMap<Record<string, WatchlistStatus>>(
    'anidub_watchlist_status_v2',
    targetStorage
  );
  const personalStatusMap = readJsonMap<Record<string, WatchlistStatus>>(
    PERSONAL_STATUS_STORAGE_KEY,
    targetStorage
  );
  const legacyProgressMap = readJsonMap<Record<string, number>>('anime_progress', targetStorage);
  const seasonProgressMap = readJsonMap<Record<string, Record<string, number>>>(
    'anime_season_progress_v2',
    targetStorage
  );
  const updatedAtMap = readJsonMap<Record<string, number>>(
    CATALOG_PROGRESS_UPDATED_AT_KEY,
    targetStorage
  );
  const scopedProgressMap = getAllWatchProgress(targetStorage, params.userId);

  const animeById = new Map<number, any>();
  if (Array.isArray(params.catalogAnimePool)) {
    for (const raw of params.catalogAnimePool) {
      const idNum = Number(raw?.id ?? raw?.anime_id);
      if (Number.isInteger(idNum) && idNum > 0 && raw?.title) {
        if (!animeById.has(idNum)) {
          animeById.set(idNum, raw);
        }
      }
    }
  }

  // Collect candidate catalog anime IDs from watchlist + any stored progress keys
  const candidateCatalogIds = new Set<number>();
  if (Array.isArray(params.watchlistIds)) {
    for (const rawId of params.watchlistIds) {
      const idNum = Number(typeof rawId === 'object' && rawId ? (rawId as any).id : rawId);
      if (Number.isInteger(idNum) && idNum > 0) candidateCatalogIds.add(idNum);
    }
  }
  for (const key of Object.keys(legacyProgressMap)) {
    const idNum = Number(key);
    if (Number.isInteger(idNum) && idNum > 0) candidateCatalogIds.add(idNum);
  }
  for (const key of Object.keys(seasonProgressMap)) {
    const idNum = Number(key);
    if (Number.isInteger(idNum) && idNum > 0) candidateCatalogIds.add(idNum);
  }
  for (const key of Object.keys(statusMapV2)) {
    const idNum = Number(key);
    if (Number.isInteger(idNum) && idNum > 0) candidateCatalogIds.add(idNum);
  }
  for (const key of Object.keys(personalStatusMap)) {
    const idNum = Number(key);
    if (Number.isInteger(idNum) && idNum > 0) candidateCatalogIds.add(idNum);
  }
  for (const key of Object.keys(scopedProgressMap)) {
    const idNum = Number(key);
    if (Number.isInteger(idNum) && idNum > 0) candidateCatalogIds.add(idNum);
  }

  const results: ContinueWatchingItem[] = [];

  // 1. Evaluate Catalog items
  let orderIndex = 0;
  for (const animeId of candidateCatalogIds) {
    const anime = animeById.get(animeId);
    if (!anime) continue;

    const idStr = String(animeId);
    const scopedEntry = scopedProgressMap[animeId];
    const seasonObj = seasonProgressMap[idStr];
    let seasonSum = 0;
    if (seasonObj && typeof seasonObj === 'object') {
      seasonSum = Object.values(seasonObj).reduce((acc, v) => acc + (Number(v) || 0), 0);
    }
    const legacyWatched = Number(legacyProgressMap[idStr]) || 0;
    const scopedWatched = scopedEntry ? Number(scopedEntry.episode) || 0 : 0;
    const watchedEpisodes = Math.max(seasonSum, legacyWatched, scopedWatched);

    const { totalEpisodes, seasons } = resolveCatalogTotalEpisodes(anime);

    const explicitStatus =
      statusMapV2[idStr] ||
      personalStatusMap[idStr] ||
      (scopedEntry?.completed ? 'Completed' : watchedEpisodes > 0 ? 'Watching' : 'Plan to Watch');

    if (
      !isInProgressEntry({
        status: explicitStatus,
        watchedEpisodes,
        totalEpisodes,
      })
    ) {
      continue;
    }

    // Determine active season number and per-season episode progress
    let activeSeasonNumber = 1;
    let activeSeasonEpisode = watchedEpisodes;
    let activeSeasonTotal = totalEpisodes;
    const hasMultipleSeasons = seasons.length > 1;

    if (hasMultipleSeasons) {
      let remaining = watchedEpisodes;
      for (const s of seasons) {
        const sCap = s.totalEpisodes;
        const sWatched =
          seasonObj && typeof seasonObj[String(s.seasonNumber)] === 'number'
            ? Number(seasonObj[String(s.seasonNumber)]) || 0
            : sCap > 0
              ? Math.min(remaining, sCap)
              : remaining;
        remaining = Math.max(0, remaining - sWatched);
        activeSeasonNumber = s.seasonNumber;
        activeSeasonEpisode = sWatched;
        activeSeasonTotal = sCap;
        if (sCap === 0 || sWatched < sCap) {
          break;
        }
      }
    }

    const scopedUpdatedMs = scopedEntry?.updatedAt ? Date.parse(scopedEntry.updatedAt) || 0 : 0;
    const storedUpdatedMs = Number(updatedAtMap[idStr]) || 0;
    // Fallback timestamp preserves deterministic ordering when no explicit timestamp is stored yet
    const updatedAtMs = Math.max(scopedUpdatedMs, storedUpdatedMs) || 1_000_000 - orderIndex;
    orderIndex += 1;

    if (isAnimeDismissedFromContinueWatching('catalog', animeId, updatedAtMs, targetStorage, params.userId)) {
      continue;
    }

    const posterUrl =
      String(
        anime.cover_image ||
          anime.poster ||
          anime.image ||
          anime.posterUrl ||
          anime.poster_url ||
          anime.banner_image ||
          ''
      ).trim() || '';

    const progressLabel = formatContinueWatchingProgressLabel({
      watchedEpisodes,
      totalEpisodes,
      activeSeasonNumber,
      activeSeasonEpisode,
      activeSeasonTotal,
      hasMultipleSeasons,
    });

    results.push({
      key: `catalog:${animeId}`,
      source: 'catalog',
      id: animeId,
      title: String(anime.title || 'Untitled Anime').trim(),
      posterUrl,
      mediaType: String(anime.type || 'TV Series').trim(),
      status: explicitStatus,
      watchedEpisodes,
      totalEpisodes,
      activeSeasonNumber,
      activeSeasonEpisode,
      activeSeasonTotal,
      hasMultipleSeasons,
      progressLabel,
      progressPercent: computeContinueWatchingPercent(watchedEpisodes, totalEpisodes),
      updatedAtMs,
      catalogAnime: anime,
    });
  }

  // 2. Evaluate strictly private Personal Anime Tracker items
  if (Array.isArray(params.personalItems)) {
    for (const item of params.personalItems) {
      if (!item || !item.title) continue;
      const summary = computePersonalAnimeProgress(item);
      const hasMultiSeasons = Array.isArray(item.seasons) && item.seasons.length > 0;
      const rawTotalEpisodes = hasMultiSeasons
        ? summary.totalEpisodesCount
        : item.total_episodes && item.total_episodes > 0
          ? item.total_episodes
          : 0;
      const watchedEpisodes = summary.totalWatchedCount;

      if (
        !isInProgressEntry({
          status: item.status,
          watchedEpisodes,
          totalEpisodes: rawTotalEpisodes,
        })
      ) {
        continue;
      }

      // Find the first incomplete season if multi-season
      let activeSeasonNumber = 1;
      let activeSeasonEpisode = watchedEpisodes;
      let activeSeasonTotal = rawTotalEpisodes;
      if (hasMultiSeasons) {
        const incompleteSeason =
          item.seasons.find((s) => s.watchedEpisodes.length < s.totalEpisodes) || item.seasons[0];
        activeSeasonNumber = incompleteSeason.seasonNumber;
        activeSeasonEpisode = incompleteSeason.watchedEpisodes.length;
        activeSeasonTotal = incompleteSeason.totalEpisodes;
      }

      const parsedUpdated = Date.parse(item.updated_at || item.created_at || '');
      const updatedAtMs = Number.isFinite(parsedUpdated) && parsedUpdated > 0 ? parsedUpdated : 500_000;

      if (isAnimeDismissedFromContinueWatching('personal', item.id, updatedAtMs, targetStorage, params.userId)) {
        continue;
      }

      const progressLabel = formatContinueWatchingProgressLabel({
        watchedEpisodes,
        totalEpisodes: rawTotalEpisodes,
        activeSeasonNumber,
        activeSeasonEpisode,
        activeSeasonTotal,
        hasMultipleSeasons: hasMultiSeasons && item.seasons.length > 1,
      });

      results.push({
        key: `personal:${item.id}`,
        source: 'personal',
        id: item.id,
        title: item.title.trim(),
        posterUrl: String(item.poster_url || '').trim(),
        mediaType: item.media_type || 'TV Series',
        status: item.status,
        watchedEpisodes,
        totalEpisodes: rawTotalEpisodes,
        activeSeasonNumber,
        activeSeasonEpisode,
        activeSeasonTotal,
        hasMultipleSeasons: hasMultiSeasons && item.seasons.length > 1,
        progressLabel,
        progressPercent: computeContinueWatchingPercent(watchedEpisodes, rawTotalEpisodes),
        updatedAtMs,
        personalItem: item,
      });
    }
  }

  return results
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    .slice(0, Math.max(1, maxItems));
}

/**
 * Optimistically increments a Catalog anime's episode count by +1 across all local
 * storage keys (`anime_episode_set_v1`, `anime_season_progress_v2`, `anime_progress`,
 * `cf_watch_progress_v1`, `anidub_watchlist_status_v2`, `anime_personal_watch_status_v1`)
 * and returns a reversible snapshot for Undo or API error rollback.
 */
export function incrementCatalogAnimeProgressLocally(params: {
  anime: any;
  storage?: Storage | null;
  userId?: string | null;
}): CatalogIncrementSnapshot | null {
  const targetStorage =
    params.storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  const anime = params.anime;
  const animeId = Number(anime?.id);
  if (!Number.isInteger(animeId) || animeId <= 0 || !targetStorage) return null;

  const idStr = String(animeId);
  const { totalEpisodes, seasons } = resolveCatalogTotalEpisodes(anime);

  const statusMapV2 = readJsonMap<Record<string, WatchlistStatus>>(
    'anidub_watchlist_status_v2',
    targetStorage
  );
  const personalStatusMap = readJsonMap<Record<string, WatchlistStatus>>(
    PERSONAL_STATUS_STORAGE_KEY,
    targetStorage
  );
  const legacyProgressMap = readJsonMap<Record<string, number>>('anime_progress', targetStorage);
  const seasonProgressMap = readJsonMap<Record<string, Record<number, number>>>(
    'anime_season_progress_v2',
    targetStorage
  );
  const updatedAtMap = readJsonMap<Record<string, number>>(
    CATALOG_PROGRESS_UPDATED_AT_KEY,
    targetStorage
  );

  const previousSeasonSets = readStoredWatchedEpisodesBySeason(idStr, targetStorage);
  const previousSeasonCounts: Record<number, number> =
    seasonProgressMap[idStr] && typeof seasonProgressMap[idStr] === 'object'
      ? { ...seasonProgressMap[idStr] }
      : {};

  let previousWatchedTotal = Number(legacyProgressMap[idStr]) || 0;
  const sumSets = Object.values(previousSeasonSets).reduce(
    (acc, list) => acc + (Array.isArray(list) ? list.length : 0),
    0
  );
  if (sumSets > previousWatchedTotal) {
    previousWatchedTotal = sumSets;
  }

  if (totalEpisodes > 0 && previousWatchedTotal >= totalEpisodes) {
    return null;
  }

  const previousStatus: WatchlistStatus =
    statusMapV2[idStr] || personalStatusMap[idStr] || 'Watching';
  const previousUpdatedAtMs = Number(updatedAtMap[idStr]) || 0;

  // Clone season sets and add the next unwatched episode in the first incomplete season
  const nextSeasonSets: Record<number, number[]> = {};
  for (const [k, v] of Object.entries(previousSeasonSets)) {
    nextSeasonSets[Number(k)] = Array.isArray(v) ? [...v] : [];
  }

  let incrementedSeasonNum = 1;
  let nextEpisodeLabelNumber = previousWatchedTotal + 1;
  let didIncrement = false;

  for (const s of seasons) {
    const sNum = s.seasonNumber;
    const currentList = nextSeasonSets[sNum] || [];
    const cap = s.totalEpisodes > 0 ? s.totalEpisodes : totalEpisodes;
    if (cap === 0 || currentList.length < cap) {
      const watchedSet = new Set(currentList);
      let candidateEp = 1;
      const maxSearch = cap > 0 ? cap : currentList.length + 1;
      for (let ep = 1; ep <= maxSearch; ep++) {
        if (!watchedSet.has(ep)) {
          candidateEp = ep;
          break;
        }
      }
      watchedSet.add(candidateEp);
      nextSeasonSets[sNum] = Array.from(watchedSet).sort((a, b) => a - b);
      incrementedSeasonNum = sNum;
      nextEpisodeLabelNumber = candidateEp;
      didIncrement = true;
      break;
    }
  }

  if (!didIncrement) {
    const s1 = nextSeasonSets[1] || [];
    const nextEp = s1.length + 1;
    nextSeasonSets[1] = [...s1, nextEp];
    incrementedSeasonNum = 1;
    nextEpisodeLabelNumber = nextEp;
  }

  const nextWatchedTotal = writeStoredWatchedEpisodesBySeason(idStr, nextSeasonSets, targetStorage);
  const completedNow = totalEpisodes > 0 && nextWatchedTotal >= totalEpisodes;
  const nextStatus: WatchlistStatus = completedNow ? 'Completed' : 'Watching';

  // Sync status maps
  try {
    statusMapV2[idStr] = nextStatus;
    targetStorage.setItem('anidub_watchlist_status_v2', JSON.stringify(statusMapV2));
  } catch {
    // ignore
  }
  writePersonalWatchStatus(idStr, nextStatus, targetStorage);

  // Sync timestamp map
  const nowMs = Date.now();
  try {
    updatedAtMap[idStr] = nowMs;
    targetStorage.setItem(CATALOG_PROGRESS_UPDATED_AT_KEY, JSON.stringify(updatedAtMap));
  } catch {
    // ignore
  }

  // Clear any previous Continue Watching dismissal so item auto-reappears
  clearContinueWatchingDismissal('catalog', animeId, targetStorage, params.userId);

  // Sync scoped watchProgress entry
  saveAnimeWatchProgress(
    animeId,
    {
      season: incrementedSeasonNum,
      episode: nextWatchedTotal,
      totalEpisodes: totalEpisodes > 0 ? totalEpisodes : null,
      completed: completedNow,
      updatedAt: new Date(nowMs).toISOString(),
    },
    targetStorage,
    params.userId
  );

  return {
    animeId,
    previousWatchedTotal,
    previousStatus,
    previousSeasonSets,
    previousSeasonCounts,
    previousUpdatedAtMs,
    nextWatchedTotal,
    nextEpisodeLabelNumber,
    nextStatus,
    completedNow,
  };
}

/**
 * Reverts a Catalog `+1 Ep` action back to its previous snapshot (used for Undo or API failure rollback).
 */
export function revertCatalogAnimeProgressLocally(
  snapshot: CatalogIncrementSnapshot,
  storage?: Storage | null,
  userId?: string | null
): void {
  const targetStorage = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!targetStorage || !snapshot) return;

  const idStr = String(snapshot.animeId);
  writeStoredWatchedEpisodesBySeason(idStr, snapshot.previousSeasonSets, targetStorage);

  try {
    const legacyProgressMap = readJsonMap<Record<string, number>>('anime_progress', targetStorage);
    legacyProgressMap[idStr] = snapshot.previousWatchedTotal;
    targetStorage.setItem('anime_progress', JSON.stringify(legacyProgressMap));
  } catch {
    // ignore
  }

  try {
    const statusMapV2 = readJsonMap<Record<string, WatchlistStatus>>(
      'anidub_watchlist_status_v2',
      targetStorage
    );
    statusMapV2[idStr] = snapshot.previousStatus;
    targetStorage.setItem('anidub_watchlist_status_v2', JSON.stringify(statusMapV2));
  } catch {
    // ignore
  }
  writePersonalWatchStatus(idStr, snapshot.previousStatus, targetStorage);

  try {
    const updatedAtMap = readJsonMap<Record<string, number>>(
      CATALOG_PROGRESS_UPDATED_AT_KEY,
      targetStorage
    );
    if (snapshot.previousUpdatedAtMs > 0) {
      updatedAtMap[idStr] = snapshot.previousUpdatedAtMs;
    } else {
      delete updatedAtMap[idStr];
    }
    targetStorage.setItem(CATALOG_PROGRESS_UPDATED_AT_KEY, JSON.stringify(updatedAtMap));
  } catch {
    // ignore
  }

  saveAnimeWatchProgress(
    snapshot.animeId,
    {
      season: 1,
      episode: snapshot.previousWatchedTotal,
      completed: snapshot.previousStatus === 'Completed',
      updatedAt:
        snapshot.previousUpdatedAtMs > 0
          ? new Date(snapshot.previousUpdatedAtMs).toISOString()
          : new Date().toISOString(),
    },
    targetStorage,
    userId
  );
}

/**
 * Computes the next Personal Tracker item state when incrementing +1 episode,
 * along with a reversible snapshot for Undo or API failure rollback.
 */
export function buildPersonalIncrementSnapshot(
  item: PersonalAnimeItem
): PersonalIncrementSnapshot | null {
  const beforeSummary = computePersonalAnimeProgress(item);
  const nextItem = incrementPersonalAnimeEpisode(item);
  const afterSummary = computePersonalAnimeProgress(nextItem);

  if (afterSummary.totalWatchedCount === beforeSummary.totalWatchedCount) {
    return null;
  }

  return {
    itemId: item.id,
    previousItem: item,
    nextItem,
    nextWatchedTotal: afterSummary.totalWatchedCount,
    nextEpisodeLabelNumber: beforeSummary.nextUnwatchedEpisode,
    completedNow: nextItem.status === 'Completed' && item.status !== 'Completed',
  };
}
