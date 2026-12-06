/**
 * Zero-Cost Client-Side Taste Engine & Personalized Smart Recommendation Picker
 * for AniDub India (`localStorage` key: `anidub_taste_profile_v1`).
 *
 * Silently learns user preferences from:
 *  - Detail Page Views (+2 genres, +1 studio/languages/platform, last 60 viewed IDs)
 *  - Library Bookmarks / Likes (+5 genres, +2 studio/languages/platform)
 *  - Active Filter / Language Pill / Dub Hub Taps (+1 soft weight)
 *  - Recent Random Picks (last 15 IDs excluded from back-to-back repeats)
 *  - Existing Library watchlist & My OTTs subscriptions
 */

import { normalizeLanguageName } from './languages';
import {
  FREE_LEGAL_PLATFORM_PATTERNS,
  TV_BROADCAST_PLATFORM_PATTERNS,
  getPlatformSqlAliases,
  normalizeCanonicalOttName,
} from './ottHub';
import type { SearchableAnimeRecord } from './smartSearch';

export const TASTE_PROFILE_STORAGE_KEY = 'anidub_taste_profile_v1';
export const MAX_VIEWED_IDS = 60;
export const MAX_LIKED_IDS = 100;
export const MAX_RECENT_RANDOM_IDS = 15;
const MAX_WEIGHT_MAP_ENTRIES = 60;

export interface SimpleStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
}

export interface UserTasteProfile {
  genres: Record<string, number>;
  studios: Record<string, number>;
  languages: Record<string, number>;
  platforms: Record<string, number>;
  viewedIds: number[];
  likedIds: number[];
  recentRandomIds: number[];
  updatedAt: number;
}

export interface ExploreActiveFilters {
  language?: string;
  genre?: string;
  platform?: string;
  type?: string;
  status?: string;
  episodeLength?: string;
  minRating?: number;
  verifiedOnly?: boolean;
  fullyDubbedOnly?: boolean;
  freeLegalOnly?: boolean;
  tvBroadcastOnly?: boolean;
  mySubscriptions?: string[];
  mySubscriptionsEnabled?: boolean;
}

export interface SmartPickOptions {
  catalog: SearchableAnimeRecord[];
  activeFilters?: ExploreActiveFilters;
  watchlistIds?: number[];
  mySubscriptions?: string[];
  profile?: UserTasteProfile;
  mode?: 'for_you' | 'pure_random';
  randomFn?: () => number;
  storage?: SimpleStorageLike | null;
}

export interface SmartPickResult {
  anime: SearchableAnimeRecord | null;
  matchScore: number;
  matchReason: string;
  mode: 'for_you' | 'pure_random';
  isWildcard: boolean;
  usedFallbackPool: boolean;
  candidatePoolSize: number;
}

function resolveDefaultStorage(storage?: SimpleStorageLike | null): SimpleStorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function createEmptyTasteProfile(): UserTasteProfile {
  return {
    genres: {},
    studios: {},
    languages: {},
    platforms: {},
    viewedIds: [],
    likedIds: [],
    recentRandomIds: [],
    updatedAt: 0,
  };
}

function sanitizeWeightMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = Object.entries(raw as Record<string, unknown>)
    .map(([k, v]) => [String(k).trim(), Number(v)] as const)
    .filter(([k, v]) => k.length > 0 && Number.isFinite(v) && v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_WEIGHT_MAP_ENTRIES);
  const out: Record<string, number> = {};
  for (const [k, v] of entries) {
    out[k] = Math.round(v * 100) / 100;
  }
  return out;
}

function sanitizeIdList(raw: unknown, maxLen: number): number[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const item of raw) {
    const n = Number(item);
    if (Number.isInteger(n) && n > 0 && !seen.has(n)) {
      seen.add(n);
      out.push(n);
      if (out.length >= maxLen) break;
    }
  }
  return out;
}

export function readTasteProfile(storage?: SimpleStorageLike | null): UserTasteProfile {
  const targetStorage = resolveDefaultStorage(storage);
  if (!targetStorage) return createEmptyTasteProfile();
  try {
    const raw = targetStorage.getItem(TASTE_PROFILE_STORAGE_KEY);
    if (!raw) return createEmptyTasteProfile();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return createEmptyTasteProfile();
    return {
      genres: sanitizeWeightMap(parsed.genres),
      studios: sanitizeWeightMap(parsed.studios),
      languages: sanitizeWeightMap(parsed.languages),
      platforms: sanitizeWeightMap(parsed.platforms),
      viewedIds: sanitizeIdList(parsed.viewedIds, MAX_VIEWED_IDS),
      likedIds: sanitizeIdList(parsed.likedIds, MAX_LIKED_IDS),
      recentRandomIds: sanitizeIdList(parsed.recentRandomIds, MAX_RECENT_RANDOM_IDS),
      updatedAt: Number(parsed.updatedAt) || 0,
    };
  } catch {
    return createEmptyTasteProfile();
  }
}

