/**
 * Watch Progress Durability, Cloud Sync Hydration, Safe Cache Clearing,
 * and Versioned JSON Backup / Restore utilities for AniDub India.
 */
import type { SimpleStorageLike } from './accountIsolation';
import {
  getAllWatchProgress,
  normalizeWatchProgressEntry,
  WATCH_PROGRESS_STORAGE_KEY,
  type WatchProgressEntry,
} from './watchProgress';
import {
  LIBRARY_STATUS_STORAGE_KEY,
  isValidLibraryStatus,
  readLibraryStatusMap,
  type LibraryStatus,
} from './libraryStatus';
import { writeScopedJson } from './accountIsolation';
import {
  normalizeWatchlistIds,
  readWatchlistFromStorage,
  writeWatchlistToStorage,
} from './watchlist';
import type { WatchlistStatus } from '../types';

export const PROGRESS_SYNCED_EVENT = 'anidub:progress-synced';
export const WATCHLIST_RESTORED_EVENT = 'anidub:watchlist-restored';

export const BACKUP_FORMAT_APP = 'AniDub India';
export const BACKUP_FORMAT_VERSION = 1;

export const UNSCOPED_PROGRESS_MIRROR_KEYS = [
  'anime_progress',
  'anime_season_progress_v2',
  'anime_episode_set_v1',
  'anidub_watchlist_status_v2',
  'anime_personal_watch_status_v1',
] as const;

const VALID_WATCHLIST_STATUS_LABELS: readonly WatchlistStatus[] = [
  'Watching',
  'Completed',
  'Plan to Watch',
  'On Hold',
  'Dropped',
  'Rewatching',
];

const LABEL_TO_LIBRARY_STATUS: Record<WatchlistStatus, LibraryStatus> = {
  Watching: 'watching',
  Completed: 'completed',
  'Plan to Watch': 'plan_to_watch',
  'On Hold': 'on_hold',
  Dropped: 'dropped',
  Rewatching: 'rewatching',
};

const LIBRARY_STATUS_TO_LABEL: Record<LibraryStatus, WatchlistStatus> = {
  watching: 'Watching',
  completed: 'Completed',
  plan_to_watch: 'Plan to Watch',
  on_hold: 'On Hold',
  dropped: 'Dropped',
  rewatching: 'Rewatching',
};

export interface WatchProgressBackupData {
  app: typeof BACKUP_FORMAT_APP;
  version: typeof BACKUP_FORMAT_VERSION;
  exportedAt: string;
  watchlist: number[];
  progress: Record<string, WatchProgressEntry>;
  statuses: Record<string, WatchlistStatus>;
  seasonProgress: Record<string, Record<string, number>>;
  episodeSets: Record<string, Record<string, number[]>>;
}

export type ParseBackupResult =
  | { ok: true; backup: WatchProgressBackupData }
  | { ok: false; error: string };

export interface RestoredBackupSummary {
  watchlistIds: number[];
  progressToSync: WatchProgressEntry[];
  restoredAnimeCount: number;
  restoredProgressCount: number;
}

function resolveDefaultStorage(storage?: SimpleStorageLike | null): SimpleStorageLike | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
      return (globalThis as any).localStorage;
    }
  } catch {
    // Restricted storage environment
  }
  return null;
}

function readJsonRecord<T = unknown>(
  key: string,
  storage: SimpleStorageLike | null
): Record<string, T> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, T>;
  } catch {
    return {};
  }
}

function writeJsonRecord(key: string, value: Record<string, unknown>, storage: SimpleStorageLike | null): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function toPositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function toTimestampMs(iso?: string | null): number {
  if (!iso || typeof iso !== 'string') return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeWatchlistStatusLabel(raw: unknown): WatchlistStatus | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if ((VALID_WATCHLIST_STATUS_LABELS as readonly string[]).includes(trimmed)) {
    return trimmed as WatchlistStatus;
  }
  const lower = trimmed.toLowerCase();
  if (isValidLibraryStatus(lower)) {
    return LIBRARY_STATUS_TO_LABEL[lower];
  }
  return null;
}

export function watchlistStatusToLibraryStatus(status: WatchlistStatus): LibraryStatus {
  return LABEL_TO_LIBRARY_STATUS[status] || 'plan_to_watch';
}

