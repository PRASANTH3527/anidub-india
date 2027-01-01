/**
 * Pure zero-D1-cost auto-population helper for `#Dub Radar` inside `/chat`.
 * Transforms the latest verified dubbed titles from the KV-cached catalog into
 * structured official Dub Radar message cards so visitors never see an empty room.
 */

import {
  OFFICIAL_BROADCAST_AUTHOR,
  formatMessageDateSeparator,
  type ChatMessageItem,
  type DubRadarCardPayload,
} from '../components/community/chat/chatTypes';
import {
  extractPosterUrl,
  orderIndianDubLanguages,
  parseAnimeRecencyMs,
} from './newDubsThisWeek';
import { normalizeCanonicalOttList } from './ottHub';
import { isEffectivelyAiring } from './animeStatus';

export const DUB_RADAR_AUTO_FEED_LIMIT = 15;

export interface DubRadarCatalogRecord {
  id?: number | string;
  slug?: string;
  title?: string;
  year?: number | string | null;
  releaseYear?: number | string | null;
  status?: string | null;
  airing_status?: string | null;
  submissionStatus?: string | null;
  episodes_count?: number | null;
  episodesCount?: number | null;
  live_episode?: number | null;
  currentEpisode?: number | null;
  current_season?: string | null;
  season?: string | null;
  languages?: string | string[] | null;
  platform?: unknown;
  platforms?: unknown;
  platforms_data?: unknown;
  streaming_partners?: unknown;
  genres?: string | null;
  cover_image?: string | null;
  posterUrl?: string | null;
  poster_url?: string | null;
  poster?: string | null;
  image?: string | null;
  dub_matrix?: unknown;
  dubMatrix?: unknown;
  updated_at?: string | null;
  updatedAt?: string | null;
  created_at?: string | null;
  createdAt?: string | null;
  last_verified_at?: string | null;
  lastVerifiedAt?: string | null;
  added_at?: string | null;
  addedAt?: string | null;
}

function resolveDubRadarCounts(item: DubRadarCatalogRecord): {
  currentEps: number;
  totalEps: number | null;
  seasonLabel: string;
} {
  const totalRaw = Number(item.episodes_count ?? item.episodesCount ?? 0);
  const totalEps = Number.isFinite(totalRaw) && totalRaw > 0 ? Math.floor(totalRaw) : null;

  const liveRaw = Number(item.live_episode ?? item.currentEpisode ?? 0);
  let bestDubbed = Number.isFinite(liveRaw) && liveRaw > 0 ? Math.floor(liveRaw) : 0;
  let seasonLabel =
    String(item.current_season || item.season || '').trim() || 'Season 1';

  const matrix = Array.isArray(item.dub_matrix)
    ? item.dub_matrix
    : Array.isArray(item.dubMatrix)
      ? item.dubMatrix
      : [];
  for (const row of matrix) {
    if (!row || typeof row !== 'object') continue;
    const dubbed = Number((row as Record<string, unknown>).dubbed_episodes ?? 0);
    if (Number.isFinite(dubbed) && dubbed > bestDubbed) {
      bestDubbed = Math.floor(dubbed);
      const sn = Number((row as Record<string, unknown>).season_number ?? 0);
      if (Number.isFinite(sn) && sn > 0) {
        seasonLabel = `Season ${Math.floor(sn)}`;
      }
    }
  }

  const currentEps =
    bestDubbed > 0
      ? totalEps
        ? Math.min(bestDubbed, totalEps)
        : bestDubbed
      : totalEps ?? 1;

  return { currentEps, totalEps, seasonLabel };
}

function formatShortTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return 'Latest';
  const d = new Date(parsed);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * Generates up to `limit` (default 15) structured Dub Radar update messages from the
 * existing KV-cached catalog array — zero D1 queries required.
 */
