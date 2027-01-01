import { normalizeLanguageName, isExcludedLanguage } from './languages';
import {
  applySeoMetaWithHtmlRewriter,
  buildCatalogNoScriptFallbackHtml,
  buildDefaultSeoMeta,
  getLanguageSlug,
  resolveCanonicalOrigin,
  type HTMLRewriterConstructorLike,
  type SeoMetaPayload,
} from './seoMeta';
import { parsePlatformList } from './dataNormalization';
import { FREE_LEGAL_PLATFORM_PATTERNS } from './ottHub';
import {
  buildPublicLiveSqlClause,
  getAnimeModerationCapabilities,
} from './moderationStatus';
import { getEffectiveStatus, isEffectivelyAiring, isPurelyUpcomingAnime } from './animeStatus';
import { evaluateAnimeDubCompleteness } from './dubDiscoveryFilters';

export interface DubHubPlatformMeta {
  slug: string;
  label: string;
  canonicalPlatform: string;
  badgeColor: string;
  tagline: string;
}

export const DUB_HUB_PLATFORMS: DubHubPlatformMeta[] = [
  {
    slug: 'crunchyroll',
    label: 'Crunchyroll',
    canonicalPlatform: 'Crunchyroll',
    badgeColor: '#F47521',
    tagline: 'Simulcast & catalog regional Indian anime dubs streaming on Crunchyroll India.',
  },
  {
    slug: 'jiohotstar',
    label: 'JioHotstar',
    canonicalPlatform: 'JioHotstar',
    badgeColor: '#3B82F6',
    tagline: 'Official regional dubbed anime series and movies streaming on JioHotstar.',
  },
  {
    slug: 'netflix',
    label: 'Netflix',
    canonicalPlatform: 'Netflix',
    badgeColor: '#E50914',
    tagline: 'Premium anime series and originals with Indian regional audio tracks on Netflix.',
  },
  {
    slug: 'prime-video',
    label: 'Prime Video',
    canonicalPlatform: 'Prime Video',
    badgeColor: '#00A8E1',
    tagline: 'Official Indian regional dubbed anime available on Amazon Prime Video.',
  },
  {
    slug: 'anime-times',
    label: 'Anime Times',
    canonicalPlatform: 'Anime Times',
    badgeColor: '#A855F7',
    tagline: 'Curated Japanese anime with Tamil, Hindi, and Telugu dubs on Anime Times.',
  },
  {
    slug: 'muse-india',
    label: 'Muse India',
    canonicalPlatform: 'Muse India',
    badgeColor: '#10B981',
    tagline: 'Free official regional dubbed anime streaming on Muse India YouTube.',
  },
  {
    slug: 'sony-yay',
    label: 'Sony YAY!',
    canonicalPlatform: 'Sony YAY!',
    badgeColor: '#F59E0B',
    tagline: 'Televised Indian regional anime dubs from Sony YAY!.',
  },
  {
    slug: 'sonyliv',
    label: 'Sony LIV',
    canonicalPlatform: 'Sony LIV',
    badgeColor: '#1E293B',
    tagline: 'Official Indian regional dubbed anime series streaming on Sony LIV.',
  },
];

export const DUB_HUB_LANGUAGES = [
  { slug: 'tamil', label: 'Tamil', native: 'தமிழ்' },
  { slug: 'hindi', label: 'Hindi', native: 'हिन्दी' },
  { slug: 'telugu', label: 'Telugu', native: 'తెలుగు' },
  { slug: 'malayalam', label: 'Malayalam', native: 'മലയാളം' },
  { slug: 'kannada', label: 'Kannada', native: 'ಕನ್ನಡ' },
  { slug: 'bengali', label: 'Bengali', native: 'বাংলা' },
] as const;

export const EXPLORE_QUICK_DUB_HUBS = [
  { label: 'Free Dubs India', path: '/free-dubbed-anime-india', badge: 'FREE' },
  { label: 'Crunchyroll Tamil', path: '/ott/crunchyroll/tamil', badge: 'CR' },
  { label: 'JioHotstar Hindi', path: '/ott/jiohotstar/hindi', badge: 'JH' },
  { label: 'Netflix Hindi', path: '/ott/netflix/hindi', badge: 'NF' },
  { label: 'Anime Times', path: '/ott/anime-times', badge: 'AT' },
] as const;