export function libraryStatusToWatchlistStatus(status: LibraryStatus): WatchlistStatus {
  return LIBRARY_STATUS_TO_LABEL[status] || 'Plan to Watch';
}

export function dispatchProgressSynced(detail?: Record<string, unknown>): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(PROGRESS_SYNCED_EVENT, { detail: detail || {} }));
  } catch {
    // Ignore event dispatch errors in restricted environments
  }
}

export function dispatchWatchlistRestored(watchlistIds: number[]): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(WATCHLIST_RESTORED_EVENT, { detail: { watchlistIds } }));
  } catch {
    // Ignore event dispatch errors in restricted environments
  }
}

/**
 * Clears ONLY the unscoped legacy watch progress mirror keys on sign-out so
 * an outgoing user's cached progress never leaks into a guest session.
 * Their server-side D1 progress remains completely safe.
 */
export function clearUnscopedProgressMirrorKeys(storage?: SimpleStorageLike | null): string[] {
  const store = resolveDefaultStorage(storage);
  if (!store) return [];
  const cleared: string[] = [];
  for (const key of UNSCOPED_PROGRESS_MIRROR_KEYS) {
    try {
      if (typeof store.removeItem === 'function') {
        store.removeItem(key);
      } else {
        store.setItem(key, '{}');
      }
      cleared.push(key);
    } catch {
      // Ignore storage errors
    }
  }
  dispatchProgressSynced({ source: 'signout-clear' });
  return cleared;
}

/**
 * Reads a unified snapshot of local watch progress from scoped `cf_watch_progress_v1`
 * plus legacy unscoped mirror keys (used for guest-to-account migration and JSON backup).
 */
export function readLocalProgressSnapshot(
  userId?: string | null,
  storage?: SimpleStorageLike | null
): Record<number, WatchProgressEntry> {
  const store = resolveDefaultStorage(storage);
  if (!store) return {};

  const scoped = getAllWatchProgress(store as Storage, userId);
  const result: Record<number, WatchProgressEntry> = { ...scoped };

  const legacyTotals = readJsonRecord<number>('anime_progress', store);
  const seasonProgress = readJsonRecord<Record<string, number>>('anime_season_progress_v2', store);
  const episodeSets = readJsonRecord<Record<string, number[]>>('anime_episode_set_v1', store);
  const statusesV2 = readJsonRecord<string>('anidub_watchlist_status_v2', store);
  const personalStatuses = readJsonRecord<string>('anime_personal_watch_status_v1', store);

  const allIds = new Set<number>();
  for (const key of [
    ...Object.keys(legacyTotals),
    ...Object.keys(seasonProgress),
    ...Object.keys(episodeSets),
    ...Object.keys(statusesV2),
    ...Object.keys(personalStatuses),
  ]) {
    const id = toPositiveInt(key);
    if (id) allIds.add(id);
  }

  for (const id of allIds) {
    const key = String(id);
    if (result[id]) continue;

    let maxSeason = 1;
    let totalFromSeasons = 0;
    const epObj = episodeSets[key];
    if (epObj && typeof epObj === 'object' && !Array.isArray(epObj)) {
      for (const [sKey, list] of Object.entries(epObj)) {
        const sNum = toPositiveInt(sKey);
        if (sNum && Array.isArray(list) && list.length > 0) {
          maxSeason = Math.max(maxSeason, sNum);
          totalFromSeasons += list.length;
        }
      }
    }
    if (totalFromSeasons === 0) {
      const sObj = seasonProgress[key];
      if (sObj && typeof sObj === 'object' && !Array.isArray(sObj)) {
        for (const [sKey, count] of Object.entries(sObj)) {
          const sNum = toPositiveInt(sKey);
          const cNum = Math.floor(Number(count) || 0);
          if (sNum && cNum > 0) {
            maxSeason = Math.max(maxSeason, sNum);
            totalFromSeasons += cNum;
          }
        }
      }
    }

    const legacyCount = Math.max(0, Math.floor(Number(legacyTotals[key]) || 0));
    const episode = Math.max(totalFromSeasons, legacyCount);
    const label =
      normalizeWatchlistStatusLabel(statusesV2[key]) ||
      normalizeWatchlistStatusLabel(personalStatuses[key]);
    const completed = label === 'Completed';

    if (episode > 0 || completed) {
      const entry = normalizeWatchProgressEntry(id, {
        animeId: id,
        season: maxSeason,
        episode,
        totalEpisodes: null,
        completed,
        updatedAt: new Date(0).toISOString(),
      });
      if (entry) result[id] = entry;
    }
  }

  return result;
}

