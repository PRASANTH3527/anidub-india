/**
 * Pure lazy helper for the Desktop Explore Card 350ms hover Quick-Peek popover.
 * Computes exact Hero Dub Coverage (e.g. HI: S1–S2 · TA: S1), Uncut OTT / TV Edit badge,
 * and direct OTT tags strictly from cached catalog data (zero D1/API requests).
 */

import { isFreeLegalStreaming, normalizeCanonicalOttList } from './ottHub';
import { summarizeAnimeDubCutTrust, type DubCutBadgeMeta } from './dubCutTrust';
import { filterIndianDubLanguages, normalizeLanguageName } from './languages';

const SHORT_CODE_MAP: Readonly<Record<string, string>> = {
  hindi: 'HI',
  hi: 'HI',
  tamil: 'TA',
  ta: 'TA',
  telugu: 'TE',
  te: 'TE',
  malayalam: 'ML',
  ml: 'ML',
  kannada: 'KN',
  kn: 'KN',
  bengali: 'BN',
  bn: 'BN',
  marathi: 'MR',
  mr: 'MR',
  gujarati: 'GU',
  gu: 'GU',
  punjabi: 'PA',
  pa: 'PA',
};

const CANONICAL_ORDER: Readonly<Record<string, number>> = {
  HI: 1,
  TA: 2,
  TE: 3,
  ML: 4,
  KN: 5,
  BN: 6,
  MR: 7,
  GU: 8,
  PA: 9,
};

function formatSeasonRangeCompact(seasons: number[]): string {
  if (seasons.length === 0) return '';
  const sorted = Array.from(new Set(seasons)).sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];

  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push(start === end ? `S${start}` : `S${start}–S${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  ranges.push(start === end ? `S${start}` : `S${start}–S${end}`);
  return ranges.join(', ');
}

export interface QuickPeekCoverageItem {
  code: string;
  label: string;
}

export interface QuickPeekPlatformTag {
  name: string;
  isFree: boolean;
}

export interface CardQuickPeekData {
  title: string;
  yearLabel: string | null;
  ratingLabel: string | null;
  episodesLabel: string | null;
  coverageSummary: QuickPeekCoverageItem[];
  coverageLine: string;
  dubCutBadge: DubCutBadgeMeta | null;
  platforms: QuickPeekPlatformTag[];
}

export function buildCardQuickPeekData(anime: Record<string, any> | null | undefined): CardQuickPeekData {
  if (!anime || typeof anime !== 'object') {
    return {
      title: '',
      yearLabel: null,
      ratingLabel: null,
      episodesLabel: null,
      coverageSummary: [],
      coverageLine: '',
      dubCutBadge: null,
      platforms: [],
    };
  }

  const title = String(anime.title || '').trim();
  const isMovie = String(anime.type || '').toLowerCase().includes('movie');
  const yearNum = Number(anime.year ?? anime.releaseYear ?? anime.release_year ?? 0);
  const yearLabel = Number.isFinite(yearNum) && yearNum > 1950 ? String(Math.floor(yearNum)) : null;

  const ratingNum = Number(anime.rating ?? 0);
  const ratingLabel = Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum.toFixed(1) : null;

  const epsNum = Number(anime.episodes_count ?? anime.episodesCount ?? anime.episodes ?? 0);
  const episodesLabel = isMovie
    ? 'Movie'
    : Number.isFinite(epsNum) && epsNum > 0
      ? `${Math.floor(epsNum)} ep`
      : null;

  // Build compact Hero-style Dub Coverage (e.g. HI: S1–S2 · TA: S1)
  const seasonsByCode = new Map<string, number[]>();
  const dubbedByCode = new Map<string, { dubbed: number; total: number; status: string }>();

  const matrix = Array.isArray(anime.dub_matrix)
    ? anime.dub_matrix
    : Array.isArray(anime.dubMatrix)
      ? anime.dubMatrix
      : [];

  for (const row of matrix) {
    if (!row || typeof row !== 'object') continue;
    const rawLang = String(row.language_code ?? row.language ?? '').trim().toLowerCase();
    const norm = normalizeLanguageName(rawLang);
    const code = SHORT_CODE_MAP[rawLang] || (norm ? SHORT_CODE_MAP[norm.toLowerCase()] : '');
    if (!code) continue;

    const status = String(row.availability_status ?? '').trim().toLowerCase();
    if (status === 'unavailable') continue;

    const seasonNum = Math.floor(Number(row.season_number) || 1);
    const list = seasonsByCode.get(code) || [];
    list.push(seasonNum);
    seasonsByCode.set(code, list);

    const prev = dubbedByCode.get(code) || { dubbed: 0, total: 0, status };
    prev.dubbed += Math.max(0, Math.floor(Number(row.dubbed_episodes) || 0));
    prev.total += Math.max(0, Math.floor(Number(row.total_episodes) || 0));
    if (status === 'partial' || status === 'ongoing') prev.status = status;
    dubbedByCode.set(code, prev);
  }

  // Fallback to anime.languages + mixed_entries season count if no matrix rows exist
  const baseLangs = filterIndianDubLanguages(anime.languages ?? anime.language ?? []);
  let inferredSeasonCount = 1;
  if (Array.isArray(anime.mixed_entries) && anime.mixed_entries.length > 0) {
    inferredSeasonCount = anime.mixed_entries.length;
  } else if (typeof anime.mixed_entries === 'string' && anime.mixed_entries.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(anime.mixed_entries);
      if (Array.isArray(parsed) && parsed.length > 0) inferredSeasonCount = parsed.length;
    } catch {
      // ignore malformed JSON
    }
  }

  const allCodes = new Set<string>(seasonsByCode.keys());
  for (const lang of baseLangs) {
    const code = SHORT_CODE_MAP[lang.toLowerCase()];
    if (code) allCodes.add(code);
  }

  const coverageSummary: QuickPeekCoverageItem[] = Array.from(allCodes)
    .sort((a, b) => (CANONICAL_ORDER[a] ?? 99) - (CANONICAL_ORDER[b] ?? 99))
    .map((code) => {
      if (isMovie) {
        return { code, label: `${code}: Movie` };
      }
      const seasons = seasonsByCode.get(code);
      const epInfo = dubbedByCode.get(code);
      if (seasons && seasons.length > 0) {
        const range = formatSeasonRangeCompact(seasons);
        if (epInfo && (epInfo.status === 'partial' || epInfo.status === 'ongoing') && epInfo.dubbed > 0 && epInfo.total > 0 && epInfo.dubbed < epInfo.total) {
          return { code, label: `${code}: ${epInfo.dubbed}/${epInfo.total} ep` };
        }
        return { code, label: `${code}: ${range}` };
      }
      if (inferredSeasonCount > 1) {
        return { code, label: `${code}: S1–S${inferredSeasonCount}` };
      }
      return { code, label: `${code}: S1` };
    });

  const canonicalPlatforms = normalizeCanonicalOttList(anime);
  const cutSummary = summarizeAnimeDubCutTrust(canonicalPlatforms);
  const platforms: QuickPeekPlatformTag[] = canonicalPlatforms.map((name) => ({
    name,
    isFree: isFreeLegalStreaming({ platform: name }),
  }));

  return {
    title,
    yearLabel,
    ratingLabel,
    episodesLabel,
    coverageSummary,
    coverageLine: coverageSummary.map((c) => c.label).join(' · '),
    dubCutBadge: cutSummary.primaryBadge,
    platforms,
  };
}
