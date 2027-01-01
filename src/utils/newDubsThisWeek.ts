/**
 * Pure client-side selector for the "New Dubs This Week" horizontal poster strip.
 * Zero extra D1 queries — operates strictly on already-fetched/cached catalog items.
 */

import { filterIndianDubLanguages } from './languages';
import { isEffectivelyAiring } from './animeStatus';
import { normalizeCanonicalOttList } from './ottHub';

export const NEW_DUBS_MIN_ITEMS = 6;
export const NEW_DUBS_MAX_ITEMS = 8;
export const NEW_DUBS_WINDOW_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const LANG_SHORT_CODE: Readonly<Record<string, string>> = {
  Hindi: 'HI',
  Tamil: 'TA',
  Telugu: 'TE',
  Malayalam: 'ML',
  Kannada: 'KN',
  Bengali: 'BN',
  Marathi: 'MR',
  Gujarati: 'GU',
  Punjabi: 'PA',
};

const CANONICAL_LANG_ORDER: Readonly<Record<string, number>> = {
  Hindi: 1,
  Tamil: 2,
  Telugu: 3,
  Malayalam: 4,
  Kannada: 5,
  Bengali: 6,
  Marathi: 7,
  Gujarati: 8,
  Punjabi: 9,
};

export interface NewDubCandidateRecord {
  id: number | string;
  title?: string;
  slug?: string;
  status?: string | null;
  airing_status?: string | null;
  cover_image?: string;
  poster?: string;
  posterUrl?: string;
  poster_url?: string;
  image?: string;
  rating?: number | string | null;
  year?: number | string | null;
  releaseYear?: number | string | null;
  languages?: string | string[] | null;
  platform?: string | string[] | null;
  platforms?: string[] | null;
  platforms_data?: unknown;
  streaming_partners?: unknown;
  updated_at?: string | null;
  updatedAt?: string | null;
  created_at?: string | null;
  createdAt?: string | null;
  last_verified_at?: string | null;
  lastVerifiedAt?: string | null;
  added_at?: string | null;
  addedAt?: string | null;
}

export interface NewDubStripItem<T extends NewDubCandidateRecord = NewDubCandidateRecord> {
  anime: T;
  id: string;
  title: string;
  posterSrc: string;
  dubLanguages: string[];
  compactLangLabel: string;
  timestampMs: number;
  isWithinWeek: boolean;
  isAiring: boolean;
  badgeLabel: 'NEW';
  pillLabel: 'AIRING' | 'NEW DUB';
  primaryPlatformLabel: string;
  extraPlatformCount: number;
  recencyLabel: string;
}

function compactOttBadge(name: string): string {
  const clean = String(name || '').trim();
  const lower = clean.toLowerCase();
  if (lower === 'amazon mx player' || lower === 'mx player') return 'MX Player';
  if (lower.includes('muse india')) return 'Muse India';
  if (lower.includes('ani-one')) return 'Ani-One';
  if (lower === 'amazon prime video' || lower === 'amazon prime') return 'Prime Video';
  return clean;
}

export interface SelectNewDubsOptions {
  maxItems?: number;
  nowMs?: number;
  preferredLanguage?: string;
}

/**
 * Extracts the freshest valid epoch-ms timestamp present on a cached catalog item.
 */
export function parseAnimeRecencyMs(item: NewDubCandidateRecord | null | undefined): number {
  if (!item || typeof item !== 'object') return 0;
  const candidates = [
    item.updated_at,
    item.updatedAt,
    item.added_at,
    item.addedAt,
    item.created_at,
    item.createdAt,
    item.last_verified_at,
    item.lastVerifiedAt,
  ];
  let best = 0;
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > best) {
      best = parsed;
    }
  }
  return best;
}

export function extractPosterUrl(item: NewDubCandidateRecord | null | undefined): string {
  if (!item || typeof item !== 'object') return '';
  const raw =
    item.cover_image ||
    item.posterUrl ||
    item.poster_url ||
    item.poster ||
    item.image ||
    '';
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed === '/logo.png' || trimmed.endsWith('/logo.png')) {
    return '';
  }
  return trimmed;
}

export function orderIndianDubLanguages(rawLanguages: unknown): string[] {
  const filtered = filterIndianDubLanguages(rawLanguages);
  return [...filtered].sort(
    (a, b) => (CANONICAL_LANG_ORDER[a] ?? 99) - (CANONICAL_LANG_ORDER[b] ?? 99)
  );
}

/**
 * Compact code summary matching Explore card style: e.g. "HI · TA · TE +2".
 */
export function formatCompactDubCodes(rawLanguages: unknown, maxVisible = 3): string {
  const ordered = orderIndianDubLanguages(rawLanguages);
  if (ordered.length === 0) return 'DUB';
  const codes = ordered.map(
    (lang) => LANG_SHORT_CODE[lang] || lang.slice(0, 2).toUpperCase()
  );
  const shown = codes.slice(0, Math.max(1, maxVisible));
  const extra = codes.length - shown.length;
  return extra > 0 ? `${shown.join(' · ')} +${extra}` : shown.join(' · ');
}

