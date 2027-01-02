/**
 * Pure client-side engine for the Desktop Global Command Palette (Cmd/Ctrl + K and /).
 * Runs strictly over the already-cached catalog payload — zero D1 or KV queries.
 */

export type CommandItemCategory = 'anime' | 'language-hub' | 'ott-filter' | 'navigate';

export interface CommandPaletteItem {
  id: string;
  category: CommandItemCategory;
  title: string;
  subtitle: string;
  keywords: string[];
  badge?: string;
  routePath?: string;
  navTab?: string;
  languageName?: string;
  ottFilter?: {
    platform?: string;
    freeLegal?: boolean;
  };
  anime?: Record<string, any>;
}

export const COMMAND_PALETTE_LANGUAGE_HUBS: readonly CommandPaletteItem[] = [
  {
    id: 'hub-hindi',
    category: 'language-hub',
    title: 'Hindi Dubbed Anime Hub',
    subtitle: 'All verified Hindi dubs in India',
    badge: 'HI',
    routePath: '/hindi-dubbed-anime',
    languageName: 'Hindi',
    keywords: ['hindi', 'hi', 'dub', 'hub', 'bollywood', 'india'],
  },
  {
    id: 'hub-tamil',
    category: 'language-hub',
    title: 'Tamil Dubbed Anime Hub',
    subtitle: 'All verified Tamil dubs in India',
    badge: 'TA',
    routePath: '/tamil-dubbed-anime',
    languageName: 'Tamil',
    keywords: ['tamil', 'ta', 'dub', 'hub', 'kollywood', 'chennai'],
  },
  {
    id: 'hub-telugu',
    category: 'language-hub',
    title: 'Telugu Dubbed Anime Hub',
    subtitle: 'All verified Telugu dubs in India',
    badge: 'TE',
    routePath: '/telugu-dubbed-anime',
    languageName: 'Telugu',
    keywords: ['telugu', 'te', 'dub', 'hub', 'tollywood', 'hyderabad'],
  },
  {
    id: 'hub-malayalam',
    category: 'language-hub',
    title: 'Malayalam Dubbed Anime Hub',
    subtitle: 'All verified Malayalam dubs in India',
    badge: 'ML',
    routePath: '/malayalam-dubbed-anime',
    languageName: 'Malayalam',
    keywords: ['malayalam', 'ml', 'dub', 'hub', 'kerala'],
  },
  {
    id: 'hub-kannada',
    category: 'language-hub',
    title: 'Kannada Dubbed Anime Hub',
    subtitle: 'All verified Kannada dubs in India',
    badge: 'KN',
    routePath: '/kannada-dubbed-anime',
    languageName: 'Kannada',
    keywords: ['kannada', 'kn', 'dub', 'hub', 'bengaluru', 'karnataka'],
  },
  {
    id: 'hub-bengali',
    category: 'language-hub',
    title: 'Bengali Dubbed Anime Hub',
    subtitle: 'All verified Bengali dubs in India',
    badge: 'BN',
    routePath: '/bengali-dubbed-anime',
    languageName: 'Bengali',
    keywords: ['bengali', 'bangla', 'bn', 'dub', 'hub', 'kolkata'],
  },
];

