/**
 * ============================================================================
 * Language Extraction & Normalization Utilities for AniDub India
 * ============================================================================
 * Extracts unique dubbed languages from loaded anime records and formats them
 * into dynamic counts and bullet-separated display strings.
 */

export const LANGUAGE_NAME_MAP: Record<string, string> = {
  hin: 'Hindi',
  hi: 'Hindi',
  hindi: 'Hindi',
  tam: 'Tamil',
  ta: 'Tamil',
  tamil: 'Tamil',
  tel: 'Telugu',
  te: 'Telugu',
  telugu: 'Telugu',
  mal: 'Malayalam',
  ma: 'Malayalam',
  ml: 'Malayalam',
  malayalam: 'Malayalam',
  kan: 'Kannada',
  ka: 'Kannada',
  kn: 'Kannada',
  kannada: 'Kannada',
  eng: 'English',
  en: 'English',
  english: 'English',
  ben: 'Bengali',
  bn: 'Bengali',
  be: 'Bengali',
  bengali: 'Bengali',
  mar: 'Marathi',
  mr: 'Marathi',
  marathi: 'Marathi',
  guj: 'Gujarati',
  gu: 'Gujarati',
  gujarati: 'Gujarati',
  pan: 'Punjabi',
  pa: 'Punjabi',
  punjabi: 'Punjabi',
  jap: 'Japanese',
  ja: 'Japanese',
  jpn: 'Japanese',
  japanese: 'Japanese'
};

/**
 * Non-regional languages excluded from the Indian regional dub stats.
 * AniDub India is dedicated to Indian regional dub tracking.
 */
export const EXCLUDED_LANGUAGES = new Set([
  'japanese',
  'english',
  'romaji',
  'korean',
  'chinese',
  'japan',
  'jpn',
  'jap',
  'ja',
  'eng',
  'en',
  'kor',
  'ko',
  'chi',
  'zh'
]);

/**
 * Checks whether a language token or name is excluded from regional dub tracking.
 */
export function isExcludedLanguage(lang: string): boolean {
  if (!lang || typeof lang !== 'string') return true;
  const trimmed = lang.trim();
  if (['Japanese', 'English', 'Romaji', 'Korean', 'Chinese'].some(
    ex => ex.toLowerCase() === trimmed.toLowerCase()
  )) {
    return true;
  }
  const clean = trimmed.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '');
  return EXCLUDED_LANGUAGES.has(clean) || ['japanese', 'english', 'romaji', 'korean', 'chinese', 'korea', 'china', 'kor', 'chi', 'zh', 'ko', 'ja', 'jp', 'jpn', 'jap', 'en', 'eng'].includes(clean);
}

/**
 * Normalizes any language token (e.g., 'HIN', 'ta', 'telugu') to its clean proper name.
 */
export function normalizeLanguageName(rawLang: string): string {
  if (!rawLang || typeof rawLang !== 'string') return '';
  const clean = rawLang.trim().replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '');
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (LANGUAGE_NAME_MAP[lower]) {
    return LANGUAGE_NAME_MAP[lower];
  }
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/**
 * Returns true if a language token represents a non-Indian track
 * (e.g. Japanese, Japanese Sub, English, Korean, Chinese, Romaji).
 */
export function isNonIndianDubLanguage(lang: unknown): boolean {
  if (typeof lang !== 'string') return true;
  const trimmed = lang.trim();
  if (!trimmed) return true;
  if (isExcludedLanguage(trimmed)) return true;
  if (/\b(japanese|jpn|jap|english|korean|chinese|romaji)\b/i.test(trimmed)) {
    return true;
  }
  const normalized = normalizeLanguageName(trimmed);
  return !normalized || isExcludedLanguage(normalized);
}

/**
 * Filters a language list (or delimited string) to deduplicated Indian regional dub
 * languages only, always stripping "Japanese" and other non-Indian language pills.
 */
