/**
 * Pure pagination and catalog filtering logic for Cloudflare D1 queries
 */
import { filterCatalogByStatus } from './animeStatus';
import { matchesAnimeSearchQuery } from './searchFilterState';
import { matchesSelectedPlatforms } from './ottHub';

export interface PaginationResult {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  offset: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
  pages: number[];
}

export interface CatalogPaginationMeta {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  limit: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export function parsePaginationQuery(
  searchParams: URLSearchParams,
  options?: { defaultLimit?: number; maxLimit?: number }
): { page: number; limit: number; offset: number } {
  const defaultLimit = options?.defaultLimit ?? 12;
  const maxLimit = options?.maxLimit ?? 100;

  const rawPage = Number.parseInt(searchParams.get('page') || '1', 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;

  const rawLimit = Number.parseInt(searchParams.get('limit') || String(defaultLimit), 10);
  const clampedLimit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(maxLimit, Math.max(1, rawLimit))
    : defaultLimit;

  return {
    page,
    limit: clampedLimit,
    offset: (page - 1) * clampedLimit,
  };
}

export function buildPaginatedMeta(
  totalItems: number,
  page: number,
  limit: number
): CatalogPaginationMeta {
  const safeTotal = Math.max(0, Number(totalItems) || 0);
  const safeLimit = Math.max(1, Number(limit) || 12);
  const totalPages = Math.max(1, Math.ceil(safeTotal / safeLimit));
  const currentPage = Math.max(1, Number(page) || 1);

  return {
    currentPage,
    totalPages,
    totalItems: safeTotal,
    limit: safeLimit,
    hasNextPage: currentPage < totalPages,
    hasPrevPage: currentPage > 1,
  };
}

const LANGUAGE_SQL_ALIASES: Record<string, string[]> = {
  hindi: ['%hindi%', '%hin%'],
  hin: ['%hindi%', '%hin%'],
  tamil: ['%tamil%', '%tam%'],
  tam: ['%tamil%', '%tam%'],
  telugu: ['%telugu%', '%tel%'],
  tel: ['%telugu%', '%tel%'],
  malayalam: ['%malayalam%', '%mal%'],
  mal: ['%malayalam%', '%mal%'],
  kannada: ['%kannada%', '%kan%'],
  kan: ['%kannada%', '%kan%'],
  bengali: ['%bengali%', '%ben%'],
  ben: ['%bengali%', '%ben%'],
  marathi: ['%marathi%', '%mar%'],
  mar: ['%marathi%', '%mar%'],
  gujarati: ['%gujarati%', '%guj%'],
  guj: ['%gujarati%', '%guj%'],
  punjabi: ['%punjabi%', '%pan%'],
  pan: ['%punjabi%', '%pan%'],
};

export function buildLanguageLikePatterns(language?: string | null): string[] {
  const raw = (language || '').trim().toLowerCase();
  if (!raw || raw === 'all') return [];
  if (LANGUAGE_SQL_ALIASES[raw]) return LANGUAGE_SQL_ALIASES[raw];
  const shortCode = raw.slice(0, 3);
  if (shortCode && shortCode !== raw) {
    return [`%${raw}%`, `%${shortCode}%`];
  }
  return [`%${raw}%`];
}

export function getVisiblePageNumbers(
  currentPage: number,
  totalPages: number,
  maxButtons: number = 5
): (number | 'ellipsis')[] {
  const safeTotal = Math.max(1, totalPages);
  const safeCurrent = Math.min(Math.max(1, currentPage), safeTotal);

  if (safeTotal <= maxButtons) {
    return Array.from({ length: safeTotal }, (_, i) => i + 1);
  }

  const pages: (number | 'ellipsis')[] = [1];
  const half = Math.floor((maxButtons - 2) / 2);
  let start = Math.max(2, safeCurrent - half);
  let end = Math.min(safeTotal - 1, safeCurrent + half);

  if (safeCurrent <= 1 + half + 1) {
    start = 2;
    end = Math.min(safeTotal - 1, Math.max(2, maxButtons - 2));
  } else if (safeCurrent >= safeTotal - half - 1) {
    end = safeTotal - 1;
    start = Math.max(2, safeTotal - Math.max(1, maxButtons - 3));
  }

  if (start > 2) pages.push('ellipsis');
  for (let p = start; p <= end; p++) {
    pages.push(p);
  }
  if (end < safeTotal - 1) pages.push('ellipsis');
  pages.push(safeTotal);

  return pages;
}

export function calculatePagination(total: number, page: number, limit: number): PaginationResult {
  const safeLimit = Math.max(1, limit || 8);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const safePage = Math.min(Math.max(1, page || 1), totalPages);
  const offset = (safePage - 1) * safeLimit;

  const pages: number[] = [];
  for (let i = 1; i <= totalPages; i++) {
    pages.push(i);
  }

  return {
    page: safePage,
    limit: safeLimit,
    total,
    totalPages,
    offset,
    hasNextPage: safePage < totalPages,
    hasPrevPage: safePage > 1,
    pages,
  };
}

export type ExploreSortOption =
  | 'default'
  | 'title'
  | 'title_desc'
  | 'rating'
  | 'community'
  | 'recently_added'
  | 'newest'
  | 'popularity'
  | string;

export interface CatalogFilterOptions {
  genre?: string;
  status?: string;
  language?: string; // 'All', 'Tamil', 'Telugu', 'Hindi', 'HIN', 'TAM', 'TEL'
  platform?: string;
  type?: string;
  search?: string;
  sort?: ExploreSortOption;
}

function compareTitlesAsc(aTitle: unknown, bTitle: unknown): number {
  const aLower = String(aTitle || '').trim().toLowerCase();
  const bLower = String(bTitle || '').trim().toLowerCase();
  if (aLower < bLower) return -1;
  if (aLower > bLower) return 1;
  return 0;
}

export function extractWebsiteUserRatingStats(item: Record<string, any> | null | undefined): {
  avg: number;
  count: number;
} {
  if (!item || typeof item !== 'object') {
    return { avg: 0, count: 0 };
  }
  const rawCount = Number(
    item.user_rating_count ?? item.userRatingCount ?? item.community_votes ?? item.total_votes ?? 0
  );
  const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0;
  if (count <= 0) {
    return { avg: 0, count: 0 };
  }
  const rawAvg = Number(
    item.user_rating_avg ?? item.userRatingAvg ?? item.community_rating ?? item.communityRating ?? 0
  );
  const avg = Number.isFinite(rawAvg) && rawAvg > 0 ? rawAvg : 0;
  return { avg, count };
}

export const COMMUNITY_SORT_MIN_VOTES = 10000;

/**
 * Deterministic comparator matching D1 SQL ORDER BY clauses for Explore catalog sorting.
 * Default sort ('default' / ''):
 *   1. Qualified Community-Rated Tier (user_rating_count >= 10000) appears first, ordered by:
 *      - user_rating_avg DESC
 *      - user_rating_count DESC
 *      - LOWER(title) ASC
 *   2. A to Z Tier (user_rating_count < 10000) is ordered strictly by LOWER(title) ASC,
 *      completely unaffected by partial vote counts below 10,000.
 *   Note: External IMDb `rating` is NEVER used in the default sort.
 */
export function compareAnimeByExploreSort(
  a: Record<string, any>,
  b: Record<string, any>,
  rawSort?: ExploreSortOption | null
): number {
  const sort = String(rawSort || 'default').trim().toLowerCase();

  if (sort === 'title' || sort === 'a_to_z' || sort === 'az') {
    const tDiff = compareTitlesAsc(a?.title, b?.title);
    if (tDiff !== 0) return tDiff;
    return (Number(b?.id) || 0) - (Number(a?.id) || 0);
  }

  if (sort === 'title_desc' || sort === 'z_to_a' || sort === 'za') {
    const tDiff = compareTitlesAsc(b?.title, a?.title);
    if (tDiff !== 0) return tDiff;
    return (Number(b?.id) || 0) - (Number(a?.id) || 0);
  }

  if (sort === 'rating' || sort === 'imdb' || sort === 'top_rated_imdb') {
    const rDiff = (Number(b?.rating) || 0) - (Number(a?.rating) || 0);
    if (rDiff !== 0) return rDiff;
    const tDiff = compareTitlesAsc(a?.title, b?.title);
    if (tDiff !== 0) return tDiff;
    return (Number(b?.id) || 0) - (Number(a?.id) || 0);
  }

  if (sort === 'newest' || sort === 'release_year' || sort === 'year') {
    const aYear = Number(a?.year ?? a?.releaseYear ?? a?.release_year) || 0;
    const bYear = Number(b?.year ?? b?.releaseYear ?? b?.release_year) || 0;
    if (bYear !== aYear) return bYear - aYear;
    const tDiff = compareTitlesAsc(a?.title, b?.title);
    if (tDiff !== 0) return tDiff;
    return (Number(b?.id) || 0) - (Number(a?.id) || 0);
  }

  if (sort === 'recently_added' || sort === 'latest' || sort === 'id_desc') {
    const idDiff = (Number(b?.id) || 0) - (Number(a?.id) || 0);
    if (idDiff !== 0) return idDiff;
    return compareTitlesAsc(a?.title, b?.title);
  }

  if (sort === 'id_asc') {
    const idDiff = (Number(a?.id) || 0) - (Number(b?.id) || 0);
    if (idDiff !== 0) return idDiff;
    return compareTitlesAsc(a?.title, b?.title);
  }

  if (sort === 'popularity') {
    const popDiff = (Number(b?.popularity) || 0) - (Number(a?.popularity) || 0);
    if (popDiff !== 0) return popDiff;
    const tDiff = compareTitlesAsc(a?.title, b?.title);
    if (tDiff !== 0) return tDiff;
    return (Number(b?.id) || 0) - (Number(a?.id) || 0);
  }

  const isManualCommunitySort =
    sort === 'community' || sort === 'community_rated' || sort === 'user_rating';
  const minVotesThreshold = isManualCommunitySort ? 1 : COMMUNITY_SORT_MIN_VOTES;

  const aStats = extractWebsiteUserRatingStats(a);
  const bStats = extractWebsiteUserRatingStats(b);
  const aQualified = aStats.count >= minVotesThreshold;
  const bQualified = bStats.count >= minVotesThreshold;
  const aBucket = aQualified ? 0 : 1;
  const bBucket = bQualified ? 0 : 1;

  if (aBucket !== bBucket) {
    return aBucket - bBucket;
  }

  // Only compare user_rating_avg and user_rating_count when BOTH titles meet the threshold
  if (aQualified && bQualified) {
    if (bStats.avg !== aStats.avg) {
      return bStats.avg - aStats.avg;
    }
    if (bStats.count !== aStats.count) {
      return bStats.count - aStats.count;
    }
  }

  return compareTitlesAsc(a?.title, b?.title);
}

export function filterAndSortCatalog<T extends {
  title: string;
  synopsis?: string;
  genres: string;
  status: string;
  rating: number;
  popularity: number;
  year: number;
  languages?: string;
  platform?: string;
  type?: string;
  user_rating_avg?: number;
  user_rating_count?: number;
}>(
  items: T[],
  options: CatalogFilterOptions
): T[] {
  let filtered = [...items].filter(item => {
    const subS = ((item as any).submissionStatus || (item as any).approval_status || '').toLowerCase();
    return subS !== 'pending';
  });

  // Regional Dub Language Filter
  if (options.language && options.language !== 'All') {
    const langKey = options.language.toUpperCase().substring(0, 3); // 'HIN', 'TAM', 'TEL'
    filtered = filtered.filter(item => {
      const langs = (item.languages || '').toUpperCase();
      return langs.includes(langKey) || langs.includes(options.language!.toUpperCase());
    });
  }

  // Genre filter
  if (options.genre && options.genre !== 'All' && options.genre !== 'All Genres') {
    const targetGenre = options.genre.toLowerCase();
    filtered = filtered.filter(item => 
      item.genres.toLowerCase().includes(targetGenre)
    );
  }

  // Platform filter (canonical OTT alias aware, never fabricates unverified availability)
  if (options.platform && options.platform !== 'All' && options.platform !== 'All Platforms') {
    filtered = filtered.filter((item) => matchesSelectedPlatforms(item as any, [options.platform!]));
  }

  // Type filter
  if (options.type && options.type !== 'All' && options.type !== 'All Types') {
    const targetType = options.type.toLowerCase();
    filtered = filtered.filter(item => 
      (item.type || 'TV Series').toLowerCase().includes(targetType)
    );
  }

  // Status filter (canonical reconciliation of D1 airing_status + status)
  if (options.status && options.status !== 'All' && options.status !== 'All Status') {
    filtered = filterCatalogByStatus(filtered as any[], options.status) as T[];
  }

  // Search filter (supports English + Japanese/Romaji/alias titles, ignores secret /admin commands)
  if (options.search && options.search.trim() && !options.search.trim().toLowerCase().startsWith('/admin')) {
    filtered = filtered.filter((item) => matchesAnimeSearchQuery(item as any, options.search!));
  }

  // Sort (defaults to smart Website User Ratings First -> A to Z Fallback)
  const sort = options.sort || 'default';
  filtered.sort((a, b) => compareAnimeByExploreSort(a, b, sort));

  return filtered;
}

