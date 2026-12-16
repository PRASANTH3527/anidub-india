import type { DubLanguage } from '../services/databaseService';
import { normalizeSeasonEntryType } from './animeContentType';
import {
  resolveSeasonTotalWithParts,
  serializeSeasonPartDrafts,
  toSeasonPartDrafts,
  type SeasonPartDraft,
} from './seasonParts';

export type EditableSeasonStatus = 'Completed' | 'Airing' | 'Upcoming';

export const EDITABLE_SEASON_STATUS_OPTIONS: readonly EditableSeasonStatus[] = [
  'Completed',
  'Airing',
  'Upcoming',
] as const;

export interface EditableMixedEntry {
  id: number | string;
  entryType: string;
  seasonNumber: string;
  displayTitle: string;
  releaseYear: string;
  episodes: string;
  status: EditableSeasonStatus;
  languages: DubLanguage[];
  parts: SeasonPartDraft[];
}

function containsUpcomingMarker(value: unknown): boolean {
  return typeof value === 'string' && value.toLowerCase().includes('upcoming');
}

export function normalizeEditableSeasonStatus(
  rawStatus: unknown,
  context?: {
    name?: unknown;
    displayTitle?: unknown;
    title?: unknown;
    label?: unknown;
    episodes?: unknown;
    parentStatus?: unknown;
  }
): EditableSeasonStatus {
  const token = String(rawStatus ?? '').trim().toLowerCase();

  if (
    token.includes('upcoming') ||
    token === 'announced' ||
    token === 'scheduled' ||
    token === 'tba' ||
    token === 'tbd' ||
    containsUpcomingMarker(context?.name) ||
    containsUpcomingMarker(context?.displayTitle) ||
    containsUpcomingMarker(context?.title) ||
    containsUpcomingMarker(context?.label)
  ) {
    return 'Upcoming';
  }

  if (token.includes('airing') || token.includes('ongoing') || token.includes('simulcast')) {
    return 'Airing';
  }

  if (token.includes('complete') || token === 'finished' || token === 'ended' || token === 'released') {
    return 'Completed';
  }

  const parsedEp = Number(context?.episodes);
  if (Number.isFinite(parsedEp) && parsedEp > 0) {
    return 'Completed';
  }

  const parentToken = String(context?.parentStatus ?? '').trim().toLowerCase();
  if (parentToken.includes('upcoming')) return 'Upcoming';
  if (parentToken.includes('airing') || parentToken.includes('ongoing') || parentToken.includes('simulcast')) {
    return 'Airing';
  }

  return 'Completed';
}

