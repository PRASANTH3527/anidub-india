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
  'AniDub India — Official Tamil, Telugu, Hindi, Malayalam & Kannada Anime Catalog';
export const DEFAULT_SITE_DESCRIPTION =
  'Explore 380+ officially licensed anime with Tamil, Telugu, Hindi, Malayalam, and Kannada audio across Crunchyroll, Netflix, Prime Video, Sony LIV, JioHotstar, and Muse India on AniDub India.';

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
}

export interface HTMLRewriterElementLike {
  setInnerContent: (content: string, options?: { html?: boolean }) => unknown;
  setAttribute: (name: string, value: string) => unknown;
  append?: (content: string, options?: { html?: boolean }) => unknown;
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
  _rawOrigin?: string,
  configuredSiteUrl?: string | null
): string {
  if (typeof configuredSiteUrl === 'string' && configuredSiteUrl.trim()) {
    try {
      const parsed = new URL(configuredSiteUrl.trim());
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Fall back to default canonical origin when PUBLIC_SITE_URL is malformed
    }
  }
  return SITE_ORIGIN;
}

function resolveOrigin(rawOrigin?: string, configuredSiteUrl?: string | null): string {
  return resolveCanonicalOrigin(rawOrigin, configuredSiteUrl);
}

function resolveAbsoluteImageUrl(rawImage: unknown, origin: string): string {
  if (typeof rawImage !== 'string') return DEFAULT_OG_IMAGE;
  const trimmed = rawImage.trim();
  if (!trimmed) return DEFAULT_OG_IMAGE;
  if (trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('http://')) {
    return `https://${trimmed.slice('http://'.length)}`;
  }
  if (trimmed.startsWith('/')) {
    return `${origin}${trimmed}`;
  }
  return DEFAULT_OG_IMAGE;
}

