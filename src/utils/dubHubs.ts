import { normalizeLanguageName, isExcludedLanguage } from './languages';
import {
  applySeoMetaWithHtmlRewriter,
  buildDefaultSeoMeta,
  getLanguageSlug,
  type HTMLRewriterConstructorLike,
  type SeoMetaPayload,
} from './seoMeta';
import { parsePlatformList } from './dataNormalization';
import { FREE_LEGAL_PLATFORM_PATTERNS } from './ottHub';
import {
  buildPublicLiveSqlClause,
  getAnimeModerationCapabilities,
} from './moderationStatus';
import { getEffectiveStatus, isEffectivelyAiring } from './animeStatus';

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
];

export const DUB_HUB_LANGUAGES = [
  { slug: 'tamil', label: 'Tamil', native: 'தமிழ்' },
  { slug: 'hindi', label: 'Hindi', native: 'हिन्दी' },
  { slug: 'telugu', label: 'Telugu', native: 'తెలుగు' },
  { slug: 'malayalam', label: 'Malayalam', native: 'മലയാളം' },
  { slug: 'bengali', label: 'Bengali', native: 'বাংলা' },
  { slug: 'kannada', label: 'Kannada', native: 'ಕನ್ನಡ' },
] as const;

export const EXPLORE_QUICK_DUB_HUBS = [
  { label: 'Free Dubs', path: '/free-dubbed-anime', badge: 'FREE' },
  { label: 'Crunchyroll Tamil', path: '/ott/crunchyroll/tamil', badge: 'CR' },
  { label: 'JioHotstar Hindi', path: '/ott/jiohotstar/hindi', badge: 'JH' },
  { label: 'Netflix Hindi', path: '/ott/netflix/hindi', badge: 'NF' },
  { label: 'Anime Times', path: '/ott/anime-times', badge: 'AT' },
] as const;

export const FOOTER_POPULAR_DUB_HUBS = [
  { label: 'Free Dubs', path: '/free-dubbed-anime', badge: 'FREE' },
  { label: 'Crunchyroll Tamil', path: '/ott/crunchyroll/tamil', badge: 'CR' },
  { label: 'Crunchyroll Hindi', path: '/ott/crunchyroll/hindi', badge: 'CR' },
  { label: 'JioHotstar Hindi', path: '/ott/jiohotstar/hindi', badge: 'JH' },
  { label: 'JioHotstar Tamil', path: '/ott/jiohotstar/tamil', badge: 'JH' },
  { label: 'Netflix Hindi', path: '/ott/netflix/hindi', badge: 'NF' },
  { label: 'Netflix Tamil', path: '/ott/netflix/tamil', badge: 'NF' },
  { label: 'Prime Video', path: '/ott/prime-video', badge: 'PV' },
  { label: 'Anime Times', path: '/ott/anime-times', badge: 'AT' },
  { label: 'Muse India', path: '/ott/muse-india', badge: 'MI' },
  { label: 'Sony YAY!', path: '/ott/sony-yay', badge: 'SY' },
] as const;

export type DubHubKind = 'free' | 'language' | 'ott';

export interface ParsedDubHubRoute {
  kind: DubHubKind;
  path: string;
  languageSlug: string | null;
  languageLabel: string | null;
  platformSlug: string | null;
  platformLabel: string | null;
  canonicalPlatform: string | null;
  freeOnly: boolean;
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

