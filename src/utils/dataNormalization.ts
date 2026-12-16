export interface MixedEntryLike {
  type?: string;
  entryType?: string;
  name?: string;
  episodes?: number | string | null;
  episodeCount?: number | string | null;
}

/**
 * Normalizes a platform string or array of platform names by splitting on `|` or `,`,
 * trimming and collapsing whitespace, deduplicating case-insensitively (preserving
 * first-seen casing), sorting alphabetically, and rejoining with `|`.
 */
export function normalizePlatformString(rawPlatform: unknown): string {
  const rawTokens: string[] = [];

  if (Array.isArray(rawPlatform)) {
    for (const item of rawPlatform) {
      if (item !== null && item !== undefined) {
        rawTokens.push(...String(item).split(/[|,]/));
      }
    }
  } else if (typeof rawPlatform === 'string') {
    rawTokens.push(...rawPlatform.split(/[|,]/));
  } else if (rawPlatform !== null && rawPlatform !== undefined) {
    rawTokens.push(...String(rawPlatform).split(/[|,]/));
  }

  const deduped = new Map<string, string>();
  for (const token of rawTokens) {
    const cleaned = token.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!deduped.has(key)) {
      deduped.set(key, cleaned);
    }
  }

  return Array.from(deduped.values())
    .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }))
    .join('|');
}

/**
 * Splits a single or array platform representation (`"Crunchyroll|Netflix"`,
 * `"Crunchyroll, Netflix"`, `"Netflix / JioCinema"`, `"Crunchyroll • Netflix"`,
 * or `platforms_data` partner lists) into an ordered, case-insensitively
 * deduplicated list of clean platform names.
 */
export function parsePlatformList(
  rawPlatform: unknown,
  rawPlatforms?: unknown,
  rawPlatformsData?: unknown,
  options: { defaultFallback?: string[] } = {}
): string[] {
  const deduped = new Map<string, string>();
  const pushToken = (val: unknown) => {
    if (val === null || val === undefined) return;
    if (Array.isArray(val)) {
      val.forEach(pushToken);
      return;
    }
    if (typeof val === 'object') {
      const rec = val as Record<string, unknown>;
      pushToken(
        pickFirstNonEmptyPlatformName(
          rec.name,
          rec.platform,
          rec.provider,
          rec.platform_name,
          rec.channel,
          rec.channel_name
        ) || inferPlatformNameFromUrl(rec.url)
      );
      return;
    }
    const text = String(val);
    for (const part of text.split(/[|,•/]+/)) {
      const cleaned = part.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (!deduped.has(key)) {
        deduped.set(key, cleaned);
      }
    }
  };

  pushToken(rawPlatforms);
  pushToken(rawPlatform);

  if (rawPlatformsData) {
    const parsedPartners = normalizeStreamingPartners(rawPlatformsData);
    for (const partner of parsedPartners) {
      pushToken(partner.name || partner.platform);
    }
  }

  if (deduped.size === 0 && Array.isArray(options.defaultFallback)) {
    return [...options.defaultFallback];
  }
  return Array.from(deduped.values());
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Parses an optional release season string from either a row/body object or a raw value.
 * Returns `null` when omitted or blank instead of hardcoding `'Spring'`.
 */
export function parseOptionalSeason(input: unknown, maxLen = 50): string | null {
  const rawCandidate = isPlainRecord(input)
    ? input.current_season ??
      input.currentSeason ??
      input.season ??
      input.Season ??
      input.release_season ??
      input['Release Season'] ??
      input.releaseSeason ??
      input.ReleaseSeason
    : input;

  if (rawCandidate === null || rawCandidate === undefined) return null;
  const cleaned = String(rawCandidate)
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  const bareNumberMatch = /^(\d{1,2})$/.exec(cleaned);
  if (bareNumberMatch) {
    const num = Number(bareNumberMatch[1]);
    if (Number.isFinite(num) && num >= 1) {
      return `Season ${num}`.slice(0, maxLen);
    }
    return null;
  }
  return cleaned.slice(0, maxLen);
}

/**
 * Parses an optional positive integer episode count from either a row/body object
 * or a raw value, optionally falling back to summing positive `mixedEntries` counts.
 * Returns `null` when omitted or blank instead of hardcoding `12`.
 */
export function parseOptionalEpisodesCount(
  input: unknown,
  mixedEntries?: MixedEntryLike[] | null
): number | null {
  const rawCandidate = isPlainRecord(input)
    ? input.episodes_count ??
      input.Episodes ??
      input.episodes ??
      input.episodesCount ??
      input.episode_count ??
      input.totalEpisodes ??
      input['Total Episodes']
    : input;

  if (rawCandidate !== null && rawCandidate !== undefined) {
    if (typeof rawCandidate === 'number') {
      if (Number.isFinite(rawCandidate) && rawCandidate > 0) {
        return Math.floor(rawCandidate);
      }
    } else {
      const trimmed = String(rawCandidate).trim();
      if (trimmed !== '') {
        const parsed = parseInt(trimmed, 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          return parsed;
        }
      }
    }
  }

  if (Array.isArray(mixedEntries) && mixedEntries.length > 0) {
    let total = 0;
    let hasPositive = false;
    for (const entry of mixedEntries) {
      const entryStatus = String(
        (entry as Record<string, unknown>)?.status ??
          (entry as Record<string, unknown>)?.airing_status ??
          ''
      )
        .trim()
        .toLowerCase();
      if (entryStatus.includes('upcoming')) continue;
      const epRaw = entry?.episodes ?? entry?.episodeCount;
      if (epRaw === null || epRaw === undefined || String(epRaw).trim() === '') continue;
      const epNum = Number(epRaw);
      if (Number.isFinite(epNum) && epNum > 0) {
        total += Math.floor(epNum);
        hasPositive = true;
      }
    }
    if (hasPositive) return total;
  }

  return null;
}

/**
 * Parses CSV `Seasons` (`Season 1:26|Season 2:11`) or pre-parsed `mixed_entries`
 * and computes `episodes_per_season` without injecting fake `12` defaults.
 */
export function parseCsvMixedEntriesAndEpisodesPerSeason(
  rawSeasons: unknown,
  rawEntries: unknown,
  rawEpisodesPerSeason?: unknown
): {
  mixedEntries: Array<{ type: string; name: string; episodes: number | null }>;
  episodesPerSeason: string;
} {
  let mixedEntries: Array<{ type: string; name: string; episodes: number | null }> = [];

  if (Array.isArray(rawEntries)) {
    mixedEntries = rawEntries
      .map((entry: MixedEntryLike) => {
        const name = String(entry?.name || '').trim();
        const epRaw = entry?.episodes ?? entry?.episodeCount;
        const parsedEp =
          epRaw !== null && epRaw !== undefined && String(epRaw).trim() !== ''
            ? parseInt(String(epRaw), 10)
            : NaN;
        return {
          type: String(entry?.type || entry?.entryType || 'Season').trim() || 'Season',
          name,
          episodes: Number.isFinite(parsedEp) && parsedEp > 0 ? parsedEp : null,
        };
      })
      .filter((e) => e.name !== '');
  } else if (typeof rawSeasons === 'string' && rawSeasons.trim().length > 0) {
    mixedEntries = rawSeasons
      .split('|')
      .map((entry) => {
        const [name, eps] = entry.split(':');
        const parsedEp = eps !== undefined && eps.trim() !== '' ? parseInt(eps.trim(), 10) : NaN;
        return {
          type: 'Season',
          name: name ? name.trim() : '',
          episodes: Number.isFinite(parsedEp) && parsedEp > 0 ? parsedEp : null,
        };
      })
      .filter((e) => e.name !== '');
  }

  const numericSeasonEps = mixedEntries
    .map((e) => (e.episodes !== null && e.episodes > 0 ? String(e.episodes) : ''))
    .filter(Boolean);

  let episodesPerSeason = '';
  if (numericSeasonEps.length > 0) {
    episodesPerSeason = numericSeasonEps.join('|');
  } else if (typeof rawEpisodesPerSeason === 'string' && rawEpisodesPerSeason.trim() !== '') {
    episodesPerSeason = rawEpisodesPerSeason.trim();
  }

  return { mixedEntries, episodesPerSeason };
}

export type PlatformAiringStatus = 'Upcoming' | 'Airing' | 'Completed' | 'Partial';

export function normalizePlatformAiringStatus(raw: unknown): PlatformAiringStatus | undefined {
  const token = String(raw ?? '')
    .replace(/<[^>]*>/g, '')
    .trim()
    .toLowerCase();
  if (!token || token === 'default' || token === 'inherit') return undefined;
  if (token === 'upcoming' || token === 'announced' || token === 'not yet aired' || token === 'scheduled') {
    return 'Upcoming';
  }
  if (token === 'airing' || token === 'ongoing' || token === 'simulcast') return 'Airing';
  if (token === 'completed' || token === 'complete' || token === 'finished') return 'Completed';
  if (token === 'partial' || token === 'incomplete') return 'Partial';
  return undefined;
}

export function sanitizePlatformBroadcastDay(raw: unknown): string | undefined {
  const cleaned = String(raw ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return undefined;
  const lower = cleaned.toLowerCase().replace(/\u2013|\u2014/g, '-');
  if (lower === 'daily' || lower === 'every day' || lower === 'everyday') return 'Daily';
  if (
    lower === 'mon-fri' ||
    lower === 'mon - fri' ||
    lower === 'mon to fri' ||
    lower === 'monday-friday' ||
    lower === 'monday - friday' ||
    lower === 'monday to friday' ||
    lower === 'weekday' ||
    lower === 'weekdays' ||
    lower === 'mon-fri (weekdays)'
  ) {
    return 'Mon-Fri';
  }
  if (
    lower === 'sat-sun' ||
    lower === 'sat - sun' ||
    lower === 'sat to sun' ||
    lower === 'saturday-sunday' ||
    lower === 'saturday - sunday' ||
    lower === 'saturday to sunday' ||
    lower === 'weekend' ||
    lower === 'weekends' ||
    lower === 'sat-sun (weekends)'
  ) {
    return 'Sat-Sun';
  }
  const canonicalDay = normalizeBroadcastDay({ broadcast_day: cleaned });
  if (canonicalDay) return canonicalDay;
  return cleaned.slice(0, 40);
}

export function sanitizePlatformBroadcastTime(raw: unknown): string | undefined {
  const cleaned = String(raw ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned ? cleaned.slice(0, 40) : undefined;
}

export function sanitizePlatformNote(raw: unknown): string | undefined {
  const cleaned = String(raw ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned ? cleaned.slice(0, 160) : undefined;
}

export function sanitizePlatformCurrentEpisode(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || String(raw).trim() === '') return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1) return undefined;
  return Math.min(5000, Math.floor(num));
}

export function sanitizePlatformStartEpisode(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || String(raw).trim() === '') return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1) return undefined;
  return Math.min(5000, Math.floor(num));
}

