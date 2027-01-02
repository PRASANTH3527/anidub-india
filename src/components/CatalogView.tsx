import React, { useState, useEffect, useMemo, useCallback, useRef, Suspense, lazy } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  RefreshCw,
  Share2,
  Sparkles,
  Loader2,
  Mic,
  MicOff,
  Search,
  SlidersHorizontal,
  Star,
  CheckCircle2,
  Tv,
  WifiOff,
  X,
} from 'lucide-react';
import { AnimeCard } from './AnimeCard';
import { PlatformsPicker } from './PlatformsPicker';
import { Button } from './ui/Button';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { cloudflareApi, type CatalogMeta, type CatalogSummary } from '../services/cloudflareApi';
import { computeDynamicLanguageFilters } from '../utils/languages';
import {
  buildActiveFilterChips,
  EPISODE_LENGTH_OPTIONS,
  type EpisodeLengthBucket,
  type ActiveFilterChip,
} from '../utils/smartFilters';
import { SkeletonGrid } from './SkeletonGrid';
import { proxyUrl } from '../utils/imgbb';
import type { SupportedLanguage } from '../utils/i18n';
import {
  CANONICAL_OTT_FILTER_OPTIONS,
  calculateSubscriptionCoverage,
  isFreeLegalStreaming,
  isTvBroadcastOnly,
  matchesSelectedPlatforms,
  readSaveMyOttsPreference,
  writeSaveMyOttsPreference,
} from '../utils/ottHub';
import { computeBestValueOttRecommendation } from '../utils/ottOptimizer';
import { downloadCoverageStoryCardPng } from '../utils/storyCardGenerator';
import {
  addRecentSearch,
  buildShareableFilterQuery,
  clearRecentSearches,
  parseFiltersFromSearchParams,
  readPreferredLanguage,
  readRecentSearches,
  removeRecentSearch,
  writePreferredLanguage,
} from '../utils/searchFilterState';
import { ACCOUNT_CHANGED_EVENT } from '../utils/accountIsolation';
import { useToast } from './Toast';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '../context/LanguageContext';
import { formatLocaleNumber, normalizeRegionalSearchQuery } from '../i18n/languageRegistry';
import { rankAnimeSearchResults, type SearchableAnimeRecord } from '../utils/smartSearch';
import { recordSoftFilterAffinity, type ExploreActiveFilters } from '../utils/tasteEngine';
import { useVoiceSearch } from '../hooks/useVoiceSearch';
import { VoiceVisualizer } from './VoiceVisualizer';
import { MicPermissionBottomSheet } from './MicPermissionBottomSheet';
import {
  isPurelyUpcomingAnime,
  resolveExploreDisplayCounts,
  shouldExcludePurelyUpcomingForStatusFilter,
} from '../utils/animeStatus';

const RecentlyViewedRow = lazy(() => import('./RecentlyViewedRow').then(m => ({ default: m.RecentlyViewedRow })));
import { ContinueWatchingStrip } from './ContinueWatchingStrip';
import { StarterCollectionsStrip } from './StarterCollectionsStrip';
import {
  DEFAULT_STARTER_COLLECTIONS_CONFIG,
  filterCatalogByStarterCollection,
  resolveServerStarterCollectionCounts,
  type StarterCollectionId,
  type StarterCollectionsSummaryPayload,
} from '../utils/starterCollections';
import {
  WATCH_TOGETHER_LANGUAGES,
  filterCatalogByDiscoveryToggles,
} from '../utils/dubDiscoveryFilters';

export interface Anime {
  id: number;
  title: string;
  slug: string;
  synopsis: string;
  cover_image: string;
  banner_image: string;
  rating: number;
  episodes_count: number;
  status: string;
  season: string;
  year: number;
  releaseYear?: number;
  genres: string;
  popularity: number;
  likesCount?: number;
  user_rating_avg?: number;
  user_rating_count?: number;
  languages?: string;
  platform?: string;
  type?: string;
  streamUrl?: string;
}

export interface CatalogViewProps {
  catalogList?: any[];
  fullCatalogIndex?: any[];
  savedWatchlistItems?: any[];
  isAuthenticated?: boolean;
  onOpenLibrary?: (section?: 'watchlist' | 'personal') => void;
  isFullCatalogIndexLoading?: boolean;
  fullCatalogIndexError?: boolean;
  onSelectAnime: (anime: Anime) => void;
  searchQuery: string;
  setSearchQuery?: (query: string) => void;
  watchlist: number[];
  onToggleWatchlist: (animeId: number) => void;
  onToggleLike?: (animeId: number, liked: boolean, count: number) => void;
  onToggleUpvote?: (animeId: number, upvoted: boolean, count: number) => void;
  onOpenRoulette: (filters?: ExploreActiveFilters) => void;
  onOpenCollection: () => void;
  onOpenExplore?: () => void;
  onOpenRecommendations?: () => void;
  onOpenCompare?: () => void;
  userId?: string | null;
  mode?: 'home' | 'explore';
  feedView?: string;
  recentlyViewed?: any[];
  onClearRecentlyViewed?: () => void;
  onRemoveRecentlyViewedItem?: (id: number) => void;
  uiLanguage?: SupportedLanguage;
  mySubscriptions?: string[];
  mySubscriptionsEnabled?: boolean;
  onToggleSubscriptionPlatform?: (platformId: string) => void;
  onToggleMySubscriptionsEnabled?: (enabled: boolean) => void;
  onClearSubscriptions?: () => void;
  onInitialCatalogLoaded?: (items: Anime[]) => void;
  onRequestFullCatalogIndex?: () => void;
}

export const FALLBACK_SEED_ANIME: Anime[] = [];

export const CATALOG_BATCH_SIZE = 12;
export const CATALOG_BATCHES_PER_CYCLE = 4;
export const CATALOG_AUTO_LOAD_CYCLE_LIMIT = CATALOG_BATCH_SIZE * CATALOG_BATCHES_PER_CYCLE; // 48 anime per cycle

/**
 * Strictly deduplicates appended anime batches by unique Anime ID so duplicate cards never render.
 */
export function deduplicateAnimeById<T extends { id: number | string }>(
  existing: T[],
  incoming: T[]
): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];

  for (const item of existing) {
    if (!item || item.id === undefined || item.id === null) continue;
    const key = String(item.id).trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }

  for (const item of incoming) {
    if (!item || item.id === undefined || item.id === null) continue;
    const key = String(item.id).trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }

  return merged;
}

/**
 * Determines whether automatic infinite scroll should pause after completing a 48-anime (4-batch) cycle.
 */
export function shouldPauseAutoLoadCycle(
  batchesLoadedInCycle: number,
  totalLoadedItems: number,
  hasNextPage: boolean
): boolean {
  if (!hasNextPage) return false;
  if (batchesLoadedInCycle >= CATALOG_BATCHES_PER_CYCLE) return true;
  if (
    totalLoadedItems > 0 &&
    totalLoadedItems % CATALOG_AUTO_LOAD_CYCLE_LIMIT === 0 &&
    batchesLoadedInCycle > 0
  ) {
    return true;
  }
  return false;
}

interface ExploreCatalogCacheSnapshot {
  filterSignature: string;
  items: Anime[];
  meta: CatalogMeta;
  summary: CatalogSummary | null;
  batchesInCycle: number;
  isCyclePaused: boolean;
  scrollY: number;
}

let exploreCatalogMemoryCache: ExploreCatalogCacheSnapshot | null = null;
const EXPLORE_SCROLL_STORAGE_KEY = 'anidub_explore_scroll_y_v1';

export function invalidateExploreCatalogMemoryCache(): void {
  exploreCatalogMemoryCache = null;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('anidub:catalog-ratings-updated', () => {
    exploreCatalogMemoryCache = null;
  });
}

const GENRES = [
  'All Genres',
  'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Isekai',
  'Mystery', 'Romance', 'Sci-Fi', 'Shonen', 'Seinen', 'Shoujo', 'Josei',
  'Slice of Life', 'Sports', 'Supernatural', 'Thriller', 'Mecha', 'Psychological',
  'Music', 'Military', 'Historical', 'Martial Arts', 'Ecchi', 'Gourmet', 'Workplace',
  'School', 'Mythology', 'Parody',
];
const PLATFORMS: string[] = [...CANONICAL_OTT_FILTER_OPTIONS];
const TYPES = ['All Types', 'TV Series', 'Movie', 'OVA', 'Special'];
const STATUSES = ['All Status', 'Airing', 'Completed', 'Upcoming'];
export const SORTS = [
  { label: 'Default (A–Z / Community 10k+)', value: 'default' },
  { label: 'A to Z', value: 'title' },
  { label: 'Z to A', value: 'title_desc' },
  { label: 'Top Rated (IMDb)', value: 'rating' },
  { label: 'Community Rated', value: 'community' },
  { label: 'Recently Added', value: 'recently_added' },
  { label: 'Release Year (Newest)', value: 'newest' },
];

const FEATURED_PLATFORMS = [
  'All Platforms',
  'Crunchyroll',
  'Netflix',
  'JioHotstar',
  'Anime Times',
  'Muse India',
  'Prime Video',
];

export const NATIVE_LANGUAGE_SCRIPT: Record<string, string> = {
  tamil: 'தமிழ்',
  hindi: 'हिन्दी',
  telugu: 'తెలుగు',
  malayalam: 'മലയാളം',
  kannada: 'ಕನ್ನಡ',
  bengali: 'বাংলা',
  marathi: 'मराठी',
  gujarati: 'ગુજરાતી',
  punjabi: 'ਪੰਜਾਬੀ',
};

