/**
 * OTT Intelligence Hub & "My Subscriptions" pure utility for AniDub India.
 * Computes live platform statistics, manages localStorage subscription preferences,
 * and matches anime records across platform aliases cleanly.
 */

import {
  type PlatformAiringStatus,
  normalizePlatformAiringStatus,
  normalizeStreamingPartnerUrlKey,
  parsePlatformList,
  resolveAnimeStreamingPartners,
  sanitizePlatformAiringStartDate,
  sanitizePlatformBroadcastDay,
  sanitizePlatformBroadcastTime,
  sanitizePlatformCurrentEpisode,
  sanitizePlatformEpisodeOffset,
  sanitizePlatformEpisodesPerAir,
  sanitizePlatformNote,
  sanitizePlatformSeasonLabel,
  sanitizePlatformStartEpisode,
} from './dataNormalization';
import {
  readScopedJson,
  readScopedString,
  writeScopedJson,
  writeScopedString,
} from './accountIsolation';
import { filterIndianDubLanguages } from './languages';
import { getEffectivePlatformStatus } from './animeStatus';

export interface OttPlatformConfig {
  id: string;
  name: string;
  shortName: string;
  tagline: string;
  isFreeLegal: boolean;
  aliases: string[];
  accentBg: string;
  accentBorder: string;
  accentText: string;
  badgeText: string;
}

export const MAJOR_INDIAN_OTTS: OttPlatformConfig[] = [
  {
    id: 'Crunchyroll',
    name: 'Crunchyroll',
    shortName: 'CR',
    tagline: 'Largest Hindi, Tamil & Telugu anime simulcast library',
    isFreeLegal: false,
    aliases: ['crunchyroll', 'crunchyroll india'],
    accentBg: 'from-orange-500/20 via-amber-500/10 to-transparent',
    accentBorder: 'border-orange-500/35 hover:border-orange-400/70',
    accentText: 'text-orange-300',
    badgeText: 'Simulcast Hub',
  },
  {
    id: 'Netflix',
    name: 'Netflix',
    shortName: 'NF',
    tagline: 'Global anime originals & films with Indian audio tracks',
    isFreeLegal: false,
    aliases: ['netflix', 'netflix india'],
    accentBg: 'from-red-600/20 via-rose-500/10 to-transparent',
    accentBorder: 'border-red-500/35 hover:border-red-400/70',
    accentText: 'text-red-300',
    badgeText: 'Originals & Movies',
  },
  {
    id: 'JioHotstar',
    name: 'JioHotstar',
    shortName: 'JH',
    tagline: 'Blockbuster shonen & regional family dubbed anime',
    isFreeLegal: false,
    aliases: ['jiohotstar', 'jiocinema', 'hotstar', 'disney+ hotstar', 'disney+'],
    accentBg: 'from-blue-600/20 via-cyan-500/10 to-transparent',
    accentBorder: 'border-blue-500/35 hover:border-blue-400/70',
    accentText: 'text-sky-300',
    badgeText: 'India Streaming',
  },
  {
    id: 'Anime Times',
    name: 'Anime Times',
    shortName: 'AT',
    tagline: 'Curated Japanese & Hindi dub channel on Prime Video',
    isFreeLegal: false,
    aliases: ['anime times', 'animetimes', 'anime times india'],
    accentBg: 'from-amber-500/20 via-yellow-500/10 to-transparent',
    accentBorder: 'border-amber-500/35 hover:border-amber-400/70',
    accentText: 'text-amber-300',
    badgeText: 'Prime Channel',
  },
  {
    id: 'Muse India',
    name: 'Muse India',
    shortName: 'MI',
    tagline: 'Official free legal anime dubs & subs on YouTube',
    isFreeLegal: true,
    aliases: ['muse india', 'muse asia', 'muse', 'youtube'],
    accentBg: 'from-emerald-500/20 via-teal-500/10 to-transparent',
    accentBorder: 'border-emerald-500/35 hover:border-emerald-400/70',
    accentText: 'text-emerald-300',
    badgeText: 'Free Legal',
  },
  {
    id: 'Prime Video',
    name: 'Prime Video',
    shortName: 'PV',
    tagline: 'Regional anime series & theatrical dub releases',
    isFreeLegal: false,
    aliases: ['prime video', 'amazon prime', 'amazon prime video', 'prime'],
    accentBg: 'from-indigo-500/20 via-sky-500/10 to-transparent',
    accentBorder: 'border-indigo-500/35 hover:border-indigo-400/70',
    accentText: 'text-indigo-300',
    badgeText: 'Included w/ Prime',
  },
];

export const FREE_LEGAL_PLATFORM_PATTERNS = [
  'muse india',
  'muse asia',
  'ani-one',
  'anione',
  'ani one',
  'youtube',
] as const;

export const TV_BROADCAST_PLATFORM_PATTERNS = [
  'sony yay',
  'sony aath',
  'cartoon network',
  'hungama',
  'super hungama',
  'etv bal bharat',
  'disney channel',
  'pogo',
  'sonic',
  'nickelodeon',
  'marvel hq',
  'disney xd',
  'animax',
  'tata play anime local',
  'indian theatrical',
] as const;

/**
 * Explicit allowlist of linear Indian TV broadcast channels & theatrical releases.
 * ONLY platforms matching this list (case-insensitive) may display the "TV Broadcast"
 * badge and "Broadcast on Indian TV • No official OTT stream" subtitle in Where to Watch.
 * OTT/YouTube platforms with missing URLs must NEVER be mislabeled as TV Broadcasts.
 */
export const LINEAR_TV_BROADCAST_CHANNELS = [
  'cartoon network india',
  'sony yay!',
  'sony aath',
  'hungama tv',
  'pogo',
  'etv bal bharat',
  'tata play anime local',
  'indian theatrical',
] as const;

const LINEAR_TV_BROADCAST_CHANNEL_SET = new Set<string>(LINEAR_TV_BROADCAST_CHANNELS);

export const MY_SUBSCRIPTIONS_STORAGE_KEY = 'anidub_my_subscriptions';
export const MY_SUBSCRIPTIONS_ENABLED_KEY = 'anidub_my_subscriptions_enabled';
export const MY_SUBSCRIPTIONS_EVENT = 'anidub:subscriptions-changed';

export interface OttHubItemStat {
  platform: OttPlatformConfig;
  count: number;
  exclusiveCount: number;
  highlights: Array<{
    id: number | string;
    slug?: string | null;
    title: string;
    cover_image?: string;
    rating?: number;
  }>;
}

export const CANONICAL_OTT_FILTER_OPTIONS = [
  'All Platforms',
  'Crunchyroll',
  'Netflix',
  'JioHotstar',
  'Prime Video',
  'Anime Times',
  'Muse India',
  'Ani-One India',
  'YouTube',
  'Sony LIV',
  'Sony YAY!',
  'Zee5',
  'Cartoon Network India',
  'ETV Bal Bharat',
  'Bilibili',
] as const;

