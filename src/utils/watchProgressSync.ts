/**
 * Shared watch progress serialization (for the production 5-column D1 `watch_progress` schema)
 * and live Cloud Sync status state management for AniDub India.
 *
 * Production D1 `watch_progress` columns:
 *   id (TEXT PRIMARY KEY), user_id (TEXT NOT NULL), anime_id (TEXT NOT NULL),
 *   last_watched_episode (TEXT), updated_at (DATETIME DEFAULT CURRENT_TIMESTAMP),
 *   UNIQUE(user_id, anime_id).
 */

export interface SerializedWatchProgressPayload {
  v: 1;
  season: number;
  episode: number;
  totalEpisodes: number | null;
  completed: boolean;
  status?: string;
  watchedEpisodes?: Record<string, number[]>;
  seasonProgress?: Record<string, number>;
  updatedAt: string;
}

export interface NormalizedWatchProgressRow {
  animeId: number;
  season: number;
  episode: number;
  totalEpisodes: number | null;
  completed: boolean;
  status?: string;
  watchedEpisodes?: Record<string, number[]>;
  seasonProgress?: Record<string, number>;
  updatedAt: string;
}

export interface WatchProgressSerializeInput {
  season?: number | string | null;
  episode?: number | string | null;
  totalEpisodes?: number | string | null;
  total_episodes?: number | string | null;
  completed?: boolean | number | null;
  status?: string | null;
  watchedEpisodes?: Record<string, number[]> | Record<number, number[]> | null;
  watched_episodes?: Record<string, number[]> | Record<number, number[]> | null;
  seasonProgress?: Record<string, number> | Record<number, number> | null;
  season_progress?: Record<string, number> | Record<number, number> | null;
  updatedAt?: string | null;
}

const VALID_STATUS_SET = new Set([
  'Watching',
  'Completed',
  'Plan to Watch',
  'On Hold',
  'Dropped',
  'Rewatching',
]);

function normalizeSeasonEpisodesMap(
  raw: unknown
): Record<string, number[]> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, number[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const sNum = Math.floor(Number(k));
    if (!Number.isInteger(sNum) || sNum < 1 || sNum > 99 || !Array.isArray(v)) continue;
    const clean = Array.from(
      new Set(
        v
          .map((ep) => Math.floor(Number(ep)))
          .filter((ep) => Number.isInteger(ep) && ep > 0 && ep <= 9999)
      )
    ).sort((a, b) => a - b);
    if (clean.length > 0) out[String(sNum)] = clean;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeSeasonProgressMap(
  raw: unknown
): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const sNum = Math.floor(Number(k));
    const count = Math.floor(Number(v));
    if (!Number.isInteger(sNum) || sNum < 1 || sNum > 99) continue;
    if (!Number.isFinite(count) || count < 0) continue;
    out[String(sNum)] = Math.min(count, 9999);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeStatusString(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return VALID_STATUS_SET.has(trimmed) ? trimmed : undefined;
}

function normalizePositiveTotal(raw: unknown): number | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const parsed = Math.floor(Number(raw));
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 9999) : null;
}

/**
 * Serializes full watch progress metadata into a compact JSON string suitable
 * for the `last_watched_episode TEXT` column in production D1.
 */