function truncateDescription(text: string, maxLen = 158): string {
  const cleaned = text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 3).trimEnd()}...`;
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
  configuredSiteUrl?: string | null
): string {
  const origin = resolveOrigin(originInput, configuredSiteUrl);
  const rootUrl = `${origin}/`;
  const description = descriptionInput || DEFAULT_SITE_DESCRIPTION;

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
        logo: `${origin}/logo.png`,
      },
    ],
  });
}

export function buildDefaultSeoMeta(
  originInput?: string,
  uiLocale?: string | null,
  pathnameInput = '/',
  configuredSiteUrl?: string | null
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
    jsonLd: buildDefaultSiteJsonLd(origin, description, configuredSiteUrl),
  };
}

export function buildRouteSeoMeta(
  pathname: string,
  originInput?: string,
  uiLocale?: string | null,
  configuredSiteUrl?: string | null
): SeoMetaPayload {
  const origin = resolveOrigin(originInput, configuredSiteUrl);
  const cleanPath = (pathname || '/').split(/[?#]/)[0].replace(/\/+$/, '') || '/';

  if (cleanPath === '/explore') {
    const canonicalUrl = `${origin}/explore`;
    const title = 'Explore Official Indian-Language Anime Catalog | AniDub India';
    const description =
      'Explore and filter 380+ officially licensed anime with Tamil, Telugu, Hindi, Malayalam, Kannada, and Bengali audio across Indian OTT platforms on AniDub India.';
    return {
      ...buildDefaultSeoMeta(origin, uiLocale, '/explore', configuredSiteUrl),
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
      ...buildDefaultSeoMeta(origin, uiLocale, '/schedule', configuredSiteUrl),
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

  return buildDefaultSeoMeta(origin, uiLocale, cleanPath, configuredSiteUrl);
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
    ? truncateDescription(`${localizedSummary} (${langsFormatted} Dub)`, 160)
    : truncateDescription(standardDescription, 160);

  const image = resolveAbsoluteImageUrl(
    anime.cover_image ?? anime.poster_url ?? anime.poster ?? anime.banner_image,
    origin
  );

  const ogType: SeoMetaPayload['ogType'] = 'video.tv_show';

  const fullTitle = `${title} (${topLangsFormatted} Dub) — Where to Watch in India | AniDub India`;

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
    image: DEFAULT_OG_IMAGE,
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
              await handlers.element({
                setInnerContent(content) {
                  inner = content;
                },
                setAttribute() {},
              });
              if (inner !== null) {
                html = html.replace(
                  /<script\s+type=["']application\/ld\+json["']>[\s\S]*?<\/script>/i,
                  `<script type="application/ld+json">${inner}</script>`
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
            } else {
              const attrMatch = selector.match(/^(meta|link)\[([a-zA-Z0-9_-]+)="([^"]+)"\]$/);
              if (attrMatch) {
                const [, tagName, matchAttr, matchVal] = attrMatch;
                const updates: Record<string, string> = {};
                await handlers.element({
                  setInnerContent() {},
                  setAttribute(name, val) {
                    updates[name] = val;
                  },
                });
                const tagRe = new RegExp(
                  `<${tagName}\\b[^>]*\\b${matchAttr}=["']${matchVal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>`,
                  'i'
                );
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
        el.setAttribute('href', meta.canonicalUrl);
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
        if (meta.jsonLd) {
          el.setInnerContent(meta.jsonLd, { html: true });
        }
      },
    })
    .on('head', {
      element(el) {
        if (typeof el.append !== 'function') return;
        const headTags: string[] = [];
        if (meta.ogLocale) {
          headTags.push(`<meta property="og:locale" content="${escapeXml(meta.ogLocale)}" />`);
        }
        if (Array.isArray(meta.ogLocaleAlternates)) {
          for (const altLocale of meta.ogLocaleAlternates) {
            headTags.push(`<meta property="og:locale:alternate" content="${escapeXml(altLocale)}" />`);
          }
        }
        if (Array.isArray(meta.alternates)) {
          for (const alt of meta.alternates) {
            headTags.push(
              `<link rel="alternate" hreflang="${escapeXml(alt.hreflang)}" href="${escapeXml(alt.href)}" />`
            );
          }
        }
        if (meta.breadcrumbJsonLd) {
          headTags.push(
            `<script type="application/ld+json" data-seo-breadcrumb="true">${meta.breadcrumbJsonLd}</script>`
          );
        }
        if (headTags.length > 0) {
          el.append(`\n  ${headTags.join('\n  ')}\n`, { html: true });
        }
      },
    });

  const transformed = rewriter.transform(response);
  const headers = new Headers(transformed.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'text/html; charset=UTF-8');
  }
  headers.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
  headers.set('X-AniDub-Seo', '1');
  return new Response(transformed.body, {
    status: transformed.status,
    statusText: transformed.statusText,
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
  idOrSlug: string;
  baseHtmlResponse: Response;
  RewriterCtor?: HTMLRewriterConstructorLike;
  publicSiteUrl?: string | null;
}): Promise<Response> {
  const { request, db, idOrSlug, baseHtmlResponse, RewriterCtor, publicSiteUrl } = params;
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

  let animeRow: Record<string, unknown> | null = null;
  if (db && cleanLookup) {
    try {
      const caps = await getAnimeModerationCapabilities(db as unknown as { prepare: (sql: string) => { all: <T = Record<string, unknown>>() => Promise<{ results?: T[] }> } });
      const liveClause = buildPublicLiveSqlClause(caps);
      try {
        animeRow = await db
          .prepare(
            `SELECT id, title, slug, synopsis, cover_image, banner_image, languages, platform, platforms_data, year, rating, type, studio, genres, episodes_count, popularity FROM anime WHERE (id = ? OR slug = ? OR LOWER(slug) = LOWER(?)) AND ${liveClause} LIMIT 1`
          )
          .bind(cleanLookup, cleanLookup, cleanLookup)
          .first();
      } catch {
        try {
          animeRow = await db
            .prepare(
              `SELECT id, title, slug, synopsis, cover_image, banner_image, languages, platform, year, rating, type, studio, genres, episodes_count, popularity FROM anime WHERE (id = ? OR slug = ? OR LOWER(slug) = LOWER(?)) AND ${liveClause} LIMIT 1`
            )
            .bind(cleanLookup, cleanLookup, cleanLookup)
            .first();
        } catch {
          animeRow = await db
            .prepare(
              `SELECT id, title, slug, synopsis, cover_image, banner_image, languages, year, rating, type, studio, genres, episodes_count, popularity FROM anime WHERE (id = ? OR slug = ? OR LOWER(slug) = LOWER(?)) AND ${liveClause} LIMIT 1`
            )
            .bind(cleanLookup, cleanLookup, cleanLookup)
            .first();
        }
      }
    } catch {
      animeRow = null;
    }
  }

  if (animeRow && db && animeRow.id !== undefined && animeRow.id !== null) {
    const animeIdStr = String(animeRow.id);

    // 1. Live community rating from anime_user_ratings (safe fallback to catalog rating)
    try {
      const ratingRow = await db
        .prepare(
          'SELECT ROUND(AVG(rating), 1) AS average_rating, COUNT(*) AS rating_count FROM anime_user_ratings WHERE CAST(anime_id AS TEXT) = ?'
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
        })
      : buildDefaultSeoMeta(origin, requestedLocale, reqUrl.pathname, publicSiteUrl);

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
  setMeta('link[rel="canonical"]', 'href', meta.canonicalUrl);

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

  // Sync managed hreflang alternate links cleanly without duplicating
  document.head
    .querySelectorAll('link[rel="alternate"][data-managed-hreflang="true"]')
    .forEach((node) => node.remove());
  const alternates = meta.alternates || buildHreflangAlternates(meta.canonicalUrl);
  for (const alt of alternates) {
    const linkEl = document.createElement('link');
    linkEl.setAttribute('rel', 'alternate');
    linkEl.setAttribute('hreflang', alt.hreflang);
    linkEl.setAttribute('href', alt.href);
    linkEl.setAttribute('data-managed-hreflang', 'true');
    document.head.appendChild(linkEl);
  }

  if (meta.jsonLd) {
    const ldEl = document.head.querySelector('script[type="application/ld+json"]');
    if (ldEl) {
      ldEl.textContent = meta.jsonLd;
    }
  }

  document.head
    .querySelectorAll('script[type="application/ld+json"][data-seo-breadcrumb="true"]')
    .forEach((node) => node.remove());
  if (meta.breadcrumbJsonLd) {
    const breadcrumbScript = document.createElement('script');
    breadcrumbScript.setAttribute('type', 'application/ld+json');
    breadcrumbScript.setAttribute('data-seo-breadcrumb', 'true');
    breadcrumbScript.textContent = meta.breadcrumbJsonLd;
    document.head.appendChild(breadcrumbScript);
  }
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
}

export interface AnimeShareSheetPayload {
  shareUrl: string;
  captionText: string;
  formattedPostText: string;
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

  return {
    shareUrl,
    captionText,
    formattedPostText,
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

/**
 * Generates a valid multilingual XML sitemap combining static directory routes,
 * regional dubbed language landing pages, published D1 anime pages, and
 * xhtml:link hreflang alternates for localized pages.
 */
export function buildDynamicSitemapXml(
  animeRows: SitemapAnimeRow[],
  originInput?: string,
  publishedTranslationsByAnimeId?: Record<string, string[]> | Map<string, string[]>,
  configuredSiteUrl?: string | null
): string {
  const origin = resolveOrigin(originInput, configuredSiteUrl);
  const seenUrls = new Set<string>();
  const urlEntries: string[] = [];

  const getLocalesForAnime = (animeId: string): string[] => {
    if (!publishedTranslationsByAnimeId || !animeId) return [];
    if (publishedTranslationsByAnimeId instanceof Map) {
      return publishedTranslationsByAnimeId.get(animeId) || [];
    }
    return publishedTranslationsByAnimeId[animeId] || [];
  };

  const pushEntry = (
    loc: string,
    changefreq: 'daily' | 'weekly' | 'monthly',
    priority: string,
    lastmod?: string | null,
    alternates?: SeoHreflangAlternate[]
  ) => {
    if (!loc || seenUrls.has(loc)) return;
    seenUrls.add(loc);
    const altLines = Array.isArray(alternates)
      ? alternates.map(
          (alt) =>
            `    <xhtml:link rel="alternate" hreflang="${escapeXml(alt.hreflang)}" href="${escapeXml(alt.href)}" />`
        )
      : [];
    const lines = [
      '  <url>',
      `    <loc>${escapeXml(loc)}</loc>`,
      ...(lastmod ? [`    <lastmod>${escapeXml(lastmod)}</lastmod>`] : []),
      `    <changefreq>${changefreq}</changefreq>`,
      `    <priority>${priority}</priority>`,
      ...altLines,
      '  </url>',
    ];
    urlEntries.push(lines.join('\n'));
  };

  // Core static pages (homepage includes all 7 UI language hreflang alternates)
  pushEntry(`${origin}/`, 'daily', '1.0', null, buildHreflangAlternates(`${origin}/`));
  pushEntry(`${origin}/explore`, 'daily', '0.9');
  pushEntry(`${origin}/schedule`, 'daily', '0.8');
  pushEntry(`${origin}/recommendations`, 'weekly', '0.8');
  pushEntry(`${origin}/tierlist`, 'weekly', '0.7');
  pushEntry(`${origin}/chat`, 'daily', '0.6');

  // Dedicated SEO Hub Pages (Free Dubs, Language Hubs, and OTT + Language Hubs)
  pushEntry(`${origin}/free-dubbed-anime`, 'daily', '0.9');

  const seoHubLanguages = ['tamil', 'hindi', 'telugu', 'malayalam', 'bengali', 'kannada'] as const;
  for (const langSlug of seoHubLanguages) {
    pushEntry(
      `${origin}/dubs/${langSlug}`,
      ['tamil', 'hindi', 'telugu'].includes(langSlug) ? 'daily' : 'weekly',
      ['tamil', 'hindi', 'telugu'].includes(langSlug) ? '0.9' : '0.8'
    );
  }

  const seoHubPlatforms = [
    'crunchyroll',
    'jiohotstar',
    'netflix',
    'prime-video',
    'anime-times',
    'muse-india',
    'sony-yay',
  ] as const;
  for (const platformSlug of seoHubPlatforms) {
    pushEntry(`${origin}/ott/${platformSlug}`, 'daily', '0.8');
  }

  const featuredOttLangHubs = [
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
  for (const hubPath of featuredOttLangHubs) {
    pushEntry(`${origin}${hubPath}`, 'daily', '0.8');
  }

  // Regional Indian language SEO landing pages
  for (const lang of FEATURED_SEO_LANGUAGES) {
    const slug = getLanguageSlug(lang);
    const isPrimary = (PRIMARY_SEO_LANGUAGES as readonly string[]).includes(lang);
    pushEntry(
      `${origin}/dubbed-anime/${slug}`,
      isPrimary ? 'daily' : 'weekly',
      isPrimary && ['Hindi', 'Tamil', 'Telugu'].includes(lang) ? '0.9' : '0.8'
    );
  }

  // Dynamic published anime pages from D1 (with xhtml:link alternates for published translations)
  if (Array.isArray(animeRows)) {
    for (const row of animeRows) {
      if (!row) continue;
      const slugOrId = String(row.slug || row.id || '').trim();
      if (!slugOrId) continue;
      const loc = `${origin}/anime/${encodeURIComponent(slugOrId)}`;
      const lastmod = formatSitemapLastmod(row.updated_at || row.created_at);
      const animeIdStr = row.id !== undefined && row.id !== null ? String(row.id) : '';
      const publishedLocales = getLocalesForAnime(animeIdStr);
      const alternates =
        publishedLocales.length > 0 ? buildHreflangAlternates(loc, publishedLocales) : undefined;
      pushEntry(loc, 'weekly', '0.8', lastmod, alternates);
    }
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urlEntries,
    '</urlset>',
    '',
  ].join('\n');
}
