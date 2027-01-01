import { isExcludedLanguage, normalizeLanguageName } from './languages';
import {
  normalizeTranslationLocale,
  TARGET_TRANSLATION_LOCALES,
  type AnimeTranslationRecord,
} from './animeTranslations';
import {
  buildPublicLiveSqlClause,
  getAnimeModerationCapabilities,
} from './moderationStatus';

export const SITE_ORIGIN = 'https://anidub.in';
export const SITE_NAME = 'AniDub India';
export const DEFAULT_OG_IMAGE = 'https://anidub.in/social-banner.png';
export const DEFAULT_SITE_TITLE =
  'AniDub India — Official Indian-Language Anime Catalog';
export const DEFAULT_SITE_DESCRIPTION =
  'Track 380+ officially licensed anime in Tamil, Hindi, Telugu, Malayalam & Kannada across Crunchyroll, Netflix, Prime Video, JioHotstar & Muse India.';

export interface SeoHreflangConfig {
  code: string;
  hreflang: string;
  ogLocale: string;
  htmlLang: string;
}

export const SEO_HREFLANG_LOCALES: Record<string, SeoHreflangConfig> = {
  en: { code: 'en', hreflang: 'en-IN', ogLocale: 'en_IN', htmlLang: 'en' },
  ta: { code: 'ta', hreflang: 'ta-IN', ogLocale: 'ta_IN', htmlLang: 'ta' },
  hi: { code: 'hi', hreflang: 'hi-IN', ogLocale: 'hi_IN', htmlLang: 'hi' },
  te: { code: 'te', hreflang: 'te-IN', ogLocale: 'te_IN', htmlLang: 'te' },
  ml: { code: 'ml', hreflang: 'ml-IN', ogLocale: 'ml_IN', htmlLang: 'ml' },
  kn: { code: 'kn', hreflang: 'kn-IN', ogLocale: 'kn_IN', htmlLang: 'kn' },
  bn: { code: 'bn', hreflang: 'bn-IN', ogLocale: 'bn_IN', htmlLang: 'bn' },
};

export interface SeoHreflangAlternate {
  hreflang: string;
  href: string;
}

export function stripLangQueryParam(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.delete('lang');
    parsed.searchParams.delete('locale');
    return parsed.toString();
  } catch {
    return rawUrl.replace(/([?&])(lang|locale)=[^&]*&?/g, '$1').replace(/[?&]$/, '');
  }
}

export function appendLangQueryParam(baseUrl: string, locale: string): string {
  try {
    const parsed = new URL(baseUrl);
    parsed.searchParams.set('lang', locale);
    return parsed.toString();
  } catch {
    const sep = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${sep}lang=${encodeURIComponent(locale)}`;
  }
}

export function buildHreflangAlternates(
  canonicalUrl: string,
  regionalLocales: readonly string[] = TARGET_TRANSLATION_LOCALES
): SeoHreflangAlternate[] {
  const baseUrl = stripLangQueryParam(canonicalUrl);
  const alternates: SeoHreflangAlternate[] = [
    { hreflang: 'x-default', href: baseUrl },
    { hreflang: 'en-IN', href: baseUrl },
  ];

  const seen = new Set<string>(['en']);
  for (const rawLoc of regionalLocales) {
    const code = normalizeTranslationLocale(rawLoc);
    if (!code || code === 'en' || seen.has(code)) continue;
    seen.add(code);
    const cfg = SEO_HREFLANG_LOCALES[code];
    if (!cfg) continue;
    alternates.push({
      hreflang: cfg.hreflang,
      href: appendLangQueryParam(baseUrl, code),
    });
  }

  return alternates;
}

export const PRIMARY_SEO_LANGUAGES = [
  'Hindi',
  'Tamil',
  'Telugu',
  'Malayalam',
  'Kannada',
] as const;

export const FEATURED_SEO_LANGUAGES = [
  'Hindi',
  'Tamil',
  'Telugu',
  'Malayalam',
  'Kannada',
  'Bengali',
  'Marathi',
  'Gujarati',
  'Punjabi',
] as const;

export interface LocalizedLanguageSeoConfig {
  lang: string;
  title: string;
  localizedSubtitle: string;
}

export const LANGUAGE_SEO_LOCALIZATION: Record<string, LocalizedLanguageSeoConfig> = {
  Hindi: {
    lang: 'hi',
    title: 'हिंदी डब एनीमे',
    localizedSubtitle: 'भारत में आधिकारिक हिंदी डब एनीमे सीरीज और फिल्में',
  },
  Tamil: {
    lang: 'ta',
    title: 'தமிழ் டப் அனிமே',
    localizedSubtitle: 'இந்தியாவில் அதிகாரப்பூர்வ தமிழ் டப் அனிமே தொகுப்பு',
  },
  Telugu: {
    lang: 'te',
    title: 'తెలుగు డబ్ అనిమే',
    localizedSubtitle: 'భారతదేశంలో అధికారిక తెలుగు డబ్ అనిమే జాబితా',
  },
  Malayalam: {
    lang: 'ml',
    title: 'മലയാളം ഡബ്ബ് ആനിമേഷൻ',
    localizedSubtitle: 'ഇന്ത്യയിലെ ഔദ്യോഗിക മലയാളം ഡബ്ബ് ആനിമേഷൻ ശേഖരം',
  },
  Kannada: {
    lang: 'kn',
    title: 'ಕನ್ನಡ ಡಬ್ ಅನಿಮೆ',
    localizedSubtitle: 'ಭಾರತದಲ್ಲಿ ಅಧಿಕೃತ ಕನ್ನಡ ಡಬ್ ಅನಿಮೆ ಸಂಗ್ರಹ',
  },
  Bengali: {
    lang: 'bn',
    title: 'বাংলা ডাবড অ্যানিমে',
    localizedSubtitle: 'ভারতে অফিসিয়াল বাংলা ডাব করা অ্যানিমে সংগ্রহ',
  },
  Marathi: {
    lang: 'mr',
    title: 'मराठी डब अ‍ॅनिमे',
    localizedSubtitle: 'भारतातील अधिकृत मराठी डब अ‍ॅनिमे संग्रह',
  },
  Gujarati: {
    lang: 'gu',
    title: 'ગુજરાતી ડબ એનિમે',
    localizedSubtitle: 'ભારતમાં સત્તાવાર ગુજરાતી ડબ એનિમે સંગ્રહ',
  },
  Punjabi: {
    lang: 'pa',
    title: 'ਪੰਜਾਬੀ ਡੱਬ ਐਨੀਮੇ',
    localizedSubtitle: 'ਭਾਰਤ ਵਿੱਚ ਅਧਿਕਾਰਤ ਪੰਜਾਬੀ ਡੱਬ ਐਨੀਮੇ ਸੰਗ੍ਰਹਿ',
  },
};

export function getLocalizedLanguageSeo(language: string): LocalizedLanguageSeoConfig {
  const normalized = normalizeLanguageName(language) || 'Hindi';
  return (
    LANGUAGE_SEO_LOCALIZATION[normalized] || {
      lang: 'en',
      title: `${normalized} Audio Anime`,
      localizedSubtitle: `Official ${normalized} Audio Anime Catalog in India`,
    }
  );
}

export interface SeoMetaPayload {
  title: string;
  ogTitle: string;
  description: string;
  image: string;
  canonicalUrl: string;
  ogType: 'website' | 'video.tv_show' | 'video.movie';
  htmlLang: string;
  ogLocale?: string;
  ogLocaleAlternates?: string[];
  alternates?: SeoHreflangAlternate[];
  jsonLd?: string;
  breadcrumbJsonLd?: string;
  faqJsonLd?: string;
  noscriptHtml?: string;
  robots?: string;
  omitCanonical?: boolean;
  status?: number;
}

export interface HTMLRewriterElementLike {
  setInnerContent: (content: string, options?: { html?: boolean }) => unknown;
  setAttribute: (name: string, value: string) => unknown;
  append?: (content: string, options?: { html?: boolean }) => unknown;
  prepend?: (content: string, options?: { html?: boolean }) => unknown;
  remove?: () => unknown;
}

export interface HTMLRewriterHandlerLike {
  element?: (element: HTMLRewriterElementLike) => void | Promise<void>;
}

export interface HTMLRewriterLike {
  on: (selector: string, handlers: HTMLRewriterHandlerLike) => HTMLRewriterLike;
  transform: (response: Response) => Response;
}

export type HTMLRewriterConstructorLike = new () => HTMLRewriterLike;

declare const HTMLRewriter: HTMLRewriterConstructorLike | undefined;

export function getLanguageSlug(language: string): string {
  return normalizeLanguageName(language)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Parses `/dubbed-anime/:language` paths and returns normalized `{ slug, language }`.
 * Returns null if the path does not match or represents an invalid/excluded language tag.
 */
export function parseLanguageFromPath(
  pathname: string
): { slug: string; language: string } | null {
  if (!pathname || typeof pathname !== 'string') return null;
  const cleanPath = pathname.split(/[?#]/)[0];
  const match = cleanPath.match(/^\/dubbed-anime\/([^/]+)\/?$/i);
  if (!match) return null;

  let decoded = '';
  try {
    decoded = decodeURIComponent(match[1]).trim();
  } catch {
    return null;
  }

  // Only allow clean alphabetic/hyphenated language slugs
  if (!decoded || !/^[a-zA-Z][a-zA-Z\s-]{0,30}$/.test(decoded)) {
    return null;
  }

  const normalized = normalizeLanguageName(decoded.replace(/-/g, ' '));
  if (!normalized || isExcludedLanguage(normalized)) {
    return null;
  }

  return {
    slug: getLanguageSlug(normalized),
    language: normalized,
  };
}

/**
 * Checks whether an anime record includes the target regional language.
 */
export function filterAnimeByLanguage<
  T extends {
    languages?: unknown;
    language?: unknown;
    dub?: unknown;
    dubbedLanguages?: unknown;
  },
>(list: T[], targetLanguage: string): T[] {
  if (!Array.isArray(list) || !targetLanguage) return [];
  const normalizedTarget = normalizeLanguageName(targetLanguage).toLowerCase();
  if (!normalizedTarget) return [];

  return list.filter((anime) => {
    if (!anime) return false;
    const raw =
      anime.languages ?? anime.language ?? anime.dub ?? anime.dubbedLanguages;
    if (!raw) return false;

    const tokens = Array.isArray(raw)
      ? raw.map(String)
      : typeof raw === 'string'
        ? raw.split(/[,/|•+]+/)
        : [];

    return tokens.some((token) => {
      const norm = normalizeLanguageName(token);
      return norm.toLowerCase() === normalizedTarget;
    });
  });
}

export function resolveCanonicalOrigin(
  rawOrigin?: string,
  configuredSiteUrl?: string | null
): string {
  if (typeof configuredSiteUrl === 'string' && configuredSiteUrl.trim()) {
    try {
      const parsed = new URL(configuredSiteUrl.trim());
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Fall through to active request/window origin when PUBLIC_SITE_URL is malformed
    }
  }
  if (typeof rawOrigin === 'string' && rawOrigin.trim()) {
    try {
      const parsed = new URL(rawOrigin.trim());
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Fall through
    }
  }
  if (typeof window !== 'undefined') {
    const viteSiteUrl =
      typeof import.meta !== 'undefined' &&
      (import.meta as unknown as { env?: Record<string, unknown> })?.env?.VITE_PUBLIC_SITE_URL;
    if (typeof viteSiteUrl === 'string' && viteSiteUrl.trim()) {
      try {
        const parsed = new URL(viteSiteUrl.trim());
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          return parsed.origin;
        }
      } catch {
        // Ignore malformed VITE_PUBLIC_SITE_URL
      }
    }
    if (window.location?.origin && window.location.origin !== 'null') {
      return window.location.origin;
    }
  }
  return SITE_ORIGIN;
}

export function resolveActiveSiteOrigin(
  rawOrigin?: string,
  configuredSiteUrl?: string | null
): string {
  return resolveCanonicalOrigin(rawOrigin, configuredSiteUrl);
}

function resolveOrigin(rawOrigin?: string, configuredSiteUrl?: string | null): string {
  return resolveCanonicalOrigin(rawOrigin, configuredSiteUrl);
}

function resolveAbsoluteImageUrl(rawImage: unknown, origin: string): string {
  const fallbackImg = `${origin}/social-banner.png`;
  if (typeof rawImage !== 'string') return fallbackImg;
  const trimmed = rawImage.trim();
  if (!trimmed) return fallbackImg;
  if (trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('http://')) {
    return `https://${trimmed.slice('http://'.length)}`;
  }
  if (trimmed.startsWith('/')) {
    return `${origin}${trimmed}`;
  }
  return fallbackImg;
}

