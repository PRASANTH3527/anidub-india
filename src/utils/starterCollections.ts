/**
 * Pure client- and server-shared Curated Pan-Indian "Starter Collections" engine.
 *
 * Supports:
 * - Admin Dashboard-controlled config stored as a single JSON row in `app_settings`
 *   (setting_key = 'starter_collections_config') and delivered inside the existing
 *   KV-cached catalog summary payload — zero extra D1 reads on public Explore traffic
 *   and zero new KV cache keys.
 * - Backward-compatible default collection definitions & legacy helper signatures.
 * - Both dynamic filter rules (`free`, `completed`, `minEpisodes`, `maxEpisodes`,
 *   `genre`, `language`, `excludeMature`, `excludeMovies`) AND manually picked anime slugs.
 */

import { parsePlatformList } from './dataNormalization';
import { getEffectiveStatus } from './animeStatus';
import { getNormalizedDubLanguages } from './dubDiscoveryFilters';
import { normalizeCanonicalOttList } from './ottHub';

export const STARTER_COLLECTIONS_SETTING_KEY = 'starter_collections_config';
export const MAX_STARTER_COLLECTIONS = 24;
export const MAX_SLUGS_PER_COLLECTION = 120;

export type StarterCollectionAccent =
  | 'emerald'
  | 'violet'
  | 'amber'
  | 'sky'
  | 'rose'
  | 'indigo';

export type StarterCollectionMode = 'rule' | 'slugs';
export type StarterCollectionFreeFilter = 'any' | 'youtube' | 'free-all';

/**
 * Legacy built-in ID type kept for backward compatibility with existing tests/imports.
 * Dynamic admin-created collection IDs are supported everywhere via `string`.
 */
export type StarterCollectionId =
  | 'free-youtube'
  | 'weekend-binge'
  | 'completed-shonen'
  | 'family-safe'
  | (string & {});

export interface StarterCollectionRule {
  free?: StarterCollectionFreeFilter;
  completed?: boolean;
  minEpisodes?: number | null;
  maxEpisodes?: number | null;
  genre?: string;
  language?: string;
  excludeMature?: boolean;
  excludeMovies?: boolean;
  minRatingFallback?: number | null;
}

export interface StarterCollectionMeta {
  id: StarterCollectionId;
  label: string;
  shortLabel: string;
  description: string;
  accentClass: StarterCollectionAccent;
  icon: string;
  enabled: boolean;
  mode: StarterCollectionMode;
  rule?: StarterCollectionRule;
  slugs?: string[];
}

export interface StarterCollectionsConfig {
  enabled: boolean;
  collections: StarterCollectionMeta[];
  updatedAt?: string;
}

export interface StarterCollectionsSummaryPayload {
  config: StarterCollectionsConfig;
  counts: Record<string, number>;
  countsByLanguage: Record<string, Record<string, number>>;
}

export const STARTER_COLLECTION_ACCENTS: readonly StarterCollectionAccent[] = [
  'emerald',
  'violet',
  'amber',
  'sky',
  'rose',
  'indigo',
] as const;

export const STARTER_COLLECTION_EMOJI_PRESETS: readonly string[] = [
  '▶️',
  '⏱️',
  '🔥',
  '🛡️',
  '⭐',
  '🎬',
  '✨',
  '💎',
  '🎧',
  '🌙',
  '🏆',
  '⚔️',
] as const;