export const FOOTER_POPULAR_DUB_HUBS = [
  { label: 'Free Dubs India', path: '/free-dubbed-anime-india', badge: 'FREE' },
  { label: 'OTT Comparison', path: '/ott-comparison-india', badge: 'CMP' },
  { label: 'Crunchyroll Tamil', path: '/ott/crunchyroll/tamil', badge: 'CR' },
  { label: 'Crunchyroll Hindi', path: '/ott/crunchyroll/hindi', badge: 'CR' },
  { label: 'JioHotstar Hindi', path: '/ott/jiohotstar/hindi', badge: 'JH' },
  { label: 'JioHotstar Tamil', path: '/ott/jiohotstar/tamil', badge: 'JH' },
  { label: 'Netflix Hindi', path: '/ott/netflix/hindi', badge: 'NF' },
  { label: 'Netflix Tamil', path: '/ott/netflix/tamil', badge: 'NF' },
  { label: 'Prime Video', path: '/ott/prime-video', badge: 'PV' },
  { label: 'Sony LIV', path: '/sonyliv-dubbed-anime', badge: 'SL' },
  { label: 'Anime Times', path: '/ott/anime-times', badge: 'AT' },
  { label: 'Muse India', path: '/ott/muse-india', badge: 'MI' },
  { label: 'Sony YAY!', path: '/ott/sony-yay', badge: 'SY' },
] as const;

export type DubHubKind = 'free' | 'language' | 'ott' | 'completed-language' | 'ott-comparison';

export interface ParsedDubHubRoute {
  kind: DubHubKind;
  path: string;
  languageSlug: string | null;
  languageLabel: string | null;
  platformSlug: string | null;
  platformLabel: string | null;
  canonicalPlatform: string | null;
  freeOnly: boolean;
  completedOnly?: boolean;
}

const PLATFORM_ALIAS_MAP: Record<string, DubHubPlatformMeta> = {};
for (const p of DUB_HUB_PLATFORMS) {
  PLATFORM_ALIAS_MAP[p.slug] = p;
}
PLATFORM_ALIAS_MAP['hotstar'] = DUB_HUB_PLATFORMS[1];
PLATFORM_ALIAS_MAP['disney-hotstar'] = DUB_HUB_PLATFORMS[1];
PLATFORM_ALIAS_MAP['prime'] = DUB_HUB_PLATFORMS[3];
PLATFORM_ALIAS_MAP['amazon-prime'] = DUB_HUB_PLATFORMS[3];
PLATFORM_ALIAS_MAP['animetimes'] = DUB_HUB_PLATFORMS[4];
PLATFORM_ALIAS_MAP['muse'] = DUB_HUB_PLATFORMS[5];
PLATFORM_ALIAS_MAP['sonyyay'] = DUB_HUB_PLATFORMS[6];
PLATFORM_ALIAS_MAP['sony-liv'] = DUB_HUB_PLATFORMS[7];

export function resolveDubHubPlatform(rawSlug?: string | null): DubHubPlatformMeta | null {
  if (!rawSlug) return null;
  const cleaned = String(rawSlug)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return PLATFORM_ALIAS_MAP[cleaned] || null;
}

export function resolveRegionalLanguageSlug(
  rawInput?: string | null
): { slug: string; label: string } | null {
  if (!rawInput || typeof rawInput !== 'string') return null;
  let decoded = '';
  try {
    decoded = decodeURIComponent(rawInput).trim();
  } catch {
    return null;
  }
  if (!decoded || !/^[a-zA-Z][a-zA-Z\s-]{0,30}$/.test(decoded)) {
    return null;
  }
  const normalized = normalizeLanguageName(decoded.replace(/-/g, ' '));
  if (!normalized || isExcludedLanguage(normalized)) {
    return null;
  }
  return {
    slug: getLanguageSlug(normalized),
    label: normalized,
  };
}

/**
 * Parses `/free-dubbed-anime`, `/dubs/:language`, `/dubbed-anime/:language`,
 * `/ott/:platform`, and `/ott/:platform/:language`.
 */
