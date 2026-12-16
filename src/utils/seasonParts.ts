import { isExcludedLanguage, normalizeLanguageName } from './languages';

export type SeasonPartStatus = 'Completed' | 'Airing' | 'Upcoming';

export const SEASON_PART_STATUS_OPTIONS: readonly SeasonPartStatus[] = [
  'Completed',
  'Airing',
  'Upcoming',
] as const;

export interface SeasonPartItem {
  id: string;
  partNumber: number;
  name: string;
  arcName: string;
  episodeRange: string;
  episodes: number | null;
  platform: string;
  platforms?: string[];
  languages: string[];
  status?: SeasonPartStatus;
  year?: number | null;
}

export interface SeasonPartDraft {
  id: string;
  partNumber: number;
  name: string;
  arcName: string;
  episodeRange: string;
  episodes: string;
  platform: string;
  languages: string[];
  status: SeasonPartStatus;
  year: string;
}

function parsePartNumber(val: unknown, fallback: number): number {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

function parsePartEpisodes(val: unknown, allowZero = false): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n === 0) return allowZero ? 0 : null;
  return Math.floor(n);
}

function parsePartYear(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 1900 || n > 2100) return null;
  return Math.floor(n);
}

export function normalizeSeasonPartStatus(
  rawStatus: unknown,
  context?: {
    name?: unknown;
    arcName?: unknown;
    episodes?: unknown;
  }
): SeasonPartStatus {
  const token = String(rawStatus ?? '').trim().toLowerCase();
  const nameHasUpcoming =
    typeof context?.name === 'string' && context.name.toLowerCase().includes('upcoming');
  const arcHasUpcoming =
    typeof context?.arcName === 'string' && context.arcName.toLowerCase().includes('upcoming');

  if (
    token.includes('upcoming') ||
    token === 'announced' ||
    token === 'scheduled' ||
    token === 'tba' ||
    token === 'tbd' ||
    nameHasUpcoming ||
    arcHasUpcoming
  ) {
    return 'Upcoming';
  }

  if (token.includes('airing') || token.includes('ongoing') || token.includes('simulcast')) {
    return 'Airing';
  }

  if (
    token.includes('complete') ||
    token === 'finished' ||
    token === 'ended' ||
    token === 'released'
  ) {
    return 'Completed';
  }

  const parsedEp = Number(context?.episodes);
  if (Number.isFinite(parsedEp) && parsedEp > 0) {
    return 'Completed';
  }

  return 'Completed';
}

export function isUpcomingSeasonPart(
  part: Pick<SeasonPartItem, 'status' | 'name' | 'arcName'> | null | undefined
): boolean {
  if (!part) return false;
  if (part.status === 'Upcoming') return true;
  if (part.status === 'Completed' || part.status === 'Airing') return false;
  return normalizeSeasonPartStatus(part.status, {
    name: part.name,
    arcName: part.arcName,
  }) === 'Upcoming';
}

export function stripUpcomingPartMarker(rawLabel: string): string {
  return String(rawLabel || '')
    .replace(/\s*[\(\[]\s*upcoming\s*[\)\]]\s*/gi, ' ')
    .replace(/\s*[-–—:|•]\s*upcoming\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePartLanguages(raw: unknown): string[] {
  if (!raw) return [];
  const tokens: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        tokens.push(...item.split(/[,/|•+]+/));
      }
    }
  } else if (typeof raw === 'string') {
    tokens.push(...raw.split(/[,/|•+]+/));
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const normalized = normalizeLanguageName(trimmed) || trimmed;
    if (!normalized || isExcludedLanguage(normalized)) continue;
    const key = normalized.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(normalized);
    }
  }
  return unique;
}

export function normalizePartPlatforms(raw: unknown): string[] {
  if (!raw) return [];
  const tokens: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        tokens.push(...item.split(/[,|]+/));
      }
    }
  } else if (typeof raw === 'string') {
    tokens.push(...raw.split(/[,|]+/));
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(trimmed);
    }
  }
  return unique;
}

export function formatEpisodeRangeDisplay(rawRange: string | null | undefined): string {
  const clean = String(rawRange || '').trim();
  if (!clean) return '';
  if (/^eps?\.?\s+/i.test(clean)) {
    return clean.replace(/^eps?\.?\s+/i, 'Ep ');
  }
  if (/^\d+\s*[-–—]\s*\d+$/.test(clean) || /^\d+\+?$/.test(clean)) {
    return `Ep ${clean.replace(/\s*[-–—]\s*/g, '-')}`;
  }
  return clean;
}