export function serializeLastWatchedEpisode(input: WatchProgressSerializeInput): string {
  const rawSeason = Math.floor(Number(input.season ?? 1));
  const season = Number.isFinite(rawSeason) && rawSeason >= 1 ? Math.min(rawSeason, 99) : 1;

  const rawEpisode = Math.floor(Number(input.episode ?? 0));
  const episode = Number.isFinite(rawEpisode) && rawEpisode >= 0 ? Math.min(rawEpisode, 9999) : 0;

  const totalEpisodes = normalizePositiveTotal(input.totalEpisodes ?? input.total_episodes);
  const completed = Boolean(input.completed);
  const status = normalizeStatusString(input.status) ?? (completed ? 'Completed' : episode > 0 ? 'Watching' : undefined);
  const watchedEpisodes = normalizeSeasonEpisodesMap(input.watchedEpisodes ?? input.watched_episodes);
  const seasonProgress = normalizeSeasonProgressMap(input.seasonProgress ?? input.season_progress);
  const updatedAt =
    typeof input.updatedAt === 'string' && input.updatedAt.trim()
      ? input.updatedAt.trim()
      : new Date().toISOString();

  const payload: SerializedWatchProgressPayload = {
    v: 1,
    season,
    episode,
    totalEpisodes,
    completed,
    ...(status ? { status } : {}),
    ...(watchedEpisodes ? { watchedEpisodes } : {}),
    ...(seasonProgress ? { seasonProgress } : {}),
    updatedAt,
  };

  return JSON.stringify(payload);
}

/**
 * Parses `watch_progress.last_watched_episode` safely whether stored as JSON
 * or as a legacy plain numeric string (e.g. "5", "12").
 */
export function parseLastWatchedEpisode(
  rawValue: unknown,
  animeIdRaw: number | string,
  fallbackUpdatedAt?: unknown
): NormalizedWatchProgressRow {
  const animeId = Number(animeIdRaw);
  const defaultUpdatedAt =
    typeof fallbackUpdatedAt === 'string' && fallbackUpdatedAt.trim()
      ? fallbackUpdatedAt.trim()
      : new Date().toISOString();

  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    const ep = Math.max(0, Math.min(9999, Math.floor(rawValue)));
    return {
      animeId,
      season: 1,
      episode: ep,
      totalEpisodes: null,
      completed: false,
      status: ep > 0 ? 'Watching' : undefined,
      updatedAt: defaultUpdatedAt,
    };
  }

  const rawText = typeof rawValue === 'string' ? rawValue.trim() : '';
  if (!rawText) {
    return {
      animeId,
      season: 1,
      episode: 0,
      totalEpisodes: null,
      completed: false,
      updatedAt: defaultUpdatedAt,
    };
  }

  // Plain numeric string (e.g. "7")
  if (/^\d+$/.test(rawText)) {
    const ep = Math.max(0, Math.min(9999, Math.floor(Number(rawText))));
    return {
      animeId,
      season: 1,
      episode: ep,
      totalEpisodes: null,
      completed: false,
      status: ep > 0 ? 'Watching' : undefined,
      updatedAt: defaultUpdatedAt,
    };
  }

  // JSON payload
  if (rawText.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const rawSeason = Math.floor(Number(parsed.season ?? 1));
        const season = Number.isFinite(rawSeason) && rawSeason >= 1 ? Math.min(rawSeason, 99) : 1;
        const rawEp = Math.floor(Number(parsed.episode ?? parsed.lastWatchedEpisode ?? parsed.progress ?? 0));
        const episode = Number.isFinite(rawEp) && rawEp >= 0 ? Math.min(rawEp, 9999) : 0;
        const totalEpisodes = normalizePositiveTotal(parsed.totalEpisodes ?? parsed.total_episodes);
        const status = normalizeStatusString(parsed.status);
        const completed =
          typeof parsed.completed === 'boolean'
            ? parsed.completed
            : typeof parsed.completed === 'number'
              ? Boolean(parsed.completed)
              : status === 'Completed';
        const watchedEpisodes = normalizeSeasonEpisodesMap(parsed.watchedEpisodes ?? parsed.watched_episodes);
        const seasonProgress = normalizeSeasonProgressMap(parsed.seasonProgress ?? parsed.season_progress);
        const updatedAt =
          typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim()
            ? parsed.updatedAt.trim()
            : defaultUpdatedAt;

        return {
          animeId,
          season,
          episode,
          totalEpisodes,
          completed,
          ...(status ? { status } : completed ? { status: 'Completed' } : episode > 0 ? { status: 'Watching' } : {}),
          ...(watchedEpisodes ? { watchedEpisodes } : {}),
          ...(seasonProgress ? { seasonProgress } : {}),
          updatedAt,
        };
      }
    } catch {
      // Fallback below
    }
  }

  // Fallback for strings like "Ep 5" or "S1 E5"
  const epMatch = rawText.match(/(?:ep(?:isode)?|e)\s*(\d+)/i);
  const seasonMatch = rawText.match(/(?:s(?:eason)?)\s*(\d+)/i);
  const extractedEp = epMatch ? Math.max(0, Math.min(9999, Number(epMatch[1]))) : 0;
  const extractedSeason = seasonMatch ? Math.max(1, Math.min(99, Number(seasonMatch[1]))) : 1;

  return {
    animeId,
    season: extractedSeason,
    episode: extractedEp,
    totalEpisodes: null,
    completed: false,
    status: extractedEp > 0 ? 'Watching' : undefined,
    updatedAt: defaultUpdatedAt,
  };
}

