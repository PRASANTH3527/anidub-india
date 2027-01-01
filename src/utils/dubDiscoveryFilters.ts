/**
 * Pure client-side discovery filters for Explore (`/`):
 * 1. "Complete Dubs Only" — verifies all released seasons are dubbed (and flags partial dubs clearly).
 * 2. "Watch Together (AND)" — finds anime dubbed in ALL selected Indian languages simultaneously.
 * Zero extra D1 queries — runs strictly on already-cached catalog records.
 */

import { filterIndianDubLanguages, normalizeLanguageName } from './languages';

export const WATCH_TOGETHER_LANGUAGES = [
  'Hindi',
  'Tamil',
  'Telugu',
  'Malayalam',
  'Kannada',
  'Bengali',
] as const;

export type DubCompletenessStatus = 'complete' | 'partial' | 'unknown';

export interface DubCompletenessInfo {
  status: DubCompletenessStatus;
  isComplete: boolean;
  isPartial: boolean;
  dubbedCount: number;
  totalCount: number;
  badgeText: string | null;
}

const LANGUAGE_TO_MATRIX_CODE: Readonly<Record<string, string>> = {
  hindi: 'hi',
  tamil: 'ta',
  telugu: 'te',
  malayalam: 'ml',
  kannada: 'kn',
  bengali: 'bn',
  marathi: 'mr',
  gujarati: 'gu',
  punjabi: 'pa',
};

function matchesLanguageToken(rawCodeOrName: unknown, targetLangLower: string): boolean {
  const val = String(rawCodeOrName || '').trim().toLowerCase();
  if (!val) return false;
  if (val === targetLangLower) return true;
  const code = LANGUAGE_TO_MATRIX_CODE[targetLangLower];
  if (code && val === code) return true;
  const normalized = normalizeLanguageName(val);
  return Boolean(normalized && normalized.toLowerCase() === targetLangLower);
}

/**
 * Extracts normalized Indian dub languages present on a cached catalog record.
 */
export function getNormalizedDubLanguages(anime: Record<string, any> | null | undefined): string[] {
  if (!anime || typeof anime !== 'object') return [];
  const base = filterIndianDubLanguages(anime.languages ?? anime.language ?? anime.dubbedLanguages);
  const seen = new Set(base.map((l) => l.toLowerCase()));
  const result = [...base];

  const matrix = Array.isArray(anime.dub_matrix)
    ? anime.dub_matrix
    : Array.isArray(anime.dubMatrix)
      ? anime.dubMatrix
      : [];
  for (const row of matrix) {
    if (!row || typeof row !== 'object') continue;
    const rawLang = (row as Record<string, unknown>).language_code ?? (row as Record<string, unknown>).language;
    const norm = normalizeLanguageName(String(rawLang || ''));
    if (norm && !seen.has(norm.toLowerCase())) {
      const indianOnly = filterIndianDubLanguages([norm]);
      if (indianOnly.length > 0) {
        seen.add(indianOnly[0].toLowerCase());
        result.push(indianOnly[0]);
      }
    }
  }
  return result;
}

/**
 * Watch Together (AND) matcher: returns true ONLY when the anime has official Indian dubs
 * in ALL selected languages simultaneously (e.g., Hindi + Tamil, or Telugu + Kannada).
 */
export function matchesAllSelectedLanguages(
  anime: Record<string, any> | null | undefined,
  selectedLanguages: readonly string[]
): boolean {
  const cleanSelected = (selectedLanguages || [])
    .map((l) => String(l || '').trim())
    .filter((l) => l && l.toLowerCase() !== 'all');
  if (cleanSelected.length === 0) return true;

  const availableLower = new Set(getNormalizedDubLanguages(anime).map((l) => l.toLowerCase()));
  return cleanSelected.every((lang) => {
    const norm = normalizeLanguageName(lang) || lang;
    return availableLower.has(norm.toLowerCase());
  });
}

/**
 * Determines whether all released seasons/episodes of an anime are dubbed
 * in the target language (or across its primary dubbed matrix when language is 'All').
 */