export function formatRecencyLabel(timestampMs: number, nowMs: number): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return 'Recent drop';
  const diffMs = Math.max(0, nowMs - timestampMs);
  const diffHours = Math.floor(diffMs / (60 * 60 * 1000));
  if (diffHours < 1) return 'Just added';
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffMs / MS_PER_DAY);
  if (diffDays === 1) return '1d ago';
  if (diffDays <= NEW_DUBS_WINDOW_DAYS) return `${diffDays}d ago`;
  return 'Recent drop';
}

function mergeRicherAnime<T extends NewDubCandidateRecord>(existing: T, incoming: T): T {
  const existingPoster = extractPosterUrl(existing);
  const incomingPoster = extractPosterUrl(incoming);
  const existingTs = parseAnimeRecencyMs(existing);
  const incomingTs = parseAnimeRecencyMs(incoming);
  const base = existingPoster || !incomingPoster ? existing : incoming;
  return {
    ...base,
    cover_image: existingPoster || incomingPoster || base.cover_image,
    languages: base.languages || incoming.languages,
    platform: base.platform || incoming.platform,
    updated_at:
      incomingTs > existingTs
        ? (incoming.updated_at ?? incoming.updatedAt ?? base.updated_at)
        : base.updated_at,
  } as T;
}

/**
 * Selects the 6–8 most recently added/updated dubbed titles from an already-cached catalog pool.
 * Sorting matches AniDub India's `recently_added` convention:
 * freshest timestamp descending (when present), then numeric `id` descending.
 */
export function selectNewDubsThisWeek<T extends NewDubCandidateRecord>(
  catalogItems: readonly T[] | null | undefined,
  options: SelectNewDubsOptions = {}
): NewDubStripItem<T>[] {
  if (!Array.isArray(catalogItems) || catalogItems.length === 0) return [];

  const maxItems = Math.max(
    1,
    Math.min(NEW_DUBS_MAX_ITEMS, Math.floor(options.maxItems ?? NEW_DUBS_MAX_ITEMS))
  );
  const nowMs =
    typeof options.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
  const preferredLang = (options.preferredLanguage || '').trim().toLowerCase();
  const hasLangFilter = Boolean(preferredLang && preferredLang !== 'all');

  // 1. Deduplicate by id while keeping the richest cached record
  const byId = new Map<string, T>();
  for (const raw of catalogItems) {
    if (!raw || typeof raw !== 'object') continue;
    const title = String(raw.title || '').trim();
    if (!title) continue;
    const idKey = String(raw.id ?? raw.slug ?? title).trim();
    if (!idKey) continue;
    const existing = byId.get(idKey);
    byId.set(idKey, existing ? mergeRicherAnime(existing, raw) : raw);
  }

  const allEntries: NewDubStripItem<T>[] = [];
  for (const [id, anime] of byId.entries()) {
    const dubLanguages = orderIndianDubLanguages(anime.languages);
    const timestampMs = parseAnimeRecencyMs(anime);
    const isWithinWeek =
      timestampMs > 0 && nowMs - timestampMs <= NEW_DUBS_WINDOW_DAYS * MS_PER_DAY;
    const isAiring = isEffectivelyAiring(anime as Record<string, unknown>);
    const normalizedPlatforms = normalizeCanonicalOttList(anime as Record<string, unknown>);
    const primaryPlatformLabel =
      normalizedPlatforms.length > 0 ? compactOttBadge(normalizedPlatforms[0]) : '';
    const extraPlatformCount =
      normalizedPlatforms.length > 1 ? normalizedPlatforms.length - 1 : 0;

    allEntries.push({
      anime,
      id,
      title: String(anime.title || '').trim(),
      posterSrc: extractPosterUrl(anime),
      dubLanguages,
      compactLangLabel: formatCompactDubCodes(dubLanguages, 3),
      timestampMs,
      isWithinWeek,
      isAiring,
      badgeLabel: 'NEW',
      pillLabel: isAiring ? 'AIRING' : 'NEW DUB',
      primaryPlatformLabel,
      extraPlatformCount,
      recencyLabel: formatRecencyLabel(timestampMs, nowMs),
    });
  }

  if (allEntries.length === 0) return [];

  // 2. Prefer dubbed titles when the pool contains them
  const dubbedEntries = allEntries.filter((entry) => entry.dubLanguages.length > 0);
  const basePool = dubbedEntries.length > 0 ? dubbedEntries : allEntries;

  // 3. Sort: freshest valid timestamp desc -> numeric id desc -> title asc
  const sortEntries = (list: NewDubStripItem<T>[]) =>
    [...list].sort((a, b) => {
      if (a.timestampMs !== b.timestampMs) {
        return b.timestampMs - a.timestampMs;
      }
      const idDiff = (Number(b.anime.id) || 0) - (Number(a.anime.id) || 0);
      if (idDiff !== 0) return idDiff;
      return a.title.toLowerCase().localeCompare(b.title.toLowerCase());
    });

  if (hasLangFilter) {
    const langMatches = basePool.filter((entry) =>
      entry.dubLanguages.some((l) => l.toLowerCase() === preferredLang)
    );
    if (langMatches.length > 0) {
      return sortEntries(langMatches).slice(0, maxItems);
    }
  }

  return sortEntries(basePool).slice(0, maxItems);
}