export function parseSeasonPartEpisodeRange(
  rawRange: string | null | undefined,
  fallbackCount?: number | null
): { start: number; end: number; count: number } | null {
  const clean = String(rawRange || '').trim();
  const match = clean.match(/(\d+)\s*[-–—]\s*(\d+)/);
  if (match) {
    const start = Math.floor(Number(match[1]));
    const end = Math.floor(Number(match[2]));
    if (Number.isFinite(start) && Number.isFinite(end) && start >= 1 && end >= start) {
      return { start, end, count: end - start + 1 };
    }
  }
  if (typeof fallbackCount === 'number' && Number.isFinite(fallbackCount) && fallbackCount > 0) {
    const count = Math.floor(fallbackCount);
    return { start: 1, end: count, count };
  }
  return null;
}

export function normalizeSeasonParts(rawParts: unknown): SeasonPartItem[] {
  let list: unknown = rawParts;
  if (typeof rawParts === 'string' && rawParts.trim().startsWith('[')) {
    try {
      list = JSON.parse(rawParts);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list) || list.length === 0) {
    return [];
  }

  const out: SeasonPartItem[] = [];
  const usedIds = new Set<string>();

  list.forEach((raw, idx) => {
    if (!raw || typeof raw !== 'object') return;
    const obj = raw as Record<string, unknown>;
    const partNumber = parsePartNumber(obj.partNumber ?? obj.part_number, idx + 1);
    const name = String(obj.name ?? obj.partName ?? obj.part_name ?? '').trim();
    const arcName = String(obj.arcName ?? obj.arc_name ?? '').trim();
    const episodeRange = String(obj.episodeRange ?? obj.episode_range ?? '').trim();
    const rawEpVal = obj.episodes ?? obj.episodeCount ?? obj.episode_count;
    const status = normalizeSeasonPartStatus(
      obj.status ?? obj.airing_status ?? obj.airingStatus ?? obj.release_status ?? obj.releaseStatus,
      { name, arcName, episodes: rawEpVal }
    );
    const episodes = parsePartEpisodes(rawEpVal, status === 'Upcoming');
    const year = parsePartYear(obj.year ?? obj.releaseYear ?? obj.release_year);
    const parsedPlatforms = normalizePartPlatforms(
      obj.platforms ?? obj.platform ?? obj.platformName ?? obj.platform_name
    );
    const platform = parsedPlatforms.join(', ');
    const languages = normalizePartLanguages(obj.languages);

    const hasMeaningfulData = Boolean(
      name ||
        arcName ||
        episodeRange ||
        episodes !== null ||
        year !== null ||
        status === 'Upcoming' ||
        platform ||
        languages.length > 0
    );
    if (!hasMeaningfulData) return;

    const rawId = String(obj.id ?? '').trim();
    let id = rawId || `part-${partNumber}`;
    if (usedIds.has(id)) {
      id = `${id}-${idx + 1}`;
    }
    usedIds.add(id);

    out.push({
      id,
      partNumber,
      name: name || `Part ${partNumber}`,
      arcName,
      episodeRange,
      episodes,
      platform,
      ...(parsedPlatforms.length > 0 ? { platforms: parsedPlatforms } : {}),
      languages,
      status,
      ...(year !== null ? { year } : {}),
    });
  });

  return out;
}

export function formatSeasonPartPillLabel(part: SeasonPartItem, index = 0): string {
  const isUpcoming = isUpcomingSeasonPart(part);
  const rawBaseName = part.name.trim() || `Part ${part.partNumber || index + 1}`;
  const baseName = isUpcoming
    ? stripUpcomingPartMarker(rawBaseName) || `Part ${part.partNumber || index + 1}`
    : rawBaseName;
  const rawArc = part.arcName.trim();
  const cleanArc = isUpcoming ? stripUpcomingPartMarker(rawArc) : rawArc;
  const formattedRange = formatEpisodeRangeDisplay(part.episodeRange);

  let titlePart = baseName;
  if (cleanArc) {
    if (baseName.toLowerCase().includes(cleanArc.toLowerCase())) {
      titlePart = baseName;
    } else {
      titlePart = `${baseName}: ${cleanArc}`;
    }
  }

  if (formattedRange) {
    return `${titlePart} (${formattedRange})`;
  }
  return titlePart;
}