export function sanitizePlatformAiringStartDate(raw: unknown): string | undefined {
  const cleaned = String(raw ?? '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return undefined;
  const [yStr, mStr, dStr] = cleaned.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  if (!Number.isFinite(year) || year < 1970 || year > 2100) return undefined;
  if (!Number.isFinite(month) || month < 1 || month > 12) return undefined;
  if (!Number.isFinite(day) || day < 1 || day > 31) return undefined;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return undefined;
  }
  return cleaned;
}

export function sanitizePlatformEpisodeOffset(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || String(raw).trim() === '') return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num)) return undefined;
  const clamped = Math.max(-200, Math.min(500, Math.trunc(num)));
  return clamped === 0 ? undefined : clamped;
}

export function sanitizePlatformSeasonLabel(raw: unknown): string | undefined {
  const cleaned = String(raw ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned ? cleaned.slice(0, 24) : undefined;
}

export function sanitizePlatformEpisodesPerAir(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || String(raw).trim() === '') return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num)) return undefined;
  const clamped = Math.min(24, Math.floor(num));
  return clamped > 1 ? clamped : undefined;
}

export interface NormalizedStreamingPartner {
  name: string;
  platform: string;
  url: string;
  languages: string[];
  label?: string;
  episodeCount?: number | null;
  isTvBroadcast?: boolean;
  deliveryType?: string;
  status?: PlatformAiringStatus;
  broadcastDay?: string;
  broadcastTime?: string;
  note?: string;
  currentEpisode?: number;
  liveEpisode?: number;
  startEpisode?: number;
  airingStartDate?: string;
  episodeOffset?: number;
  episodesPerAir?: number;
  seasonLabel?: string;
  currentSeason?: string;
}

/**
 * Normalizes a streaming partner URL into a stable comparison key for exact-duplicate detection.
 * Preserves query parameters (e.g. YouTube `?list=...` playlist IDs) while ignoring case in scheme/host
 * and redundant trailing slashes.
 */
export function normalizeStreamingPartnerUrlKey(rawUrl: unknown): string {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    const search = parsed.search || '';
    const hash = parsed.hash || '';
    return `${parsed.protocol.toLowerCase()}//${host}${pathname}${search}${hash}`;
  } catch {
    return trimmed.replace(/\/+$/, '').toLowerCase();
  }
}

export const CANONICAL_STREAMING_PLATFORMS = [
  'Crunchyroll',
  'Netflix',
  'JioCinema',
  'JioHotstar',
  'YouTube',
  'YouTube (Muse India)',
  'YouTube (Ani-One)',
  'YouTube (Ani-One India)',
  'Disney+ Hotstar',
  'Prime Video',
  'Anime Times',
  'Sony YAY!',
  'Sony LIV',
  'Bilibili',
  'Cartoon Network India',
  'ETV Bal Bharat',
  'Zee5',
] as const;

const CANONICAL_PLATFORM_LOOKUP: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const name of CANONICAL_STREAMING_PLATFORMS) {
    map[name.toLowerCase()] = name;
  }
  // Unambiguous spacing/naming aliases
  map['amazon prime'] = 'Prime Video';
  map['amazon prime video'] = 'Prime Video';
  map['primevideo'] = 'Prime Video';
  map['jio hotstar'] = 'JioHotstar';
  map['jio cinema'] = 'JioCinema';
  map['disney hotstar'] = 'Disney+ Hotstar';
  map['disney+hotstar'] = 'Disney+ Hotstar';
  map['sony yay'] = 'Sony YAY!';
  map['sonyliv'] = 'Sony LIV';
  map['muse india'] = 'YouTube (Muse India)';
  map['muse india (youtube)'] = 'YouTube (Muse India)';
  map['muse asia'] = 'YouTube (Muse India)';
  map['muse asia (youtube)'] = 'YouTube (Muse India)';
  map['youtube (muse asia)'] = 'YouTube (Muse India)';
  map['ani-one'] = 'YouTube (Ani-One)';
  map['ani-one (youtube)'] = 'YouTube (Ani-One)';
  map['ani-one india'] = 'YouTube (Ani-One India)';
  map['ani-one india (youtube)'] = 'YouTube (Ani-One India)';
  map['ani-one asia'] = 'YouTube (Ani-One India)';
  map['ani-one asia (youtube)'] = 'YouTube (Ani-One India)';
  map['youtube (ani-one asia)'] = 'YouTube (Ani-One India)';
  map['anione india'] = 'YouTube (Ani-One India)';
  return map;
})();

/**
 * Trims, collapses whitespace, and matches a platform name case-insensitively
 * against the canonical UI dropdown options in DubInfoModal.
 */
export function matchCanonicalPlatformName(rawName: unknown): string {
  if (rawName === null || rawName === undefined) return '';
  const cleaned = String(rawName)
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return CANONICAL_PLATFORM_LOOKUP[cleaned.toLowerCase()] ?? cleaned;
}

/**
 * Parses a CSV `platforms` cell supporting:
 * - Multi-platform with URLs: `PlatformName::URL|PlatformName2::URL2`
 * - Multiple links for the same platform (e.g. two YouTube playlists with different URLs)
 * - Single platform with URL: `Prime Video::https://www.primevideo.com/detail/xyz`
 * - Backward-compatible single or pipe/comma-separated names without URLs: `Crunchyroll`, `JioHotstar|Crunchyroll`, `Netflix, Crunchyroll`
 * - Already-structured partner arrays or JSON strings
 *
 * Trims names and URLs, matches platform names case-insensitively to canonical UI options,
 * and returns the exact partner array structure used by D1 and DubInfoModal.
 */
export function parseCsvPlatformsField(
  rawInput: unknown,
  fallbackLanguages?: unknown,
  fallbackWatchUrl?: unknown
): {
  partners: NormalizedStreamingPartner[];
  platformString: string;
  primaryUrl: string;
} {
  const cleanLangs = normalizePartnerLanguages(fallbackLanguages);
  const cleanFallbackUrl =
    typeof fallbackWatchUrl === 'string' ? fallbackWatchUrl.trim() : '';

  const deduped = new Map<string, NormalizedStreamingPartner>();
  const upsertPartner = (
    rawName: unknown,
    rawUrl: unknown,
    rawLangs?: unknown,
    rawLabel?: unknown
  ) => {
    const canonicalName = matchCanonicalPlatformName(rawName);
    if (!canonicalName) return;
    const url = typeof rawUrl === 'string' ? rawUrl.trim() : String(rawUrl ?? '').trim();
    const label = typeof rawLabel === 'string' ? rawLabel.trim() : '';
    const explicitLangs = normalizePartnerLanguages(rawLangs);
    const languages = explicitLangs.length > 0 ? explicitLangs : [...cleanLangs];
    const urlKey = normalizeStreamingPartnerUrlKey(url);
    const langSignature = [...languages].map((l) => l.toLowerCase()).sort().join(',');
    const key = urlKey
      ? `${canonicalName.toLowerCase()}::${urlKey}`
      : `${canonicalName.toLowerCase()}::::${label.toLowerCase()}::${langSignature}`;
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, {
        name: canonicalName,
        platform: canonicalName,
        url,
        languages,
        ...(label ? { label } : {}),
      });
    } else {
      if (!existing.url && url) {
        existing.url = url;
      }
      if (!existing.label && label) {
        existing.label = label;
      }
      if (existing.languages.length === 0 && languages.length > 0) {
        existing.languages = languages;
      }
    }
  };

  let handledStructured = false;
  if (Array.isArray(rawInput)) {
    handledStructured = true;
    const normalized = normalizeStreamingPartners(rawInput);
    for (const p of normalized) {
      upsertPartner(p.name || p.platform, p.url, p.languages, p.label);
    }
  } else if (typeof rawInput === 'string' && rawInput.trim().startsWith('[')) {
    const normalized = normalizeStreamingPartners(rawInput);
    if (normalized.length > 0) {
      handledStructured = true;
      for (const p of normalized) {
        upsertPartner(p.name || p.platform, p.url, p.languages, p.label);
      }
    }
  }

  if (!handledStructured && typeof rawInput === 'string' && rawInput.trim()) {
    const text = rawInput.trim();
    const segments = text.includes('::') ? text.split('|') : text.split(/[|,]/);
    for (const seg of segments) {
      const trimmedSeg = seg.trim();
      if (!trimmedSeg) continue;
      const sepIdx = trimmedSeg.indexOf('::');
      if (sepIdx !== -1) {
        const rawName = trimmedSeg.slice(0, sepIdx);
        const rawUrl = trimmedSeg.slice(sepIdx + 2);
        upsertPartner(rawName, rawUrl);
      } else {
        upsertPartner(trimmedSeg, '');
      }
    }
  }

  const partners = Array.from(deduped.values());
  if (partners.length === 1 && !partners[0].url && cleanFallbackUrl) {
    partners[0].url = cleanFallbackUrl;
  }

  const platformString = normalizePlatformString(partners.map((p) => p.name));
  const primaryUrl = deriveOfficialSourceUrlFromPartners(partners) || cleanFallbackUrl;

  return {
    partners,
    platformString,
    primaryUrl,
  };
}

/**
 * Normalizes a per-platform languages value (array or comma/pipe-delimited string)
 * into a deduplicated array of clean language names, preserving insertion order.
 */
export function normalizePartnerLanguages(rawLanguages: unknown): string[] {
  const rawTokens: string[] = [];
  if (Array.isArray(rawLanguages)) {
    for (const item of rawLanguages) {
      if (item !== null && item !== undefined) {
        rawTokens.push(...String(item).split(/[,/|]+/));
      }
    }
  } else if (typeof rawLanguages === 'string') {
    rawTokens.push(...rawLanguages.split(/[,/|]+/));
  }

  const deduped = new Map<string, string>();
  for (const token of rawTokens) {
    const cleaned = token.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!deduped.has(key)) {
      deduped.set(key, cleaned);
    }
  }
  return Array.from(deduped.values());
}