export function parseEditableMixedEntries(
  data: any,
  fallbackParentStatus?: unknown
): EditableMixedEntry[] {
  const resolvedParentStatus =
    fallbackParentStatus ?? data?.status ?? data?.airing_status ?? data?.airingStatus ?? '';

  if (!data) {
    return [
      {
        id: Date.now() + 1,
        entryType: 'TV Season',
        seasonNumber: '1',
        displayTitle: '',
        releaseYear: '',
        episodes: '',
        status: normalizeEditableSeasonStatus('', { parentStatus: resolvedParentStatus }),
        languages: [] as DubLanguage[],
        parts: [] as SeasonPartDraft[],
      },
    ];
  }

  const entries = data.mixed_entries || data.mixedEntries;
  let list: any[] = [];
  if (typeof entries === 'string' && entries.trim()) {
    try {
      const parsed = JSON.parse(entries);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  } else if (Array.isArray(entries)) {
    list = entries;
  }

  if (list.length > 0) {
    return list.map((e: any, idx: number) => {
      const rawEp =
        e?.episodes !== undefined && e?.episodes !== null
          ? e.episodes
          : e?.episodeCount !== undefined && e?.episodeCount !== null
            ? e.episodeCount
            : undefined;
      const entryStatus = normalizeEditableSeasonStatus(
        e?.status ?? e?.airing_status ?? e?.airingStatus ?? e?.release_status ?? e?.releaseStatus,
        {
          name: e?.name,
          displayTitle: e?.displayTitle ?? e?.display_title ?? e?.arcName ?? e?.arc_name,
          title: e?.title,
          label: e?.label,
          episodes: rawEp,
          parentStatus: resolvedParentStatus,
        }
      );

      const episodesValue =
        rawEp !== undefined
          ? String(rawEp)
          : entryStatus === 'Upcoming'
            ? ''
            : '12';

      const rawYear =
        e?.releaseYear !== undefined && e?.releaseYear !== null
          ? String(e.releaseYear)
          : e?.release_year !== undefined && e?.release_year !== null
            ? String(e.release_year)
            : e?.year !== undefined && e?.year !== null
              ? String(e.year)
              : '';

      return {
        id: e?.id || `entry-${Date.now()}-${idx}`,
        entryType: normalizeSeasonEntryType(e?.entryType || e?.entry_type || e?.type || 'TV Season'),
        seasonNumber: String(e?.seasonNumber || e?.label || e?.name || e?.number || idx + 1),
        displayTitle: String(e?.displayTitle || e?.display_title || e?.arcName || e?.arc_name || '').trim(),
        releaseYear: rawYear,
        episodes: episodesValue,
        status: entryStatus,
        languages: (Array.isArray(e?.languages)
          ? e.languages.filter(Boolean)
          : typeof e?.languages === 'string'
            ? e.languages
                .split(',')
                .map((s: string) => s.trim())
                .filter(Boolean)
            : []) as DubLanguage[],
        parts: toSeasonPartDrafts(e?.parts),
      };
    });
  }

  const defaultLangs = (Array.isArray(data.languages)
    ? data.languages.filter(Boolean)
    : typeof data.languages === 'string' && data.languages.trim()
      ? data.languages
          .split(',')
          .map((s: string) => s.trim())
          .filter(Boolean)
      : []) as DubLanguage[];

  const rawEp = data.episodes_per_season || data.Episodes || data.episodes || data.episodes_count;

  if (rawEp) {
    const epStr = String(rawEp);
    const episodesArray = epStr
      .split('|')
      .map((ep: string) => ep.trim())
      .filter(Boolean);
    if (episodesArray.length > 0) {
      return episodesArray.map((epCount: string, idx: number) => ({
        id: Date.now() + Math.random() + idx,
        entryType: 'TV Season',
        seasonNumber: String(idx + 1),
        displayTitle: '',
        releaseYear: '',
        episodes: String(epCount),
        status: normalizeEditableSeasonStatus('', {
          episodes: epCount,
          parentStatus: resolvedParentStatus,
        }),
        languages: defaultLangs,
        parts: [] as SeasonPartDraft[],
      }));
    }
  }

  const fallbackSingleEp = rawEp || data.episodes_count ? String(rawEp || data.episodes_count) : '';
  return [
    {
      id: Date.now() + 2,
      entryType: 'TV Season',
      seasonNumber: String(data.release_season || data.season || '1'),
      displayTitle: '',
      releaseYear: '',
      episodes: fallbackSingleEp,
      status: normalizeEditableSeasonStatus('', {
        episodes: fallbackSingleEp,
        parentStatus: resolvedParentStatus,
      }),
      languages: defaultLangs,
      parts: [] as SeasonPartDraft[],
    },
  ];
}

function resolveEntryReleasedEpisodes(entry: {
  status?: unknown;
  episodes?: unknown;
  episodeCount?: unknown;
  parts?: ReadonlyArray<{
    status?: unknown;
    name?: unknown;
    arcName?: unknown;
    episodes?: unknown;
    episodeCount?: unknown;
    episodeRange?: unknown;
  }>;
}): number {
  const statusLower = String(entry.status ?? '').trim().toLowerCase();
  if (statusLower.includes('upcoming')) return 0;

  let releasedFromParts = 0;
  let allFromParts = 0;
  let hasUpcomingParts = false;

  if (Array.isArray(entry.parts) && entry.parts.length > 0) {
    for (const part of entry.parts) {
      if (!part) continue;
      const partStatus = String(part.status ?? '').trim().toLowerCase();
      const partName = String(part.name ?? '').trim().toLowerCase();
      const partArc = String(part.arcName ?? '').trim().toLowerCase();
      const isPartUpcoming =
        partStatus.includes('upcoming') ||
        partStatus === 'announced' ||
        partStatus === 'tba' ||
        partName.includes('upcoming') ||
        partArc.includes('upcoming');
      const rawPartCount = part.episodeCount !== undefined ? part.episodeCount : part.episodes;
      const pNum =
        rawPartCount !== '' && rawPartCount !== null && rawPartCount !== undefined
          ? Number(rawPartCount)
          : NaN;
      let cleanPartEp = Number.isFinite(pNum) && pNum > 0 ? Math.floor(pNum) : 0;
      if (cleanPartEp === 0 && typeof part.episodeRange === 'string' && part.episodeRange.trim()) {
        const rangeMatch = part.episodeRange.trim().match(/(\d+)\s*[-–—]\s*(\d+)/);
        if (rangeMatch) {
          const s = Math.floor(Number(rangeMatch[1]));
          const e = Math.floor(Number(rangeMatch[2]));
          if (Number.isFinite(s) && Number.isFinite(e) && s >= 1 && e >= s) {
            cleanPartEp = e - s + 1;
          }
        }
      }
      allFromParts += cleanPartEp;
      if (isPartUpcoming) {
        hasUpcomingParts = true;
      } else {
        releasedFromParts += cleanPartEp;
      }
    }
  }

  const rawCount = entry.episodeCount !== undefined ? entry.episodeCount : entry.episodes;
  const num =
    rawCount !== '' && rawCount !== null && rawCount !== undefined ? Number(rawCount) : NaN;
  const cleanEntryEp = Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;

  if (releasedFromParts > 0) {
    if (
      cleanEntryEp <= 0 ||
      releasedFromParts > cleanEntryEp ||
      (hasUpcomingParts && cleanEntryEp === allFromParts)
    ) {
      return releasedFromParts;
    }
  }

  if (cleanEntryEp > 0) return cleanEntryEp;
  return releasedFromParts;
}

export function computeTotalReleasedEpisodesFromMixedEntries(
  entries: ReadonlyArray<{
    status?: unknown;
    episodes?: unknown;
    episodeCount?: unknown;
    parts?: ReadonlyArray<{
      status?: unknown;
      name?: unknown;
      arcName?: unknown;
      episodes?: unknown;
      episodeCount?: unknown;
    }>;
  }>
): number {
  if (!Array.isArray(entries) || entries.length === 0) return 0;
  let total = 0;
  for (const entry of entries) {
    if (!entry) continue;
    total += resolveEntryReleasedEpisodes(entry);
  }
  return total;
}

export function computeEpisodesPerSeasonString(
  entries: ReadonlyArray<{
    status?: unknown;
    episodes?: unknown;
    episodeCount?: unknown;
    parts?: ReadonlyArray<{
      status?: unknown;
      name?: unknown;
      arcName?: unknown;
      episodes?: unknown;
      episodeCount?: unknown;
    }>;
  }>
): string {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  return entries.map((entry) => (entry ? resolveEntryReleasedEpisodes(entry) : 0)).join('|');
}

export function serializeEditableMixedEntries(
  entries: ReadonlyArray<EditableMixedEntry>,
  fallbackLanguages: ReadonlyArray<string>
): Record<string, unknown>[] {
  return entries.map((entry) => {
    const normalizedType = normalizeSeasonEntryType(entry.entryType);
    const parsedEntryYear =
      entry.releaseYear &&
      String(entry.releaseYear).trim() !== '' &&
      Number.isFinite(Number(entry.releaseYear))
        ? Math.floor(Number(entry.releaseYear))
        : undefined;
    const normalizedStatus = normalizeEditableSeasonStatus(entry.status, {
      name: entry.displayTitle,
      episodes: entry.episodes,
    });
    const rawEpNum = entry.episodes !== '' && entry.episodes !== null && entry.episodes !== undefined
      ? Number(entry.episodes)
      : 0;
    const parsedEps = Number.isFinite(rawEpNum) && rawEpNum > 0 ? Math.floor(rawEpNum) : 0;
    const cleanParts = serializeSeasonPartDrafts(entry.parts);
    const resolvedEntryEps =
      normalizedStatus === 'Upcoming'
        ? parsedEps
        : cleanParts.length > 0
          ? (resolveSeasonTotalWithParts(parsedEps > 0 ? parsedEps : null, cleanParts) ?? parsedEps)
          : parsedEps;
    const seasonNumStr = String(entry.seasonNumber || '1').trim() || '1';
    const typeLabel = normalizedType === 'TV Season' ? 'Season' : normalizedType;
    const defaultName = /^(season|tv season|side story|ova|movie|ona|special)/i.test(seasonNumStr)
      ? seasonNumStr
      : `${typeLabel} ${seasonNumStr}`;

    return {
      id: entry.id,
      type: normalizedType,
      entryType: normalizedType,
      status: normalizedStatus,
      displayTitle: entry.displayTitle?.trim() || undefined,
      releaseYear: parsedEntryYear,
      year: parsedEntryYear,
      name: entry.displayTitle?.trim() ? entry.displayTitle.trim() : defaultName,
      seasonNumber: seasonNumStr,
      label: seasonNumStr,
      episodes: resolvedEntryEps,
      episodeCount: resolvedEntryEps,
      languages: Array.isArray(entry.languages) ? entry.languages : fallbackLanguages,
      ...(cleanParts.length > 0 ? { parts: cleanParts } : {}),
    };
  });
}