export function formatSeasonPartSummarySegments(part: SeasonPartItem): string[] {
  const segments: string[] = [];
  const isUpcoming = isUpcomingSeasonPart(part);
  const rawTitle = part.arcName.trim() || part.name.trim();
  const primaryTitle = isUpcoming ? stripUpcomingPartMarker(rawTitle) || rawTitle : rawTitle;
  if (primaryTitle) {
    segments.push(primaryTitle);
  }

  if (typeof part.year === 'number' && Number.isFinite(part.year) && part.year > 0) {
    segments.push(String(Math.floor(part.year)));
  }

  const formattedRange = formatEpisodeRangeDisplay(part.episodeRange);
  const epsCount =
    typeof part.episodes === 'number' && Number.isFinite(part.episodes) && part.episodes > 0
      ? Math.floor(part.episodes)
      : null;

  if (isUpcoming) {
    if (formattedRange && epsCount !== null) {
      segments.push(`${formattedRange} (${epsCount} ${epsCount === 1 ? 'ep' : 'eps'} • Upcoming)`);
    } else if (formattedRange) {
      segments.push(`${formattedRange} • Upcoming`);
    } else if (epsCount !== null) {
      segments.push(`${epsCount} ${epsCount === 1 ? 'ep' : 'eps'} • Upcoming`);
    } else {
      segments.push('Upcoming • Episodes TBA');
    }
  } else if (formattedRange && epsCount !== null) {
    segments.push(`${formattedRange} (${epsCount} ${epsCount === 1 ? 'ep' : 'eps'})`);
  } else if (formattedRange) {
    segments.push(formattedRange);
  } else if (epsCount !== null) {
    segments.push(`${epsCount} ${epsCount === 1 ? 'ep' : 'eps'}`);
  }

  const cleanPlatform = part.platform.trim();
  if (cleanPlatform) {
    segments.push(cleanPlatform);
  } else if (isUpcoming) {
    segments.push('OTT TBA');
  }

  return segments;
}

export function formatSeasonPartSummaryText(part: SeasonPartItem): string {
  return formatSeasonPartSummarySegments(part).join(' • ');
}

export interface PartLanguageCardMetadata {
  platformText: string | null;
  noteText: string;
  badgeText: string;
  badgeTone: 'complete' | 'ongoing' | 'upcoming';
}

export function formatSeasonPartCardNote(part: SeasonPartItem): string {
  return formatSeasonPartPillLabel(part);
}

export function formatSeasonPartBadgeText(part: SeasonPartItem): string {
  const partLabel = part.name.trim() || `Part ${part.partNumber}`;
  const epsCount =
    typeof part.episodes === 'number' && Number.isFinite(part.episodes) && part.episodes > 0
      ? Math.floor(part.episodes)
      : null;
  if (isUpcomingSeasonPart(part)) {
    return 'Upcoming • Dub TBA';
  }
  if (part.status === 'Airing') {
    return epsCount !== null ? `${epsCount} eps · Airing • ${partLabel}` : `Airing • ${partLabel}`;
  }
  if (epsCount !== null) {
    return `${epsCount}/${epsCount} eps • ${partLabel}`;
  }
  return partLabel;
}

export function resolvePartLanguageCardMetadata(
  part: SeasonPartItem
): PartLanguageCardMetadata {
  if (isUpcomingSeasonPart(part)) {
    const yearNote =
      typeof part.year === 'number' && part.year > 0
        ? `Announced • Expected ${Math.floor(part.year)}`
        : 'Announced • Release TBA';
    return {
      platformText: part.platform.trim() || 'OTT TBA',
      noteText: yearNote,
      badgeText: 'Upcoming • Dub TBA',
      badgeTone: 'upcoming',
    };
  }
  if (part.status === 'Airing') {
    return {
      platformText: part.platform.trim() || null,
      noteText: formatSeasonPartCardNote(part),
      badgeText: formatSeasonPartBadgeText(part),
      badgeTone: 'ongoing',
    };
  }
  return {
    platformText: part.platform.trim() || null,
    noteText: formatSeasonPartCardNote(part),
    badgeText: formatSeasonPartBadgeText(part),
    badgeTone: 'complete',
  };
}

export interface ResolvedSeasonPartEpisodeRange {
  start: number;
  end: number;
  count: number;
  isAutoAssigned: boolean;
}