function pickFirstNonEmptyPlatformName(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (candidate === null || candidate === undefined) continue;
    const cleaned = String(candidate)
      .replace(/<[^>]*>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned) return cleaned;
  }
  return '';
}

export function inferPlatformNameFromUrl(rawUrl: unknown): string {
  const cleanUrl = String(rawUrl || '').trim();
  if (!cleanUrl) return '';
  if (/crunchyroll\.com/i.test(cleanUrl)) return 'Crunchyroll';
  if (/netflix\.com/i.test(cleanUrl)) return 'Netflix';
  if (/jiohotstar\.com|hotstar\.com|jiocinema\.com/i.test(cleanUrl)) return 'JioHotstar';
  if (/animetimes\.com/i.test(cleanUrl)) return 'Anime Times';
  if (/primevideo\.com|amazon\.(com|in)/i.test(cleanUrl)) return 'Prime Video';
  if (/youtube\.com|youtu\.be/i.test(cleanUrl)) return 'YouTube';
  if (/sonyliv\.com/i.test(cleanUrl)) return 'Sony LIV';
  if (/zee5\.com/i.test(cleanUrl)) return 'Zee5';
  if (/bilibili\.(tv|com)/i.test(cleanUrl)) return 'Bilibili';
  return '';
}

/**
 * Normalizes nested streaming partner payloads (JSON string or array of objects)
 * so every platform item preserves its name, platform alias, url, languages array, and optional label.
 */
export function normalizeStreamingPartners(rawPartners: unknown): NormalizedStreamingPartner[] {
  let list: unknown[] = [];
  if (Array.isArray(rawPartners)) {
    list = rawPartners;
  } else if (typeof rawPartners === 'string' && rawPartners.trim()) {
    const trimmed = rawPartners.trim();
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        list = parsed;
      } else if (parsed && typeof parsed === 'object') {
        list = Object.entries(parsed as Record<string, unknown>).map(([k, v]) => {
          if (v && typeof v === 'object' && !Array.isArray(v)) {
            return { name: k, ...(v as Record<string, unknown>) };
          }
          return { name: k, url: typeof v === 'string' ? v : '' };
        });
      }
    } catch {
      if (trimmed.includes('::')) {
        const segments = trimmed.split('|');
        for (const seg of segments) {
          const cleanSeg = seg.trim();
          if (!cleanSeg) continue;
          const idx = cleanSeg.indexOf('::');
          if (idx !== -1) {
            list.push({
              name: cleanSeg.slice(0, idx).trim(),
              url: cleanSeg.slice(idx + 2).trim(),
            });
          } else {
            list.push({ name: cleanSeg, url: '' });
          }
        }
      } else {
        return [];
      }
    }
  } else if (rawPartners && typeof rawPartners === 'object') {
    list = Object.entries(rawPartners as Record<string, unknown>).map(([k, v]) => {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        return { name: k, ...(v as Record<string, unknown>) };
      }
      return { name: k, url: typeof v === 'string' ? v : '' };
    });
  }

  const normalized: NormalizedStreamingPartner[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawName = pickFirstNonEmptyPlatformName(
      rec.name,
      rec.platform,
      rec.provider,
      rec.platform_name,
      rec.channel,
      rec.channel_name
    );
    const rawUrl = String(
      rec.url ??
        rec.watch_url ??
        rec.watchUrl ??
        rec.link ??
        rec.watchLink ??
        rec.stream_url ??
        rec.streamUrl ??
        rec.official_source_url ??
        rec.officialSourceUrl ??
        rec.source_url ??
        rec.sourceUrl ??
        rec.href ??
        ''
    ).trim();
    const rawLabel = String(rec.label ?? rec.subtitle ?? rec.playlistLabel ?? '')
      .replace(/<[^>]*>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    const languages = normalizePartnerLanguages(
      rec.languages ?? rec.dubs ?? rec.audio_languages ?? rec.dubLanguages
    );
    const rawEpisodeCount = rec.episodeCount ?? rec.episode_count;
    const parsedEpCount =
      rawEpisodeCount !== undefined && rawEpisodeCount !== null && String(rawEpisodeCount).trim() !== ''
        ? Number(rawEpisodeCount)
        : null;
    const isTvBroadcast =
      rec.isTvBroadcast === true ||
      rec.is_tv_broadcast === true ||
      String(rec.deliveryType ?? rec.delivery_type ?? '')
        .trim()
        .toLowerCase() === 'tv';
    const platformStatus = normalizePlatformAiringStatus(
      rec.status ?? rec.airing_status ?? rec.airingStatus ?? rec.platformStatus
    );
    const broadcastDay = sanitizePlatformBroadcastDay(rec.broadcastDay ?? rec.broadcast_day);
    const broadcastTime = sanitizePlatformBroadcastTime(rec.broadcastTime ?? rec.broadcast_time);
    const note = sanitizePlatformNote(rec.note ?? rec.airing_note ?? rec.airingNote);
    const currentEpisode = sanitizePlatformCurrentEpisode(
      rec.currentEpisode ?? rec.current_episode ?? rec.liveEpisode ?? rec.live_episode ?? rec.latestEpisode ?? rec.latest_episode
    );
    const liveEpisode = sanitizePlatformCurrentEpisode(
      rec.liveEpisode ?? rec.live_episode
    );
    const startEpisode = sanitizePlatformStartEpisode(
      rec.startEpisode ?? rec.start_episode ?? rec.startingEpisode ?? rec.starting_episode
    );
    const airingStartDate = sanitizePlatformAiringStartDate(
      rec.airingStartDate ?? rec.airing_start_date ?? rec.startDate ?? rec.start_date
    );
    const episodeOffset = sanitizePlatformEpisodeOffset(
      rec.episodeOffset ?? rec.episode_offset
    );
    const episodesPerAir = sanitizePlatformEpisodesPerAir(
      rec.episodesPerAir ?? rec.episodes_per_air ?? rec.epsPerAir ?? rec.eps_per_air
    );
    const seasonLabel = sanitizePlatformSeasonLabel(
      rec.seasonLabel ?? rec.season_label
    );
    const currentSeason = sanitizePlatformSeasonLabel(
      rec.currentSeason ?? rec.current_season
    );
    const inferredUrlName = !rawName ? inferPlatformNameFromUrl(rawUrl) : '';
    const resolvedName = rawName || inferredUrlName || (rawUrl ? 'Streaming Platform' : '');
    if (!resolvedName) continue;
    normalized.push({
      name: resolvedName,
      platform: resolvedName,
      url: rawUrl,
      languages,
      ...(rawLabel ? { label: rawLabel } : {}),
      ...(parsedEpCount !== null && Number.isFinite(parsedEpCount) ? { episodeCount: parsedEpCount } : {}),
      ...(isTvBroadcast ? { isTvBroadcast: true, deliveryType: 'tv' } : {}),
      ...(platformStatus ? { status: platformStatus } : {}),
      ...(broadcastDay ? { broadcastDay } : {}),
      ...(broadcastTime ? { broadcastTime } : {}),
      ...(note ? { note } : {}),
      ...(currentEpisode !== undefined ? { currentEpisode } : {}),
      ...(liveEpisode !== undefined ? { liveEpisode } : {}),
      ...(startEpisode !== undefined ? { startEpisode } : {}),
      ...(airingStartDate ? { airingStartDate } : {}),
      ...(episodeOffset !== undefined ? { episodeOffset } : {}),
      ...(episodesPerAir !== undefined ? { episodesPerAir } : {}),
      ...(seasonLabel ? { seasonLabel } : {}),
      ...(currentSeason ? { currentSeason } : {}),
    });
  }
  return normalized;
}

const PLATFORM_DOMAIN_PATTERNS: Array<{ pattern: RegExp; platforms: string[] }> = [
  { pattern: /crunchyroll\.com/i, platforms: ['crunchyroll'] },
  { pattern: /netflix\.com/i, platforms: ['netflix'] },
  {
    pattern: /hotstar\.com|jiocinema\.com|jiohotstar\.com/i,
    platforms: ['jiohotstar', 'jiocinema', 'disney+ hotstar', 'hotstar'],
  },
  {
    pattern: /primevideo\.com|amazon\.(com|in)/i,
    platforms: ['prime video', 'anime times', 'amazon prime'],
  },
  {
    pattern: /youtube\.com|youtu\.be/i,
    platforms: [
      'youtube',
      'youtube (muse india)',
      'youtube (ani-one)',
      'youtube (ani-one india)',
      'muse india',
      'ani-one india',
      'ani-one',
    ],
  },
  { pattern: /sonyliv\.com/i, platforms: ['sony liv', 'sonyliv'] },
  { pattern: /zee5\.com/i, platforms: ['zee5'] },
  { pattern: /bilibili\.(tv|com)/i, platforms: ['bilibili'] },
];

export function doesUrlMatchStreamingPlatform(url: string, platformName: string): boolean {
  const cleanUrl = String(url || '').trim();
  const cleanPlat = String(platformName || '').trim().toLowerCase();
  const canonicalPlat = matchCanonicalPlatformName(platformName).toLowerCase();
  if (!cleanUrl || !cleanPlat) return false;

  for (const entry of PLATFORM_DOMAIN_PATTERNS) {
    if (entry.pattern.test(cleanUrl)) {
      return entry.platforms.some(
        (p) =>
          cleanPlat === p ||
          canonicalPlat === p ||
          cleanPlat.includes(p) ||
          canonicalPlat.includes(p)
      );
    }
  }
  return false;
}

export interface ResolveStreamingPartnersOptions {
  fallbackLanguages?: unknown;
  defaultWhenEmpty?: boolean;
  includePlatformNamesFallback?: boolean;
  /**
   * When true, if `platforms_data` (or `platformsData`) is explicitly present as an array
   * (including an empty array `[]` / `'[]'`), treat it as the single authoritative source
   * without merging legacy `streaming_partners`, `watch_providers`, `platform`, or `watch_url`.
   */
  authoritativeOnly?: boolean;
}

/**
 * Checks whether an anime record carries an explicit `platforms_data` / `platformsData`
 * JSON array (including `[]` / `'[]'`).
 */