const CANONICAL_OTT_ALIAS_MAP: Record<string, string> = {
  crunchyroll: 'Crunchyroll',
  'crunchyroll india': 'Crunchyroll',
  netflix: 'Netflix',
  'netflix india': 'Netflix',
  jiohotstar: 'JioHotstar',
  'jio hotstar': 'JioHotstar',
  jiocinema: 'JioHotstar',
  'jio cinema': 'JioHotstar',
  hotstar: 'JioHotstar',
  'disney+ hotstar': 'JioHotstar',
  'disney+hotstar': 'JioHotstar',
  'disney hotstar': 'JioHotstar',
  'disney+': 'JioHotstar',
  'prime video': 'Prime Video',
  'amazon prime': 'Prime Video',
  'amazon prime video': 'Prime Video',
  primevideo: 'Prime Video',
  prime: 'Prime Video',
  'anime times': 'Anime Times',
  animetimes: 'Anime Times',
  'anime times india': 'Anime Times',
  'muse india': 'Muse India',
  'youtube (muse india)': 'Muse India',
  'muse asia': 'Muse India',
  'youtube (muse asia)': 'Muse India',
  muse: 'Muse India',
  'ani-one': 'Ani-One India',
  'ani-one india': 'Ani-One India',
  'ani-one asia': 'Ani-One India',
  'anione india': 'Ani-One India',
  'anione asia': 'Ani-One India',
  anione: 'Ani-One India',
  'ani one': 'Ani-One India',
  'ani one india': 'Ani-One India',
  'youtube (ani-one)': 'Ani-One India',
  'youtube (ani-one india)': 'Ani-One India',
  'youtube (ani-one asia)': 'Ani-One India',
  youtube: 'YouTube',
  'sony liv': 'Sony LIV',
  sonyliv: 'Sony LIV',
  'sony yay': 'Sony YAY!',
  'sony yay!': 'Sony YAY!',
  'sony aath': 'Sony Aath',
  zee5: 'Zee5',
  'zee 5': 'Zee5',
  'amazon mx player': 'Amazon MX Player',
  'mx player': 'Amazon MX Player',
  bilibili: 'Bilibili',
  'cartoon network': 'Cartoon Network India',
  'cartoon network india': 'Cartoon Network India',
  'hungama tv': 'Hungama TV',
  pogo: 'Pogo',
  'etv bal bharat': 'ETV Bal Bharat',
  'tata play anime local': 'Tata Play Anime Local',
  'indian theatrical': 'Indian Theatrical',
};

/**
 * Normalizes legacy/variant OTT platform names (e.g. JioCinema, Disney+ Hotstar -> JioHotstar;
 * Amazon Prime Video -> Prime Video; SonyLIV -> Sony LIV) into consistent canonical labels.
 * Strictly returns '' for empty, unknown placeholder, or unverified values — never fabricates a platform.
 */
export function normalizeCanonicalOttName(rawName: unknown): string {
  if (rawName === null || rawName === undefined) return '';
  const cleaned = String(rawName)
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  if (
    lower === 'unknown' ||
    lower === 'tba' ||
    lower === 'n/a' ||
    lower === 'none' ||
    lower === 'not verified' ||
    lower === 'unverified'
  ) {
    return '';
  }
  return CANONICAL_OTT_ALIAS_MAP[lower] || cleaned;
}

/**
 * Extracts and deduplicates canonical OTT platform labels for an anime record.
 * Returns an empty array [] if no verified platform data is present (never defaults to Crunchyroll).
 */
export function normalizeCanonicalOttList(anime: {
  platform?: unknown;
  platforms?: unknown;
  platforms_data?: unknown;
  streaming_partners?: unknown;
}): string[] {
  const rawList = parsePlatformList(
    anime.platform,
    anime.platforms,
    anime.platforms_data ?? anime.streaming_partners,
    { defaultFallback: [] }
  );
  const seen = new Set<string>();
  const canonical: string[] = [];
  for (const raw of rawList) {
    const norm = normalizeCanonicalOttName(raw);
    if (!norm) continue;
    const key = norm.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      canonical.push(norm);
    }
  }
  return canonical;
}

export function extractAnimePlatformsNormalized(anime: {
  platform?: unknown;
  platforms?: unknown;
  platforms_data?: unknown;
  streaming_partners?: unknown;
}): string[] {
  return normalizeCanonicalOttList(anime);
}

export function matchesPlatformConfig(animePlatforms: string[], config: OttPlatformConfig): boolean {
  if (!animePlatforms.length) return false;
  return animePlatforms.some((raw) => {
    const lower = raw.trim().toLowerCase();
    return config.aliases.some((alias) => lower === alias || lower.includes(alias));
  });
}

export function getPlatformSqlAliases(platformName: string): string[] {
  const lower = platformName.trim().toLowerCase();
  const matched = MAJOR_INDIAN_OTTS.find(
    (p) =>
      p.id.toLowerCase() === lower ||
      p.name.toLowerCase() === lower ||
      p.aliases.some((a) => a === lower)
  );
  if (matched) return [...matched.aliases];
  return [lower];
}

export function matchesSelectedPlatforms(
  anime: {
    platform?: unknown;
    platforms?: unknown;
    platforms_data?: unknown;
    streaming_partners?: unknown;
  },
  selectedPlatforms: string[]
): boolean {
  if (!Array.isArray(selectedPlatforms) || selectedPlatforms.length === 0) return true;
  const animePlatforms = extractAnimePlatformsNormalized(anime);
  if (animePlatforms.length === 0) return false;

  const lowerAnimePlatforms = animePlatforms.map((p) => p.toLowerCase());
  return selectedPlatforms.some((sel) => {
    const aliases = getPlatformSqlAliases(sel);
    return lowerAnimePlatforms.some((ap) =>
      aliases.some((alias) => ap === alias || ap.includes(alias))
    );
  });
}

export function isFreeLegalStreaming(anime: {
  platform?: unknown;
  platforms?: unknown;
  platforms_data?: unknown;
  streaming_partners?: unknown;
}): boolean {
  const platforms = extractAnimePlatformsNormalized(anime);
  return platforms.some((p) => {
    const lower = p.toLowerCase();
    return FREE_LEGAL_PLATFORM_PATTERNS.some((pat) => lower.includes(pat));
  });
}

/**
 * Strictly checks whether a platform name belongs to the explicit linear TV broadcast
 * allowlist (case-insensitive). Used by Where to Watch (India) so OTT/YouTube platforms
 * without a URL are never mislabeled as TV Broadcasts.
 */
export function isLinearTvBroadcastChannel(platformName: unknown): boolean {
  const clean = String(platformName || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!clean) return false;
  if (LINEAR_TV_BROADCAST_CHANNEL_SET.has(clean)) return true;
  const canonical = (CANONICAL_OTT_ALIAS_MAP[clean] || clean).toLowerCase();
  return LINEAR_TV_BROADCAST_CHANNEL_SET.has(canonical);
}

/**
 * Returns true if the given platform/channel name is an Indian TV broadcast channel
 * (e.g. Cartoon Network India, Hungama TV, Sony YAY!, Sony Aath, Pogo, ETV Bal Bharat,
 * Tata Play Anime Local, Indian Theatrical) or explicitly marked as TV Broadcast.
 */