function getReleasedPartEpisodeCount(
  part: Pick<SeasonPartItem, 'episodes' | 'episodeRange'> | null | undefined
): number | null {
  if (!part) return null;
  if (typeof part.episodes === 'number' && Number.isFinite(part.episodes) && part.episodes > 0) {
    return Math.floor(part.episodes);
  }
  const parsed = parseSeasonPartEpisodeRange(part.episodeRange, null);
  return parsed && parsed.count > 0 ? parsed.count : null;
}

/**
 * Resolves sequential episode ranges (`start..end`) across a season's parts.
 * - Explicit `episodeRange` values (e.g. One Piece `1-61`, `892-1085`, or `14-25`) are preserved verbatim.
 * - Released parts without an explicit `episodeRange` receive sequential numbers following prior released parts
 *   (e.g. Part 1 = 12 eps -> `1-12`, Part 2 = 12 eps -> `13-24`, Part 3 = 12 eps -> `25-36`).
 * - Upcoming parts are skipped during auto-numbering so they never shift released part episode numbers.
 */
export function resolveSeasonPartEpisodeRange(
  parts: ReadonlyArray<SeasonPartItem> | null | undefined,
  targetPartId: string
): ResolvedSeasonPartEpisodeRange | null {
  if (!Array.isArray(parts) || parts.length === 0 || !targetPartId) return null;

  let nextAutoStart = 1;

  for (const part of parts) {
    if (!part) continue;
    const isTarget = part.id === targetPartId;

    if (isUpcomingSeasonPart(part)) {
      if (isTarget) {
        if (isWatchProgressPartDisabled(part)) return null;
        const upcomingRange = parseSeasonPartEpisodeRange(part.episodeRange, part.episodes);
        return upcomingRange ? { ...upcomingRange, isAutoAssigned: false } : null;
      }
      continue;
    }

    const explicitRange = parseSeasonPartEpisodeRange(part.episodeRange, null);
    if (explicitRange) {
      const explicitEpsCount =
        typeof part.episodes === 'number' && Number.isFinite(part.episodes) && part.episodes > 0
          ? Math.floor(part.episodes)
          : null;
      const effectiveEnd =
        explicitEpsCount !== null && explicitEpsCount !== explicitRange.count
          ? explicitRange.start + explicitEpsCount - 1
          : explicitRange.end;
      nextAutoStart = Math.max(nextAutoStart, effectiveEnd + 1);
      if (isTarget) {
        return {
          start: explicitRange.start,
          end: effectiveEnd,
          count: effectiveEnd - explicitRange.start + 1,
          isAutoAssigned: false,
        };
      }
      continue;
    }

    const count = getReleasedPartEpisodeCount(part);
    if (count !== null && count > 0) {
      const start = nextAutoStart;
      const end = start + count - 1;
      nextAutoStart = end + 1;
      if (isTarget) {
        return { start, end, count, isAutoAssigned: true };
      }
      continue;
    }

    if (isTarget) {
      return null;
    }
  }

  return null;
}

export function computeReleasedEpisodesFromSeasonParts(
  parts: ReadonlyArray<SeasonPartItem> | null | undefined
): number | null {
  if (!Array.isArray(parts) || parts.length === 0) return null;
  let total = 0;
  let hasReleased = false;
  for (const part of parts) {
    if (!part || isUpcomingSeasonPart(part)) continue;
    const partCount = getReleasedPartEpisodeCount(part);
    if (partCount !== null && partCount > 0) {
      total += partCount;
      hasReleased = true;
    }
  }
  return hasReleased ? total : null;
}

/**
 * Resolves a season's released episode total when nested `parts` exist:
 * - Sums all released (non-Upcoming) parts.
 * - Uses the released-parts sum whenever it exceeds a stale parent `explicitTotal` (e.g., `12` -> `24`),
 *   when `explicitTotal` is missing/0, or when `explicitTotal` mistakenly includes an `Upcoming` part's count.
 * - Preserves `explicitTotal` when `!hasUpcomingParts` and `explicitTotal > releasedFromParts` (e.g. One Piece 1180).
 */
export function resolveSeasonTotalWithParts(
  explicitTotal: number | null | undefined,
  parts: ReadonlyArray<SeasonPartItem> | null | undefined
): number | null {
  const cleanExplicit =
    typeof explicitTotal === 'number' && Number.isFinite(explicitTotal) && explicitTotal > 0
      ? Math.floor(explicitTotal)
      : null;
  if (!Array.isArray(parts) || parts.length === 0) {
    return cleanExplicit;
  }

  const releasedFromParts = computeReleasedEpisodesFromSeasonParts(parts);
  const hasUpcomingParts = parts.some((p) => isUpcomingSeasonPart(p));
  const allPartsSum = parts.reduce((acc, p) => acc + (getReleasedPartEpisodeCount(p) ?? 0), 0);

  if (releasedFromParts !== null && releasedFromParts > 0) {
    if (cleanExplicit === null) {
      return releasedFromParts;
    }
    if (releasedFromParts > cleanExplicit) {
      return releasedFromParts;
    }
    if (hasUpcomingParts && cleanExplicit === allPartsSum) {
      return releasedFromParts;
    }
  }

  return cleanExplicit;
}