export function hasExplicitPlatformsData(record: unknown): boolean {
  if (!record || typeof record !== 'object') return false;
  const rec = record as Record<string, unknown>;
  const raw =
    rec.platforms_data !== undefined && rec.platforms_data !== null && rec.platforms_data !== ''
      ? rec.platforms_data
      : rec.platformsData !== undefined && rec.platformsData !== null && rec.platformsData !== ''
        ? rec.platformsData
        : undefined;
  if (raw === undefined) return false;
  if (Array.isArray(raw)) return true;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('[')) return false;
    try {
      return Array.isArray(JSON.parse(trimmed));
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Resolves all streaming partner entries and URLs from an anime record.
 *
 * When `platforms_data` (or `platformsData`) is present as an explicit structured array,
 * it is treated as the single authoritative source (so stale `streaming_partners`,
 * `watch_providers`, `platform`, or `watch_url` values can never resurrect deleted platforms).
 * When `platforms_data` is absent or empty (unless `authoritativeOnly: true`), falls back
 * across legacy D1/frontend OTT fields.
 */
export function resolveAnimeStreamingPartners(
  record: unknown,
  options: ResolveStreamingPartnersOptions = {}
): NormalizedStreamingPartner[] {
  const defaultWhenEmpty = options.defaultWhenEmpty === true;
  const includePlatformNamesFallback = options.includePlatformNamesFallback !== false;
  const authoritativeOnly = options.authoritativeOnly === true;

  if (!record || typeof record !== 'object') {
    const fallbackLangs = normalizePartnerLanguages(options.fallbackLanguages);
    return defaultWhenEmpty
      ? [{ name: 'Crunchyroll', platform: 'Crunchyroll', url: '', languages: fallbackLangs }]
      : [];
  }

  const rec = record as Record<string, unknown>;
  const fallbackLangs = normalizePartnerLanguages(
    options.fallbackLanguages ?? rec.languages ?? rec.dubLanguages
  );

  // 0. Authoritative single-source check: when `platforms_data` is explicitly present as an array,
  // use it exclusively so stale legacy fields (`streaming_partners`, `platform`, `watch_url`) never
  // resurrect deleted platforms or copy deleted URLs onto remaining entries.
  const rawAuthoritativePlatformsData =
    rec.platforms_data !== undefined && rec.platforms_data !== null && rec.platforms_data !== ''
      ? rec.platforms_data
      : rec.platformsData !== undefined && rec.platformsData !== null && rec.platformsData !== ''
        ? rec.platformsData
        : undefined;
  let hasAuthoritativeArray = false;
  if (Array.isArray(rawAuthoritativePlatformsData)) {
    hasAuthoritativeArray = true;
  } else if (
    typeof rawAuthoritativePlatformsData === 'string' &&
    rawAuthoritativePlatformsData.trim().startsWith('[')
  ) {
    try {
      hasAuthoritativeArray = Array.isArray(JSON.parse(rawAuthoritativePlatformsData.trim()));
    } catch {
      hasAuthoritativeArray = false;
    }
  }

  if (hasAuthoritativeArray) {
    const rawNormalizedAuthoritative = normalizeStreamingPartners(rawAuthoritativePlatformsData);
    const seenExactSignatures = new Set<string>();
    const authoritativePartners: NormalizedStreamingPartner[] = [];
    for (const item of rawNormalizedAuthoritative) {
      const sig = [
        matchCanonicalPlatformName(item.name).toLowerCase(),
        normalizeStreamingPartnerUrlKey(item.url),
        String(item.status || '').trim().toLowerCase(),
        String(item.label || '').trim().toLowerCase(),
        String(item.seasonLabel || '').trim().toLowerCase(),
        [...item.languages].map((l) => l.trim().toLowerCase()).filter(Boolean).sort().join(','),
        String(item.note || '').trim().toLowerCase(),
        String(item.broadcastDay || '').trim().toLowerCase(),
        String(item.broadcastTime || '').trim().toLowerCase(),
        String(item.airingStartDate || '').trim(),
      ].join('|');
      if (seenExactSignatures.has(sig)) continue;
      seenExactSignatures.add(sig);
      authoritativePartners.push(item);
    }
    if (authoritativePartners.length > 0 || authoritativeOnly) {
      if (
        !authoritativeOnly &&
        authoritativePartners.length === 1 &&
        !authoritativePartners[0].url &&
        !authoritativePartners[0].isTvBroadcast
      ) {
        const singleFallbackUrls = [
          rec.watch_url,
          rec.watchUrl,
          rec.watchLink,
          rec.stream_url,
          rec.streamUrl,
          rec.official_source_url,
          rec.officialSourceUrl,
          rec.source_url,
          rec.sourceUrl,
        ];
        for (const rawUrl of singleFallbackUrls) {
          if (typeof rawUrl !== 'string') continue;
          const clean = rawUrl.trim();
          if (clean && doesUrlMatchStreamingPlatform(clean, authoritativePartners[0].name)) {
            authoritativePartners[0].url = clean;
            break;
          }
        }
      }
      if (fallbackLangs.length > 0) {
        if (authoritativePartners.length === 1 && authoritativePartners[0].languages.length === 0) {
          authoritativePartners[0].languages = [...fallbackLangs];
        } else if (
          authoritativePartners.length > 1 &&
          defaultWhenEmpty &&
          authoritativePartners.every((p) => p.languages.length === 0)
        ) {
          authoritativePartners[0].languages = [...fallbackLangs];
        }
      }
      if (authoritativePartners.length === 0 && defaultWhenEmpty) {
        return [{ name: 'Crunchyroll', platform: 'Crunchyroll', url: '', languages: fallbackLangs }];
      }
      return authoritativePartners;
    }
  }

  // 1. Legacy fallback: collect structured partner lists across candidate fields (never short-circuiting on '[]')
  const candidateSources: unknown[] = [
    rec.platforms_data,
    rec.platformsData,
    rec.streaming_partners,
    rec.streamingPartners,
    rec.watch_providers,
    rec.watchProviders,
    rec.platform_links,
    rec.platformLinks,
    rec.streaming_links,
    rec.streamingLinks,
  ];

  if (
    (Array.isArray(rec.platforms) && rec.platforms.some((p) => p && typeof p === 'object')) ||
    (typeof rec.platforms === 'string' &&
      (rec.platforms.trim().startsWith('[') ||
        rec.platforms.trim().startsWith('{') ||
        rec.platforms.includes('::')))
  ) {
    candidateSources.push(rec.platforms);
  }
  if (
    typeof rec.platform === 'string' &&
    (rec.platform.trim().startsWith('[') ||
      rec.platform.trim().startsWith('{') ||
      rec.platform.includes('::'))
  ) {
    candidateSources.push(rec.platform);
  }

  const parsedSourceLists: NormalizedStreamingPartner[][] = [];
  for (const src of candidateSources) {
    if (src === null || src === undefined || src === '' || src === '[]' || src === '{}') continue;
    const parsed = normalizeStreamingPartners(src);
    if (parsed.length > 0) {
      parsedSourceLists.push(parsed);
    }
  }

  // Prefer the first source that has at least one non-empty URL, or else the first non-empty source
  const primaryIdx = parsedSourceLists.findIndex((list) => list.some((p) => Boolean(p.url)));
  const orderedLists =
    primaryIdx > 0
      ? [
          parsedSourceLists[primaryIdx],
          ...parsedSourceLists.slice(0, primaryIdx),
          ...parsedSourceLists.slice(primaryIdx + 1),
        ]
      : parsedSourceLists;

  const partners: NormalizedStreamingPartner[] = [];
  const samePlatformName = (a: string, b: string): boolean => {
    const aLower = a.trim().toLowerCase();
    const bLower = b.trim().toLowerCase();
    if (!aLower || !bLower) return false;
    if (aLower === bLower) return true;
    const aCanonical = matchCanonicalPlatformName(a).toLowerCase();
    const bCanonical = matchCanonicalPlatformName(b).toLowerCase();
    return Boolean(aCanonical && bCanonical && aCanonical === bCanonical);
  };
  const findPartnerByName = (name: string): NormalizedStreamingPartner | undefined =>
    partners.find((p) => samePlatformName(p.name, name));

  const langSignature = (langs: string[]): string =>
    [...langs].map((l) => l.trim().toLowerCase()).filter(Boolean).sort().join(',');

  const mergeMissingFields = (
    target: NormalizedStreamingPartner,
    source: NormalizedStreamingPartner
  ) => {
    if (!target.url && source.url) {
      target.url = source.url;
    }
    if (!target.label && source.label) {
      target.label = source.label;
    }
    if (source.languages.length > 0) {
      target.languages = normalizePartnerLanguages([...target.languages, ...source.languages]);
    }
    if (
      (target.episodeCount === undefined || target.episodeCount === null) &&
      source.episodeCount !== undefined &&
      source.episodeCount !== null
    ) {
      target.episodeCount = source.episodeCount;
    }
    if (!target.isTvBroadcast && source.isTvBroadcast) {
      target.isTvBroadcast = true;
      target.deliveryType = source.deliveryType || 'tv';
    }
    if (source.status === 'Airing') {
      target.status = 'Airing';
    } else if (!target.status && source.status) {
      target.status = source.status;
    }
    if (!target.broadcastDay && source.broadcastDay) {
      target.broadcastDay = source.broadcastDay;
    }
    if (!target.broadcastTime && source.broadcastTime) {
      target.broadcastTime = source.broadcastTime;
    }
    if (!target.note && source.note) {
      target.note = source.note;
    }
    if (target.currentEpisode === undefined && source.currentEpisode !== undefined) {
      target.currentEpisode = source.currentEpisode;
    }
    if (target.liveEpisode === undefined && source.liveEpisode !== undefined) {
      target.liveEpisode = source.liveEpisode;
    }
    if (target.startEpisode === undefined && source.startEpisode !== undefined) {
      target.startEpisode = source.startEpisode;
    }
    if (!target.airingStartDate && source.airingStartDate) {
      target.airingStartDate = source.airingStartDate;
    }
    if (target.episodeOffset === undefined && source.episodeOffset !== undefined) {
      target.episodeOffset = source.episodeOffset;
    }
    if (target.episodesPerAir === undefined && source.episodesPerAir !== undefined) {
      target.episodesPerAir = source.episodesPerAir;
    }
    if (!target.seasonLabel && source.seasonLabel) {
      target.seasonLabel = source.seasonLabel;
    }
    if (!target.currentSeason && source.currentSeason) {
      target.currentSeason = source.currentSeason;
    }
  };

  for (let listIdx = 0; listIdx < orderedLists.length; listIdx++) {
    const list = orderedLists[listIdx];
    for (const item of list) {
      const itemName = item.name || item.platform;
      const itemUrlKey = normalizeStreamingPartnerUrlKey(item.url);
      const itemLabelLower = String(item.label || '').trim().toLowerCase();
      const itemLangSig = langSignature(item.languages);

      // 1. Check for genuine exact duplicate across all identity fields
      const itemStatus = item.status || '';
      const itemSeasonLabel = String(item.seasonLabel || '').trim().toLowerCase();
      const itemBroadcastDay = String(item.broadcastDay || '').trim().toLowerCase();
      const itemStartDate = String(item.airingStartDate || '').trim();

      let exactMatch: NormalizedStreamingPartner | undefined;
      if (listIdx === 0) {
        exactMatch = partners.find(
          (p) =>
            samePlatformName(p.name, itemName) &&
            normalizeStreamingPartnerUrlKey(p.url) === itemUrlKey &&
            (p.status || '') === itemStatus &&
            String(p.label || '').trim().toLowerCase() === itemLabelLower &&
            String(p.seasonLabel || '').trim().toLowerCase() === itemSeasonLabel &&
            langSignature(p.languages) === itemLangSig &&
            String(p.broadcastDay || '').trim().toLowerCase() === itemBroadcastDay &&
            String(p.airingStartDate || '').trim() === itemStartDate
        );
      } else if (itemUrlKey) {
        exactMatch = partners.find(
          (p) =>
            samePlatformName(p.name, itemName) &&
            normalizeStreamingPartnerUrlKey(p.url) === itemUrlKey &&
            (p.status || '') === itemStatus &&
            String(p.label || '').trim().toLowerCase() === itemLabelLower &&
            String(p.seasonLabel || '').trim().toLowerCase() === itemSeasonLabel &&
            langSignature(p.languages) === itemLangSig &&
            String(p.broadcastDay || '').trim().toLowerCase() === itemBroadcastDay &&
            String(p.airingStartDate || '').trim() === itemStartDate
        );
      } else {
        // In secondary fallback lists without URL, skip only if any entry for that platform already exists
        exactMatch = findPartnerByName(itemName);
      }

      if (exactMatch) {
        mergeMissingFields(exactMatch, item);
        continue;
      }

      // 2. For secondary fallback lists with a URL, backfill an existing single-entry empty-URL partner of the same platform if compatible
      if (listIdx > 0 && itemUrlKey) {
        const sameNamePartners = partners.filter((p) => samePlatformName(p.name, itemName));
        const emptyTarget =
          sameNamePartners.length === 1 && !normalizeStreamingPartnerUrlKey(sameNamePartners[0].url)
            ? sameNamePartners[0]
            : undefined;
        if (emptyTarget) {
          mergeMissingFields(emptyTarget, item);
          continue;
        }
      }

      // 3. Preserve entry (primary list items always preserved; secondary list items preserved when they carry a distinct URL)
      if (listIdx === 0 || Boolean(item.url)) {
        partners.push({
          name: item.name,
          platform: item.platform || item.name,
          url: item.url,
          languages: [...item.languages],
          ...(item.label ? { label: item.label } : {}),
          ...(item.episodeCount !== undefined && item.episodeCount !== null
            ? { episodeCount: item.episodeCount }
            : {}),
          ...(item.isTvBroadcast
            ? { isTvBroadcast: true, deliveryType: item.deliveryType || 'tv' }
            : {}),
          ...(item.status ? { status: item.status } : {}),
          ...(item.broadcastDay ? { broadcastDay: item.broadcastDay } : {}),
          ...(item.broadcastTime ? { broadcastTime: item.broadcastTime } : {}),
          ...(item.note ? { note: item.note } : {}),
          ...(item.currentEpisode !== undefined ? { currentEpisode: item.currentEpisode } : {}),
          ...(item.liveEpisode !== undefined ? { liveEpisode: item.liveEpisode } : {}),
          ...(item.startEpisode !== undefined ? { startEpisode: item.startEpisode } : {}),
          ...(item.airingStartDate ? { airingStartDate: item.airingStartDate } : {}),
          ...(item.episodeOffset !== undefined ? { episodeOffset: item.episodeOffset } : {}),
          ...(item.episodesPerAir !== undefined ? { episodesPerAir: item.episodesPerAir } : {}),
          ...(item.seasonLabel ? { seasonLabel: item.seasonLabel } : {}),
          ...(item.currentSeason ? { currentSeason: item.currentSeason } : {}),
        });
      }
    }
  }

  // 2. Collect single-URL fallback columns on the anime row
  const singleUrlFields = [
    rec.watch_url,
    rec.watchUrl,
    rec.watchLink,
    rec.stream_url,
    rec.streamUrl,
    rec.official_source_url,
    rec.officialSourceUrl,
    rec.source_url,
    rec.sourceUrl,
  ];
  const fallbackUrls: string[] = [];
  for (const rawUrl of singleUrlFields) {
    if (typeof rawUrl === 'string') {
      const clean = rawUrl.trim();
      if (clean && !fallbackUrls.includes(clean)) {
        fallbackUrls.push(clean);
      }
    }
  }

  // 3. Ensure all platforms from platform / platforms string are included when includePlatformNamesFallback is true (or when partners is empty and a fallback URL exists)
  if (includePlatformNamesFallback || (partners.length === 0 && fallbackUrls.length > 0)) {
    const platList = parsePlatformList(rec.platform, rec.platforms, undefined, {
      defaultFallback: partners.length === 0 && defaultWhenEmpty ? ['Crunchyroll'] : [],
    });
    for (const platName of platList) {
      const canonical = matchCanonicalPlatformName(platName) || platName;
      if (!findPartnerByName(canonical)) {
        partners.push({
          name: canonical,
          platform: canonical,
          url: '',
          languages: [],
        });
      }
    }
  }

  // 4. Backfill any missing partner URL from single-URL columns (only when that URL isn't already assigned to a partner)
  for (const candidateUrl of fallbackUrls) {
    const candidateKey = normalizeStreamingPartnerUrlKey(candidateUrl);
    const alreadyAssigned = partners.some(
      (p) => normalizeStreamingPartnerUrlKey(p.url) === candidateKey
    );
    if (alreadyAssigned) continue;

    // First try domain-based matching onto an empty partner row (never borrow onto multi-entry same-platform groups)
    const domainMatched = partners.find((p) => {
      if (p.url || !doesUrlMatchStreamingPlatform(candidateUrl, p.name)) return false;
      const sameNameCount = partners.filter((other) => samePlatformName(other.name, p.name)).length;
      return sameNameCount === 1;
    });
    if (domainMatched) {
      domainMatched.url = candidateUrl;
      continue;
    }

    // Otherwise, if no partner has any URL yet (or there is only 1 partner and its URL is empty), assign to the first partner
    if (partners.length === 1 && !partners[0].url) {
      partners[0].url = candidateUrl;
    }
  }

  // 5. Backfill languages when missing
  if (fallbackLangs.length > 0) {
    if (partners.length === 1 && partners[0].languages.length === 0) {
      partners[0].languages = [...fallbackLangs];
    } else if (
      partners.length > 1 &&
      defaultWhenEmpty &&
      partners.every((p) => p.languages.length === 0)
    ) {
      partners[0].languages = [...fallbackLangs];
    }
  }

  if (partners.length === 0 && defaultWhenEmpty) {
    return [
      {
        name: 'Crunchyroll',
        platform: 'Crunchyroll',
        url: fallbackUrls[0] || '',
        languages: fallbackLangs,
      },
    ];
  }

  return partners;
}

/**
 * Computes a deduplicated comma-separated global languages string across all
 * streaming partner entries for catalog filtering and summary stats.
 */
export function deriveAggregateLanguagesFromPartners(partners: NormalizedStreamingPartner[]): string {
  const deduped = new Map<string, string>();
  for (const partner of partners) {
    for (const lang of partner.languages || []) {
      const cleaned = lang.trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (!deduped.has(key)) {
        deduped.set(key, cleaned);
      }
    }
  }
  return Array.from(deduped.values()).join(', ');
}

export interface StreamingPartnerInput {
  name?: string;
  platform?: string;
  url?: string;
  languages?: string[];
  label?: string;
  episodeCount?: number | null;
  isTvBroadcast?: boolean;
  deliveryType?: string;
  status?: PlatformAiringStatus | string;
  broadcastDay?: string;
  broadcastTime?: string;
  note?: string;
  currentEpisode?: number | string | null;
  liveEpisode?: number | string | null;
  startEpisode?: number | string | null;
  airingStartDate?: string;
  episodeOffset?: number | string | null;
  episodesPerAir?: number | string | null;
  seasonLabel?: string;
  currentSeason?: string;
}

/**
 * Serializes streaming partners for backend submission:
 * - When there is only 1 platform, auto-syncs its `languages` array from the
 *   globally selected languages (Mixed Entries 'Available Languages').
 * - When there are 2+ platforms (including multiple links for the same platform),
 *   preserves each row's URL, optional label, airing metadata, and selected `languages` array,
 *   deduplicating ONLY exact `(platform name + normalized URL)` duplicates.
 */
export function buildStreamingPartnersPayload(
  partners: StreamingPartnerInput[],
  globalLanguages: string[],
  defaultPlatform = 'Crunchyroll',
  fallbackLanguages: string[] = ['Tamil', 'Hindi']
): {
  serializedPartners: NormalizedStreamingPartner[];
  derivedGlobalDubs: string[];
} {
  const cleanGlobalLangs = normalizePartnerLanguages(globalLanguages);
  const cleanFallback = normalizePartnerLanguages(fallbackLanguages);
  const resolvedGlobalOrFallback =
    cleanGlobalLangs.length > 0 ? cleanGlobalLangs : cleanFallback;

  if (!Array.isArray(partners) || partners.length === 0) {
    return {
      serializedPartners: [],
      derivedGlobalDubs: resolvedGlobalOrFallback,
    };
  }

  if (partners.length === 1) {
    const p = partners[0] || {};
    const cleanUrl = String(p.url || '').trim();
    const resolvedName =
      pickFirstNonEmptyPlatformName(
        p.name,
        p.platform,
        (p as Record<string, unknown>).provider,
        (p as Record<string, unknown>).platform_name
      ) ||
      inferPlatformNameFromUrl(cleanUrl) ||
      defaultPlatform;
    const cleanLabel = String(p.label || '').trim().slice(0, 80);
    const cleanStatus = normalizePlatformAiringStatus(p.status);
    const cleanBroadcastDay = sanitizePlatformBroadcastDay(p.broadcastDay);
    const cleanBroadcastTime = sanitizePlatformBroadcastTime(p.broadcastTime);
    const cleanNote = sanitizePlatformNote(p.note);
    const cleanCurrentEp = sanitizePlatformCurrentEpisode(p.currentEpisode);
    const cleanLiveEp = sanitizePlatformCurrentEpisode(p.liveEpisode);
    const cleanStartEp = sanitizePlatformStartEpisode(p.startEpisode);
    const cleanStartDate = sanitizePlatformAiringStartDate(p.airingStartDate);
    const cleanEpOffset = sanitizePlatformEpisodeOffset(p.episodeOffset);
    const cleanEpisodesPerAir = sanitizePlatformEpisodesPerAir(p.episodesPerAir);
    const cleanSeasonLabel = sanitizePlatformSeasonLabel(p.seasonLabel);
    const cleanCurrentSeason = sanitizePlatformSeasonLabel(p.currentSeason);
    return {
      serializedPartners: [
        {
          name: resolvedName,
          platform: resolvedName,
          url: cleanUrl,
          languages: resolvedGlobalOrFallback,
          ...(cleanLabel ? { label: cleanLabel } : {}),
          ...(p.episodeCount !== undefined && p.episodeCount !== null
            ? { episodeCount: p.episodeCount }
            : {}),
          ...(p.isTvBroadcast ? { isTvBroadcast: true, deliveryType: p.deliveryType || 'tv' } : {}),
          ...(cleanStatus ? { status: cleanStatus } : {}),
          ...(cleanBroadcastDay ? { broadcastDay: cleanBroadcastDay } : {}),
          ...(cleanBroadcastTime ? { broadcastTime: cleanBroadcastTime } : {}),
          ...(cleanNote ? { note: cleanNote } : {}),
          ...(cleanCurrentEp !== undefined ? { currentEpisode: cleanCurrentEp } : {}),
          ...(cleanLiveEp !== undefined ? { liveEpisode: cleanLiveEp } : {}),
          ...(cleanStartEp !== undefined ? { startEpisode: cleanStartEp } : {}),
          ...(cleanStartDate ? { airingStartDate: cleanStartDate } : {}),
          ...(cleanEpOffset !== undefined ? { episodeOffset: cleanEpOffset } : {}),
          ...(cleanEpisodesPerAir !== undefined ? { episodesPerAir: cleanEpisodesPerAir } : {}),
          ...(cleanSeasonLabel ? { seasonLabel: cleanSeasonLabel } : {}),
          ...(cleanCurrentSeason ? { currentSeason: cleanCurrentSeason } : {}),
        },
      ],
      derivedGlobalDubs: resolvedGlobalOrFallback,
    };
  }

  const deduped: NormalizedStreamingPartner[] = [];
  for (const p of partners) {
    const cleanUrl = String(p?.url || '').trim();
    const resolvedName =
      pickFirstNonEmptyPlatformName(
        p?.name,
        p?.platform,
        (p as Record<string, unknown> | undefined)?.provider,
        (p as Record<string, unknown> | undefined)?.platform_name
      ) ||
      inferPlatformNameFromUrl(cleanUrl) ||
      (cleanUrl ? 'Streaming Platform' : defaultPlatform);
    const cleanLabel = String(p?.label || '').trim().slice(0, 80);
    const cleanLangs = normalizePartnerLanguages(p?.languages);
    const cleanStatus = normalizePlatformAiringStatus(p?.status);
    const cleanBroadcastDay = sanitizePlatformBroadcastDay(p?.broadcastDay);
    const cleanBroadcastTime = sanitizePlatformBroadcastTime(p?.broadcastTime);
    const cleanNote = sanitizePlatformNote(p?.note);
    const cleanCurrentEp = sanitizePlatformCurrentEpisode(p?.currentEpisode);
    const cleanLiveEp = sanitizePlatformCurrentEpisode(p?.liveEpisode);
    const cleanStartEp = sanitizePlatformStartEpisode(p?.startEpisode);
    const cleanStartDate = sanitizePlatformAiringStartDate(p?.airingStartDate);
    const cleanEpOffset = sanitizePlatformEpisodeOffset(p?.episodeOffset);
    const cleanEpisodesPerAir = sanitizePlatformEpisodesPerAir(p?.episodesPerAir);
    const cleanSeasonLabel = sanitizePlatformSeasonLabel(p?.seasonLabel);
    const cleanCurrentSeason = sanitizePlatformSeasonLabel(p?.currentSeason);
    const urlKey = normalizeStreamingPartnerUrlKey(cleanUrl);
    const canonicalLower = matchCanonicalPlatformName(resolvedName).toLowerCase();

    // Only deduplicate when entries are genuinely identical across platform, url, status, label, seasonLabel, languages, broadcastDay, and airingStartDate
    const cleanLangSig = [...cleanLangs].map((l) => l.trim().toLowerCase()).filter(Boolean).sort().join(',');
    const cleanSeasonKey = String(cleanSeasonLabel || '').trim().toLowerCase();
    const cleanDayKey = String(cleanBroadcastDay || '').trim().toLowerCase();
    const cleanDateKey = String(cleanStartDate || '').trim();
    const existingExact = deduped.find(
      (item) =>
        matchCanonicalPlatformName(item.name).toLowerCase() === canonicalLower &&
        normalizeStreamingPartnerUrlKey(item.url) === urlKey &&
        (item.status || '') === (cleanStatus || '') &&
        String(item.label || '').trim().toLowerCase() === cleanLabel.toLowerCase() &&
        String(item.seasonLabel || '').trim().toLowerCase() === cleanSeasonKey &&
        [...(item.languages || [])].map((l) => l.trim().toLowerCase()).filter(Boolean).sort().join(',') === cleanLangSig &&
        String(item.broadcastDay || '').trim().toLowerCase() === cleanDayKey &&
        String(item.airingStartDate || '').trim() === cleanDateKey
    );

    if (existingExact) {
      if (!existingExact.label && cleanLabel) {
        existingExact.label = cleanLabel;
      }
      if (cleanLangs.length > 0) {
        existingExact.languages = normalizePartnerLanguages([
          ...existingExact.languages,
          ...cleanLangs,
        ]);
      }
      if (cleanStatus === 'Airing') {
        existingExact.status = 'Airing';
      } else if (!existingExact.status && cleanStatus) {
        existingExact.status = cleanStatus;
      }
      if (!existingExact.broadcastDay && cleanBroadcastDay) {
        existingExact.broadcastDay = cleanBroadcastDay;
      }
      if (!existingExact.broadcastTime && cleanBroadcastTime) {
        existingExact.broadcastTime = cleanBroadcastTime;
      }
      if (!existingExact.note && cleanNote) {
        existingExact.note = cleanNote;
      }
      if (existingExact.currentEpisode === undefined && cleanCurrentEp !== undefined) {
        existingExact.currentEpisode = cleanCurrentEp;
      }
      if (existingExact.liveEpisode === undefined && cleanLiveEp !== undefined) {
        existingExact.liveEpisode = cleanLiveEp;
      }
      if (existingExact.startEpisode === undefined && cleanStartEp !== undefined) {
        existingExact.startEpisode = cleanStartEp;
      }
      if (!existingExact.airingStartDate && cleanStartDate) {
        existingExact.airingStartDate = cleanStartDate;
      }
      if (existingExact.episodeOffset === undefined && cleanEpOffset !== undefined) {
        existingExact.episodeOffset = cleanEpOffset;
      }
      if (existingExact.episodesPerAir === undefined && cleanEpisodesPerAir !== undefined) {
        existingExact.episodesPerAir = cleanEpisodesPerAir;
      }
      if (!existingExact.seasonLabel && cleanSeasonLabel) {
        existingExact.seasonLabel = cleanSeasonLabel;
      }
      if (!existingExact.currentSeason && cleanCurrentSeason) {
        existingExact.currentSeason = cleanCurrentSeason;
      }
      continue;
    }

    deduped.push({
      name: resolvedName,
      platform: resolvedName,
      url: cleanUrl,
      languages: cleanLangs,
      ...(cleanLabel ? { label: cleanLabel } : {}),
      ...(p?.episodeCount !== undefined && p?.episodeCount !== null
        ? { episodeCount: p.episodeCount }
        : {}),
      ...(p?.isTvBroadcast ? { isTvBroadcast: true, deliveryType: p.deliveryType || 'tv' } : {}),
      ...(cleanStatus ? { status: cleanStatus } : {}),
      ...(cleanBroadcastDay ? { broadcastDay: cleanBroadcastDay } : {}),
      ...(cleanBroadcastTime ? { broadcastTime: cleanBroadcastTime } : {}),
      ...(cleanNote ? { note: cleanNote } : {}),
      ...(cleanCurrentEp !== undefined ? { currentEpisode: cleanCurrentEp } : {}),
      ...(cleanLiveEp !== undefined ? { liveEpisode: cleanLiveEp } : {}),
      ...(cleanStartEp !== undefined ? { startEpisode: cleanStartEp } : {}),
      ...(cleanStartDate ? { airingStartDate: cleanStartDate } : {}),
      ...(cleanEpOffset !== undefined ? { episodeOffset: cleanEpOffset } : {}),
      ...(cleanEpisodesPerAir !== undefined ? { episodesPerAir: cleanEpisodesPerAir } : {}),
      ...(cleanSeasonLabel ? { seasonLabel: cleanSeasonLabel } : {}),
      ...(cleanCurrentSeason ? { currentSeason: cleanCurrentSeason } : {}),
    });
  }

  const serializedPartners = deduped;

  const partnerLanguages = normalizePartnerLanguages(
    serializedPartners.flatMap((p) => p.languages)
  );
  const derivedGlobalDubs =
    partnerLanguages.length > 0 ? partnerLanguages : resolvedGlobalOrFallback;

  return {
    serializedPartners,
    derivedGlobalDubs,
  };
}

export const CANONICAL_BROADCAST_DAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

export type CanonicalBroadcastDay = (typeof CANONICAL_BROADCAST_DAYS)[number];

const DAY_ALIAS_MAP: Record<string, CanonicalBroadcastDay> = {
  mon: 'Monday',
  monday: 'Monday',
  tue: 'Tuesday',
  tues: 'Tuesday',
  tuesday: 'Tuesday',
  wed: 'Wednesday',
  wednesday: 'Wednesday',
  thu: 'Thursday',
  thur: 'Thursday',
  thurs: 'Thursday',
  thursday: 'Thursday',
  fri: 'Friday',
  friday: 'Friday',
  sat: 'Saturday',
  saturday: 'Saturday',
  sun: 'Sunday',
  sunday: 'Sunday',
};

/**
 * Normalizes a broadcast day value into a canonical English weekday name
 * ('Monday'..'Sunday'), or `null` when omitted, blank, or non-weekday (e.g. 'TBA').
 */
export function normalizeBroadcastDay(rawDay: unknown): CanonicalBroadcastDay | null {
  const rawCandidate = isPlainRecord(rawDay)
    ? rawDay.broadcast_day ??
      rawDay.broadcastDay ??
      rawDay.releaseDay ??
      rawDay.release_day ??
      rawDay['Broadcast Day'] ??
      rawDay['Release Day']
    : rawDay;

  if (rawCandidate === null || rawCandidate === undefined) return null;
  const cleaned = String(rawCandidate)
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!cleaned) return null;

  if (DAY_ALIAS_MAP[cleaned]) {
    return DAY_ALIAS_MAP[cleaned];
  }

  for (const [alias, canonical] of Object.entries(DAY_ALIAS_MAP)) {
    if (cleaned.startsWith(`${alias} `) || cleaned.endsWith(` ${alias}`)) {
      return canonical;
    }
  }

  return null;
}

