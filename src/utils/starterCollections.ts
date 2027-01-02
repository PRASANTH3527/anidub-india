/**
 * Pure client-side Curated Pan-Indian "Starter Collections" strip helpers.
 * Runs exclusively over the cached catalog payload — zero D1 calls.
 */

import { parsePlatformList } from './dataNormalization';
import { getEffectiveStatus } from './animeStatus';
import { getNormalizedDubLanguages } from './dubDiscoveryFilters';
import { normalizeCanonicalOttList } from './ottHub';

export type StarterCollectionId =
  | 'free-youtube'
  | 'weekend-binge'
  | 'completed-shonen'
  | 'family-safe';

export interface StarterCollectionMeta {
  id: StarterCollectionId;
  label: string;
  shortLabel: string;
  description: string;
  accentClass: string;
}

export const STARTER_COLLECTIONS: readonly StarterCollectionMeta[] = [
  {
    id: 'free-youtube',
    label: 'Best Free YouTube Dubs',
    shortLabel: 'Free YouTube Dubs',
    description: 'Official free episodes on Muse India, Ani-One India & YouTube.',
    accentClass: 'emerald',
  },
  {
    id: 'weekend-binge',
    label: '12-Episode Weekend Binges',
    shortLabel: '12-Ep Binges',
    description: 'Tight 1-cour TV series (up to 13 episodes) you can finish in a weekend.',
    accentClass: 'violet',
  },
  {
    id: 'completed-shonen',
    label: 'Top Completed Shonen Dubs',
    shortLabel: 'Completed Shonen',
    description: 'Finished action & adventure series with top Indian ratings.',
    accentClass: 'amber',
  },
  {
    id: 'family-safe',
    label: 'Family-Safe Dubs',
    shortLabel: 'Family-Safe',
    description: 'Wholesome comedy, adventure & sports dubs suitable for all ages.',
    accentClass: 'sky',
  },
] as const;

const YOUTUBE_FREE_PATTERNS = ['muse india', 'muse', 'ani-one', 'anione', 'youtube'];

const SHONEN_GENRE_TOKENS = ['action', 'adventure', 'shonen', 'shounen', 'fantasy', 'supernatural', 'martial arts'];

const FAMILY_SAFE_GENRE_TOKENS = [
  'comedy',
  'slice of life',
  'sports',
  'adventure',
  'family',
  'kids',
  'music',
  'school',
  'mystery',
];

const MATURE_EXCLUDE_TOKENS = [
  'ecchi',
  'hentai',
  'erotica',
  'gore',
  'splatter',
  'horror',
  'psychological',
  'adult',
  'seinen',
  'r-17',
  'r17',
  'r+',
  '18+',
  'tv-ma',
  'nc-17',
];

function extractGenreTokens(anime: Record<string, any>): string[] {
  const raw = anime.genres ?? anime.genre ?? anime.tags ?? anime.categories;
  if (Array.isArray(raw)) {
    return raw.map((g) => String(g || '').trim().toLowerCase()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[,/|•]+/)
      .map((g) => g.trim().toLowerCase())
      .filter(Boolean);
  }
  return [];
}

function extractEpisodeTotal(anime: Record<string, any>): number {
  const raw =
    anime.episodes_count ??
    anime.episodesCount ??
    anime.episodes ??
    anime.totalEpisodes ??
    anime.total_episodes ??
    anime.episode_count ??
    anime.episodeCount ??
    0;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

function isMovieFormat(anime: Record<string, any>): boolean {
  const t = String(anime.type ?? anime.format ?? '').trim().toLowerCase();
  return t.includes('movie') || t.includes('film');
}

function matchesFreeYoutubeText(value: unknown): boolean {
  if (!value) return false;
  const text = String(value).toLowerCase();
  return (
    YOUTUBE_FREE_PATTERNS.some((pat) => text.includes(pat)) ||
    text.includes('youtube.com') ||
    text.includes('youtu.be')
  );
}

function collectStructuredEntries(value: unknown): Record<string, any>[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is Record<string, any> => Boolean(item && typeof item === 'object'));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.filter((item): item is Record<string, any> => Boolean(item && typeof item === 'object'));
        }
      } catch {
        return [];
      }
    }
  }
  return [];
}