export const DEFAULT_STARTER_COLLECTIONS: readonly StarterCollectionMeta[] = [
  {
    id: 'free-youtube',
    label: 'Best Free YouTube Dubs',
    shortLabel: 'Free YouTube Dubs',
    description: 'Official free episodes on Muse India, Ani-One India & YouTube.',
    accentClass: 'emerald',
    icon: 'free-youtube',
    enabled: true,
    mode: 'rule',
    rule: {
      free: 'youtube',
    },
  },
  {
    id: 'weekend-binge',
    label: '12-Episode Weekend Binges',
    shortLabel: '12-Ep Binges',
    description: 'Tight 1-cour TV series (up to 13 episodes) you can finish in a weekend.',
    accentClass: 'violet',
    icon: 'weekend-binge',
    enabled: true,
    mode: 'rule',
    rule: {
      minEpisodes: 10,
      maxEpisodes: 13,
      excludeMovies: true,
    },
  },
  {
    id: 'completed-shonen',
    label: 'Top Completed Shonen Dubs',
    shortLabel: 'Completed Shonen',
    description: 'Finished action & adventure series with top Indian ratings.',
    accentClass: 'amber',
    icon: 'completed-shonen',
    enabled: true,
    mode: 'rule',
    rule: {
      completed: true,
      excludeMovies: true,
      genre: 'action, adventure, shonen, shounen, fantasy, supernatural, martial arts',
      minRatingFallback: 7.5,
    },
  },
  {
    id: 'family-safe',
    label: 'Family-Safe Dubs',
    shortLabel: 'Family-Safe',
    description: 'Wholesome comedy, adventure & sports dubs suitable for all ages.',
    accentClass: 'sky',
    icon: 'family-safe',
    enabled: true,
    mode: 'rule',
    rule: {
      excludeMature: true,
      genre: 'comedy, slice of life, sports, adventure, family, kids, music, school, mystery',
    },
  },
] as const;

export const STARTER_COLLECTIONS: readonly StarterCollectionMeta[] = DEFAULT_STARTER_COLLECTIONS;

export const DEFAULT_STARTER_COLLECTIONS_CONFIG: StarterCollectionsConfig = {
  enabled: true,
  collections: DEFAULT_STARTER_COLLECTIONS.map((col) => ({
    ...col,
    rule: col.rule ? { ...col.rule } : undefined,
    slugs: col.slugs ? [...col.slugs] : [],
  })),
};

const YOUTUBE_FREE_PATTERNS = ['muse india', 'muse', 'ani-one', 'anione', 'youtube'];
const GENERAL_FREE_PATTERNS = [
  'muse india',
  'muse',
  'ani-one',
  'anione',
  'youtube',
  'mx player',
  'amazon mx',
  'jio cinema',
  'jiocinema',
  'tubi',
  'pluto tv',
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

const ALLOWED_ACCENTS = new Set<string>(STARTER_COLLECTION_ACCENTS);

function clampString(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function slugifyCollectionId(raw: unknown, fallbackIndex: number): string {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return cleaned || `collection-${fallbackIndex + 1}`;
}

export function normalizeCollectionAnimeSlug(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120);
}

function parseOptionalBoundedInt(value: unknown, min: number, max: number): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  const rounded = Math.floor(num);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

function parseOptionalBoundedFloat(value: unknown, min: number, max: number): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  if (num < min) return min;
  if (num > max) return max;
  return Math.round(num * 10) / 10;
}

export function createDefaultStarterCollectionsConfig(): StarterCollectionsConfig {
  return {
    enabled: true,
    collections: DEFAULT_STARTER_COLLECTIONS.map((col) => ({
      ...col,
      rule: col.rule ? { ...col.rule } : undefined,
      slugs: [],
    })),
  };
}

/**
 * Validates and normalizes an untrusted Starter Collections config JSON object.
 * Guarantees safe defaults if unset, malformed, or missing fields.
 */