export type CanonicalBroadcastScheduleDay = CanonicalBroadcastDay | 'Daily' | 'Mon-Fri' | 'Sat-Sun';

/**
 * Normalizes a broadcast schedule day value into either a canonical weekday
 * ('Monday'..'Sunday') OR a multi-day cadence token ('Daily' | 'Mon-Fri' | 'Sat-Sun').
 */
export function normalizeBroadcastScheduleDay(
  rawDay: unknown
): CanonicalBroadcastScheduleDay | null {
  const rawCandidate = isPlainRecord(rawDay)
    ? rawDay.broadcast_day ??
      rawDay.broadcastDay ??
      rawDay.releaseDay ??
      rawDay.release_day ??
      rawDay['Broadcast Day'] ??
      rawDay['Release Day']
    : rawDay;

  if (rawCandidate === null || rawCandidate === undefined) return null;
  const sanitized = sanitizePlatformBroadcastDay(rawCandidate);
  if (!sanitized) return null;
  if (sanitized === 'Daily' || sanitized === 'Mon-Fri' || sanitized === 'Sat-Sun') {
    return sanitized;
  }
  return normalizeBroadcastDay(sanitized);
}

/**
 * Normalizes a verified broadcast air-time string (e.g. '06:30 PM IST').
 * Returns `null` when omitted or blank instead of fabricating a fake default like '08:00 PM IST'.
 */