function truncateDescription(text: string, maxLen = 155): string {
  const cleaned = text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxLen) return cleaned;
  const limit = Math.max(1, maxLen - 3);
  const slice = cleaned.slice(0, limit);
  const nextChar = cleaned[limit] || '';
  let cut = slice;
  // If we cut mid-word, step back to the last whitespace or word separator
  if (nextChar && !/[\s,;:.!?—–\-]/.test(nextChar)) {
    const lastSpace = slice.lastIndexOf(' ');
    if (lastSpace >= Math.floor(limit * 0.45)) {
      cut = slice.slice(0, lastSpace);
    }
  }
  cut = cut.replace(/[\s,;:.!?—–\-•|/(]+$/, '').trimEnd();
  if (!cut) return `${slice.trimEnd()}...`;
  return `${cut}...`;
}

function serializeSafeJsonLd(payload: Record<string, unknown>): string {
  return JSON.stringify(payload)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function extractNormalizedDubLanguages(rawLanguages: unknown): string[] {
  const tokens = Array.isArray(rawLanguages)
    ? rawLanguages.map(String)
    : typeof rawLanguages === 'string' && rawLanguages.trim().length > 0
      ? rawLanguages.split(/[,/|•+]+/)
      : [];

  const normalized = Array.from(
    new Set(
      tokens
        .map((l) => normalizeLanguageName(l))
        .filter((l) => Boolean(l) && !isExcludedLanguage(l))
    )
  );

  return normalized.length > 0 ? normalized : ['Hindi', 'Tamil', 'Telugu'];
}

export function extractPrimaryPlatformLabel(anime: Record<string, unknown>): string {
  const rawPlatform = anime.platform ?? anime.platforms;
  if (typeof rawPlatform === 'string' && rawPlatform.trim().length > 0) {
    const first = rawPlatform
      .split(/[|,/•]+/)
      .map((item) => item.trim())
      .find(Boolean);
    if (first) return first;
  }
  if (Array.isArray(rawPlatform) && rawPlatform.length > 0) {
    const firstItem = rawPlatform[0];
    if (typeof firstItem === 'string' && firstItem.trim()) return firstItem.trim();
    if (firstItem && typeof firstItem === 'object') {
      const name = String((firstItem as Record<string, unknown>).name || (firstItem as Record<string, unknown>).platform || '').trim();
      if (name) return name;
    }
  }
  const rawPartners = anime.platforms_data ?? anime.streaming_partners ?? anime.streaming_links;
  if (typeof rawPartners === 'string' && rawPartners.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(rawPartners);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed[0] && typeof parsed[0] === 'object') {
        const name = String(parsed[0].name || parsed[0].platform || '').trim();
        if (name) return name;
      }
    } catch {
      // ignore malformed JSON
    }
  } else if (Array.isArray(rawPartners) && rawPartners.length > 0 && rawPartners[0] && typeof rawPartners[0] === 'object') {
    const firstObj = rawPartners[0] as Record<string, unknown>;
    const name = String(firstObj.name || firstObj.platform || '').trim();
    if (name) return name;
  }
  return 'Crunchyroll';
}

const DUB_MATRIX_CODE_TO_LANGUAGE: Record<string, string> = {
  hi: 'Hindi',
  ta: 'Tamil',
  te: 'Telugu',
  ml: 'Malayalam',
  kn: 'Kannada',
  bn: 'Bengali',
  mr: 'Marathi',
  gu: 'Gujarati',
  pa: 'Punjabi',
};

export function extractPlatformListForSeo(anime: Record<string, unknown>): string[] {
  const names: string[] = [];
  const pushClean = (val: unknown) => {
    if (typeof val !== 'string') return;
    for (const token of val.split(/[|,/•]+/)) {
      const cleaned = token.split('::')[0]?.trim();
      if (cleaned && !names.some((existing) => existing.toLowerCase() === cleaned.toLowerCase())) {
        names.push(cleaned);
      }
    }
  };

  const rawPlatform = anime.platform ?? anime.platforms;
  if (typeof rawPlatform === 'string') {
    pushClean(rawPlatform);
  } else if (Array.isArray(rawPlatform)) {
    for (const item of rawPlatform) {
      if (typeof item === 'string') pushClean(item);
      else if (item && typeof item === 'object') {
        pushClean((item as Record<string, unknown>).name ?? (item as Record<string, unknown>).platform);
      }
    }
  }

  const rawPartners = anime.platforms_data ?? anime.streaming_partners ?? anime.streaming_links;
  if (typeof rawPartners === 'string' && rawPartners.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(rawPartners);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object') {
            pushClean((item as Record<string, unknown>).name ?? (item as Record<string, unknown>).platform);
          }
        }
      }
    } catch {
      // ignore malformed JSON
    }
  } else if (Array.isArray(rawPartners)) {
    for (const item of rawPartners) {
      if (item && typeof item === 'object') {
        pushClean((item as Record<string, unknown>).name ?? (item as Record<string, unknown>).platform);
      }
    }
  }

  if (typeof anime.matrix_platforms === 'string') {
    pushClean(anime.matrix_platforms);
  }

  return names.length > 0 ? names : ['Crunchyroll'];
}

export function resolveAnimeEffectiveRating(
  anime: Record<string, unknown>,
  options?: BuildAnimeSeoOptions
): { rating: number | null; count: number; isCommunityScore: boolean } {
  const userAvg = Number(
    anime.user_average_rating ?? anime.average_rating ?? options?.userAverageRating
  );
  const userCount = Number(
    anime.user_rating_count ?? anime.rating_count ?? options?.userRatingCount ?? 0
  );
  if (Number.isFinite(userAvg) && userAvg > 0 && userAvg <= 10 && userCount > 0) {
    return {
      rating: Number(userAvg.toFixed(1)),
      count: Math.round(userCount),
      isCommunityScore: true,
    };
  }

  const catalogRating = Number(anime.rating);
  if (Number.isFinite(catalogRating) && catalogRating > 0 && catalogRating <= 10) {
    const votes = Number(anime.community_votes ?? anime.popularity ?? 1);
    return {
      rating: Number(catalogRating.toFixed(1)),
      count: Number.isFinite(votes) && votes > 0 ? Math.round(votes) : 1,
      isCommunityScore: false,
    };
  }

  return { rating: null, count: 0, isCommunityScore: false };
}

export interface BuildAnimeSeoOptions {
  locale?: string | null;
  translation?: Partial<AnimeTranslationRecord> | null;
  availableLocales?: readonly string[];
  userAverageRating?: number | null;
  userRatingCount?: number | null;
  publicSiteUrl?: string | null;
  sameAsUrls?: string[];
}

export interface AnimeFaqEntry {
  question: string;
  answer: string;
}

export interface AnimeExploreMoreLink {
  label: string;
  path: string;
  kind: 'language' | 'ott';
}

const INDEXABLE_LANGUAGE_HUB_SLUGS = new Set([
  'tamil',
  'hindi',
  'telugu',
  'malayalam',
  'kannada',
]);

const INDEXABLE_OTT_HUBS: Array<{ slug: string; label: string; aliases: string[] }> = [
  { slug: 'crunchyroll', label: 'Crunchyroll', aliases: ['crunchyroll'] },
  { slug: 'sonyliv', label: 'Sony LIV', aliases: ['sonyliv', 'sony liv', 'sony-liv'] },
  { slug: 'netflix', label: 'Netflix', aliases: ['netflix'] },
  {
    slug: 'prime-video',
    label: 'Prime Video',
    aliases: ['prime video', 'amazon prime', 'amazon prime video', 'prime-video'],
  },
  {
    slug: 'jiohotstar',
    label: 'JioHotstar',
    aliases: ['jiohotstar', 'jio hotstar', 'hotstar', 'disney+ hotstar', 'disney hotstar'],
  },
];

export function extractConfiguredSameAsUrls(input?: unknown): string[] {
  const candidates: string[] = [];
  const pushValid = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    for (const token of raw.split(/[\s,]+/)) {
      const trimmed = token.trim();
      if (!trimmed) continue;
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'https:' && parsed.hostname && !candidates.includes(parsed.toString())) {
          candidates.push(parsed.toString());
        }
      } catch {
        // Ignore invalid URLs
      }
    }
  };

  if (Array.isArray(input)) {
    for (const item of input) pushValid(item);
  } else if (typeof input === 'string') {
    pushValid(input);
  } else if (input && typeof input === 'object') {
    const rec = input as Record<string, unknown>;
    pushValid(rec.PUBLIC_SOCIAL_SAME_AS);
    pushValid(rec.PUBLIC_INSTAGRAM_URL);
    pushValid(rec.PUBLIC_TELEGRAM_URL);
    pushValid(rec.PUBLIC_YOUTUBE_URL);
  }

  return candidates;
}

function extractVerifiedDubLanguagesStrict(rawLanguages: unknown): string[] {
  const tokens = Array.isArray(rawLanguages)
    ? rawLanguages.map(String)
    : typeof rawLanguages === 'string' && rawLanguages.trim().length > 0
      ? rawLanguages.split(/[,/|•+]+/)
      : [];

  return Array.from(
    new Set(
      tokens
        .map((l) => normalizeLanguageName(l))
        .filter((l) => Boolean(l) && !isExcludedLanguage(l))
    )
  );
}

function extractVerifiedPlatformsStrict(anime: Record<string, unknown>): string[] {
  const names: string[] = [];
  const pushClean = (val: unknown) => {
    if (typeof val !== 'string') return;
    for (const token of val.split(/[|,/•]+/)) {
      const cleaned = token.split('::')[0]?.trim();
      if (
        cleaned &&
        cleaned.toLowerCase() !== 'tba' &&
        cleaned.toLowerCase() !== 'unknown' &&
        !names.some((existing) => existing.toLowerCase() === cleaned.toLowerCase())
      ) {
        names.push(cleaned);
      }
    }
  };

  const rawPlatform = anime.platform ?? anime.platforms;
  if (typeof rawPlatform === 'string') {
    pushClean(rawPlatform);
  } else if (Array.isArray(rawPlatform)) {
    for (const item of rawPlatform) {
      if (typeof item === 'string') pushClean(item);
      else if (item && typeof item === 'object') {
        pushClean((item as Record<string, unknown>).name ?? (item as Record<string, unknown>).platform);
      }
    }
  }

  const rawPartners = anime.platforms_data ?? anime.streaming_partners ?? anime.streaming_links;
  if (typeof rawPartners === 'string' && rawPartners.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(rawPartners);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object') {
            pushClean((item as Record<string, unknown>).name ?? (item as Record<string, unknown>).platform);
          }
        }
      }
    } catch {
      // ignore malformed JSON
    }
  } else if (Array.isArray(rawPartners)) {
    for (const item of rawPartners) {
      if (item && typeof item === 'object') {
        pushClean((item as Record<string, unknown>).name ?? (item as Record<string, unknown>).platform);
      }
    }
  }

  if (typeof anime.matrix_platforms === 'string') {
    pushClean(anime.matrix_platforms);
  }

  return names;
}

function formatReadableList(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

function parseMixedEntriesArray(anime: Record<string, unknown>): Array<Record<string, unknown>> {
  const raw = anime.mixed_entries ?? anime.mixedEntries;
  if (Array.isArray(raw)) {
    return raw.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
  }
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
      }
    } catch {
      return [];
    }
  }
  return [];
}

