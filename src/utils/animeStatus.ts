/**
 * Single Canonical Lifecycle Status utility for AniDub India.
 * Reconciles legacy D1 `status` and `airing_status` columns into one
 * authoritative lifecycle value: 'Airing' | 'Completed' | 'Upcoming'.
 */

import {
  isPendingSubmission as isPendingModerationSubmission,
  type ModerationRecordLike,
} from './moderationStatus';

export type CanonicalAnimeStatus = 'Airing' | 'Completed' | 'Upcoming';

export interface AnimeStatusInput extends ModerationRecordLike {
  status?: string | null;
  airing_status?: string | null;
  submissionStatus?: string | null;
  approval_status?: string | null;
  platforms_data?: unknown;
  streaming_partners?: unknown;
  streamingPartners?: unknown;
  airing_platforms?: unknown;
}

function classifyStatusToken(raw?: string | null): CanonicalAnimeStatus | null {
  const token = String(raw || '').trim().toLowerCase();
  if (!token || token === 'pending' || token === 'rejected') return null;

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
    token.includes('announced')
  ) {
    return 'Upcoming';
  }

  if (
    token === 'completed' ||
    token === 'finished' ||
    token.includes('complete') ||
    token.includes('finished') ||
    token.includes('ended')
  ) {
    return 'Completed';
  }

  return null;
}

export function isPendingSubmission(anime?: AnimeStatusInput | null): boolean {
  return isPendingModerationSubmission(anime);
}

/**
 * Resolves the single canonical lifecycle status for an anime record.
 * Precedence:
 * 1. Explicit `airing_status` when it indicates 'Airing' or 'Upcoming'
 *    (fixes legacy rows where `status='Completed'` but `airing_status='Airing'`).
 * 2. Explicit `status` when it indicates 'Airing' or 'Upcoming'.
 * 3. Explicit `airing_status` or `status` indicating 'Completed'.
 * 4. Default fallback: 'Completed'.
 */
export function resolveCanonicalAnimeStatus(anime?: AnimeStatusInput | null): CanonicalAnimeStatus {
  if (!anime) return 'Completed';

  const fromAiring = classifyStatusToken(anime.airing_status);
  const fromStatus = classifyStatusToken(anime.status);

  // If D1 `airing_status` explicitly marks the title as Airing or Upcoming, trust it first.
  if (fromAiring === 'Airing' || fromAiring === 'Upcoming') {
    return fromAiring;
  }

  // Otherwise check if `status` explicitly marks Airing or Upcoming (when airing_status is missing/empty).
  if (!fromAiring && (fromStatus === 'Airing' || fromStatus === 'Upcoming')) {
    return fromStatus;
  }

  if (fromAiring) return fromAiring;
  if (fromStatus) return fromStatus;

  return 'Completed';
}

/**
 * Returns true if any platform entry inside `platforms_data` / `streaming_partners` / `airing_platforms`
 * has an explicit platform-specific status of `'Airing'` (or `'Ongoing'` / `'Simulcast'`).
 */
export function hasAnyPlatformAiring(anime?: AnimeStatusInput | null): boolean {
  if (!anime || typeof anime !== 'object') return false;

  const inspectList = (raw: unknown): boolean => {
    if (!raw) return false;
    let parsed: unknown = raw;
    if (typeof parsed === 'string') {
      const trimmed = parsed.trim();
      if (!trimmed || (!trimmed.startsWith('[') && !trimmed.startsWith('{'))) return false;
      // Fast pre-check before JSON.parse on large catalogs
      const lower = trimmed.toLowerCase();
      if (!lower.includes('airing') && !lower.includes('ongoing') && !lower.includes('simulcast')) {
        return false;
      }
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return false;
      }
    }
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? Object.values(parsed as Record<string, unknown>)
        : [];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const token = String(rec.status ?? rec.airing_status ?? rec.airingStatus ?? rec.platformStatus ?? '')
        .trim()
        .toLowerCase();
      if (token === 'airing' || token === 'ongoing' || token === 'simulcast') {
        return true;
      }
    }
    return false;
  };

  return (
    inspectList(anime.airing_platforms) ||
    inspectList(anime.platforms_data) ||
    inspectList(anime.streaming_partners) ||
    inspectList(anime.streamingPartners)
  );
}

/**
 * Returns true if the anime is a published (non-pending) title whose main canonical status is Airing.
 */
export function isCanonicalAiring(anime?: AnimeStatusInput | null): boolean {
  if (!anime || isPendingSubmission(anime)) return false;
  return resolveCanonicalAnimeStatus(anime) === 'Airing';
}

/**
 * Returns true if the anime should appear in the Airing filter and Schedule view:
 * either its main canonical status is 'Airing' OR at least one platform inside
 * `platforms_data` has `status === 'Airing'`.
 */
export function isEffectivelyAiring(anime?: AnimeStatusInput | null): boolean {
  if (!anime || isPendingSubmission(anime)) return false;
  return resolveCanonicalAnimeStatus(anime) === 'Airing' || hasAnyPlatformAiring(anime);
}

/**
 * Returns a shallow copy of the anime record with `status` and `airing_status`
 * reconciled to the single canonical lifecycle status (preserving pending submissions).
 */
export function normalizeAnimeStatusFields<T extends Record<string, unknown>>(anime: T): T {
  if (!anime || typeof anime !== 'object') return anime;
  if (isPendingSubmission(anime as AnimeStatusInput)) {
    return anime;
  }
  const canonical = resolveCanonicalAnimeStatus(anime as AnimeStatusInput);
  return {
    ...anime,
    status: canonical,
    airing_status: canonical,
  };
}

/**
 * Filters a catalog array by canonical status ('Airing', 'Completed', 'Upcoming', or 'All'),
 * reconciling D1 `airing_status` and `status` consistently for UI filters.
 */
export function filterCatalogByStatus<T extends AnimeStatusInput>(
  catalog: T[],
  statusFilter?: string | null
): T[] {
  if (!Array.isArray(catalog) || catalog.length === 0) return [];

  const publishedOnly = catalog.filter((item) => item && !isPendingSubmission(item));
  const rawFilter = String(statusFilter || '').trim().toLowerCase();

  if (!rawFilter || rawFilter === 'all' || rawFilter === 'all status' || rawFilter === 'all statuses') {
    return publishedOnly;
  }

  const targetCanonical = classifyStatusToken(rawFilter);
  if (!targetCanonical) {
    return publishedOnly.filter((item) => {
      const canonical = resolveCanonicalAnimeStatus(item).toLowerCase();
      return canonical === rawFilter;
    });
  }

  if (targetCanonical === 'Airing') {
    return publishedOnly.filter((item) => isEffectivelyAiring(item));
  }

  return publishedOnly.filter(
    (item) => resolveCanonicalAnimeStatus(item) === targetCanonical
  );
}