export function writeTasteProfile(
  profile: UserTasteProfile,
  storage?: SimpleStorageLike | null
): UserTasteProfile {
  const clean: UserTasteProfile = {
    genres: sanitizeWeightMap(profile.genres),
    studios: sanitizeWeightMap(profile.studios),
    languages: sanitizeWeightMap(profile.languages),
    platforms: sanitizeWeightMap(profile.platforms),
    viewedIds: sanitizeIdList(profile.viewedIds, MAX_VIEWED_IDS),
    likedIds: sanitizeIdList(profile.likedIds, MAX_LIKED_IDS),
    recentRandomIds: sanitizeIdList(profile.recentRandomIds, MAX_RECENT_RANDOM_IDS),
    updatedAt: Date.now(),
  };

  const targetStorage = resolveDefaultStorage(storage);
  if (targetStorage) {
    try {
      targetStorage.setItem(TASTE_PROFILE_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // Ignore quota errors
    }
  }
  return clean;
}

export function clearTasteProfile(storage?: SimpleStorageLike | null): UserTasteProfile {
  const empty = createEmptyTasteProfile();
  const targetStorage = resolveDefaultStorage(storage);
  if (targetStorage) {
    try {
      if (targetStorage.removeItem) {
        targetStorage.removeItem(TASTE_PROFILE_STORAGE_KEY);
      } else {
        targetStorage.setItem(TASTE_PROFILE_STORAGE_KEY, JSON.stringify(empty));
      }
    } catch {
      // Ignore
    }
  }
  return empty;
}

const NON_REGIONAL_LANGUAGES = new Set(['japanese', 'english', 'sub', 'subbed', 'original']);

export function parseAnimeGenresList(anime: SearchableAnimeRecord): string[] {
  const raw = anime.genres;
  const tokens = Array.isArray(raw)
    ? raw.map(String)
    : typeof raw === 'string'
      ? raw.split(/[,•|/]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tokens) {
    const clean = t.trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(clean);
    }
  }
  return out;
}

export function parseAnimeIndianLanguages(anime: SearchableAnimeRecord): string[] {
  const raw = anime.languages;
  const tokens = Array.isArray(raw)
    ? raw.map(String)
    : typeof raw === 'string'
      ? raw.split(/[,•|/]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tokens) {
    const clean = t.trim();
    if (!clean || NON_REGIONAL_LANGUAGES.has(clean.toLowerCase())) continue;
    const normalized = normalizeLanguageName(clean) || clean;
    if (!normalized || NON_REGIONAL_LANGUAGES.has(normalized.toLowerCase())) continue;
    const lower = normalized.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(normalized);
    }
  }
  return out;
}

export function parseAnimePlatformsList(anime: SearchableAnimeRecord): string[] {
  const parts: string[] = [];
  if (typeof anime.platform === 'string' && anime.platform.trim()) {
    parts.push(...anime.platform.split(/[|,•/]+/));
  }
  if (Array.isArray(anime.platforms)) {
    parts.push(...anime.platforms.map(String));
  } else if (typeof anime.platforms === 'string' && anime.platforms.trim()) {
    parts.push(...anime.platforms.split(/[|,•/]+/));
  }
  if (Array.isArray((anime as any).streaming_partners)) {
    for (const p of (anime as any).streaming_partners) {
      if (typeof p === 'string') parts.push(p);
      else if (p && typeof p === 'object' && p.name) parts.push(String(p.name));
    }
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of parts) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const canonical = normalizeCanonicalOttName(trimmed) || trimmed;
    const lower = canonical.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(canonical);
    }
  }
  return out;
}

export function parseAnimeStudiosList(anime: SearchableAnimeRecord): string[] {
  const raw = typeof anime.studio === 'string' ? anime.studio : '';
  if (!raw.trim()) return [];
  const tokens = raw.split(/[,/•|]+/).map((s) => s.trim()).filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tokens) {
    const lower = t.toLowerCase();
    if (lower === 'unknown' || lower === 'n/a' || lower === 'tba') continue;
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(t);
    }
  }
  return out;
}

function addWeight(map: Record<string, number>, key: string, delta: number): void {
  const cleanKey = key.trim();
  if (!cleanKey || !Number.isFinite(delta) || delta <= 0) return;
  const existingKey = Object.keys(map).find((k) => k.toLowerCase() === cleanKey.toLowerCase());
  const targetKey = existingKey || cleanKey;
  map[targetKey] = Math.round(((map[targetKey] || 0) + delta) * 100) / 100;
}