export function buildDubRadarCatalogMessages(
  catalogList: readonly DubRadarCatalogRecord[] | null | undefined,
  options?: { limit?: number; nowMs?: number }
): ChatMessageItem[] {
  if (!Array.isArray(catalogList) || catalogList.length === 0) return [];

  const limit = Math.max(
    1,
    Math.min(DUB_RADAR_AUTO_FEED_LIMIT, Math.floor(options?.limit ?? DUB_RADAR_AUTO_FEED_LIMIT))
  );
  const nowMs =
    typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();

  const seenIds = new Set<string>();
  const approvedCandidates: Array<{
    item: DubRadarCatalogRecord;
    id: string;
    title: string;
    languages: string[];
    timestampMs: number;
  }> = [];

  for (const item of catalogList) {
    if (!item || typeof item !== 'object') continue;
    const statusLower = String(item.status || '').toLowerCase();
    const subStatusLower = String(item.submissionStatus || '').toLowerCase();
    if (statusLower === 'pending' || subStatusLower === 'pending') continue;
    const title = String(item.title || '').trim();
    if (!title) continue;
    const id = String(item.id ?? item.slug ?? title).trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const languages = orderIndianDubLanguages(item.languages);
    const timestampMs = parseAnimeRecencyMs(item as any);
    approvedCandidates.push({ item, id, title, languages, timestampMs });
  }

  if (approvedCandidates.length === 0) return [];

  const dubbedOnly = approvedCandidates.filter((c) => c.languages.length > 0);
  const pool = dubbedOnly.length > 0 ? dubbedOnly : approvedCandidates;

  const sorted = [...pool]
    .sort((a, b) => {
      if (a.timestampMs !== b.timestampMs) return b.timestampMs - a.timestampMs;
      const idDiff = (Number(b.item.id) || 0) - (Number(a.item.id) || 0);
      if (idDiff !== 0) return idDiff;
      return a.title.toLowerCase().localeCompare(b.title.toLowerCase());
    })
    .slice(0, limit);

  // Reverse so chronological feed reads oldest -> freshest at the bottom (matching chat UX)
  return sorted.reverse().map((entry, idx) => {
    const { item, id, title, languages, timestampMs } = entry;
    const platforms = normalizeCanonicalOttList(item as Record<string, unknown>);
    const primaryPlatform = platforms[0] || 'Official OTT';
    const primaryLanguage = languages[0] || 'Indian Dub';
    const poster = extractPosterUrl(item as any);
    const { currentEps, totalEps, seasonLabel } = resolveDubRadarCounts(item);
    const isAiring = isEffectivelyAiring(item as Record<string, unknown>);
    const effectiveIso =
      timestampMs > 0
        ? new Date(timestampMs).toISOString()
        : new Date(nowMs - (sorted.length - idx) * 60 * 60 * 1000).toISOString();

    const cardPayload: DubRadarCardPayload = {
      type: 'dub_radar_update',
      animeId: id,
      animeTitle: title,
      slug: item.slug || id,
      poster: poster || undefined,
      language: primaryLanguage,
      seasonLabel,
      platform: primaryPlatform,
      previousEps: Math.max(0, currentEps - 1),
      currentEps,
      totalEps,
    };

    const langSummary =
      languages.length > 0 ? languages.slice(0, 4).join(', ') : 'Regional Indian Dub';
    const actionLabel = isAiring ? 'New episodes airing' : 'Verified dub available';

    return {
      id: `dub-radar-auto-${id}`,
      user: OFFICIAL_BROADCAST_AUTHOR,
      isAdmin: true,
      authorRank: 'Admin',
      text: `${actionLabel} • ${title} (${langSummary}) on ${primaryPlatform}`,
      timestamp: formatShortTime(effectiveIso),
      createdAtIso: effectiveIso,
      dateLabel: formatMessageDateSeparator(effectiveIso),
      isSelf: false,
      cardPayload,
      animeAttachment: {
        id: Number(item.id) || id,
        animeId: id,
        title,
        year: Number(item.year ?? item.releaseYear ?? 0) || undefined,
        image: poster || undefined,
        poster: poster || undefined,
        languages,
        platform: platforms.join(', ') || primaryPlatform,
        genres: Array.isArray(item.genres)
          ? item.genres.map((g) => String(g).trim()).filter(Boolean)
          : typeof item.genres === 'string' && item.genres.trim()
            ? item.genres.split(',').map((g) => g.trim()).filter(Boolean)
            : undefined,
        slug: item.slug || id,
      },
      deliveryState: 'sent',
      room: 'DubRadar',
    };
  });
}

/**
 * Merges real persisted D1 Dub Radar messages with auto-populated catalog items,
 * keeping existing official messages first and ensuring up to 15 unique drops appear.
 */
export function mergeDubRadarMessages(
  persistedMessages: readonly ChatMessageItem[],
  catalogMessages: readonly ChatMessageItem[],
  limit = DUB_RADAR_AUTO_FEED_LIMIT
): ChatMessageItem[] {
  const realMsgs = Array.isArray(persistedMessages) ? persistedMessages : [];
  const autoMsgs = Array.isArray(catalogMessages) ? catalogMessages : [];
  if (autoMsgs.length === 0) return [...realMsgs];

  const existingAnimeIds = new Set<string>();
  for (const msg of realMsgs) {
    if (msg.isDeleted) continue;
    const cardId = msg.cardPayload?.animeId;
    const attId = msg.animeAttachment?.animeId ?? msg.animeAttachment?.id;
    if (cardId !== undefined && cardId !== null) existingAnimeIds.add(String(cardId));
    if (attId !== undefined && attId !== null) existingAnimeIds.add(String(attId));
  }

  const missingAuto = autoMsgs.filter((auto) => {
    const id = String(auto.cardPayload?.animeId ?? auto.animeAttachment?.animeId ?? '');
    return id && !existingAnimeIds.has(id);
  });

  if (realMsgs.length === 0) {
    return missingAuto.slice(-limit);
  }

  const combined = [...missingAuto.slice(0, Math.max(0, limit - realMsgs.length)), ...realMsgs];
  return combined.slice(-Math.max(limit, realMsgs.length));
}