export function isTvBroadcastPlatformName(platformName: unknown): boolean {
  const lower = String(platformName || '').trim().toLowerCase();
  if (!lower) return false;
  if (isLinearTvBroadcastChannel(lower)) return true;
  if (lower.includes('tv broadcast') || lower.includes('tv channel') || lower === 'tv') {
    return true;
  }
  return TV_BROADCAST_PLATFORM_PATTERNS.some((pat) => lower.includes(pat));
}

/**
 * Validates whether a candidate stream URL is a real external http(s) URL with a valid hostname.
 */
export function hasValidExternalStreamUrl(url: unknown): boolean {
  const trimmed = String(url || '').trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      Boolean(parsed.hostname) &&
      parsed.hostname.includes('.')
    );
  } catch {
    return false;
  }
}

export interface ResolvedPlatformWatchEntry {
  name: string;
  directUrl: string | null;
  isTvBroadcast: boolean;
  isExplicitTvChannel: boolean;
  hasValidUrl: boolean;
  label?: string;
  languages?: string[];
  key?: string;
  status?: PlatformAiringStatus;
  broadcastDay?: string;
  broadcastTime?: string;
  note?: string;
  episodeCount?: number | null;
  currentEpisode?: number;
  liveEpisode?: number;
  startEpisode?: number;
  airingStartDate?: string;
  episodeOffset?: number;
  episodesPerAir?: number;
  seasonLabel?: string;
  currentSeason?: string;
  entryIndex?: number;
}

const PLATFORM_DOMAIN_HINTS: Array<{ match: string; domains: string[] }> = [
  { match: 'crunchyroll', domains: ['crunchyroll.com'] },
  { match: 'netflix', domains: ['netflix.com'] },
  { match: 'hotstar', domains: ['hotstar.com', 'jiohotstar.com', 'jiocinema.com'] },
  { match: 'jio', domains: ['hotstar.com', 'jiohotstar.com', 'jiocinema.com'] },
  { match: 'prime', domains: ['primevideo.com', 'amazon.in', 'amazon.com'] },
  { match: 'anime times', domains: ['primevideo.com', 'amazon.in', 'amazon.com', 'animetimes.com'] },
  { match: 'muse', domains: ['youtube.com', 'youtu.be'] },
  { match: 'ani-one', domains: ['youtube.com', 'youtu.be'] },
  { match: 'youtube', domains: ['youtube.com', 'youtu.be'] },
  { match: 'sony liv', domains: ['sonyliv.com'] },
  { match: 'sonyliv', domains: ['sonyliv.com'] },
  { match: 'zee5', domains: ['zee5.com'] },
  { match: 'bilibili', domains: ['bilibili.tv', 'bilibili.com'] },
];

function urlMatchesPlatformHint(platformName: string, url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    const lower = platformName.toLowerCase();
    const hint = PLATFORM_DOMAIN_HINTS.find((h) => lower.includes(h.match));
    if (!hint) return false;
    return hint.domains.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

/**
 * Resolves whether a platform entry on an anime record is an OTT streaming link,
 * an OTT platform without a direct URL ("Available on OTT"), or a linear TV Broadcast channel.
 * ONLY platforms in `LINEAR_TV_BROADCAST_CHANNELS` are marked `isTvBroadcast: true`.
 */
export function resolvePlatformWatchEntry(
  platformName: string,
  anime: Record<string, any> | null | undefined,
  allPlatformNames?: string[]
): ResolvedPlatformWatchEntry {
  const rawName = String(platformName || '').trim();
  const canonicalName = normalizeCanonicalOttName(rawName) || rawName;
  const lowerRaw = rawName.toLowerCase();
  const lowerCanonical = canonicalName.toLowerCase();
  const isExplicitTvChannel = isLinearTvBroadcastChannel(canonicalName);

  let directUrl: string | null = null;

  if (anime && typeof anime === 'object') {
    const matchesTargetName = (candidate: unknown): boolean => {
      const cRaw = String(candidate || '').trim().toLowerCase();
      if (!cRaw) return false;
      if (cRaw === lowerRaw || cRaw === lowerCanonical) return true;
      const cCanonical = normalizeCanonicalOttName(cRaw).toLowerCase();
      return Boolean(cCanonical && cCanonical === lowerCanonical);
    };

    // 1. Check anime.streamingLinks map (exact, case-insensitive, or canonical alias)
    if (anime.streamingLinks && typeof anime.streamingLinks === 'object') {
      const exact = anime.streamingLinks[rawName] ?? anime.streamingLinks[canonicalName];
      if (hasValidExternalStreamUrl(exact)) {
        directUrl = String(exact).trim();
      } else {
        for (const [k, v] of Object.entries(anime.streamingLinks)) {
          if (matchesTargetName(k) && hasValidExternalStreamUrl(v)) {
            directUrl = String(v).trim();
            break;
          }
        }
      }
    }

    // 2. Check structured partner lists (platforms_data / streaming_partners / streamingPartners)
    const partnerSources = [
      anime.platforms_data,
      anime.streaming_partners,
      anime.streamingPartners,
    ];
    for (const src of partnerSources) {
      let arr: any = src;
      if (typeof src === 'string' && src.trim().startsWith('[')) {
        try {
          arr = JSON.parse(src);
        } catch {
          arr = [];
        }
      }
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (!item || typeof item !== 'object') continue;
        const itemName = item.name || item.platform || '';
        if (!matchesTargetName(itemName)) continue;
        if (!directUrl && hasValidExternalStreamUrl(item.url)) {
          directUrl = String(item.url).trim();
        }
      }
    }

    // 3. Fall back to top-level watch_url / streamUrl ONLY for non-TV platforms
    if (!directUrl && !isExplicitTvChannel) {
      const topUrl = String(anime.watch_url || anime.streamUrl || anime.watchUrl || '').trim();
      if (hasValidExternalStreamUrl(topUrl)) {
        const nonTvPlatforms = (allPlatformNames || [canonicalName]).filter(
          (p) => !isLinearTvBroadcastChannel(p)
        );
        if (nonTvPlatforms.length <= 1 || urlMatchesPlatformHint(canonicalName, topUrl)) {
          directUrl = topUrl;
        }
      }
    }
  }

  const hasValidUrl = !isExplicitTvChannel && hasValidExternalStreamUrl(directUrl);
  const isTvBroadcast = isExplicitTvChannel;

  return {
    name: canonicalName,
    directUrl: hasValidUrl ? directUrl : null,
    isTvBroadcast,
    isExplicitTvChannel,
    hasValidUrl,
  };
}

/**
 * Resolves ALL watch entries for an anime's "Where to Watch (India)" hub:
 * - Canonically normalizes aliases (e.g. "YouTube (Ani-One)" & "Ani-One India" -> "Ani-One India")
 * - Deduplicates repeated cards for the same platform while preserving distinct non-empty
 *   playlist URLs (e.g., separate Hindi vs Tamil playlists on Muse India / Ani-One India)
 * - Strictly marks `isTvBroadcast: true` ONLY for channels in `LINEAR_TV_BROADCAST_CHANNELS`
 * - Filters out non-Indian languages (such as "Japanese") from every entry's `languages` array
 */