function prependCappedId(list: number[], id: number, maxLen: number): number[] {
  if (!Number.isInteger(id) || id <= 0) return list;
  const filtered = list.filter((item) => item !== id);
  return [id, ...filtered].slice(0, maxLen);
}

/**
 * Detail Page View:
 * +2 weight to genres, +1 to studio, +1 to languages, +1 to platform;
 * stores anime ID in `viewedIds` (last 60).
 */
export function recordAnimeDetailView(
  anime: SearchableAnimeRecord | null | undefined,
  storage?: SimpleStorageLike | null
): UserTasteProfile {
  const profile = readTasteProfile(storage);
  if (!anime) return profile;

  const next: UserTasteProfile = {
    genres: { ...profile.genres },
    studios: { ...profile.studios },
    languages: { ...profile.languages },
    platforms: { ...profile.platforms },
    viewedIds: [...profile.viewedIds],
    likedIds: [...profile.likedIds],
    recentRandomIds: [...profile.recentRandomIds],
    updatedAt: Date.now(),
  };

  for (const g of parseAnimeGenresList(anime)) addWeight(next.genres, g, 2);
  for (const s of parseAnimeStudiosList(anime)) addWeight(next.studios, s, 1);
  for (const l of parseAnimeIndianLanguages(anime)) addWeight(next.languages, l, 1);
  for (const p of parseAnimePlatformsList(anime)) addWeight(next.platforms, p, 1);

  const idNum = Number(anime.id);
  if (Number.isInteger(idNum) && idNum > 0) {
    next.viewedIds = prependCappedId(next.viewedIds, idNum, MAX_VIEWED_IDS);
  }

  return writeTasteProfile(next, storage);
}

/**
 * Library / Bookmark / Like / Upvote:
 * +5 weight to genres, +2 to studio, +2 to languages & platform.
 */
export function recordAnimeAffinityAction(
  anime: SearchableAnimeRecord | null | undefined,
  _kind: 'bookmark' | 'like' | 'upvote' = 'bookmark',
  storage?: SimpleStorageLike | null
): UserTasteProfile {
  const profile = readTasteProfile(storage);
  if (!anime) return profile;

  const next: UserTasteProfile = {
    genres: { ...profile.genres },
    studios: { ...profile.studios },
    languages: { ...profile.languages },
    platforms: { ...profile.platforms },
    viewedIds: [...profile.viewedIds],
    likedIds: [...profile.likedIds],
    recentRandomIds: [...profile.recentRandomIds],
    updatedAt: Date.now(),
  };

  for (const g of parseAnimeGenresList(anime)) addWeight(next.genres, g, 5);
  for (const s of parseAnimeStudiosList(anime)) addWeight(next.studios, s, 2);
  for (const l of parseAnimeIndianLanguages(anime)) addWeight(next.languages, l, 2);
  for (const p of parseAnimePlatformsList(anime)) addWeight(next.platforms, p, 2);

  const idNum = Number(anime.id);
  if (Number.isInteger(idNum) && idNum > 0) {
    next.likedIds = prependCappedId(next.likedIds, idNum, MAX_LIKED_IDS);
  }

  return writeTasteProfile(next, storage);
}

/**
 * Active Filter / Language Pill / Dub Hub Tap:
 * +1 soft weight to selected language and/or platform.
 */
export function recordSoftFilterAffinity(
  signal: { language?: string | null; platform?: string | null },
  storage?: SimpleStorageLike | null
): UserTasteProfile {
  const profile = readTasteProfile(storage);
  const next: UserTasteProfile = {
    genres: { ...profile.genres },
    studios: { ...profile.studios },
    languages: { ...profile.languages },
    platforms: { ...profile.platforms },
    viewedIds: [...profile.viewedIds],
    likedIds: [...profile.likedIds],
    recentRandomIds: [...profile.recentRandomIds],
    updatedAt: Date.now(),
  };

  let changed = false;
  const rawLang = (signal.language || '').trim();
  if (
    rawLang &&
    !['all', 'all languages', 'any language', 'unverified'].includes(rawLang.toLowerCase()) &&
    !NON_REGIONAL_LANGUAGES.has(rawLang.toLowerCase())
  ) {
    const normLang = normalizeLanguageName(rawLang) || rawLang;
    addWeight(next.languages, normLang, 1);
    changed = true;
  }

  const rawPlatform = (signal.platform || '').trim();
  if (
    rawPlatform &&
    !['all', 'all platforms'].includes(rawPlatform.toLowerCase())
  ) {
    const normPlat = normalizeCanonicalOttName(rawPlatform) || rawPlatform;
    addWeight(next.platforms, normPlat, 1);
    changed = true;
  }

  if (!changed) return profile;
  return writeTasteProfile(next, storage);
}

/**
 * Stores last 15 picked anime IDs in `recentRandomIds` so the same anime never repeats back-to-back.
 */