export function normalizeBroadcastTime(rawTime: unknown, maxLen = 40): string | null {
  const rawCandidate = isPlainRecord(rawTime)
    ? rawTime.broadcast_time ??
      rawTime.broadcastTime ??
      rawTime.airTime ??
      rawTime.air_time ??
      rawTime['Broadcast Time'] ??
      rawTime['Air Time']
    : rawTime;

  if (rawCandidate === null || rawCandidate === undefined) return null;
  const cleaned = String(rawCandidate)
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  if (lower === 'tba' || lower === 'none' || lower === 'null' || lower === 'n/a') {
    return null;
  }
  return cleaned.slice(0, maxLen);
}

/**
 * Normalizes season & episode summary count strings (e.g. '2 Seasons • 24 Episodes')
 * from admin inputs, DB records, or CSV imports.
 */
export function normalizeSeasonEpisodeCount(input: unknown, maxLen = 100): string {
  const rawCandidate = isPlainRecord(input)
    ? input.season_episode_count ??
      input.seasonEpisodeCount ??
      input['Season & Episode Count'] ??
      input['Seasons & Episodes'] ??
      input['Season Episode Count']
    : input;

  if (rawCandidate === null || rawCandidate === undefined) return '';
  const cleaned = String(rawCandidate)
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.slice(0, maxLen);
}