/**
 * Merges D1 server watch progress rows with local guest watch progress entries.
 * - Keeps the server entry when it is newer or has strictly greater progress.
 * - When the local/guest entry is strictly newer or ahead (or missing on server),
 *   includes it in `toSync` so the caller can push it up to PUT /api/progress.
 */
export function mergeGuestAndServerProgress(
  serverRows: Array<Partial<WatchProgressEntry> & { animeId?: number | string; anime_id?: number | string; total_episodes?: number | null; updated_at?: string }>,
  localMap: Record<number, WatchProgressEntry>,
  options: { preferHigherProgress?: boolean } = {}
): { merged: Record<number, WatchProgressEntry>; toSync: WatchProgressEntry[] } {
  const merged: Record<number, WatchProgressEntry> = {};
  const toSyncMap = new Map<number, WatchProgressEntry>();

  for (const rawRow of serverRows || []) {
    const id = toPositiveInt(rawRow.animeId ?? rawRow.anime_id);
    if (!id) continue;
    const normalized = normalizeWatchProgressEntry(id, {
      animeId: id,
      season: rawRow.season ?? 1,
      episode: rawRow.episode ?? 0,
      totalEpisodes: rawRow.totalEpisodes ?? rawRow.total_episodes ?? null,
      completed: Boolean(rawRow.completed),
      updatedAt: rawRow.updatedAt ?? rawRow.updated_at,
    });
    if (normalized) merged[id] = normalized;
  }

  for (const [key, rawLocal] of Object.entries(localMap || {})) {
    const id = toPositiveInt(rawLocal?.animeId ?? key);
    if (!id) continue;
    const localEntry = normalizeWatchProgressEntry(id, rawLocal);
    if (!localEntry) continue;

    // Skip completely empty local placeholders
    if (localEntry.episode === 0 && !localEntry.completed) continue;

    const serverEntry = merged[id];
    if (!serverEntry) {
      merged[id] = localEntry;
      toSyncMap.set(id, localEntry);
      continue;
    }

    const localMs = toTimestampMs(localEntry.updatedAt);
    const serverMs = toTimestampMs(serverEntry.updatedAt);

    // If local entry has higher progress or completion when timestamps are missing/tied,
    // or is strictly newer than server (and doesn't look like a legacy epoch-0 fallback), prefer local.
    const localAhead =
      (localEntry.completed && !serverEntry.completed) ||
      localEntry.episode > serverEntry.episode ||
      localEntry.season > serverEntry.season;
    const localStrictlyNewer = localMs > 0 && serverMs > 0 && localMs > serverMs;
    const preferLocal =
      localStrictlyNewer ||
      (localMs === 0 && localAhead) ||
      (Boolean(options.preferHigherProgress) && localAhead);

    if (preferLocal) {
      const combined: WatchProgressEntry = {
        ...localEntry,
        totalEpisodes: localEntry.totalEpisodes ?? serverEntry.totalEpisodes ?? null,
        updatedAt: localMs > 0 ? localEntry.updatedAt : new Date().toISOString(),
      };
      merged[id] = combined;
      toSyncMap.set(id, combined);
    } else if (serverEntry.totalEpisodes === null && localEntry.totalEpisodes !== null) {
      merged[id] = { ...serverEntry, totalEpisodes: localEntry.totalEpisodes };
    }
  }

  return {
    merged,
    toSync: Array.from(toSyncMap.values()),
  };
}

/**
 * Hydrates merged watch progress entries into BOTH account-scoped keys
 * (`cf_watch_progress_v1::userId`, `anidub_library_statuses_v1::userId`)
 * AND the unscoped UI mirror keys read by WatchlistView, AnimeDetailPage,
 * ProfileView, and ContinueWatchingStrip.
 */