export function recordRandomPick(
  animeId: number | string | null | undefined,
  storage?: SimpleStorageLike | null
): UserTasteProfile {
  const idNum = Number(animeId);
  const profile = readTasteProfile(storage);
  if (!Number.isInteger(idNum) || idNum <= 0) return profile;

  const next: UserTasteProfile = {
    ...profile,
    recentRandomIds: prependCappedId(profile.recentRandomIds, idNum, MAX_RECENT_RANDOM_IDS),
    updatedAt: Date.now(),
  };
  return writeTasteProfile(next, storage);
}

/**
 * Reads existing Library bookmark IDs from localStorage when not passed in via React state.
 */
export function readLibraryBookmarkIdsFromStorage(storage?: SimpleStorageLike | null): number[] {
  const targetStorage = resolveDefaultStorage(storage);
  if (!targetStorage) return [];
  const candidateKeys = ['anidub_watchlist_v1', 'cf_anime_watchlist'];
  const collected = new Set<number>();

  for (const key of candidateKeys) {
    try {
      const raw = targetStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const n = Number(item);
          if (Number.isInteger(n) && n > 0) collected.add(n);
        }
      }
    } catch {
      // Ignore malformed storage entries
    }
  }
  return Array.from(collected);
}

/**
 * Reads saved My OTTs subscriptions from localStorage when not passed in via React state.
 */
export function readMyOttsFromStorage(storage?: SimpleStorageLike | null): string[] {
  const targetStorage = resolveDefaultStorage(storage);
  if (!targetStorage) return [];
  const candidateKeys = ['anidub_my_subscriptions_v1', 'cf_anime_my_subscriptions'];
  for (const key of candidateKeys) {
    try {
      const raw = targetStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((s) => String(s).trim()).filter(Boolean);
      }
    } catch {
      // Ignore
    }
  }
  return [];
}

/**
 * Merges persisted `anidub_taste_profile_v1` with existing Library bookmarks & My OTTs subscriptions
 * idempotently (without double-counting items already tracked in `likedIds`).
 */
export function buildEffectiveTasteProfile(
  baseProfile: UserTasteProfile,
  catalog: SearchableAnimeRecord[],
  watchlistIds: number[] = [],
  mySubscriptions: string[] = []
): UserTasteProfile {
  const effective: UserTasteProfile = {
    genres: { ...baseProfile.genres },
    studios: { ...baseProfile.studios },
    languages: { ...baseProfile.languages },
    platforms: { ...baseProfile.platforms },
    viewedIds: [...baseProfile.viewedIds],
    likedIds: [...baseProfile.likedIds],
    recentRandomIds: [...baseProfile.recentRandomIds],
    updatedAt: baseProfile.updatedAt,
  };

  const trackedLikedSet = new Set(effective.likedIds);
  const catalogById = new Map<number, SearchableAnimeRecord>();
  for (const item of catalog) {
    const idNum = Number(item?.id);
    if (Number.isInteger(idNum) && idNum > 0) {
      catalogById.set(idNum, item);
    }
  }

  for (const rawId of watchlistIds) {
    const idNum = Number(rawId);
    if (!Number.isInteger(idNum) || idNum <= 0) continue;
    if (trackedLikedSet.has(idNum)) continue;
    const anime = catalogById.get(idNum);
    if (!anime) continue;

    for (const g of parseAnimeGenresList(anime)) addWeight(effective.genres, g, 5);
    for (const s of parseAnimeStudiosList(anime)) addWeight(effective.studios, s, 2);
    for (const l of parseAnimeIndianLanguages(anime)) addWeight(effective.languages, l, 2);
    for (const p of parseAnimePlatformsList(anime)) addWeight(effective.platforms, p, 2);
  }

  for (const sub of mySubscriptions) {
    const canonical = normalizeCanonicalOttName(sub) || sub.trim();
    if (!canonical) continue;
    const existingKey = Object.keys(effective.platforms).find(
      (k) => k.toLowerCase() === canonical.toLowerCase()
    );
    if (!existingKey) {
      addWeight(effective.platforms, canonical, 2);
    }
  }

  return effective;
}

function getPlatformHaystack(anime: SearchableAnimeRecord): string {
  const parts: string[] = [];
  if (typeof anime.platform === 'string') parts.push(anime.platform);
  if (typeof anime.platforms === 'string') parts.push(anime.platforms);
  if (Array.isArray(anime.platforms)) parts.push(anime.platforms.join(' '));
  if (Array.isArray((anime as any).streaming_partners)) {
    parts.push(
      (anime as any).streaming_partners
        .map((p: any) => (typeof p === 'string' ? p : p?.name || ''))
        .join(' ')
    );
  }
  return parts.join(' ').toLowerCase();
}

