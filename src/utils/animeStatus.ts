/**
 * Single Canonical Lifecycle Status utility for AniDub India.
 * Reconciles legacy D1 `status` and `airing_status` columns into one
 * authoritative lifecycle value: 'Airing' | 'Completed' | 'Upcoming',
 * and supports IST-based Scheduled Airing Start (`Upcoming` -> `Airing`).
 */

import {
  isPendingSubmission as isPendingModerationSubmission,
  type ModerationRecordLike,
} from './moderationStatus';

export type CanonicalAnimeStatus = 'Airing' | 'Completed' | 'Upcoming';
export type EffectiveStatus = CanonicalAnimeStatus | 'Partial';

export interface AnimeStatusInput extends ModerationRecordLike {
  status?: string | null;
  airing_status?: string | null;
  submissionStatus?: string | null;
  approval_status?: string | null;
  airingStartDate?: string | null;
  airing_start_date?: string | null;
  platforms_data?: unknown;
  streaming_partners?: unknown;
  streamingPartners?: unknown;
  airing_platforms?: unknown;
}

const IST_OFFSET_MS = 330 * 60 * 1000; // Asia/Kolkata fixed UTC+05:30 (no DST)
const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Validates and normalizes an ISO date string (`YYYY-MM-DD`).
 */
export function normalizeIsoDateOnly(raw: unknown): string | null {
  const cleaned = String(raw ?? '').trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleaned);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return cleaned;
}

/**
 * Returns today's calendar date in IST (`Asia/Kolkata`) as `YYYY-MM-DD`.
 * Accepts either a `Date` object or an already-formatted `YYYY-MM-DD` string.
 */