export function hydrateProgressToStorage(
  entries:
    | Record<number, WatchProgressEntry>
    | Array<
        WatchProgressEntry & {
          status?: string;
          watchedEpisodes?: Record<string, number[]>;
          seasonProgress?: Record<string, number>;
        }
      >,
  userId?: string | null,
  storage?: SimpleStorageLike | null,
  options: { preserveExistingDetailedSets?: boolean; emitEvent?: boolean } = {}
): number {
  const store = resolveDefaultStorage(storage);
  if (!store) return 0;

  const list = Array.isArray(entries) ? entries : Object.values(entries || {});

  const scopedProgress: Record<number, WatchProgressEntry> = {
    ...getAllWatchProgress(store as Storage, userId),
  };
  const scopedStatuses: Record<number, LibraryStatus> = {
    ...readLibraryStatusMap(userId, store),
  };

  const legacyTotals = readJsonRecord<number>('anime_progress', store);
  const seasonProgress = readJsonRecord<Record<string, number>>('anime_season_progress_v2', store);
  const episodeSets = readJsonRecord<Record<string, number[]>>('anime_episode_set_v1', store);
  const statusesV2 = readJsonRecord<string>('anidub_watchlist_status_v2', store);
  const personalStatuses = readJsonRecord<string>('anime_personal_watch_status_v1', store);

  let hydratedCount = 0;

  for (const raw of list) {
    const rich = raw as WatchProgressEntry & {
      status?: string;
      watchedEpisodes?: Record<string, number[]>;
      seasonProgress?: Record<string, number>;
    };
    const normalized = normalizeWatchProgressEntry(rich.animeId, rich);
    if (!normalized) continue;

    const id = normalized.animeId;
    const key = String(id);
    scopedProgress[id] = normalized;
    hydratedCount += 1;

    // Mirror flat total progress
    legacyTotals[key] = normalized.episode;

    // Prefer rich per-season episode sets & counts coming back from D1 JSON payload
    if (rich.watchedEpisodes && typeof rich.watchedEpisodes === 'object' && !Array.isArray(rich.watchedEpisodes)) {
      episodeSets[key] = rich.watchedEpisodes;
      const derivedCounts: Record<string, number> = {};
      for (const [sKey, eps] of Object.entries(rich.watchedEpisodes)) {
        if (Array.isArray(eps)) derivedCounts[sKey] = eps.length;
      }
      if (Object.keys(derivedCounts).length > 0) {
        seasonProgress[key] = derivedCounts;
      }
    } else if (rich.seasonProgress && typeof rich.seasonProgress === 'object' && !Array.isArray(rich.seasonProgress)) {
      seasonProgress[key] = rich.seasonProgress;
      const derivedSets: Record<string, number[]> = {};
      for (const [sKey, count] of Object.entries(rich.seasonProgress)) {
        const cNum = Math.max(0, Math.floor(Number(count) || 0));
        derivedSets[sKey] = Array.from({ length: cNum }, (_, idx) => idx + 1);
      }
      episodeSets[key] = derivedSets;
    } else {
      // Mirror per-season count & episode set without clobbering richer multi-season sets
      const existingSetObj = episodeSets[key];
      let existingSetTotal = 0;
      if (existingSetObj && typeof existingSetObj === 'object' && !Array.isArray(existingSetObj)) {
        for (const eps of Object.values(existingSetObj)) {
          if (Array.isArray(eps)) existingSetTotal += eps.length;
        }
      }
      const existingSeasonObj = seasonProgress[key];
      let existingSeasonTotal = 0;
      if (existingSeasonObj && typeof existingSeasonObj === 'object' && !Array.isArray(existingSeasonObj)) {
        for (const count of Object.values(existingSeasonObj)) {
          existingSeasonTotal += Math.max(0, Math.floor(Number(count) || 0));
        }
      }

      const shouldPreserveDetail =
        options.preserveExistingDetailedSets !== false &&
        existingSetTotal === normalized.episode &&
        existingSetTotal > 0;

      if (!shouldPreserveDetail) {
        if (normalized.episode > 0) {
          if (
            existingSeasonTotal === normalized.episode &&
            existingSeasonObj &&
            Object.keys(existingSeasonObj).length > 1
          ) {
            // Keep existing multi-season breakdown when total matches
          } else {
            const targetSeason = Math.max(1, normalized.season || 1);
            const count = normalized.episode;
            seasonProgress[key] = { [String(targetSeason)]: count };
            episodeSets[key] = {
              [String(targetSeason)]: Array.from({ length: count }, (_, idx) => idx + 1),
            };
          }
        } else {
          seasonProgress[key] = { '1': 0 };
          episodeSets[key] = { '1': [] };
        }
      }
    }

    // Mirror status cleanly (prefer explicit status stored in D1 JSON payload)
    const explicitLabel = normalizeWatchlistStatusLabel(rich.status);
    if (explicitLabel) {
      scopedStatuses[id] = watchlistStatusToLibraryStatus(explicitLabel);
      statusesV2[key] = explicitLabel;
      personalStatuses[key] = explicitLabel;
    } else if (normalized.completed) {
      scopedStatuses[id] = 'completed';
      statusesV2[key] = 'Completed';
      personalStatuses[key] = 'Completed';
    } else if (normalized.episode > 0) {
      const existingLibStatus = scopedStatuses[id];
      const existingLabel = normalizeWatchlistStatusLabel(statusesV2[key]);
      if (
        !existingLibStatus ||
        existingLibStatus === 'plan_to_watch' ||
        existingLibStatus === 'completed'
      ) {
        scopedStatuses[id] = 'watching';
      }
      if (!existingLabel || existingLabel === 'Plan to Watch' || existingLabel === 'Completed') {
        statusesV2[key] = 'Watching';
        personalStatuses[key] = 'Watching';
      }
    }
  }

  writeScopedJson(WATCH_PROGRESS_STORAGE_KEY, scopedProgress, userId, store);
  writeScopedJson(LIBRARY_STATUS_STORAGE_KEY, scopedStatuses, userId, store);
  writeJsonRecord('anime_progress', legacyTotals, store);
  writeJsonRecord('anime_season_progress_v2', seasonProgress, store);
  writeJsonRecord('anime_episode_set_v1', episodeSets, store);
  writeJsonRecord('anidub_watchlist_status_v2', statusesV2, store);
  writeJsonRecord('anime_personal_watch_status_v1', personalStatuses, store);

  if (options.emitEvent !== false) {
    dispatchProgressSynced({ source: 'hydrate', count: hydratedCount });
  }

  return hydratedCount;
}