export function matchesActiveExploreFilters(
  anime: SearchableAnimeRecord,
  filters?: ExploreActiveFilters
): boolean {
  if (!filters) return true;

  // 1. Language pill
  const lang = (filters.language || '').trim();
  if (lang && !['all', 'all languages', 'any language'].includes(lang.toLowerCase())) {
    const rawLangs = Array.isArray(anime.languages)
      ? anime.languages.join(', ').toLowerCase()
      : String(anime.languages || '').toLowerCase();
    if (lang.toLowerCase() === 'unverified') {
      if (rawLangs.trim() !== '') return false;
    } else {
      const normTarget = (normalizeLanguageName(lang) || lang).toLowerCase();
      if (!rawLangs.includes(normTarget) && !rawLangs.includes(lang.toLowerCase())) {
        return false;
      }
    }
  }

  // 2. Genre
  const genre = (filters.genre || '').trim();
  if (genre && !['all', 'all genres'].includes(genre.toLowerCase())) {
    const animeGenres = parseAnimeGenresList(anime).map((g) => g.toLowerCase());
    if (!animeGenres.some((g) => g === genre.toLowerCase() || g.includes(genre.toLowerCase()))) {
      return false;
    }
  }

  // 3. Platform
  const platform = (filters.platform || '').trim();
  const platformHaystack = getPlatformHaystack(anime);
  if (platform && !['all', 'all platforms'].includes(platform.toLowerCase())) {
    const aliases = getPlatformSqlAliases(platform);
    if (!aliases.some((alias) => platformHaystack.includes(alias))) {
      return false;
    }
  }

  // 4. My OTTs Subscriptions toggle
  if (filters.mySubscriptionsEnabled && Array.isArray(filters.mySubscriptions) && filters.mySubscriptions.length > 0) {
    const allSubAliases = filters.mySubscriptions.flatMap((p) => getPlatformSqlAliases(p));
    if (!allSubAliases.some((alias) => platformHaystack.includes(alias))) {
      return false;
    }
  }

  // 5. Free Official Dubs
  if (filters.freeLegalOnly) {
    if (!FREE_LEGAL_PLATFORM_PATTERNS.some((p) => platformHaystack.includes(p))) {
      return false;
    }
  }

  // 6. TV Broadcast Only
  if (filters.tvBroadcastOnly) {
    const hasTv = TV_BROADCAST_PLATFORM_PATTERNS.some((p) => platformHaystack.includes(p));
    const ottExclusions = [
      'crunchyroll',
      'netflix',
      'hotstar',
      'jiocinema',
      'prime video',
      'amazon',
      'anime times',
      'muse',
      'ani-one',
      'youtube',
      'sony liv',
      'sonyliv',
      'zee5',
      'bilibili',
      'hidive',
    ];
    const hasOtt = ottExclusions.some((p) => platformHaystack.includes(p));
    if (!hasTv || hasOtt) return false;
  }

  // 7. Type (TV Series, Movie, OVA, Special)
  const animeTypeFilter = (filters.type || '').trim().toLowerCase();
  if (animeTypeFilter && animeTypeFilter !== 'all' && animeTypeFilter !== 'all types') {
    const recordType = String(anime.type || 'TV Series').toLowerCase();
    if (animeTypeFilter === 'movie' || animeTypeFilter === 'movies') {
      if (!recordType.includes('movie')) return false;
    } else if (!recordType.includes(animeTypeFilter)) {
      return false;
    }
  }

  // 8. Status
  const statusFilter = (filters.status || '').trim().toLowerCase();
  if (statusFilter && statusFilter !== 'all' && statusFilter !== 'all status') {
    const recordStatus = String(anime.airing_status || anime.status || '').toLowerCase();
    if (statusFilter === 'airing' || statusFilter === 'ongoing' || statusFilter === 'simulcast') {
      if (!recordStatus.includes('airing') && !recordStatus.includes('ongoing') && !recordStatus.includes('simulcast')) {
        return false;
      }
    } else if (statusFilter === 'upcoming') {
      if (!recordStatus.includes('upcoming')) return false;
    } else if (statusFilter === 'completed' || statusFilter === 'finished') {
      if (
        recordStatus.includes('airing') ||
        recordStatus.includes('ongoing') ||
        recordStatus.includes('upcoming')
      ) {
        return false;
      }
    }
  }

  // 9. Episode Length
  const epLen = (filters.episodeLength || '').trim();
  if (epLen && epLen !== 'any') {
    const eps = Number(anime.episodes_count) || 0;
    if (epLen === '1-13' && (eps < 1 || eps > 13)) return false;
    if (epLen === '14-26' && (eps < 14 || eps > 26)) return false;
    if (epLen === '27-100' && (eps < 27 || eps > 100)) return false;
    if (epLen === '100+' && eps < 100) return false;
  }

  // 10. Min Rating
  if (typeof filters.minRating === 'number' && filters.minRating > 0) {
    const r = Number(anime.rating) || 0;
    if (r < filters.minRating) return false;
  }

  return true;
}