export function sanitizeStarterCollectionsConfig(raw: unknown): StarterCollectionsConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createDefaultStarterCollectionsConfig();
  }

  const obj = raw as Record<string, unknown>;
  const masterEnabled = typeof obj.enabled === 'boolean' ? obj.enabled : true;

  if (!Array.isArray(obj.collections)) {
    return {
      ...createDefaultStarterCollectionsConfig(),
      enabled: masterEnabled,
    };
  }

  const seenIds = new Set<string>();
  const sanitizedCollections: StarterCollectionMeta[] = [];

  for (let i = 0; i < obj.collections.length && sanitizedCollections.length < MAX_STARTER_COLLECTIONS; i += 1) {
    const entry = obj.collections[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;

    const label = clampString(rec.label ?? rec.title, 60);
    if (!label) continue;

    let id = slugifyCollectionId(rec.id || label, i);
    if (seenIds.has(id)) {
      let suffix = 2;
      while (seenIds.has(`${id}-${suffix}`)) suffix += 1;
      id = `${id}-${suffix}`;
    }
    seenIds.add(id);

    const shortLabel = clampString(rec.shortLabel, 28) || label.slice(0, 28);
    const description = clampString(rec.description, 160);
    const rawAccent = String(rec.accentClass ?? 'violet').trim().toLowerCase();
    const accentClass: StarterCollectionAccent = ALLOWED_ACCENTS.has(rawAccent)
      ? (rawAccent as StarterCollectionAccent)
      : 'violet';
    const icon = clampString(rec.icon, 16) || '✨';
    const enabled = typeof rec.enabled === 'boolean' ? rec.enabled : true;
    const rawMode = String(rec.mode ?? 'rule').trim().toLowerCase();
    const mode: StarterCollectionMode = rawMode === 'slugs' ? 'slugs' : 'rule';

    const rawSlugs = Array.isArray(rec.slugs)
      ? rec.slugs
      : typeof rec.slugs === 'string'
        ? rec.slugs.split(/[\n,]+/)
        : [];
    const seenSlugs = new Set<string>();
    const slugs: string[] = [];
    for (const s of rawSlugs) {
      if (slugs.length >= MAX_SLUGS_PER_COLLECTION) break;
      const cleanSlug = normalizeCollectionAnimeSlug(s);
      if (!cleanSlug || seenSlugs.has(cleanSlug)) continue;
      seenSlugs.add(cleanSlug);
      slugs.push(cleanSlug);
    }

    const rawRule =
      rec.rule && typeof rec.rule === 'object' && !Array.isArray(rec.rule)
        ? (rec.rule as Record<string, unknown>)
        : {};
    const rawFree = String(rawRule.free ?? 'any').trim().toLowerCase();
    const free: StarterCollectionFreeFilter =
      rawFree === 'youtube' || rawFree === 'free-all' ? rawFree : 'any';

    const minEpisodes = parseOptionalBoundedInt(rawRule.minEpisodes, 1, 5000);
    const maxEpisodes = parseOptionalBoundedInt(rawRule.maxEpisodes, 1, 5000);
    const normalizedMin =
      minEpisodes !== null && maxEpisodes !== null && minEpisodes > maxEpisodes
        ? maxEpisodes
        : minEpisodes;

    const genre = clampString(rawRule.genre, 160);
    const language = clampString(rawRule.language, 40);
    const rule: StarterCollectionRule = {
      ...(free !== 'any' ? { free } : {}),
      ...(rawRule.completed === true ? { completed: true } : {}),
      ...(normalizedMin !== null ? { minEpisodes: normalizedMin } : {}),
      ...(maxEpisodes !== null ? { maxEpisodes } : {}),
      ...(genre ? { genre } : {}),
      ...(language && language.toLowerCase() !== 'all' ? { language } : {}),
      ...(rawRule.excludeMature === true ? { excludeMature: true } : {}),
      ...(rawRule.excludeMovies === true ? { excludeMovies: true } : {}),
      ...(rawRule.minRatingFallback !== undefined && rawRule.minRatingFallback !== null
        ? (() => {
            const val = parseOptionalBoundedFloat(rawRule.minRatingFallback, 0, 10);
            return val !== null && val > 0 ? { minRatingFallback: val } : {};
          })()
        : {}),
    };

    sanitizedCollections.push({
      id,
      label,
      shortLabel,
      description,
      accentClass,
      icon,
      enabled,
      mode,
      rule,
      slugs,
    });
  }

  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
      ? obj.updatedAt.trim().slice(0, 64)
      : undefined;

  return {
    enabled: masterEnabled,
    collections: sanitizedCollections,
    ...(updatedAt ? { updatedAt } : {}),
  };
}

/**
 * Parses a raw JSON string stored in `app_settings` (`starter_collections_config`).
 * Always returns a valid config (falls back to default collections when unset or invalid).
 */
export function parseStarterCollectionsConfigJson(rawJson: unknown): StarterCollectionsConfig {
  if (!rawJson) return createDefaultStarterCollectionsConfig();
  if (typeof rawJson === 'object') return sanitizeStarterCollectionsConfig(rawJson);
  if (typeof rawJson !== 'string') return createDefaultStarterCollectionsConfig();
  const trimmed = rawJson.trim();
  if (!trimmed) return createDefaultStarterCollectionsConfig();
  try {
    return sanitizeStarterCollectionsConfig(JSON.parse(trimmed));
  } catch {
    return createDefaultStarterCollectionsConfig();
  }
}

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

