/**
 * Shared pure helpers for the Cloudflare D1-backed Community Anime Catalog
 * with Per-Field Majority Voting (1 User = 1 Vote).
 *
 * Used by both the Personal Tracker write/suggestions endpoints and the
 * Admin Community Catalog moderation panel.
 */

export const MIN_COMMUNITY_KEY_LENGTH = 2;
export const MAX_TRACKER_SUGGESTIONS = 10;

export interface CommunityAnimeVoteRecord {
  id?: number;
  normalized_key: string;
  user_id: string;
  title: string;
  poster_url?: string | null;
  total_episodes?: number | null;
  type?: string | null;
  updated_at?: string | null;
}

export interface CommunityAnimeRecord {
  id: number;
  normalized_key: string;
  title: string;
  poster_url: string | null;
  total_episodes: number | null;
  type: string | null;
  contributor_count: number;
  is_locked: boolean;
  is_hidden: boolean;
  created_at: string;
  updated_at: string;
}

export interface CommunityConsensusResult {
  normalized_key: string;
  title: string;
  poster_url: string | null;
  total_episodes: number | null;
  type: string | null;
  contributor_count: number;
}

export interface TrackerSuggestionItem {
  source: 'official' | 'community';
  normalized_key: string;
  title: string;
  poster_url: string | null;
  total_episodes: number | null;
  type: string | null;
  animeId?: number | string;
  contributor_count?: number;
  is_locked?: boolean;
}

/**
 * Normalizes an anime title into a canonical lookup key:
 * - Unicode NFKC normalize & lowercase
 * - Trim, collapse whitespace, and strip spaces + punctuation/symbols
 *
 * Examples:
 * - "Death Note"   -> "deathnote"
 * - "death  note"  -> "deathnote"
 * - "Death-Note"   -> "deathnote"
 * - "Re:Zero!"     -> "rezero"
 */