export function filterIndianDubLanguages(rawLanguages: unknown): string[] {
  const tokens: string[] = [];
  if (Array.isArray(rawLanguages)) {
    for (const item of rawLanguages) {
      if (item !== null && item !== undefined) {
        tokens.push(...String(item).split(/[,/|•+]+/));
      }
    }
  } else if (typeof rawLanguages === 'string') {
    tokens.push(...rawLanguages.split(/[,/|•+]+/));
  }

  const deduped = new Map<string, string>();
  for (const token of tokens) {
    const cleaned = token.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (!cleaned || isNonIndianDubLanguage(cleaned)) continue;
    const normalized = normalizeLanguageName(cleaned);
    if (!normalized || isNonIndianDubLanguage(normalized)) continue;
    const key = normalized.toLowerCase();
    if (!deduped.has(key)) {
      deduped.set(key, normalized);
    }
  }
  return Array.from(deduped.values());
}

/**
 * Extracts and deduplicates all unique Indian regional language names from an array of anime objects.
 * Filters out Japanese, English, Romaji, Korean, and Chinese so only Indian regional languages are counted and displayed.
 */
export function extractUniqueLanguagesFromAnimeList(animeList: any[] = []): string[] {
  if (!Array.isArray(animeList) || animeList.length === 0) {
    return [];
  }

  const rawLanguages: string[] = [];

  animeList.forEach((anime) => {
    if (!anime) return;
    const raw = anime.languages || anime.language || anime.dub || anime.dubbedLanguages;
    if (!raw) return;

    let tokens: string[] = [];
    if (Array.isArray(raw)) {
      tokens = raw.map(String);
    } else if (typeof raw === 'string') {
      tokens = raw.split(/[,/|•+]+/);
    }

    tokens.forEach((token) => {
      const trimmed = token.trim();
      if (!trimmed) return;
      if (['Japanese', 'English', 'Romaji', 'Korean', 'Chinese'].includes(trimmed)) return;
      if (isExcludedLanguage(trimmed)) return;
      const normalized = normalizeLanguageName(trimmed);
      if (normalized && !isExcludedLanguage(normalized)) {
        rawLanguages.push(normalized);
      }
    });
  });

  // Strictly enforce the filter in the calculation logic as specified by the user:
  const filteredLanguages = rawLanguages.filter(
    lang => lang && !['Japanese', 'English', 'Romaji', 'Korean', 'Chinese'].includes(lang.trim()) && !isExcludedLanguage(lang)
  );

  const uniqueSet = new Set<string>(filteredLanguages);

  // Priority sort for Indian regional dub order
  const priority = ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali', 'Marathi', 'Gujarati', 'Punjabi'];
  return Array.from(uniqueSet).sort((a, b) => {
    const pA = priority.indexOf(a);
    const pB = priority.indexOf(b);
    if (pA !== -1 && pB !== -1) return pA - pB;
    if (pA !== -1) return -1;
    if (pB !== -1) return 1;
    return a.localeCompare(b);
  });
}

/**
 * Formats an array of language names into a bullet-separated string (e.g., "Hindi • Tamil • Telugu").
 */
export function formatLanguagesBulletList(languages: string[]): string {
  if (!Array.isArray(languages) || languages.length === 0) {
    return 'None';
  }
  return languages.join(' • ');
}

/**
 * Computes all top catalog stats (total anime, total community votes, unique languages).
 */
export function calculateCatalogStats(animeList: any[] = []) {
  if (!Array.isArray(animeList) || animeList.length === 0) {
    return {
      totalAnime: 0,
      totalVotes: 0,
      totalLanguages: 0,
      languagesList: [],
      languagesString: 'None'
    };
  }

  const uniqueLanguages = extractUniqueLanguagesFromAnimeList(animeList);
  const totalVotes = animeList.reduce((acc, curr) => {
    const popularity = Number(curr.popularity) || 0;
    const upvotes = Number(curr.upvotes) || 0;
    // Strictly sum upvotes or popularity, explicitly excluding likes and likesCount
    const effectiveUpvotes = upvotes !== undefined && upvotes !== null && upvotes > 0 ? Number(upvotes) : popularity;
    return acc + Math.max(0, effectiveUpvotes);
  }, 0);

  return {
    totalAnime: animeList.length,
    totalVotes,
    totalLanguages: uniqueLanguages.length,
    languagesList: uniqueLanguages,
    languagesString: formatLanguagesBulletList(uniqueLanguages)
  };
}