  // 1. /free-dubbed-anime (or /free-dubbed-anime/:language)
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
  _origin = 'https://anidub.in'
): SeoMetaPayload {
  const canonicalOrigin = 'https://anidub.in';
  const canonicalUrl = `${canonicalOrigin}${hub.path}`;
  const defaultImage = `${canonicalOrigin}/pwa-512x512.png`;

  if (hub.kind === 'free') {
    const langPrefix = hub.languageLabel ? `${hub.languageLabel} ` : '';
    const title = `Free ${langPrefix}Dubbed Anime List in India (YouTube, Muse India & Ani-One) — AniDub India`;
    const description = `Watch official free ${langPrefix.toLowerCase()}dubbed anime in India on Muse India, Ani-One Asia, and YouTube. Verified regional audio tracks and episode guides on AniDub India.`;
    return {
      title,
      ogTitle: title,
      description,
      image: defaultImage,
      canonicalUrl,
      ogType: 'website',
      htmlLang: 'en',
      jsonLd: JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: title,
        description,
        url: canonicalUrl,
      }),
    };
  }

  if (hub.kind === 'ott' && hub.platformLabel) {
    const title = hub.languageLabel
      ? `${hub.platformLabel} ${hub.languageLabel} Dubbed Anime List — AniDub India`
      : `${hub.platformLabel} Regional Dubbed Anime List (Tamil, Hindi, Telugu) — AniDub India`;
    const description = hub.languageLabel
      ? `Complete list of ${hub.languageLabel} dubbed anime streaming on ${hub.platformLabel} in India. Verified season breakdowns, IMDb ratings, and direct watch links.`
      : `Discover all official Tamil, Hindi, Telugu, and Malayalam dubbed anime streaming on ${hub.platformLabel} in India.`;
    return {
      title,
      ogTitle: title,
      description,
      image: defaultImage,
      canonicalUrl,
      ogType: 'website',
      htmlLang: 'en',
      jsonLd: JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: title,
        description,
        url: canonicalUrl,
      }),
    };
  }

  const langLabel = hub.languageLabel || 'Regional';
  const title = `${langLabel} Dubbed Anime List — Watch on Crunchyroll, JioHotstar & Netflix — AniDub India`;
  const description = `Browse the complete ${langLabel} dubbed anime catalog in India with verified streaming links across Crunchyroll, JioHotstar, Netflix, Prime Video, and Anime Times.`;
  return {
    title,
    ogTitle: title,
    description,
    image: defaultImage,
    canonicalUrl,
    ogType: 'website',
    htmlLang: 'en',
    jsonLd: JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: title,
      description,
      url: canonicalUrl,
    }),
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

function isFreeOfficialPlatformAnime(anime: any): boolean {
  const platforms = extractPlatformsForAnime(anime).map((p) => p.toLowerCase());
  for (const pattern of FREE_LEGAL_PLATFORM_PATTERNS) {
    if (platforms.some((p) => p.includes(pattern))) return true;
  }
  const rawPlatform = String(anime?.platform || '').toLowerCase();
  const rawUrl = String(anime?.streamUrl || anime?.watch_url || '').toLowerCase();
  return (
    rawPlatform.includes('muse') ||
    rawPlatform.includes('ani-one') ||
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

/**
 * Edge HTMLRewriter SEO injector for /dubs/:lang, /ott/:platform, /ott/:platform/:lang,
 * and /free-dubbed-anime. Queries live published D1 catalog count when DB is available
 * to enrich meta descriptions and JSON-LD CollectionPage metadata.
 */
export async function resolveDubHubSeoResponse(params: {
  request: Request;
  db?: D1DubHubDbLike | null;
  baseHtmlResponse: Response;
  RewriterCtor?: HTMLRewriterConstructorLike;
}): Promise<Response> {
  const { request, db, baseHtmlResponse, RewriterCtor } = params;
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
      buildDefaultSeoMeta(origin),
      RewriterCtor
    );
  }

  let matchedCount: number | null = null;
  if (db && typeof db.prepare === 'function') {
    try {
      const caps = await getAnimeModerationCapabilities(db);
      const liveClause = buildPublicLiveSqlClause(caps);
      const res = await db
        .prepare(
          `SELECT id, title, languages, platform, streaming_links, type, rating, popularity FROM anime WHERE ${liveClause}`
        )
        .all<Record<string, unknown>>();
      if (Array.isArray(res?.results)) {
        matchedCount = filterCatalogForDubHub(res.results, hub).length;
      }
    } catch {
      matchedCount = null;
    }
  }

  const baseMeta = buildDubHubSeoMeta(hub, origin);
  if (matchedCount !== null && matchedCount > 0) {
    const countPrefix = `${matchedCount}+ verified titles — `;
    const enrichedDescription = `${countPrefix}${baseMeta.description}`.slice(0, 220);
    let enrichedJsonLd = baseMeta.jsonLd;
    try {
      const parsedLd = baseMeta.jsonLd ? JSON.parse(baseMeta.jsonLd) : {};
      parsedLd.description = enrichedDescription;
      parsedLd.numberOfItems = matchedCount;
      enrichedJsonLd = JSON.stringify(parsedLd);
    } catch {
      // keep base jsonLd
    }
    return applySeoMetaWithHtmlRewriter(
      baseHtmlResponse,
      {
        ...baseMeta,
        description: enrichedDescription,
        jsonLd: enrichedJsonLd,
      },
      RewriterCtor
    );
  }

  return applySeoMetaWithHtmlRewriter(baseHtmlResponse, baseMeta, RewriterCtor);
}