export const COMMAND_PALETTE_OTT_ITEMS: readonly CommandPaletteItem[] = [
  {
    id: 'ott-crunchyroll',
    category: 'ott-filter',
    title: 'Filter: Crunchyroll',
    subtitle: 'Show dubbed anime streaming on Crunchyroll India',
    badge: 'OTT',
    ottFilter: { platform: 'Crunchyroll' },
    keywords: ['crunchyroll', 'cr', 'ott', 'filter', 'toggle', 'subscription'],
  },
  {
    id: 'ott-muse-india',
    category: 'ott-filter',
    title: 'Filter: Muse India',
    subtitle: 'Show official free dubs on Muse India YouTube',
    badge: 'FREE',
    ottFilter: { platform: 'Muse India' },
    keywords: ['muse', 'muse india', 'youtube', 'free', 'ott', 'filter', 'toggle'],
  },
  {
    id: 'ott-free-official',
    category: 'ott-filter',
    title: 'Filter: Free Official Streaming',
    subtitle: 'Muse India, Ani-One India, MX Player, Sony YAY! & YouTube',
    badge: 'FREE',
    ottFilter: { freeLegal: true },
    keywords: ['free', 'official', 'legal', 'youtube', 'mx player', 'ani-one', 'filter', 'toggle'],
  },
  {
    id: 'ott-netflix',
    category: 'ott-filter',
    title: 'Filter: Netflix',
    subtitle: 'Show dubbed anime on Netflix India',
    badge: 'OTT',
    ottFilter: { platform: 'Netflix' },
    keywords: ['netflix', 'ott', 'filter', 'toggle', 'subscription'],
  },
  {
    id: 'ott-jiohotstar',
    category: 'ott-filter',
    title: 'Filter: JioHotstar',
    subtitle: 'Show dubbed anime on JioHotstar',
    badge: 'OTT',
    ottFilter: { platform: 'JioHotstar' },
    keywords: ['jiohotstar', 'hotstar', 'jio', 'ott', 'filter', 'toggle'],
  },
  {
    id: 'ott-prime-video',
    category: 'ott-filter',
    title: 'Filter: Prime Video',
    subtitle: 'Show dubbed anime on Amazon Prime Video India',
    badge: 'OTT',
    ottFilter: { platform: 'Prime Video' },
    keywords: ['prime', 'amazon prime', 'prime video', 'ott', 'filter', 'toggle'],
  },
  {
    id: 'ott-ani-one',
    category: 'ott-filter',
    title: 'Filter: Ani-One India',
    subtitle: 'Show official free dubs on Ani-One India',
    badge: 'FREE',
    ottFilter: { platform: 'Ani-One India' },
    keywords: ['ani-one', 'anione', 'youtube', 'free', 'ott', 'filter', 'toggle'],
  },
];

export const COMMAND_PALETTE_NAV_ITEMS: readonly CommandPaletteItem[] = [
  {
    id: 'nav-schedule',
    category: 'navigate',
    title: 'Weekly Release Schedule',
    subtitle: 'Live IST countdowns & dub drop calendar',
    badge: 'IST',
    routePath: '/schedule',
    navTab: 'schedule',
    keywords: ['schedule', 'calendar', 'airing', 'drops', 'ist', 'weekly', 'today'],
  },
  {
    id: 'nav-watchlist',
    category: 'navigate',
    title: 'My Watchlist & Tracker',
    subtitle: 'Saved anime, Watching & Completed progress',
    badge: 'LIST',
    routePath: '/watchlist',
    navTab: 'watchlist',
    keywords: ['watchlist', 'library', 'saved', 'tracker', 'watching', 'completed', 'bookmarks'],
  },
  {
    id: 'nav-ott-comparison',
    category: 'navigate',
    title: 'Indian OTT Comparison',
    subtitle: 'Compare Crunchyroll, Netflix, Prime & Free dub counts',
    badge: 'HUB',
    routePath: '/ott-comparison-india',
    keywords: ['ott', 'comparison', 'compare', 'price', 'best value', 'subscription', 'india'],
  },
  {
    id: 'nav-community',
    category: 'navigate',
    title: 'Community Hub & Dub Radar',
    subtitle: 'Latest verified dub announcements & fan feed',
    badge: 'CHAT',
    routePath: '/chat',
    navTab: 'community',
    keywords: ['chat', 'community', 'dub radar', 'radar', 'feed', 'announcements'],
  },
];

function scoreTextMatch(query: string, title: string, keywords: string[]): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const titleLower = title.toLowerCase();
  if (titleLower === q) return 100;
  if (titleLower.startsWith(q)) return 85;
  if (titleLower.includes(q)) return 65;

  for (const kw of keywords) {
    const k = kw.toLowerCase();
    if (k === q) return 75;
    if (k.startsWith(q)) return 55;
    if (k.includes(q)) return 35;
  }

  // Multi-word AND match across title + keywords
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    const haystack = `${titleLower} ${keywords.join(' ').toLowerCase()}`;
    if (tokens.every((t) => haystack.includes(t))) {
      return 50;
    }
  }
  return 0;
}