export function resolveAllPlatformWatchEntries(
  anime: Record<string, any> | null | undefined,
  fallbackPlatformNames?: string[]
): ResolvedPlatformWatchEntry[] {
  const results: ResolvedPlatformWatchEntry[] = [];

  const mergeEntryInto = (
    target: ResolvedPlatformWatchEntry,
    incoming: {
      directUrl: string | null;
      hasValidUrl: boolean;
      label?: string;
      languages: string[];
      status?: PlatformAiringStatus;
      broadcastDay?: string;
      broadcastTime?: string;
      note?: string;
      episodeCount?: number | null;
      currentEpisode?: number;
      liveEpisode?: number;
      startEpisode?: number;
      airingStartDate?: string;
      episodeOffset?: number;
      episodesPerAir?: number;
      seasonLabel?: string;
      currentSeason?: string;
      entryIndex?: number;
    }
  ) => {
    if (!target.isTvBroadcast && !target.hasValidUrl && incoming.hasValidUrl && incoming.directUrl) {
      target.directUrl = incoming.directUrl;
      target.hasValidUrl = true;
    }
    if (!target.label && incoming.label) {
      target.label = incoming.label;
    }
    if (incoming.languages.length > 0) {
      target.languages = filterIndianDubLanguages([
        ...(target.languages || []),
        ...incoming.languages,
      ]);
    }
    if (incoming.status === 'Airing') {
      target.status = 'Airing';
    } else if (!target.status && incoming.status) {
      target.status = incoming.status;
    }
    if (!target.broadcastDay && incoming.broadcastDay) {
      target.broadcastDay = incoming.broadcastDay;
    }
    if (!target.broadcastTime && incoming.broadcastTime) {
      target.broadcastTime = incoming.broadcastTime;
    }
    if (!target.note && incoming.note) {
      target.note = incoming.note;
    }
    if (
      (target.episodeCount === undefined || target.episodeCount === null) &&
      incoming.episodeCount !== undefined &&
      incoming.episodeCount !== null
    ) {
      target.episodeCount = incoming.episodeCount;
    }
    if (target.currentEpisode === undefined && incoming.currentEpisode !== undefined) {
      target.currentEpisode = incoming.currentEpisode;
    }
    if (target.liveEpisode === undefined && incoming.liveEpisode !== undefined) {
      target.liveEpisode = incoming.liveEpisode;
    }
    if (target.startEpisode === undefined && incoming.startEpisode !== undefined) {
      target.startEpisode = incoming.startEpisode;
    }
    if (!target.airingStartDate && incoming.airingStartDate) {
      target.airingStartDate = incoming.airingStartDate;
    }
    if (target.episodeOffset === undefined && incoming.episodeOffset !== undefined) {
      target.episodeOffset = incoming.episodeOffset;
    }
    if (target.episodesPerAir === undefined && incoming.episodesPerAir !== undefined) {
      target.episodesPerAir = incoming.episodesPerAir;
    }
    if (!target.seasonLabel && incoming.seasonLabel) {
      target.seasonLabel = incoming.seasonLabel;
    }
    if (!target.currentSeason && incoming.currentSeason) {
      target.currentSeason = incoming.currentSeason;
    }
    if (target.entryIndex === undefined && incoming.entryIndex !== undefined) {
      target.entryIndex = incoming.entryIndex;
    }
  };

  const normalizeLanguageSignature = (langs?: string[]): string =>
    filterIndianDubLanguages(langs || [])
      .map((l) => l.trim().toLowerCase())
      .filter(Boolean)
      .sort()
      .join(',');

  const areEntriesGenuinelyIdentical = (
    existing: ResolvedPlatformWatchEntry,
    incoming: {
      directUrl: string | null;
      hasValidUrl: boolean;
      status?: PlatformAiringStatus;
      label?: string;
      seasonLabel?: string;
      languages: string[];
      broadcastDay?: string;
      airingStartDate?: string;
    }
  ): boolean => {
    const existingUrlKey = existing.hasValidUrl
      ? normalizeStreamingPartnerUrlKey(existing.directUrl || '')
      : '';
    const incomingUrlKey = incoming.hasValidUrl
      ? normalizeStreamingPartnerUrlKey(incoming.directUrl || '')
      : '';
    if (existingUrlKey !== incomingUrlKey) return false;
    if ((existing.status || '') !== (incoming.status || '')) return false;
    if (
      String(existing.label || '').trim().toLowerCase() !==
      String(incoming.label || '').trim().toLowerCase()
    ) {
      return false;
    }
    if (
      String(existing.seasonLabel || '').trim().toLowerCase() !==
      String(incoming.seasonLabel || '').trim().toLowerCase()
    ) {
      return false;
    }
    if (
      normalizeLanguageSignature(existing.languages) !==
      normalizeLanguageSignature(incoming.languages)
    ) {
      return false;
    }
    if (
      String(existing.broadcastDay || '').trim().toLowerCase() !==
      String(incoming.broadcastDay || '').trim().toLowerCase()
    ) {
      return false;
    }
    if (
      String(existing.airingStartDate || '').trim() !==
      String(incoming.airingStartDate || '').trim()
    ) {
      return false;
    }
    return true;
  };

  const upsertWatchEntry = (candidate: {
    canonicalName: string;
    canonicalLower: string;
    directUrl: string | null;
    isTvBroadcast: boolean;
    isExplicitTvChannel: boolean;
    hasValidUrl: boolean;
    label?: string;
    languages: string[];
    status?: PlatformAiringStatus;
    broadcastDay?: string;
    broadcastTime?: string;
    note?: string;
    episodeCount?: number | null;
    currentEpisode?: number;
    liveEpisode?: number;
    startEpisode?: number;
    airingStartDate?: string;
    episodeOffset?: number;
    episodesPerAir?: number;
    seasonLabel?: string;
    currentSeason?: string;
    entryIndex?: number;
    idx: number;
  }) => {
    const urlKey = candidate.hasValidUrl
      ? normalizeStreamingPartnerUrlKey(candidate.directUrl || '')
      : '';

    const samePlatformEntries = results.filter(
      (r) => normalizeCanonicalOttName(r.name).toLowerCase() === candidate.canonicalLower
    );
    const identicalMatch = samePlatformEntries.find((r) =>
      areEntriesGenuinelyIdentical(r, candidate)
    );
    if (identicalMatch) {
      mergeEntryInto(identicalMatch, candidate);
      return;
    }

    results.push({
      key: `${candidate.canonicalLower}::${urlKey || candidate.label || candidate.languages.join(',') || candidate.idx}::${results.length}`,
      name: candidate.canonicalName,
      directUrl: candidate.isTvBroadcast ? null : candidate.hasValidUrl ? candidate.directUrl : null,
      isTvBroadcast: candidate.isTvBroadcast,
      isExplicitTvChannel: candidate.isExplicitTvChannel,
      hasValidUrl: candidate.hasValidUrl,
      ...(candidate.label ? { label: candidate.label } : {}),
      ...(candidate.languages.length > 0 ? { languages: candidate.languages } : {}),
      ...(candidate.status ? { status: candidate.status } : {}),
      ...(candidate.broadcastDay ? { broadcastDay: candidate.broadcastDay } : {}),
      ...(candidate.broadcastTime ? { broadcastTime: candidate.broadcastTime } : {}),
      ...(candidate.note ? { note: candidate.note } : {}),
      ...(candidate.episodeCount !== undefined && candidate.episodeCount !== null
        ? { episodeCount: candidate.episodeCount }
        : {}),
      ...(candidate.currentEpisode !== undefined ? { currentEpisode: candidate.currentEpisode } : {}),
      ...(candidate.liveEpisode !== undefined ? { liveEpisode: candidate.liveEpisode } : {}),
      ...(candidate.startEpisode !== undefined ? { startEpisode: candidate.startEpisode } : {}),
      ...(candidate.airingStartDate ? { airingStartDate: candidate.airingStartDate } : {}),
      ...(candidate.episodeOffset !== undefined ? { episodeOffset: candidate.episodeOffset } : {}),
      ...(candidate.episodesPerAir !== undefined ? { episodesPerAir: candidate.episodesPerAir } : {}),
      ...(candidate.seasonLabel ? { seasonLabel: candidate.seasonLabel } : {}),
      ...(candidate.currentSeason ? { currentSeason: candidate.currentSeason } : {}),
      ...(candidate.entryIndex !== undefined ? { entryIndex: candidate.entryIndex } : {}),
    });
  };

  const structuredPartners = resolveAnimeStreamingPartners(anime, {
    defaultWhenEmpty: false,
    includePlatformNamesFallback: false,
  });
  const structuredPlatformKeys = new Set<string>();

  if (structuredPartners.length > 0) {
    const allNames = structuredPartners
      .map((p) => normalizeCanonicalOttName(p.name || p.platform))
      .filter(Boolean);
    structuredPartners.forEach((partner, idx) => {
      const rawName = String(partner.name || partner.platform || '').trim();
      const canonicalName = normalizeCanonicalOttName(rawName) || rawName;
      if (!canonicalName) return;
      const canonicalLower = canonicalName.toLowerCase();
      structuredPlatformKeys.add(canonicalLower);

      const isExplicitTvChannel = isLinearTvBroadcastChannel(canonicalName);
      let directUrl: string | null =
        !isExplicitTvChannel && hasValidExternalStreamUrl(partner.url)
          ? String(partner.url).trim()
          : null;

      // Only fall back to single-URL resolver if this platform appears once and has no direct URL
      const sameNameCount = structuredPartners.filter(
        (p) => normalizeCanonicalOttName(p.name || p.platform).toLowerCase() === canonicalLower
      ).length;
      if (!directUrl && !isExplicitTvChannel && sameNameCount === 1) {
        const fallbackResolved = resolvePlatformWatchEntry(canonicalName, anime, allNames);
        if (fallbackResolved.hasValidUrl && fallbackResolved.directUrl) {
          directUrl = fallbackResolved.directUrl;
        }
      }

      const hasValidUrl = !isExplicitTvChannel && hasValidExternalStreamUrl(directUrl);
      const isTvBroadcast = isExplicitTvChannel;
      const cleanLabel = String(partner.label || '').trim() || undefined;
      const cleanLangs = filterIndianDubLanguages(partner.languages);
      const cleanStatus = normalizePlatformAiringStatus(partner.status);
      const cleanBroadcastDay = sanitizePlatformBroadcastDay(partner.broadcastDay);
      const cleanBroadcastTime = sanitizePlatformBroadcastTime(partner.broadcastTime);
      const cleanNote = sanitizePlatformNote(partner.note);
      const cleanCurrentEpisode = sanitizePlatformCurrentEpisode(partner.currentEpisode ?? partner.liveEpisode);
      const cleanLiveEpisode = sanitizePlatformCurrentEpisode(partner.liveEpisode);
      const cleanStartEpisode = sanitizePlatformStartEpisode(partner.startEpisode);
      const cleanAiringStartDate = sanitizePlatformAiringStartDate(partner.airingStartDate);
      const cleanEpisodeOffset = sanitizePlatformEpisodeOffset(partner.episodeOffset);
      const cleanEpisodesPerAir = sanitizePlatformEpisodesPerAir(partner.episodesPerAir);
      const cleanSeasonLabel = sanitizePlatformSeasonLabel(partner.seasonLabel);
      const cleanCurrentSeason = sanitizePlatformSeasonLabel(partner.currentSeason);
      const cleanEpisodeCount =
        partner.episodeCount !== undefined &&
        partner.episodeCount !== null &&
        Number.isFinite(Number(partner.episodeCount)) &&
        Number(partner.episodeCount) > 0
          ? Math.floor(Number(partner.episodeCount))
          : null;

      upsertWatchEntry({
        canonicalName,
        canonicalLower,
        directUrl,
        isTvBroadcast,
        isExplicitTvChannel,
        hasValidUrl,
        label: cleanLabel,
        languages: cleanLangs,
        status: cleanStatus,
        broadcastDay: cleanBroadcastDay,
        broadcastTime: cleanBroadcastTime,
        note: cleanNote,
        episodeCount: cleanEpisodeCount,
        currentEpisode: cleanCurrentEpisode,
        liveEpisode: cleanLiveEpisode,
        startEpisode: cleanStartEpisode,
        airingStartDate: cleanAiringStartDate,
        episodeOffset: cleanEpisodeOffset,
        episodesPerAir: cleanEpisodesPerAir,
        seasonLabel: cleanSeasonLabel,
        currentSeason: cleanCurrentSeason,
        entryIndex: idx,
        idx,
      });
    });
  }

  const fallbackList = Array.isArray(fallbackPlatformNames)
    ? fallbackPlatformNames.filter((p) => Boolean(p && p.trim().length > 0))
    : [];

  for (let i = 0; i < fallbackList.length; i++) {
    const rawPlatformName = fallbackList[i].trim();
    const canonicalName = normalizeCanonicalOttName(rawPlatformName) || rawPlatformName;
    if (!canonicalName) continue;
    const canonicalLower = canonicalName.toLowerCase();
    if (structuredPlatformKeys.has(canonicalLower)) continue;
    const resolved = resolvePlatformWatchEntry(canonicalName, anime, fallbackList);
    upsertWatchEntry({
      canonicalName: resolved.name,
      canonicalLower,
      directUrl: resolved.directUrl,
      isTvBroadcast: resolved.isTvBroadcast,
      isExplicitTvChannel: resolved.isExplicitTvChannel,
      hasValidUrl: resolved.hasValidUrl,
      languages: [],
      idx: i,
    });
  }

  return results;
}

