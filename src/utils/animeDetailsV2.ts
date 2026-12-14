/**
 * Pure domain logic, validators, and safe URL parsers for AniDub India — Anime Details 2.0 (Phase 2).
 *
 * Covers:
 * - Regional 5-Slider Dub Quality Reviews (scoring, validation, real aggregates)
 * - Anime Universe & Smart Watch Order sorting
 * - Verified Characters & Indian Voice Actors grouping
 * - Strict YouTube official trailer parsing & privacy-enhanced embed URL construction
 */

import { sanitizePlainText } from './securitySanitizer';

export interface DubReviewScores {
  voice_acting: number;
  voice_casting: number;
  translation_quality: number;
  lip_sync: number;
  emotional_delivery: number;
}

export type DubReviewDimensionKey = keyof DubReviewScores;

export interface DubReviewDimensionMeta {
  key: DubReviewDimensionKey;
  label: string;
  shortLabel: string;
  description: string;
}

export const DUB_REVIEW_DIMENSIONS: readonly DubReviewDimensionMeta[] = [
  {
    key: 'voice_acting',
    label: 'Voice Acting',
    shortLabel: 'Acting',
    description: 'Performance energy, clarity, and consistency',
  },
  {
    key: 'voice_casting',
    label: 'Voice Casting',
    shortLabel: 'Casting',
    description: 'How well voices match each character',
  },
  {
    key: 'translation_quality',
    label: 'Translation Quality',
    shortLabel: 'Script',
    description: 'Natural Indian localization and dialogue flow',
  },
  {
    key: 'lip_sync',
    label: 'Lip Sync',
    shortLabel: 'Lip Sync',
    description: 'Timing alignment with mouth movements',
  },
  {
    key: 'emotional_delivery',
    label: 'Emotional Delivery',
    shortLabel: 'Emotion',
    description: 'Impact during dramatic and comedic scenes',
  },
] as const;

export interface DubReviewRecord extends DubReviewScores {
  id: number;
  anime_id: string;
  user_id?: string;
  user_name: string;
  dub_language: string;
  overall_score: number;
  review_text: string | null;
  has_spoilers: boolean;
  status: 'published' | 'hidden' | 'flagged';
  is_owner?: boolean;
  created_at: string;
  updated_at: string;
}

export interface DubReviewAggregate {
  count: number;
  overall: number | null;
  voice_acting: number | null;
  voice_casting: number | null;
  translation_quality: number | null;
  lip_sync: number | null;
  emotional_delivery: number | null;
}

export interface FranchiseLinkItem {
  id?: number;
  franchise_key: string;
  anime_id: string;
  relation_label: string;
  watch_order: number;
  note: string | null;
  title: string;
  slug?: string;
  poster?: string;
  release_year?: number;
  status?: string;
  episodes_count?: number;
  languages?: string[];
  is_current?: boolean;
}

export interface VerifiedCastEntry {
  id: number;
  anime_id: string;
  character_name: string;
  role: string;
  voice_actor_name: string;
  dub_language: string;
  character_image: string | null;
  actor_image: string | null;
  verified: boolean;
  updated_at?: string;
}

export interface OfficialTrailerInfo {
  videoId: string;
  embedUrl: string;
  thumbnailUrl: string;
  watchUrl: string;
}

export interface AnimeUserRatingRecord {
  id: number;
  anime_id: string;
  user_name: string;
  rating: number;
  review_text: string;
  has_spoilers: boolean;
  is_owner?: boolean;
  created_at: string;
  updated_at: string;
}

export interface CurrentUserAnimeRating {
  id: number;
  rating: number;
  review_text: string;
  has_spoilers: boolean;
  created_at: string;
  updated_at: string;
}

export interface AnimeUserRatingsData {
  tableReady: boolean;
  anime_id: string;
  averageRating: number | null;
  totalRatings: number;
  distribution: Record<number, number>;
  currentUserRating: CurrentUserAnimeRating | null;
  reviews: AnimeUserRatingRecord[];
}