/**
 * Builds a complete, portable JSON backup of the current user's (or guest's)
 * bookmarks, watch progress, per-season episode sets, and statuses.
 */
export function buildWatchProgressBackup(
  userId?: string | null,
  watchlistIdsOverride?: number[],
  storage?: SimpleStorageLike | null
): WatchProgressBackupData {
  const store = resolveDefaultStorage(storage);
  const watchlist = normalizeWatchlistIds(
    watchlistIdsOverride !== undefined ? watchlistIdsOverride : readWatchlistFromStorage(store)
  );

  const progressEntries = readLocalProgressSnapshot(userId, store);
  const progress: Record<string, WatchProgressEntry> = {};
  for (const [id, entry] of Object.entries(progressEntries)) {
    progress[String(id)] = entry;
  }

  const statuses: Record<string, WatchlistStatus> = {};
  const scopedLibStatuses = readLibraryStatusMap(userId, store);
  for (const [id, libStatus] of Object.entries(scopedLibStatuses)) {
    statuses[String(id)] = libraryStatusToWatchlistStatus(libStatus);
  }
  const statusesV2 = readJsonRecord<string>('anidub_watchlist_status_v2', store);
  for (const [id, rawLabel] of Object.entries(statusesV2)) {
    const numId = toPositiveInt(id);
    const label = normalizeWatchlistStatusLabel(rawLabel);
    if (numId && label && !statuses[String(numId)]) {
      statuses[String(numId)] = label;
    }
  }
  const personalStatuses = readJsonRecord<string>('anime_personal_watch_status_v1', store);
  for (const [id, rawLabel] of Object.entries(personalStatuses)) {
    const numId = toPositiveInt(id);
    const label = normalizeWatchlistStatusLabel(rawLabel);
    if (numId && label && !statuses[String(numId)]) {
      statuses[String(numId)] = label;
    }
  }

  const seasonProgressRaw = readJsonRecord<Record<string, number>>('anime_season_progress_v2', store);
  const seasonProgress: Record<string, Record<string, number>> = {};
  for (const [id, sObj] of Object.entries(seasonProgressRaw)) {
    const numId = toPositiveInt(id);
    if (!numId || !sObj || typeof sObj !== 'object' || Array.isArray(sObj)) continue;
    const cleanSeasons: Record<string, number> = {};
    for (const [sKey, count] of Object.entries(sObj)) {
      const sNum = toPositiveInt(sKey);
      const cNum = Math.floor(Number(count) || 0);
      if (sNum && cNum >= 0 && sNum <= 99) {
        cleanSeasons[String(sNum)] = Math.min(cNum, 9999);
      }
    }
    if (Object.keys(cleanSeasons).length > 0) {
      seasonProgress[String(numId)] = cleanSeasons;
    }
  }

  const episodeSetsRaw = readJsonRecord<Record<string, number[]>>('anime_episode_set_v1', store);
  const episodeSets: Record<string, Record<string, number[]>> = {};
  for (const [id, eObj] of Object.entries(episodeSetsRaw)) {
    const numId = toPositiveInt(id);
    if (!numId || !eObj || typeof eObj !== 'object' || Array.isArray(eObj)) continue;
    const cleanSets: Record<string, number[]> = {};
    for (const [sKey, eps] of Object.entries(eObj)) {
      const sNum = toPositiveInt(sKey);
      if (!sNum || sNum > 99 || !Array.isArray(eps)) continue;
      const cleanEps = Array.from(
        new Set(
          eps
            .map((ep) => Math.floor(Number(ep)))
            .filter((ep) => Number.isInteger(ep) && ep > 0 && ep <= 9999)
        )
      ).sort((a, b) => a - b);
      if (cleanEps.length > 0) {
        cleanSets[String(sNum)] = cleanEps;
      }
    }
    if (Object.keys(cleanSets).length > 0) {
      episodeSets[String(numId)] = cleanSets;
    }
  }

  return {
    app: BACKUP_FORMAT_APP,
    version: BACKUP_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    watchlist,
    progress,
    statuses,
    seasonProgress,
    episodeSets,
  };
}