export function isWatchProgressPartDisabled(
  part: Pick<SeasonPartItem, 'status' | 'name' | 'arcName' | 'episodes'> | null | undefined
): boolean {
  if (!part) return false;
  return isUpcomingSeasonPart(part) && (!part.episodes || part.episodes <= 0);
}

export function filterLanguageRowsBySeasonPart<T extends { language: string }>(
  rows: T[],
  selectedPart: SeasonPartItem | null
): T[] {
  if (!selectedPart) return rows;
  const partLangKeys = new Set(
    selectedPart.languages
      .map((l) => (normalizeLanguageName(l) || l).trim().toLowerCase())
      .filter(Boolean)
  );
  if (partLangKeys.size === 0) return rows;

  return rows.filter((row) => {
    const key = (normalizeLanguageName(row.language) || row.language).trim().toLowerCase();
    return partLangKeys.has(key);
  });
}

export function createEmptySeasonPartDraft(
  nextPartNumber: number,
  defaultLanguages: string[] = []
): SeasonPartDraft {
  return {
    id: `part-${nextPartNumber}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    partNumber: nextPartNumber,
    name: `Part ${nextPartNumber}`,
    arcName: '',
    episodeRange: '',
    episodes: '',
    platform: '',
    languages: normalizePartLanguages(defaultLanguages),
    status: 'Completed',
    year: '',
  };
}

export function toSeasonPartDrafts(rawParts: unknown): SeasonPartDraft[] {
  return normalizeSeasonParts(rawParts).map((part) => ({
    id: part.id,
    partNumber: part.partNumber,
    name: part.name,
    arcName: part.arcName,
    episodeRange: part.episodeRange,
    episodes: part.episodes !== null ? String(part.episodes) : '',
    platform: part.platform,
    languages: [...part.languages],
    status: part.status ?? 'Completed',
    year: part.year ? String(part.year) : '',
  }));
}

export function serializeSeasonPartDrafts(drafts: SeasonPartDraft[] | undefined): SeasonPartItem[] {
  if (!Array.isArray(drafts) || drafts.length === 0) return [];
  const serialized: SeasonPartItem[] = [];
  const usedIds = new Set<string>();

  drafts.forEach((draft, idx) => {
    const partNumber = parsePartNumber(draft.partNumber, idx + 1);
    const name = String(draft.name || '').trim();
    const arcName = String(draft.arcName || '').trim();
    const episodeRange = String(draft.episodeRange || '').trim();
    const status = normalizeSeasonPartStatus(draft.status, {
      name,
      arcName,
      episodes: draft.episodes,
    });
    const parsedYear = parsePartYear(draft.year);
    const parsedRawEpisodes = parsePartEpisodes(draft.episodes, status === 'Upcoming');
    const episodes = status === 'Upcoming' ? (parsedRawEpisodes ?? 0) : parsedRawEpisodes;
    const parsedPlatforms = normalizePartPlatforms(draft.platform);
    const platform = parsedPlatforms.join(', ');
    const languages = normalizePartLanguages(draft.languages);

    const hasMeaningfulContent = Boolean(
      arcName ||
        episodeRange ||
        episodes !== null ||
        parsedYear !== null ||
        status === 'Upcoming' ||
        platform ||
        languages.length > 0 ||
        name
    );
    if (!hasMeaningfulContent) return;

    let id = String(draft.id || '').trim() || `part-${partNumber}`;
    if (usedIds.has(id)) {
      id = `${id}-${idx + 1}`;
    }
    usedIds.add(id);

    serialized.push({
      id,
      partNumber: serialized.length + 1,
      name: name || `Part ${serialized.length + 1}`,
      arcName,
      episodeRange,
      episodes,
      platform,
      platforms: parsedPlatforms,
      languages,
      status,
      ...(parsedYear !== null ? { year: parsedYear, releaseYear: parsedYear } : {}),
    });
  });

  return serialized;
}