function isFreeYoutubeSource(anime: Record<string, any>): boolean {
  // 1. Canonical OTT list reads platform + platforms + platforms_data + streaming_partners together
  const canonicalOtts = normalizeCanonicalOttList(anime);
  if (canonicalOtts.some((p) => matchesFreeYoutubeText(p))) {
    return true;
  }

  // 2. Fallback raw multi-field platform list (handles streaming_links, platform_links, watch_links)
  const rawPlatforms = parsePlatformList(
    anime.platform,
    anime.platforms,
    anime.platforms_data ??
      anime.streaming_partners ??
      anime.streaming_links ??
      anime.platform_links ??
      anime.watch_links,
    { defaultFallback: [] }
  );
  if (rawPlatforms.some((p) => matchesFreeYoutubeText(p))) {
    return true;
  }

  // 3. Direct URL / text fields
  if (
    matchesFreeYoutubeText(anime.platform) ||
    matchesFreeYoutubeText(anime.streamUrl) ||
    matchesFreeYoutubeText(anime.stream_url) ||
    matchesFreeYoutubeText(anime.watch_url) ||
    matchesFreeYoutubeText(anime.watchUrl) ||
    matchesFreeYoutubeText(anime.youtube_url) ||
    matchesFreeYoutubeText(anime.official_url)
  ) {
    return true;
  }

  // 4. Structured platform entries & dub matrix rows (name, platform, url, link, watch_url)
  const structuredLists = [
    ...collectStructuredEntries(anime.platforms_data),
    ...collectStructuredEntries(anime.platformsData),
    ...collectStructuredEntries(anime.streaming_partners),
    ...collectStructuredEntries(anime.platforms),
    ...collectStructuredEntries(anime.streaming_links),
    ...collectStructuredEntries(anime.platform_links),
    ...collectStructuredEntries(anime.watch_links),
    ...collectStructuredEntries(anime.dub_matrix),
    ...collectStructuredEntries(anime.dubMatrix),
  ];

  return structuredLists.some(
    (entry) =>
      matchesFreeYoutubeText(entry.name) ||
      matchesFreeYoutubeText(entry.platform) ||
      matchesFreeYoutubeText(entry.platform_name) ||
      matchesFreeYoutubeText(entry.platformName) ||
      matchesFreeYoutubeText(entry.url) ||
      matchesFreeYoutubeText(entry.watch_url) ||
      matchesFreeYoutubeText(entry.watchUrl) ||
      matchesFreeYoutubeText(entry.stream_url) ||
      matchesFreeYoutubeText(entry.link)
  );
}

/**
 * Checks whether an anime satisfies a curated Pan-Indian Starter Collection.
 */
export function matchesStarterCollection(
  anime: Record<string, any> | null | undefined,
  collectionId: StarterCollectionId
): boolean {
  if (!anime || typeof anime !== 'object') return false;
  const dubLangs = getNormalizedDubLanguages(anime);
  if (dubLangs.length === 0) return false;

  const status = getEffectiveStatus(anime);
  const genres = extractGenreTokens(anime);
  const ratingText = String(anime.ageRating ?? anime.age_rating ?? anime.contentRating ?? '').toLowerCase();

  switch (collectionId) {
    case 'free-youtube':
      return isFreeYoutubeSource(anime);

    case 'weekend-binge': {
      if (isMovieFormat(anime)) return false;
      const eps = extractEpisodeTotal(anime);
      return eps >= 10 && eps <= 13;
    }

    case 'completed-shonen': {
      if (status !== 'Completed') return false;
      if (isMovieFormat(anime)) return false;
      const matchesShonenGenre = genres.some((g) =>
        SHONEN_GENRE_TOKENS.some((tok) => g.includes(tok))
      );
      if (genres.length === 0) {
        return Number(anime.rating) >= 7.5;
      }
      return matchesShonenGenre;
    }

    case 'family-safe': {
      const hasMatureTag =
        genres.some((g) => MATURE_EXCLUDE_TOKENS.some((tok) => g.includes(tok))) ||
        MATURE_EXCLUDE_TOKENS.some((tok) => ratingText.includes(tok));
      if (hasMatureTag) return false;
      const hasExplicitSafeRating =
        ratingText.includes('pg') ||
        ratingText.includes('tv-y') ||
        ratingText.includes('u/a 7') ||
        ratingText === 'g' ||
        ratingText === 'u';
      const hasSafeGenre = genres.some((g) =>
        FAMILY_SAFE_GENRE_TOKENS.some((tok) => g.includes(tok))
      );
      return hasExplicitSafeRating || hasSafeGenre;
    }

    default:
      return false;
  }
}

function matchesPreferredLanguage(
  anime: Record<string, any>,
  preferredLanguage?: string
): boolean {
  const clean = String(preferredLanguage || 'All').trim().toLowerCase();
  if (!clean || clean === 'all') return true;
  const langs = getNormalizedDubLanguages(anime).map((l) => l.toLowerCase());
  return langs.includes(clean);
}

/**
 * Filters and ranks the cached catalog for a Starter Collection, optionally scoped to `preferredLanguage`.
 */
export function filterCatalogByStarterCollection<T extends Record<string, any>>(
  catalog: readonly T[] | null | undefined,
  collectionId: StarterCollectionId,
  preferredLanguage = 'All'
): T[] {
  if (!Array.isArray(catalog) || catalog.length === 0) return [];
  return catalog
    .filter(
      (item) =>
        matchesPreferredLanguage(item, preferredLanguage) &&
        matchesStarterCollection(item, collectionId)
    )
    .sort((a, b) => {
      const rDiff = (Number(b.rating) || 0) - (Number(a.rating) || 0);
      if (rDiff !== 0) return rDiff;
      return (Number(b.popularity) || 0) - (Number(a.popularity) || 0);
    });
}

/**
 * Computes item counts for all 4 Starter Collections over the cached catalog in one pass.
 */
export function computeStarterCollectionCounts(
  catalog: readonly Record<string, any>[] | null | undefined,
  preferredLanguage = 'All'
): Record<StarterCollectionId, number> {
  const counts: Record<StarterCollectionId, number> = {
    'free-youtube': 0,
    'weekend-binge': 0,
    'completed-shonen': 0,
    'family-safe': 0,
  };
  if (!Array.isArray(catalog) || catalog.length === 0) return counts;

  for (const item of catalog) {
    if (!item || !matchesPreferredLanguage(item, preferredLanguage)) continue;
    for (const col of STARTER_COLLECTIONS) {
      if (matchesStarterCollection(item, col.id)) {
        counts[col.id] += 1;
      }
    }
  }
  return counts;
}