/**
 * Summarizes Mixed Entries (Seasons, Movies, OVAs, ONAs, Specials) into a concise
 * `season_episode_count` string (e.g. `'2 Seasons • 24 Episodes'`).
 */
export function deriveSeasonEpisodeCountSummary(entries: MixedEntryLike[]): string {
  if (!Array.isArray(entries) || entries.length === 0) return '';

  let seasons = 0;
  let movies = 0;
  let ovas = 0;
  let onas = 0;
  let specials = 0;
  let totalEpisodes = 0;

  for (const entry of entries) {
    if (!entry) continue;
    const rawType = String(entry.entryType || entry.type || 'Season').trim().toLowerCase();
    if (rawType.includes('movie')) movies += 1;
    else if (rawType.includes('ova')) ovas += 1;
    else if (rawType.includes('ona')) onas += 1;
    else if (rawType.includes('special')) specials += 1;
    else seasons += 1;

    const rawStatusLower = String((entry as any).status ?? '').trim().toLowerCase();
    if (rawStatusLower.includes('upcoming')) continue;

    const rawParts = Array.isArray((entry as any).parts) ? ((entry as any).parts as any[]) : [];
    let releasedFromParts = 0;
    let allFromParts = 0;
    let hasUpcomingParts = false;
    for (const part of rawParts) {
      if (!part) continue;
      const pStatus = String(part.status ?? '').trim().toLowerCase();
      const pName = String(part.name ?? '').trim().toLowerCase();
      const pUpcoming = pStatus.includes('upcoming') || pName.includes('upcoming');
      const pRaw = part.episodes ?? part.episodeCount;
      const pNum = pRaw !== null && pRaw !== undefined && String(pRaw).trim() !== '' ? Number(pRaw) : NaN;
      const cleanP = Number.isFinite(pNum) && pNum > 0 ? Math.floor(pNum) : 0;
      allFromParts += cleanP;
      if (pUpcoming) hasUpcomingParts = true;
      else releasedFromParts += cleanP;
    }

    const epRaw = entry.episodes ?? entry.episodeCount;
    const epNum =
      epRaw !== null && epRaw !== undefined && String(epRaw).trim() !== '' ? Number(epRaw) : NaN;
    const cleanEntryEp = Number.isFinite(epNum) && epNum > 0 ? Math.floor(epNum) : 0;
    if (
      releasedFromParts > 0 &&
      (cleanEntryEp <= 0 ||
        releasedFromParts > cleanEntryEp ||
        (hasUpcomingParts && cleanEntryEp === allFromParts))
    ) {
      totalEpisodes += releasedFromParts;
    } else if (cleanEntryEp > 0) {
      totalEpisodes += cleanEntryEp;
    } else if (releasedFromParts > 0) {
      totalEpisodes += releasedFromParts;
    }
  }

  const labelParts: string[] = [];
  if (seasons > 0) labelParts.push(`${seasons} ${seasons === 1 ? 'Season' : 'Seasons'}`);
  if (movies > 0) labelParts.push(`${movies} ${movies === 1 ? 'Movie' : 'Movies'}`);
  if (ovas > 0) labelParts.push(`${ovas} ${ovas === 1 ? 'OVA' : 'OVAs'}`);
  if (onas > 0) labelParts.push(`${onas} ${onas === 1 ? 'ONA' : 'ONAs'}`);
  if (specials > 0) labelParts.push(`${specials} ${specials === 1 ? 'Special' : 'Specials'}`);

  if (labelParts.length === 0) return '';

  const isMovieOnlyWithSingleEach =
    movies > 0 &&
    seasons === 0 &&
    ovas === 0 &&
    onas === 0 &&
    specials === 0 &&
    totalEpisodes <= movies;

  const summary =
    totalEpisodes > 0 && !isMovieOnlyWithSingleEach
      ? `${labelParts.join(', ')} • ${totalEpisodes} ${totalEpisodes === 1 ? 'Episode' : 'Episodes'}`
      : labelParts.join(', ');

  return normalizeSeasonEpisodeCount(summary);
}

/**
 * Extracts the primary watch URL from Streaming Partners to populate `official_source_url`.
 */
export function deriveOfficialSourceUrlFromPartners(partners: StreamingPartnerInput[]): string {
  if (!Array.isArray(partners) || partners.length === 0) return '';
  for (const partner of partners) {
    const candidate = String(partner?.url || '').trim();
    if (candidate) return candidate;
  }
  return '';
}

function parseSeasonNumToken(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  if (/^\d{1,3}$/.test(text)) {
    const n = Number(text);
    return Number.isFinite(n) && n >= 1 ? n : null;
  }
  const match = /\b(?:s|season)\s*(\d{1,3})\b/i.exec(text);
  if (match) {
    const n = Number(match[1]);
    return Number.isFinite(n) && n >= 1 ? n : null;
  }
  return null;
}

function parseRawMixedEntriesList(record: Record<string, unknown>): Record<string, unknown>[] {
  const raw = record.mixed_entries ?? record.mixedEntries;
  let parsed: unknown = raw;
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
}

/**
 * Extracts the persisted `currentSeason` label for an anime without requiring a dedicated
 * `current_season` D1 column. Inspects top-level fields first, then active airing platforms
 * inside `platforms_data` / `streaming_partners`, then tagged entries in `mixed_entries`,
 * and finally the `season` column.
 */
export function extractPersistedCurrentSeason(anime: unknown): string | null {
  if (!anime || typeof anime !== 'object') return null;
  const rec = anime as Record<string, unknown>;

  const direct = sanitizePlatformSeasonLabel(rec.current_season ?? rec.currentSeason);
  if (direct) return direct;

  const partners = resolveAnimeStreamingPartners(rec, {
    defaultWhenEmpty: false,
    includePlatformNamesFallback: false,
  });
  const orderedPartners = [
    ...partners.filter((p) => p.status === 'Airing'),
    ...partners.filter((p) => p.status !== 'Airing' && p.status !== 'Completed' && p.status !== 'Partial'),
    ...partners.filter((p) => p.status === 'Completed' || p.status === 'Partial'),
  ];
  for (const partner of orderedPartners) {
    const candidate = sanitizePlatformSeasonLabel(partner.currentSeason ?? partner.seasonLabel);
    if (candidate) return candidate;
  }

  const mixed = parseRawMixedEntriesList(rec);
  for (const entry of mixed) {
    const tagged = sanitizePlatformSeasonLabel(entry.currentSeason ?? entry.current_season);
    if (tagged) return tagged;
    if (entry.isCurrentSeason === true || entry.is_current_season === true || sanitizePlatformCurrentEpisode(entry.liveEpisode ?? entry.live_episode) !== undefined) {
      const label = sanitizePlatformSeasonLabel(entry.seasonNumber ?? entry.label ?? entry.name);
      if (label) return label;
    }
  }

  return parseOptionalSeason(rec.season ?? rec.release_season);
}