export function parseDubHubPath(pathname: string): ParsedDubHubRoute | null {
  const cleanPath = String(pathname || '')
    .split('?')[0]
    .split('#')[0]
    .replace(/\/+$/, '');

  if (!cleanPath) return null;

  // 0. /ott-comparison-india interactive hub
  if (/^\/ott-comparison-india$/i.test(cleanPath)) {
    return {
      kind: 'ott-comparison',
      path: '/ott-comparison-india',
      languageSlug: null,
      languageLabel: null,
      platformSlug: null,
      platformLabel: null,
      canonicalPlatform: null,
      freeOnly: false,
      completedOnly: false,
    };
  }

  // 0b. /completed-<language>-dubbed-anime programmatic SEO hubs
  const completedLangMatch = cleanPath.match(/^\/completed-([a-z-]+)-dubbed-anime$/i);
  if (completedLangMatch) {
    const langMeta = resolveRegionalLanguageSlug(completedLangMatch[1]);
    if (!langMeta || !DUB_HUB_LANGUAGES.some((l) => l.slug === langMeta.slug)) {
      return null;
    }
    return {
      kind: 'completed-language',
      path: `/completed-${langMeta.slug}-dubbed-anime`,
      languageSlug: langMeta.slug,
      languageLabel: langMeta.label,
      platformSlug: null,
      platformLabel: null,
      canonicalPlatform: null,
      freeOnly: false,
      completedOnly: true,
    };
  }

  // 1. /free-dubbed-anime-india (dedicated SEO hub) or /free-dubbed-anime (legacy alias)
  const freeIndiaMatch = cleanPath.match(/^\/free-dubbed-anime-india(?:\/([^/]+))?$/i);
  if (freeIndiaMatch) {
    const langMeta = freeIndiaMatch[1] ? resolveRegionalLanguageSlug(freeIndiaMatch[1]) : null;
    if (freeIndiaMatch[1] && !langMeta) return null;
    return {
      kind: 'free',
      path: langMeta ? `/free-dubbed-anime-india/${langMeta.slug}` : '/free-dubbed-anime-india',
      languageSlug: langMeta ? langMeta.slug : null,
      languageLabel: langMeta ? langMeta.label : null,
      platformSlug: null,
      platformLabel: null,
      canonicalPlatform: null,
      freeOnly: true,
    };
  }

  const freeMatch = cleanPath.match(/^\/free-dubbed-anime(?:\/([^/]+))?$/i);
  if (freeMatch) {
    const langMeta = freeMatch[1] ? resolveRegionalLanguageSlug(freeMatch[1]) : null;
    if (freeMatch[1] && !langMeta) return null;
    return {
      kind: 'free',
      path: langMeta ? `/free-dubbed-anime/${langMeta.slug}` : '/free-dubbed-anime',
      languageSlug: langMeta ? langMeta.slug : null,
      languageLabel: langMeta ? langMeta.label : null,
      platformSlug: null,
      platformLabel: null,
      canonicalPlatform: null,
      freeOnly: true,
    };
  }

  // 2. /dubs/:language or /dubbed-anime/:language
  const langMatch = cleanPath.match(/^\/(?:dubs|dubbed-anime)\/([^/]+)$/i);
  if (langMatch) {
    let rawSlug = langMatch[1];
    try {
      rawSlug = decodeURIComponent(rawSlug);
    } catch {
      return null;
    }
    if (rawSlug.toLowerCase() === 'free') {
      return {
        kind: 'free',
        path: '/free-dubbed-anime',
        languageSlug: null,
        languageLabel: null,
        platformSlug: null,
        platformLabel: null,
        canonicalPlatform: null,
        freeOnly: true,
      };
    }
    const langMeta = resolveRegionalLanguageSlug(rawSlug);
    if (!langMeta) return null;
    return {
      kind: 'language',
      path: `/dubs/${langMeta.slug}`,
      languageSlug: langMeta.slug,
      languageLabel: langMeta.label,
      platformSlug: null,
      platformLabel: null,
      canonicalPlatform: null,
      freeOnly: false,
    };
  }

  // 3. /ott/:platform or /ott/:platform/:language
  const ottMatch = cleanPath.match(/^\/ott\/([^/]+)(?:\/([^/]+))?$/i);
  if (ottMatch) {
    const platformMeta = resolveDubHubPlatform(ottMatch[1]);
    if (!platformMeta) return null;

    let langMeta: { slug: string; label: string } | null = null;
    if (ottMatch[2]) {
      langMeta = resolveRegionalLanguageSlug(ottMatch[2]);
      if (!langMeta) return null;
    }

    return {
      kind: 'ott',
      path: langMeta
        ? `/ott/${platformMeta.slug}/${langMeta.slug}`
        : `/ott/${platformMeta.slug}`,
      languageSlug: langMeta ? langMeta.slug : null,
      languageLabel: langMeta ? langMeta.label : null,
      platformSlug: platformMeta.slug,
      platformLabel: platformMeta.label,
      canonicalPlatform: platformMeta.canonicalPlatform,
      freeOnly: false,
    };
  }

  // 4. Flat SEO landing pages: /tamil-dubbed-anime, /crunchyroll-dubbed-anime, /sonyliv-dubbed-anime, etc.
  const flatMatch = cleanPath.match(/^\/([a-z0-9-]+)-dubbed-anime$/i);
  if (flatMatch) {
    const rawFlatSlug = flatMatch[1].toLowerCase();
    const platformMeta = resolveDubHubPlatform(rawFlatSlug);
    if (platformMeta) {
      return {
        kind: 'ott',
        path: `/${platformMeta.slug}-dubbed-anime`,
        languageSlug: null,
        languageLabel: null,
        platformSlug: platformMeta.slug,
        platformLabel: platformMeta.label,
        canonicalPlatform: platformMeta.canonicalPlatform,
        freeOnly: false,
      };
    }
    const langMeta = resolveRegionalLanguageSlug(rawFlatSlug);
    if (langMeta) {
      return {
        kind: 'language',
        path: `/${langMeta.slug}-dubbed-anime`,
        languageSlug: langMeta.slug,
        languageLabel: langMeta.label,
        platformSlug: null,
        platformLabel: null,
        canonicalPlatform: null,
        freeOnly: false,
      };
    }
  }

  return null;
}