export function evaluateAnimeDubCompleteness(
  anime: Record<string, any> | null | undefined,
  targetLanguage = 'All'
): DubCompletenessInfo {
  if (!anime || typeof anime !== 'object') {
    return {
      status: 'unknown',
      isComplete: false,
      isPartial: false,
      dubbedCount: 0,
      totalCount: 0,
      badgeText: null,
    };
  }

  const cleanTarget = String(targetLanguage || 'All').trim().toLowerCase();
  const hasLangTarget = Boolean(cleanTarget && cleanTarget !== 'all');

  const matrix = Array.isArray(anime.dub_matrix)
    ? anime.dub_matrix
    : Array.isArray(anime.dubMatrix)
      ? anime.dubMatrix
      : [];

  if (matrix.length > 0) {
    const relevantRows = hasLangTarget
      ? matrix.filter((row: any) =>
          matchesLanguageToken(row?.language_code ?? row?.language, cleanTarget)
        )
      : matrix;

    if (relevantRows.length > 0) {
      let hasPartialRow = false;
      let allComplete = true;
      let dubbedCount = 0;
      let totalCount = 0;

      for (const row of relevantRows as Array<Record<string, unknown>>) {
        const status = String(
          row.availability_status ?? row.dub_status ?? row.status ?? ''
        )
          .trim()
          .toLowerCase();
        const dubbed = Number(row.dubbed_episodes ?? 0);
        const total = Number(row.total_episodes ?? 0);

        if (Number.isFinite(dubbed) && dubbed > 0) dubbedCount += Math.floor(dubbed);
        if (Number.isFinite(total) && total > 0) totalCount += Math.floor(total);

        if (status === 'partial' || status === 'incomplete' || (total > 0 && dubbed > 0 && dubbed < total)) {
          hasPartialRow = true;
          allComplete = false;
        } else if (status === 'upcoming' || status === 'announced' || status === 'unavailable' || status === 'sub_only') {
          allComplete = false;
        } else if (status !== 'complete' && !(total > 0 && dubbed >= total)) {
          allComplete = false;
        }
      }

      if (hasPartialRow) {
        return {
          status: 'partial',
          isComplete: false,
          isPartial: true,
          dubbedCount,
          totalCount,
          badgeText: 'Partial Dub',
        };
      }
      if (allComplete) {
        return {
          status: 'complete',
          isComplete: true,
          isPartial: false,
          dubbedCount,
          totalCount,
          badgeText: 'Full Dub',
        };
      }
    }
  }

  // Fallback: inspect anime-level status & dub_status flags present on cached catalog summaries
  const statusStr = String(anime.status ?? anime.airing_status ?? '').trim().toLowerCase();
  const dubStatusStr = String(anime.dub_status ?? anime.dubStatus ?? '').trim().toLowerCase();
  const totalSeasons = Number(anime.total_seasons ?? anime.totalSeasons ?? 0);
  const dubbedSeasons = Number(anime.dubbed_seasons ?? anime.dubbedSeasons ?? 0);

  if (
    dubStatusStr.includes('partial') ||
    dubStatusStr.includes('incomplete') ||
    (totalSeasons > 0 && dubbedSeasons > 0 && dubbedSeasons < totalSeasons)
  ) {
    return {
      status: 'partial',
      isComplete: false,
      isPartial: true,
      dubbedCount: dubbedSeasons || 0,
      totalCount: totalSeasons || 0,
      badgeText: 'Partial Dub',
    };
  }

  const hasIndianDub = getNormalizedDubLanguages(anime).length > 0;
  if (
    hasIndianDub &&
    (dubStatusStr === 'complete' ||
      statusStr === 'completed' ||
      statusStr === 'finished' ||
      (totalSeasons > 0 && dubbedSeasons >= totalSeasons))
  ) {
    return {
      status: 'complete',
      isComplete: true,
      isPartial: false,
      dubbedCount: dubbedSeasons || 1,
      totalCount: totalSeasons || 1,
      badgeText: 'Full Dub',
    };
  }

  return {
    status: 'unknown',
    isComplete: false,
    isPartial: false,
    dubbedCount: 0,
    totalCount: 0,
    badgeText: null,
  };
}

export interface ClientDiscoveryFilterOptions {
  completeDubsOnly?: boolean;
  targetLanguage?: string;
  watchTogetherLanguages?: readonly string[];
}

/**
 * Applies Complete Dubs Only and Watch Together (AND) client-side filters over a cached catalog array.
 */
export function filterCatalogByDiscoveryToggles<T extends Record<string, any>>(
  items: readonly T[],
  options: ClientDiscoveryFilterOptions
): T[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const completeDubsOnly = Boolean(options.completeDubsOnly);
  const targetLang = options.targetLanguage || 'All';
  const andLangs = (options.watchTogetherLanguages || [])
    .map((l) => String(l || '').trim())
    .filter((l) => l && l.toLowerCase() !== 'all');

  return items.filter((anime) => {
    if (!anime) return false;
    if (andLangs.length > 0 && !matchesAllSelectedLanguages(anime, andLangs)) {
      return false;
    }
    if (completeDubsOnly) {
      const info = evaluateAnimeDubCompleteness(
        anime,
        andLangs.length === 1 ? andLangs[0] : targetLang
      );
      if (!info.isComplete) return false;
    }
    return true;
  });
}