/**
 * Strictly parses and validates an uploaded JSON backup string.
 */
export function parseWatchProgressBackup(rawJson: string): ParseBackupResult {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { ok: false, error: 'Backup file is empty.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON file format.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Backup file must contain a JSON object.' };
  }

  const obj = parsed as Record<string, unknown>;
  const hasRecognizedField =
    Array.isArray(obj.watchlist) ||
    (obj.progress && typeof obj.progress === 'object') ||
    (obj.statuses && typeof obj.statuses === 'object') ||
    (obj.seasonProgress && typeof obj.seasonProgress === 'object') ||
    (obj.episodeSets && typeof obj.episodeSets === 'object');

  if (!hasRecognizedField) {
    return { ok: false, error: 'This JSON file does not contain AniDub India library backup data.' };
  }

  const watchlist = normalizeWatchlistIds(Array.isArray(obj.watchlist) ? obj.watchlist : []);

  const progress: Record<string, WatchProgressEntry> = {};
  if (obj.progress && typeof obj.progress === 'object' && !Array.isArray(obj.progress)) {
    for (const [k, v] of Object.entries(obj.progress as Record<string, unknown>)) {
      const id = toPositiveInt(k);
      if (!id) continue;
      if (typeof v === 'number') {
        const entry = normalizeWatchProgressEntry(id, { animeId: id, season: 1, episode: v });
        if (entry) progress[String(id)] = entry;
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        const entry = normalizeWatchProgressEntry(id, v as Record<string, unknown>);
        if (entry) progress[String(id)] = entry;
      }
    }
  }

  const statuses: Record<string, WatchlistStatus> = {};
  if (obj.statuses && typeof obj.statuses === 'object' && !Array.isArray(obj.statuses)) {
    for (const [k, v] of Object.entries(obj.statuses as Record<string, unknown>)) {
      const id = toPositiveInt(k);
      const label = normalizeWatchlistStatusLabel(v);
      if (id && label) statuses[String(id)] = label;
    }
  }

  const seasonProgress: Record<string, Record<string, number>> = {};
  if (obj.seasonProgress && typeof obj.seasonProgress === 'object' && !Array.isArray(obj.seasonProgress)) {
    for (const [k, sObj] of Object.entries(obj.seasonProgress as Record<string, unknown>)) {
      const id = toPositiveInt(k);
      if (!id || !sObj || typeof sObj !== 'object' || Array.isArray(sObj)) continue;
      const cleanSeasons: Record<string, number> = {};
      for (const [sKey, count] of Object.entries(sObj as Record<string, unknown>)) {
        const sNum = toPositiveInt(sKey);
        const cNum = Math.floor(Number(count) || 0);
        if (sNum && sNum <= 99 && cNum >= 0) {
          cleanSeasons[String(sNum)] = Math.min(cNum, 9999);
        }
      }
      if (Object.keys(cleanSeasons).length > 0) seasonProgress[String(id)] = cleanSeasons;
    }
  }

  const episodeSets: Record<string, Record<string, number[]>> = {};
  if (obj.episodeSets && typeof obj.episodeSets === 'object' && !Array.isArray(obj.episodeSets)) {
    for (const [k, eObj] of Object.entries(obj.episodeSets as Record<string, unknown>)) {
      const id = toPositiveInt(k);
      if (!id || !eObj || typeof eObj !== 'object' || Array.isArray(eObj)) continue;
      const cleanSets: Record<string, number[]> = {};
      for (const [sKey, eps] of Object.entries(eObj as Record<string, unknown>)) {
        const sNum = toPositiveInt(sKey);
        if (!sNum || sNum > 99 || !Array.isArray(eps)) continue;
        const cleanEps = Array.from(
          new Set(
            eps
              .map((ep) => Math.floor(Number(ep)))
              .filter((ep) => Number.isInteger(ep) && ep > 0 && ep <= 9999)
          )
        ).sort((a, b) => a - b);
        if (cleanEps.length > 0) cleanSets[String(sNum)] = cleanEps;
      }
      if (Object.keys(cleanSets).length > 0) episodeSets[String(id)] = cleanSets;
    }
  }

  return {
    ok: true,
    backup: {
      app: BACKUP_FORMAT_APP,
      version: BACKUP_FORMAT_VERSION,
      exportedAt:
        typeof obj.exportedAt === 'string' && obj.exportedAt.trim()
          ? obj.exportedAt.trim()
          : new Date().toISOString(),
      watchlist,
      progress,
      statuses,
      seasonProgress,
      episodeSets,
    },
  };
}