// ---------------------------------------------------------------------------
// Live Cloud Sync Status Store (for Profile & Settings and Watch Progress tab)
// ---------------------------------------------------------------------------

export const PROGRESS_CLOUD_SYNC_STATUS_EVENT = 'anidub:cloud-sync-status';

export type CloudSyncState = 'idle' | 'syncing' | 'synced' | 'error';

export interface CloudSyncStatus {
  state: CloudSyncState;
  syncedCount: number;
  httpStatus: number | null;
  errorMessage: string | null;
  lastSyncedAt: string | null;
}

const DEFAULT_SYNC_STATUS: CloudSyncStatus = {
  state: 'idle',
  syncedCount: 0,
  httpStatus: null,
  errorMessage: null,
  lastSyncedAt: null,
};

let currentCloudSyncStatus: CloudSyncStatus = { ...DEFAULT_SYNC_STATUS };
const statusListeners = new Set<(status: CloudSyncStatus) => void>();

export function getCloudSyncStatus(): CloudSyncStatus {
  return { ...currentCloudSyncStatus };
}

export function setCloudSyncStatus(next: Partial<CloudSyncStatus>): CloudSyncStatus {
  currentCloudSyncStatus = {
    ...currentCloudSyncStatus,
    ...next,
  };
  const snapshot = getCloudSyncStatus();
  for (const listener of statusListeners) {
    try {
      listener(snapshot);
    } catch {
      // Ignore subscriber errors
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent(PROGRESS_CLOUD_SYNC_STATUS_EVENT, { detail: snapshot })
      );
    } catch {
      // Ignore restricted environments
    }
  }
  return snapshot;
}

export function resetCloudSyncStatus(): CloudSyncStatus {
  return setCloudSyncStatus({ ...DEFAULT_SYNC_STATUS });
}

export function subscribeCloudSyncStatus(
  listener: (status: CloudSyncStatus) => void
): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

function truncateErrorText(raw: string | null | undefined, maxLen = 48): string {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Unknown error';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

/**
 * Formats a concise human-readable Cloud Sync status badge label:
 * - synced  -> "Cloud Synced · <N> anime"
 * - syncing -> "Syncing…"
 * - error   -> "Sync Failed (HTTP <code>: <short error>)"
 * - idle    -> "Cloud Sync Ready"
 */
export function formatCloudSyncBadgeLabel(status: CloudSyncStatus): string {
  if (status.state === 'syncing') {
    return 'Syncing…';
  }
  if (status.state === 'synced') {
    return `Cloud Synced · ${status.syncedCount} anime`;
  }
  if (status.state === 'error') {
    const shortErr = truncateErrorText(status.errorMessage || 'Request failed');
    if (status.httpStatus && status.httpStatus > 0) {
      return `Sync Failed (HTTP ${status.httpStatus}: ${shortErr})`;
    }
    return `Sync Failed (${shortErr})`;
  }
  return 'Cloud Sync Ready';
}