export function normalizeCommunityKey(title: string | null | undefined): string {
  if (typeof title !== 'string') return '';
  return title
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Returns true if the normalized key meets the minimum 2-character threshold.
 */
export function isValidCommunityKey(normalizedKey: string): boolean {
  return typeof normalizedKey === 'string' && normalizedKey.length >= MIN_COMMUNITY_KEY_LENGTH;
}

/**
 * Sanitizes a poster URL for community_anime / community_anime_votes.
 * Strictly allows http:// or https:// URLs only — NEVER allows Base64 data: URLs.
 */
export function sanitizeCommunityPosterUrl(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (/^data:/i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Normalizes a vote's total_episodes value to a positive integer (1..5000) or null.
 */
export function sanitizeCommunityEpisodes(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.min(5000, Math.floor(num));
}

/**
 * Normalizes a vote's media type string (e.g. TV Series, Movie, OVA, Special).
 */
export function sanitizeCommunityMediaType(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 40);
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'tv' || lower === 'tv series' || lower === 'series') return 'TV Series';
  if (lower === 'movie' || lower === 'film') return 'Movie';
  if (lower === 'ova') return 'OVA';
  if (lower === 'special' || lower === 'ona') return 'Special';
  return trimmed;
}

function parseTimestampMs(raw?: string | null): number {
  if (!raw) return 0;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

interface MajorityBucket<T> {
  value: T;
  count: number;
  latestMs: number;
  latestOrder: number;
}

function pickMajorityWinner<T>(
  entries: Array<{ key: string; value: T; updatedMs: number; order: number }>
): T | null {
  if (entries.length === 0) return null;
  const buckets = new Map<string, MajorityBucket<T>>();

  for (const entry of entries) {
    const existing = buckets.get(entry.key);
    if (!existing) {
      buckets.set(entry.key, {
        value: entry.value,
        count: 1,
        latestMs: entry.updatedMs,
        latestOrder: entry.order,
      });
    } else {
      existing.count += 1;
      if (
        entry.updatedMs > existing.latestMs ||
        (entry.updatedMs === existing.latestMs && entry.order >= existing.latestOrder)
      ) {
        existing.latestMs = entry.updatedMs;
        existing.latestOrder = entry.order;
        existing.value = entry.value;
      }
    }
  }

  let winner: MajorityBucket<T> | null = null;
  for (const bucket of buckets.values()) {
    if (!winner) {
      winner = bucket;
      continue;
    }
    if (
      bucket.count > winner.count ||
      (bucket.count === winner.count && bucket.latestMs > winner.latestMs) ||
      (bucket.count === winner.count &&
        bucket.latestMs === winner.latestMs &&
        bucket.latestOrder > winner.latestOrder)
    ) {
      winner = bucket;
    }
  }

  return winner ? winner.value : null;
}

/**
 * Computes independent per-field majority consensus across user votes for a
 * single `normalized_key` (strictly 1 vote per distinct `user_id`).
 *
 * Tie-breaker for every field: most recently updated vote.
 */
export function computePerFieldConsensus(
  votes: CommunityAnimeVoteRecord[]
): CommunityConsensusResult | null {
  if (!Array.isArray(votes) || votes.length === 0) return null;

  // Enforce 1 user = 1 vote defensively (keep most recently updated vote per user_id)
  const byUser = new Map<string, { vote: CommunityAnimeVoteRecord; updatedMs: number; order: number }>();

  votes.forEach((vote, idx) => {
    const uid = String(vote.user_id || '').trim();
    const cleanTitle = typeof vote.title === 'string' ? vote.title.trim() : '';
    if (!uid || !cleanTitle) return;
    const updatedMs = parseTimestampMs(vote.updated_at);
    const order = typeof vote.id === 'number' && Number.isFinite(vote.id) ? vote.id : idx;
    const prev = byUser.get(uid);
    if (
      !prev ||
      updatedMs > prev.updatedMs ||
      (updatedMs === prev.updatedMs && order >= prev.order)
    ) {
      byUser.set(uid, { vote, updatedMs, order });
    }
  });

  if (byUser.size === 0) return null;

  const deduped = Array.from(byUser.values());
  const normalizedKey =
    deduped[0].vote.normalized_key || normalizeCommunityKey(deduped[0].vote.title);
  if (!isValidCommunityKey(normalizedKey)) return null;

  const titleEntries: Array<{ key: string; value: string; updatedMs: number; order: number }> = [];
  const episodeEntries: Array<{ key: string; value: number; updatedMs: number; order: number }> = [];
  const typeEntries: Array<{ key: string; value: string; updatedMs: number; order: number }> = [];
  const posterEntries: Array<{ key: string; value: string; updatedMs: number; order: number }> = [];

  for (const { vote, updatedMs, order } of deduped) {
    const cleanTitle = vote.title.trim().replace(/\s+/g, ' ');
    if (cleanTitle) {
      titleEntries.push({
        key: cleanTitle,
        value: cleanTitle,
        updatedMs,
        order,
      });
    }

    const eps = sanitizeCommunityEpisodes(vote.total_episodes);
    if (eps !== null) {
      episodeEntries.push({
        key: String(eps),
        value: eps,
        updatedMs,
        order,
      });
    }

    const cleanType = sanitizeCommunityMediaType(vote.type);
    if (cleanType) {
      typeEntries.push({
        key: cleanType.toLowerCase(),
        value: cleanType,
        updatedMs,
        order,
      });
    }

    const cleanPoster = sanitizeCommunityPosterUrl(vote.poster_url);
    if (cleanPoster) {
      posterEntries.push({
        key: cleanPoster,
        value: cleanPoster,
        updatedMs,
        order,
      });
    }
  }

  const winningTitle = pickMajorityWinner(titleEntries);
  if (!winningTitle) return null;

  return {
    normalized_key: normalizedKey,
    title: winningTitle,
    poster_url: pickMajorityWinner(posterEntries),
    total_episodes: pickMajorityWinner(episodeEntries),
    type: pickMajorityWinner(typeEntries),
    contributor_count: deduped.length,
  };
}

/**
 * Merges Official Catalog matches (first) and Community Catalog matches (second),
 * deduplicating by `normalized_key` so Official entries take priority and capping
 * the result list to `maxResults` (default 10).
 */
export function mergeTrackerSuggestions(
  official: TrackerSuggestionItem[],
  community: TrackerSuggestionItem[],
  maxResults: number = MAX_TRACKER_SUGGESTIONS
): TrackerSuggestionItem[] {
  const results: TrackerSuggestionItem[] = [];
  const seenKeys = new Set<string>();

  for (const item of official) {
    if (results.length >= maxResults) break;
    const key = item.normalized_key || normalizeCommunityKey(item.title);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    results.push({
      ...item,
      source: 'official',
      normalized_key: key,
      poster_url: sanitizeCommunityPosterUrl(item.poster_url),
      total_episodes: sanitizeCommunityEpisodes(item.total_episodes),
      type: sanitizeCommunityMediaType(item.type),
    });
  }

  for (const item of community) {
    if (results.length >= maxResults) break;
    const key = item.normalized_key || normalizeCommunityKey(item.title);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    results.push({
      ...item,
      source: 'community',
      normalized_key: key,
      poster_url: sanitizeCommunityPosterUrl(item.poster_url),
      total_episodes: sanitizeCommunityEpisodes(item.total_episodes),
      type: sanitizeCommunityMediaType(item.type),
      contributor_count: Math.max(1, Number(item.contributor_count || 1)),
    });
  }

  return results;
}

/**
 * Normalizes a raw D1 `community_anime` row into a typed `CommunityAnimeRecord`.
 */
export function normalizeCommunityAnimeRow(raw: unknown): CommunityAnimeRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = Number(r.id);
  const title = typeof r.title === 'string' ? r.title.trim() : '';
  const normalizedKey =
    typeof r.normalized_key === 'string' && r.normalized_key.trim()
      ? r.normalized_key.trim()
      : normalizeCommunityKey(title);
  if (!Number.isFinite(id) || id <= 0 || !title || !normalizedKey) return null;

  return {
    id: Math.floor(id),
    normalized_key: normalizedKey,
    title,
    poster_url: sanitizeCommunityPosterUrl(typeof r.poster_url === 'string' ? r.poster_url : null),
    total_episodes: sanitizeCommunityEpisodes(r.total_episodes),
    type: sanitizeCommunityMediaType(r.type),
    contributor_count: Math.max(0, Math.floor(Number(r.contributor_count || 0))),
    is_locked: Number(r.is_locked || 0) === 1 || r.is_locked === true,
    is_hidden: Number(r.is_hidden || 0) === 1 || r.is_hidden === true,
    created_at: typeof r.created_at === 'string' ? r.created_at : new Date().toISOString(),
    updated_at: typeof r.updated_at === 'string' ? r.updated_at : new Date().toISOString(),
  };
}