export function buildDubHubPath(options: {
  platformSlug?: string | null;
  languageSlug?: string | null;
  freeOnly?: boolean;
}): string {
  const { platformSlug, languageSlug, freeOnly } = options;
  const langMeta = languageSlug ? resolveRegionalLanguageSlug(languageSlug) : null;
  const platformMeta = platformSlug ? resolveDubHubPlatform(platformSlug) : null;

  if (freeOnly) {
    return '/free-dubbed-anime';
  }
  if (platformMeta && langMeta) {
    return `/ott/${platformMeta.slug}/${langMeta.slug}`;
  }
  if (platformMeta) {
    return `/ott/${platformMeta.slug}`;
  }
  if (langMeta) {
    return `/dubs/${langMeta.slug}`;
  }
  return '/free-dubbed-anime';
}

export function buildDubHubSeoMeta(
  hub: ParsedDubHubRoute,
  originInput = 'https://anidub.in',
  publicSiteUrl?: string | null,
  items?: Array<{ id?: unknown; slug?: unknown; title?: unknown }>
): SeoMetaPayload {
  const canonicalOrigin = resolveCanonicalOrigin(originInput, publicSiteUrl);
  const canonicalUrl = `${canonicalOrigin}${hub.path}`;
  const defaultImage = `${canonicalOrigin}/social-banner.png`;
  const seoYear = String(new Date().getFullYear());

  const buildCollectionJsonLd = (name: string, description: string): string => {
    const itemListElements = Array.isArray(items)
      ? items
          .filter((item) => item && (item.slug || item.id) && item.title)
          .slice(0, 20)
          .map((item, idx) => ({
            '@type': 'ListItem',
            position: idx + 1,
            name: String(item.title),
            url: `${canonicalOrigin}/anime/${encodeURIComponent(String(item.slug || item.id))}`,
          }))
      : [];

    const payload: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name,
      description,
      url: canonicalUrl,
      ...(itemListElements.length > 0
        ? {
            mainEntity: {
              '@type': 'ItemList',
              numberOfItems: items!.length,
              itemListElement: itemListElements,
            },
          }
        : {}),
    };
    return JSON.stringify(payload)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026');
  };

  if (hub.kind === 'ott-comparison') {
    const title = `Best OTT for Dubbed Anime in India (${seoYear}) — Coverage & Price Comparison | AniDub India`;
    const description = `Compare Crunchyroll, Netflix, JioHotstar, Prime Video, Muse India & Sony LIV dub coverage, monthly INR pricing, and uncut vs TV edits for Hindi, Tamil, Telugu, Malayalam, Kannada & Bengali anime in ${seoYear}.`;
    return {
      title,
      ogTitle: title,
      description,
      image: defaultImage,
      canonicalUrl,
      ogType: 'website',
      htmlLang: 'en',
      jsonLd: buildCollectionJsonLd(title, description),
    };
  }

  if (hub.kind === 'completed-language') {
    const langLabel = hub.languageLabel || 'Regional';
    const title = `Completed ${langLabel} Dubbed Anime List (${seoYear}) — 100% Finished Dubs | AniDub India`;
    const description = `Binge-ready list of 100% completed ${langLabel} dubbed anime in India with verified official OTT links across Crunchyroll, Netflix, JioHotstar, Prime Video & Muse India (${seoYear}).`;
    return {
      title,
      ogTitle: title,
      description,
      image: defaultImage,
      canonicalUrl,
      ogType: 'website',
      htmlLang: 'en',
      jsonLd: buildCollectionJsonLd(title, description),
    };
  }

  if (hub.kind === 'free') {
    const langPrefix = hub.languageLabel ? `${hub.languageLabel} ` : '';
    const title = `Free ${langPrefix}Dubbed Anime in India (${seoYear}) — Official Guide | AniDub India`;
    const description = `Watch official free ${langPrefix.toLowerCase()}dubbed anime in India across Muse India, Ani-One India, Amazon MX Player, YouTube, and free JioHotstar streams. Verified audio & episode guides on AniDub India.`;
    return {
      title,
      ogTitle: title,
      description,
      image: defaultImage,
      canonicalUrl,
      ogType: 'website',
      htmlLang: 'en',
      jsonLd: buildCollectionJsonLd(title, description),
    };
  }

  if (hub.kind === 'ott' && hub.platformLabel) {
    const title = hub.languageLabel
      ? `${hub.platformLabel} ${hub.languageLabel} Dubbed Anime List (${seoYear}) — Official OTT Guide | AniDub India`
      : `${hub.platformLabel} Dubbed Anime List (${seoYear}) — Official OTT Guide | AniDub India`;
    const description = hub.languageLabel
      ? `Complete list of ${hub.languageLabel} dubbed anime on ${hub.platformLabel} in India. Verified season counts, ratings, and official watch links on AniDub India.`
      : `Discover officially licensed Tamil, Telugu, Hindi, Malayalam, and Kannada dubbed anime on ${hub.platformLabel} in India on AniDub India.`;
    return {
      title,
      ogTitle: title,
      description,
      image: defaultImage,
      canonicalUrl,
      ogType: 'website',
      htmlLang: 'en',
      jsonLd: buildCollectionJsonLd(title, description),
    };
  }

  const langLabel = hub.languageLabel || 'Regional';
  const title = `${langLabel} Dubbed Anime List (${seoYear}) — Official OTT Guide | AniDub India`;
  const description = `Browse the complete ${langLabel} dubbed anime catalog in India with verified official OTT links across Crunchyroll, JioHotstar, Netflix, Prime Video, and Sony LIV on AniDub India.`;
  return {
    title,
    ogTitle: title,
    description,
    image: defaultImage,
    canonicalUrl,
    ogType: 'website',
    htmlLang: 'en',
    jsonLd: buildCollectionJsonLd(title, description),
  };
}