const CatalogViewComponent: React.FC<CatalogViewProps> = ({
  catalogList,
  fullCatalogIndex = [],
  savedWatchlistItems = [],
  isAuthenticated = false,
  onOpenLibrary,
  isFullCatalogIndexLoading = false,
  fullCatalogIndexError = false,
  onSelectAnime,
  searchQuery,
  setSearchQuery,
  watchlist,
  onToggleWatchlist,
  onToggleLike,
  onToggleUpvote,
  onOpenRoulette,
  onOpenRecommendations,
  onOpenCompare,
  userId = null,
  feedView = 'library',
  recentlyViewed = [],
  onClearRecentlyViewed,
  onRemoveRecentlyViewedItem,
  mySubscriptions = [],
  mySubscriptionsEnabled = false,
  onToggleSubscriptionPlatform,
  onToggleMySubscriptionsEnabled,
  onClearSubscriptions,
  onInitialCatalogLoaded,
  onRequestFullCatalogIndex,
}) => {
  const toast = useToast();
  const { t } = useTranslation(['explore', 'common']);
  const { language: uiLocale } = useLanguage();

  // Parse initial shareable URL query params once on mount
  const initialUrlFilters = useMemo(() => {
    if (typeof window === 'undefined') return {};
    return parseFiltersFromSearchParams(window.location.search);
  }, []);

  const [internalSearch, setInternalSearch] = useState(
    () => initialUrlFilters.search || searchQuery || ''
  );
  const isCompactMobileSearch = useMediaQuery('(max-width: 399px)');

  // Sync URL ?q= into parent searchQuery on initial load if present
  useEffect(() => {
    if (initialUrlFilters.search && setSearchQuery && !searchQuery) {
      setSearchQuery(initialUrlFilters.search);
    }
  }, [initialUrlFilters.search]);

  // Keep internalSearch in sync with prop
  useEffect(() => {
    setInternalSearch(searchQuery || '');
  }, [searchQuery]);

  const effectiveSearch = setSearchQuery ? searchQuery : internalSearch;

  const handleSearchChange = useCallback(
    (val: string) => {
      setInternalSearch(val);
      if (setSearchQuery) {
        setSearchQuery(val);
      }
    },
    [setSearchQuery]
  );

  const CATALOG_PAGE_SIZE = CATALOG_BATCH_SIZE;

  // Filter States (URL params take priority, then persisted saved language preference)
  const [selectedLanguage, setSelectedLanguageState] = useState<string>(() => {
    if (initialUrlFilters.language) return initialUrlFilters.language;
    return readPreferredLanguage(userId);
  });
  const [selectedGenre, setSelectedGenre] = useState<string>(
    () => initialUrlFilters.genre || 'All Genres'
  );
  const [selectedPlatform, setSelectedPlatform] = useState<string>(
    () => initialUrlFilters.platform || 'All Platforms'
  );
  const [selectedType, setSelectedType] = useState<string>(
    () => initialUrlFilters.type || 'All Types'
  );
  const [selectedStatus, setSelectedStatus] = useState<string>(
    () => initialUrlFilters.status || 'All Status'
  );
  const [selectedSort, setSelectedSort] = useState<string>(
    () => initialUrlFilters.sort || 'default'
  );
  const [episodeLength, setEpisodeLength] = useState<EpisodeLengthBucket>('any');
  const [minRating, setMinRating] = useState<number>(0);
  const [fullyDubbedOnly, setFullyDubbedOnly] = useState<boolean>(false);
  const [verifiedOnly, setVerifiedOnly] = useState<boolean>(false);
  const [freeLegalOnly, setFreeLegalOnly] = useState<boolean>(false);
  const [tvBroadcastOnly, setTvBroadcastOnly] = useState<boolean>(false);
  const [watchTogetherEnabled, setWatchTogetherEnabled] = useState<boolean>(false);
  const [watchTogetherLanguages, setWatchTogetherLanguages] = useState<string[]>([]);
  const [activeStarterCollection, setActiveStarterCollection] = useState<StarterCollectionId | null>(null);
  const [liveStarterCollectionsOverride, setLiveStarterCollectionsOverride] =
    useState<StarterCollectionsSummaryPayload | null>(null);
  const [isSmartFilterOpen, setIsSmartFilterOpen] = useState<boolean>(false);
  const [isPlatformsOpen, setIsPlatformsOpen] = useState<boolean>(false);
  const [saveAsMyOtts, setSaveAsMyOtts] = useState<boolean>(() =>
    readSaveMyOttsPreference(userId)
  );
  const [sessionPlatforms, setSessionPlatforms] = useState<string[]>([]);
  const [genreSearchQuery, setGenreSearchQuery] = useState<string>('');
  const [isAllGenresExpanded, setIsAllGenresExpanded] = useState<boolean>(false);
  const [isAllPlatformsExpanded, setIsAllPlatformsExpanded] = useState<boolean>(false);

  // Lazy-load lightweight full catalog index when the user opens Platforms picker, types into search, activates Starter Collections, or activates Watch Together / Complete Dubs
  useEffect(() => {
    if (
      isPlatformsOpen ||
      watchTogetherEnabled ||
      fullyDubbedOnly ||
      Boolean(activeStarterCollection) ||
      (effectiveSearch && effectiveSearch.trim().length >= 1)
    ) {
      onRequestFullCatalogIndex?.();
    }
  }, [isPlatformsOpen, watchTogetherEnabled, fullyDubbedOnly, activeStarterCollection, effectiveSearch, onRequestFullCatalogIndex]);

  // Listen for instant same-session Admin Dashboard saves so Explore updates immediately
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStarterConfigUpdated = (event: Event) => {
      const detail = (event as CustomEvent<StarterCollectionsSummaryPayload | undefined>).detail;
      if (detail?.config) {
        setLiveStarterCollectionsOverride({
          config: detail.config,
          counts: detail.counts || {},
          countsByLanguage: detail.countsByLanguage || {},
        });
        if (detail.config.enabled === false) {
          setActiveStarterCollection(null);
        }
      }
    };
    window.addEventListener('anidub:starter-collections-updated', handleStarterConfigUpdated);
    return () => {
      window.removeEventListener('anidub:starter-collections-updated', handleStarterConfigUpdated);
    };
  }, []);

  // Lock background scroll & support Escape dismiss while Filter sheet or mobile Platforms sheet is open
  useEffect(() => {
    if (!isSmartFilterOpen && !isPlatformsOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsSmartFilterOpen(false);
        setIsPlatformsOpen(false);
      }
    };
    const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 640;
    const lockScroll = isSmartFilterOpen || (isPlatformsOpen && isMobileViewport);
    const previousOverflow = typeof document !== 'undefined' ? document.body.style.overflow : '';
    if (lockScroll && typeof document !== 'undefined') {
      document.body.style.overflow = 'hidden';
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (lockScroll && typeof document !== 'undefined') {
        document.body.style.overflow = previousOverflow;
      }
    };
  }, [isSmartFilterOpen, isPlatformsOpen]);

  const [debouncedSearch, setDebouncedSearch] = useState(effectiveSearch || '');

  const activeSubscriptionPlatforms = useMemo(() => {
    if (!saveAsMyOtts) return sessionPlatforms;
    return mySubscriptionsEnabled && mySubscriptions.length > 0 ? mySubscriptions : [];
  }, [saveAsMyOtts, sessionPlatforms, mySubscriptionsEnabled, mySubscriptions]);

  const handleTogglePlatformSelection = useCallback(
    (platformId: string) => {
      if (saveAsMyOtts) {
        const wasSelected = mySubscriptions.includes(platformId);
        onToggleSubscriptionPlatform?.(platformId);
        if (!wasSelected && !mySubscriptionsEnabled) {
          onToggleMySubscriptionsEnabled?.(true);
        }
      } else {
        setSessionPlatforms((prev) =>
          prev.includes(platformId)
            ? prev.filter((id) => id !== platformId)
            : [...prev, platformId]
        );
      }
    },
    [
      saveAsMyOtts,
      mySubscriptions,
      mySubscriptionsEnabled,
      onToggleSubscriptionPlatform,
      onToggleMySubscriptionsEnabled,
    ]
  );

  const handleToggleSaveAsMyOtts = useCallback(
    (nextSave: boolean) => {
      const persisted = writeSaveMyOttsPreference(nextSave, userId);
      setSaveAsMyOtts(persisted);
      if (persisted) {
        // Persist any temporary session picks into My OTTs
        const toSave = sessionPlatforms.filter((id) => !mySubscriptions.includes(id));
        if (toSave.length > 0) {
          toSave.forEach((id) => onToggleSubscriptionPlatform?.(id));
        }
        if (sessionPlatforms.length > 0 && !mySubscriptionsEnabled) {
          onToggleMySubscriptionsEnabled?.(true);
        }
      } else {
        // Snapshot current saved picks as temporary session picks without deleting saved My OTTs
        setSessionPlatforms(mySubscriptionsEnabled ? [...mySubscriptions] : []);
      }
    },
    [
      userId,
      sessionPlatforms,
      mySubscriptions,
      mySubscriptionsEnabled,
      onToggleSubscriptionPlatform,
      onToggleMySubscriptionsEnabled,
    ]
  );

  const handleClearPlatformSelection = useCallback(() => {
    if (saveAsMyOtts) {
      onClearSubscriptions?.();
    } else {
      setSessionPlatforms([]);
    }
  }, [saveAsMyOtts, onClearSubscriptions]);

  const normalizedApiSearch = useMemo(
    () => normalizeRegionalSearchQuery(debouncedSearch),
    [debouncedSearch]
  );

  const filterSignature = useMemo(
    () =>
      JSON.stringify({
        q: normalizedApiSearch.trim().toLowerCase(),
        lang: selectedLanguage,
        genre: selectedGenre,
        platform: selectedPlatform,
        type: selectedType,
        status: selectedStatus,
        sort: selectedSort,
        epLen: episodeLength,
        minRating,
        fullyDubbedOnly,
        verifiedOnly,
        freeLegalOnly,
        tvBroadcastOnly,
        subs: activeSubscriptionPlatforms,
        uiLocale,
      }),
    [
      normalizedApiSearch,
      selectedLanguage,
      selectedGenre,
      selectedPlatform,
      selectedType,
      selectedStatus,
      selectedSort,
      episodeLength,
      minRating,
      fullyDubbedOnly,
      verifiedOnly,
      freeLegalOnly,
      tvBroadcastOnly,
      activeSubscriptionPlatforms,
      uiLocale,
    ]
  );

  const hasMatchingCache =
    exploreCatalogMemoryCache !== null &&
    exploreCatalogMemoryCache.filterSignature === filterSignature &&
    exploreCatalogMemoryCache.items.length > 0;

  const [rawAnimeList, setRawAnimeList] = useState<Anime[]>(() =>
    hasMatchingCache && exploreCatalogMemoryCache
      ? exploreCatalogMemoryCache.items
      : deduplicateAnimeById([], (catalogList || []).slice(0, CATALOG_PAGE_SIZE))
  );
  const [loading, setLoading] = useState<boolean>(() => !hasMatchingCache);
  const [isFetchingNextPage, setIsFetchingNextPage] = useState<boolean>(false);
  const [catalogStatus, setCatalogStatus] = useState<'loading' | 'success' | 'empty' | 'error' | 'offline'>(() =>
    hasMatchingCache ? 'success' : 'loading'
  );
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [appendError, setAppendError] = useState<string | null>(null);

  // Hybrid Infinite Scroll Cycle Tracking (4 batches of 12 = 48 anime per auto-load cycle)
  const [batchesInCycle, setBatchesInCycle] = useState<number>(() =>
    hasMatchingCache && exploreCatalogMemoryCache ? exploreCatalogMemoryCache.batchesInCycle : 1
  );
  const [isCyclePaused, setIsCyclePaused] = useState<boolean>(() =>
    hasMatchingCache && exploreCatalogMemoryCache ? exploreCatalogMemoryCache.isCyclePaused : false
  );

  const [paginationMeta, setPaginationMeta] = useState<CatalogMeta>(() =>
    hasMatchingCache && exploreCatalogMemoryCache
      ? exploreCatalogMemoryCache.meta
      : {
          currentPage: 1,
          totalPages: 1,
          totalItems: 0,
          limit: CATALOG_PAGE_SIZE,
          hasNextPage: false,
          hasPrevPage: false,
        }
  );
  const [catalogSummary, setCatalogSummary] = useState<CatalogSummary | null>(() =>
    hasMatchingCache && exploreCatalogMemoryCache ? exploreCatalogMemoryCache.summary : null
  );

  const [showBackToTop, setShowBackToTop] = useState<boolean>(false);

  const gridTopRef = useRef<HTMLDivElement | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const isFetchingRef = useRef<boolean>(false);
  const inFlightResetSignatureRef = useRef<string | null>(null);
  const restoredFilterSignatureRef = useRef<string | null>(
    hasMatchingCache ? filterSignature : null
  );

  const handleLike = useCallback((animeId: number, liked?: boolean, newCount?: number) => {
    setRawAnimeList(prev => prev.map(a => {
      if (a.id === animeId || String(a.id) === String(animeId)) {
        return { ...a, likesCount: newCount !== undefined ? newCount : (Number(a.likesCount) || 0) + (liked ? 1 : -1) };
      }
      return a;
    }));
    if (onToggleLike) onToggleLike(animeId, Boolean(liked), newCount ?? 0);
  }, [onToggleLike]);

  const handleUpvote = useCallback((animeId: number, upvoted?: boolean, newCount?: number) => {
    setRawAnimeList(prev => prev.map(a => {
      if (a.id === animeId || String(a.id) === String(animeId)) {
        return { ...a, popularity: newCount !== undefined ? newCount : (Number(a.popularity) || 0) + (upvoted ? 1 : -1) };
      }
      return a;
    }));
    if (onToggleUpvote) onToggleUpvote(animeId, Boolean(upvoted), newCount ?? 0);
  }, [onToggleUpvote]);

  // Seed rawAnimeList from parent catalogList only while initial fetch is pending and local list is empty
  useEffect(() => {
    if (catalogList && catalogList.length > 0 && rawAnimeList.length === 0 && catalogStatus === 'loading') {
      setRawAnimeList(deduplicateAnimeById([], catalogList.slice(0, CATALOG_PAGE_SIZE)));
    }
  }, [catalogList, rawAnimeList.length, catalogStatus, CATALOG_PAGE_SIZE]);

  // Recent searches (account-scoped)
  const [recentSearches, setRecentSearches] = useState<string[]>(() =>
    readRecentSearches(userId)
  );

  const setSelectedLanguage = useCallback(
    (nextLang: string) => {
      const persisted = writePreferredLanguage(nextLang, userId);
      setSelectedLanguageState(persisted);
      if (persisted && !persisted.toLowerCase().startsWith('all')) {
        recordSoftFilterAffinity({ language: persisted });
        void cloudflareApi.trackDemandEvent({
          event_type: 'dub_language_filter',
          language_code: persisted,
        });
      }
    },
    [userId]
  );

  // Record soft taste affinity when user picks a specific OTT platform filter
  useEffect(() => {
    if (selectedPlatform && !selectedPlatform.toLowerCase().startsWith('all')) {
      recordSoftFilterAffinity({ platform: selectedPlatform });
    }
  }, [selectedPlatform]);

  const currentExploreFilters = useMemo<ExploreActiveFilters>(
    () => ({
      language: selectedLanguage,
      genre: selectedGenre,
      platform: selectedPlatform,
      type: selectedType,
      status: selectedStatus,
      episodeLength,
      minRating,
      verifiedOnly,
      fullyDubbedOnly,
      freeLegalOnly,
      tvBroadcastOnly,
      mySubscriptions,
      mySubscriptionsEnabled,
    }),
    [
      selectedLanguage,
      selectedGenre,
      selectedPlatform,
      selectedType,
      selectedStatus,
      episodeLength,
      minRating,
      verifiedOnly,
      fullyDubbedOnly,
      freeLegalOnly,
      tvBroadcastOnly,
      mySubscriptions,
      mySubscriptionsEnabled,
    ]
  );

  // Re-hydrate account-scoped preferred language & recent searches on account change/logout
  useEffect(() => {
    const syncScopedPrefs = () => {
      const urlParsed =
        typeof window !== 'undefined'
          ? parseFiltersFromSearchParams(window.location.search)
          : {};
      if (!urlParsed.language) {
        setSelectedLanguageState(readPreferredLanguage(userId));
      }
      setRecentSearches(readRecentSearches(userId));
    };
    window.addEventListener(ACCOUNT_CHANGED_EVENT, syncScopedPrefs);
    return () => window.removeEventListener(ACCOUNT_CHANGED_EVENT, syncScopedPrefs);
  }, [userId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(effectiveSearch || '');
    }, 260);
    return () => clearTimeout(timer);
  }, [effectiveSearch]);

  const voiceSearch = useVoiceSearch({
    locale: uiLocale,
    onTranscript: (cleaned, { isFinal }) => {
      handleSearchChange(cleaned);
      // Bypass typing debounce so voice results filter immediately
      setDebouncedSearch(cleaned);
      if (isFinal && cleaned.length >= 2) {
        setRecentSearches(addRecentSearch(cleaned, userId));
      }
    },
    onError: (msg) => toast.error('Voice Search', msg),
    onUnsupported: (msg) => toast.info('Voice Search', msg),
  });

  // Sync active catalog filters to shareable URL query string
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const pathname = window.location.pathname;
    if (pathname !== '/' && pathname !== '/explore' && pathname !== '/catalog') return;

    const queryStr = buildShareableFilterQuery({
      search: debouncedSearch,
      language: selectedLanguage,
      platform: selectedPlatform,
      genre: selectedGenre,
      type: selectedType,
      status: selectedStatus,
      sort: selectedSort,
    });

    const nextUrl = queryStr ? `${pathname}?${queryStr}` : pathname;
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, '', nextUrl);
    }
  }, [
    debouncedSearch,
    selectedLanguage,
    selectedPlatform,
    selectedGenre,
    selectedType,
    selectedStatus,
    selectedSort,
  ]);

  const handleShareFilterUrl = useCallback(async () => {
    if (typeof window === 'undefined') return;
    const shareUrl = window.location.href;
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        toast?.success('Filter Link Copied', 'Shareable catalog URL copied to your clipboard.');
      }
    } catch {
      toast?.info('Share URL', shareUrl);
    }
  }, [toast]);

  // Keep memory cache in sync with loaded pages for instant restoration on back navigation
  useEffect(() => {
    if (catalogStatus === 'success' && rawAnimeList.length > 0) {
      exploreCatalogMemoryCache = {
        filterSignature,
        items: rawAnimeList,
        meta: paginationMeta,
        summary: catalogSummary,
        batchesInCycle,
        isCyclePaused,
        scrollY:
          typeof window !== 'undefined'
            ? window.scrollY || exploreCatalogMemoryCache?.scrollY || 0
            : 0,
      };
    }
  }, [
    filterSignature,
    rawAnimeList,
    paginationMeta,
    catalogSummary,
    batchesInCycle,
    isCyclePaused,
    catalogStatus,
  ]);

  // Restore saved scroll position when returning to Explore with cached pages
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let savedY = exploreCatalogMemoryCache?.scrollY || 0;
    try {
      const storedRaw = window.sessionStorage.getItem(EXPLORE_SCROLL_STORAGE_KEY);
      if (storedRaw) {
        const parsed = JSON.parse(storedRaw);
        if (parsed && parsed.filterSignature === filterSignature && Number(parsed.scrollY) > 0) {
          savedY = Number(parsed.scrollY);
        }
      }
    } catch {
      // ignore storage errors
    }

    if (savedY > 0 && rawAnimeList.length > 0) {
      const rafId = window.requestAnimationFrame(() => {
        window.scrollTo({ top: savedY, behavior: 'auto' });
      });
      return () => window.cancelAnimationFrame(rafId);
    }
  }, []);

  // Track window scroll for Back-to-Top floating button & scroll restoration
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleScroll = () => {
      const currentY = window.scrollY || document.documentElement.scrollTop || 0;
      setShowBackToTop(currentY > 480);
      if (exploreCatalogMemoryCache && exploreCatalogMemoryCache.filterSignature === filterSignature) {
        exploreCatalogMemoryCache.scrollY = currentY;
      }
    };
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [filterSignature]);

  const handleSelectAnimeWithScrollSave = useCallback(
    (anime: Anime) => {
      const trimmedSearch = (effectiveSearch || '').trim();
      if (trimmedSearch.length >= 2) {
        setRecentSearches(addRecentSearch(trimmedSearch, userId));
      }
      if (typeof window !== 'undefined') {
        const currentY = window.scrollY || document.documentElement.scrollTop || 0;
        if (exploreCatalogMemoryCache) {
          exploreCatalogMemoryCache.scrollY = currentY;
        }
        try {
          window.sessionStorage.setItem(
            EXPLORE_SCROLL_STORAGE_KEY,
            JSON.stringify({ filterSignature, scrollY: currentY })
          );
        } catch {
          // ignore storage quota errors
        }
      }
      onSelectAnime(anime);
    },
    [effectiveSearch, userId, filterSignature, onSelectAnime]
  );

  const handleScrollToTop = useCallback(() => {
    if (typeof window === 'undefined') return;
    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  }, []);

  const normalizeBatchItems = useCallback(
    (data: any[]): Anime[] => {
      const approvedOnly = data.filter(
        (item: any) => item.status !== 'pending' && item.submissionStatus !== 'pending'
      );
      const normalized = approvedOnly.map((item: any) => ({
        ...item,
        cover_image: proxyUrl(item.cover_image || item.cover_url),
        banner_image: proxyUrl(item.banner_image || item.cover_image || item.cover_url),
        languages: item.languages || '',
        platform: item.platform || '',
        type: item.type || 'TV Series',
        user_rating_avg: Number(item.user_rating_avg) || 0,
        user_rating_count: Math.max(0, Math.floor(Number(item.user_rating_count) || 0)),
      }));
      return normalized;
    },
    []
  );

  const fetchCatalogBatch = useCallback(
    async (pageToFetch: number, mode: 'reset' | 'auto' | 'manual') => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;
      isFetchingRef.current = true;

      const isInitialReset = pageToFetch === 1 || mode === 'reset';

      if (isInitialReset) {
        setLoading(true);
        setIsFetchingNextPage(false);
        setCatalogStatus('loading');
        setCatalogError(null);
        setAppendError(null);
        setRawAnimeList([]);
      } else {
        setIsFetchingNextPage(true);
        setAppendError(null);
      }

      try {
        const response = await cloudflareApi.fetchCatalog({
          page: pageToFetch,
          limit: CATALOG_PAGE_SIZE,
          search: normalizedApiSearch,
          language: selectedLanguage,
          genre: selectedGenre,
          platform: selectedPlatform,
          type: selectedType,
          status: selectedStatus,
          sort: selectedSort,
          episodeLength,
          minRating,
          fullyDubbed: fullyDubbedOnly,
          verifiedOnly,
          freeLegal: freeLegalOnly,
          tvBroadcast: tvBroadcastOnly,
          platforms: activeSubscriptionPlatforms,
          locale: uiLocale,
          includeSummary: isInitialReset && !catalogSummary,
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        if (!response.ok) {
          const nextStatus = response.status === 'offline' ? 'offline' : 'error';
          const errMsg =
            response.error ||
            (nextStatus === 'offline'
              ? 'You appear to be offline. Reconnect and tap Retry.'
              : 'Unable to load the next batch of anime right now. Please try again.');

          if (isInitialReset) {
            setCatalogStatus(nextStatus);
            setCatalogError(errMsg);
            setRawAnimeList([]);
          } else {
            // Keep already-loaded anime intact and show compact retry strip
            setAppendError(errMsg);
          }
          return;
        }

        const data = response.data || [];
        const meta = response.meta;

        if (response.summary) {
          setCatalogSummary(response.summary);
        }

        const filteredNormalized = normalizeBatchItems(data);
        const resolvedMeta: CatalogMeta = meta || {
          currentPage: pageToFetch,
          totalPages: filteredNormalized.length >= CATALOG_PAGE_SIZE ? pageToFetch + 1 : pageToFetch,
          totalItems: filteredNormalized.length,
          limit: CATALOG_PAGE_SIZE,
          hasNextPage: filteredNormalized.length >= CATALOG_PAGE_SIZE,
          hasPrevPage: pageToFetch > 1,
        };

        setPaginationMeta(resolvedMeta);

        if (isInitialReset) {
          const dedupedInitial = deduplicateAnimeById([], filteredNormalized);
          setRawAnimeList(dedupedInitial);
          setCatalogStatus(dedupedInitial.length === 0 ? 'empty' : 'success');
          setBatchesInCycle(1);
          setIsCyclePaused(false);
          if (dedupedInitial.length > 0) {
            onInitialCatalogLoaded?.(dedupedInitial);
          }
        } else {
          setRawAnimeList((prev) => {
            const merged = deduplicateAnimeById(prev, filteredNormalized);
            const nextBatches = mode === 'manual' ? 1 : batchesInCycle + 1;
            const shouldPause = shouldPauseAutoLoadCycle(
              nextBatches,
              merged.length,
              Boolean(resolvedMeta.hasNextPage)
            );
            setBatchesInCycle(nextBatches);
            setIsCyclePaused(shouldPause);
            return merged;
          });
          setCatalogStatus('success');
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          return;
        }
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const errMsg = offline
          ? 'You appear to be offline. Reconnect and try again.'
          : err?.message || 'Unable to connect to the catalog API. Please retry.';

        if (isInitialReset) {
          setCatalogStatus(offline ? 'offline' : 'error');
          setCatalogError(errMsg);
          setRawAnimeList([]);
        } else {
          setAppendError(errMsg);
        }
      } finally {
        if (!controller.signal.aborted) {
          isFetchingRef.current = false;
          inFlightResetSignatureRef.current = null;
          setLoading(false);
          setIsFetchingNextPage(false);
        }
      }
    },
    [
      CATALOG_PAGE_SIZE,
      normalizedApiSearch,
      selectedLanguage,
      selectedGenre,
      selectedPlatform,
      selectedType,
      selectedStatus,
      selectedSort,
      episodeLength,
      minRating,
      fullyDubbedOnly,
      verifiedOnly,
      freeLegalOnly,
      tvBroadcastOnly,
      activeSubscriptionPlatforms,
      normalizeBatchItems,
      batchesInCycle,
      onInitialCatalogLoaded,
    ]
  );

  // Reset list to page 1 and reset the 48-item cycle whenever filters or search change
  useEffect(() => {
    if (restoredFilterSignatureRef.current === filterSignature && rawAnimeList.length > 0) {
      // Skip initial re-fetch because we restored exact cached pages for this filterSignature
      restoredFilterSignatureRef.current = null;
      return;
    }
    if (inFlightResetSignatureRef.current === filterSignature && isFetchingRef.current) {
      // Deduplicate React StrictMode double-mount or redundant effect runs for the same signature
      return;
    }
    restoredFilterSignatureRef.current = null;
    inFlightResetSignatureRef.current = filterSignature;
    setBatchesInCycle(0);
    setIsCyclePaused(false);
    setAppendError(null);
    fetchCatalogBatch(1, 'reset');

    return () => {
      if (inFlightResetSignatureRef.current !== filterSignature) {
        abortControllerRef.current?.abort();
      }
    };
  }, [filterSignature]);

  // Re-fetch when website user ratings are updated so Explore immediately reflects the promoted rating order
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleRatingsUpdated = () => {
      restoredFilterSignatureRef.current = null;
      exploreCatalogMemoryCache = null;
      setBatchesInCycle(0);
      setIsCyclePaused(false);
      setAppendError(null);
      fetchCatalogBatch(1, 'reset');
    };
    window.addEventListener('anidub:catalog-ratings-updated', handleRatingsUpdated);
    return () => window.removeEventListener('anidub:catalog-ratings-updated', handleRatingsUpdated);
  }, [fetchCatalogBatch]);

  // Debounced zero-result search logging: only log after user stops typing for 2000ms
  // (or presses Enter) AND trimmed query is >= 4 characters with 0 catalog matches.
  const lastLoggedMissingSearchRef = useRef<string>('');
  const logZeroResultSearchIfEligible = useCallback(
    (rawQuery: string) => {
      const normalized = String(rawQuery || '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase();
      if (normalized.length < 4) return;
      if (lastLoggedMissingSearchRef.current === normalized) return;
      lastLoggedMissingSearchRef.current = normalized;
      void cloudflareApi.trackDemandEvent({
        event_type: 'search_query',
        query_text: normalized,
        result_count: 0,
        language_code:
          selectedLanguage && !selectedLanguage.toLowerCase().startsWith('all')
            ? selectedLanguage
            : undefined,
      });
    },
    [selectedLanguage]
  );

  useEffect(() => {
    const normalized = String(effectiveSearch || '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
    if (normalized.length < 4 || catalogStatus !== 'empty' || loading || rawAnimeList.length > 0) {
      return;
    }
    const timer = window.setTimeout(() => {
      logZeroResultSearchIfEligible(normalized);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [effectiveSearch, catalogStatus, loading, rawAnimeList.length, logZeroResultSearchIfEligible]);

  const handleLoadMoreManual = useCallback(() => {
    if (loading || isFetchingNextPage || isFetchingRef.current || !paginationMeta.hasNextPage) {
      return;
    }
    setIsCyclePaused(false);
    fetchCatalogBatch(paginationMeta.currentPage + 1, 'manual');
  }, [loading, isFetchingNextPage, paginationMeta.hasNextPage, paginationMeta.currentPage, fetchCatalogBatch]);

  const handleRetryNextBatch = useCallback(() => {
    if (loading || isFetchingNextPage || isFetchingRef.current) return;
    const nextPage = paginationMeta.currentPage + 1;
    fetchCatalogBatch(nextPage, isCyclePaused ? 'manual' : 'auto');
  }, [loading, isFetchingNextPage, paginationMeta.currentPage, isCyclePaused, fetchCatalogBatch]);

  // IntersectionObserver with rootMargin: "500px" (400-600px prefetch distance)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') return;
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel) return;

    if (
      loading ||
      isFetchingNextPage ||
      catalogStatus !== 'success' ||
      !paginationMeta.hasNextPage ||
      isCyclePaused ||
      Boolean(appendError)
    ) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const firstEntry = entries[0];
        if (
          firstEntry &&
          firstEntry.isIntersecting &&
          !isFetchingRef.current &&
          !loading &&
          !isFetchingNextPage &&
          paginationMeta.hasNextPage &&
          !isCyclePaused &&
          !appendError
        ) {
          fetchCatalogBatch(paginationMeta.currentPage + 1, 'auto');
        }
      },
      {
        root: null,
        rootMargin: '800px',
        threshold: 0,
      }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    loading,
    isFetchingNextPage,
    catalogStatus,
    paginationMeta.hasNextPage,
    paginationMeta.currentPage,
    isCyclePaused,
    appendError,
    fetchCatalogBatch,
  ]);

  const activeFilterChips = useMemo(
    () =>
      buildActiveFilterChips({
        search: effectiveSearch,
        language: selectedLanguage,
        genre: selectedGenre,
        platform: selectedPlatform,
        type: selectedType,
        status: selectedStatus,
        episodeLength,
        minRating,
        fullyDubbedOnly,
        verifiedOnly,
        freeLegalOnly,
        tvBroadcastOnly,
        mySubscriptionsEnabled: activeSubscriptionPlatforms.length > 0,
        mySubscriptions: activeSubscriptionPlatforms,
      }),
    [
      effectiveSearch,
      selectedLanguage,
      selectedGenre,
      selectedPlatform,
      selectedType,
      selectedStatus,
      episodeLength,
      minRating,
      fullyDubbedOnly,
      verifiedOnly,
      freeLegalOnly,
      tvBroadcastOnly,
      activeSubscriptionPlatforms,
    ]
  );

  const handleClearAllFilters = useCallback(() => {
    setSelectedLanguage('All');
    setSelectedGenre('All Genres');
    setSelectedPlatform('All Platforms');
    setSelectedType('All Types');
    setSelectedStatus('All Status');
    setSelectedSort('default');
    setEpisodeLength('any');
    setMinRating(0);
    setFullyDubbedOnly(false);
    setVerifiedOnly(false);
    setFreeLegalOnly(false);
    setTvBroadcastOnly(false);
    setWatchTogetherEnabled(false);
    setWatchTogetherLanguages([]);
    setActiveStarterCollection(null);
    setGenreSearchQuery('');
    handleSearchChange('');
    setSessionPlatforms([]);
    onToggleMySubscriptionsEnabled?.(false);
    setBatchesInCycle(0);
    setIsCyclePaused(false);
    setAppendError(null);
  }, [onToggleMySubscriptionsEnabled, setSelectedLanguage, handleSearchChange]);

  const handleRemoveChip = useCallback(
    (chip: ActiveFilterChip) => {
      switch (chip.category) {
        case 'search':
          handleSearchChange('');
          break;
        case 'language':
          setSelectedLanguage('All');
          break;
        case 'genre':
          setSelectedGenre('All Genres');
          break;
        case 'platform':
          setSelectedPlatform('All Platforms');
          break;
        case 'type':
          setSelectedType('All Types');
          break;
        case 'status':
          setSelectedStatus('All Status');
          break;
        case 'episodeLength':
          setEpisodeLength('any');
          break;
        case 'minRating':
          setMinRating(0);
          break;
        case 'fullyDubbedOnly':
          setFullyDubbedOnly(false);
          break;
        case 'verifiedOnly':
          setVerifiedOnly(false);
          break;
        case 'freeLegalOnly':
          setFreeLegalOnly(false);
          break;
        case 'tvBroadcastOnly':
          setTvBroadcastOnly(false);
          break;
        case 'mySubscriptions':
          setSessionPlatforms([]);
          onToggleMySubscriptionsEnabled?.(false);
          break;
      }
    },
    [onToggleMySubscriptionsEnabled, setSelectedLanguage, handleSearchChange]
  );

  const isSearchPending = (effectiveSearch || '').trim() !== (debouncedSearch || '').trim();
  const isResetLoading = loading || isSearchPending;

  const isWatchTogetherActive = watchTogetherEnabled && watchTogetherLanguages.length >= 2;

  const hasFullCatalogIndex = Array.isArray(fullCatalogIndex) && fullCatalogIndex.length > 0;

  // Source list for Instant Search Preview Dropdown & client-side Watch Together AND matching
  const searchCatalogSource = useMemo<Anime[]>(() => {
    if (hasFullCatalogIndex) return fullCatalogIndex as Anime[];
    if (catalogList && catalogList.length > 0) return catalogList as Anime[];
    return rawAnimeList;
  }, [hasFullCatalogIndex, fullCatalogIndex, catalogList, rawAnimeList]);

  const displayedAnime = useMemo(() => {
    let baseList = rawAnimeList;

    const starterCollectionsPayload =
      liveStarterCollectionsOverride || catalogSummary?.starterCollections || null;
    const starterCollectionsList =
      starterCollectionsPayload?.config?.collections ||
      DEFAULT_STARTER_COLLECTIONS_CONFIG.collections;

    if (activeStarterCollection) {
      const normalizedPool = normalizeBatchItems(
        searchCatalogSource.length > 0 ? searchCatalogSource : rawAnimeList
      );
      baseList = filterCatalogByStarterCollection(
        normalizedPool,
        activeStarterCollection,
        selectedLanguage,
        starterCollectionsList
      );
      const q = (effectiveSearch || '').trim().toLowerCase();
      if (q) {
        baseList = baseList.filter((item) =>
          String(item.title || '').toLowerCase().includes(q)
        );
      }
    }

    if (!isWatchTogetherActive && !fullyDubbedOnly) {
      return baseList;
    }

    if (isWatchTogetherActive) {
      const excludeUpcoming = shouldExcludePurelyUpcomingForStatusFilter(selectedStatus);
      const sourceForAnd = activeStarterCollection
        ? baseList
        : normalizeBatchItems(
            searchCatalogSource.length > 0 ? searchCatalogSource : rawAnimeList
          ).filter((item) => {
            if (!item) return false;
            if (excludeUpcoming && isPurelyUpcomingAnime(item as unknown as Record<string, unknown>)) {
              return false;
            }
            if (selectedGenre !== 'All Genres') {
              const gStr = String((item as any).genres || (item as any).genre || '').toLowerCase();
              if (!gStr.includes(selectedGenre.toLowerCase())) return false;
            }
            if (selectedType !== 'All Types') {
              const itemType = String((item as any).type || 'TV Series').toLowerCase();
              const targetType = selectedType.toLowerCase();
              if (targetType === 'movies' || targetType === 'movie') {
                if (!itemType.includes('movie')) return false;
              } else if (!itemType.includes(targetType)) {
                return false;
              }
            }
            if (minRating > 0 && (Number((item as any).rating) || 0) < minRating) {
              return false;
            }
            if (episodeLength !== 'any') {
              const eps = Number((item as any).episodesCount ?? (item as any).episodes_count ?? (item as any).episodes ?? 0);
              if (episodeLength === '1-13' && !(eps >= 1 && eps <= 13)) return false;
              if (episodeLength === '14-26' && !(eps >= 14 && eps <= 26)) return false;
              if (episodeLength === '27-100' && !(eps >= 27 && eps <= 100)) return false;
              if (episodeLength === '100+' && !(eps >= 100)) return false;
            }
            if (freeLegalOnly && !isFreeLegalStreaming(item as unknown as Record<string, unknown>)) {
              return false;
            }
            if (tvBroadcastOnly && !isTvBroadcastOnly(item as unknown as Record<string, unknown>)) {
              return false;
            }
            if (
              selectedPlatform !== 'All Platforms' &&
              !matchesSelectedPlatforms(item as unknown as Record<string, unknown>, [selectedPlatform])
            ) {
              return false;
            }
            if (
              activeSubscriptionPlatforms.length > 0 &&
              !matchesSelectedPlatforms(item as unknown as Record<string, unknown>, activeSubscriptionPlatforms)
            ) {
              return false;
            }
            return true;
          });
      const filtered = filterCatalogByDiscoveryToggles(sourceForAnd, {
        completeDubsOnly: fullyDubbedOnly,
        targetLanguage: watchTogetherLanguages[0] || selectedLanguage,
        watchTogetherLanguages,
      });
      const q = (effectiveSearch || '').trim().toLowerCase();
      return q
        ? filtered.filter((item) =>
            String(item.title || '').toLowerCase().includes(q)
          )
        : filtered;
    }

    return filterCatalogByDiscoveryToggles(baseList, {
      completeDubsOnly: fullyDubbedOnly,
      targetLanguage: selectedLanguage,
    });
  }, [
    activeStarterCollection,
    isWatchTogetherActive,
    fullyDubbedOnly,
    rawAnimeList,
    searchCatalogSource,
    normalizeBatchItems,
    watchTogetherLanguages,
    selectedLanguage,
    selectedStatus,
    selectedGenre,
    selectedType,
    selectedPlatform,
    activeSubscriptionPlatforms,
    freeLegalOnly,
    tvBroadcastOnly,
    minRating,
    episodeLength,
    effectiveSearch,
    liveStarterCollectionsOverride,
    catalogSummary,
  ]);

  // Compute dynamic regional dub language filter buttons from backend summary or loaded list
  const dynamicLanguageFilters = useMemo(() => {
    if (catalogSummary?.languageFilters && catalogSummary.languageFilters.length > 0) {
      return catalogSummary.languageFilters;
    }
    return computeDynamicLanguageFilters(catalogList && catalogList.length > 0 ? catalogList : rawAnimeList);
  }, [catalogSummary, catalogList, rawAnimeList]);

  // Single-row ordered Pan-Indian language rail: All · हिन्दी · தமிழ் · తెలుగు · മലയാളം · ಕನ್ನಡ · বাংলা (+ any additional backend languages)
  const languageRailPills = useMemo(() => {
    const coreOrder = ['all', 'hindi', 'tamil', 'telugu', 'malayalam', 'kannada', 'bengali'];
    const byKey = new Map(
      dynamicLanguageFilters.map((item) => [item.value.toLowerCase(), item])
    );

    const coreDefaults: Record<string, { label: string; value: string; count: number }> = {
      all: { label: 'All', value: 'All', count: 0 },
      hindi: { label: 'Hindi', value: 'Hindi', count: 0 },
      tamil: { label: 'Tamil', value: 'Tamil', count: 0 },
      telugu: { label: 'Telugu', value: 'Telugu', count: 0 },
      malayalam: { label: 'Malayalam', value: 'Malayalam', count: 0 },
      kannada: { label: 'Kannada', value: 'Kannada', count: 0 },
      bengali: { label: 'Bengali', value: 'Bengali', count: 0 },
    };

    const orderedCore = coreOrder.map((key) => byKey.get(key) || coreDefaults[key]);
    const remaining = dynamicLanguageFilters.filter(
      (item) => !coreOrder.includes(item.value.toLowerCase())
    );

    return [...orderedCore, ...remaining];
  }, [dynamicLanguageFilters]);

  const instantSearchMatches = useMemo(() => {
    const query = normalizeRegionalSearchQuery(effectiveSearch || '').trim();
    if (query.length < 2) return [];
    const ranked = rankAnimeSearchResults(
      searchCatalogSource as Array<Anime & SearchableAnimeRecord>,
      query,
      { limit: 5 }
    );
    return normalizeBatchItems(ranked);
  }, [effectiveSearch, searchCatalogSource, normalizeBatchItems]);

  // Never fall back to partial page batches for OTT Coverage Calculator numbers.
  const ottCatalogIndex = useMemo(
    () => (hasFullCatalogIndex ? fullCatalogIndex : []),
    [hasFullCatalogIndex, fullCatalogIndex]
  );

  const ottSummaryCoverage = useMemo(() => {
    if (!hasFullCatalogIndex || activeSubscriptionPlatforms.length === 0) return null;
    const coverageLang = selectedLanguage && selectedLanguage !== 'All' ? selectedLanguage : 'All';
    return calculateSubscriptionCoverage(ottCatalogIndex, activeSubscriptionPlatforms, coverageLang);
  }, [hasFullCatalogIndex, ottCatalogIndex, activeSubscriptionPlatforms, selectedLanguage]);

  const bestValueOttRecommendation = useMemo(() => {
    if (!hasFullCatalogIndex) return null;
    const targetLang = selectedLanguage && selectedLanguage !== 'All' ? selectedLanguage : 'All';
    return computeBestValueOttRecommendation(ottCatalogIndex, targetLang);
  }, [hasFullCatalogIndex, ottCatalogIndex, selectedLanguage]);

  const handleShareCoverageCard = useCallback(async () => {
    if (!ottSummaryCoverage) return;
    try {
      await downloadCoverageStoryCardPng({
        language: ottSummaryCoverage.language,
        selectedPlatforms: ottSummaryCoverage.selectedPlatforms,
        coveredCount: ottSummaryCoverage.coveredCount,
        totalCount: ottSummaryCoverage.totalCount,
        percentage: ottSummaryCoverage.percentage,
        bestValueLine: bestValueOttRecommendation?.summaryLine || null,
        origin: typeof window !== 'undefined' ? window.location.origin : undefined,
      });
      toast.success('Coverage Card Saved', 'Saved 9:16 My OTT Coverage PNG for Stories & WhatsApp!');
    } catch {
      toast.error('Export Failed', 'Could not generate your OTT coverage card. Please try again.');
    }
  }, [ottSummaryCoverage, bestValueOttRecommendation, toast]);

  const filteredGenreOptions = useMemo(() => {
    const q = genreSearchQuery.trim().toLowerCase();
    if (!q) return GENRES;
    return GENRES.filter((g) => g === 'All Genres' || g.toLowerCase().includes(q));
  }, [genreSearchQuery]);

  const visiblePlatformOptions = useMemo(() => {
    const secondary = PLATFORMS.filter((p) => !FEATURED_PLATFORMS.includes(p));
    const hasSecondarySelected = secondary.includes(selectedPlatform);
    if (isAllPlatformsExpanded || hasSecondarySelected) {
      return [...FEATURED_PLATFORMS, ...secondary];
    }
    return FEATURED_PLATFORMS;
  }, [isAllPlatformsExpanded, selectedPlatform]);

  const { displayedShownCount, displayedTotalCount: totalCatalogCount } = useMemo(() => {
    if (isWatchTogetherActive) {
      return {
        displayedShownCount: displayedAnime.length,
        displayedTotalCount: displayedAnime.length,
      };
    }

    const hasActiveSearch = Boolean((effectiveSearch || '').trim()) || Boolean(normalizedApiSearch);
    const isUnfilteredDefaultCatalog =
      shouldExcludePurelyUpcomingForStatusFilter(selectedStatus) &&
      !hasActiveSearch &&
      selectedLanguage === 'All' &&
      selectedGenre === 'All Genres' &&
      selectedPlatform === 'All Platforms' &&
      selectedType === 'All Types' &&
      episodeLength === 'any' &&
      minRating === 0 &&
      !fullyDubbedOnly &&
      !verifiedOnly &&
      !freeLegalOnly &&
      !tvBroadcastOnly &&
      activeSubscriptionPlatforms.length === 0;

    return resolveExploreDisplayCounts({
      loadedCount: displayedAnime.length,
      paginationTotal: paginationMeta.paginationTotal ?? paginationMeta.totalItems,
      catalogCount: paginationMeta.catalogCount ?? paginationMeta.releasedTotal,
      summaryCatalogCount: catalogSummary?.catalogCount ?? catalogSummary?.releasedTotal ?? catalogSummary?.totalAnime,
      hasActiveSearch,
      selectedStatus,
      isUnfilteredDefaultCatalog,
    });
  }, [
    isWatchTogetherActive,
    displayedAnime.length,
    paginationMeta.paginationTotal,
    paginationMeta.totalItems,
    paginationMeta.catalogCount,
    paginationMeta.releasedTotal,
    catalogSummary,
    effectiveSearch,
    normalizedApiSearch,
    selectedStatus,
    selectedLanguage,
    selectedGenre,
    selectedPlatform,
    selectedType,
    episodeLength,
    minRating,
    fullyDubbedOnly,
    verifiedOnly,
    freeLegalOnly,
    tvBroadcastOnly,
    activeSubscriptionPlatforms.length,
  ]);

  const activeAdvancedFilterCount = useMemo(() => {
    return [
      selectedGenre !== 'All Genres',
      selectedPlatform !== 'All Platforms',
      selectedType !== 'All Types',
      selectedStatus !== 'All Status',
      selectedSort !== 'default',
      episodeLength !== 'any',
      minRating > 0,
      fullyDubbedOnly,
      verifiedOnly,
      freeLegalOnly,
      tvBroadcastOnly,
      isWatchTogetherActive,
    ].filter(Boolean).length;
  }, [
    selectedGenre,
    selectedPlatform,
    selectedType,
    selectedStatus,
    selectedSort,
    episodeLength,
    minRating,
    fullyDubbedOnly,
    verifiedOnly,
    freeLegalOnly,
    tvBroadcastOnly,
    isWatchTogetherActive,
  ]);

  const totalResettableFilterCount = useMemo(() => {
    return activeAdvancedFilterCount + (selectedLanguage !== 'All' ? 1 : 0);
  }, [activeAdvancedFilterCount, selectedLanguage]);

  return (
    <div
      aria-label="Indian Dubbed Anime Discovery Catalog"
      className="w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 overflow-x-clip font-sans text-[var(--text-primary)] pb-8 box-border"
    >
      {/* 1. COMPACT, POSTER-FIRST TOP SECTION (Posters above y=240px mobile & y=190px desktop) */}
      <div className="pt-1.5 space-y-1.5">
        <h1 className="sr-only">{t('explore:heading', 'Find anime in your language')}</h1>

        {/* ROW 1 (44px): PROMINENT SEARCH BAR + COMPACT OTT COVERAGE TRIGGER */}
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <div className="relative flex items-center">
                <Search className="w-4 h-4 text-[var(--accent-primary)] absolute left-3.5 pointer-events-none shrink-0" />
                <input
                  type="text"
                  value={effectiveSearch}
                  onFocus={() => {
                    onRequestFullCatalogIndex?.();
                  }}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    handleSearchChange(nextVal);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const nextQuery = effectiveSearch || '';
                      setDebouncedSearch(nextQuery);
                      const trimmed = nextQuery.trim();
                      if (trimmed.length >= 2) {
                        setRecentSearches(addRecentSearch(trimmed, userId));
                      }
                      if (
                        trimmed.length >= 4 &&
                        catalogStatus === 'empty' &&
                        !loading &&
                        rawAnimeList.length === 0
                      ) {
                        logZeroResultSearchIfEligible(trimmed);
                      }
                      e.currentTarget.blur();
                    }
                  }}
                  data-testid="catalog-search-input"
                  placeholder={
                    voiceSearch.isListening
                      ? t('explore:voiceListeningPlaceholder', 'Listening… speak an anime title')
                      : isCompactMobileSearch
                        ? 'Search anime...'
                        : t('explore:searchPlaceholder', 'Search English or Japanese title, alias (e.g. JJK), studio...')
                  }
                  className={`w-full h-[44px] min-h-[44px] bg-[var(--bg-surface)] border ${
                    voiceSearch.isListening
                      ? 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/25'
                      : 'border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 focus:border-[var(--accent-primary)]'
                  } rounded-[12px] pl-10 ${
                    effectiveSearch ? 'pr-[92px]' : 'pr-12'
                  } text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors duration-180 motion-reduce:transition-none`}
                />
                <div className="absolute right-0.5 flex items-center">
                  {effectiveSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        handleSearchChange('');
                        setDebouncedSearch('');
                      }}
                      aria-label={t('common:clear', 'Clear search query')}
                      data-testid="catalog-search-clear-btn"
                      className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[10px] hover:bg-[var(--bg-elevated)] transition-colors duration-180 motion-reduce:transition-none cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={voiceSearch.toggleListening}
                    data-testid="catalog-voice-search-btn"
                    aria-label={
                      voiceSearch.isListening
                        ? 'Stop voice search'
                        : voiceSearch.isSupported
                          ? 'Search anime by voice'
                          : 'Voice search unavailable in this browser'
                    }
                    aria-pressed={voiceSearch.isListening}
                    title={
                      voiceSearch.isListening
                        ? 'Stop voice search'
                        : voiceSearch.isSupported
                          ? 'Search anime by voice'
                          : 'Voice search is not supported in this browser'
                    }
                    className={`w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-[10px] transition-colors duration-180 motion-reduce:transition-none cursor-pointer ${
                      voiceSearch.isListening
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] animate-pulse'
                        : voiceSearch.isSupported
                          ? 'text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:bg-[var(--bg-elevated)]'
                          : 'text-[var(--text-muted)] opacity-60 hover:opacity-90'
                    }`}
                  >
                    {voiceSearch.isSupported ? (
                      <Mic className="w-4 h-4" />
                    ) : (
                      <MicOff className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* Single Consolidated Platforms Picker (replaces redundant TV icon + separate OTT logo row) */}
            <PlatformsPicker
              isOpen={isPlatformsOpen}
              onToggleOpen={() => setIsPlatformsOpen((prev) => !prev)}
              onClose={() => setIsPlatformsOpen(false)}
              selectedPlatforms={activeSubscriptionPlatforms}
              onTogglePlatform={handleTogglePlatformSelection}
              onClearPlatforms={handleClearPlatformSelection}
              saveAsMyOtts={saveAsMyOtts}
              onToggleSaveAsMyOtts={handleToggleSaveAsMyOtts}
              coveragePercentage={ottSummaryCoverage?.percentage ?? null}
              coverageData={ottSummaryCoverage}
              bestValueRecommendation={bestValueOttRecommendation}
              onShareCoverageCard={handleShareCoverageCard}
            />
          </div>

          {recentSearches.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-xs py-0.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-secondary)] shrink-0">
                <Clock className="w-3 h-3 text-[var(--accent-primary)]" />
                Recent:
              </span>
              {recentSearches.slice(0, 5).map((term) => (
                <div
                  key={`recent_explore_${term}`}
                  className="inline-flex items-center min-h-[44px] rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] shrink-0 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => handleSearchChange(term)}
                    className="min-h-[44px] px-3 py-1 hover:bg-[var(--bg-elevated)] text-xs font-medium transition-colors duration-180 cursor-pointer"
                  >
                    {term}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove recent search ${term}`}
                    onClick={() => setRecentSearches(removeRecentSearch(term, userId))}
                    className="w-11 min-w-[44px] min-h-[44px] flex items-center justify-center text-[var(--text-secondary)] hover:text-[#F87171] hover:bg-[var(--bg-elevated)] transition-colors duration-180 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setRecentSearches(clearRecentSearches(userId))}
                className="min-h-[44px] px-3 rounded-[12px] text-xs text-[var(--text-secondary)] hover:text-[#F87171] font-semibold ml-0.5 shrink-0 cursor-pointer"
              >
                {t('common:clear', 'Clear')}
              </button>
            </div>
          )}
        </div>

        {/* ROW 2 (44px): SINGLE SCROLLABLE PAN-INDIAN LANGUAGE PILL RAIL + PINNED FILTERS + DESKTOP COUNT */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <div
              data-testid="explore-language-rail"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pr-8 py-0.5"
            >
              {languageRailPills.map((langItem) => {
                const active =
                  selectedLanguage.toLowerCase() === langItem.value.toLowerCase() ||
                  (selectedLanguage === 'All' && langItem.value === 'All');
                const nativeScript = NATIVE_LANGUAGE_SCRIPT[langItem.value.toLowerCase()];
                const englishName =
                  langItem.value === 'All'
                    ? t('common:all', 'All')
                    : langItem.label;
                const displayLabel =
                  langItem.value === 'All'
                    ? t('common:all', 'All')
                    : nativeScript || t(`common:languages.${langItem.value.toLowerCase()}`, langItem.label);
                return (
                  <button
                    key={langItem.value}
                    type="button"
                    onClick={() => setSelectedLanguage(langItem.value)}
                    aria-pressed={active}
                    aria-label={
                      nativeScript ? `${englishName} (${nativeScript})` : englishName
                    }
                    title={englishName}
                    data-testid={`lang-pill-${langItem.value.toLowerCase()}`}
                    className={`h-[44px] min-h-[44px] min-w-[52px] px-3.5 sm:px-4 rounded-full text-xs font-semibold shrink-0 inline-flex items-center justify-center border transition-transform duration-150 active:scale-[0.97] tab-pill-transition motion-reduce:transition-none cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-hover)] font-bold'
                        : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 hover:bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                    }`}
                  >
                    <span>{displayLabel}</span>
                  </button>
                );
              })}
            </div>
            {/* Subtle right-edge fade cue */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-[var(--bg-canvas)] via-[var(--bg-canvas)]/80 to-transparent"
            />
          </div>

          {/* Inline Desktop Catalog Count (keeps desktop posters above y=190px) */}
          <span
            data-testid="catalog-count-indicator-desktop"
            className="hidden lg:inline-flex items-center text-xs text-[var(--text-secondary)] whitespace-nowrap shrink-0 tabular-nums"
          >
            {catalogStatus === 'error' || catalogStatus === 'offline' ? (
              <span className="text-[#F87171] font-semibold">
                {catalogStatus === 'offline' ? 'Offline' : 'Load error'}
              </span>
            ) : isResetLoading ? (
              <span>{(effectiveSearch || '').trim() ? 'Searching...' : 'Loading...'}</span>
            ) : (
              <span className="font-medium">
                {`${formatLocaleNumber(displayedShownCount, uiLocale)} / ${formatLocaleNumber(totalCatalogCount, uiLocale)}`}
              </span>
            )}
          </span>

          {/* Compact 44px Official Free Quick-Filter Pill */}
          <button
            type="button"
            onClick={() => setFreeLegalOnly((prev) => !prev)}
            aria-pressed={freeLegalOnly}
            data-testid="explore-free-quick-pill"
            aria-label="Filter free official Indian anime platforms"
            title="Free on Muse India, Ani-One India, Amazon MX Player, Sony YAY! & YouTube"
            className={`h-[44px] min-h-[44px] min-w-[44px] px-3 rounded-full text-xs font-bold border inline-flex items-center gap-1.5 shrink-0 transition-all duration-150 active:scale-[0.97] motion-reduce:transition-none cursor-pointer whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              freeLegalOnly
                ? 'bg-emerald-600 text-white border-emerald-500 shadow-xs'
                : 'bg-emerald-500/12 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
            }`}
          >
            {freeLegalOnly ? (
              <Check className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>Free</span>
          </button>

          {/* Compact 44px Complete Dubs Only Quick-Filter Pill */}
          <button
            type="button"
            onClick={() => setFullyDubbedOnly((prev) => !prev)}
            aria-pressed={fullyDubbedOnly}
            data-testid="explore-complete-dubs-pill"
            aria-label="Filter complete dubbed seasons only"
            title="Show only anime with all released seasons dubbed in the selected language"
            className={`hidden sm:inline-flex h-[44px] min-h-[44px] px-3 rounded-full text-xs font-bold border items-center gap-1.5 shrink-0 transition-all duration-150 active:scale-[0.97] motion-reduce:transition-none cursor-pointer whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
              fullyDubbedOnly
                ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-hover)] shadow-xs'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
            }`}
          >
            {fullyDubbedOnly ? (
              <Check className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
            )}
            <span>Complete Dubs Only</span>
          </button>

          {/* Pinned 44px Elevated Filters Button (never pushed down or clipped on 360px/390px) */}
          <button
            type="button"
            onClick={() => setIsSmartFilterOpen((prev) => !prev)}
            aria-expanded={isSmartFilterOpen}
            aria-label="Toggle Smart Filters"
            className={`h-[44px] min-h-[44px] min-w-[44px] px-3 sm:px-3.5 rounded-full text-xs font-semibold border transition-transform duration-150 active:scale-[0.97] tab-pill-transition motion-reduce:transition-none cursor-pointer inline-flex items-center justify-center gap-1.5 shrink-0 ${
              isSmartFilterOpen || totalResettableFilterCount > 0
                ? 'bg-[var(--bg-elevated)] border-[var(--accent-primary)] text-[var(--text-primary)]'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <span className="hidden sm:inline truncate">{t('explore:filters', 'Filters')}</span>
            {totalResettableFilterCount > 0 && (
              <span
                data-testid="active-filter-count-badge"
                className="min-w-[20px] h-[20px] px-1.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[10px] font-extrabold tabular-nums inline-flex items-center justify-center shrink-0"
              >
                {totalResettableFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* 3. FLAGSHIP "FILTER & SORT ANIME" BOTTOM SHEET (Eclipse Dark, Zero Native select dropdown) */}
        {isSmartFilterOpen && (
          <div className="fixed inset-0 z-[75] flex items-end sm:items-center sm:justify-center sm:p-4">
            {/* Dimmed Backdrop */}
            <div
              onClick={() => setIsSmartFilterOpen(false)}
              className="fixed inset-0 bg-[var(--bg-canvas)]/80 backdrop-blur-xs animate-backdrop-fade motion-reduce:animate-none"
              aria-hidden="true"
            />

            <div
              role="dialog"
              aria-modal="true"
              aria-label="Filter & Sort Anime"
              data-testid="smart-filter-drawer"
              className="relative z-10 w-full sm:max-w-2xl max-h-[88vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[var(--bg-surface)] border-t sm:border border-[var(--border-subtle)] shadow-2xl overflow-hidden animate-sheet-up motion-reduce:animate-none"
            >
              {/* Mobile Drag Handle Pill */}
              <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-[var(--bg-surface)] shrink-0">
                <div className="w-10 h-1 rounded-full bg-[var(--border-subtle)]" />
              </div>

              {/* Sticky Top Header */}
              <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                <div className="flex items-center gap-2 min-w-0">
                  <SlidersHorizontal className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                  <h2 className="text-base font-bold text-[var(--text-primary)] tracking-tight truncate">
                    {t('explore:filterSheet.title', 'Filter & Sort Anime')}
                  </h2>
                  {totalResettableFilterCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/35 text-[var(--accent-hover)] text-[11px] font-bold tabular-nums shrink-0">
                      {totalResettableFilterCount}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setIsSmartFilterOpen(false)}
                  aria-label="Close filters"
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50 flex items-center justify-center transition-colors duration-180 motion-reduce:transition-none cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable Filter Body (Comfortable pb-10 clearance above pinned footer) */}
              <div className="flex-1 overflow-y-auto px-4 sm:px-5 pt-4 pb-10 space-y-6">
                {/* 1. QUICK SORT (1-Tap Segmented Chip Grid — NO select dropdown) */}
                <section className="space-y-2.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                    {t('explore:filterSheet.quickSort', 'Quick Sort')}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {SORTS.map((sortOpt) => {
                      const active = selectedSort === sortOpt.value;
                      const sortKeyMap: Record<string, string> = {
                        default: 'explore:filterSheet.sort.default',
                        title: 'explore:filterSheet.sort.title',
                        title_desc: 'explore:filterSheet.sort.title_desc',
                        rating: 'explore:filterSheet.sort.rating',
                        community: 'explore:filterSheet.sort.community',
                        recently_added: 'explore:filterSheet.sort.recently_added',
                        newest: 'explore:filterSheet.sort.year',
                        popularity: 'explore:filterSheet.sort.popular',
                      };
                      const isDefaultChip = sortOpt.value === 'default';
                      return (
                        <button
                          key={`sort_chip_${sortOpt.value}`}
                          type="button"
                          data-testid={`explore-sort-chip-${sortOpt.value}`}
                          onClick={() => setSelectedSort(sortOpt.value)}
                          aria-pressed={active}
                          className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold border transition-transform duration-150 active:scale-[0.97] tab-pill-transition motion-reduce:transition-none cursor-pointer inline-flex items-center justify-center text-center ${
                            isDefaultChip ? 'col-span-2 sm:col-span-3' : ''
                          } ${
                            active
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-hover)] font-bold'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
                          }`}
                        >
                          {t(sortKeyMap[sortOpt.value] || sortOpt.label, sortOpt.label)}
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* 1b. ESSENTIAL FILTERS (core format, release & broadcast filters inside modal) */}
                <section
                  data-testid="essential-filters-section"
                  className="space-y-2.5 pt-4 border-t border-[var(--border-subtle)]"
                >
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                    Essential Filters
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      {
                        id: 'free-official-streaming',
                        label: 'Free Official Streaming',
                        active: freeLegalOnly,
                        spanFull: false,
                        onToggle: () =>
                          setFreeLegalOnly((prev) => {
                            const next = !prev;
                            if (next) setTvBroadcastOnly(false);
                            return next;
                          }),
                      },
                      {
                        id: 'tv-broadcast-only',
                        label: 'TV Broadcast Only',
                        active: tvBroadcastOnly,
                        spanFull: false,
                        onToggle: () =>
                          setTvBroadcastOnly((prev) => {
                            const next = !prev;
                            if (next) setFreeLegalOnly(false);
                            return next;
                          }),
                      },
                      {
                        id: 'upcoming',
                        label: t('explore:filterSheet.statuses.upcoming', 'Upcoming'),
                        active: selectedStatus === 'Upcoming',
                        spanFull: true,
                        onToggle: () =>
                          setSelectedStatus((prev) => (prev === 'Upcoming' ? 'All Status' : 'Upcoming')),
                      },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`essential-filter-${opt.id}`}
                        aria-pressed={opt.active}
                        onClick={opt.onToggle}
                        className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold border transition-transform duration-150 active:scale-[0.97] tab-pill-transition motion-reduce:transition-none cursor-pointer inline-flex items-center justify-center gap-1.5 text-center ${
                          opt.spanFull ? 'col-span-2' : ''
                        } ${
                          opt.active
                            ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-hover)] font-bold'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
                        }`}
                      >
                        {opt.active && <Check className="w-3.5 h-3.5 shrink-0" />}
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </section>

                {/* 2. DUB LANGUAGES (Balanced Grid Pills) */}
                <section className="space-y-2.5 pt-4 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                      {t('explore:filterSheet.dubLanguages', 'Dub Languages')}
                    </div>
                    {watchTogetherEnabled && watchTogetherLanguages.length > 0 && (
                      <span className="text-[11px] font-semibold text-[var(--accent-hover)]">
                        {`${watchTogetherLanguages.length} selected (AND)`}
                      </span>
                    )}
                  </div>
                  {/* Single unified language row: multi-select when AND is ON, single-select when OFF */}
                  {!watchTogetherEnabled ? (
                    <div className="flex flex-wrap gap-2">
                      {languageRailPills.map((langItem) => {
                        const active =
                          selectedLanguage.toLowerCase() === langItem.value.toLowerCase() ||
                          (selectedLanguage === 'All' && langItem.value === 'All');
                        const sheetLangLabel =
                          langItem.value === 'All'
                            ? t('common:all', 'All')
                            : t(`common:languages.${langItem.value.toLowerCase()}`, langItem.label);
                        return (
                          <button
                            key={`sheet_lang_${langItem.value}`}
                            type="button"
                            onClick={() => setSelectedLanguage(langItem.value)}
                            aria-pressed={active}
                            className={`min-h-[42px] min-w-[74px] px-4 py-2 rounded-full text-xs font-semibold border transition-transform duration-150 active:scale-[0.97] tab-pill-transition motion-reduce:transition-none cursor-pointer inline-flex items-center justify-center ${
                              active
                                ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-hover)] font-bold'
                                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
                            }`}
                          >
                            {sheetLangLabel}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2 pt-0.5" data-testid="watch-together-lang-group">
                      {WATCH_TOGETHER_LANGUAGES.map((langName) => {
                        const isSelected = watchTogetherLanguages.some(
                          (l) => l.toLowerCase() === langName.toLowerCase()
                        );
                        return (
                          <button
                            key={`wt_lang_${langName}`}
                            type="button"
                            aria-pressed={isSelected}
                            data-testid={`watch-together-lang-${langName.toLowerCase()}`}
                            onClick={() => {
                              setWatchTogetherLanguages((prev) =>
                                prev.some((l) => l.toLowerCase() === langName.toLowerCase())
                                  ? prev.filter((l) => l.toLowerCase() !== langName.toLowerCase())
                                  : [...prev, langName]
                              );
                            }}
                            className={`min-h-[42px] px-3.5 py-2 rounded-full text-xs font-semibold border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                              isSelected
                                ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-hover)] font-bold'
                                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
                            }`}
                          >
                            {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                            <span>{langName}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {/* Watch Together (AND) Multi-Language Discovery Toggle */}
                  <div className="pt-1.5">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={watchTogetherEnabled}
                      data-testid="watch-together-and-toggle"
                      onClick={() => {
                        setWatchTogetherEnabled((prev) => {
                          const next = !prev;
                          if (next) {
                            if (watchTogetherLanguages.length === 0 && selectedLanguage !== 'All') {
                              setWatchTogetherLanguages([selectedLanguage]);
                            }
                          }
                          return next;
                        });
                      }}
                      className="w-full min-h-[52px] px-3.5 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between gap-3 text-left hover:border-[var(--accent-primary)]/50 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--text-primary)]">
                          All Selected Languages (AND)
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                          Watch Together: pick 2+ languages to match anime dubbed in all of them
                        </div>
                      </div>
                      <span
                        aria-hidden="true"
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-180 ${
                          watchTogetherEnabled
                            ? 'bg-[var(--accent-primary)] border-[var(--accent-hover)]'
                            : 'bg-[var(--bg-surface)] border-[var(--border-subtle)]'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 rounded-full bg-white transition-transform duration-180 ${
                            watchTogetherEnabled ? 'translate-x-5' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                </section>

                {/* 3. STREAMING PLATFORM (Interactive Brand Chips — NO select dropdown) */}
                <section className="space-y-2.5 pt-4 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                      {t('explore:filterSheet.ottPlatforms', 'OTT Platforms')}
                    </span>
                    {PLATFORMS.length > FEATURED_PLATFORMS.length && (
                      <button
                        type="button"
                        onClick={() => setIsAllPlatformsExpanded((prev) => !prev)}
                        className="text-xs font-semibold text-[var(--accent-primary)] hover:text-[var(--accent-hover)] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>
                          {isAllPlatformsExpanded
                            ? 'Show fewer'
                            : `All platforms (${PLATFORMS.length - 1})`}
                        </span>
                        {isAllPlatformsExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {visiblePlatformOptions.map((platformOpt) => {
                      const active = selectedPlatform === platformOpt;
                      const displayLabel = platformOpt === 'All Platforms' ? 'All' : platformOpt;
                      return (
                        <button
                          key={`platform_chip_${platformOpt}`}
                          type="button"
                          onClick={() => setSelectedPlatform(platformOpt)}
                          aria-pressed={active}
                          className={`min-h-[44px] min-w-[60px] px-3.5 py-2 rounded-xl text-xs font-semibold border transition-transform duration-150 active:scale-[0.97] tab-pill-transition motion-reduce:transition-none cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                            active
                              ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)] text-[var(--text-primary)] font-bold'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
                          }`}
                        >
                          {active && <Check className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />}
                          <span>{displayLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* 4. TYPE & RELEASE STATUS (Compact 2-Row Segmented Pills — NO select dropdown) */}
                <section className="space-y-4 pt-4 border-t border-[var(--border-subtle)]">
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                      {t('explore:filterSheet.type', 'Type')}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {TYPES.map((typeOpt) => {
                        const active = selectedType === typeOpt;
                        const label = typeOpt === 'All Types' ? t('common:all', 'All') : typeOpt;
                        return (
                          <button
                            key={`type_pill_${typeOpt}`}
                            type="button"
                            onClick={() => setSelectedType(typeOpt)}
                            aria-pressed={active}
                            className={`min-h-[44px] min-w-[60px] px-3.5 py-1.5 rounded-full text-xs font-semibold border shrink-0 transition-transform duration-150 active:scale-[0.97] tab-pill-transition motion-reduce:transition-none cursor-pointer ${
                              active
                                ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-hover)] font-bold'
                                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                      {t('explore:filterSheet.releaseStatus', 'Release Status')}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {STATUSES.map((statusOpt) => {
                        const active = selectedStatus === statusOpt;
                        const statusKeyMap: Record<string, string> = {
                          Airing: 'explore:filterSheet.statuses.airing',
                          Completed: 'explore:filterSheet.statuses.completed',
                          Upcoming: 'explore:filterSheet.statuses.upcoming',
                        };
                        const label =
                          statusOpt === 'All Status'
                            ? t('common:all', 'All')
                            : t(statusKeyMap[statusOpt] || statusOpt, statusOpt);
                        return (
                          <button
                            key={`status_pill_${statusOpt}`}
                            type="button"
                            data-testid={`release-status-pill-${statusOpt.toLowerCase().replace(/\s+/g, '-')}`}
                            onClick={() => setSelectedStatus(statusOpt)}
                            aria-pressed={active}
                            className={`min-h-[44px] min-w-[60px] px-3.5 py-1.5 rounded-full text-xs font-semibold border shrink-0 transition-transform duration-150 active:scale-[0.97] tab-pill-transition motion-reduce:transition-none cursor-pointer ${
                              active
                                ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-hover)] font-bold'
                                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </section>

                {/* 5. GENRE (Interactive Chip Selector + Inline Quick Filter — NO select dropdown) */}
                <section className="space-y-2.5 pt-4 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                      {t('explore:filterSheet.genre', 'Genre')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsAllGenresExpanded((prev) => !prev)}
                      className="text-xs font-semibold text-[var(--accent-primary)] hover:text-[var(--accent-hover)] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>{isAllGenresExpanded ? 'Compact row' : 'Expand all'}</span>
                      {isAllGenresExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  {/* Optional Inline Genre Search */}
                  <div className="relative flex items-center">
                    <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-3 pointer-events-none" />
                    <input
                      type="text"
                      value={genreSearchQuery}
                      onChange={(e) => setGenreSearchQuery(e.target.value)}
                      placeholder="Filter genres (e.g. Action, Isekai, Romance)..."
                      aria-label="Filter genres"
                      className="w-full h-[44px] min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] rounded-xl pl-9 pr-12 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors duration-180"
                    />
                    {genreSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setGenreSearchQuery('')}
                        aria-label="Clear genre filter"
                        className="absolute right-0.5 w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div
                    className={
                      isAllGenresExpanded || genreSearchQuery.trim().length > 0
                        ? 'flex flex-wrap gap-1.5'
                        : 'flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5'
                    }
                  >
                    {filteredGenreOptions.map((genreOpt) => {
                      const active = selectedGenre === genreOpt;
                      const label = genreOpt === 'All Genres' ? 'All' : genreOpt;
                      return (
                        <button
                          key={`genre_chip_${genreOpt}`}
                          type="button"
                          onClick={() => setSelectedGenre(genreOpt)}
                          aria-pressed={active}
                          className={`min-h-[44px] min-w-[56px] px-3.5 py-1.5 rounded-full text-xs font-semibold border shrink-0 transition-transform duration-150 active:scale-[0.97] tab-pill-transition motion-reduce:transition-none cursor-pointer ${
                            active
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-hover)] font-bold'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                    {filteredGenreOptions.length === 1 && genreSearchQuery.trim() && (
                      <span className="text-xs text-[var(--text-secondary)] py-2 px-1">
                        No matching genres for &ldquo;{genreSearchQuery.trim()}&rdquo;
                      </span>
                    )}
                  </div>
                </section>

                {/* 6. DUB AVAILABILITY & VERIFICATION (Grouped Eclipse Card with iOS-Style Switches) */}
                <section className="space-y-2.5 pt-4 border-t border-[var(--border-subtle)]">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                    {t('explore:filterSheet.dubAvailability', 'Dub Availability')}
                  </div>
                  <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] overflow-hidden">
                    {[
                      {
                        key: 'verifiedOnly',
                        label: t('explore:filterSheet.verifiedOnly', 'Verified availability only'),
                        description: 'Confirmed Indian regional audio & streaming metadata',
                        checked: verifiedOnly,
                        toggle: () => setVerifiedOnly((prev) => !prev),
                      },
                      {
                        key: 'fullyDubbedOnly',
                        label: t('explore:filterSheet.fullyDubbedOnly', 'Fully dubbed seasons only'),
                        description: 'Exclude incomplete or partial-episode dub runs',
                        checked: fullyDubbedOnly,
                        toggle: () => setFullyDubbedOnly((prev) => !prev),
                      },
                    ].map((row) => (
                      <button
                        key={row.key}
                        type="button"
                        role="switch"
                        aria-checked={row.checked}
                        onClick={row.toggle}
                        className="w-full min-h-[56px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-surface)]/35 transition-colors duration-180 motion-reduce:transition-none cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[var(--text-primary)]">
                            {row.label}
                          </div>
                          <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                            {row.description}
                          </div>
                        </div>
                        <span
                          aria-hidden="true"
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-180 motion-reduce:transition-none ${
                            row.checked
                              ? 'bg-[var(--accent-primary)] border-[var(--accent-hover)]'
                              : 'bg-[var(--bg-surface)] border-[var(--border-subtle)]'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 rounded-full shadow-sm transition-transform duration-180 motion-reduce:transition-none ${
                              row.checked
                                ? 'translate-x-5 bg-[var(--accent-on-primary)]'
                                : 'translate-x-1 bg-[var(--text-secondary)]'
                            }`}
                          />
                        </span>
                      </button>
                    ))}
                  </div>
                </section>

                {/* 7. EPISODE LENGTH & MINIMUM CATALOG SCORE */}
                <section className="space-y-4 pt-4 border-t border-[var(--border-subtle)]">
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                      Episode Length
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {EPISODE_LENGTH_OPTIONS.map((opt) => {
                        const active = episodeLength === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setEpisodeLength(opt.id)}
                            aria-pressed={active}
                            className={`min-h-[40px] px-3.5 py-2 rounded-full text-xs font-semibold border transition-all duration-180 motion-reduce:transition-none cursor-pointer ${
                              active
                                ? 'bg-[var(--accent-primary)] border-[var(--accent-hover)] text-[var(--accent-on-primary)] font-bold'
                                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="smart-filter-min-rating"
                        className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5"
                      >
                        <Star className="w-4 h-4 text-[#F9C876] fill-[#F9C876]" />
                        <span>Minimum Catalog Score</span>
                      </label>
                      <span className="text-xs font-bold text-[#F9C876] bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2.5 py-0.5 rounded-full tabular-nums">
                        {minRating > 0 ? `${minRating.toFixed(1)} / 10` : 'Any Score'}
                      </span>
                    </div>
                    <input
                      id="smart-filter-min-rating"
                      type="range"
                      min={0}
                      max={10}
                      step={0.5}
                      value={minRating}
                      onChange={(e) => setMinRating(parseFloat(e.target.value))}
                      className="w-full accent-[var(--accent-primary)] cursor-pointer h-2 bg-[var(--bg-surface)] rounded-lg"
                    />
                  </div>
                </section>
              </div>

              {/* Sticky Bottom Action Bar: Ghost Reset + Prominent #B49AF8 Show results (N) */}
              <div
                className="shrink-0 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] px-4 sm:px-5 py-3 flex items-center gap-3"
                style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 0.75rem)' }}
              >
                <button
                  type="button"
                  onClick={handleClearAllFilters}
                  className="min-h-[46px] px-4 rounded-xl text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] border border-transparent hover:border-[var(--border-subtle)] transition-colors duration-180 motion-reduce:transition-none cursor-pointer inline-flex items-center justify-center gap-1.5 shrink-0"
                >
                  <span>{t('explore:filterSheet.resetFilters', 'Reset')}</span>
                  {totalResettableFilterCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-bold text-[var(--accent-hover)] tabular-nums">
                      {totalResettableFilterCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  aria-label="Apply Filters"
                  onClick={() => setIsSmartFilterOpen(false)}
                  className="min-h-[46px] flex-1 px-5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-sm font-bold transition-colors duration-180 motion-reduce:transition-none cursor-pointer inline-flex items-center justify-center tabular-nums"
                >
                  {t('explore:filterSheet.showResultsCount', {
                    count: formatLocaleNumber(totalCatalogCount, uiLocale),
                    defaultValue: `Show results (${totalCatalogCount})`,
                  })}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Selected Active Filters as Removable 40-44px Chips above the Anime Grid */}
        {(activeFilterChips.length > 0 || isWatchTogetherActive) && (
          <div
            data-testid="active-filter-chips"
            className="flex flex-wrap items-center gap-1.5 pt-0.5"
          >
            <span className="text-xs font-bold text-[var(--text-secondary)] mr-1">
              {isResetLoading
                ? (effectiveSearch || '').trim()
                  ? 'Searching...'
                  : 'Filtering...'
                : `${totalCatalogCount} ${totalCatalogCount === 1 ? 'match' : 'matches'}:`}
            </span>
            {isWatchTogetherActive && (
              <button
                type="button"
                data-testid="watch-together-active-pill"
                onClick={() => {
                  setWatchTogetherEnabled(false);
                  setWatchTogetherLanguages([]);
                }}
                aria-label="Clear Watch Together languages filter"
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[12px] bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/50 text-xs font-bold text-[var(--accent-hover)] hover:bg-[var(--accent-primary)]/25 transition-colors duration-180 cursor-pointer"
              >
                <span>{`Watch Together: ${watchTogetherLanguages.map((l) => l.slice(0, 2).toUpperCase()).join(' + ')} (AND)`}</span>
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            {activeFilterChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() => handleRemoveChip(chip)}
                aria-label={`Remove filter ${chip.label}`}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--accent-primary)]/40 text-xs font-semibold text-[var(--accent-hover)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)] transition-colors duration-180 cursor-pointer"
              >
                <span>{chip.label}</span>
                <X className="w-3.5 h-3.5" />
              </button>
            ))}
            <button
              type="button"
              onClick={handleShareFilterUrl}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors duration-180 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Share Link</span>
            </button>
            <button
              type="button"
              onClick={handleClearAllFilters}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[12px] bg-[#F87171]/15 border border-[#F87171]/35 text-xs font-semibold text-[#F87171] hover:bg-[#F87171]/25 transition-colors duration-180 cursor-pointer"
            >
              <span>Clear All</span>
            </button>
          </div>
        )}

        {/* 5. NETFLIX / CRUNCHYROLL-STYLE "CONTINUE WATCHING" QUICK-RESUME STRIP */}
        {!(effectiveSearch || '').trim() && (
          <ContinueWatchingStrip
            catalogAnimePool={[
              ...(Array.isArray(savedWatchlistItems) ? savedWatchlistItems : []),
              ...(Array.isArray(displayedAnime) ? displayedAnime : []),
              ...(Array.isArray(catalogList) ? catalogList : []),
              ...(Array.isArray(fullCatalogIndex) ? fullCatalogIndex : []),
            ]}
            watchlistIds={watchlist}
            isAuthenticated={isAuthenticated}
            userId={userId}
            onSelectCatalogAnime={(anime) => handleSelectAnimeWithScrollSave(anime)}
            onOpenLibrary={(section) => onOpenLibrary?.(section)}
            onShowToast={(msg, type) => {
              if (type === 'error') toast.error('Watch Progress', msg);
              else if (type === 'info') toast.info('Watch Progress', msg);
              else toast.success('Continue Watching', msg);
            }}
          />
        )}

        {/* 6. ADMIN-CONTROLLED, ZERO-EXTRA-D1-READ "STARTER COLLECTIONS" STRIP */}
        {!(effectiveSearch || '').trim() && (() => {
          const scPayload =
            liveStarterCollectionsOverride || catalogSummary?.starterCollections || null;
          const scConfig = scPayload?.config ?? DEFAULT_STARTER_COLLECTIONS_CONFIG;
          const scServerCounts = resolveServerStarterCollectionCounts(scPayload, selectedLanguage);
          return (
            <>
              <StarterCollectionsStrip
                catalogAnimePool={hasFullCatalogIndex ? fullCatalogIndex : []}
                config={scConfig}
                serverCounts={scServerCounts}
                preferredLanguage={selectedLanguage}
                activeCollection={activeStarterCollection}
                onSelectCollection={(colId) => setActiveStarterCollection(colId)}
              />

              {activeStarterCollection && scConfig.enabled !== false && (
                <div
                  data-testid="active-starter-collection-banner"
                  className="mt-1.5 flex items-center justify-between gap-2 px-3 py-2 rounded-[11px] bg-[var(--accent-primary)]/10 border border-[var(--accent-primary)]/35 text-[12px]"
                >
                  <span className="font-bold text-[var(--text-primary)] truncate">
                    Playlist:{' '}
                    <span className="text-[var(--accent-hover)]">
                      {scConfig.collections.find((c) => c.id === activeStarterCollection)?.label}
                    </span>{' '}
                    <span className="text-[var(--text-secondary)] font-semibold tabular-nums">
                      ({displayedAnime.length})
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveStarterCollection(null)}
                    className="text-[11px] font-bold text-[var(--accent-primary)] hover:underline cursor-pointer shrink-0"
                  >
                    Show All
                  </button>
                </div>
              )}
            </>
          );
        })()}
      </div>

      {/* FOR YOU METADATA BANNER */}
      {!(effectiveSearch || '').trim() && feedView === 'foryou' && (
        <div className="mt-2.5 mb-1">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[12px] p-3 flex items-center gap-3">
            <Sparkles className="w-4 h-4 text-[#F9C876] shrink-0" />
            <div>
              <div className="text-xs font-bold text-[var(--text-primary)]">Curated For You • Indian Regional Dubs</div>
              <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                Tailored to your preferred Tamil, Telugu, Hindi &amp; Malayalam anime dubs.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. POSTER-FIRST ANIME CATALOG GRID (Hybrid Infinite Scroll) */}
      <div ref={gridTopRef} className="pt-1.5 lg:pt-2">
        {/* Single Clean Catalog Count Indicator (mobile/tablet only; desktop shows inline next to Filters) */}
        <div className="flex lg:hidden items-center justify-between gap-2 mb-1">
          <div className="flex items-center space-x-1.5 text-[11px] leading-4 min-w-0">
            <span
              data-testid="catalog-count-indicator"
              className="text-[var(--text-secondary)] truncate"
            >
              {catalogStatus === 'error' || catalogStatus === 'offline' ? (
                <span className="text-[#F87171] font-semibold">
                  {catalogStatus === 'offline' ? 'Offline — unable to reach catalog' : 'Unable to load catalog'}
                </span>
              ) : isResetLoading ? (
                <span>
                  {(effectiveSearch || '').trim()
                    ? 'Searching titles...'
                    : t('explore:loadingCatalog', 'Loading catalog...')}
                </span>
              ) : displayedAnime.length > 0 ? (
                <span className="tabular-nums font-medium">
                  {`Showing ${formatLocaleNumber(displayedShownCount, uiLocale)} of ${formatLocaleNumber(totalCatalogCount, uiLocale)} titles`}
                </span>
              ) : (
                <span className="tabular-nums">
                  {`Showing ${formatLocaleNumber(0, uiLocale)} titles`}
                </span>
              )}
            </span>
          </div>
        </div>

        {isResetLoading ? (
          <div className="space-y-4">
            <SkeletonGrid count={12} />
          </div>
        ) : catalogStatus === 'error' || catalogStatus === 'offline' ? (
          <div
            role="alert"
            data-testid="catalog-error-banner"
            className="p-6 sm:p-8 rounded-[12px] bg-[var(--bg-surface)] border border-[#F87171]/40 text-center space-y-3 max-w-xl mx-auto my-4"
          >
            <div className="w-12 h-12 rounded-[12px] bg-[#F87171]/15 border border-[#F87171]/30 text-[#F87171] flex items-center justify-center mx-auto">
              {catalogStatus === 'offline' ? (
                <WifiOff className="w-6 h-6" />
              ) : (
                <AlertTriangle className="w-6 h-6" />
              )}
            </div>
            <h3 className="text-base font-bold text-[var(--text-primary)]">
              {catalogStatus === 'offline' ? 'You are currently offline' : 'Failed to load anime catalog'}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto leading-relaxed">
              {catalogError || 'The catalog service could not be reached. Please check your connection and retry.'}
            </p>
            <div className="pt-1">
              <Button
                variant="danger"
                size="md"
                onClick={() => fetchCatalogBatch(1, 'reset')}
                leftIcon={<RefreshCw className="w-4 h-4" />}
              >
                {t('common:retry', 'Retry')}
              </Button>
            </div>
          </div>
        ) : displayedAnime.length === 0 ? (
          <div className="text-center py-12 bg-[var(--bg-surface)] rounded-[12px] border border-[var(--border-subtle)] space-y-3 px-4">
            <p className="text-[var(--text-primary)] text-sm font-semibold">
              {t('explore:noAnimeMatchesTitle', 'No anime matches your selected filters.')}
            </p>
            <p className="text-[var(--text-secondary)] text-xs">
              {t('explore:noAnimeMatchesSubtitle', 'Try clearing a language, platform, or search filter.')}
            </p>
            <div className="pt-1">
              <Button
                variant="primary"
                size="md"
                onClick={handleClearAllFilters}
              >
                {t('explore:resetAllFilters', 'Reset All Filters')}
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* Responsive Grid: Mobile (<768px) = 2 cols, Tablet (768-1023px) = 3-4 cols, Desktop (1024px+) = 5-6 cols */}
            <div
              data-testid="explore-infinite-grid"
              className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4 lg:gap-5"
            >
              {displayedAnime.map((anime, idx) => {
                const isWatchlisted = watchlist.map(Number).includes(Number(anime.id));
                return (
                  <AnimeCard
                    key={`catalog_anime_${anime.id}`}
                    anime={anime}
                    index={idx}
                    priority={idx < 4}
                    priorityPlatform={
                      selectedPlatform && !selectedPlatform.toLowerCase().startsWith('all')
                        ? selectedPlatform
                        : activeSubscriptionPlatforms[0] || null
                    }
                    priorityPlatforms={activeSubscriptionPlatforms}
                    activeDubLanguage={
                      isWatchTogetherActive
                        ? watchTogetherLanguages[0] || selectedLanguage
                        : selectedLanguage
                    }
                    onSelect={(a) => handleSelectAnimeWithScrollSave(a as any)}
                    isBookmarked={isWatchlisted}
                    onToggleBookmark={onToggleWatchlist}
                    onToggleLike={handleLike}
                    onToggleUpvote={handleUpvote}
                  />
                );
              })}

              {/* Matching 2:3 Eclipse Dark skeleton cards (#191C29) appended while loading next batch */}
              {isFetchingNextPage &&
                Array.from({ length: 6 }).map((_, sIdx) => (
                  <div
                    key={`infinite_skeleton_${sIdx}`}
                    data-testid="infinite-scroll-skeleton-card"
                    className="flex flex-col rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-hidden"
                    aria-hidden="true"
                  >
                    <div className="aspect-[2/3] w-full bg-[var(--bg-elevated)] animate-pulse motion-reduce:animate-none" />
                    <div className="p-2.5 sm:p-3 space-y-2">
                      <div className="h-4 w-5/6 rounded-md bg-[var(--bg-elevated)] animate-pulse motion-reduce:animate-none" />
                      <div className="h-3.5 w-3/5 rounded-md bg-[var(--bg-elevated)] animate-pulse motion-reduce:animate-none" />
                      <div className="pt-1.5 border-t border-[var(--border-subtle)]/70 flex items-center justify-between">
                        <div className="h-3 w-16 rounded bg-[var(--bg-elevated)] animate-pulse motion-reduce:animate-none" />
                        <div className="h-3 w-12 rounded bg-[var(--bg-elevated)] animate-pulse motion-reduce:animate-none" />
                      </div>
                    </div>
                  </div>
                ))}
            </div>

            {/* Hybrid Infinite Scroll Footer States */}
            <div className="mt-8 pt-6 border-t border-[var(--border-subtle)] flex flex-col items-center justify-center gap-3">
              {/* 1. Loading Next Batch Indicator */}
              {isFetchingNextPage && (
                <div
                  data-testid="infinite-scroll-loading"
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-secondary)]"
                >
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)] shrink-0" />
                  <span>{t('explore:autoLoadingNextBatch', 'Automatically loading next batch...')}</span>
                </div>
              )}

              {/* 2. Next-Batch Error Strip (keeps already-loaded anime intact + 44px Retry button) */}
              {appendError && !isFetchingNextPage && (
                <div
                  role="alert"
                  data-testid="infinite-scroll-error"
                  className="w-full max-w-xl px-4 py-3 rounded-[12px] bg-[var(--bg-surface)] border border-[#F87171]/40 flex flex-col sm:flex-row items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 text-xs text-[var(--text-primary)] text-center sm:text-left">
                    <AlertTriangle className="w-4 h-4 text-[#F87171] shrink-0" />
                    <span>{appendError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleRetryNextBatch}
                    className="h-[44px] min-h-[44px] px-4 rounded-[12px] bg-[var(--bg-elevated)] border border-[#F87171]/50 hover:border-[#F87171] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors duration-180 cursor-pointer shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-[#F87171]" />
                    <span>{t('common:retry', 'Retry')}</span>
                  </button>
                </div>
              )}

              {/* 3. Pause After 48 Anime Cycle: Manual "Load more anime" Button */}
              {!isFetchingNextPage && !appendError && paginationMeta.hasNextPage && isCyclePaused && (
                <div
                  data-testid="infinite-scroll-cycle-pause"
                  className="flex flex-col items-center gap-2 text-center"
                >
                  <button
                    type="button"
                    onClick={handleLoadMoreManual}
                    className="h-[44px] min-h-[44px] px-6 py-2.5 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-sm font-bold text-[var(--text-primary)] inline-flex items-center justify-center gap-2 transition-colors duration-180 motion-reduce:transition-none cursor-pointer"
                  >
                    <span>{t('explore:loadMoreAnime', 'Load more anime')}</span>
                  </button>
                  <span className="text-xs text-[var(--text-secondary)]">
                    {t('explore:manualContinuationHelper', 'Manual continuation after 48 titles')}
                  </span>
                </div>
              )}

              {/* 4. End of Catalog Indicator */}
              {!isFetchingNextPage && !appendError && !paginationMeta.hasNextPage && displayedAnime.length > 0 && (
                <div
                  data-testid="infinite-scroll-end"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-secondary)]"
                >
                  <CheckCircle2 className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                  <span>{t('explore:allCaughtUp', "You're all caught up")}</span>
                </div>
              )}

              {/* IntersectionObserver Sentinel (500px rootMargin prefetch trigger) */}
              <div
                ref={loadMoreSentinelRef}
                data-testid="infinite-scroll-sentinel"
                className="w-full h-1 pointer-events-none"
                aria-hidden="true"
              />

              {/* Screen-reader accessible keyboard pagination fallback (no visible counter) */}
              {paginationMeta.totalPages > 1 && (
                <nav aria-label="Catalog pagination" className="sr-only">
                  <button
                    type="button"
                    aria-label="Previous page"
                    disabled={paginationMeta.currentPage <= 1}
                    onClick={() => fetchCatalogBatch(Math.max(1, paginationMeta.currentPage - 1), 'reset')}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    aria-label="Next page"
                    disabled={paginationMeta.currentPage >= paginationMeta.totalPages}
                    onClick={() =>
                      fetchCatalogBatch(
                        Math.min(paginationMeta.totalPages, paginationMeta.currentPage + 1),
                        'manual'
                      )
                    }
                  >
                    Next
                  </button>
                </nav>
              )}
            </div>
          </>
        )}
      </div>



      {/* Recently Viewed Row (kept below catalog on Homepage so cards show above the fold) */}
      {recentlyViewed && recentlyViewed.length > 0 && (
        <div className="mt-8">
          <Suspense fallback={null}>
            <RecentlyViewedRow
              items={recentlyViewed}
              onSelectAnime={(a) => handleSelectAnimeWithScrollSave(a as any)}
              onClear={onClearRecentlyViewed || (() => {})}
              onRemoveItem={onRemoveRecentlyViewedItem}
              watchlist={watchlist}
              onToggleWatchlist={onToggleWatchlist}
            />
          </Suspense>
        </div>
      )}

      {/* Floating 44x44px Circular Back to Top Button (Safely above mobile bottom navigation bar) */}
      {showBackToTop && (
        <button
          type="button"
          onClick={handleScrollToTop}
          aria-label="Back to top"
          data-testid="explore-back-to-top"
          className="fixed bottom-20 md:bottom-6 right-4 z-40 w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-[var(--accent-primary)] shadow-xl flex items-center justify-center transition-all duration-180 motion-reduce:transition-none cursor-pointer"
        >
          <ArrowUp className="w-5 h-5" />
        </button>
      )}

      <VoiceVisualizer
        isListening={voiceSearch.isListening}
        transcript={voiceSearch.transcript}
        languageLabel={voiceSearch.speechLang}
        onClose={voiceSearch.stopListening}
      />
      <MicPermissionBottomSheet
        isOpen={voiceSearch.showPermissionSheet}
        isPermanentlyBlocked={voiceSearch.isPermanentlyBlocked}
        onClose={voiceSearch.closePermissionSheet}
        onAllow={voiceSearch.retryPermission}
      />
    </div>
  );
};

export const CatalogView = React.memo(CatalogViewComponent);