export function getTodayIstIso(nowIST?: Date | string | null): string {
  if (typeof nowIST === 'string') {
    const valid = normalizeIsoDateOnly(nowIST);
    if (valid) return valid;
  }
  const ref = nowIST instanceof Date && Number.isFinite(nowIST.getTime()) ? nowIST : new Date();
  const shifted = new Date(ref.getTime() + IST_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/**
 * Formats an ISO date (`YYYY-MM-DD`) into short Month Day form, e.g. `'2026-12-20'` -> `'Dec 20'`.
 */
export function formatShortMonthDay(isoDate?: string | null): string | null {
  const valid = normalizeIsoDateOnly(isoDate);
  if (!valid) return null;
  const [, monthStr, dayStr] = valid.split('-');
  const monthIdx = Number(monthStr) - 1;
  const day = Number(dayStr);
  const monthLabel = SHORT_MONTH_NAMES[monthIdx];
  if (!monthLabel || !Number.isFinite(day)) return null;
  return `${monthLabel} ${day}`;
}

/**
 * Formats the Upcoming badge text: `'Upcoming • Starts Dec 20'` when start date is known, else `'Upcoming'`.
 */
export function formatUpcomingStartBadge(isoDate?: string | null): string {
  const shortDate = formatShortMonthDay(isoDate);
  return shortDate ? `Upcoming • Starts ${shortDate}` : 'Upcoming';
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
    token.includes('announced') ||
    token === 'scheduled'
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

function classifyPlatformStatusToken(raw?: string | null): EffectiveStatus | null {
  const token = String(raw || '').trim().toLowerCase();
  if (!token || token === 'default' || token === 'inherit') return null;
  if (token === 'partial' || token === 'incomplete') return 'Partial';
  return classifyStatusToken(token);
}

interface RawPlatformStatusEntry {
  rawStatus: EffectiveStatus | null;
  airingStartDate: string | null;
}

function extractRawPlatformEntries(anime?: AnimeStatusInput | null): RawPlatformStatusEntry[] {
  if (!anime || typeof anime !== 'object') return [];
  const results: RawPlatformStatusEntry[] = [];

  const inspectList = (raw: unknown): void => {
    if (!raw) return;
    let parsed: unknown = raw;
    if (typeof parsed === 'string') {
      const trimmed = parsed.trim();
      if (!trimmed || (!trimmed.startsWith('[') && !trimmed.startsWith('{'))) return;
      const lower = trimmed.toLowerCase();
      if (
        !lower.includes('airing') &&
        !lower.includes('ongoing') &&
        !lower.includes('simulcast') &&
        !lower.includes('upcoming') &&
        !lower.includes('announced') &&
        !lower.includes('scheduled') &&
        !lower.includes('airingstartdate') &&
        !lower.includes('airing_start_date')
      ) {
        return;
      }
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return;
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
      const rawStatus = classifyPlatformStatusToken(
        (rec.status ?? rec.airing_status ?? rec.airingStatus ?? rec.platformStatus) as
          | string
          | null
          | undefined
      );
      const airingStartDate = normalizeIsoDateOnly(
        rec.airingStartDate ?? rec.airing_start_date ?? rec.startDate
      );
      results.push({ rawStatus, airingStartDate });
    }
  };

  // Prefer richer full lists first; fall back to compact `airing_platforms` when full lists are absent
  inspectList(anime.platforms_data);
  if (results.length === 0) inspectList(anime.streaming_partners);
  if (results.length === 0) inspectList(anime.streamingPartners);
  if (results.length === 0) inspectList(anime.airing_platforms);

  return results;
}

export function isPendingSubmission(anime?: AnimeStatusInput | null): boolean {
  return isPendingModerationSubmission(anime);
}

/**
 * Resolves the single canonical lifecycle status stored on an anime record
 * (without time-based `airingStartDate` evaluation).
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
 * Extracts the governing `airingStartDate` (`YYYY-MM-DD`) for an anime record or platform entry.
 * - For platform entries or records with a direct `airingStartDate` / `airing_start_date`, returns it immediately.
 * - For anime records without a top-level start date, inspects `platforms_data` / `streaming_partners` / `airing_platforms`:
 *   - When anime raw status is `'Upcoming'`, returns the earliest `airingStartDate` across upcoming/airing/default platforms.
 *   - When anime raw status is `'Airing'`, considers only platforms whose raw status is `'Airing'` or default; if any such
 *     platform has NO `airingStartDate` (already actively airing without a future start date), returns `null` so a separate
 *     scheduled platform cannot demote an already-airing anime.
 */
export function extractEffectiveAiringStartDate(
  item?: (AnimeStatusInput & Record<string, unknown>) | null
): string | null {
  if (!item || typeof item !== 'object') return null;

  const direct = normalizeIsoDateOnly(item.airingStartDate ?? item.airing_start_date);
  if (direct) return direct;

  const rawCanonical = resolveCanonicalAnimeStatus(item);
  if (rawCanonical !== 'Upcoming' && rawCanonical !== 'Airing') {
    return null;
  }

  const platformEntries = extractRawPlatformEntries(item);
  if (platformEntries.length === 0) return null;

  const candidateDates: string[] = [];
  for (const entry of platformEntries) {
    if (rawCanonical === 'Airing') {
      // Ignore platforms explicitly marked Upcoming/Completed/Partial when checking main Airing start date
      if (entry.rawStatus === 'Upcoming' || entry.rawStatus === 'Completed' || entry.rawStatus === 'Partial') {
        continue;
      }
      if (!entry.airingStartDate) {
        // At least one actively airing platform has no future start date -> already airing
        return null;
      }
      candidateDates.push(entry.airingStartDate);
    } else {
      // rawCanonical === 'Upcoming'
      if (entry.rawStatus === 'Completed' || entry.rawStatus === 'Partial') {
        continue;
      }
      if (entry.airingStartDate) {
        candidateDates.push(entry.airingStartDate);
      }
    }
  }

  if (candidateDates.length === 0) return null;
  candidateDates.sort();
  return candidateDates[0];
}

/**
 * Central IST-based effective status resolver for both anime records and `platforms_data` entries.
 *
 * - If raw status is `'Upcoming'` (or `'Airing'`) AND `airingStartDate` (`YYYY-MM-DD`) is set:
 *   - Compare `todayIST` (`YYYY-MM-DD` in `Asia/Kolkata`) with `airingStartDate`:
 *   - If `todayIST < airingStartDate` -> `'Upcoming'`
 *   - If `todayIST >= airingStartDate` -> `'Airing'` (auto-flipped!)
 * - Otherwise returns the normalized raw status (`'Airing' | 'Completed' | 'Upcoming' | 'Partial'`).
 */
export function getEffectiveStatus(
  item?: (AnimeStatusInput & {
    fallbackStatus?: CanonicalAnimeStatus | null;
    platform?: unknown;
    url?: unknown;
  }) | null,
  nowIST?: Date | string | null
): EffectiveStatus {
  if (!item || typeof item !== 'object') return 'Completed';

  const isPlatformEntry =
    !('platforms_data' in item) &&
    !('streaming_partners' in item) &&
    !('streamingPartners' in item) &&
    !('airing_platforms' in item) &&
    ('fallbackStatus' in item ||
      'platform' in item ||
      'url' in item ||
      'directUrl' in item ||
      'broadcastDay' in item ||
      'broadcastTime' in item ||
      'airingStartDate' in item);

  let rawStatus: EffectiveStatus;
  if (isPlatformEntry) {
    const explicit = classifyPlatformStatusToken(item.status ?? item.airing_status);
    rawStatus = explicit ?? item.fallbackStatus ?? 'Completed';
  } else {
    const explicitPartial = classifyPlatformStatusToken(item.status);
    rawStatus =
      explicitPartial === 'Partial' ? 'Partial' : resolveCanonicalAnimeStatus(item);
  }

  if (rawStatus !== 'Upcoming' && rawStatus !== 'Airing') {
    return rawStatus;
  }

  const startDate = isPlatformEntry
    ? normalizeIsoDateOnly(item.airingStartDate ?? item.airing_start_date)
    : extractEffectiveAiringStartDate(item as AnimeStatusInput & Record<string, unknown>);

  if (!startDate) {
    return rawStatus;
  }

  const todayIST = getTodayIstIso(nowIST);
  return todayIST < startDate ? 'Upcoming' : 'Airing';
}

/**
 * Resolves the effective IST status for a single platform entry inside `platforms_data`.
 */
export function getEffectivePlatformStatus(
  entry?: {
    status?: string | null;
    airing_status?: string | null;
    airingStartDate?: string | null;
    airing_start_date?: string | null;
  } | null,
  animeFallbackStatus?: CanonicalAnimeStatus | null,
  nowIST?: Date | string | null
): EffectiveStatus | undefined {
  if (!entry || typeof entry !== 'object') return undefined;
  const explicit = classifyPlatformStatusToken(entry.status ?? entry.airing_status);
  const rawStatus = explicit ?? animeFallbackStatus;
  if (!rawStatus) return undefined;
  if (rawStatus !== 'Upcoming' && rawStatus !== 'Airing') return rawStatus;
  const startDate = normalizeIsoDateOnly(entry.airingStartDate ?? entry.airing_start_date);
  if (!startDate) return rawStatus;
  const todayIST = getTodayIstIso(nowIST);
  return todayIST < startDate ? 'Upcoming' : 'Airing';
}

/**
 * Returns true if any platform entry inside `platforms_data` / `streaming_partners` / `airing_platforms`
 * has an effective IST status of `'Airing'` (including `'Upcoming'` entries whose `airingStartDate <= todayIST`).
 */
export function hasAnyPlatformAiring(
  anime?: AnimeStatusInput | null,
  nowIST?: Date | string | null
): boolean {
  if (!anime || typeof anime !== 'object') return false;
  const entries = extractRawPlatformEntries(anime);
  const todayIST = getTodayIstIso(nowIST);

  for (const entry of entries) {
    if (!entry.rawStatus) continue;
    if (entry.rawStatus === 'Airing') {
      if (!entry.airingStartDate || todayIST >= entry.airingStartDate) {
        return true;
      }
    } else if (entry.rawStatus === 'Upcoming') {
      if (entry.airingStartDate && todayIST >= entry.airingStartDate) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns true if any platform entry inside `platforms_data` / `streaming_partners` / `airing_platforms`
 * has an effective IST status of `'Upcoming'` (either explicit `'Upcoming'` with no/future start date,
 * or `'Airing'` with a future `airingStartDate > todayIST`).
 */
export function hasAnyPlatformUpcoming(
  anime?: AnimeStatusInput | null,
  nowIST?: Date | string | null
): boolean {
  if (!anime || typeof anime !== 'object') return false;
  const entries = extractRawPlatformEntries(anime);
  const todayIST = getTodayIstIso(nowIST);

  for (const entry of entries) {
    if (!entry.rawStatus) continue;
    if (entry.rawStatus === 'Upcoming') {
      if (!entry.airingStartDate || todayIST < entry.airingStartDate) {
        return true;
      }
    } else if (entry.rawStatus === 'Airing') {
      if (entry.airingStartDate && todayIST < entry.airingStartDate) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns true if the anime is a published (non-pending) title whose main effective IST status is Airing.
 */
export function isCanonicalAiring(
  anime?: AnimeStatusInput | null,
  nowIST?: Date | string | null
): boolean {
  if (!anime || isPendingSubmission(anime)) return false;
  return getEffectiveStatus(anime, nowIST) === 'Airing';
}

/**
 * Returns true if the anime should appear in the Airing filter and active Schedule view:
 * either its main effective IST status is `'Airing'` OR at least one platform inside
 * `platforms_data` has an effective IST status of `'Airing'`.
 */
export function isEffectivelyAiring(
  anime?: AnimeStatusInput | null,
  nowIST?: Date | string | null
): boolean {
  if (!anime || isPendingSubmission(anime)) return false;
  return getEffectiveStatus(anime, nowIST) === 'Airing' || hasAnyPlatformAiring(anime, nowIST);
}

/**
 * Returns a shallow copy of the anime record with `status` and `airing_status`
 * reconciled to the effective lifecycle status (preserving pending submissions).
 */
export function normalizeAnimeStatusFields<T extends Record<string, unknown>>(
  anime: T,
  nowIST?: Date | string | null
): T {
  if (!anime || typeof anime !== 'object') return anime;
  if (isPendingSubmission(anime as AnimeStatusInput)) {
    return anime;
  }
  const effective = getEffectiveStatus(anime as AnimeStatusInput, nowIST);
  const canonical: CanonicalAnimeStatus =
    effective === 'Airing' || effective === 'Upcoming' ? effective : 'Completed';
  return {
    ...anime,
    status: canonical,
    airing_status: canonical,
  };
}

/**
 * Filters a catalog array by effective IST status ('Airing', 'Completed', 'Upcoming', or 'All'),
 * automatically transitioning `Upcoming` titles to `Airing` on/after `airingStartDate`.
 */
export function filterCatalogByStatus<T extends AnimeStatusInput>(
  catalog: T[],
  statusFilter?: string | null,
  nowIST?: Date | string | null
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
      const effective = getEffectiveStatus(item, nowIST).toLowerCase();
      return effective === rawFilter;
    });
  }

  if (targetCanonical === 'Airing') {
    return publishedOnly.filter((item) => isEffectivelyAiring(item, nowIST));
  }

  return publishedOnly.filter(
    (item) => getEffectiveStatus(item, nowIST) === targetCanonical
  );
}