export type DubHubSortBy = 'rating' | 'newest' | 'popularity' | 'title';
export type DubHubMediaType = 'ALL' | 'TV' | 'MOVIE';

function extractLanguageTokens(anime: any): string[] {
  if (!anime) return [];
  const raw = anime.languages ?? anime.language ?? anime.dub ?? anime.dubbedLanguages;
  if (Array.isArray(raw)) {
    return raw.map((l: any) => String(l || '').trim().toLowerCase()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((l: string) => l.trim().toLowerCase())
      .filter(Boolean);
  }
  return [];
}

function extractPlatformsForAnime(anime: any): string[] {
  if (!anime) return [];
  return parsePlatformList(
    anime.platforms ?? anime.platform ?? anime.streaming_links ?? anime.platform_links
  );
}

function hasFreeJioHotstarStream(anime: any): boolean {
  if (!anime || typeof anime !== 'object') return false;
  const rawList: unknown[] = [];
  const candidates = [anime.platforms_data, anime.streaming_partners, anime.platform_links];
  for (const c of candidates) {
    if (!c) continue;
    if (Array.isArray(c)) {
      rawList.push(...c);
    } else if (typeof c === 'string') {
      const trimmed = c.trim();
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) rawList.push(...parsed);
        } catch {
          // ignore malformed JSON
        }
      }
    }
  }
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const name = String(obj.name ?? obj.platform ?? obj.title ?? '').toLowerCase();
    if (!name.includes('jiohotstar') && !name.includes('hotstar')) continue;
    const tier = String(obj.tier ?? obj.access_type ?? obj.accessType ?? obj.pricing ?? '').toLowerCase();
    if (
      obj.is_free === true ||
      obj.isFree === true ||
      obj.free === true ||
      tier.includes('free') ||
      tier.includes('avod')
    ) {
      return true;
    }
  }
  const rawPlatform = String(anime?.platform || '').toLowerCase();
  return (
    (rawPlatform.includes('jiohotstar') || rawPlatform.includes('hotstar')) &&
    rawPlatform.includes('free')
  );
}

export function isFreeOfficialPlatformAnime(anime: any): boolean {
  const platforms = extractPlatformsForAnime(anime).map((p) => p.toLowerCase());
  for (const pattern of FREE_LEGAL_PLATFORM_PATTERNS) {
    if (platforms.some((p) => p.includes(pattern))) return true;
  }
  if (hasFreeJioHotstarStream(anime)) return true;
  const rawPlatform = String(anime?.platform || '').toLowerCase();
  const rawUrl = String(anime?.streamUrl || anime?.watch_url || '').toLowerCase();
  return (
    rawPlatform.includes('muse') ||
    rawPlatform.includes('ani-one') ||
    rawPlatform.includes('mx player') ||
    rawPlatform.includes('youtube') ||
    rawUrl.includes('youtube.com') ||
    rawUrl.includes('youtu.be')
  );
}

