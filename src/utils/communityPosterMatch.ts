import { proxyUrl } from './imgbb';

export interface PosterLookupInput {
  id?: string | number | null;
  slug?: string | null;
  title?: string | null;
  image?: string | null;
}

export interface PosterFallbackStyle {
  gradient: string;
  monogram: string;
}

const FALLBACK_GRADIENTS: readonly string[] = [
  'from-indigo-600/85 via-violet-600/75 to-fuchsia-600/80',
  'from-rose-600/85 via-orange-500/75 to-amber-500/80',
  'from-emerald-600/85 via-teal-600/75 to-cyan-600/80',
  'from-sky-600/85 via-blue-600/75 to-indigo-600/80',
  'from-amber-600/85 via-rose-600/75 to-pink-600/80',
  'from-purple-600/85 via-indigo-600/75 to-sky-600/80',
];

function normalizeTitleKey(raw?: string | null): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/\b(season|s)\s*\d+\b/gi, '')
    .replace(/\b(ep|episode)\s*\d+\b/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractRawCatalogImage(item: any): string | null {
  if (!item || typeof item !== 'object') return null;
  const candidate =
    item.cover_image ||
    item.cover_url ||
    item.image ||
    item.poster_url ||
    item.posterUrl ||
    item.banner_image ||
    '';
  const trimmed = String(candidate || '').trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Matches an attached anime (by id, slug, or title) against the loaded catalog
 * and returns the proxied real anime poster URL if available.
 */
export function resolveCatalogAnimePoster(
  catalogList: any[] | undefined | null,
  input: PosterLookupInput
): string | null {
  if (input.image && String(input.image).trim().length > 0) {
    return proxyUrl(String(input.image).trim()) || String(input.image).trim();
  }

  if (!Array.isArray(catalogList) || catalogList.length === 0) {
    return null;
  }

  const targetId = input.id !== undefined && input.id !== null ? String(input.id).trim() : '';
  const targetSlug = String(input.slug || '').trim().toLowerCase();
  const targetTitleExact = String(input.title || '').trim().toLowerCase();
  const targetTitleNormalized = normalizeTitleKey(input.title);

  // 1. Exact ID or Slug match
  if (targetId || targetSlug) {
    const exactMatch = catalogList.find((item) => {
      if (!item) return false;
      if (targetId && String(item.id) === targetId) return true;
      if (targetSlug && String(item.slug || '').toLowerCase() === targetSlug) return true;
      return false;
    });
    const exactImg = extractRawCatalogImage(exactMatch);
    if (exactImg) return proxyUrl(exactImg) || exactImg;
  }

  // 2. Exact title match
  if (targetTitleExact) {
    const titleMatch = catalogList.find(
      (item) => String(item?.title || item?.name || '').trim().toLowerCase() === targetTitleExact
    );
    const img = extractRawCatalogImage(titleMatch);
    if (img) return proxyUrl(img) || img;
  }

  // 3. Normalized / prefix / contains fuzzy match (e.g. "Solo Leveling Season 2" -> "Solo Leveling")
  if (targetTitleNormalized.length >= 3) {
    const fuzzyMatch = catalogList.find((item) => {
      const candidateNorm = normalizeTitleKey(item?.title || item?.name);
      if (!candidateNorm || candidateNorm.length < 3) return false;
      return (
        candidateNorm === targetTitleNormalized ||
        candidateNorm.startsWith(targetTitleNormalized) ||
        targetTitleNormalized.startsWith(candidateNorm) ||
        (targetTitleNormalized.length >= 5 && candidateNorm.includes(targetTitleNormalized)) ||
        (candidateNorm.length >= 5 && targetTitleNormalized.includes(candidateNorm))
      );
    });
    const img = extractRawCatalogImage(fuzzyMatch);
    if (img) return proxyUrl(img) || img;
  }

  return null;
}

/**
 * Finds the matching anime object from the catalog by id, slug, or title.
 */
export function findMatchingCatalogAnime(
  catalogList: any[] | undefined | null,
  queryOrLookup?:
    | string
    | null
    | {
        animeId?: string | number | null;
        id?: string | number | null;
        title?: string | null;
        slug?: string | null;
      },
  queryId?: string | number | null
): any | null {
  if (!Array.isArray(catalogList) || catalogList.length === 0) return null;

  const isObj = queryOrLookup !== null && typeof queryOrLookup === 'object';
  const rawTitle = isObj ? queryOrLookup?.title : queryOrLookup;
  const rawId = isObj ? (queryOrLookup?.id ?? queryOrLookup?.animeId) : queryId;
  const rawSlug = isObj ? queryOrLookup?.slug : null;

  const targetId = rawId !== undefined && rawId !== null ? String(rawId).trim() : '';
  const targetSlug = rawSlug ? String(rawSlug).trim().toLowerCase() : '';
  const targetTitleExact = String(rawTitle || '').trim().toLowerCase();
  const targetTitleNormalized = normalizeTitleKey(rawTitle);

  if (targetId || targetSlug) {
    const byIdOrSlug = catalogList.find((item) => {
      if (!item) return false;
      if (targetId && String(item.id) === targetId) return true;
      if (targetSlug && String(item.slug || '').toLowerCase() === targetSlug) return true;
      return false;
    });
    if (byIdOrSlug) return byIdOrSlug;
  }
  if (targetTitleExact) {
    const byTitle = catalogList.find(
      (item) => String(item?.title || item?.name || '').trim().toLowerCase() === targetTitleExact
    );
    if (byTitle) return byTitle;
  }
  if (targetTitleNormalized.length >= 3) {
    const fuzzy = catalogList.find((item) => {
      const candidateNorm = normalizeTitleKey(item?.title || item?.name);
      if (!candidateNorm || candidateNorm.length < 3) return false;
      return (
        candidateNorm === targetTitleNormalized ||
        candidateNorm.startsWith(targetTitleNormalized) ||
        targetTitleNormalized.startsWith(candidateNorm) ||
        (targetTitleNormalized.length >= 5 && candidateNorm.includes(targetTitleNormalized)) ||
        (candidateNorm.length >= 5 && targetTitleNormalized.includes(candidateNorm))
      );
    });
    if (fuzzy) return fuzzy;
  }
  return null;
}

/**
 * Deterministic stylized gradient & 2-letter monogram fallback when no poster image is available.
 */
export function getPosterFallbackGradient(title?: string | null): PosterFallbackStyle {
  const clean = String(title || 'Anime').trim();
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  const gradient = FALLBACK_GRADIENTS[hash % FALLBACK_GRADIENTS.length];
  const words = clean.split(/\s+/).filter(Boolean);
  const monogram =
    words.length >= 2
      ? `${words[0][0]}${words[1][0]}`.toUpperCase()
      : clean.slice(0, 2).toUpperCase() || 'AN';

  return { gradient, monogram };
}

export interface GroupableChatMessage {
  user: string;
  isSelf?: boolean;
  room?: string;
}

/**
 * Telegram-style message grouping: returns true when two consecutive messages
 * are sent by the same user on the same side in the same room.
 */
export function shouldGroupChatMessages(
  prev: GroupableChatMessage | null | undefined,
  curr: GroupableChatMessage | null | undefined
): boolean {
  if (!prev || !curr) return false;
  if (Boolean(prev.isSelf) !== Boolean(curr.isSelf)) return false;
  if (prev.room && curr.room && prev.room !== curr.room) return false;
  const prevUser = String(prev.user || '').replace(/^@+/, '').trim().toLowerCase();
  const currUser = String(curr.user || '').replace(/^@+/, '').trim().toLowerCase();
  return Boolean(prevUser) && prevUser === currUser;
}

export interface CountdownParts {
  hours: string;
  minutes: string;
  seconds: string;
}

/**
 * Splits a countdown in seconds into zero-padded tabular parts (HH, MM, SS).
 */
export function splitCountdownParts(totalSeconds: number): CountdownParts {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return {
    hours: String(hrs).padStart(2, '0'),
    minutes: String(mins).padStart(2, '0'),
    seconds: String(secs).padStart(2, '0'),
  };
}