/**
 * Extracts the persisted `liveEpisode` / `currentEpisode` value for an anime without
 * requiring a dedicated `live_episode` D1 column.
 *
 * Priority:
 * 1. Top-level `anime.live_episode` / `anime.liveEpisode`
 * 2. Active airing platform(s) in `platforms_data` (`currentEpisode` / `liveEpisode`)
 * 3. Matching season object in `mixed_entries` (`liveEpisode` / `currentEpisode`)
 *
 * NEVER falls back to total episode counts — returns `null` when no saved value exists.
 */
export function extractPersistedLiveEpisode(
  anime: unknown,
  preferredSeason?: string | number | null
): number | null {
  if (!anime || typeof anime !== 'object') return null;
  const rec = anime as Record<string, unknown>;

  const preferredSeasonNum = parseSeasonNumToken(preferredSeason);
  const preferredSeasonText =
    preferredSeason !== undefined && preferredSeason !== null
      ? String(preferredSeason).trim().toLowerCase()
      : '';

  const directTop = sanitizePlatformCurrentEpisode(rec.live_episode ?? rec.liveEpisode);
  if (directTop !== undefined) return directTop;

  const partners = resolveAnimeStreamingPartners(rec, {
    defaultWhenEmpty: false,
    includePlatformNamesFallback: false,
  });

  if (partners.length > 0) {
    const matchesPreferredSeason = (p: NormalizedStreamingPartner): boolean => {
      if (preferredSeasonNum === null && !preferredSeasonText) return false;
      const pSeasonStr = String(p.currentSeason || p.seasonLabel || p.label || '').trim();
      if (!pSeasonStr) return false;
      if (preferredSeasonNum !== null && parseSeasonNumToken(pSeasonStr) === preferredSeasonNum) {
        return true;
      }
      return Boolean(preferredSeasonText && pSeasonStr.toLowerCase() === preferredSeasonText);
    };

    const buckets: NormalizedStreamingPartner[][] = [
      partners.filter((p) => p.status === 'Airing' && matchesPreferredSeason(p)),
      partners.filter((p) => p.status !== 'Completed' && p.status !== 'Partial' && matchesPreferredSeason(p)),
      partners.filter((p) => p.status === 'Airing'),
      partners.filter((p) => p.status !== 'Completed' && p.status !== 'Partial'),
      partners,
    ];

    for (const bucket of buckets) {
      for (const p of bucket) {
        const ep = sanitizePlatformCurrentEpisode(p.liveEpisode ?? p.currentEpisode);
        if (ep !== undefined) return ep;
      }
    }
  }

  const mixed = parseRawMixedEntriesList(rec);
  if (mixed.length > 0) {
    const entryMatchesPreferred = (entry: Record<string, unknown>, idx: number): boolean => {
      if (preferredSeasonNum === null && !preferredSeasonText) return false;
      const entryNum =
        parseSeasonNumToken(entry.seasonNumber ?? entry.label ?? entry.number ?? entry.name) ??
        idx + 1;
      if (preferredSeasonNum !== null && entryNum === preferredSeasonNum) return true;
      const entryText = String(entry.seasonNumber ?? entry.label ?? entry.name ?? '')
        .trim()
        .toLowerCase();
      return Boolean(preferredSeasonText && entryText === preferredSeasonText);
    };

    if (preferredSeasonNum !== null || preferredSeasonText) {
      for (let i = 0; i < mixed.length; i++) {
        if (!entryMatchesPreferred(mixed[i], i)) continue;
        const ep = sanitizePlatformCurrentEpisode(
          mixed[i].liveEpisode ?? mixed[i].live_episode ?? mixed[i].currentEpisode ?? mixed[i].current_episode
        );
        if (ep !== undefined) return ep;
      }
    }

    for (const entry of mixed) {
      if (entry.isCurrentSeason === true || entry.is_current_season === true) {
        const ep = sanitizePlatformCurrentEpisode(
          entry.liveEpisode ?? entry.live_episode ?? entry.currentEpisode ?? entry.current_episode
        );
        if (ep !== undefined) return ep;
      }
    }

    for (const entry of mixed) {
      const ep = sanitizePlatformCurrentEpisode(
        entry.liveEpisode ?? entry.live_episode ?? entry.currentEpisode ?? entry.current_episode
      );
      if (ep !== undefined) return ep;
    }
  }

  return null;
}

/**
 * Stamps `currentSeason` and `liveEpisode` reliably into existing JSON columns (`platforms_data`
 * and `mixed_entries`) so values persist across Cloudflare D1 saves without requiring new D1 columns.
 */
export function stampAiringDetailsIntoJsonFields<T extends Record<string, unknown>>(params: {
  partners: NormalizedStreamingPartner[];
  mixedEntries: T[];
  currentSeason: string | null | undefined;
  liveEpisode: number | null | undefined;
  isAiring: boolean;
  preserveCurrentEpisodeIndices?: Set<number>;
}): {
  partners: NormalizedStreamingPartner[];
  mixedEntries: T[];
} {
  const cleanSeason = sanitizePlatformSeasonLabel(params.currentSeason) || undefined;
  const cleanLiveEp = sanitizePlatformCurrentEpisode(params.liveEpisode);

  // 1. Update platforms_data entries
  const partners = Array.isArray(params.partners) ? params.partners.map((p) => ({ ...p })) : [];
  if (partners.length > 0) {
    if (params.isAiring) {
      const explicitAiringIndices = partners
        .map((p, idx) => (p.status === 'Airing' ? idx : -1))
        .filter((idx) => idx >= 0);
      const nonCompletedIndices = partners
        .map((p, idx) => (p.status !== 'Completed' && p.status !== 'Partial' ? idx : -1))
        .filter((idx) => idx >= 0);
      const targetIndices =
        explicitAiringIndices.length > 0
          ? explicitAiringIndices
          : nonCompletedIndices.length > 0
            ? nonCompletedIndices
            : [0];
      const targetSet = new Set(targetIndices);

      for (let i = 0; i < partners.length; i++) {
        const partner = partners[i];
        if (!targetSet.has(i)) continue;
        if (cleanSeason) {
          partner.currentSeason = cleanSeason;
        } else {
          delete partner.currentSeason;
        }
        if (cleanLiveEp !== undefined) {
          partner.liveEpisode = cleanLiveEp;
          if (!params.preserveCurrentEpisodeIndices?.has(i)) {
            partner.currentEpisode = cleanLiveEp;
          }
        } else {
          delete partner.liveEpisode;
        }
      }
    } else {
      for (const partner of partners) {
        if (partner.status !== 'Airing') {
          delete partner.liveEpisode;
          delete partner.currentSeason;
        }
      }
    }
  }

  // 2. Update matching season object inside mixed_entries
  const mixedEntries = Array.isArray(params.mixedEntries)
    ? params.mixedEntries.map((entry) => ({ ...entry }))
    : [];

  if (mixedEntries.length > 0) {
    const cleanStrip = (entry: Record<string, unknown>) => {
      delete entry.liveEpisode;
      delete entry.live_episode;
      delete entry.currentSeason;
      delete entry.current_season;
      delete entry.isCurrentSeason;
      delete entry.is_current_season;
    };

    if (!params.isAiring) {
      mixedEntries.forEach((entry) => cleanStrip(entry));
    } else {
      const targetSeasonNum = parseSeasonNumToken(cleanSeason);
      const targetSeasonLower = cleanSeason ? cleanSeason.toLowerCase() : '';
      let matchIdx = -1;

      if (targetSeasonNum !== null || targetSeasonLower) {
        matchIdx = mixedEntries.findIndex((entry, idx) => {
          const entryType = String(entry.type ?? entry.entryType ?? 'TV Season').toLowerCase();
          if (entryType.includes('movie') || entryType.includes('ova') || entryType.includes('special')) {
            return false;
          }
          const num =
            parseSeasonNumToken(entry.seasonNumber ?? entry.label ?? entry.number ?? entry.name) ??
            idx + 1;
          if (targetSeasonNum !== null && num === targetSeasonNum) return true;
          const labelStr = String(entry.seasonNumber ?? entry.label ?? entry.name ?? '')
            .trim()
            .toLowerCase();
          return Boolean(targetSeasonLower && labelStr === targetSeasonLower);
        });
      }

      if (matchIdx === -1) {
        // Default to the last non-upcoming TV Season entry (or last non-upcoming entry, then last entry overall)
        for (let i = mixedEntries.length - 1; i >= 0; i--) {
          const entryType = String(mixedEntries[i].type ?? mixedEntries[i].entryType ?? 'TV Season').toLowerCase();
          const entryStatus = String(mixedEntries[i].status ?? mixedEntries[i].airing_status ?? '').toLowerCase();
          if (
            !entryStatus.includes('upcoming') &&
            !entryType.includes('movie') &&
            !entryType.includes('ova') &&
            !entryType.includes('special')
          ) {
            matchIdx = i;
            break;
          }
        }
        if (matchIdx === -1) {
          for (let i = mixedEntries.length - 1; i >= 0; i--) {
            const entryType = String(mixedEntries[i].type ?? mixedEntries[i].entryType ?? 'TV Season').toLowerCase();
            if (!entryType.includes('movie') && !entryType.includes('ova') && !entryType.includes('special')) {
              matchIdx = i;
              break;
            }
          }
        }
        if (matchIdx === -1) {
          matchIdx = mixedEntries.length - 1;
        }
      }

      for (let i = 0; i < mixedEntries.length; i++) {
        cleanStrip(mixedEntries[i]);
        if (i === matchIdx && (cleanSeason || cleanLiveEp !== undefined)) {
          (mixedEntries[i] as Record<string, unknown>).isCurrentSeason = true;
          if (cleanSeason) {
            (mixedEntries[i] as Record<string, unknown>).currentSeason = cleanSeason;
          }
          if (cleanLiveEp !== undefined) {
            (mixedEntries[i] as Record<string, unknown>).liveEpisode = cleanLiveEp;
          }
        }
      }
    }
  }

  return { partners, mixedEntries };
}