/**
 * Formats a platform's optional broadcastDay and broadcastTime into a clean display label
 * without duplicating "IST" when already included in broadcastTime.
 */
export function formatPlatformScheduleMeta(entry: {
  broadcastDay?: string | null;
  broadcastTime?: string | null;
  episodesPerAir?: number | null;
}): string {
  const day = String(entry.broadcastDay || '').trim();
  const time = String(entry.broadcastTime || '').trim();
  const epsPerAir =
    entry.episodesPerAir !== undefined &&
    entry.episodesPerAir !== null &&
    Number(entry.episodesPerAir) > 1
      ? Math.floor(Number(entry.episodesPerAir))
      : null;
  const parts = [day, time, epsPerAir ? `${epsPerAir} eps/airing` : ''].filter(Boolean);
  return parts.join(' • ');
}

/**
 * Returns all canonically resolved platform entries whose effective IST status is `'Airing'`
 * (including `'Upcoming'` entries whose `airingStartDate <= todayIST`) for a given anime record.
 */
export function getAiringPlatformEntries(
  anime: Record<string, any> | null | undefined,
  nowIST?: Date | string | null
): ResolvedPlatformWatchEntry[] {
  if (!anime || typeof anime !== 'object') return [];

  const resolved = resolveAllPlatformWatchEntries(anime);
  const airing = resolved
    .filter((entry) => getEffectivePlatformStatus(entry, undefined, nowIST, anime) === 'Airing')
    .map((entry) => ({ ...entry, status: 'Airing' as const }));
  if (airing.length > 0) return airing;

  // Lightweight index fallback (`airing_platforms` emitted by /api/anime/index)
  const rawCompact = (anime as Record<string, any>).airing_platforms;
  if (!Array.isArray(rawCompact) || rawCompact.length === 0) return [];

  const fallbackEntries: ResolvedPlatformWatchEntry[] = [];
  for (let i = 0; i < rawCompact.length; i++) {
    const item = rawCompact[i];
    if (!item || typeof item !== 'object') continue;
    const name = normalizeCanonicalOttName(item.name || item.platform) || String(item.name || item.platform || '').trim();
    if (!name) continue;
    const cleanStartDate = sanitizePlatformAiringStartDate(item.airingStartDate);
    const effectiveStatus = getEffectivePlatformStatus(
      {
        status: item.status ?? 'Airing',
        airingStartDate: cleanStartDate,
        broadcastDay: sanitizePlatformBroadcastDay(item.broadcastDay),
        broadcastTime: sanitizePlatformBroadcastTime(item.broadcastTime),
        startEpisode: sanitizePlatformStartEpisode(item.startEpisode),
        episodeOffset: sanitizePlatformEpisodeOffset(item.episodeOffset),
        episodesPerAir: sanitizePlatformEpisodesPerAir(item.episodesPerAir ?? item.episodes_per_air),
        episodeCount:
          item.episodeCount !== undefined && item.episodeCount !== null && Number(item.episodeCount) > 0
            ? Math.floor(Number(item.episodeCount))
            : undefined,
        currentEpisode: sanitizePlatformCurrentEpisode(item.currentEpisode),
        seasonLabel: sanitizePlatformSeasonLabel(item.seasonLabel),
      },
      undefined,
      nowIST,
      anime
    );
    if (effectiveStatus !== 'Airing') continue;
    const isExplicitTvChannel = isLinearTvBroadcastChannel(name);
    const directUrl = !isExplicitTvChannel && hasValidExternalStreamUrl(item.url) ? String(item.url).trim() : null;
    const compactEpisodesPerAir = sanitizePlatformEpisodesPerAir(
      item.episodesPerAir ?? item.episodes_per_air
    );
    fallbackEntries.push({
      key: `airing::${name.toLowerCase()}::${i}`,
      name,
      directUrl,
      isTvBroadcast: isExplicitTvChannel,
      isExplicitTvChannel,
      hasValidUrl: Boolean(directUrl),
      languages: filterIndianDubLanguages(item.languages),
      status: 'Airing',
      ...(sanitizePlatformBroadcastDay(item.broadcastDay)
        ? { broadcastDay: sanitizePlatformBroadcastDay(item.broadcastDay) }
        : {}),
      ...(sanitizePlatformBroadcastTime(item.broadcastTime)
        ? { broadcastTime: sanitizePlatformBroadcastTime(item.broadcastTime) }
        : {}),
      ...(sanitizePlatformNote(item.note) ? { note: sanitizePlatformNote(item.note) } : {}),
      ...(item.episodeCount !== undefined && item.episodeCount !== null && Number(item.episodeCount) > 0
        ? { episodeCount: Math.floor(Number(item.episodeCount)) }
        : {}),
      ...(sanitizePlatformCurrentEpisode(item.currentEpisode) !== undefined
        ? { currentEpisode: sanitizePlatformCurrentEpisode(item.currentEpisode) }
        : {}),
      ...(sanitizePlatformStartEpisode(item.startEpisode) !== undefined
        ? { startEpisode: sanitizePlatformStartEpisode(item.startEpisode) }
        : {}),
      ...(cleanStartDate ? { airingStartDate: cleanStartDate } : {}),
      ...(sanitizePlatformEpisodeOffset(item.episodeOffset) !== undefined
        ? { episodeOffset: sanitizePlatformEpisodeOffset(item.episodeOffset) }
        : {}),
      ...(compactEpisodesPerAir !== undefined ? { episodesPerAir: compactEpisodesPerAir } : {}),
      ...(sanitizePlatformSeasonLabel(item.seasonLabel)
        ? { seasonLabel: sanitizePlatformSeasonLabel(item.seasonLabel) }
        : {}),
      entryIndex:
        typeof item.entryIndex === 'number' && Number.isFinite(item.entryIndex)
          ? item.entryIndex
          : i,
    });
  }
  return fallbackEntries;
}