export function filterCatalogForDubHub<T extends Record<string, any>>(
  catalog: T[],
  hub: ParsedDubHubRoute,
  options?: {
    sortBy?: DubHubSortBy;
    mediaType?: DubHubMediaType;
    upcomingOnly?: boolean;
    excludePurelyUpcoming?: boolean;
    status?: 'ALL' | 'AIRING' | 'COMPLETED' | 'UPCOMING' | string;
    searchQuery?: string;
  }
): T[] {
  if (!Array.isArray(catalog)) return [];
  const sortBy = options?.sortBy || 'rating';
  const mediaType = options?.mediaType || 'ALL';
  const rawStatus = options?.upcomingOnly
    ? 'upcoming'
    : String(options?.status || '').trim().toLowerCase();
  const q = String(options?.searchQuery || '').trim().toLowerCase();

  const filtered = catalog.filter((anime) => {
    if (!anime) return false;

    // 1. Free Dubs Filter
    if (hub.freeOnly && !isFreeOfficialPlatformAnime(anime)) {
      return false;
    }

    // 2. OTT Platform Filter
    if (hub.canonicalPlatform) {
      const platforms = extractPlatformsForAnime(anime);
      const rawPlatform = String(anime.platform || '').toLowerCase();
      const targetLower = hub.canonicalPlatform.toLowerCase();
      const matchesCanonical = platforms.some((p) => p.toLowerCase() === targetLower);
      const matchesRaw =
        rawPlatform.includes(targetLower) ||
        (targetLower === 'jiohotstar' && rawPlatform.includes('hotstar')) ||
        (targetLower === 'prime video' && rawPlatform.includes('prime'));
      if (!matchesCanonical && !matchesRaw) {
        return false;
      }
    }

    // 3. Language Filter
    if (hub.languageSlug) {
      const langs = extractLanguageTokens(anime);
      const targetLang = (hub.languageLabel || hub.languageSlug).toLowerCase();
      if (!langs.includes(targetLang) && !langs.includes(hub.languageSlug.toLowerCase())) {
        return false;
      }
    }

    // 3b. Completed-Only Dub Filter (100% completed dubs in target language)
    if (hub.completedOnly || hub.kind === 'completed-language') {
      const completeness = evaluateAnimeDubCompleteness(anime, hub.languageLabel || 'All');
      if (!completeness.isComplete) {
        return false;
      }
    }

    // 4. Media Type Filter (TV vs Movie)
    if (mediaType === 'MOVIE') {
      const t = String(anime.type || '').toLowerCase();
      if (!t.includes('movie') && !t.includes('film')) return false;
    } else if (mediaType === 'TV') {
      const t = String(anime.type || '').toLowerCase();
      if (t.includes('movie') || t.includes('film')) return false;
    }

    // 4b. Release Status / Upcoming Filter
    if (rawStatus && rawStatus !== 'all' && rawStatus !== 'all status') {
      if (rawStatus === 'upcoming') {
        if (getEffectiveStatus(anime) !== 'Upcoming') return false;
      } else if (rawStatus === 'airing' || rawStatus === 'ongoing') {
        if (!isEffectivelyAiring(anime)) return false;
      } else if (rawStatus === 'completed' || rawStatus === 'finished') {
        if (getEffectiveStatus(anime) !== 'Completed') return false;
      }
    } else if (options?.excludePurelyUpcoming && isPurelyUpcomingAnime(anime)) {
      return false;
    }

    // 5. Optional Search Query
    if (q) {
      const titleMatch = String(anime.title || '').toLowerCase().includes(q);
      const synopsisMatch = String(anime.synopsis || '').toLowerCase().includes(q);
      if (!titleMatch && !synopsisMatch) return false;
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    if (sortBy === 'newest') {
      return (Number(b.releaseYear || b.year) || 0) - (Number(a.releaseYear || a.year) || 0);
    }
    if (sortBy === 'title') {
      return String(a.title || '').localeCompare(String(b.title || ''));
    }
    if (sortBy === 'popularity') {
      return (Number(b.popularity || b.likesCount) || 0) - (Number(a.popularity || a.likesCount) || 0);
    }
    // Default: Top Rated
    const rDiff = (Number(b.rating) || 0) - (Number(a.rating) || 0);
    if (rDiff !== 0) return rDiff;
    return (Number(b.popularity) || 0) - (Number(a.popularity) || 0);
  });
}

export interface D1DubHubDbLike {
  prepare: (sql: string) => {
    all: <T = Record<string, unknown>>() => Promise<{ results?: T[] }>;
  };
}

export interface KvDubHubLike {
  get?: {
    <T = unknown>(key: string, type: 'json'): Promise<T | null>;
    (key: string, type?: 'text'): Promise<string | null>;
  };
  put?: (key: string, value: string, options?: { expirationTtl?: number }) => Promise<void>;
}

const DUB_HUB_MEMORY_TTL_MS = 10 * 60 * 1000;
const DUB_HUB_KV_TTL_SECONDS = 21600; // 6 hours
const dubHubCacheByDb = new WeakMap<
  object,
  Map<string, { expiresAt: number; items: Array<Record<string, unknown>> }>
>();

/**
 * Edge HTMLRewriter SEO injector for /dubs/:lang, /ott/:platform, /ott/:platform/:lang,
 * and /free-dubbed-anime. Uses ANIDUB_CACHE KV (and reuses `cache:catalog:index`) so
 * repeat crawler/user visits execute 0 D1 reads.
 */
export async function resolveDubHubSeoResponse(params: {
  request: Request;
  db?: D1DubHubDbLike | null;
  kv?: KvDubHubLike | null;
  waitUntil?: (promise: Promise<unknown>) => void;
  baseHtmlResponse: Response;
  RewriterCtor?: HTMLRewriterConstructorLike;
  publicSiteUrl?: string | null;
}): Promise<Response> {
  const { request, db, kv, waitUntil, baseHtmlResponse, RewriterCtor, publicSiteUrl } = params;
  const contentType = baseHtmlResponse.headers.get('Content-Type') || '';
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
    return baseHtmlResponse;
  }

  const reqUrl = new URL(request.url);
  const origin = reqUrl.origin;
  const hub = parseDubHubPath(reqUrl.pathname);

  if (!hub) {
    return applySeoMetaWithHtmlRewriter(
      baseHtmlResponse,
      buildDefaultSeoMeta(origin, undefined, reqUrl.pathname, publicSiteUrl),
      RewriterCtor
    );
  }

  const hubCacheId = `${hub.kind}:${hub.platformSlug || ''}:${hub.languageSlug || ''}`;
  let matchedItems: Array<Record<string, unknown>> = [];
  let resolvedFromCache = false;
  let kvHubKey = '';

  // 1. Fast path: isolate-local memory cache
  if (db && typeof db === 'object') {
    const dbMap = dubHubCacheByDb.get(db);
    const hit = dbMap?.get(hubCacheId);
    if (hit && hit.expiresAt > Date.now()) {
      matchedItems = hit.items;
      resolvedFromCache = true;
    }
  }

  // 2. Shared KV cache: check hub entry first, then reuse `cache:catalog:index` (0 D1 reads!)
  if (!resolvedFromCache && kv && typeof kv.get === 'function') {
    try {
      const qverRaw = await kv.get('cache:catalog:qver', 'text');
      const qver = typeof qverRaw === 'string' && qverRaw.trim() ? qverRaw.trim() : '0';
      kvHubKey = `cache:seo:v${qver}:hub:${hubCacheId}`;
      const kvHubItems = await kv.get<Array<Record<string, unknown>>>(kvHubKey, 'json');
      if (Array.isArray(kvHubItems)) {
        matchedItems = kvHubItems;
        resolvedFromCache = true;
      } else {
        const cachedIndex = await kv.get<{ data?: Array<Record<string, unknown>> }>(
          'cache:catalog:index',
          'json'
        );
        if (cachedIndex && Array.isArray(cachedIndex.data) && cachedIndex.data.length > 0) {
          matchedItems = filterCatalogForDubHub(cachedIndex.data, hub);
          resolvedFromCache = true;
        }
      }
    } catch {
      // Fall through to D1
    }
  }

  // 3. Cold D1 fallback (strictly once per TTL window per hub)
  if (!resolvedFromCache && db && typeof db.prepare === 'function') {
    try {
      const caps = await getAnimeModerationCapabilities(db);
      const liveClause = buildPublicLiveSqlClause(caps);
      let res: { results?: Record<string, unknown>[] } | null = null;
      try {
        res = await db
          .prepare(
            `SELECT id, slug, title, languages, platform, platforms_data, streaming_partners, type, rating, popularity FROM anime WHERE ${liveClause}`
          )
          .all<Record<string, unknown>>();
      } catch {
        res = await db
          .prepare(
            `SELECT id, slug, title, languages, platform, type, rating, popularity FROM anime WHERE ${liveClause}`
          )
          .all<Record<string, unknown>>();
      }
      if (Array.isArray(res?.results)) {
        matchedItems = filterCatalogForDubHub(res.results, hub);
      }
    } catch {
      matchedItems = [];
    }
  }

  // Save compact matched items into memory & KV (including empty results to prevent repeat scans)
  if (db && typeof db === 'object' && !resolvedFromCache) {
    let dbMap = dubHubCacheByDb.get(db);
    if (!dbMap) {
      dbMap = new Map();
      dubHubCacheByDb.set(db, dbMap);
    }
    dbMap.set(hubCacheId, {
      expiresAt: Date.now() + DUB_HUB_MEMORY_TTL_MS,
      items: matchedItems,
    });
  }
  if (!resolvedFromCache && kv && typeof kv.put === 'function' && kvHubKey) {
    const compactItems = matchedItems.slice(0, 60).map((item) => ({
      id: item.id,
      slug: item.slug,
      title: item.title,
      languages: item.languages,
      platform: item.platform,
      type: item.type,
      rating: item.rating,
      popularity: item.popularity,
    }));
    const putTask = Promise.resolve()
      .then(() =>
        kv.put!(kvHubKey, JSON.stringify(compactItems), {
          expirationTtl: DUB_HUB_KV_TTL_SECONDS,
        })
      )
      .catch(() => {
        // Ignore KV write error
      });
    if (typeof waitUntil === 'function') {
      try {
        waitUntil(putTask);
      } catch {
        await putTask;
      }
    } else {
      await putTask;
    }
  }

  const baseMeta = buildDubHubSeoMeta(hub, origin, publicSiteUrl, matchedItems);
  const hubHeading =
    hub.kind === 'ott-comparison'
      ? `Best OTT for Dubbed Anime in India (${new Date().getFullYear()})`
      : hub.kind === 'completed-language'
        ? `Completed ${hub.languageLabel || 'Regional'} Dubbed Anime List`
        : hub.kind === 'free'
          ? `Free ${hub.languageLabel ? `${hub.languageLabel} ` : ''}Dubbed Anime List`
          : hub.kind === 'ott' && hub.platformLabel
            ? `${hub.platformLabel}${hub.languageLabel ? ` ${hub.languageLabel}` : ''} Dubbed Anime List`
            : `${hub.languageLabel || 'Regional'} Dubbed Anime List`;
  const hubNavLinks = [
    { label: 'OTT Comparison India', path: '/ott-comparison-india' },
    { label: 'Free Dubbed Anime India', path: '/free-dubbed-anime-india' },
    { label: 'Completed Hindi Dubs', path: '/completed-hindi-dubbed-anime' },
    { label: 'Completed Tamil Dubs', path: '/completed-tamil-dubbed-anime' },
    { label: 'Completed Telugu Dubs', path: '/completed-telugu-dubbed-anime' },
    { label: 'Tamil Dubbed Anime', path: '/tamil-dubbed-anime' },
    { label: 'Hindi Dubbed Anime', path: '/hindi-dubbed-anime' },
    { label: 'Crunchyroll Dubs', path: '/crunchyroll-dubbed-anime' },
  ];

  if (matchedItems.length > 0) {
    const countPrefix = `${matchedItems.length}+ verified titles — `;
    const enrichedDescription = `${countPrefix}${baseMeta.description}`.slice(0, 220);
    let enrichedJsonLd = baseMeta.jsonLd;
    try {
      const parsedLd = baseMeta.jsonLd ? JSON.parse(baseMeta.jsonLd) : {};
      parsedLd.description = enrichedDescription;
      parsedLd.numberOfItems = matchedItems.length;
      enrichedJsonLd = JSON.stringify(parsedLd)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026');
    } catch {
      // keep base jsonLd
    }
    return applySeoMetaWithHtmlRewriter(
      baseHtmlResponse,
      {
        ...baseMeta,
        description: enrichedDescription,
        jsonLd: enrichedJsonLd,
        noscriptHtml: buildCatalogNoScriptFallbackHtml(
          hubHeading,
          enrichedDescription,
          matchedItems,
          hubNavLinks
        ),
      },
      RewriterCtor
    );
  }

  return applySeoMetaWithHtmlRewriter(
    baseHtmlResponse,
    {
      ...baseMeta,
      noscriptHtml: buildCatalogNoScriptFallbackHtml(
        hubHeading,
        baseMeta.description,
        [],
        hubNavLinks
      ),
    },
    RewriterCtor
  );
}