export interface LanguageFilterItem {
  label: string;
  value: string;
  count: number;
}

/**
 * Computes the unique list of available regional languages directly from animeList data,
 * counts occurrences across the catalog, and returns an array sorted descending by count.
 * E.g., [{ label: 'All', value: 'All', count: 128 }, { label: 'Hindi', value: 'Hindi', count: 127 }, ...]
 */
export function computeDynamicLanguageFilters(animeList: any[] = []): LanguageFilterItem[] {
  if (!Array.isArray(animeList) || animeList.length === 0) {
    return [{ label: 'All', value: 'All', count: 0 }];
  }

  const counts: Record<string, number> = {};

  animeList.forEach((anime) => {
    if (!anime) return;
    const raw = anime.languages || anime.language || anime.dub || anime.dubbedLanguages;
    if (!raw) return;

    let tokens: string[] = [];
    if (Array.isArray(raw)) {
      tokens = raw.map(String);
    } else if (typeof raw === 'string') {
      tokens = raw.split(/[,/|•+]+/);
    }

    // Set of languages for this anime to avoid double counting if an anime has duplicate tags
    const seenForAnime = new Set<string>();

    tokens.forEach((token) => {
      const trimmed = token.trim();
      if (!trimmed) return;
      if (['Japanese', 'English', 'Romaji', 'Korean', 'Chinese'].includes(trimmed)) return;
      if (isExcludedLanguage(trimmed)) return;
      const normalized = normalizeLanguageName(trimmed);
      if (normalized && !isExcludedLanguage(normalized)) {
        seenForAnime.add(normalized);
      }
    });

    seenForAnime.forEach((lang) => {
      counts[lang] = (counts[lang] || 0) + 1;
    });
  });

  // Convert to array and sort descending by count (highest count first)
  const sortedLanguages = Object.entries(counts)
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1]; // primary: descending by count
      return a[0].localeCompare(b[0]); // secondary: alphabetical
    })
    .map(([lang, count]) => ({
      label: lang,
      value: lang,
      count
    }));

  return [
    { label: 'All', value: 'All', count: animeList.length },
    ...sortedLanguages
  ];
}

const COMPACT_LANG_CODE_MAP: Record<string, string> = {
  tamil: 'TAM',
  hindi: 'HIN',
  telugu: 'TEL',
  malayalam: 'MAL',
  kannada: 'KAN',
  bengali: 'BEN',
  marathi: 'MAR',
  gujarati: 'GUJ',
  punjabi: 'PAN',
};

/**
 * Extracts compact 3-letter Indian regional dub codes (e.g. ['TAM', 'HIN', 'TEL'])
 * while excluding non-regional tracks (Japanese, English, etc.).
 */
export function extractCompactLanguageCodes(rawLangs: unknown): string[] {
  if (!rawLangs) return [];
  const tokens: string[] = Array.isArray(rawLangs)
    ? rawLangs.map(String)
    : typeof rawLangs === 'string'
      ? rawLangs.split(/[,/|•+]+/)
      : [];

  const codes: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const trimmed = token.trim();
    if (!trimmed || isExcludedLanguage(trimmed)) continue;
    const normalized = normalizeLanguageName(trimmed);
    if (!normalized || isExcludedLanguage(normalized)) continue;
    const code = COMPACT_LANG_CODE_MAP[normalized.toLowerCase()] || normalized.slice(0, 3).toUpperCase();
    if (code && !seen.has(code)) {
      seen.add(code);
      codes.push(code);
    }
  }
  return codes;
}

export const PREFERRED_DUB_LANGUAGE_STORAGE_KEY = 'anidub_preferred_lang';