function extractVerifiedSeasonEpisodeSummary(anime: Record<string, unknown>): {
  isMovie: boolean;
  seasonCount: number;
  episodeCount: number;
  summaryText: string;
} {
  const title = String(anime.title || '').trim() || 'This anime';
  const animeType = String(anime.type || '').toLowerCase();
  const isMovie = animeType.includes('movie');
  if (isMovie) {
    return {
      isMovie: true,
      seasonCount: 0,
      episodeCount: 1,
      summaryText: `${title} is listed as a feature-length anime movie.`,
    };
  }

  const mixedEntries = parseMixedEntriesArray(anime);
  let seasonCount = 0;
  let releasedEpisodesFromMixed = 0;

  if (mixedEntries.length > 0) {
    const seasonEntries = mixedEntries.filter((entry) => {
      const entryType = String(entry.type || entry.format || '').toLowerCase();
      return !entryType.includes('movie');
    });
    const seasonKeys = new Set<string>();
    for (const entry of seasonEntries) {
      const seasonNum = Number(entry.season ?? entry.seasonNumber ?? entry.season_number);
      const seasonLabel = String(entry.name || entry.title || '').trim().toLowerCase();
      if (Number.isFinite(seasonNum) && seasonNum > 0) {
        seasonKeys.add(`s:${seasonNum}`);
      } else if (seasonLabel) {
        seasonKeys.add(`l:${seasonLabel}`);
      }

      const rawParts = Array.isArray(entry.parts)
        ? entry.parts
        : Array.isArray(entry.arcs)
          ? entry.arcs
          : [];
      if (rawParts.length > 0) {
        for (const rawPart of rawParts) {
          if (!rawPart || typeof rawPart !== 'object') continue;
          const part = rawPart as Record<string, unknown>;
          const partStatus = String(part.status || '').toLowerCase();
          if (partStatus.includes('upcoming')) continue;
          const partEps = Number(part.episodes ?? part.episodesCount ?? part.episodeCount);
          if (Number.isFinite(partEps) && partEps > 0) {
            releasedEpisodesFromMixed += Math.round(partEps);
          }
        }
      } else {
        const entryStatus = String(entry.status || '').toLowerCase();
        if (!entryStatus.includes('upcoming')) {
          const entryEps = Number(entry.episodes ?? entry.episodesCount ?? entry.episodeCount);
          if (Number.isFinite(entryEps) && entryEps > 0) {
            releasedEpisodesFromMixed += Math.round(entryEps);
          }
        }
      }
    }
    seasonCount = seasonKeys.size > 0 ? seasonKeys.size : seasonEntries.length;
  }

  const rawSeasons = Number(anime.seasons_count ?? anime.seasonsCount ?? anime.seasons);
  if (seasonCount <= 0 && Number.isFinite(rawSeasons) && rawSeasons > 0) {
    seasonCount = Math.round(rawSeasons);
  }

  const rawEpisodes = Number(
    anime.episodes_count ?? anime.episodesCount ?? anime.episodes ?? anime.episode_count
  );
  const directEpisodeCount = Number.isFinite(rawEpisodes) && rawEpisodes > 0 ? Math.round(rawEpisodes) : 0;
  const episodeCount =
    releasedEpisodesFromMixed > 0
      ? Math.max(releasedEpisodesFromMixed, directEpisodeCount)
      : directEpisodeCount;

  if (seasonCount > 0 && episodeCount > 0) {
    const sLabel = seasonCount === 1 ? '1 season' : `${seasonCount} seasons`;
    const eLabel = episodeCount === 1 ? '1 episode' : `${episodeCount} episodes`;
    return {
      isMovie: false,
      seasonCount,
      episodeCount,
      summaryText: `${title} has ${sLabel} and ${eLabel} listed as released in the AniDub India catalog.`,
    };
  }
  if (episodeCount > 0) {
    const eLabel = episodeCount === 1 ? '1 episode' : `${episodeCount} episodes`;
    return {
      isMovie: false,
      seasonCount,
      episodeCount,
      summaryText: `${title} has ${eLabel} listed in the AniDub India catalog.`,
    };
  }
  if (seasonCount > 0) {
    const sLabel = seasonCount === 1 ? '1 season' : `${seasonCount} seasons`;
    return {
      isMovie: false,
      seasonCount,
      episodeCount: 0,
      summaryText: `${title} is listed with ${sLabel}; exact episode counts are still being verified.`,
    };
  }

  return {
    isMovie: false,
    seasonCount: 0,
    episodeCount: 0,
    summaryText: `Verified season and episode counts for ${title} are currently TBA or awaiting verification on AniDub India.`,
  };
}

/**
 * Generates strictly D1-backed, factual FAQs for an anime detail page.
 * Never hallucinates dub languages, OTT platforms, or unverified episode counts.
 */
export function buildAnimeFaqEntries(anime: Record<string, unknown>): AnimeFaqEntry[] {
  const title = String(anime.title || '').trim() || 'This anime';
  const dubLanguages = extractVerifiedDubLanguagesStrict(
    anime.languages ?? anime.language ?? anime.dub ?? anime.dubbedLanguages
  );
  const platforms = extractVerifiedPlatformsStrict(anime);
  const countInfo = extractVerifiedSeasonEpisodeSummary(anime);

  const keyLangs = ['Tamil', 'Telugu', 'Hindi'];
  const presentKeyLangs = keyLangs.filter((lang) =>
    dubLanguages.some((d) => d.toLowerCase() === lang.toLowerCase())
  );
  let langAnswer: string;
  if (dubLanguages.length === 0) {
    langAnswer = `Official Indian-language audio details for ${title} are currently being verified on AniDub India.`;
  } else if (presentKeyLangs.length > 0) {
    const allFormatted = formatReadableList(dubLanguages);
    const missingKeyLangs = keyLangs.filter((lang) => !presentKeyLangs.includes(lang));
    langAnswer =
      missingKeyLangs.length > 0
        ? `Yes. ${title} is listed with verified ${allFormatted} audio in India. ${formatReadableList(missingKeyLangs)} dub availability is not currently verified on AniDub India.`
        : `Yes. ${title} is listed with verified ${allFormatted} audio in India on AniDub India.`;
  } else {
    langAnswer = `Tamil, Telugu, and Hindi dubs are not currently verified for ${title}. It is listed with ${formatReadableList(dubLanguages)} audio on AniDub India.`;
  }

  const platformAnswer =
    platforms.length > 0
      ? `You can legally watch ${title} in India on ${formatReadableList(platforms)}. Availability and audio tracks may vary by season and region.`
      : `Official Indian OTT availability for ${title} is currently being verified on AniDub India.`;

  return [
    {
      question: `Is ${title} available in Tamil, Telugu, or Hindi dub?`,
      answer: langAnswer,
    },
    {
      question: `Where can I legally watch ${title} dubbed in India?`,
      answer: platformAnswer,
    },
    {
      question: `How many seasons and episodes of ${title} are available?`,
      answer: countInfo.summaryText,
    },
  ];
}

/**
 * Generates Schema.org FAQPage JSON-LD matching the exact 3 FAQs rendered on the page.
 */
export function buildAnimeFaqJsonLd(
  anime: Record<string, unknown>,
  _originInput?: string,
  _fallbackIdOrSlug?: string,
  _options?: BuildAnimeSeoOptions
): string {
  const entries = buildAnimeFaqEntries(anime);
  return serializeSafeJsonLd({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: entries.map((entry) => ({
      '@type': 'Question',
      name: entry.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: entry.answer,
      },
    })),
  });
}

/**
 * Builds compact internal linking targets to indexable language and OTT landing pages
 * based strictly on an anime's verified languages and OTT platforms.
 */
export function buildAnimeExploreMoreLinks(anime: Record<string, unknown>): AnimeExploreMoreLink[] {
  const links: AnimeExploreMoreLink[] = [];
  const seenPaths = new Set<string>();

  const dubLanguages = extractVerifiedDubLanguagesStrict(
    anime.languages ?? anime.language ?? anime.dub ?? anime.dubbedLanguages
  );
  for (const lang of dubLanguages) {
    const slug = getLanguageSlug(lang);
    if (!INDEXABLE_LANGUAGE_HUB_SLUGS.has(slug)) continue;
    const path = `/${slug}-dubbed-anime`;
    if (seenPaths.has(path)) continue;
    seenPaths.add(path);
    links.push({
      label: `More ${lang} Anime`,
      path,
      kind: 'language',
    });
  }

  const platforms = extractVerifiedPlatformsStrict(anime);
  for (const plat of platforms) {
    const normalized = plat.toLowerCase().replace(/\s+/g, ' ').trim();
    const matchedHub = INDEXABLE_OTT_HUBS.find((hub) =>
      hub.aliases.some((alias) => normalized === alias || normalized.includes(alias))
    );
    if (!matchedHub) continue;
    const path = `/${matchedHub.slug}-dubbed-anime`;
    if (seenPaths.has(path)) continue;
    seenPaths.add(path);
    links.push({
      label: `More on ${matchedHub.label}`,
      path,
      kind: 'ott',
    });
  }

  return links;
}

/**
 * Generates a clean `<noscript>` semantic HTML summary for crawlers that parse initial HTML
 * before executing client JavaScript. Strictly mirrors visible page data.
 */
export function buildAnimeNoScriptFallbackHtml(
  anime: Record<string, unknown>,
  meta: Pick<SeoMetaPayload, 'title' | 'description' | 'canonicalUrl'>,
  faqEntries?: AnimeFaqEntry[]
): string {
  const title = String(anime.title || '').trim() || 'Anime Details';
  const dubLanguages = extractVerifiedDubLanguagesStrict(
    anime.languages ?? anime.language ?? anime.dub ?? anime.dubbedLanguages
  );
  const platforms = extractVerifiedPlatformsStrict(anime);
  const countInfo = extractVerifiedSeasonEpisodeSummary(anime);
  const rawSynopsis = String(anime.synopsis || anime.description || '').replace(/<[^>]*>/g, '').trim();
  const synopsis = rawSynopsis || meta.description;
  const faqs = Array.isArray(faqEntries) && faqEntries.length > 0 ? faqEntries : buildAnimeFaqEntries(anime);
  const exploreLinks = buildAnimeExploreMoreLinks(anime);

  const metaItems: string[] = [];
  if (dubLanguages.length > 0) {
    metaItems.push(`<li><strong>Indian Audio:</strong> ${escapeXml(dubLanguages.join(', '))}</li>`);
  }
  if (platforms.length > 0) {
    metaItems.push(`<li><strong>Where to Watch:</strong> ${escapeXml(platforms.join(', '))}</li>`);
  }
  if (countInfo.isMovie) {
    metaItems.push('<li><strong>Format:</strong> Movie</li>');
  } else if (countInfo.episodeCount > 0 || countInfo.seasonCount > 0) {
    const parts: string[] = [];
    if (countInfo.seasonCount > 0) parts.push(`${countInfo.seasonCount} season${countInfo.seasonCount === 1 ? '' : 's'}`);
    if (countInfo.episodeCount > 0) parts.push(`${countInfo.episodeCount} episode${countInfo.episodeCount === 1 ? '' : 's'}`);
    metaItems.push(`<li><strong>Episodes:</strong> ${escapeXml(parts.join(' · '))}</li>`);
  }

  const faqHtml = faqs
    .map(
      (f) =>
        `<div><h3>${escapeXml(f.question)}</h3><p>${escapeXml(f.answer)}</p></div>`
    )
    .join('');

  const linksHtml =
    exploreLinks.length > 0
      ? `<nav aria-label="Explore More"><ul>${exploreLinks
          .map((l) => `<li><a href="${escapeXml(l.path)}">${escapeXml(l.label)}</a></li>`)
          .join('')}</ul></nav>`
      : '';

  return `<noscript><main><h1>${escapeXml(title)}</h1>${
    synopsis ? `<p>${escapeXml(synopsis)}</p>` : ''
  }${metaItems.length > 0 ? `<ul>${metaItems.join('')}</ul>` : ''}<section><h2>Frequently Asked Questions</h2>${faqHtml}</section>${linksHtml}</main></noscript>`;
}

/**
 * Generates a lightweight `<noscript>` catalog links summary for `/`, `/explore`,
 * and language/OTT hub pages so crawlers always see real catalog titles & links.
 */
export function buildCatalogNoScriptFallbackHtml(
  heading: string,
  description: string,
  items: ReadonlyArray<{ id?: unknown; slug?: unknown; title?: unknown; languages?: unknown }>,
  navLinks?: ReadonlyArray<{ label: string; path: string }>
): string {
  const safeItems = Array.isArray(items)
    ? items
        .filter((item) => item && (item.slug || item.id) && item.title)
        .slice(0, 24)
    : [];

  const itemsHtml =
    safeItems.length > 0
      ? `<ul>${safeItems
          .map((item) => {
            const href = `/anime/${encodeURIComponent(String(item.slug || item.id))}`;
            const title = String(item.title || '').trim();
            const rawLangs = Array.isArray(item.languages)
              ? item.languages.join(', ')
              : typeof item.languages === 'string'
                ? item.languages
                : '';
            const suffix = rawLangs ? ` (${rawLangs})` : '';
            return `<li><a href="${escapeXml(href)}">${escapeXml(title)}${escapeXml(suffix)}</a></li>`;
          })
          .join('')}</ul>`
      : '';

  const navHtml =
    Array.isArray(navLinks) && navLinks.length > 0
      ? `<nav aria-label="Browse by Language and Platform"><ul>${navLinks
          .map((l) => `<li><a href="${escapeXml(l.path)}">${escapeXml(l.label)}</a></li>`)
          .join('')}</ul></nav>`
      : '';

  return `<noscript><main><h1>${escapeXml(heading)}</h1>${
    description ? `<p>${escapeXml(description)}</p>` : ''
  }${itemsHtml}${navHtml}</main></noscript>`;
}

/**
 * Generates Schema.org BreadcrumbList (`Home` -> `Explore` -> `{Anime Title}`)
 * for anime detail pages.
 */