/**
 * Restores a validated JSON backup by merging bookmarks, watch progress,
 * statuses, and multi-season episode sets into local storage without wiping
 * unrelated data. Returns the list of IDs and progress entries to push to D1.
 */
export function restoreWatchProgressBackup(
  backup: WatchProgressBackupData,
  userId?: string | null,
  storage?: SimpleStorageLike | null
): RestoredBackupSummary {
  const store = resolveDefaultStorage(storage);
  const ownerTag = typeof userId === 'string' && userId.trim() ? userId.trim() : 'guest';

  const existingWatchlist = readWatchlistFromStorage(store);
  const mergedWatchlistSet = new Set<number>([...existingWatchlist, ...normalizeWatchlistIds(backup.watchlist)]);
  const watchlistIds = Array.from(mergedWatchlistSet);

  if (store) {
    writeWatchlistToStorage(watchlistIds, ownerTag, store);

    // Restore detailed episode sets & season counts first so hydration keeps multi-season structure
    const existingEpisodeSets = readJsonRecord<Record<string, number[]>>('anime_episode_set_v1', store);
    for (const [id, sets] of Object.entries(backup.episodeSets || {})) {
      const mergedAnimeSets: Record<string, number[]> = { ...(existingEpisodeSets[id] || {}) };
      for (const [sKey, eps] of Object.entries(sets)) {
        const mergedEps = Array.from(
          new Set([...(Array.isArray(mergedAnimeSets[sKey]) ? mergedAnimeSets[sKey] : []), ...eps])
        ).sort((a, b) => a - b);
        mergedAnimeSets[sKey] = mergedEps;
      }
      existingEpisodeSets[id] = mergedAnimeSets;
    }
    writeJsonRecord('anime_episode_set_v1', existingEpisodeSets, store);

    const existingSeasonProgress = readJsonRecord<Record<string, number>>('anime_season_progress_v2', store);
    for (const [id, sCounts] of Object.entries(backup.seasonProgress || {})) {
      const mergedAnimeCounts: Record<string, number> = { ...(existingSeasonProgress[id] || {}) };
      for (const [sKey, count] of Object.entries(sCounts)) {
        const prev = Number(mergedAnimeCounts[sKey]) || 0;
        mergedAnimeCounts[sKey] = Math.max(prev, count);
      }
      existingSeasonProgress[id] = mergedAnimeCounts;
    }
    writeJsonRecord('anime_season_progress_v2', existingSeasonProgress, store);

    // Restore explicit statuses
    const existingLibStatuses = readLibraryStatusMap(userId, store);
    const statusesV2 = readJsonRecord<string>('anidub_watchlist_status_v2', store);
    const personalStatuses = readJsonRecord<string>('anime_personal_watch_status_v1', store);
    for (const [idStr, label] of Object.entries(backup.statuses || {})) {
      const idNum = toPositiveInt(idStr);
      if (!idNum) continue;
      statusesV2[String(idNum)] = label;
      personalStatuses[String(idNum)] = label;
      existingLibStatuses[idNum] = watchlistStatusToLibraryStatus(label);
    }
    writeScopedJson(LIBRARY_STATUS_STORAGE_KEY, existingLibStatuses, userId, store);
    writeJsonRecord('anidub_watchlist_status_v2', statusesV2, store);
    writeJsonRecord('anime_personal_watch_status_v1', personalStatuses, store);

    // Restore progress entries using max/newest merge semantics
    const currentProgress = getAllWatchProgress(store as Storage, userId);
    const backupEntries = Object.values(backup.progress || {});
    const { merged } = mergeGuestAndServerProgress(
      Object.values(currentProgress),
      Object.fromEntries(backupEntries.map((e) => [e.animeId, e])),
      { preferHigherProgress: true }
    );
    hydrateProgressToStorage(merged, userId, store, {
      preserveExistingDetailedSets: true,
      emitEvent: false,
    });
  }

  dispatchProgressSynced({ source: 'json-restore' });
  dispatchWatchlistRestored(watchlistIds);

  const progressToSync = Object.values(backup.progress || {})
    .map((entry) => normalizeWatchProgressEntry(entry.animeId, entry))
    .filter((entry): entry is WatchProgressEntry => entry !== null);

  return {
    watchlistIds,
    progressToSync,
    restoredAnimeCount: normalizeWatchlistIds(backup.watchlist).length,
    restoredProgressCount: progressToSync.length,
  };
}