/**
 * Returns all canonically resolved platform entries whose effective IST status is `'Upcoming'`
 * (either explicit `'Upcoming'` before/without start date, or `'Airing'` with a future `airingStartDate`).
 */
export function getUpcomingPlatformEntries(
  anime: Record<string, any> | null | undefined,
  nowIST?: Date | string | null
): ResolvedPlatformWatchEntry[] {
  if (!anime || typeof anime !== 'object') return [];

  const resolved = resolveAllPlatformWatchEntries(anime);
  const upcoming = resolved
    .filter((entry) => getEffectivePlatformStatus(entry, undefined, nowIST) === 'Upcoming')
    .map((entry) => ({ ...entry, status: 'Upcoming' as const }));
  if (upcoming.length > 0) return upcoming;

  const rawCompact = (anime as Record<string, any>).airing_platforms;
  if (!Array.isArray(rawCompact) || rawCompact.length === 0) return [];

  const fallbackEntries: ResolvedPlatformWatchEntry[] = [];
  for (let i = 0; i < rawCompact.length; i++) {
    const item = rawCompact[i];
    if (!item || typeof item !== 'object') continue;
    const name = normalizeCanonicalOttName(item.name || item.platform) || String(item.name || item.platform || '').trim();
    if (!name) continue;
    const cleanStartDate = sanitizePlatformAiringStartDate(item.airingStartDate);
    const effectiveStatus = getEffectivePlatformStatus(
      { status: item.status ?? 'Airing', airingStartDate: cleanStartDate },
      undefined,
      nowIST
    );
    if (effectiveStatus !== 'Upcoming') continue;
    const isExplicitTvChannel = isLinearTvBroadcastChannel(name);
    const directUrl = !isExplicitTvChannel && hasValidExternalStreamUrl(item.url) ? String(item.url).trim() : null;
    const compactEpisodesPerAir = sanitizePlatformEpisodesPerAir(
      item.episodesPerAir ?? item.episodes_per_air
    );
    fallbackEntries.push({
      key: `upcoming::${name.toLowerCase()}::${i}`,
      name,
      directUrl,
      isTvBroadcast: isExplicitTvChannel,
      isExplicitTvChannel,
      hasValidUrl: Boolean(directUrl),
      languages: filterIndianDubLanguages(item.languages),
      status: 'Upcoming',
      ...(sanitizePlatformBroadcastDay(item.broadcastDay)
        ? { broadcastDay: sanitizePlatformBroadcastDay(item.broadcastDay) }
        : {}),
      ...(sanitizePlatformBroadcastTime(item.broadcastTime)
        ? { broadcastTime: sanitizePlatformBroadcastTime(item.broadcastTime) }
        : {}),
      ...(sanitizePlatformNote(item.note) ? { note: sanitizePlatformNote(item.note) } : {}),
      ...(item.episodeCount !== undefined && item.episodeCount !== null && Number(item.episodeCount) > 0
        ? { episodeCount: Math.floor(Number(item.episodeCount)) }
        : {}),
      ...(sanitizePlatformCurrentEpisode(item.currentEpisode) !== undefined
        ? { currentEpisode: sanitizePlatformCurrentEpisode(item.currentEpisode) }
        : {}),
      ...(sanitizePlatformStartEpisode(item.startEpisode) !== undefined
        ? { startEpisode: sanitizePlatformStartEpisode(item.startEpisode) }
        : {}),
      ...(cleanStartDate ? { airingStartDate: cleanStartDate } : {}),
      ...(sanitizePlatformEpisodeOffset(item.episodeOffset) !== undefined
        ? { episodeOffset: sanitizePlatformEpisodeOffset(item.episodeOffset) }
        : {}),
      ...(compactEpisodesPerAir !== undefined ? { episodesPerAir: compactEpisodesPerAir } : {}),
      ...(sanitizePlatformSeasonLabel(item.seasonLabel)
        ? { seasonLabel: sanitizePlatformSeasonLabel(item.seasonLabel) }
        : {}),
      entryIndex:
        typeof item.entryIndex === 'number' && Number.isFinite(item.entryIndex)
          ? item.entryIndex
          : i,
    });
  }
  return fallbackEntries;
}