export const PREFERRED_DUB_LANGUAGE_OPTIONS = [
  { value: 'English', label: 'English (Default)', code: 'en' },
  { value: 'Tamil', label: 'Tamil', code: 'ta' },
  { value: 'Hindi', label: 'Hindi', code: 'hi' },
  { value: 'Telugu', label: 'Telugu', code: 'te' },
  { value: 'Malayalam', label: 'Malayalam', code: 'ml' },
  { value: 'Kannada', label: 'Kannada', code: 'kn' },
  { value: 'Bengali', label: 'Bengali', code: 'bn' },
] as const;

export type PreferredDubLanguage = (typeof PREFERRED_DUB_LANGUAGE_OPTIONS)[number]['value'];
export type PreferredDubLocaleCode = (typeof PREFERRED_DUB_LANGUAGE_OPTIONS)[number]['code'];

const PREFERRED_DUB_LOOKUP: Record<string, PreferredDubLanguage> = {
  en: 'English',
  eng: 'English',
  english: 'English',
  'english (default)': 'English',
  ta: 'Tamil',
  tam: 'Tamil',
  tamil: 'Tamil',
  hi: 'Hindi',
  hin: 'Hindi',
  hindi: 'Hindi',
  te: 'Telugu',
  tel: 'Telugu',
  telugu: 'Telugu',
  ml: 'Malayalam',
  mal: 'Malayalam',
  malayalam: 'Malayalam',
  kn: 'Kannada',
  kan: 'Kannada',
  kannada: 'Kannada',
  bn: 'Bengali',
  ben: 'Bengali',
  bengali: 'Bengali',
};

const PREFERRED_DUB_TO_CODE: Record<PreferredDubLanguage, PreferredDubLocaleCode> = {
  English: 'en',
  Tamil: 'ta',
  Hindi: 'hi',
  Telugu: 'te',
  Malayalam: 'ml',
  Kannada: 'kn',
  Bengali: 'bn',
};

/**
 * Normalizes any preferred dub language string or code to one of the 7 supported values,
 * defaulting to 'English' for new users, guests, or unrecognized inputs.
 */
export function normalizePreferredDubLanguage(rawValue: unknown): PreferredDubLanguage {
  if (typeof rawValue !== 'string') return 'English';
  const cleaned = rawValue.trim().toLowerCase();
  if (!cleaned || cleaned === 'all' || cleaned === 'default') return 'English';
  return PREFERRED_DUB_LOOKUP[cleaned] || 'English';
}

export function preferredDubLanguageToLocaleCode(rawValue: unknown): PreferredDubLocaleCode {
  const normalized = normalizePreferredDubLanguage(rawValue);
  return PREFERRED_DUB_TO_CODE[normalized] || 'en';
}

/**
 * Reads the user's saved "Preferred dub language" setting.
 * Defaults strictly to 'English' for all new users and guests who have not saved a preference yet,
 * while preserving existing users' previously saved regional selection.
 */
export function readPreferredDubLanguage(
  storage?: Pick<Storage, 'getItem'> | null
): PreferredDubLanguage {
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined' && window.localStorage
        ? window.localStorage
        : null;
  if (!targetStorage) return 'English';
  try {
    const primary = targetStorage.getItem(PREFERRED_DUB_LANGUAGE_STORAGE_KEY);
    if (primary && primary.trim()) {
      return normalizePreferredDubLanguage(primary);
    }
    const legacy = targetStorage.getItem('anidub_preferred_language');
    if (legacy && legacy.trim()) {
      return normalizePreferredDubLanguage(legacy);
    }
  } catch {
    // ignore storage access errors
  }
  return 'English';
}

export function writePreferredDubLanguage(
  language: unknown,
  storage?: Pick<Storage, 'setItem'> | null
): PreferredDubLanguage {
  const normalized = normalizePreferredDubLanguage(language);
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined' && window.localStorage
        ? window.localStorage
        : null;
  if (targetStorage) {
    try {
      targetStorage.setItem(PREFERRED_DUB_LANGUAGE_STORAGE_KEY, normalized);
    } catch {
      // ignore storage errors
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent('anidub:preferred-dub-language-changed', {
          detail: {
            language: normalized,
            code: preferredDubLanguageToLocaleCode(normalized),
          },
        })
      );
    } catch {
      // ignore event dispatch errors
    }
  }
  return normalized;
}