function lookupWeightCaseInsensitive(map: Record<string, number>, candidate: string): { key: string; weight: number } | null {
  const target = candidate.trim().toLowerCase();
  if (!target) return null;
  for (const [k, v] of Object.entries(map)) {
    if (k.toLowerCase() === target) {
      return { key: k, weight: v };
    }
  }
  return null;
}

function pickWeightedCandidate<T extends { weight: number }>(
  items: T[],
  randomFn: () => number
): T {
  const totalWeight = items.reduce((acc, item) => acc + Math.max(0.1, item.weight), 0);
  let target = Math.max(0, Math.min(0.999999, randomFn())) * totalWeight;
  for (const item of items) {
    const w = Math.max(0.1, item.weight);
    if (target <= w) return item;
    target -= w;
  }
  return items[items.length - 1];
}

function getTopEntryKey(map: Record<string, number>): string | null {
  let bestKey: string | null = null;
  let bestWeight = 0;
  for (const [k, v] of Object.entries(map)) {
    if (v > bestWeight) {
      bestWeight = v;
      bestKey = k;
    }
  }
  return bestKey;
}

interface ScoredPickCandidate {
  anime: SearchableAnimeRecord;
  matchScore: number;
  weight: number;
  matchedGenres: string[];
  matchedLanguage: string | null;
  matchedPlatform: string | null;
  matchedStudio: string | null;
}

function buildMatchReason(
  candidate: ScoredPickCandidate,
  options: {
    hasTasteHistory: boolean;
    activeFilters?: ExploreActiveFilters;
    isWildcard: boolean;
  }
): string {
  const activeLangRaw = (options.activeFilters?.language || '').trim();
  const activeLang =
    activeLangRaw && !['all', 'all languages', 'any language'].includes(activeLangRaw.toLowerCase())
      ? normalizeLanguageName(activeLangRaw) || activeLangRaw
      : null;

  if (options.isWildcard) {
    return activeLang ? `Fresh Discovery Pick · ${activeLang} dub` : 'Fresh Discovery Pick';
  }

  const displayLang = activeLang || candidate.matchedLanguage || parseAnimeIndianLanguages(candidate.anime)[0] || null;
  const displayPlatform = candidate.matchedPlatform || parseAnimePlatformsList(candidate.anime)[0] || null;

  if (!options.hasTasteHistory) {
    if (displayLang && displayPlatform) {
      return `Top-rated ${displayLang} dub on ${displayPlatform}`;
    }
    if (displayLang) {
      return `Top-rated ${displayLang} dub pick`;
    }
    return 'Popular high-rated pick for you';
  }

  if (candidate.matchedGenres.length >= 2) {
    return `Matches your ${candidate.matchedGenres[0]} & ${candidate.matchedGenres[1]} taste`;
  }
  if (candidate.matchedGenres.length === 1 && displayLang) {
    return `Matches your ${candidate.matchedGenres[0]} & ${displayLang} taste`;
  }
  if (displayLang && displayPlatform && candidate.matchedPlatform) {
    return `Top-rated ${displayLang} dub on ${displayPlatform}`;
  }
  if (candidate.matchedGenres.length === 1) {
    return `Matches your ${candidate.matchedGenres[0]} taste`;
  }
  if (candidate.matchedStudio) {
    return `From ${candidate.matchedStudio} · Matches your taste`;
  }
  if (displayLang) {
    return `Top-rated ${displayLang} dub pick`;
  }
  return 'Picked for your dub taste';
}

/**
 * Netflix/JioHotstar-style Personalized Smart Recommendation Picker.
 * Evaluates the full published catalog while respecting active Explore filters.
 */