function matchesPlatformPatterns(value: unknown, patterns: readonly string[], checkYoutubeUrls: boolean): boolean {
  if (!value) return false;
  const text = String(value).toLowerCase();
  return (
    patterns.some((pat) => text.includes(pat)) ||
    (checkYoutubeUrls && (text.includes('youtube.com') || text.includes('youtu.be')))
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

function matchesFreePlatformSource(anime: Record<string, any>, mode: 'youtube' | 'free-all'): boolean {
  const patterns = mode === 'youtube' ? YOUTUBE_FREE_PATTERNS : GENERAL_FREE_PATTERNS;

  // 1. Canonical OTT list reads platform + platforms + platforms_data + streaming_partners together
  const canonicalOtts = normalizeCanonicalOttList(anime);
  if (canonicalOtts.some((p) => matchesPlatformPatterns(p, patterns, true))) {
    return true;
  }

  // 2. Fallback raw multi-field platform list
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
  if (rawPlatforms.some((p) => matchesPlatformPatterns(p, patterns, true))) {
    return true;
  }

  // 3. Direct URL / text fields
  if (
    matchesPlatformPatterns(anime.platform, patterns, true) ||
    matchesPlatformPatterns(anime.streamUrl, patterns, true) ||
    matchesPlatformPatterns(anime.stream_url, patterns, true) ||
    matchesPlatformPatterns(anime.watch_url, patterns, true) ||
    matchesPlatformPatterns(anime.watchUrl, patterns, true) ||
    matchesPlatformPatterns(anime.youtube_url, patterns, true) ||
    matchesPlatformPatterns(anime.official_url, patterns, true)
  ) {
    return true;
  }

  // 4. Structured platform entries & dub matrix rows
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
      matchesPlatformPatterns(entry.name, patterns, true) ||
      matchesPlatformPatterns(entry.platform, patterns, true) ||
      matchesPlatformPatterns(entry.platform_name, patterns, true) ||
      matchesPlatformPatterns(entry.platformName, patterns, true) ||
      matchesPlatformPatterns(entry.url, patterns, true) ||
      matchesPlatformPatterns(entry.watch_url, patterns, true) ||
      matchesPlatformPatterns(entry.watchUrl, patterns, true) ||
      matchesPlatformPatterns(entry.stream_url, patterns, true) ||
      matchesPlatformPatterns(entry.link, patterns, true)
  );
}

function splitRuleTokens(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,/|•]+/)
    .map((tok) => tok.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Checks whether an anime matches a dynamic Starter Collection definition
 * (either manual anime slugs or structured filter rules).
 */
export function matchesStarterCollectionMeta(
  anime: Record<string, any> | null | undefined,
  collection: StarterCollectionMeta | null | undefined
): boolean {
  if (!anime || typeof anime !== 'object' || !collection) return false;

  if (collection.mode === 'slugs') {
    const slugList = Array.isArray(collection.slugs) ? collection.slugs : [];
    if (slugList.length === 0) return false;
    const animeSlug = normalizeCollectionAnimeSlug(anime.slug);
    const animeId = String(anime.id ?? '').trim().toLowerCase();
    return slugList.some((target) => {
      const clean = normalizeCollectionAnimeSlug(target);
      return clean && (clean === animeSlug || clean === animeId);
    });
  }

  const dubLangs = getNormalizedDubLanguages(anime);
  if (dubLangs.length === 0) return false;

  const rule = collection.rule || {};
  const status = getEffectiveStatus(anime);
  const genres = extractGenreTokens(anime);
  const ratingText = String(anime.ageRating ?? anime.age_rating ?? anime.contentRating ?? '').toLowerCase();

  if (rule.free === 'youtube' || rule.free === 'free-all') {
    if (!matchesFreePlatformSource(anime, rule.free)) return false;
  }

  if (rule.completed === true && status !== 'Completed') {
    return false;
  }

  if (rule.excludeMovies === true && isMovieFormat(anime)) {
    return false;
  }

  const hasMinEps = typeof rule.minEpisodes === 'number' && Number.isFinite(rule.minEpisodes) && rule.minEpisodes > 0;
  const hasMaxEps = typeof rule.maxEpisodes === 'number' && Number.isFinite(rule.maxEpisodes) && rule.maxEpisodes > 0;
  if (hasMinEps || hasMaxEps) {
    const eps = extractEpisodeTotal(anime);
    if (eps <= 0) return false;
    if (hasMinEps && eps < (rule.minEpisodes as number)) return false;
    if (hasMaxEps && eps > (rule.maxEpisodes as number)) return false;
  }

  if (rule.language && rule.language.trim() && rule.language.trim().toLowerCase() !== 'all') {
    const reqLang = rule.language.trim().toLowerCase();
    const hasLang = dubLangs.some((l) => l.toLowerCase() === reqLang);
    if (!hasLang) return false;
  }

  if (rule.excludeMature === true) {
    const hasMatureTag =
      genres.some((g) => MATURE_EXCLUDE_TOKENS.some((tok) => g.includes(tok))) ||
      MATURE_EXCLUDE_TOKENS.some((tok) => ratingText.includes(tok));
    if (hasMatureTag) return false;
  }

  const genreTokens = splitRuleTokens(rule.genre);
  if (genreTokens.length > 0) {
    const matchesGenre = genres.some((g) => genreTokens.some((tok) => g.includes(tok)));
    const hasExplicitSafeRating =
      rule.excludeMature === true &&
      (ratingText.includes('pg') ||
        ratingText.includes('tv-y') ||
        ratingText.includes('u/a 7') ||
        ratingText === 'g' ||
        ratingText === 'u');
    const passesRatingFallback =
      typeof rule.minRatingFallback === 'number' &&
      genres.length === 0 &&
      (Number(anime.rating) || 0) >= rule.minRatingFallback;

    if (!matchesGenre && !hasExplicitSafeRating && !passesRatingFallback) {
      return false;
    }
  }

  return true;
}

/**
 * Checks whether an anime satisfies a built-in or provided Starter Collection.
 */
export function matchesStarterCollection(
  anime: Record<string, any> | null | undefined,
  collectionId: StarterCollectionId,
  collectionsList: readonly StarterCollectionMeta[] = DEFAULT_STARTER_COLLECTIONS
): boolean {
  const collection =
    collectionsList.find((c) => c.id === collectionId) ||
    DEFAULT_STARTER_COLLECTIONS.find((c) => c.id === collectionId);
  return matchesStarterCollectionMeta(anime, collection);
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
  preferredLanguage = 'All',
  collectionsList: readonly StarterCollectionMeta[] = DEFAULT_STARTER_COLLECTIONS
): T[] {
  if (!Array.isArray(catalog) || catalog.length === 0) return [];
  const collection =
    collectionsList.find((c) => c.id === collectionId) ||
    DEFAULT_STARTER_COLLECTIONS.find((c) => c.id === collectionId);
  if (!collection) return [];

  const filtered = catalog.filter(
    (item) =>
      matchesPreferredLanguage(item, preferredLanguage) &&
      matchesStarterCollectionMeta(item, collection)
  );

  // Preserve Admin's manual order when collection mode is 'slugs'
  if (collection.mode === 'slugs' && Array.isArray(collection.slugs) && collection.slugs.length > 0) {
    const orderMap = new Map<string, number>();
    collection.slugs.forEach((s, idx) => {
      orderMap.set(normalizeCollectionAnimeSlug(s), idx);
    });
    return filtered.sort((a, b) => {
      const aRank =
        orderMap.get(normalizeCollectionAnimeSlug(a.slug)) ??
        orderMap.get(String(a.id ?? '').trim().toLowerCase()) ??
        Number.MAX_SAFE_INTEGER;
      const bRank =
        orderMap.get(normalizeCollectionAnimeSlug(b.slug)) ??
        orderMap.get(String(b.id ?? '').trim().toLowerCase()) ??
        Number.MAX_SAFE_INTEGER;
      if (aRank !== bRank) return aRank - bRank;
      return (Number(b.rating) || 0) - (Number(a.rating) || 0);
    });
  }

  return filtered.sort((a, b) => {
    const rDiff = (Number(b.rating) || 0) - (Number(a.rating) || 0);
    if (rDiff !== 0) return rDiff;
    return (Number(b.popularity) || 0) - (Number(a.popularity) || 0);
  });
}

/**
 * Computes item counts for a list of Starter Collections over the cached catalog in one pass.
 */
export function computeStarterCollectionCounts(
  catalog: readonly Record<string, any>[] | null | undefined,
  preferredLanguage = 'All',
  collectionsList: readonly StarterCollectionMeta[] = DEFAULT_STARTER_COLLECTIONS
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const col of collectionsList) {
    counts[col.id] = 0;
  }
  if (!Array.isArray(catalog) || catalog.length === 0) return counts;

  for (const item of catalog) {
    if (!item || !matchesPreferredLanguage(item, preferredLanguage)) continue;
    for (const col of collectionsList) {
      if (matchesStarterCollectionMeta(item, col)) {
        counts[col.id] = (counts[col.id] || 0) + 1;
      }
    }
  }
  return counts;
}