/**
 * Formats the badge text inside the hero "Where to Watch" CTA button based on
 * the breakdown of OTT streaming platforms vs TV Broadcast channels.
 */
export function formatWhereToWatchCtaBadge(
  entries: Array<{ isTvBroadcast: boolean }>
): string | null {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  const tvCount = entries.filter((e) => e.isTvBroadcast).length;
  const ottCount = entries.length - tvCount;

  if (ottCount === 0 && tvCount > 0) {
    return tvCount === 1 ? '1 TV Channel' : `${tvCount} TV Channels`;
  }
  if (tvCount === 0 && ottCount > 0) {
    return `${ottCount} OTT`;
  }
  return `${entries.length} Platforms`;
}

/**
 * Returns true when an anime is available exclusively on Indian TV broadcast channels
 * (e.g. Sony YAY!, Cartoon Network India, ETV Bal Bharat, Hungama TV) and NOT on OTT streaming.
 */
export function isTvBroadcastOnly(anime: {
  platform?: unknown;
  platforms?: unknown;
  platforms_data?: unknown;
  streaming_partners?: unknown;
}): boolean {
  const platforms = extractAnimePlatformsNormalized(anime);
  if (platforms.length === 0) return false;
  return platforms.every((p) => isTvBroadcastPlatformName(p));
}

export function computeOttHubStats<
  T extends {
    id: number | string;
    slug?: string | null;
    title: string;
    cover_image?: string;
    cover_url?: string;
    rating?: number;
    popularity?: number;
    platform?: unknown;
    platforms?: unknown;
    platforms_data?: unknown;
    streaming_partners?: unknown;
  },
>(catalog: T[]): OttHubItemStat[] {
  const safeList = Array.isArray(catalog) ? catalog : [];

  // Pre-extract platforms per anime once
  const enriched = safeList.map((anime) => ({
    anime,
    platforms: extractAnimePlatformsNormalized(anime),
  }));

  return MAJOR_INDIAN_OTTS.map((config) => {
    const matching = enriched.filter((entry) => matchesPlatformConfig(entry.platforms, config));
    const exclusive = matching.filter((entry) => entry.platforms.length === 1);

    // Pick top 3 highlights by rating/popularity (preferring exclusives first)
    const sorted = [...matching].sort((a, b) => {
      const aExcl = a.platforms.length === 1 ? 1 : 0;
      const bExcl = b.platforms.length === 1 ? 1 : 0;
      if (bExcl !== aExcl) return bExcl - aExcl;
      const popDiff = (Number(b.anime.popularity) || 0) - (Number(a.anime.popularity) || 0);
      if (popDiff !== 0) return popDiff;
      return (Number(b.anime.rating) || 0) - (Number(a.anime.rating) || 0);
    });

    const highlights = sorted.slice(0, 3).map(({ anime }) => ({
      id: anime.id,
      slug: anime.slug ?? null,
      title: anime.title,
      cover_image: anime.cover_image || anime.cover_url || '/logo.png',
      rating: Number(anime.rating) || 0,
    }));

    return {
      platform: config,
      count: matching.length,
      exclusiveCount: exclusive.length,
      highlights,
    };
  });
}

export function readMySubscriptions(userId?: string | null): string[] {
  try {
    const parsed = readScopedJson<unknown>(MY_SUBSCRIPTIONS_STORAGE_KEY, [], userId);
    if (!Array.isArray(parsed)) return [];
    const validIds = new Set(MAJOR_INDIAN_OTTS.map((p) => p.id));
    return Array.from(
      new Set(
        parsed
          .map((item) => normalizeCanonicalOttName(item) || String(item))
          .filter((id) => validIds.has(id))
      )
    );
  } catch {
    return [];
  }
}

export function writeMySubscriptions(platforms: string[], userId?: string | null): string[] {
  const validIds = new Set(MAJOR_INDIAN_OTTS.map((p) => p.id));
  const clean = Array.from(
    new Set(
      (platforms || [])
        .map((item) => normalizeCanonicalOttName(item) || String(item))
        .filter((id) => validIds.has(id))
    )
  );
  try {
    writeScopedJson(MY_SUBSCRIPTIONS_STORAGE_KEY, clean, userId);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(MY_SUBSCRIPTIONS_EVENT, { detail: { platforms: clean } }));
    }
  } catch {}
  return clean;
}

export function readMySubscriptionsEnabled(userId?: string | null): boolean {
  try {
    return readScopedString(MY_SUBSCRIPTIONS_ENABLED_KEY, userId, 'false') === 'true';
  } catch {
    return false;
  }
}

export function writeMySubscriptionsEnabled(enabled: boolean, userId?: string | null): boolean {
  const val = Boolean(enabled);
  try {
    writeScopedString(MY_SUBSCRIPTIONS_ENABLED_KEY, val ? 'true' : 'false', userId);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(MY_SUBSCRIPTIONS_EVENT, { detail: { enabled: val } }));
    }
  } catch {}
  return val;
}

export interface SubscriptionCoverageResult {
  language: string;
  selectedPlatforms: string[];
  coveredCount: number;
  totalCount: number;
  percentage: number;
}

/**
 * Calculates exact percentage and count of dubbed anime (for a given language or all languages)
 * covered by the user's selected OTT subscriptions.
 */