/**
 * Triggers a client-side JSON file download safely.
 */
export function downloadJsonBackup(filename: string, data: WatchProgressBackupData): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return false;
  try {
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.setAttribute('download', filename);
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

/**
 * Clears ONLY Service Worker Cache Storage entries (and asks active registrations to update).
 * NEVER clears localStorage, sessionStorage, cookies, or user watch progress.
 */
export async function clearServiceWorkerCachesOnly(
  cachesOverride?: Pick<CacheStorage, 'keys' | 'delete'> | null,
  swContainerOverride?: Pick<ServiceWorkerContainer, 'getRegistrations'> | null
): Promise<{ clearedCaches: number; updatedWorkers: number }> {
  let clearedCaches = 0;
  let updatedWorkers = 0;

  const cachesApi =
    cachesOverride !== undefined
      ? cachesOverride
      : typeof window !== 'undefined' && 'caches' in window
        ? window.caches
        : null;

  if (cachesApi && typeof cachesApi.keys === 'function' && typeof cachesApi.delete === 'function') {
    try {
      const names = await cachesApi.keys();
      for (const name of names) {
        const deleted = await cachesApi.delete(name);
        if (deleted) clearedCaches += 1;
      }
    } catch {
      // Ignore cache API errors
    }
  }

  const swApi =
    swContainerOverride !== undefined
      ? swContainerOverride
      : typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? navigator.serviceWorker
        : null;

  if (swApi && typeof swApi.getRegistrations === 'function') {
    try {
      const regs = await swApi.getRegistrations();
      for (const reg of regs) {
        if (reg && typeof reg.update === 'function') {
          await reg.update().catch(() => {});
          updatedWorkers += 1;
        }
      }
    } catch {
      // Ignore SW update errors
    }
  }

  return { clearedCaches, updatedWorkers };
}