/**
 * Computes full-catalog Starter Collection counts once (for All + every Indian dub language),
 * designed to be cached inside the existing `cache:catalog:summary` KV payload.
 */
export function computeStarterCollectionsSummaryPayload(
  catalog: readonly Record<string, any>[] | null | undefined,
  config: StarterCollectionsConfig
): StarterCollectionsSummaryPayload {
  const safeConfig = sanitizeStarterCollectionsConfig(config);
  const activeCols = safeConfig.collections;
  const counts: Record<string, number> = {};
  const countsByLanguage: Record<string, Record<string, number>> = {};

  for (const col of activeCols) {
    counts[col.id] = 0;
  }

  if (Array.isArray(catalog) && catalog.length > 0 && activeCols.length > 0) {
    for (const item of catalog) {
      if (!item || typeof item !== 'object') continue;
      const itemLangs = getNormalizedDubLanguages(item);
      for (const col of activeCols) {
        if (!matchesStarterCollectionMeta(item, col)) continue;
        counts[col.id] = (counts[col.id] || 0) + 1;
        for (const lang of itemLangs) {
          const key = lang.toLowerCase();
          if (!countsByLanguage[key]) {
            countsByLanguage[key] = {};
          }
          countsByLanguage[key][col.id] = (countsByLanguage[key][col.id] || 0) + 1;
        }
      }
    }
  }

  return {
    config: safeConfig,
    counts,
    countsByLanguage,
  };
}