export function calculateSubscriptionCoverage<
  T extends {
    languages?: unknown;
    platform?: unknown;
    platforms?: unknown;
    platforms_data?: unknown;
    streaming_partners?: unknown;
  },
>(
  catalog: T[],
  selectedPlatforms: string[],
  language = 'All'
): SubscriptionCoverageResult {
  const safeCatalog = Array.isArray(catalog) ? catalog : [];
  const cleanLang = (language || 'All').trim();
  const filterByLang = cleanLang && cleanLang.toLowerCase() !== 'all';

  const matchingLangCatalog = filterByLang
    ? safeCatalog.filter((anime) => {
        const raw = anime.languages;
        const langStr = Array.isArray(raw) ? raw.join(',') : String(raw || '');
        return langStr.toLowerCase().includes(cleanLang.toLowerCase());
      })
    : safeCatalog;

  const totalCount = matchingLangCatalog.length;
  const cleanSelected = Array.isArray(selectedPlatforms)
    ? selectedPlatforms.map(String).filter(Boolean)
    : [];

  if (totalCount === 0 || cleanSelected.length === 0) {
    return {
      language: filterByLang ? cleanLang : 'All Indian',
      selectedPlatforms: cleanSelected,
      coveredCount: 0,
      totalCount,
      percentage: 0,
    };
  }

  const coveredCount = matchingLangCatalog.filter((anime) =>
    matchesSelectedPlatforms(anime, cleanSelected)
  ).length;
  const percentage = Math.round((coveredCount / totalCount) * 100);

  return {
    language: filterByLang ? cleanLang : 'All Indian',
    selectedPlatforms: cleanSelected,
    coveredCount,
    totalCount,
    percentage,
  };
}

export const OTT_COVERAGE_LANGUAGES = [
  'All',
  'Tamil',
  'Hindi',
  'Telugu',
  'Malayalam',
  'Kannada',
  'Bengali',
] as const;

/**
 * Checks whether an anime (or a specific platform entry on it) has explicit
 * verification metadata. Never returns true merely because a platform name exists.
 */
export function hasExplicitPlatformVerification(
  anime: Record<string, any> | null | undefined,
  platformName?: string
): boolean {
  if (!anime || typeof anime !== 'object') return false;

  const isTruthyFlag = (val: unknown): boolean =>
    val === true || val === 1 || val === '1' || val === 'true';

  const checkStructuredEntries = (raw: unknown): boolean => {
    let entries: unknown = raw;
    if (typeof entries === 'string') {
      const trimmed = entries.trim();
      if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return false;
      try {
        entries = JSON.parse(trimmed);
      } catch {
        return false;
      }
    }

    const list = Array.isArray(entries)
      ? entries
      : entries && typeof entries === 'object'
        ? Object.entries(entries as Record<string, any>).map(([k, v]) =>
            v && typeof v === 'object' ? { name: k, ...v } : { name: k }
          )
        : [];

    const targetNorm = platformName ? normalizeCanonicalOttName(platformName).toLowerCase() : '';

    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, any>;
      const explicitlyVerified =
        isTruthyFlag(obj.verified) ||
        isTruthyFlag(obj.is_verified) ||
        isTruthyFlag(obj.isVerified) ||
        isTruthyFlag(obj.india_verified);
      if (!explicitlyVerified) continue;

      if (!targetNorm) return true;
      const candidateName = normalizeCanonicalOttName(
        obj.name ?? obj.platform ?? obj.title ?? ''
      ).toLowerCase();
      if (candidateName && candidateName === targetNorm) {
        return true;
      }
    }

    return false;
  };

  if (
    checkStructuredEntries(anime.platforms_data) ||
    checkStructuredEntries(anime.streaming_partners)
  ) {
    return true;
  }

  return (
    isTruthyFlag(anime.ott_verified) ||
    isTruthyFlag(anime.is_ott_verified) ||
    isTruthyFlag(anime.isOttVerified) ||
    isTruthyFlag(anime.india_verified)
  );
}

const KNOWN_WATCH_LANGUAGE_TOKENS = new Set([
  'hindi',
  'tamil',
  'telugu',
  'malayalam',
  'kannada',
  'bengali',
  'marathi',
  'gujarati',
  'punjabi',
  'odia',
  'oriya',
  'assamese',
  'urdu',
  'english',
  'japanese',
  'hi',
  'ta',
  'te',
  'ml',
  'kn',
  'bn',
  'mr',
  'gu',
  'pa',
  'or',
  'as',
  'ur',
  'en',
  'ja',
  'jp',
  'jpn',
]);

/**
 * Returns true when a platform card header sub-label (e.g. "Hindi", "Tamil & Telugu",
 * "Hindi, Tamil", "Tamil / Telugu", "Hindi + Tamil", "Hindi Dub") is solely language
 * names or repeats the card's displayed language pills.
 */
export function isLanguageOnlyPlatformSubLabel(
  rawLabel: string | null | undefined,
  entryLanguages: readonly string[] = []
): boolean {
  const trimmed = String(rawLabel || '').trim();
  if (!trimmed) return false;

  const entryLangSet = new Set(
    entryLanguages
      .map((l) => String(l || '').trim().toLowerCase())
      .filter(Boolean)
  );

  const parts = trimmed
    .split(/\s*(?:,|&|\+|\/|\||•|\band\b)\s*/i)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);

  if (parts.length === 0) return false;

  return parts.every((part) => {
    const normalized = part.replace(/\s+(?:dub|dubbed|audio)$/i, '').trim();
    return (
      KNOWN_WATCH_LANGUAGE_TOKENS.has(part) ||
      KNOWN_WATCH_LANGUAGE_TOKENS.has(normalized) ||
      entryLangSet.has(part) ||
      entryLangSet.has(normalized)
    );
  });
}

/**
 * Computes the optional non-language header sub-label rendered after `•` next to the
 * platform name in "Where to Watch (India)" cards.
 * - Never auto-generates a language suffix from `entry.languages` (languages appear once as pills below).
 * - Suppresses `entry.label` (or `seasonLabel`) whenever it is language-only or repeats `languages`.
 * - Preserves explicit non-language labels like "S3" or "Season 3".
 */
export function resolveWhereToWatchHeaderSubLabel(
  entry: {
    label?: string | null;
    seasonLabel?: string | null;
    languages?: readonly string[] | null;
  },
  options: {
    isMultiLinkPlatform?: boolean;
    displayedLanguages?: readonly string[];
  } = {}
): string {
  const langs = [
    ...(Array.isArray(entry.languages) ? entry.languages : []),
    ...(Array.isArray(options.displayedLanguages) ? options.displayedLanguages : []),
  ];

  const explicitLabel = String(entry.label || '').trim();
  if (explicitLabel && !isLanguageOnlyPlatformSubLabel(explicitLabel, langs)) {
    return explicitLabel;
  }

  if (options.isMultiLinkPlatform) {
    const seasonLabel = String(entry.seasonLabel || '').trim();
    if (seasonLabel && !isLanguageOnlyPlatformSubLabel(seasonLabel, langs)) {
      return seasonLabel;
    }
  }

  return '';
}