export function pickSmartRandomAnime(options: SmartPickOptions): SmartPickResult {
  const mode = options.mode || 'for_you';
  const randomFn = options.randomFn || Math.random;

  // Deduplicate full catalog by positive numeric ID
  const seenIds = new Set<number>();
  const cleanCatalog: SearchableAnimeRecord[] = [];
  for (const item of options.catalog || []) {
    const idNum = Number(item?.id);
    if (!Number.isInteger(idNum) || idNum <= 0 || seenIds.has(idNum)) continue;
    seenIds.add(idNum);
    cleanCatalog.push(item);
  }

  if (cleanCatalog.length === 0) {
    return {
      anime: null,
      matchScore: 0,
      matchReason: 'No dubbed anime available yet',
      mode,
      isWildcard: false,
      usedFallbackPool: false,
      candidatePoolSize: 0,
    };
  }

  const baseProfile = options.profile || readTasteProfile(options.storage);
  const watchlistIds =
    options.watchlistIds !== undefined
      ? options.watchlistIds
      : readLibraryBookmarkIdsFromStorage(options.storage);
  const mySubscriptions =
    options.mySubscriptions !== undefined
      ? options.mySubscriptions
      : readMyOttsFromStorage(options.storage);

  const effectiveProfile = buildEffectiveTasteProfile(
    baseProfile,
    cleanCatalog,
    watchlistIds,
    mySubscriptions
  );

  const recentSet = new Set(effectiveProfile.recentRandomIds);
  const lastPickedId = effectiveProfile.recentRandomIds[0] ?? null;

  // Step 1: Respect active Explore filters when at least 2 unseen items match;
  // fall back to full catalog only if active filter pool has < 2 unseen items.
  const filteredAll = cleanCatalog.filter((item) =>
    matchesActiveExploreFilters(item, options.activeFilters)
  );
  const filteredUnseen = filteredAll.filter((item) => !recentSet.has(Number(item.id)));

  let candidatePool: SearchableAnimeRecord[] = [];
  let usedFallbackPool = false;

  if (filteredUnseen.length >= 2) {
    candidatePool = filteredUnseen;
  } else if (filteredAll.length >= 2 && lastPickedId !== null) {
    const exclLast = filteredAll.filter((item) => Number(item.id) !== lastPickedId);
    if (exclLast.length >= 2) {
      candidatePool = exclLast;
    }
  }

  if (candidatePool.length === 0) {
    usedFallbackPool = filteredAll.length < cleanCatalog.length;
    const fullUnseen = cleanCatalog.filter((item) => !recentSet.has(Number(item.id)));
    if (fullUnseen.length > 0) {
      candidatePool = fullUnseen;
    } else {
      const fullExclLast =
        lastPickedId !== null
          ? cleanCatalog.filter((item) => Number(item.id) !== lastPickedId)
          : cleanCatalog;
      candidatePool = fullExclLast.length > 0 ? fullExclLast : cleanCatalog;
    }
  }

  // Pure Random mode
  if (mode === 'pure_random') {
    const idx = Math.floor(Math.max(0, Math.min(0.999999, randomFn())) * candidatePool.length);
    const chosen = candidatePool[idx];
    const activeLangRaw = (options.activeFilters?.language || '').trim();
    const activeLang =
      activeLangRaw && !['all', 'all languages', 'any language'].includes(activeLangRaw.toLowerCase())
        ? normalizeLanguageName(activeLangRaw) || activeLangRaw
        : null;
    return {
      anime: chosen,
      matchScore: Number(chosen.rating) || 0,
      matchReason: activeLang ? `Pure Random · ${activeLang} dub` : 'Pure Random Pick',
      mode: 'pure_random',
      isWildcard: false,
      usedFallbackPool,
      candidatePoolSize: candidatePool.length,
    };
  }

  const bookmarkedSet = new Set(watchlistIds.map(Number).filter((n) => Number.isInteger(n) && n > 0));
  const viewedSet = new Set(effectiveProfile.viewedIds);
  const subscriptionSet = new Set(
    mySubscriptions.map((s) => (normalizeCanonicalOttName(s) || s).toLowerCase())
  );

  const hasTasteHistory =
    Object.keys(effectiveProfile.genres).length > 0 ||
    Object.keys(effectiveProfile.studios).length > 0 ||
    Object.keys(effectiveProfile.languages).length > 0 ||
    effectiveProfile.viewedIds.length > 0 ||
    bookmarkedSet.size > 0;

  const activeLangRaw = (options.activeFilters?.language || '').trim();
  const activeLangLower =
    activeLangRaw && !['all', 'all languages', 'any language'].includes(activeLangRaw.toLowerCase())
      ? (normalizeLanguageName(activeLangRaw) || activeLangRaw).toLowerCase()
      : null;

  const scored: ScoredPickCandidate[] = candidatePool.map((anime) => {
    const idNum = Number(anime.id);
    const animeGenres = parseAnimeGenresList(anime);
    const animeLangs = parseAnimeIndianLanguages(anime);
    const animePlatforms = parseAnimePlatformsList(anime);
    const animeStudios = parseAnimeStudiosList(anime);

    let genreScore = 0;
    const matchedGenrePairs: Array<{ name: string; w: number }> = [];
    for (const g of animeGenres) {
      const hit = lookupWeightCaseInsensitive(effectiveProfile.genres, g);
      if (hit) {
        genreScore += Math.min(25, hit.weight * 4.5);
        matchedGenrePairs.push({ name: g, w: hit.weight });
      }
    }
    matchedGenrePairs.sort((a, b) => b.w - a.w);
    const matchedGenres = matchedGenrePairs.map((p) => p.name);

    let langScore = 0;
    let bestLang: string | null = null;
    let bestLangW = 0;
    for (const l of animeLangs) {
      if (activeLangLower && l.toLowerCase() === activeLangLower) {
        langScore += 8;
        if (!bestLang) bestLang = l;
      }
      const hit = lookupWeightCaseInsensitive(effectiveProfile.languages, l);
      if (hit) {
        langScore += Math.min(14, hit.weight * 2.5);
        if (hit.weight > bestLangW) {
          bestLangW = hit.weight;
          bestLang = l;
        }
      }
    }

    let platformScore = 0;
    let bestPlat: string | null = null;
    let bestPlatW = 0;
    for (const p of animePlatforms) {
      const isSubscribed = subscriptionSet.has(p.toLowerCase());
      if (isSubscribed) {
        platformScore += 14;
        if (!bestPlat) bestPlat = p;
      }
      const hit = lookupWeightCaseInsensitive(effectiveProfile.platforms, p);
      if (hit) {
        platformScore += Math.min(10, hit.weight * 1.8);
        if (hit.weight > bestPlatW || isSubscribed) {
          bestPlatW = hit.weight + (isSubscribed ? 10 : 0);
          bestPlat = p;
        }
      }
    }

    let studioScore = 0;
    let bestStudio: string | null = null;
    let bestStudioW = 0;
    for (const s of animeStudios) {
      const hit = lookupWeightCaseInsensitive(effectiveProfile.studios, s);
      if (hit) {
        studioScore += Math.min(12, hit.weight * 2.5);
        if (hit.weight > bestStudioW) {
          bestStudioW = hit.weight;
          bestStudio = s;
        }
      }
    }

    const numericRating = Number(anime.rating) || 0;
    const ratingBoost = numericRating > 0 ? Math.max(0, numericRating - 5.5) * 4.5 : 4;
    const popBoost = Math.min(4, Math.log10(Math.max(1, Number(anime.popularity) || 1)));

    let rawScore = genreScore + langScore + platformScore + studioScore + ratingBoost + popBoost;

    // Strongly deprioritize already bookmarked or recently viewed titles
    if (bookmarkedSet.has(idNum)) {
      rawScore *= 0.12;
    } else if (viewedSet.has(idNum)) {
      rawScore *= 0.42;
    }

    return {
      anime,
      matchScore: Math.round(rawScore * 100) / 100,
      weight: Math.max(0.5, rawScore),
      matchedGenres,
      matchedLanguage: bestLang,
      matchedPlatform: bestPlat,
      matchedStudio: bestStudio,
    };
  });

  // 80/20 Netflix-style Selection
  const topUserGenre = getTopEntryKey(effectiveProfile.genres);
  const rollRatio = Math.max(0, Math.min(0.999999, randomFn()));

  if (hasTasteHistory && rollRatio >= 0.8 && topUserGenre) {
    const topGenreLower = topUserGenre.toLowerCase();
    let wildcardPool = scored.filter((c) => {
      const idNum = Number(c.anime.id);
      const r = Number(c.anime.rating) || 0;
      const genres = parseAnimeGenresList(c.anime).map((g) => g.toLowerCase());
      return !bookmarkedSet.has(idNum) && r >= 7.5 && !genres.includes(topGenreLower);
    });

    if (wildcardPool.length === 0) {
      wildcardPool = scored.filter((c) => {
        const r = Number(c.anime.rating) || 0;
        const genres = parseAnimeGenresList(c.anime).map((g) => g.toLowerCase());
        return r >= 7.5 && !genres.includes(topGenreLower);
      });
    }

    if (wildcardPool.length > 0) {
      const wildcardWeighted = wildcardPool.map((c) => ({
        ...c,
        weight: Math.max(1, (Number(c.anime.rating) || 7.5) * (c.matchedLanguage ? 1.4 : 1)),
      }));
      const picked = pickWeightedCandidate(wildcardWeighted, randomFn);
      return {
        anime: picked.anime,
        matchScore: picked.matchScore,
        matchReason: buildMatchReason(picked, {
          hasTasteHistory,
          activeFilters: options.activeFilters,
          isWildcard: true,
        }),
        mode: 'for_you',
        isWildcard: true,
        usedFallbackPool,
        candidatePoolSize: candidatePool.length,
      };
    }
  }

  const sorted = [...scored].sort((a, b) => b.matchScore - a.matchScore);
  const topSlice = sorted.slice(0, hasTasteHistory ? 20 : 25);
  const chosen = pickWeightedCandidate(topSlice, randomFn);

  return {
    anime: chosen.anime,
    matchScore: chosen.matchScore,
    matchReason: buildMatchReason(chosen, {
      hasTasteHistory,
      activeFilters: options.activeFilters,
      isWildcard: false,
    }),
    mode: 'for_you',
    isWildcard: false,
    usedFallbackPool,
    candidatePoolSize: candidatePool.length,
  };
}