/**
 * Helper to look up precomputed server counts for the user's currently selected language pill.
 */
export function resolveServerStarterCollectionCounts(
  summary: StarterCollectionsSummaryPayload | null | undefined,
  preferredLanguage = 'All'
): Record<string, number> | null {
  if (!summary || !summary.counts) return null;
  const clean = String(preferredLanguage || 'All').trim().toLowerCase();
  if (!clean || clean === 'all') return summary.counts;
  return summary.countsByLanguage?.[clean] || {};
}

/**
 * Human-readable one-line rule summary for Admin Dashboard cards.
 */
export function describeStarterCollectionRule(col: StarterCollectionMeta): string {
  if (col.mode === 'slugs') {
    const n = Array.isArray(col.slugs) ? col.slugs.length : 0;
    return n === 0 ? 'Manual slugs (none selected yet)' : `${n} curated anime title${n === 1 ? '' : 's'}`;
  }
  const r = col.rule || {};
  const parts: string[] = [];
  if (r.free === 'youtube') parts.push('Free YouTube / Muse / Ani-One');
  else if (r.free === 'free-all') parts.push('Free Official Streaming');
  if (r.completed) parts.push('Completed');
  if (r.minEpisodes && r.maxEpisodes) parts.push(`${r.minEpisodes}–${r.maxEpisodes} eps`);
  else if (r.maxEpisodes) parts.push(`≤ ${r.maxEpisodes} eps`);
  else if (r.minEpisodes) parts.push(`≥ ${r.minEpisodes} eps`);
  if (r.language && r.language.toLowerCase() !== 'all') parts.push(r.language);
  if (r.genre) parts.push(`Genre: ${r.genre}`);
  if (r.excludeMature) parts.push('Family-safe');
  if (r.excludeMovies) parts.push('No movies');
  return parts.length > 0 ? parts.join(' · ') : 'All dubbed titles';
}