export function isMissingDetailsV2TableError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    msg.includes('no such table') ||
    msg.includes('dub_reviews') ||
    msg.includes('anime_franchise_links') ||
    msg.includes('anime_cast_entries') ||
    msg.includes('anime_user_ratings')
  );
}

function roundOneDecimal(val: number): number {
  return Math.round(val * 10) / 10;
}

/**
 * Validates that a score is a finite number between 1 and 10 in exact 0.5 increments.
 */
export function isValidHalfPointScore(raw: unknown): boolean {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return false;
  if (typeof raw === 'string' && raw.trim() === '') return false;
  const num = typeof raw === 'number' ? raw : Number(raw);
  return (
    Number.isFinite(num) &&
    num >= 1 &&
    num <= 10 &&
    Math.abs(num * 2 - Math.round(num * 2)) < 1e-9
  );
}

/**
 * Parses a score strictly as a 1–10 value in 0.5 increments, or returns null if invalid.
 */
export function parseHalfPointScore(raw: unknown): number | null {
  if (!isValidHalfPointScore(raw)) return null;
  const num = Number(raw);
  return Math.round(num * 2) / 2;
}

/**
 * Clamps any numeric rating into [1, 10] and snaps to the nearest 0.5 step.
 */
export function normalizeHalfPointScore(raw: unknown, fallback = 8): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.max(1, Math.min(10, num));
  return Math.round(clamped * 2) / 2;
}

/**
 * Formats a rating cleanly: whole numbers render without trailing `.0` (e.g., `9`),
 * while decimal values render to 1 decimal place (e.g., `8.5`).
 */