export function buildAnimeBreadcrumbJsonLd(
  anime: Record<string, unknown>,
  originInput?: string,
  fallbackIdOrSlug?: string,
  options?: BuildAnimeSeoOptions
): string {
  const origin = resolveOrigin(originInput, options?.publicSiteUrl);
  const title = String(anime.title || '').trim() || 'Anime Details';
  const slugOrId = String(anime.slug || anime.id || fallbackIdOrSlug || '').trim();
  const baseUrl = slugOrId ? `${origin}/anime/${encodeURIComponent(slugOrId)}` : `${origin}/`;

  const requestedLocale = normalizeTranslationLocale(options?.locale);
  const publishedTranslation =
    requestedLocale &&
    requestedLocale !== 'en' &&
    options?.translation &&
    (!options.translation.translation_status || options.translation.translation_status === 'published')
      ? options.translation
      : null;

  const url =
    publishedTranslation && requestedLocale && requestedLocale !== 'en'
      ? appendLangQueryParam(baseUrl, requestedLocale)
      : baseUrl;

  return serializeSafeJsonLd({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'Home',
        item: `${origin}/`,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: 'Explore',
        item: `${origin}/explore`,
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: title,
        item: url,
      },
    ],
  });
}

/**
 * Generates Google-friendly Schema.org JSON-LD (`TVSeries` or `Movie` + `BreadcrumbList`)
 * for anime detail pages and edge HTMLRewriter responses.
 */
export function buildAnimeJsonLd(
  anime: Record<string, unknown>,
  originInput?: string,
  fallbackIdOrSlug?: string,
  options?: BuildAnimeSeoOptions
): string {
  const origin = resolveOrigin(originInput, options?.publicSiteUrl);
  const title = String(anime.title || '').trim() || 'Anime Details';
  const slugOrId = String(anime.slug || anime.id || fallbackIdOrSlug || '').trim();
  const baseUrl = slugOrId ? `${origin}/anime/${encodeURIComponent(slugOrId)}` : `${origin}/`;
  const dubLanguages = extractNormalizedDubLanguages(
    anime.languages ?? anime.language ?? anime.dub ?? anime.dubbedLanguages
  );
  const langsFormatted = dubLanguages.join(', ');

  const requestedLocale = normalizeTranslationLocale(options?.locale);
  const publishedTranslation =
    requestedLocale &&
    requestedLocale !== 'en' &&
    options?.translation &&
    (!options.translation.translation_status || options.translation.translation_status === 'published')
      ? options.translation
      : null;

  const localizedTitle =
    publishedTranslation && typeof publishedTranslation.localized_title === 'string'
      ? publishedTranslation.localized_title.trim()
      : typeof anime.localizedTitle === 'string' && anime.hasPublishedTranslation
        ? anime.localizedTitle.trim()
        : '';

  const localizedSynopsis =
    publishedTranslation &&
    (typeof publishedTranslation.description === 'string' || typeof publishedTranslation.synopsis === 'string')
      ? truncateDescription(
          String(publishedTranslation.description || publishedTranslation.synopsis || ''),
          300
        )
      : typeof anime.localizedSynopsis === 'string' && anime.hasPublishedTranslation
        ? truncateDescription(anime.localizedSynopsis, 300)
        : '';

  const url =
    publishedTranslation && requestedLocale && requestedLocale !== 'en'
      ? appendLangQueryParam(baseUrl, requestedLocale)
      : baseUrl;

  const synopsis = localizedSynopsis || truncateDescription(String(anime.synopsis || anime.description || ''), 300);
  const description =
    synopsis ||
    `Explore ${title} with official ${langsFormatted} audio in India on AniDub India.`;

  const image = resolveAbsoluteImageUrl(
    anime.cover_image ?? anime.poster_url ?? anime.poster ?? anime.banner_image,
    origin
  );

  const animeType = String(anime.type || '').toLowerCase();
  const isMovie = animeType.includes('movie');

  const jsonLdObj: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': isMovie ? 'Movie' : 'TVSeries',
    name: title,
    ...(localizedTitle && localizedTitle.toLowerCase() !== title.toLowerCase()
      ? { alternateName: localizedTitle }
      : {}),
    description,
    image,
    url,
    inLanguage:
      publishedTranslation && requestedLocale && SEO_HREFLANG_LOCALES[requestedLocale]
        ? Array.from(new Set([SEO_HREFLANG_LOCALES[requestedLocale].hreflang, ...dubLanguages]))
        : dubLanguages,
  };

  const rawGenres = anime.genres ?? anime.genre;
  if (Array.isArray(rawGenres)) {
    const genreList = rawGenres.map((g) => String(g || '').trim()).filter(Boolean);
    if (genreList.length > 0) {
      jsonLdObj.genre = genreList;
    }
  } else if (typeof rawGenres === 'string' && rawGenres.trim()) {
    const genreList = rawGenres
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean);
    if (genreList.length > 0) {
      jsonLdObj.genre = genreList;
    }
  }

  const parsedYear = Number(anime.releaseYear ?? anime.year);
  if (Number.isFinite(parsedYear) && parsedYear >= 1950 && parsedYear <= 2100) {
    jsonLdObj.datePublished = String(parsedYear);
  }

  const studio = String(anime.studio || '').trim();
  if (studio && studio.toLowerCase() !== 'unknown studio') {
    jsonLdObj.productionCompany = {
      '@type': 'Organization',
      name: studio,
    };
  }

  const parsedEpisodes = Number(
    anime.episodes_count ?? anime.episodesCount ?? anime.episodes ?? anime.episode_count
  );
  if (!isMovie && Number.isFinite(parsedEpisodes) && parsedEpisodes > 0) {
    jsonLdObj.numberOfEpisodes = Math.round(parsedEpisodes);
  }

  const ratingInfo = resolveAnimeEffectiveRating(anime, options);
  if (ratingInfo.rating !== null) {
    jsonLdObj.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: ratingInfo.rating,
      bestRating: 10,
      worstRating: 1,
      ratingCount: ratingInfo.count > 0 ? ratingInfo.count : 1,
    };
  }

  jsonLdObj.breadcrumb = {
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'Home',
        item: `${origin}/`,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: 'Explore',
        item: `${origin}/explore`,
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: title,
        item: url,
      },
    ],
  };

  return serializeSafeJsonLd(jsonLdObj);
}

const DEFAULT_SEO_BY_LOCALE: Record<string, { title: string; description: string }> = {
  ta: {
    title: 'AniDub India — அதிகாரப்பூர்வ தமிழ், தெலுங்கு, இந்தி, மலையாளம் & கன்னட அனிமே பட்டியல்',
    description:
      'இந்தியாவில் Crunchyroll, Netflix, Prime Video, Sony LIV, JioHotstar மற்றும் Muse India தளங்களில் கிடைக்கும் 380+ அதிகாரப்பூர்வ தமிழ், தெலுங்கு, இந்தி, மலையாளம் & கன்னட அனிமேக்களை AniDub India-வில் கண்டறியுங்கள்.',
  },
  hi: {
    title: 'AniDub India — आधिकारिक हिंदी, तमिल, तेलुगु, मलयालम व कन्नड़ एनीमे कैटलॉग',
    description:
      'AniDub India पर Crunchyroll, Netflix, Prime Video, Sony LIV, JioHotstar और Muse India में उपलब्ध 380+ आधिकारिक भारतीय-भाषा एनीमे खोजें।',
  },
  te: {
    title: 'AniDub India — అధికారిక తెలుగు, తమిళం, హిందీ, మలయాళం & కన్నడ అనిమే క్యాటలాగ్',
    description:
      'Crunchyroll, Netflix, Prime Video, Sony LIV, JioHotstar మరియు Muse India లో అందుబాటులో ఉన్న 380+ అధికారిక భారతీయ భాషల అనిమేలను AniDub India లో కనుగొనండి.',
  },
  ml: {
    title: 'AniDub India — ഔദ്യോഗിക മലയാളം, തമിഴ്, തെലുങ്ക്, ഹിന്ദി & കന്നഡ അനിമേ കാറ്റലോഗ്',
    description:
      'Crunchyroll, Netflix, Prime Video, Sony LIV, JioHotstar, Muse India എന്നിവിടങ്ങളിലെ 380+ ഔദ്യോഗിക ഇന്ത്യൻ ഭാഷാ അനിമേകൾ AniDub India-യിൽ കണ്ടെത്തുക.',
  },
  kn: {
    title: 'AniDub India — ಅಧಿಕೃತ ಕನ್ನಡ, ತಮಿಳು, ತೆಲುಗು, ಹಿಂದಿ & ಮಲಯಾಳಂ ಅನಿಮೆ ಕ್ಯಾಟಲಾಗ್',
    description:
      'Crunchyroll, Netflix, Prime Video, Sony LIV, JioHotstar ಮತ್ತು Muse India ನಲ್ಲಿ ಲಭ್ಯವಿರುವ 380+ ಅಧಿಕೃತ ಭಾರತೀಯ ಭಾಷೆಗಳ ಅನಿಮೆಗಳನ್ನು AniDub India ನಲ್ಲಿ ಅನ್ವೇಷಿಸಿ.',
  },
  bn: {
    title: 'AniDub India — অফিসিয়াল বাংলা, হিন্দি, তামিল, তেলুগু, মালায়ালাম ও কন্নড় অ্যানিমে ক্যাটালগ',
    description:
      'AniDub India-তে Crunchyroll, Netflix, Prime Video, Sony LIV, JioHotstar ও Muse India-তে উপলব্ধ 380+ অফিসিয়াল ভারতীয় ভাষার অ্যানিমে খুঁজুন।',
  },
};

export function buildDefaultSiteJsonLd(
  originInput?: string,
  descriptionInput?: string,
  configuredSiteUrl?: string | null,
  sameAsInput?: unknown
): string {
  const origin = resolveOrigin(originInput, configuredSiteUrl);
  const rootUrl = `${origin}/`;
  const description = descriptionInput || DEFAULT_SITE_DESCRIPTION;
  const sameAs = extractConfiguredSameAsUrls(sameAsInput);

  return serializeSafeJsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${origin}/#website`,
        name: SITE_NAME,
        alternateName: ['ANIDUB INDIA', 'AniDub'],
        url: rootUrl,
        description,
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${origin}/explore?q={search_term_string}`,
          },
          'query-input': 'required name=search_term_string',
        },
      },
      {
        '@type': 'Organization',
        '@id': `${origin}/#organization`,
        name: SITE_NAME,
        url: rootUrl,
        logo: `${origin}/anidub-icon-512.png?v=3`,
        ...(sameAs.length > 0 ? { sameAs } : {}),
      },
    ],
  });
}