export function buildCommandPaletteResults(
  query: string,
  catalogList: readonly Record<string, any>[] | null | undefined,
  options?: { maxAnime?: number }
): CommandPaletteItem[] {
  const cleanQuery = String(query || '').trim();
  const maxAnime = options?.maxAnime ?? (cleanQuery ? 10 : 6);
  const catalog = Array.isArray(catalogList) ? catalogList : [];

  const dedupedAnime: Record<string, any>[] = [];
  const seenIds = new Set<string>();
  for (const raw of catalog) {
    if (!raw || typeof raw !== 'object') continue;
    const title = String(raw.title || '').trim();
    if (!title) continue;
    const id = String(raw.id ?? raw.slug ?? title);
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    dedupedAnime.push(raw);
  }

  if (!cleanQuery) {
    const topAnime = [...dedupedAnime]
      .sort((a, b) => (Number(b.popularity) || 0) - (Number(a.popularity) || 0) || (Number(b.rating) || 0) - (Number(a.rating) || 0))
      .slice(0, maxAnime)
      .map((a) => ({
        id: `anime-${a.id ?? a.slug}`,
        category: 'anime' as const,
        title: String(a.title),
        subtitle: [
          a.year || a.releaseYear ? String(a.year || a.releaseYear) : null,
          Array.isArray(a.languages) ? a.languages.slice(0, 3).join(' · ') : String(a.languages || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3).join(' · '),
        ]
          .filter(Boolean)
          .join(' • ') || 'Indian Dub Guide',
        badge: Number(a.rating) > 0 ? `★ ${Number(a.rating).toFixed(1)}` : undefined,
        keywords: [],
        anime: a,
      }));

    return [
      ...COMMAND_PALETTE_NAV_ITEMS.slice(0, 3),
      ...COMMAND_PALETTE_OTT_ITEMS.slice(0, 3),
      ...COMMAND_PALETTE_LANGUAGE_HUBS,
      ...topAnime,
    ];
  }

  const matchedAnime = dedupedAnime
    .map((a) => {
      const langText = Array.isArray(a.languages) ? a.languages.join(' ') : String(a.languages || '');
      const platText = Array.isArray(a.platform) ? a.platform.join(' ') : String(a.platform || '');
      const score = scoreTextMatch(cleanQuery, String(a.title || ''), [
        String(a.slug || ''),
        langText,
        platText,
        String(a.genres || ''),
      ]);
      return { anime: a, score, pop: Number(a.popularity) || 0 };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.pop - a.pop)
    .slice(0, maxAnime)
    .map(({ anime: a }) => {
      const langList = Array.isArray(a.languages)
        ? a.languages
        : String(a.languages || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
      return {
        id: `anime-${a.id ?? a.slug}`,
        category: 'anime' as const,
        title: String(a.title),
        subtitle: [
          a.year || a.releaseYear ? String(a.year || a.releaseYear) : null,
          langList.slice(0, 3).join(' · '),
          typeof a.platform === 'string' && a.platform ? a.platform.split(',')[0].trim() : null,
        ]
          .filter(Boolean)
          .join(' • ') || 'Indian Dub Guide',
        badge: Number(a.rating) > 0 ? `★ ${Number(a.rating).toFixed(1)}` : undefined,
        keywords: [],
        anime: a,
      };
    });

  const filterStatic = (items: readonly CommandPaletteItem[]) =>
    items
      .map((item) => ({ item, score: scoreTextMatch(cleanQuery, item.title, item.keywords) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.item);

  return [
    ...matchedAnime,
    ...filterStatic(COMMAND_PALETTE_LANGUAGE_HUBS),
    ...filterStatic(COMMAND_PALETTE_OTT_ITEMS),
    ...filterStatic(COMMAND_PALETTE_NAV_ITEMS),
  ];
}

export function shouldIgnoreCommandShortcut(
  event: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; repeat?: boolean },
  target?: { tagName?: string; isContentEditable?: boolean } | null
): 'toggle' | 'open' | null {
  if (event.repeat) return null;
  const keyLower = String(event.key || '').toLowerCase();

  if ((event.metaKey || event.ctrlKey) && !event.altKey && keyLower === 'k') {
    return 'toggle';
  }

  if (keyLower === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
    const tag = String(target?.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
      return null;
    }
    return 'open';
  }

  return null;
}

export function buildExploreFilterUrlForOtt(ottFilter: {
  platform?: string;
  freeLegal?: boolean;
}): string {
  const params = new URLSearchParams();
  if (ottFilter.freeLegal) {
    params.set('freeLegal', 'true');
  }
  if (ottFilter.platform) {
    params.set('platform', ottFilter.platform);
  }
  const qs = params.toString();
  return qs ? `/?${qs}` : '/';
}