export function formatRatingScore(score: number): string {
  const num = Number(score);
  if (!Number.isFinite(num)) return '0';
  const rounded = roundOneDecimal(num);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * Splits a 1–10 half-point score into its whole-number base button (1–10),
 * whether the `+0.5` toggle is active, and whether `+0.5` is allowed (disabled at 10).
 */
export function decomposeHalfPointScore(score: number): {
  snapped: number;
  base: number;
  hasHalf: boolean;
  canToggleHalf: boolean;
} {
  const snapped = normalizeHalfPointScore(score, 8);
  const base = Math.floor(snapped);
  const hasHalf = Math.abs(snapped - base - 0.5) < 1e-9;
  return {
    snapped,
    base,
    hasHalf,
    canToggleHalf: base < 10,
  };
}

/**
 * Toggles +0.5 on/off for the current score, clamping at 10 so scores never exceed 10.
 */
export function toggleHalfPointOnScore(score: number): number {
  const { base, hasHalf, canToggleHalf } = decomposeHalfPointScore(score);
  if (!canToggleHalf) return 10;
  return hasHalf ? base : base + 0.5;
}

/**
 * Computes deterministic 1-decimal overall dub quality score across all 5 criteria.
 */
export function computeOverallDubScore(scores: DubReviewScores): number {
  const sum =
    scores.voice_acting +
    scores.voice_casting +
    scores.translation_quality +
    scores.lip_sync +
    scores.emotional_delivery;
  return roundOneDecimal(sum / 5);
}

/**
 * Human-readable verdict label for a 1–10 dub rating score using numeric ranges
 * so half-point values (e.g. 8.5, 9.5) always map accurately.
 */
export function getDubScoreVerdictLabel(score: number): string {
  const num = Number(score);
  if (!Number.isFinite(num)) return 'Decent';
  if (num >= 9) return 'Masterpiece';
  if (num >= 8) return 'Great Dub';
  if (num >= 7) return 'Good Dub';
  if (num >= 5) return 'Decent';
  if (num >= 3) return 'Fair';
  return 'Poor';
}

/**
 * Maps a single quick rating score (1–10 in 0.5 increments) uniformly across all 5 dub quality dimensions
 * so existing backend endpoints, D1 schema, and Community Dub Score breakdowns work seamlessly.
 */
export function buildQuickDubScores(quickScore: number): DubReviewScores {
  const normalized = normalizeHalfPointScore(quickScore, 8);
  return {
    voice_acting: normalized,
    voice_casting: normalized,
    translation_quality: normalized,
    lip_sync: normalized,
    emotional_delivery: normalized,
  };
}

const LOCAL_DUB_REVIEWS_STORAGE_KEY = 'anidub_local_dub_reviews_v1';

export function readLocalDubReviewsForAnime(
  animeId: string | number,
  storage?: Pick<Storage, 'getItem'> | null
): DubReviewRecord[] {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!store) return [];
  try {
    const raw = store.getItem(LOCAL_DUB_REVIEWS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const list = parsed?.[String(animeId)];
    if (!Array.isArray(list)) return [];
    return list.map((item: any) => ({
      ...item,
      is_owner: true,
      status: 'published',
    }));
  } catch {
    return [];
  }
}

export function upsertLocalDubReviewForAnime(
  animeId: string | number,
  payload: {
    dub_language: string;
    voice_acting: number;
    voice_casting: number;
    translation_quality: number;
    lip_sync: number;
    emotional_delivery: number;
    review_text?: string;
    has_spoilers?: boolean;
  },
  userName = 'You',
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
): DubReviewRecord[] {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  const animeKey = String(animeId);
  const existingList = readLocalDubReviewsForAnime(animeKey, store);
  const nowIso = new Date().toISOString();
  const scores: DubReviewScores = {
    voice_acting: normalizeHalfPointScore(payload.voice_acting, 8),
    voice_casting: normalizeHalfPointScore(payload.voice_casting, 8),
    translation_quality: normalizeHalfPointScore(payload.translation_quality, 8),
    lip_sync: normalizeHalfPointScore(payload.lip_sync, 8),
    emotional_delivery: normalizeHalfPointScore(payload.emotional_delivery, 8),
  };
  const overall_score = computeOverallDubScore(scores);
  const langLower = payload.dub_language.trim().toLowerCase();
  const existingIdx = existingList.findIndex(
    (r) => r.dub_language.trim().toLowerCase() === langLower
  );

  const record: DubReviewRecord = {
    id: existingIdx >= 0 ? existingList[existingIdx].id : -(Date.now() % 100000000),
    anime_id: animeKey,
    user_name: userName,
    dub_language: payload.dub_language.trim(),
    ...scores,
    overall_score,
    review_text: payload.review_text?.trim() ? payload.review_text.trim() : null,
    has_spoilers: Boolean(payload.has_spoilers),
    status: 'published',
    is_owner: true,
    created_at: existingIdx >= 0 ? existingList[existingIdx].created_at : nowIso,
    updated_at: nowIso,
  };

  const nextList =
    existingIdx >= 0
      ? existingList.map((item, idx) => (idx === existingIdx ? record : item))
      : [record, ...existingList];

  if (store) {
    try {
      const raw = store.getItem(LOCAL_DUB_REVIEWS_STORAGE_KEY);
      const allMap = raw ? JSON.parse(raw) : {};
      allMap[animeKey] = nextList;
      store.setItem(LOCAL_DUB_REVIEWS_STORAGE_KEY, JSON.stringify(allMap));
    } catch {
      // ignore storage quota errors
    }
  }

  return nextList;
}

export function deleteLocalDubReviewForAnime(
  animeId: string | number,
  reviewId: number,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
): DubReviewRecord[] {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  const animeKey = String(animeId);
  const existingList = readLocalDubReviewsForAnime(animeKey, store);
  const nextList = existingList.filter((r) => r.id !== reviewId);
  if (store) {
    try {
      const raw = store.getItem(LOCAL_DUB_REVIEWS_STORAGE_KEY);
      const allMap = raw ? JSON.parse(raw) : {};
      allMap[animeKey] = nextList;
      store.setItem(LOCAL_DUB_REVIEWS_STORAGE_KEY, JSON.stringify(allMap));
    } catch {
      // ignore
    }
  }
  return nextList;
}

export function mergeRemoteAndLocalDubReviews(
  remoteReviews: DubReviewRecord[],
  localReviews: DubReviewRecord[]
): DubReviewRecord[] {
  if (!localReviews.length) return remoteReviews;
  const remoteOwnerLangs = new Set(
    remoteReviews
      .filter((r) => r.is_owner)
      .map((r) => r.dub_language.trim().toLowerCase())
  );
  const uniqueLocal = localReviews.filter(
    (local) => !remoteOwnerLangs.has(local.dub_language.trim().toLowerCase())
  );
  return [...uniqueLocal, ...remoteReviews];
}

/**
 * Validates and sanitizes incoming regional 5-slider dub review payload.
 */
export function validateDubReviewPayload(input: Record<string, unknown>): {
  ok: true;
  data: DubReviewScores & {
    dub_language: string;
    overall_score: number;
    review_text: string | null;
    has_spoilers: number;
  };
} | {
  ok: false;
  error: string;
} {
  const dubLanguage = sanitizePlainText(input.dub_language, 40);
  if (!dubLanguage || dubLanguage.length > 40) {
    return { ok: false, error: 'Please select a valid dub language.' };
  }

  const parseScore = (raw: unknown, label: string): number | string => {
    const parsed = parseHalfPointScore(raw);
    if (parsed === null) {
      return `${label} score must be between 1 and 10 in 0.5 increments.`;
    }
    return parsed;
  };

  const voice_acting = parseScore(input.voice_acting, 'Voice Acting');
  if (typeof voice_acting === 'string') return { ok: false, error: voice_acting };

  const voice_casting = parseScore(input.voice_casting, 'Voice Casting');
  if (typeof voice_casting === 'string') return { ok: false, error: voice_casting };

  const translation_quality = parseScore(input.translation_quality, 'Translation Quality');
  if (typeof translation_quality === 'string') return { ok: false, error: translation_quality };

  const lip_sync = parseScore(input.lip_sync, 'Lip Sync');
  if (typeof lip_sync === 'string') return { ok: false, error: lip_sync };

  const emotional_delivery = parseScore(input.emotional_delivery, 'Emotional Delivery');
  if (typeof emotional_delivery === 'string') return { ok: false, error: emotional_delivery };

  const rawInputText = typeof input.review_text === 'string' ? input.review_text.trim() : '';
  if (rawInputText.length > 2000) {
    return { ok: false, error: 'Review text must be 2000 characters or fewer.' };
  }
  const rawText = sanitizePlainText(rawInputText, 2000);

  const autoSpoiler = rawText.length > 0 && /spoiler|dies|death|ending|betray|final boss/i.test(rawText);
  const hasSpoilers = Boolean(input.has_spoilers) || autoSpoiler ? 1 : 0;

  const scores: DubReviewScores = {
    voice_acting,
    voice_casting,
    translation_quality,
    lip_sync,
    emotional_delivery,
  };

  return {
    ok: true,
    data: {
      dub_language: dubLanguage,
      ...scores,
      overall_score: computeOverallDubScore(scores),
      review_text: rawText.length > 0 ? rawText : null,
      has_spoilers: hasSpoilers,
    },
  };
}

/**
 * Computes strictly honest aggregate scores from real published reviews.
 * Returns null averages when zero reviews exist (never invents fake scores).
 */
export function computeDubReviewAggregates(reviews: DubReviewRecord[]): DubReviewAggregate {
  const published = reviews.filter((r) => r.status === 'published');
  if (published.length === 0) {
    return {
      count: 0,
      overall: null,
      voice_acting: null,
      voice_casting: null,
      translation_quality: null,
      lip_sync: null,
      emotional_delivery: null,
    };
  }

  const n = published.length;
  const avg = (picker: (r: DubReviewRecord) => number) =>
    roundOneDecimal(published.reduce((sum, item) => sum + picker(item), 0) / n);

  return {
    count: n,
    overall: avg((r) => Number(r.overall_score) || computeOverallDubScore(r)),
    voice_acting: avg((r) => r.voice_acting),
    voice_casting: avg((r) => r.voice_casting),
    translation_quality: avg((r) => r.translation_quality),
    lip_sync: avg((r) => r.lip_sync),
    emotional_delivery: avg((r) => r.emotional_delivery),
  };
}

/**
 * Computes per-language breakdown map from published dub reviews.
 */
export function computeDubReviewAggregatesByLanguage(
  reviews: DubReviewRecord[]
): Record<string, DubReviewAggregate> {
  const grouped = new Map<string, DubReviewRecord[]>();
  for (const rev of reviews) {
    if (rev.status !== 'published') continue;
    const lang = rev.dub_language.trim();
    if (!lang) continue;
    const list = grouped.get(lang) || [];
    list.push(rev);
    grouped.set(lang, list);
  }
  const result: Record<string, DubReviewAggregate> = {};
  for (const [lang, list] of grouped.entries()) {
    result[lang] = computeDubReviewAggregates(list);
  }
  return result;
}

/**
 * Strictly extracts a verified 11-character YouTube video ID from official YouTube URLs.
 * Rejects non-YouTube hosts, javascript:, data:, and arbitrary embed URLs.
 */
const YOUTUBE_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

export function extractOfficialYouTubeVideoId(rawInput: unknown): string | null {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (YOUTUBE_VIDEO_ID_RE.test(trimmed)) {
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  let candidate: string | null = null;
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    candidate = parsed.pathname.replace(/^\/+/, '').split('/')[0] || null;
  } else if (parsed.pathname === '/watch') {
    candidate = parsed.searchParams.get('v');
  } else if (
    parsed.pathname.startsWith('/embed/') ||
    parsed.pathname.startsWith('/shorts/') ||
    parsed.pathname.startsWith('/live/')
  ) {
    candidate = parsed.pathname.split('/')[2] || null;
  }

  if (candidate && YOUTUBE_VIDEO_ID_RE.test(candidate)) {
    return candidate;
  }
  return null;
}

export function buildOfficialTrailerInfo(rawInput: unknown): OfficialTrailerInfo | null {
  const videoId = extractOfficialYouTubeVideoId(rawInput);
  if (!videoId) return null;
  return {
    videoId,
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0`,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

export function resolveOfficialTrailerFromAnime(
  anime: Record<string, any> | null | undefined
): OfficialTrailerInfo | null {
  if (!anime) return null;
  const candidates = [
    anime.trailerUrl,
    anime.trailer_url,
    anime.trailerYoutubeId,
    anime.trailer_youtube_id,
    anime.youtube_trailer,
    anime.trailer,
  ];
  for (const candidate of candidates) {
    const resolved = buildOfficialTrailerInfo(candidate);
    if (resolved) return resolved;
  }
  return null;
}

/**
 * Sorts Anime Universe entries strictly by watch_order ascending, then release_year.
 */
export function sortSmartWatchOrderEntries(
  entries: FranchiseLinkItem[],
  currentAnimeId?: string | number
): FranchiseLinkItem[] {
  const currentStr = currentAnimeId !== undefined ? String(currentAnimeId) : null;
  return [...entries]
    .sort((a, b) => {
      if (a.watch_order !== b.watch_order) return a.watch_order - b.watch_order;
      return (a.release_year || 9999) - (b.release_year || 9999);
    })
    .map((entry) => ({
      ...entry,
      is_current: currentStr !== null ? String(entry.anime_id) === currentStr : entry.is_current,
    }));
}

/**
 * Groups verified cast entries by dub language, ordering Main roles ahead of Supporting roles.
 */
export function groupVerifiedCastByLanguage(
  entries: VerifiedCastEntry[]
): { languages: string[]; byLanguage: Record<string, VerifiedCastEntry[]> } {
  const roleWeight = (role: string) => {
    const r = role.toLowerCase();
    if (r.includes('main')) return 1;
    if (r.includes('support')) return 2;
    return 3;
  };

  const langPriority: Record<string, number> = {
    Tamil: 1,
    Hindi: 2,
    Telugu: 3,
    Malayalam: 4,
    Kannada: 5,
    Bengali: 6,
  };

  const byLanguage: Record<string, VerifiedCastEntry[]> = {};
  for (const entry of entries) {
    if (!entry.verified) continue;
    const lang = String(entry.dub_language || '').trim();
    if (!lang) continue;
    if (!byLanguage[lang]) byLanguage[lang] = [];
    byLanguage[lang].push(entry);
  }

  for (const lang of Object.keys(byLanguage)) {
    byLanguage[lang].sort((a, b) => {
      const rw = roleWeight(a.role) - roleWeight(b.role);
      if (rw !== 0) return rw;
      return a.character_name.localeCompare(b.character_name);
    });
  }

  const languages = Object.keys(byLanguage).sort(
    (a, b) => (langPriority[a] ?? 99) - (langPriority[b] ?? 99) || a.localeCompare(b)
  );

  return { languages, byLanguage };
}

/**
 * Validates optional external HTTPS portrait URLs for cast entries (blocks javascript:/data:/http:).
 */
export function sanitizeOptionalHttpsImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host === '169.254.169.254'
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function createEmptyRatingDistribution(): Record<number, number> {
  return {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0,
    7: 0,
    8: 0,
    9: 0,
    10: 0,
  };
}

export function getAnimeScoreVerdictLabel(score: number): string {
  const num = Number(score);
  if (!Number.isFinite(num)) return 'Decent';
  if (num >= 9) return 'Masterpiece';
  if (num >= 8) return 'Great';
  if (num >= 7) return 'Good';
  if (num >= 5) return 'Decent';
  if (num >= 3) return 'Fair';
  return 'Poor';
}

export function validateAnimeUserRatingPayload(input: Record<string, unknown>): {
  ok: true;
  data: {
    rating: number;
    review_text: string;
    has_spoilers: number;
  };
} | {
  ok: false;
  error: string;
} {
  const parsedRating = parseHalfPointScore(input.rating);
  if (parsedRating === null) {
    return { ok: false, error: 'Rating must be between 1 and 10 in 0.5 increments.' };
  }

  const rawInputText = typeof input.review_text === 'string' ? input.review_text.trim() : '';
  if (rawInputText.length > 2000) {
    return { ok: false, error: 'Review text must be 2000 characters or fewer.' };
  }
  const rawText = sanitizePlainText(rawInputText, 2000);

  const autoSpoiler = rawText.length > 0 && /spoiler|dies|death|ending|betray|final boss/i.test(rawText);
  const hasSpoilers = Boolean(input.has_spoilers) || autoSpoiler ? 1 : 0;

  return {
    ok: true,
    data: {
      rating: parsedRating,
      review_text: rawText,
      has_spoilers: hasSpoilers,
    },
  };
}

export function buildRatingDistributionFromRows(
  rows: Array<{ rating?: unknown; count?: unknown; cnt?: unknown }>
): Record<number, number> {
  const dist = createEmptyRatingDistribution();
  for (const row of rows) {
    const rawNum = Number(row.rating);
    const cnt = Math.max(0, Math.round(Number(row.count ?? row.cnt ?? 0)));
    if (!Number.isFinite(rawNum) || rawNum < 1 || rawNum > 10 || cnt <= 0) continue;
    const bucket = Math.max(1, Math.min(10, Math.floor(rawNum)));
    dist[bucket] = (dist[bucket] || 0) + cnt;
  }
  return dist;
}

export function createEmptyAnimeUserRatingsData(animeId = ''): AnimeUserRatingsData {
  return {
    tableReady: false,
    anime_id: String(animeId),
    averageRating: null,
    totalRatings: 0,
    distribution: createEmptyRatingDistribution(),
    currentUserRating: null,
    reviews: [],
  };
}