export function buildDefaultSeoMeta(
  originInput?: string,
  uiLocale?: string | null,
  pathnameInput = '/',
  configuredSiteUrl?: string | null,
  sameAsInput?: unknown
): SeoMetaPayload {
  const origin = resolveOrigin(originInput, configuredSiteUrl);
  const normalizedLocale = normalizeTranslationLocale(uiLocale) || 'en';
  const localeCfg = SEO_HREFLANG_LOCALES[normalizedLocale] || SEO_HREFLANG_LOCALES.en;
  const localizedCopy = normalizedLocale !== 'en' ? DEFAULT_SEO_BY_LOCALE[normalizedLocale] : null;
  const cleanPathname =
    typeof pathnameInput === 'string' && pathnameInput.startsWith('/')
      ? pathnameInput.split(/[?#]/)[0] || '/'
      : '/';
  const baseCanonical = `${origin}${cleanPathname}`;
  const canonicalUrl =
    normalizedLocale !== 'en' ? appendLangQueryParam(baseCanonical, normalizedLocale) : baseCanonical;

  const title = localizedCopy?.title || DEFAULT_SITE_TITLE;
  const description = localizedCopy?.description || DEFAULT_SITE_DESCRIPTION;
  const image = `${origin}/social-banner.png`;

  return {
    title,
    ogTitle: title,
    description,
    image,
    canonicalUrl,
    ogType: 'website',
    htmlLang: localeCfg.htmlLang,
    ogLocale: localeCfg.ogLocale,
    ogLocaleAlternates: Object.values(SEO_HREFLANG_LOCALES)
      .map((c) => c.ogLocale)
      .filter((loc) => loc !== localeCfg.ogLocale),
    alternates: buildHreflangAlternates(baseCanonical),
    jsonLd: buildDefaultSiteJsonLd(origin, description, configuredSiteUrl, sameAsInput),
  };
}

export function buildNotFoundSeoMeta(
  originInput?: string,
  pathnameInput = '/',
  configuredSiteUrl?: string | null
): SeoMetaPayload {
  const origin = resolveOrigin(originInput, configuredSiteUrl);
  const cleanPathname =
    typeof pathnameInput === 'string' && pathnameInput.startsWith('/')
      ? pathnameInput.split(/[?#]/)[0] || '/'
      : '/';
  const title = 'Page Not Found | AniDub India';
  const description =
    'The page you requested could not be found on AniDub India. Browse officially licensed regional dubbed anime in Tamil, Hindi, Telugu, Malayalam, Kannada, and Bengali.';
  return {
    title,
    ogTitle: title,
    description: truncateDescription(description, 155),
    image: `${origin}/social-banner.png`,
    canonicalUrl: `${origin}${cleanPathname}`,
    ogType: 'website',
    htmlLang: 'en',
    ogLocale: 'en_IN',
    alternates: [],
    robots: 'noindex, nofollow',
    omitCanonical: true,
    status: 404,
  };
}

export function buildRouteSeoMeta(
  pathname: string,
  originInput?: string,
  uiLocale?: string | null,
  configuredSiteUrl?: string | null,
  sameAsInput?: unknown
): SeoMetaPayload {
  const origin = resolveOrigin(originInput, configuredSiteUrl);
  const cleanPath = (pathname || '/').split(/[?#]/)[0].replace(/\/+$/, '') || '/';

  if (cleanPath === '/explore') {
    const canonicalUrl = `${origin}/explore`;
    const title = 'Explore Official Indian-Language Anime Catalog | AniDub India';
    const description =
      'Explore and filter 380+ officially licensed anime with Tamil, Telugu, Hindi, Malayalam, Kannada, and Bengali audio across Indian OTT platforms on AniDub India.';
    return {
      ...buildDefaultSeoMeta(origin, uiLocale, '/explore', configuredSiteUrl, sameAsInput),
      title,
      ogTitle: title,
      description,
      canonicalUrl,
      jsonLd: serializeSafeJsonLd({
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: title,
        url: canonicalUrl,
        description,
      }),
    };
  }

  if (cleanPath === '/schedule') {
    const canonicalUrl = `${origin}/schedule`;
    const title = 'Weekly Indian-Language Anime Release Schedule & Simulcast Calendar | AniDub India';
    const description =
      'Track weekly episode release times for ongoing Hindi, Tamil, and Telugu anime simulcasts in India across Crunchyroll, JioHotstar, Netflix, and Prime Video on AniDub India.';
    return {
      ...buildDefaultSeoMeta(origin, uiLocale, '/schedule', configuredSiteUrl, sameAsInput),
      title,
      ogTitle: title,
      description,
      canonicalUrl,
      jsonLd: serializeSafeJsonLd({
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: title,
        url: canonicalUrl,
        description,
      }),
    };
  }

  return buildDefaultSeoMeta(origin, uiLocale, cleanPath, configuredSiteUrl, sameAsInput);
}

export function buildAnimeSeoMeta(
  anime: Record<string, unknown>,
  originInput?: string,
  fallbackIdOrSlug?: string,
  options?: BuildAnimeSeoOptions
): SeoMetaPayload {
  const origin = resolveOrigin(originInput, options?.publicSiteUrl);
  const title = String(anime.title || '').trim() || 'Anime Details';
  const slugOrId = String(anime.slug || anime.id || fallbackIdOrSlug || '').trim();
  const baseCanonicalUrl = slugOrId ? `${origin}/anime/${encodeURIComponent(slugOrId)}` : `${origin}/`;

  const dubLanguages = extractNormalizedDubLanguages(
    anime.languages ?? anime.language ?? anime.dub ?? anime.dubbedLanguages
  );
  const topLangsFormatted = dubLanguages.slice(0, 4).join(', ');
  const langsFormatted = dubLanguages.join(', ');
  const primaryPlatform = extractPrimaryPlatformLabel(anime);
  const allPlatforms = extractPlatformListForSeo(anime);
  const platformsFormatted = allPlatforms.slice(0, 3).join(', ');
  const ratingInfo = resolveAnimeEffectiveRating(anime, options);
  const parsedYear = Number(anime.releaseYear ?? anime.release_year ?? anime.year);
  const validYear =
    Number.isFinite(parsedYear) && parsedYear >= 1950 && parsedYear <= 2100
      ? Math.round(parsedYear)
      : null;

  const requestedLocale = normalizeTranslationLocale(options?.locale);
  const publishedTranslation =
    requestedLocale &&
    requestedLocale !== 'en' &&
    options?.translation &&
    (!options.translation.translation_status || options.translation.translation_status === 'published')
      ? options.translation
      : null;

  const activeLocale = publishedTranslation && requestedLocale ? requestedLocale : 'en';
  const localeCfg = SEO_HREFLANG_LOCALES[activeLocale] || SEO_HREFLANG_LOCALES.en;
  const canonicalUrl =
    activeLocale !== 'en'
      ? appendLangQueryParam(baseCanonicalUrl, activeLocale)
      : baseCanonicalUrl;

  const localizedSummary = publishedTranslation
    ? truncateDescription(
        String(publishedTranslation.description || publishedTranslation.synopsis || ''),
        145
      )
    : '';
  const yearBadge = validYear ? ` (${validYear})` : '';
  const ratingBadge =
    ratingInfo.rating !== null
      ? ratingInfo.isCommunityScore && ratingInfo.count > 0
        ? `★ ${ratingInfo.rating.toFixed(1)}/10 (${ratingInfo.count} ratings)`
        : `★ ${ratingInfo.rating.toFixed(1)}/10`
      : '';
  const standardDescription =
    ratingInfo.rating !== null
      ? `Watch ${title}${yearBadge} officially dubbed in ${langsFormatted} on ${platformsFormatted} in India — ${ratingBadge}. Verified OTT links & episode guide.`
      : `Watch ${title} officially dubbed in ${langsFormatted} on ${primaryPlatform} in India. Check verified season dub counts, watch order, and episode guide.`;
  const description = localizedSummary
    ? truncateDescription(`${localizedSummary} (${langsFormatted} Dub)`, 155)
    : truncateDescription(standardDescription, 155);

  const image = resolveAbsoluteImageUrl(
    anime.cover_image ?? anime.poster_url ?? anime.poster ?? anime.banner_image,
    origin
  );

  const ogType: SeoMetaPayload['ogType'] = 'video.tv_show';

  const fullTitle = `${title} (${topLangsFormatted} Dub) — Where to Watch in India | AniDub India`;

  const faqEntries = buildAnimeFaqEntries(anime);
  const faqJsonLd = buildAnimeFaqJsonLd(anime, originInput, fallbackIdOrSlug, options);
  const noscriptHtml = buildAnimeNoScriptFallbackHtml(
    anime,
    { title: fullTitle, description, canonicalUrl },
    faqEntries
  );

  return {
    title: fullTitle,
    ogTitle: fullTitle,
    description,
    image,
    canonicalUrl,
    ogType,
    htmlLang: localeCfg.htmlLang,
    ogLocale: localeCfg.ogLocale,
    ogLocaleAlternates: Object.values(SEO_HREFLANG_LOCALES)
      .map((c) => c.ogLocale)
      .filter((loc) => loc !== localeCfg.ogLocale),
    alternates: buildHreflangAlternates(baseCanonicalUrl, options?.availableLocales),
    jsonLd: buildAnimeJsonLd(anime, originInput, fallbackIdOrSlug, options),
    breadcrumbJsonLd: buildAnimeBreadcrumbJsonLd(anime, originInput, fallbackIdOrSlug, options),
    faqJsonLd,
    noscriptHtml,
  };
}

export function buildLanguageSeoMeta(
  language: string,
  originInput?: string,
  configuredSiteUrl?: string | null
): SeoMetaPayload {
  const origin = resolveOrigin(originInput, configuredSiteUrl);
  const normalized = normalizeLanguageName(language) || 'Hindi';
  const slug = getLanguageSlug(normalized);
  const localized = getLocalizedLanguageSeo(normalized);
  const description = `${localized.localizedSubtitle}. Explore official ${normalized} audio anime available in India across Crunchyroll, Netflix, JioHotstar, and Prime Video on AniDub India.`;
  const canonicalUrl = `${origin}/dubbed-anime/${slug}`;
  const fullTitle = `${localized.title} - Official ${normalized} Audio Anime in India | AniDub India`;
  const localeCfg = SEO_HREFLANG_LOCALES[localized.lang] || SEO_HREFLANG_LOCALES.en;

  return {
    title: fullTitle,
    ogTitle: fullTitle,
    description,
    image: `${origin}/social-banner.png`,
    canonicalUrl,
    ogType: 'website',
    htmlLang: localized.lang,
    ogLocale: localeCfg.ogLocale,
    ogLocaleAlternates: Object.values(SEO_HREFLANG_LOCALES)
      .map((c) => c.ogLocale)
      .filter((loc) => loc !== localeCfg.ogLocale),
    alternates: buildHreflangAlternates(canonicalUrl),
    jsonLd: serializeSafeJsonLd({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: `${localized.title} - Best ${normalized} Dubbed Anime in India`,
      url: canonicalUrl,
      description,
      inLanguage: [localized.lang, normalized],
    }),
  };
}

/**
 * Lightweight fallback HTMLRewriter implementation for Node.js / Vite dev environments
 * where Cloudflare's global `HTMLRewriter` is not present.
 */
class FallbackStringHtmlRewriter implements HTMLRewriterLike {
  private rules: Array<{ selector: string; handlers: HTMLRewriterHandlerLike }> = [];

  on(selector: string, handlers: HTMLRewriterHandlerLike): HTMLRewriterLike {
    this.rules.push({ selector, handlers });
    return this;
  }

  transform(response: Response): Response {
    const rules = this.rules;
    const transformedStream = new ReadableStream({
      async start(controller) {
        try {
          let html = await response.text();
          for (const { selector, handlers } of rules) {
            if (!handlers.element) continue;
            if (selector === 'html') {
              let langValue: string | null = null;
              await handlers.element({
                setInnerContent() {},
                setAttribute(name, val) {
                  if (name === 'lang') langValue = val;
                },
              });
              if (langValue !== null) {
                html = html.replace(/<html\b([^>]*)>/i, (_m, attrs) => {
                  if (/\blang=["'][^"']*["']/i.test(attrs)) {
                    return `<html${attrs.replace(/\blang=["'][^"']*["']/i, `lang="${escapeXml(langValue!)}"`)}>`;
                  }
                  return `<html lang="${escapeXml(langValue!)}"${attrs}>`;
                });
              }
            } else if (selector === 'title') {
              let inner: string | null = null;
              await handlers.element({
                setInnerContent(content) {
                  inner = content;
                },
                setAttribute() {},
              });
              if (inner !== null) {
                html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeXml(inner)}</title>`);
              }
            } else if (selector === 'script[type="application/ld+json"]') {
              let inner: string | null = null;
              let shouldRemove = false;
              const attrsToSet: Record<string, string> = {};
              await handlers.element({
                setInnerContent(content) {
                  inner = content;
                },
                setAttribute(name, val) {
                  attrsToSet[name] = val;
                },
                remove() {
                  shouldRemove = true;
                },
              });
              if (shouldRemove) {
                html = html.replace(
                  /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>\s*/i,
                  ''
                );
              } else if (inner !== null) {
                const extraAttrs = Object.entries(attrsToSet)
                  .map(([k, v]) => ` ${k}="${escapeXml(v)}"`)
                  .join('');
                html = html.replace(
                  /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/i,
                  `<script type="application/ld+json"${extraAttrs}>${inner}</script>`
                );
              }
            } else if (selector === 'head') {
              const appended: string[] = [];
              await handlers.element({
                setInnerContent() {},
                setAttribute() {},
                append(content) {
                  appended.push(content);
                },
              });
              if (appended.length > 0) {
                html = html.replace(/<\/head>/i, `${appended.join('')}</head>`);
              }
            } else if (selector === 'body') {
              const prepended: string[] = [];
              const appended: string[] = [];
              await handlers.element({
                setInnerContent() {},
                setAttribute() {},
                prepend(content) {
                  prepended.push(content);
                },
                append(content) {
                  appended.push(content);
                },
              });
              if (prepended.length > 0) {
                html = html.replace(/<body\b([^>]*)>/i, (match) => `${match}${prepended.join('')}`);
              }
              if (appended.length > 0) {
                html = html.replace(/<\/body>/i, `${appended.join('')}</body>`);
              }
            } else if (selector === 'link[rel="alternate"][hreflang]') {
              let shouldRemove = false;
              await handlers.element({
                setInnerContent() {},
                setAttribute() {},
                remove() {
                  shouldRemove = true;
                },
              });
              if (shouldRemove) {
                html = html.replace(/<link\b[^>]*\brel=["']alternate["'][^>]*\bhreflang=["'][^"']*["'][^>]*\/?>\s*/gi, '');
                html = html.replace(/<link\b[^>]*\bhreflang=["'][^"']*["'][^>]*\brel=["']alternate["'][^>]*\/?>\s*/gi, '');
              }
            } else {
              const attrMatch = selector.match(/^(meta|link)\[([a-zA-Z0-9_-]+)="([^"]+)"\]$/);
              if (attrMatch) {
                const [, tagName, matchAttr, matchVal] = attrMatch;
                const updates: Record<string, string> = {};
                let shouldRemove = false;
                await handlers.element({
                  setInnerContent() {},
                  setAttribute(name, val) {
                    updates[name] = val;
                  },
                  remove() {
                    shouldRemove = true;
                  },
                });
                const tagRe = new RegExp(
                  `<${tagName}\\b[^>]*\\b${matchAttr}=["']${matchVal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>`,
                  'i'
                );
                if (shouldRemove) {
                  html = html.replace(new RegExp(`${tagRe.source}\\s*`, 'i'), '');
                } else {
                  html = html.replace(tagRe, (tagHtml) => {
                    let updatedTag = tagHtml;
                    for (const [uAttr, uVal] of Object.entries(updates)) {
                      const attrRe = new RegExp(`\\b${uAttr}=["'][^"']*["']`, 'i');
                      if (attrRe.test(updatedTag)) {
                        updatedTag = updatedTag.replace(attrRe, `${uAttr}="${escapeXml(uVal)}"`);
                      } else {
                        updatedTag = updatedTag.replace(/\/?>$/, ` ${uAttr}="${escapeXml(uVal)}" />`);
                      }
                    }
                    return updatedTag;
                  });
                }
              }
            }
          }
          controller.enqueue(new TextEncoder().encode(html));
          controller.close();
        } catch (err) {
          controller.error(err);
        }
      },
    });

    return new Response(transformedStream, {
      status: response.status,
      statusText: response.statusText,
      headers: new Headers(response.headers),
    });
  }
}

/**
 * Rewrites HTML `<head>` SEO, OpenGraph, Twitter, and canonical tags using Cloudflare's `HTMLRewriter`
 * (or the built-in `FallbackStringHtmlRewriter` when running in Node/Vite dev).
 */
export function applySeoMetaWithHtmlRewriter(
  response: Response,
  meta: SeoMetaPayload,
  RewriterCtor?: HTMLRewriterConstructorLike
): Response {
  const responseContentType = (response.headers.get('content-type') || '').toLowerCase();
  if (responseContentType && !responseContentType.includes('text/html')) {
    return response;
  }

  const Ctor: HTMLRewriterConstructorLike =
    RewriterCtor ??
    (typeof HTMLRewriter !== 'undefined' ? HTMLRewriter : FallbackStringHtmlRewriter);

  const rewriter = new Ctor()
    .on('html', {
      element(el) {
        el.setAttribute('lang', meta.htmlLang || 'en');
      },
    })
    .on('title', {
      element(el) {
        el.setInnerContent(meta.title);
      },
    })
    .on('meta[name="description"]', {
      element(el) {
        el.setAttribute('content', meta.description);
      },
    })
    .on('link[rel="canonical"]', {
      element(el) {
        if (meta.omitCanonical) {
          if (typeof el.remove === 'function') el.remove();
          return;
        }
        el.setAttribute('href', meta.canonicalUrl);
      },
    })
    .on('meta[name="robots"]', {
      element(el) {
        if (meta.robots && typeof el.remove === 'function') {
          el.remove();
        }
      },
    })
    .on('meta[name="application-name"]', {
      element(el) {
        el.setAttribute('content', SITE_NAME);
      },
    })
    .on('meta[property="og:site_name"]', {
      element(el) {
        el.setAttribute('content', SITE_NAME);
      },
    })
    .on('meta[property="og:title"]', {
      element(el) {
        el.setAttribute('content', meta.ogTitle);
      },
    })
    .on('meta[property="og:description"]', {
      element(el) {
        el.setAttribute('content', meta.description);
      },
    })
    .on('meta[property="og:image"]', {
      element(el) {
        el.setAttribute('content', meta.image);
      },
    })
    .on('meta[property="og:url"]', {
      element(el) {
        if (meta.omitCanonical) {
          if (typeof el.remove === 'function') el.remove();
          return;
        }
        el.setAttribute('content', meta.canonicalUrl);
      },
    })
    .on('meta[property="og:type"]', {
      element(el) {
        el.setAttribute('content', meta.ogType);
      },
    })
    .on('meta[name="twitter:card"]', {
      element(el) {
        el.setAttribute('content', 'summary_large_image');
      },
    })
    .on('meta[name="twitter:title"]', {
      element(el) {
        el.setAttribute('content', meta.ogTitle);
      },
    })
    .on('meta[name="twitter:description"]', {
      element(el) {
        el.setAttribute('content', meta.description);
      },
    })
    .on('meta[name="twitter:image"]', {
      element(el) {
        el.setAttribute('content', meta.image);
      },
    })
    .on('script[type="application/ld+json"]', {
      element(el) {
        if (meta.status === 404 || meta.robots?.includes('noindex')) {
          if (typeof el.remove === 'function') el.remove();
          return;
        }
        if (meta.jsonLd) {
          el.setAttribute('data-ssr-jsonld', 'true');
          el.setInnerContent(meta.jsonLd, { html: true });
        }
      },
    })
    .on('link[rel="alternate"][hreflang]', {
      element(el) {
        if (typeof el.remove === 'function') {
          el.remove();
        }
      },
    })
    .on('head', {
      element(el) {
        if (typeof el.append !== 'function') return;
        const headTags: string[] = [];
        if (meta.robots) {
          headTags.push(`<meta name="robots" content="${escapeXml(meta.robots)}" />`);
        }
        if (meta.ogLocale) {
          headTags.push(`<meta property="og:locale" content="${escapeXml(meta.ogLocale)}" />`);
        }
        if (Array.isArray(meta.ogLocaleAlternates)) {
          for (const altLocale of meta.ogLocaleAlternates) {
            headTags.push(`<meta property="og:locale:alternate" content="${escapeXml(altLocale)}" />`);
          }
        }
        if (Array.isArray(meta.alternates) && !meta.omitCanonical) {
          const seenHreflangs = new Set<string>();
          for (const alt of meta.alternates) {
            const hlKey = String(alt.hreflang || '').toLowerCase();
            if (!hlKey || seenHreflangs.has(hlKey)) continue;
            seenHreflangs.add(hlKey);
            headTags.push(
              `<link rel="alternate" hreflang="${escapeXml(alt.hreflang)}" href="${escapeXml(alt.href)}" data-managed-hreflang="true" />`
            );
          }
        }
        if (meta.breadcrumbJsonLd) {
          headTags.push(
            `<script type="application/ld+json" data-ssr-jsonld="true" data-seo-breadcrumb="true">${meta.breadcrumbJsonLd}</script>`
          );
        }
        if (meta.faqJsonLd) {
          headTags.push(
            `<script type="application/ld+json" data-ssr-jsonld="true" data-seo-faq="true">${meta.faqJsonLd}</script>`
          );
        }
        if (headTags.length > 0) {
          el.append(`\n  ${headTags.join('\n  ')}\n`, { html: true });
        }
      },
    })
    .on('body', {
      element(el) {
        if (meta.noscriptHtml && typeof el.prepend === 'function') {
          el.prepend(`\n  ${meta.noscriptHtml}\n`, { html: true });
        }
      },
    });

  const transformed = rewriter.transform(response);
  const headers = new Headers(transformed.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'text/html; charset=UTF-8');
  }
  const effectiveStatus = meta.status ?? transformed.status;
  const isNoIndexOrNotFound = effectiveStatus === 404 || Boolean(meta.robots?.includes('noindex'));
  headers.set(
    'Cache-Control',
    isNoIndexOrNotFound
      ? 'no-store'
      : 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400'
  );
  headers.set('X-AniDub-Seo', '1');
  return new Response(transformed.body, {
    status: effectiveStatus,
    statusText: effectiveStatus === 404 ? 'Not Found' : transformed.statusText,
    headers,
  });
}

export interface D1SeoDbLike {
  prepare: (sql: string) => {
    bind: (...values: unknown[]) => {
      first: <T = Record<string, unknown>>() => Promise<T | null>;
    };
  };
}

const SEO_META_MEMORY_CACHE_TTL_MS = 300_000; // 5 minutes
const seoMetaCacheByDb = new WeakMap<
  object,
  Map<string, { expiresAt: number; meta: SeoMetaPayload }>
>();

export function invalidateSeoMetaMemoryCache(db?: object | null): void {
  if (db && typeof db === 'object') {
    seoMetaCacheByDb.delete(db);
  }
}

/**
 * Fetches published anime metadata, live community ratings (`anime_user_ratings`),
 * and regional dub matrix rows (`anime_dub_matrix`) from Cloudflare D1 and rewrites
 * the SPA `index.html` response with dynamic Open Graph, Twitter Card, and SEO meta tags.
 */
export async function resolveAnimeSeoResponse(params: {
  request: Request;
  db?: D1SeoDbLike | null;
  kv?: {
    get?: {
      <T = unknown>(key: string, type: 'json'): Promise<T | null>;
      (key: string, type?: 'text'): Promise<string | null>;
    };
    put?: (key: string, value: string, options?: { expirationTtl?: number }) => Promise<void>;
  } | null;
  waitUntil?: (promise: Promise<unknown>) => void;
  idOrSlug: string;
  baseHtmlResponse: Response;
  RewriterCtor?: HTMLRewriterConstructorLike;
  publicSiteUrl?: string | null;
  sameAsUrls?: string[];
}): Promise<Response> {
  const { request, db, kv, waitUntil, idOrSlug, baseHtmlResponse, RewriterCtor, publicSiteUrl, sameAsUrls } = params;
  const contentType = baseHtmlResponse.headers.get('Content-Type') || '';
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
    return baseHtmlResponse;
  }

  let reqUrl: URL;
  try {
    reqUrl = new URL(request.url);
  } catch {
    reqUrl = new URL(SITE_ORIGIN);
  }

  const requestedLocale = normalizeTranslationLocale(
    reqUrl.searchParams.get('lang') || reqUrl.searchParams.get('locale')
  );

  const cleanLookup = idOrSlug ? decodeURIComponent(idOrSlug).trim() : '';
  const canonicalOrigin = resolveCanonicalOrigin(reqUrl.origin, publicSiteUrl);
  const seoCacheKey = `${canonicalOrigin}::${cleanLookup.toLowerCase()}::${requestedLocale || 'en'}`;

  if (db && typeof db === 'object' && cleanLookup) {
    const dbMap = seoMetaCacheByDb.get(db);
    const cached = dbMap?.get(seoCacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      try {
        return applySeoMetaWithHtmlRewriter(baseHtmlResponse, cached.meta, RewriterCtor);
      } catch {
        return baseHtmlResponse;
      }
    }
  }

  let kvSeoKey = '';
  if (kv && typeof kv.get === 'function' && cleanLookup) {
    try {
      const qverRaw = await kv.get('cache:catalog:qver', 'text');
      const qver = typeof qverRaw === 'string' && qverRaw.trim() ? qverRaw.trim() : '0';
      kvSeoKey = `cache:seo:v${qver}:anime:${requestedLocale || 'en'}:${canonicalOrigin}:${cleanLookup.toLowerCase()}`;
      const kvCachedMeta = await kv.get<SeoMetaPayload>(kvSeoKey, 'json');
      if (kvCachedMeta && typeof kvCachedMeta === 'object' && kvCachedMeta.title) {
        if (db && typeof db === 'object') {
          let dbMap = seoMetaCacheByDb.get(db);
          if (!dbMap) {
            dbMap = new Map();
            seoMetaCacheByDb.set(db, dbMap);
          }
          dbMap.set(seoCacheKey, {
            expiresAt: Date.now() + SEO_META_MEMORY_CACHE_TTL_MS,
            meta: kvCachedMeta,
          });
        }
        return applySeoMetaWithHtmlRewriter(baseHtmlResponse, kvCachedMeta, RewriterCtor);
      }
    } catch {
      // Fall through to D1 on KV read error
    }
  }

  let animeRow: Record<string, unknown> | null = null;
  let dbQueryFailed = false;
  if (db && cleanLookup) {
    try {
      const caps = await getAnimeModerationCapabilities(db as unknown as { prepare: (sql: string) => { all: <T = Record<string, unknown>>() => Promise<{ results?: T[] }> } });
      const liveClause = buildPublicLiveSqlClause(caps);
      const isNumericLookup = /^\d+$/.test(cleanLookup);
      const lookupVariants = isNumericLookup
        ? [{ where: 'id = ?', bind: Number(cleanLookup) }]
        : [
            { where: 'slug = ?', bind: cleanLookup },
            { where: 'LOWER(slug) = LOWER(?)', bind: cleanLookup },
          ];
      const columnSets = [
        'id, title, slug, synopsis, cover_image, banner_image, languages, platform, platforms_data, mixed_entries, year, rating, type, studio, genres, episodes_count, popularity',
        'id, title, slug, synopsis, cover_image, banner_image, languages, platform, platforms_data, year, rating, type, studio, genres, episodes_count, popularity',
        'id, title, slug, synopsis, cover_image, banner_image, languages, platform, year, rating, type, studio, genres, episodes_count, popularity',
        'id, title, slug, synopsis, cover_image, banner_image, languages, year, rating, type, studio, genres, episodes_count, popularity',
      ];
      let anySucceeded = false;
      for (const variant of lookupVariants) {
        if (animeRow) break;
        for (const cols of columnSets) {
          try {
            animeRow = await db
              .prepare(`SELECT ${cols} FROM anime WHERE ${variant.where} AND ${liveClause} LIMIT 1`)
              .bind(variant.bind)
              .first();
            anySucceeded = true;
            break;
          } catch {
            // Retry with leaner legacy column set
          }
        }
      }
      if (!anySucceeded) {
        dbQueryFailed = true;
      }
    } catch {
      animeRow = null;
      dbQueryFailed = true;
    }
  }

  if (animeRow && db && animeRow.id !== undefined && animeRow.id !== null) {
    const animeIdStr = String(animeRow.id);

    // 1. Live community rating from anime_user_ratings (uses anime_id index directly without CAST)
    try {
      const ratingRow = await db
        .prepare(
          'SELECT ROUND(AVG(rating), 1) AS average_rating, COUNT(*) AS rating_count FROM anime_user_ratings WHERE anime_id = ?'
        )
        .bind(animeIdStr)
        .first<{ average_rating?: number | null; rating_count?: number | null }>();
      const avg = Number(ratingRow?.average_rating);
      const cnt = Number(ratingRow?.rating_count);
      if (Number.isFinite(avg) && avg > 0 && avg <= 10 && Number.isFinite(cnt) && cnt > 0) {
        animeRow = {
          ...animeRow,
          user_average_rating: avg,
          user_rating_count: cnt,
        };
      }
    } catch {
      // anime_user_ratings table may not exist in older schemas; safely ignore
    }

    // 2. Verified regional dubs & OTT platforms from anime_dub_matrix
    try {
      const matrixRow = await db
        .prepare(
          'SELECT GROUP_CONCAT(DISTINCT language_code) AS matrix_langs, GROUP_CONCAT(DISTINCT platform_name) AS matrix_platforms FROM anime_dub_matrix WHERE anime_id = ?'
        )
        .bind(animeRow.id)
        .first<{ matrix_langs?: string | null; matrix_platforms?: string | null }>();
      if (matrixRow) {
        const mergedRow: Record<string, unknown> = { ...animeRow };
        if (typeof matrixRow.matrix_langs === 'string' && matrixRow.matrix_langs.trim()) {
          const mappedLangs = matrixRow.matrix_langs
            .split(',')
            .map((code) => DUB_MATRIX_CODE_TO_LANGUAGE[code.trim().toLowerCase()] || code.trim())
            .filter(Boolean);
          const existingLangs = String(animeRow.languages || '').trim();
          mergedRow.languages = existingLangs
            ? `${existingLangs}, ${mappedLangs.join(', ')}`
            : mappedLangs.join(', ');
        }
        if (typeof matrixRow.matrix_platforms === 'string' && matrixRow.matrix_platforms.trim()) {
          mergedRow.matrix_platforms = matrixRow.matrix_platforms;
        }
        animeRow = mergedRow;
      }
    } catch {
      // anime_dub_matrix table may not exist in older schemas; safely ignore
    }
  }

  let publishedTranslation: Partial<AnimeTranslationRecord> | null = null;
  if (animeRow && db && requestedLocale && requestedLocale !== 'en') {
    try {
      publishedTranslation = await db
        .prepare(
          "SELECT locale, localized_title, synopsis, description, translation_status FROM anime_translations WHERE anime_id = ? AND locale = ? AND translation_status = 'published' LIMIT 1"
        )
        .bind(String(animeRow.id), requestedLocale)
        .first<Partial<AnimeTranslationRecord>>();
    } catch {
      // Gracefully fall back to English when anime_translations is not yet migrated
      publishedTranslation = null;
    }
  }

  try {
    const origin = reqUrl.origin;
    const meta = animeRow
      ? buildAnimeSeoMeta(animeRow, origin, idOrSlug, {
          locale: requestedLocale,
          translation: publishedTranslation,
          publicSiteUrl,
          sameAsUrls,
        })
      : db && !dbQueryFailed
        ? buildNotFoundSeoMeta(origin, reqUrl.pathname, publicSiteUrl)
        : buildDefaultSeoMeta(origin, requestedLocale, reqUrl.pathname, publicSiteUrl, sameAsUrls);

    if (animeRow && db && typeof db === 'object' && cleanLookup) {
      let dbMap = seoMetaCacheByDb.get(db);
      if (!dbMap) {
        dbMap = new Map();
        seoMetaCacheByDb.set(db, dbMap);
      }
      dbMap.set(seoCacheKey, {
        expiresAt: Date.now() + SEO_META_MEMORY_CACHE_TTL_MS,
        meta,
      });
    }

    if (animeRow && kv && typeof kv.put === 'function' && kvSeoKey) {
      const putPromise = Promise.resolve()
        .then(() => kv.put!(kvSeoKey, JSON.stringify(meta), { expirationTtl: 21600 }))
        .catch(() => {
          // Ignore KV write failures
        });
      if (typeof waitUntil === 'function') {
        try {
          waitUntil(putPromise);
        } catch {
          await putPromise;
        }
      } else {
        await putPromise;
      }
    }

    return applySeoMetaWithHtmlRewriter(baseHtmlResponse, meta, RewriterCtor);
  } catch {
    return baseHtmlResponse;
  }
}

/**
 * Rewrites the SPA `index.html` response with language landing page SEO tags.
 */
export function resolveLanguageSeoResponse(params: {
  request: Request;
  languageSlug: string;
  baseHtmlResponse: Response;
  RewriterCtor?: HTMLRewriterConstructorLike;
}): Response {
  const { request, languageSlug, baseHtmlResponse, RewriterCtor } = params;
  const contentType = baseHtmlResponse.headers.get('Content-Type') || '';
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
    return baseHtmlResponse;
  }

  const parsed = parseLanguageFromPath(`/dubbed-anime/${languageSlug}`);
  const origin = new URL(request.url).origin;
  const meta = parsed
    ? buildLanguageSeoMeta(parsed.language, origin)
    : buildDefaultSeoMeta(origin);

  return applySeoMetaWithHtmlRewriter(baseHtmlResponse, meta, RewriterCtor);
}

/**
 * Client-side DOM head synchronization helper for SPA route transitions.
 */
export function updateDocumentSeoMeta(meta: SeoMetaPayload): void {
  if (typeof document === 'undefined') return;
  const activeUiLang = document.documentElement.getAttribute('data-ui-lang');
  document.documentElement.lang = activeUiLang || meta.htmlLang || 'en';
  document.title = meta.title;

  const setMeta = (selector: string, attr: string, value: string) => {
    const el = document.querySelector(selector);
    if (el) {
      el.setAttribute(attr, value);
    }
  };

  setMeta('meta[name="description"]', 'content', meta.description);
  setMeta('meta[property="og:site_name"]', 'content', SITE_NAME);
  setMeta('meta[name="application-name"]', 'content', SITE_NAME);
  setMeta('meta[property="og:title"]', 'content', meta.ogTitle);
  setMeta('meta[property="og:description"]', 'content', meta.description);
  setMeta('meta[property="og:image"]', 'content', meta.image);
  setMeta('meta[property="og:url"]', 'content', meta.canonicalUrl);
  setMeta('meta[property="og:type"]', 'content', meta.ogType);
  setMeta('meta[name="twitter:title"]', 'content', meta.ogTitle);
  setMeta('meta[name="twitter:description"]', 'content', meta.description);
  setMeta('meta[name="twitter:image"]', 'content', meta.image);
  const canonicalEl = document.head.querySelector('link[rel="canonical"]');
  if (meta.omitCanonical) {
    canonicalEl?.remove();
  } else if (canonicalEl) {
    canonicalEl.setAttribute('href', meta.canonicalUrl);
  } else {
    const createdCanonical = document.createElement('link');
    createdCanonical.setAttribute('rel', 'canonical');
    createdCanonical.setAttribute('href', meta.canonicalUrl);
    document.head.appendChild(createdCanonical);
  }

  const robotsEl = document.head.querySelector('meta[name="robots"]');
  if (meta.robots) {
    if (robotsEl) {
      robotsEl.setAttribute('content', meta.robots);
    } else {
      const createdRobots = document.createElement('meta');
      createdRobots.setAttribute('name', 'robots');
      createdRobots.setAttribute('content', meta.robots);
      document.head.appendChild(createdRobots);
    }
  } else if (robotsEl) {
    robotsEl.remove();
  }

  // Sync og:locale
  const effectiveLocale =
    (activeUiLang && SEO_HREFLANG_LOCALES[activeUiLang]?.ogLocale) || meta.ogLocale || 'en_IN';
  let ogLocaleEl = document.head.querySelector('meta[property="og:locale"]');
  if (!ogLocaleEl) {
    ogLocaleEl = document.createElement('meta');
    ogLocaleEl.setAttribute('property', 'og:locale');
    document.head.appendChild(ogLocaleEl);
  }
  ogLocaleEl.setAttribute('content', effectiveLocale);

  // Remove ALL existing hreflang alternate links so strictly one clean set remains
  document.head
    .querySelectorAll('link[rel="alternate"][hreflang]')
    .forEach((node) => node.remove());
  if (!meta.omitCanonical) {
    const alternates = meta.alternates || buildHreflangAlternates(meta.canonicalUrl);
    const seenHreflangs = new Set<string>();
    for (const alt of alternates) {
      const hlKey = String(alt.hreflang || '').toLowerCase();
      if (!hlKey || seenHreflangs.has(hlKey)) continue;
      seenHreflangs.add(hlKey);
      const linkEl = document.createElement('link');
      linkEl.setAttribute('rel', 'alternate');
      linkEl.setAttribute('hreflang', alt.hreflang);
      linkEl.setAttribute('href', alt.href);
      linkEl.setAttribute('data-managed-hreflang', 'true');
      document.head.appendChild(linkEl);
    }
  }

  // Deduplicate and update JSON-LD scripts in-place so each slot has at most 1 script (SSR + client never duplicate)
  const upsertHeadJsonLd = (
    selector: string,
    payload: string | undefined,
    extraAttrs: Record<string, string>
  ) => {
    const matches = Array.from(document.head.querySelectorAll(selector));
    if (!payload) {
      matches.forEach((node) => node.remove());
      return;
    }
    const target = matches[0] ?? document.createElement('script');
    matches.slice(1).forEach((dup) => dup.remove());
    target.setAttribute('type', 'application/ld+json');
    for (const [attr, val] of Object.entries(extraAttrs)) {
      target.setAttribute(attr, val);
    }
    target.textContent = payload;
    if (!matches[0]) {
      document.head.appendChild(target);
    }
  };

  // Remove any legacy inline JSON-LD scripts accidentally left in body
  document.body
    ?.querySelectorAll?.('script[type="application/ld+json"]')
    .forEach((node) => node.remove());

  upsertHeadJsonLd(
    'script[type="application/ld+json"]:not([data-seo-breadcrumb="true"]):not([data-seo-faq="true"])',
    meta.jsonLd,
    { 'data-ssr-jsonld': 'true' }
  );
  upsertHeadJsonLd(
    'script[type="application/ld+json"][data-seo-breadcrumb="true"]',
    meta.breadcrumbJsonLd,
    { 'data-ssr-jsonld': 'true', 'data-seo-breadcrumb': 'true' }
  );
  upsertHeadJsonLd(
    'script[type="application/ld+json"][data-seo-faq="true"]',
    meta.faqJsonLd,
    { 'data-ssr-jsonld': 'true', 'data-seo-faq': 'true' }
  );
}

export interface SitemapAnimeRow {
  id?: number | string | null;
  slug?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}

export function escapeHtmlMeta(value: string): string {
  return escapeXml(String(value ?? ''));
}

export interface AnimeShareSheetPayloadInput {
  title: string;
  slugOrId?: string | number | null;
  slug?: string | null;
  id?: string | number | null;
  releaseYear?: number | null;
  dubLanguages?: string[];
  platforms?: string[];
  score?: number | null;
  scoreCount?: number | null;
  rating?: number | null;
  ratingCount?: number | null;
  origin?: string;
  officialWatchLinks?: Array<{ name: string; url?: string | null; isFree?: boolean }>;
}

export interface AnimeShareSheetPayload {
  shareUrl: string;
  captionText: string;
  formattedPostText: string;
  creatorDescriptionText: string;
  whatsappUrl: string;
  telegramUrl: string;
}

export function buildAnimeSharePayload(
  input: AnimeShareSheetPayloadInput
): AnimeShareSheetPayload {
  const cleanOrigin = (input.origin || SITE_ORIGIN).replace(/\/+$/, '');
  const cleanSlugOrId = String(input.slugOrId ?? input.slug ?? input.id ?? '').trim();
  const shareUrl = cleanSlugOrId
    ? `${cleanOrigin}/anime/${encodeURIComponent(cleanSlugOrId)}`
    : `${cleanOrigin}/`;

  const title = String(input.title || 'Anime').trim();
  const yearSuffix =
    input.releaseYear && Number.isFinite(input.releaseYear) && input.releaseYear > 1950
      ? ` (${input.releaseYear})`
      : '';
  const dubs =
    Array.isArray(input.dubLanguages) && input.dubLanguages.length > 0
      ? input.dubLanguages.filter(Boolean).join(', ')
      : 'Regional Indian Dubs';
  const platforms =
    Array.isArray(input.platforms) && input.platforms.length > 0
      ? input.platforms.filter(Boolean).join(', ')
      : 'Official Indian Platforms';
  const numericScore = Number(input.score ?? input.rating);
  const numericCount = Number(input.scoreCount ?? input.ratingCount ?? 0);
  const scorePart =
    Number.isFinite(numericScore) && numericScore > 0
      ? `${numericScore.toFixed(1)}/10${
          Number.isFinite(numericCount) && numericCount > 0 ? ` (${numericCount} ratings)` : ''
        }`
      : null;

  const captionLines = [
    `${title}${yearSuffix} — Indian Dub & OTT Streaming Guide`,
    `🎙️ Dubs: ${dubs}`,
    `📺 Watch on: ${platforms}`,
    ...(scorePart ? [`⭐ Rating: ★ ${scorePart}`] : []),
  ];
  const telegramCaption = captionLines.join('\n');
  const captionText = `${captionLines.join('\n')}\n🔗 ${shareUrl}`;

  const formattedPostLines = [
    `🎬 *${title}${yearSuffix}* — Where to Watch in India`,
    `🎙️ *Indian Dubs:* ${dubs}`,
    `📺 *Watch in India:* ${platforms}`,
    ...(scorePart ? [`⭐ *AniDub Score:* ${scorePart}`] : []),
    `🔗 ${shareUrl}`,
  ];
  const formattedPostText = formattedPostLines.join('\n');

  const officialLinkLines: string[] = [];
  if (Array.isArray(input.officialWatchLinks) && input.officialWatchLinks.length > 0) {
    const seenNames = new Set<string>();
    for (const entry of input.officialWatchLinks) {
      const name = String(entry?.name || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      const freeTag = entry?.isFree ? ' (FREE Official)' : '';
      const cleanUrl = typeof entry?.url === 'string' && /^https?:\/\//i.test(entry.url.trim())
        ? entry.url.trim()
        : '';
      officialLinkLines.push(cleanUrl ? `• ${name}${freeTag}: ${cleanUrl}` : `• ${name}${freeTag}`);
    }
  } else if (Array.isArray(input.platforms) && input.platforms.length > 0) {
    for (const p of input.platforms.filter(Boolean)) {
      officialLinkLines.push(`• ${p}`);
    }
  } else {
    officialLinkLines.push('• Check verified Indian OTT availability on AniDub India');
  }

  const creatorDescriptionLines = [
    `🎬 ${title}${yearSuffix} — Official Indian Dub Guide`,
    `━━━━━━━━━━━━━━━━━━`,
    `🎙️ Verified Indian Dubs: ${dubs}`,
    ...(scorePart ? [`⭐ Rating: ${scorePart}`] : []),
    ``,
    `📺 Official Watch Links (India):`,
    ...officialLinkLines,
    ``,
    `🌐 Full Episode Matrix & Dub Status:`,
    shareUrl,
    ``,
    `🙌 Credits: Verified on AniDub India (${cleanOrigin})`,
    `#AnimeInIndia #DubbedAnime #AniDubIndia`,
  ];
  const creatorDescriptionText = creatorDescriptionLines.join('\n');

  return {
    shareUrl,
    captionText,
    formattedPostText,
    creatorDescriptionText,
    whatsappUrl: `https://wa.me/?text=${encodeURIComponent(captionText)}`,
    telegramUrl: `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(telegramCaption)}`,
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatSitemapLastmod(rawDate: unknown): string | null {
  if (typeof rawDate !== 'string' || !rawDate.trim()) return null;
  const parsed = new Date(rawDate.trim());
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

const SITEMAP_CORE_ROUTES = [
  '/',
  '/explore',
  '/schedule',
  '/recommendations',
  '/tierlist',
  '/chat',
] as const;

const SITEMAP_FLAT_LANDING_PAGES = [
  '/tamil-dubbed-anime',
  '/hindi-dubbed-anime',
  '/telugu-dubbed-anime',
  '/malayalam-dubbed-anime',
  '/kannada-dubbed-anime',
  '/crunchyroll-dubbed-anime',
  '/sonyliv-dubbed-anime',
  '/netflix-dubbed-anime',
  '/prime-video-dubbed-anime',
  '/jiohotstar-dubbed-anime',
] as const;

const SITEMAP_UNIQUE_OTT_HUBS = [
  'anime-times',
  'muse-india',
  'sony-yay',
] as const;

const SITEMAP_FEATURED_OTT_LANG_HUBS = [
  '/ott/crunchyroll/tamil',
  '/ott/crunchyroll/hindi',
  '/ott/crunchyroll/telugu',
  '/ott/crunchyroll/malayalam',
  '/ott/jiohotstar/hindi',
  '/ott/jiohotstar/tamil',
  '/ott/jiohotstar/telugu',
  '/ott/netflix/hindi',
  '/ott/netflix/tamil',
  '/ott/prime-video/hindi',
  '/ott/prime-video/tamil',
  '/ott/anime-times/tamil',
  '/ott/anime-times/hindi',
  '/ott/muse-india/hindi',
  '/ott/muse-india/tamil',
  '/ott/sony-yay/tamil',
  '/ott/sony-yay/hindi',
  '/ott/sony-yay/telugu',
  '/ott/sony-yay/malayalam',
  '/ott/sony-yay/bengali',
] as const;

function collectSitemapEntries(
  animeRows: SitemapAnimeRow[],
  originInput?: string,
  configuredSiteUrl?: string | null
): Array<{ loc: string; lastmod: string }> {
  const origin = resolveOrigin(originInput, configuredSiteUrl);
  const defaultLastmod = new Date().toISOString().slice(0, 10);
  const seenUrls = new Set<string>();
  const entries: Array<{ loc: string; lastmod: string }> = [];

  const pushEntry = (loc: string, lastmod?: string | null) => {
    if (!loc || seenUrls.has(loc)) return;
    seenUrls.add(loc);
    entries.push({ loc, lastmod: lastmod || defaultLastmod });
  };

  for (const route of SITEMAP_CORE_ROUTES) {
    pushEntry(`${origin}${route}`, defaultLastmod);
  }
  for (const landingPath of SITEMAP_FLAT_LANDING_PAGES) {
    pushEntry(`${origin}${landingPath}`, defaultLastmod);
  }
  pushEntry(`${origin}/free-dubbed-anime-india`, defaultLastmod);
  pushEntry(`${origin}/free-dubbed-anime`, defaultLastmod);
  pushEntry(`${origin}/ott-comparison-india`, defaultLastmod);
  for (const completedSlug of [
    '/completed-hindi-dubbed-anime',
    '/completed-tamil-dubbed-anime',
    '/completed-telugu-dubbed-anime',
    '/completed-malayalam-dubbed-anime',
    '/completed-kannada-dubbed-anime',
    '/completed-bengali-dubbed-anime',
  ]) {
    pushEntry(`${origin}${completedSlug}`, defaultLastmod);
  }
  pushEntry(`${origin}/dubs/bengali`, defaultLastmod);
  for (const platformSlug of SITEMAP_UNIQUE_OTT_HUBS) {
    pushEntry(`${origin}/ott/${platformSlug}`, defaultLastmod);
  }
  for (const hubPath of SITEMAP_FEATURED_OTT_LANG_HUBS) {
    pushEntry(`${origin}${hubPath}`, defaultLastmod);
  }

  if (Array.isArray(animeRows)) {
    for (const row of animeRows) {
      if (!row) continue;
      const slugOrId = String(row.slug || row.id || '').trim();
      if (!slugOrId) continue;
      const loc = `${origin}/anime/${encodeURIComponent(slugOrId)}`;
      const lastmod = formatSitemapLastmod(row.updated_at || row.created_at) ?? defaultLastmod;
      pushEntry(loc, lastmod);
    }
  }

  return entries;
}

/**
 * Generates a minimal, strictly valid XML sitemap containing only core routes
 * with `<loc>` and `<lastmod>` (`YYYY-MM-DD`) entries.
 * Used as a guaranteed XML fallback when D1/KV are unavailable so crawlers never
 * receive plain-text or HTML error bodies on `/sitemap.xml`.
 */
export function buildMinimalSitemapXml(
  originInput?: string,
  configuredSiteUrl?: string | null
): string {
  const origin = resolveOrigin(originInput, configuredSiteUrl);
  const today = new Date().toISOString().slice(0, 10);

  const entries = SITEMAP_CORE_ROUTES.map((route) =>
    [
      '  <url>',
      `    <loc>${escapeXml(`${origin}${route}`)}</loc>`,
      `    <lastmod>${escapeXml(today)}</lastmod>`,
      '  </url>',
    ].join('\n')
  );

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n');
}

/**
 * Generates a minimal plain-text sitemap containing only core canonical URLs
 * separated by `\n` (used as a guaranteed fallback when D1 is unavailable).
 */
export function buildMinimalSitemapTxt(
  originInput?: string,
  configuredSiteUrl?: string | null
): string {
  const origin = resolveOrigin(originInput, configuredSiteUrl);
  return [...SITEMAP_CORE_ROUTES.map((route) => `${origin}${route}`), ''].join('\n');
}

/**
 * Generates a strict, parser-safe `<sitemapindex>` XML document pointing to
 * `<active_origin>/sitemap.xml` with today's ISO `<lastmod>` (`YYYY-MM-DD`).
 */
export function buildSitemapIndexXml(
  originInput?: string,
  configuredSiteUrl?: string | null
): string {
  const origin = resolveOrigin(originInput, configuredSiteUrl);
  const today = new Date().toISOString().slice(0, 10);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <sitemap>',
    `    <loc>${escapeXml(`${origin}/sitemap.xml`)}</loc>`,
    `    <lastmod>${escapeXml(today)}</lastmod>`,
    '  </sitemap>',
    '</sitemapindex>',
    '',
  ].join('\n');
}

/**
 * Generates a minimal, strictly valid XML sitemap containing only `<loc>` and
 * ISO `<lastmod>` (`YYYY-MM-DD`) entries inside standard
 * `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`.
 * Combines core static routes, canonical regional dubbed language/OTT landing
 * pages, and published D1 anime pages.
 */
export function buildDynamicSitemapXml(
  animeRows: SitemapAnimeRow[],
  originInput?: string,
  _publishedTranslationsByAnimeId?: Record<string, string[]> | Map<string, string[]>,
  configuredSiteUrl?: string | null
): string {
  const entries = collectSitemapEntries(animeRows, originInput, configuredSiteUrl);
  const urlEntries = entries.map(({ loc, lastmod }) =>
    [
      '  <url>',
      `    <loc>${escapeXml(loc)}</loc>`,
      `    <lastmod>${escapeXml(lastmod)}</lastmod>`,
      '  </url>',
    ].join('\n')
  );

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urlEntries,
    '</urlset>',
    '',
  ].join('\n');
}

/**
 * Generates a plain-text sitemap (one full canonical URL per line, `\n`-separated,
 * zero XML/HTML markup) covering all core routes, canonical language/OTT hubs,
 * and published D1 anime pages.
 */
export function buildDynamicSitemapTxt(
  animeRows: SitemapAnimeRow[],
  originInput?: string,
  configuredSiteUrl?: string | null
): string {
  const entries = collectSitemapEntries(animeRows, originInput, configuredSiteUrl);
  return [...entries.map((entry) => entry.loc), ''].join('\n');
}
