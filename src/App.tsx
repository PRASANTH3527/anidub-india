import React, { useState, useEffect, useCallback, useMemo, useRef, Suspense, lazy } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Navbar } from './components/Navbar';
import { isAdminWorkspaceRoute } from './utils/adminShellLayout';
import { CatalogView } from './components/CatalogView';
import { shouldLoadFullCatalogIndex } from './utils/catalogLoadingPolicy';
import { ShieldCheck, Loader2, LogOut, ShieldAlert } from 'lucide-react';
import { cloudflareApi } from './services/cloudflareApi';
import { getCloudflareUrl } from './config/cloudflare';
import { AniDubLogo } from './components/AniDubLogo';
import { useUser, useAuth, useClerk, SignIn, getClerkSessionToken } from './lib/clerk';
import { isAuthorizedClerkAdmin } from './utils/auth';
import {
  findMissingAnimeIds,
  mergeGuestAndServerWatchlist,
  normalizeWatchlistIds,
  readWatchlistFromStorage,
  readWatchlistOwner,
  resolveHydratedAnimeList,
  toggleWatchlistIdLocally,
  writeWatchlistToStorage,
} from './utils/watchlist';
import {
  buildAnimeSeoMeta,
  buildDefaultSeoMeta,
  buildLanguageSeoMeta,
  buildRouteSeoMeta,
  getLanguageSlug,
  parseLanguageFromPath,
  resolveActiveSiteOrigin,
  updateDocumentSeoMeta,
} from './utils/seoMeta';
import { normalizeLanguageName } from './utils/languages';
import { useLanguage } from './context/LanguageContext';
import {
  readMySubscriptions,
  writeMySubscriptions,
  readMySubscriptionsEnabled,
  writeMySubscriptionsEnabled,
} from './utils/ottHub';
import {
  getActiveAccountId,
  normalizeAccountId,
  readScopedJson,
  removeScopedKey,
  transitionAccountStorage,
  writeScopedJson,
} from './utils/accountIsolation';
import {
  clearUnscopedProgressMirrorKeys,
  hydrateProgressToStorage,
  mergeGuestAndServerProgress,
  readLocalProgressSnapshot,
  WATCHLIST_RESTORED_EVENT,
  watchlistStatusToLibraryStatus,
} from './utils/progressBackup';
import {
  resetCloudSyncStatus,
  setCloudSyncStatus,
} from './utils/watchProgressSync';
import { setAnimeLibraryStatus } from './utils/libraryStatus';
import { OfflineIndicator } from './components/PWAInstallButton';
import { PwaInstallBanner } from './components/PwaInstallBanner';
import {
  parseDubHubPath,
  buildDubHubSeoMeta,
  type ParsedDubHubRoute,
} from './utils/dubHubs';
import { PageViewSkeleton, DetailModalSkeleton } from './components/SkeletonGrid';
import { Button } from './components/ui/Button';
import { useToast } from './components/Toast';
import { ThemeSwitcher } from './components/appearance/ThemeSwitcher';
import { LanguageSelector } from './components/i18n/LanguageSelector';
import {
  recordAnimeAffinityAction,
  recordAnimeDetailView,
  type ExploreActiveFilters,
} from './utils/tasteEngine';

const ViewLoadingFallback: React.FC<{ tab?: string }> = ({ tab }) => (
  <PageViewSkeleton tab={tab} />
);

const ModalLoadingFallback = () => <DetailModalSkeleton />;

// Code-split heavy, below-the-fold, and non-critical views using React.lazy
const GodModeTracker = lazy(() => import('./components/GodModeTracker').then(m => ({ default: m.GodModeTracker })));
const FeedbackSection = lazy(() => import('./components/FeedbackSection').then(m => ({ default: m.FeedbackSection })));
const AdminDashboard = lazy(() => import('./components/AdminDashboard').then(m => ({ default: m.AdminDashboard })));
const AnimeDetailPage = lazy(() => import('./components/AnimeDetailPage').then(m => ({ default: m.AnimeDetailPage })));
const RouletteModal = lazy(() => import('./components/RouletteModal').then(m => ({ default: m.RouletteModal })));
const CreateCollectionModal = lazy(() => import('./components/CreateCollectionModal').then(m => ({ default: m.CreateCollectionModal })));
const DubInfoModal = lazy(() => import('./components/DubInfoModal').then(m => ({ default: m.DubInfoModal })));
const WatchlistView = lazy(() => import('./components/WatchlistView').then(m => ({ default: m.WatchlistView })));
const WeeklyScheduleView = lazy(() => import('./components/WeeklyScheduleView').then(m => ({ default: m.WeeklyScheduleView })));
const ProfileView = lazy(() => import('./components/ProfileView').then(m => ({ default: m.ProfileView })));
const AnimeTierListMaker = lazy(() => import('./components/AnimeTierListMaker').then(m => ({ default: m.AnimeTierListMaker })));
const RecommendationSystem = lazy(() => import('./components/RecommendationSystem').then(m => ({ default: m.RecommendationSystem })));
const CommunityChatView = lazy(() => import('./components/CommunityChatView').then(m => ({ default: m.CommunityChatView })));
const LanguageLandingView = lazy(() => import('./components/LanguageLandingView').then(m => ({ default: m.LanguageLandingView })));
const SeoDubHubView = lazy(() => import('./components/SeoDubHubView').then(m => ({ default: m.SeoDubHubView })));
const LegalPage = lazy(() => import('./components/LegalPage').then(m => ({ default: m.LegalPage })));
const CompareAnimeModal = lazy(() => import('./components/CompareAnimeModal').then(m => ({ default: m.CompareAnimeModal })));
const CommandPaletteModal = lazy(() => import('./components/CommandPaletteModal').then(m => ({ default: m.CommandPaletteModal })));



export default function App() {
  const { language: uiLocale } = useLanguage();
  const [activeTab, setActiveTab] = useState(() => {
    if (typeof window === 'undefined') return 'explore';
    const p = window.location.pathname;
    if (p === '/personal-tracker' || p === '/watchlist' || p === '/library') return 'watchlist';
    if (p === '/profile') return 'profile';
    if (p === '/schedule') return 'schedule';
    if (p === '/chat' || p.startsWith('/u/')) return 'chat';
    if (parseDubHubPath(p)) return 'dubhub';
    if (parseLanguageFromPath(p)) return 'language';
    return 'explore';
  });
  const [selectedSeoLanguage, setSelectedSeoLanguage] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const parsed = parseLanguageFromPath(window.location.pathname);
    return parsed ? parsed.language : null;
  });
  const [activeDubHubRoute, setActiveDubHubRoute] = useState<ParsedDubHubRoute | null>(() => {
    if (typeof window === 'undefined') return null;
    return parseDubHubPath(window.location.pathname);
  });
  const [feedView, setFeedView] = useState('library');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentLang, setCurrentLang] = useState<string>(() => {
    return localStorage.getItem('cf_anime_lang') || 'en';
  });

  useEffect(() => {
    localStorage.setItem('cf_anime_lang', currentLang);
  }, [currentLang]);
  
  // Watchlist state (hydrated from localStorage for guests, or D1 on Clerk sign-in)
  const [watchlist, setWatchlist] = useState<number[]>(() => readWatchlistFromStorage());
  const watchlistRef = useRef<number[]>(watchlist);
  watchlistRef.current = watchlist;
  const prevSignedInRef = useRef<boolean>(false);
  const hydratedUserRef = useRef<string | null>(null);

  // Recently viewed state (account-scoped via accountIsolation.ts)
  const [recentlyViewed, setRecentlyViewed] = useState<any[]>(() => {
    try {
      const parsed = readScopedJson<unknown>('cf_anime_recently_viewed', []);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map((item) =>
          item && typeof item === 'object'
            ? item
            : Number.isInteger(Number(item)) && Number(item) > 0
              ? { id: Number(item) }
              : null
        )
        .filter(Boolean);
    } catch {
      return [];
    }
  });

  const [selectedAnimeId, setSelectedAnimeId] = useState<number | null>(null);
  const [selectedAnimeRecord, setSelectedAnimeRecord] = useState<any | null>(null);
  const [deepLinkLoading, setDeepLinkLoading] = useState(false);
  const [deepLinkNotFoundSlug, setDeepLinkNotFoundSlug] = useState<string | null>(null);
  const deepLinkRequestIdRef = useRef(0);

  const [isRouletteOpen, setIsRouletteOpen] = useState(false);
  const [rouletteActiveFilters, setRouletteActiveFilters] = useState<ExploreActiveFilters | undefined>(undefined);
  const [isCollectionOpen, setIsCollectionOpen] = useState(false);
  const [isCompareOpen, setIsCompareOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [compareInitialAnime, setCompareInitialAnime] = useState<any | null>(null);
  const [catalogList, setCatalogList] = useState<any[]>([]);
  const [fullCatalogIndex, setFullCatalogIndex] = useState<any[]>([]);
  const [isFullCatalogIndexLoading, setIsFullCatalogIndexLoading] = useState<boolean>(false);
  const [fullCatalogIndexError, setFullCatalogIndexError] = useState<boolean>(false);
  const fullCatalogFetchStartedRef = useRef(false);
  const [hydratedByIdList, setHydratedByIdList] = useState<any[]>([]);
  const hydratedByIdFetchedRef = useRef<Set<number>>(new Set());

  // Shared "My Subscriptions" OTT filter state (account-scoped)
  const [mySubscriptions, setMySubscriptions] = useState<string[]>(() => readMySubscriptions());
  const [mySubscriptionsEnabled, setMySubscriptionsEnabled] = useState<boolean>(() =>
    readMySubscriptionsEnabled()
  );

  const handleToggleSubscriptionPlatform = useCallback((platformId: string) => {
    setMySubscriptions((prev) => {
      const exists = prev.includes(platformId);
      const next = exists ? prev.filter((p) => p !== platformId) : [...prev, platformId];
      const saved = writeMySubscriptions(next);
      // Auto-enable filter when user picks their first OTT platform
      if (!exists && prev.length === 0) {
        setMySubscriptionsEnabled(writeMySubscriptionsEnabled(true));
      }
      if (saved.length === 0) {
        setMySubscriptionsEnabled(writeMySubscriptionsEnabled(false));
      }
      return saved;
    });
  }, []);

  const handleToggleMySubscriptionsEnabled = useCallback((enabled: boolean) => {
    setMySubscriptionsEnabled(writeMySubscriptionsEnabled(enabled));
  }, []);

  const handleClearSubscriptions = useCallback(() => {
    setMySubscriptions(writeMySubscriptions([]));
    setMySubscriptionsEnabled(writeMySubscriptionsEnabled(false));
  }, []);

  const ensureFullCatalogIndex = useCallback(async () => {
    if (fullCatalogFetchStartedRef.current) return;
    fullCatalogFetchStartedRef.current = true;
    setIsFullCatalogIndexLoading(true);
    setFullCatalogIndexError(false);
    try {
      const items = await cloudflareApi.fetchCatalogIndex();
      if (Array.isArray(items) && items.length > 0) {
        setFullCatalogIndex(items);
      } else {
        fullCatalogFetchStartedRef.current = false;
        setFullCatalogIndexError(true);
      }
    } catch {
      fullCatalogFetchStartedRef.current = false;
      setFullCatalogIndexError(true);
    } finally {
      setIsFullCatalogIndexLoading(false);
    }
  }, []);

  // Global Desktop Command Palette shortcuts (Cmd/Ctrl + K toggles; / opens when not typing)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleGlobalCommandKey = (e: KeyboardEvent) => {
      if (window.location.pathname.startsWith('/admin')) return;
      const keyLower = String(e.key || '').toLowerCase();
      if (e.repeat) return;
      const isCmdK = (e.metaKey || e.ctrlKey) && !e.altKey && keyLower === 'k';
      if (isCmdK) {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
        return;
      }
      if (keyLower === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        const tag = String(target?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
          return;
        }
        e.preventDefault();
        setIsCommandPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', handleGlobalCommandKey);
    return () => window.removeEventListener('keydown', handleGlobalCommandKey);
  }, []);

  // Lazy-load lightweight full catalog index strictly on demand (never eagerly on Explore, Schedule, Hub, or Profile)
  useEffect(() => {
    if (
      shouldLoadFullCatalogIndex({
        activeTab,
        feedView,
        isRouletteOpen,
        isCollectionOpen,
        isCompareOpen,
      })
    ) {
      void ensureFullCatalogIndex();
    }
  }, [activeTab, feedView, isRouletteOpen, isCollectionOpen, isCompareOpen, ensureFullCatalogIndex]);

  const effectiveFullCatalog = useMemo(
    () => (fullCatalogIndex.length > 0 ? fullCatalogIndex : catalogList),
    [fullCatalogIndex, catalogList]
  );

  const findLoadedAnimeBySlugOrId = useCallback(
    (slugOrId: string | number) => {
      const target = String(slugOrId).trim();
      const targetLower = target.toLowerCase();
      const pools = [
        selectedAnimeRecord ? [selectedAnimeRecord] : [],
        catalogList,
        fullCatalogIndex,
        hydratedByIdList,
      ];
      for (const pool of pools) {
        const match = pool.find(
          (a: any) =>
            a &&
            (String(a.id) === target ||
              (a.slug && String(a.slug).toLowerCase() === targetLower))
        );
        if (match) return match;
      }
      return null;
    },
    [selectedAnimeRecord, catalogList, fullCatalogIndex, hydratedByIdList]
  );

  const activeAnimeSlug = useMemo(() => {
    if (selectedAnimeId === null || selectedAnimeId === undefined) return undefined;
    const found = findLoadedAnimeBySlugOrId(selectedAnimeId);
    return found?.slug || undefined;
  }, [selectedAnimeId, findLoadedAnimeBySlugOrId]);

  const exploreReturnScrollRef = useRef<number>(0);
  const [initialCommunityHandle, setInitialCommunityHandle] = useState<string | null>(null);
  const [librarySection, setLibrarySection] = useState<'watchlist' | 'personal'>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/personal-tracker'
      ? 'personal'
      : 'watchlist'
  );
  const isDetailRouteActive =
    selectedAnimeId !== null || deepLinkLoading || Boolean(deepLinkNotFoundSlug);

  // Strict Clerk Admin Authentication State & Account Data Isolation Scope
  const { isSignedIn, user: clerkUser } = useUser();
  const { getToken } = useAuth();
  const { signOut: clerkSignOut } = useClerk();
  const activeUserId = isSignedIn && clerkUser?.id ? clerkUser.id : null;
  const prevAccountScopeRef = useRef<string>(getActiveAccountId());

  // Enforce strict per-account storage isolation on sign-in, account switch, and logout
  useEffect(() => {
    const nextScope = normalizeAccountId(activeUserId);
    const prevScope = prevAccountScopeRef.current;

    if (prevScope !== nextScope) {
      transitionAccountStorage(prevScope, nextScope, {
        purgePreviousUserScopedKeys: false,
      });
      prevAccountScopeRef.current = nextScope;

      // Re-hydrate scoped client state immediately so previous account data never leaks
      const scopedRecent = readScopedJson<unknown>('cf_anime_recently_viewed', [], activeUserId);
      setRecentlyViewed(Array.isArray(scopedRecent) ? scopedRecent : []);
      setMySubscriptions(readMySubscriptions(activeUserId));
      setMySubscriptionsEnabled(readMySubscriptionsEnabled(activeUserId));
    }
  }, [activeUserId]);

  const isClientClerkAdmin = Boolean(isSignedIn && clerkUser && isAuthorizedClerkAdmin(clerkUser));
  const [isServerClerkAdmin, setIsServerClerkAdmin] = useState<boolean>(false);
  const isClerkAdmin = isClientClerkAdmin || isServerClerkAdmin;

  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState<boolean>(isClerkAdmin);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [isDubModalOpen, setIsDubModalOpen] = useState(false);
  const [adminAuthError, setAdminAuthError] = useState<string>('');
  const [adminPasswordLoading, setAdminPasswordLoading] = useState(false);
  const [isCatalogLoading, setIsCatalogLoading] = useState(true);

  const handleOpenCompare = useCallback(
    (initialAnime?: any | null) => {
      setCompareInitialAnime(initialAnime || null);
      setSelectedAnimeId(null);
      setSelectedAnimeRecord(null);
      setIsCompareOpen(true);
      void ensureFullCatalogIndex();
    },
    [ensureFullCatalogIndex]
  );

  const { showToast } = useToast();

  const handleAppToast = useCallback(
    (msg: string, type: 'success' | 'info' | 'error' = 'info') => {
      showToast(
        type === 'error' ? 'Notice' : type === 'success' ? 'Done' : 'AniDub India',
        msg,
        type === 'error' ? 'warning' : type
      );
    },
    [showToast]
  );

  const currentUserSummary = useMemo(() => {
    if (!isSignedIn || !clerkUser) return null;
    const email = clerkUser.primaryEmailAddress?.emailAddress || '';
    return {
      id: clerkUser.id,
      name: clerkUser.fullName || clerkUser.username || email.split('@')[0] || 'Member',
      email,
      avatar: clerkUser.imageUrl,
      isAdmin: isClerkAdmin,
    };
  }, [isSignedIn, clerkUser, isClerkAdmin]);

  const handleNavigateTab = useCallback((nextTab: string) => {
    const isPersonalTracker = nextTab === 'personal-tracker';
    const resolvedTab =
      nextTab === 'home'
        ? 'explore'
        : nextTab === 'dmca'
          ? 'copyright'
          : isPersonalTracker || nextTab === 'library'
            ? 'watchlist'
            : nextTab;

    if (isPersonalTracker) {
      setLibrarySection('personal');
    } else if (nextTab === 'watchlist' || nextTab === 'library') {
      setLibrarySection('watchlist');
    }

    setSelectedAnimeId(null);
    setSelectedAnimeRecord(null);
    setDeepLinkNotFoundSlug(null);
    setDeepLinkLoading(false);
    setActiveTab(resolvedTab);
    if (resolvedTab !== 'language' && resolvedTab !== 'dubhub') {
      setSelectedSeoLanguage(null);
      setActiveDubHubRoute(null);
      if (typeof window !== 'undefined') {
        const pathByTab: Record<string, string> = {
          explore: '/',
          catalog: '/',
          watchlist: isPersonalTracker ? '/personal-tracker' : '/watchlist',
          schedule: '/schedule',
          chat: '/chat',
          tierlist: '/tierlist',
          foryou: '/recommendations',
          recommendations: '/recommendations',
          feedback: '/feedback',
          privacy: '/privacy',
          terms: '/terms',
          copyright: '/dmca',
          profile: '/profile',
          admin: '/admin',
        };
        const targetPath = pathByTab[resolvedTab];
        if (targetPath && window.location.pathname !== targetPath) {
          window.history.pushState({ tab: resolvedTab }, '', targetPath);
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  }, []);

  const handleOpenLegal = useCallback(
    (page: 'privacy' | 'terms' | 'dmca' = 'privacy') => {
      handleNavigateTab(page === 'dmca' ? 'copyright' : page);
    },
    [handleNavigateTab]
  );

  const handleNavigateDubHub = useCallback(
    (path: string) => {
      const parsed = parseDubHubPath(path);
      if (!parsed) return;
      setSelectedAnimeId(null);
      setSelectedAnimeRecord(null);
      setDeepLinkNotFoundSlug(null);
      setActiveDubHubRoute(parsed);
      setSelectedSeoLanguage(parsed.languageLabel);
      setActiveTab('dubhub');
      void ensureFullCatalogIndex();
      if (typeof window !== 'undefined') {
        if (window.location.pathname !== parsed.path) {
          window.history.pushState({ dubHubPath: parsed.path }, '', parsed.path);
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [ensureFullCatalogIndex]
  );

  const handleNavigateLanguage = useCallback(
    (language: string) => {
      const normalized = normalizeLanguageName(language) || 'Hindi';
      const slug = getLanguageSlug(normalized);
      handleNavigateDubHub(`/dubs/${slug}`);
    },
    [handleNavigateDubHub]
  );

  const resolveDeepLinkAnime = useCallback(
    async (slugOrId: string) => {
      const clean = decodeURIComponent(String(slugOrId || '').trim());
      if (!clean) return;

      const localMatch = findLoadedAnimeBySlugOrId(clean);
      if (localMatch && Number(localMatch.id) > 0) {
        setDeepLinkNotFoundSlug(null);
        setDeepLinkLoading(false);
        setSelectedAnimeRecord(localMatch);
        setSelectedAnimeId(Number(localMatch.id));
        if (typeof window !== 'undefined' && localMatch.slug) {
          const canonicalPath = `/anime/${localMatch.slug}`;
          if (window.location.pathname !== canonicalPath) {
            window.history.replaceState({ animeId: localMatch.id, slug: localMatch.slug }, '', canonicalPath);
          }
        }
        return;
      }

      const reqId = ++deepLinkRequestIdRef.current;
      setDeepLinkLoading(true);
      setDeepLinkNotFoundSlug(null);
      try {
        const fetched = await cloudflareApi.getAnimeById(clean);
        if (reqId !== deepLinkRequestIdRef.current) return;
        if (fetched && Number(fetched.id) > 0) {
          const idNum = Number(fetched.id);
          setSelectedAnimeRecord(fetched);
          setSelectedAnimeId(idNum);
          setDeepLinkNotFoundSlug(null);
          setHydratedByIdList((prev) => {
            if (prev.some((item) => Number(item.id) === idNum)) return prev;
            return [fetched, ...prev];
          });
          if (typeof window !== 'undefined' && fetched.slug) {
            const canonicalPath = `/anime/${fetched.slug}`;
            if (window.location.pathname !== canonicalPath) {
              window.history.replaceState({ animeId: idNum, slug: fetched.slug }, '', canonicalPath);
            }
          }
        } else {
          setSelectedAnimeId(null);
          setSelectedAnimeRecord(null);
          setDeepLinkNotFoundSlug(clean);
        }
      } catch {
        if (reqId !== deepLinkRequestIdRef.current) return;
        setSelectedAnimeId(null);
        setSelectedAnimeRecord(null);
        setDeepLinkNotFoundSlug(clean);
      } finally {
        if (reqId === deepLinkRequestIdRef.current) {
          setDeepLinkLoading(false);
        }
      }
    },
    [findLoadedAnimeBySlugOrId]
  );

  // Deep-link and history navigation handler (dedicated full-page route with scroll restoration)
  const handleOpenAnime = useCallback(
    (animeOrId: number | string | { id: number; slug?: string } | null) => {
      setDeepLinkNotFoundSlug(null);
      setDeepLinkLoading(false);

      if (animeOrId === null || animeOrId === undefined) {
        setSelectedAnimeId(null);
        setSelectedAnimeRecord(null);
        if (typeof window !== 'undefined' && window.location.pathname.startsWith('/anime/')) {
          const fallbackPath =
            activeTab === 'dubhub' && activeDubHubRoute
              ? activeDubHubRoute.path
              : activeTab === 'language' && selectedSeoLanguage
                ? `/dubbed-anime/${getLanguageSlug(selectedSeoLanguage)}`
                : '/';
          window.history.pushState(null, '', fallbackPath);
        }
        if (typeof window !== 'undefined') {
          const savedY = exploreReturnScrollRef.current;
          requestAnimationFrame(() => {
            window.scrollTo({ top: savedY, behavior: 'auto' });
          });
        }
        return;
      }

      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/anime/')) {
        exploreReturnScrollRef.current = window.scrollY || 0;
      }

      const scrollPageToTop = () => {
        if (typeof window !== 'undefined') {
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
      };

      if (typeof animeOrId === 'object') {
        const idNum = Number(animeOrId.id);
        const found = findLoadedAnimeBySlugOrId(idNum);
        const resolvedRecord = { ...(found || {}), ...animeOrId };
        const resolvedSlug = resolvedRecord.slug || found?.slug;
        setSelectedAnimeRecord(resolvedRecord);
        setSelectedAnimeId(idNum);
        if (typeof window !== 'undefined') {
          const targetPath = resolvedSlug ? `/anime/${resolvedSlug}` : `/anime/${idNum}`;
          if (window.location.pathname !== targetPath) {
            window.history.pushState({ animeId: idNum, slug: resolvedSlug }, '', targetPath);
          }
        }
        scrollPageToTop();
        return;
      }

      const found = findLoadedAnimeBySlugOrId(animeOrId);
      if (found && Number(found.id) > 0) {
        const idNum = Number(found.id);
        setSelectedAnimeRecord(found);
        setSelectedAnimeId(idNum);
        if (typeof window !== 'undefined') {
          const targetPath = found.slug ? `/anime/${found.slug}` : `/anime/${idNum}`;
          if (window.location.pathname !== targetPath) {
            window.history.pushState({ animeId: idNum, slug: found.slug }, '', targetPath);
          }
        }
        scrollPageToTop();
        return;
      }

      // Not yet in loaded lists: fetch directly from /api/anime/:slugOrId
      if (typeof window !== 'undefined') {
        const targetPath = `/anime/${animeOrId}`;
        if (window.location.pathname !== targetPath) {
          window.history.pushState({ animeId: animeOrId }, '', targetPath);
        }
      }
      scrollPageToTop();
      void resolveDeepLinkAnime(String(animeOrId));
    },
    [findLoadedAnimeBySlugOrId, resolveDeepLinkAnime, activeTab, selectedSeoLanguage]
  );

  // Handle URL deep-links on initial load
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const pathname = window.location.pathname;
    const dubHubMatch = parseDubHubPath(pathname);
    if (dubHubMatch) {
      setActiveDubHubRoute(dubHubMatch);
      setSelectedSeoLanguage(dubHubMatch.languageLabel);
      setActiveTab('dubhub');
      void ensureFullCatalogIndex();
      return;
    }
    const languageMatch = parseLanguageFromPath(pathname);
    if (languageMatch) {
      setSelectedSeoLanguage(languageMatch.language);
      setActiveTab('language');
      return;
    }

    if (pathname.startsWith('/anime/')) {
      const slugOrId = pathname.replace(/^\/anime\//, '').split('/')[0].split('?')[0];
      if (slugOrId) {
        void resolveDeepLinkAnime(slugOrId);
      }
    } else if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      if (isAdminAuthenticated && isClerkAdmin) {
        setActiveTab('admin');
        setIsPasswordModalOpen(false);
      } else {
        setIsPasswordModalOpen(true);
      }
    } else if (pathname === '/explore' || pathname === '/catalog' || pathname === '/home') {
      setActiveTab('explore');
      if (pathname === '/home' && typeof window !== 'undefined') {
        window.history.replaceState(null, '', '/');
      }
    } else if (pathname === '/personal-tracker') {
      setLibrarySection('personal');
      setActiveTab('watchlist');
    } else if (pathname === '/watchlist' || pathname === '/library') {
      setLibrarySection('watchlist');
      setActiveTab('watchlist');
    } else if (pathname === '/schedule') {
      setActiveTab('schedule');
    } else if (pathname === '/privacy' || pathname === '/privacy-policy') {
      setActiveTab('privacy');
    } else if (pathname === '/terms' || pathname === '/terms-of-service') {
      setActiveTab('terms');
    } else if (pathname === '/copyright' || pathname === '/dmca' || pathname === '/takedown') {
      setActiveTab('copyright');
    } else if (pathname === '/feedback') {
      setActiveTab('feedback');
    } else if (pathname === '/compare') {
      setIsCompareOpen(true);
    } else if (pathname === '/submit') {
      setIsDubModalOpen(true);
    } else if (pathname === '/dub-radar' || pathname === '/radar') {
      setActiveTab('explore');
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', '/');
      }
    } else if (pathname === '/dub-requests' || pathname === '/requests') {
      setActiveTab('explore');
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', '/');
      }
    } else if (pathname === '/chat' || pathname === '/hub' || pathname === '/community') {
      setInitialCommunityHandle(null);
      setActiveTab('chat');
    } else if (pathname.startsWith('/u/')) {
      const handleSlug = pathname.replace(/^\/u\//, '').split('/')[0].split('?')[0];
      setInitialCommunityHandle(handleSlug || null);
      setActiveTab('chat');
    } else if (pathname === '/tierlist' || pathname === '/tier-list') {
      setActiveTab('tierlist');
    } else if (pathname === '/recommendations' || pathname === '/for-you') {
      setActiveTab('recommendations');
    } else if (pathname === '/profile') {
      setActiveTab('profile');
    }
  }, [isAdminAuthenticated, ensureFullCatalogIndex]);

  // Handle browser back and forward buttons cleanly (including deep-links outside first 24)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const pathname = window.location.pathname;
      const dubHubMatch = parseDubHubPath(pathname);
      if (dubHubMatch) {
        setSelectedAnimeId(null);
        setSelectedAnimeRecord(null);
        setDeepLinkNotFoundSlug(null);
        setActiveDubHubRoute(dubHubMatch);
        setSelectedSeoLanguage(dubHubMatch.languageLabel);
        setActiveTab('dubhub');
        void ensureFullCatalogIndex();
        return;
      }
      const languageMatch = parseLanguageFromPath(pathname);
      if (languageMatch) {
        setSelectedAnimeId(null);
        setSelectedAnimeRecord(null);
        setDeepLinkNotFoundSlug(null);
        setSelectedSeoLanguage(languageMatch.language);
        setActiveTab('language');
        return;
      }

      if (pathname.startsWith('/anime/')) {
        const slugOrId = pathname.replace(/^\/anime\//, '').split('/')[0].split('?')[0];
        if (slugOrId) {
          void resolveDeepLinkAnime(slugOrId);
        }
      } else {
        setSelectedAnimeId(null);
        setSelectedAnimeRecord(null);
        setDeepLinkNotFoundSlug(null);
        setDeepLinkLoading(false);
        setSelectedSeoLanguage(null);
        if (
          (pathname === '/admin' || pathname.startsWith('/admin/')) &&
          isAdminAuthenticated &&
          isClerkAdmin
        ) {
          setActiveTab('admin');
        } else if (pathname === '/explore' || pathname === '/catalog' || pathname === '/home') {
          setActiveTab('explore');
        } else if (pathname === '/personal-tracker') {
          setLibrarySection('personal');
          setActiveTab('watchlist');
        } else if (pathname === '/watchlist' || pathname === '/library') {
          setLibrarySection('watchlist');
          setActiveTab('watchlist');
        } else if (pathname === '/schedule') {
          setActiveTab('schedule');
        } else if (pathname === '/privacy' || pathname === '/privacy-policy') {
          setActiveTab('privacy');
        } else if (pathname === '/terms' || pathname === '/terms-of-service') {
          setActiveTab('terms');
        } else if (pathname === '/copyright' || pathname === '/dmca' || pathname === '/takedown') {
          setActiveTab('copyright');
        } else if (pathname === '/feedback') {
          setActiveTab('feedback');
        } else if (pathname === '/dub-radar' || pathname === '/radar') {
          setActiveTab('explore');
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', '/');
          }
        } else if (pathname === '/dub-requests' || pathname === '/requests') {
          setActiveTab('explore');
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', '/');
          }
        } else if (pathname === '/compare') {
          setIsCompareOpen(true);
        } else if (pathname === '/submit') {
          setIsDubModalOpen(true);
        } else if (pathname === '/chat' || pathname === '/hub' || pathname === '/community') {
          setInitialCommunityHandle(null);
          setActiveTab('chat');
        } else if (pathname.startsWith('/u/')) {
          const handleSlug = pathname.replace(/^\/u\//, '').split('/')[0].split('?')[0];
          setInitialCommunityHandle(handleSlug || null);
          setActiveTab('chat');
        } else if (pathname === '/tierlist' || pathname === '/tier-list') {
          setActiveTab('tierlist');
        } else if (pathname === '/recommendations' || pathname === '/for-you') {
          setActiveTab('recommendations');
        } else if (pathname === '/profile') {
          setActiveTab('profile');
        } else if (pathname === '/') {
          setActiveTab('explore');
        }
        const savedY = exploreReturnScrollRef.current;
        requestAnimationFrame(() => {
          window.scrollTo({ top: savedY, behavior: 'auto' });
        });
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [resolveDeepLinkAnime, isAdminAuthenticated]);

  // Keep document SEO <title>, <meta>, OpenGraph, and canonical URL synchronized on client transitions
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const origin = resolveActiveSiteOrigin();
    const currentPathname = window.location.pathname || '/';

    if (selectedAnimeId !== null) {
      const matched = findLoadedAnimeBySlugOrId(selectedAnimeId);
      if (matched) {
        updateDocumentSeoMeta(
          buildAnimeSeoMeta(matched, origin, String(matched.slug || selectedAnimeId), {
            locale: uiLocale,
          })
        );
        return;
      }
    }

    if (activeTab === 'dubhub' && activeDubHubRoute) {
      updateDocumentSeoMeta(buildDubHubSeoMeta(activeDubHubRoute, origin));
      return;
    }

    if (activeTab === 'language' && selectedSeoLanguage) {
      updateDocumentSeoMeta(buildLanguageSeoMeta(selectedSeoLanguage, origin));
      return;
    }

    if (activeTab === 'schedule') {
      updateDocumentSeoMeta(buildRouteSeoMeta('/schedule', origin, uiLocale));
      return;
    }

    if (activeTab === 'explore' && currentPathname === '/explore') {
      updateDocumentSeoMeta(buildRouteSeoMeta('/explore', origin, uiLocale));
      return;
    }

    if (activeTab === 'privacy') {
      const base = buildDefaultSeoMeta(origin, uiLocale, '/privacy');
      updateDocumentSeoMeta({
        ...base,
        title: 'Privacy Policy | AniDub India',
        ogTitle: 'Privacy Policy | AniDub India',
        description:
          'Learn how AniDub India handles account preferences, watchlist sync, and privacy as a legal Indian dubbed anime directory.',
        canonicalUrl: `${origin}/privacy`,
        ogType: 'website',
      });
      return;
    }

    if (activeTab === 'terms') {
      const base = buildDefaultSeoMeta(origin, uiLocale, '/terms');
      updateDocumentSeoMeta({
        ...base,
        title: 'Terms of Service | AniDub India',
        ogTitle: 'Terms of Service | AniDub India',
        description:
          'Read the Terms of Service for AniDub India, a legal regional anime dub metadata and OTT discovery directory in India.',
        canonicalUrl: `${origin}/terms`,
        ogType: 'website',
      });
      return;
    }

    if (activeTab === 'copyright') {
      const base = buildDefaultSeoMeta(origin, uiLocale, '/copyright');
      updateDocumentSeoMeta({
        ...base,
        title: 'Copyright & Takedown Policy | AniDub India',
        ogTitle: 'Copyright & Takedown Policy | AniDub India',
        description:
          'AniDub India is a legal OTT discovery directory that does not host video streams. Read our DMCA and copyright takedown policy.',
        canonicalUrl: `${origin}/copyright`,
        ogType: 'website',
      });
      return;
    }

    updateDocumentSeoMeta(buildDefaultSeoMeta(origin, uiLocale, '/'));
  }, [activeTab, activeDubHubRoute, selectedSeoLanguage, selectedAnimeId, findLoadedAnimeBySlugOrId, uiLocale]);

  const fetchCatalogList = useCallback(async () => {
    setIsCatalogLoading(true);
    try {
      const response = await cloudflareApi.fetchCatalog({ page: 1, limit: 24 });
      
      const data = response?.data;
      if (data && Array.isArray(data) && data.length > 0) {
        const approvedOnly = data.filter((item: any) => 
          (item.submissionStatus === 'approved' || item.approval_status === 'approved' || item.is_published === 1)
        );
        setCatalogList(approvedOnly);
      } else {
        setCatalogList([]);
      }
    } catch (err: any) {
      console.warn('[Catalog API Notice]:', err?.message || err);
      setCatalogList([]);
    } finally {
      setIsCatalogLoading(false);
    }
  }, []);

  // Listen for JSON backup restore events from ProfileView / WatchlistView
  useEffect(() => {
    const handleWatchlistRestored = (event: Event) => {
      const detail = (event as CustomEvent<{ watchlistIds?: number[] }>).detail;
      const ids = normalizeWatchlistIds(detail?.watchlistIds || readWatchlistFromStorage());
      watchlistRef.current = ids;
      setWatchlist(ids);
    };
    window.addEventListener(WATCHLIST_RESTORED_EVENT, handleWatchlistRestored);
    return () => window.removeEventListener(WATCHLIST_RESTORED_EVENT, handleWatchlistRestored);
  }, []);

  const syncWatchProgressWithCloud = useCallback(
    async (options?: { manual?: boolean; userIdOverride?: string; tokenOverride?: string | null; localOwnerOverride?: string }) => {
      const targetUserId = options?.userIdOverride || clerkUser?.id || null;
      if (!targetUserId) return;

      setCloudSyncStatus({ state: 'syncing', errorMessage: null, httpStatus: null });
      try {
        const token = options?.tokenOverride || (await getToken()) || (await getClerkSessionToken());
        if (!token) {
          setCloudSyncStatus({
            state: 'error',
            httpStatus: 401,
            errorMessage: 'Session token missing',
          });
          if (options?.manual) {
            handleAppToast('Sync failed: please sign in again.', 'error');
          }
          return;
        }

        const localOwner = options?.localOwnerOverride || readWatchlistOwner();
        const localProgressMap =
          localOwner === 'guest'
            ? readLocalProgressSnapshot('guest')
            : localOwner === targetUserId
              ? readLocalProgressSnapshot(targetUserId)
              : {};

        const progressRes = await cloudflareApi.getAllWatchProgressDetailed(token);
        if (!progressRes.ok) {
          setCloudSyncStatus({
            state: 'error',
            httpStatus: progressRes.status,
            errorMessage: progressRes.error || 'Failed to load progress',
          });
          if (options?.manual) {
            handleAppToast(
              `Sync failed (${progressRes.status ? `HTTP ${progressRes.status}: ` : ''}${progressRes.error || 'Request failed'})`,
              'error'
            );
          }
          return;
        }

        const { merged: mergedProgress, toSync: progressToSync } = mergeGuestAndServerProgress(
          progressRes.rows,
          localProgressMap
        );

        let firstWriteFailure: { status: number | null; error: string | null } | null = null;
        if (progressToSync.length > 0) {
          for (const entry of progressToSync) {
            const writeRes = await cloudflareApi.saveWatchProgressDetailed(
              {
                animeId: entry.animeId,
                season: entry.season,
                episode: entry.episode,
                totalEpisodes: entry.totalEpisodes,
                completed: entry.completed,
                status: entry.completed ? 'Completed' : entry.episode > 0 ? 'Watching' : undefined,
              },
              token
            );
            if (!writeRes.ok && !firstWriteFailure) {
              firstWriteFailure = { status: writeRes.status, error: writeRes.error };
            }
          }
        }

        hydrateProgressToStorage(mergedProgress, targetUserId, undefined, {
          preserveExistingDetailedSets: true,
          emitEvent: true,
        });

        const totalSyncedCount = Object.keys(mergedProgress).length;
        if (firstWriteFailure) {
          setCloudSyncStatus({
            state: 'error',
            syncedCount: totalSyncedCount,
            httpStatus: firstWriteFailure.status,
            errorMessage: firstWriteFailure.error || 'Failed to save progress',
          });
          if (options?.manual) {
            handleAppToast(
              `Sync failed (${firstWriteFailure.status ? `HTTP ${firstWriteFailure.status}: ` : ''}${firstWriteFailure.error || 'Write failed'})`,
              'error'
            );
          }
          return;
        }

        setCloudSyncStatus({
          state: 'synced',
          syncedCount: totalSyncedCount,
          httpStatus: 200,
          errorMessage: null,
          lastSyncedAt: new Date().toISOString(),
        });
        if (options?.manual) {
          handleAppToast(`Cloud Synced · ${totalSyncedCount} anime`, 'success');
        }
      } catch (err: any) {
        const msg = String(err?.message || 'Network error');
        setCloudSyncStatus({
          state: 'error',
          httpStatus: null,
          errorMessage: msg,
        });
        if (options?.manual) {
          handleAppToast(`Sync failed: ${msg}`, 'error');
        }
      }
    },
    [clerkUser?.id, getToken, handleAppToast]
  );

  // Hydrate watchlist AND watch progress from server/D1 on Clerk login and sync any local guest items
  useEffect(() => {
    if (!isSignedIn || !clerkUser?.id) {
      if (prevSignedInRef.current) {
        prevSignedInRef.current = false;
        hydratedUserRef.current = null;
        clearUnscopedProgressMirrorKeys();
        resetCloudSyncStatus();
        const cleared = writeWatchlistToStorage([], 'guest');
        watchlistRef.current = cleared;
        setWatchlist(cleared);
      } else {
        const owner = readWatchlistOwner();
        if (owner === 'guest') {
          const guestIds = readWatchlistFromStorage();
          watchlistRef.current = guestIds;
          setWatchlist(guestIds);
        }
      }
      return;
    }

    prevSignedInRef.current = true;
    if (hydratedUserRef.current === clerkUser.id) return;

    let cancelled = false;
    (async () => {
      try {
        const token = (await getToken()) || (await getClerkSessionToken());
        if (!token || cancelled) return;

        // Read local owner before overwriting storage
        const localOwner = readWatchlistOwner();
        const guestIds = localOwner === 'guest' ? readWatchlistFromStorage() : [];

        const [serverRes] = await Promise.all([
          cloudflareApi.fetchWatchlistDetailed(token),
          syncWatchProgressWithCloud({
            userIdOverride: clerkUser.id,
            tokenOverride: token,
            localOwnerOverride: localOwner,
          }),
        ]);
        if (cancelled) return;

        if (!serverRes.ok) return;

        const { mergedIds, toSyncIds } = mergeGuestAndServerWatchlist(serverRes.ids, guestIds);

        if (toSyncIds.length > 0) {
          for (const idToSync of toSyncIds) {
            if (cancelled) return;
            await cloudflareApi.addToWatchlist(idToSync, token);
          }
        }

        if (cancelled) return;
        hydratedUserRef.current = clerkUser.id;
        if (Array.isArray(serverRes.items) && serverRes.items.length > 0) {
          setHydratedByIdList((prev) => {
            const byId = new Map<number, any>();
            for (const item of prev) byId.set(Number(item.id), item);
            for (const item of serverRes.items) {
              const idNum = Number(item.id);
              if (Number.isInteger(idNum) && idNum > 0) {
                hydratedByIdFetchedRef.current.add(idNum);
                byId.set(idNum, item);
              }
            }
            return Array.from(byId.values());
          });
        }
        const persisted = writeWatchlistToStorage(mergedIds, clerkUser.id);
        watchlistRef.current = persisted;
        setWatchlist(persisted);
      } catch (err) {
        console.warn('Watchlist/progress hydration skipped:', err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isSignedIn, clerkUser?.id, getToken]);

  const lastRecordedTasteViewRef = useRef<{ id: number; at: number } | null>(null);

  const recordTasteViewOnce = useCallback((anime: any) => {
    const idNum = Number(anime?.id);
    if (!Number.isInteger(idNum) || idNum <= 0) return;
    const now = Date.now();
    if (
      lastRecordedTasteViewRef.current &&
      lastRecordedTasteViewRef.current.id === idNum &&
      now - lastRecordedTasteViewRef.current.at < 8000
    ) {
      return;
    }
    lastRecordedTasteViewRef.current = { id: idNum, at: now };
    recordAnimeDetailView(anime);
  }, []);

  const addToRecentlyViewed = useCallback(
    (anime: any) => {
      const idNum = Number(anime?.id);
      if (!Number.isInteger(idNum) || idNum <= 0) return;

      recordTasteViewOnce(anime);

      setHydratedByIdList((prev) => {
        const existingIdx = prev.findIndex((item) => Number(item.id) === idNum);
        if (existingIdx >= 0) {
          const copy = [...prev];
          copy[existingIdx] = { ...copy[existingIdx], ...anime };
          return copy;
        }
        return [anime, ...prev];
      });

      setRecentlyViewed((prev) => {
        const filtered = prev.filter((item) => Number(item?.id) !== idNum);
        const updated = [anime, ...filtered].slice(0, 10);
        writeScopedJson('cf_anime_recently_viewed', updated, activeUserId);
        return updated;
      });
    },
    [activeUserId, recordTasteViewOnce]
  );

  const handleClearRecentlyViewed = useCallback(() => {
    setRecentlyViewed([]);
    removeScopedKey('cf_anime_recently_viewed', activeUserId);
  }, [activeUserId]);

  const handleRemoveRecentlyViewedItem = useCallback(
    (animeId: number) => {
      setRecentlyViewed((prev) => {
        const updated = prev.filter((item) => item.id !== animeId);
        writeScopedJson('cf_anime_recently_viewed', updated, activeUserId);
        return updated;
      });
    },
    [activeUserId]
  );

  const handleToggleWatchlist = useCallback(async (animeId: number) => {
    const idNum = Number(animeId);
    if (!Number.isInteger(idNum) || idNum <= 0) return;

    const previousIds = watchlistRef.current;
    const isCurrentlySaved = previousIds.map(Number).includes(idNum);
    const { ids: nextIds } = toggleWatchlistIdLocally(previousIds, idNum);
    const ownerTag = isSignedIn && clerkUser?.id ? clerkUser.id : 'guest';

    watchlistRef.current = nextIds;
    setWatchlist(nextIds);
    writeWatchlistToStorage(nextIds, ownerTag);

    if (!isCurrentlySaved) {
      // Ensure newly bookmarked unwatched titles default to 'Plan to Watch'
      try {
        const localProgress = readLocalProgressSnapshot(ownerTag);
        const existingProg = localProgress[idNum];
        const watchedCount = Number(existingProg?.episode || 0);
        const savedMap = JSON.parse(localStorage.getItem('anidub_watchlist_status_v2') || '{}');
        if (!savedMap[String(idNum)] && watchedCount <= 0 && !existingProg?.completed) {
          savedMap[String(idNum)] = 'Plan to Watch';
          localStorage.setItem('anidub_watchlist_status_v2', JSON.stringify(savedMap));
          setAnimeLibraryStatus(idNum, 'plan_to_watch', ownerTag);
        }
      } catch {
        // Ignore storage errors
      }
      const matched = findLoadedAnimeBySlugOrId(idNum);
      if (matched) {
        recordAnimeAffinityAction(matched, 'bookmark');
      }
      void cloudflareApi.trackDemandEvent({
        event_type: 'watchlist_add',
        anime_id: String(idNum),
      });
    }

    if (!isSignedIn) {
      return;
    }

    try {
      const token = (await getToken()) || (await getClerkSessionToken());
      if (!token) {
        // Keep current signed-in owner tag so transient token refresh never leaks to guest
        writeWatchlistToStorage(nextIds, ownerTag);
        return;
      }

      const result = isCurrentlySaved
        ? await cloudflareApi.removeFromWatchlist(idNum, token)
        : await cloudflareApi.addToWatchlist(idNum, token);

      if (!result.success) {
        const refreshed = await cloudflareApi.fetchWatchlistDetailed(token);
        if (refreshed.ok) {
          const synced = writeWatchlistToStorage(refreshed.ids, clerkUser?.id || 'guest');
          watchlistRef.current = synced;
          setWatchlist(synced);
        } else {
          // Retain local cache under the active account owner if network/server is temporarily unreachable
          writeWatchlistToStorage(nextIds, ownerTag);
        }
      }
    } catch (err) {
      console.error('Failed to sync watchlist toggle:', err);
      writeWatchlistToStorage(nextIds, ownerTag);
    }
  }, [isSignedIn, clerkUser?.id, getToken]);

  const handleUpdateWatchlistStatus = useCallback(
    (animeId: string | number, status: import('./types').WatchlistStatus) => {
      const idNum = Number(animeId);
      if (!Number.isInteger(idNum) || idNum <= 0) return;
      setAnimeLibraryStatus(idNum, watchlistStatusToLibraryStatus(status), activeUserId);
      try {
        const saved = JSON.parse(localStorage.getItem('anidub_watchlist_status_v2') || '{}');
        saved[String(idNum)] = status;
        localStorage.setItem('anidub_watchlist_status_v2', JSON.stringify(saved));
      } catch {
        // Ignore storage errors
      }
      if (!isSignedIn || !clerkUser?.id) return;
      void (async () => {
        try {
          const token = (await getToken()) || (await getClerkSessionToken());
          if (!token) return;
          const localProgress = readLocalProgressSnapshot(clerkUser.id);
          const existing = localProgress[idNum];
          const writeRes = await cloudflareApi.saveWatchProgressDetailed(
            {
              animeId: idNum,
              season: existing?.season || 1,
              episode: existing?.episode || 0,
              totalEpisodes: existing?.totalEpisodes ?? null,
              completed: status === 'Completed',
              status,
            },
            token
          );
          if (writeRes.ok) {
            const count = Object.keys(readLocalProgressSnapshot(clerkUser.id)).length;
            setCloudSyncStatus({
              state: 'synced',
              syncedCount: count,
              httpStatus: 200,
              errorMessage: null,
              lastSyncedAt: new Date().toISOString(),
            });
          } else {
            setCloudSyncStatus({
              state: 'error',
              httpStatus: writeRes.status,
              errorMessage: writeRes.error || 'Failed to save status',
            });
            handleAppToast(
              `Sync failed (${writeRes.status ? `HTTP ${writeRes.status}: ` : ''}${writeRes.error || 'Save failed'})`,
              'error'
            );
          }
        } catch (err: any) {
          const msg = String(err?.message || 'Network error');
          setCloudSyncStatus({ state: 'error', httpStatus: null, errorMessage: msg });
          handleAppToast(`Sync failed: ${msg}`, 'error');
        }
      })();
    },
    [activeUserId, isSignedIn, clerkUser?.id, getToken, handleAppToast]
  );

  useEffect(() => {
    if (!isSignedIn) {
      setIsServerClerkAdmin(false);
      setIsAdminAuthenticated(false);
      if (activeTab === 'admin') {
        setActiveTab('explore');
      }
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const token = (await getToken()) || (await getClerkSessionToken());
        const res = await fetch(getCloudflareUrl('/api/admin/verify'), {
          method: 'GET',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        });
        if (res.status === 200) {
          if (cancelled) return;
          setIsServerClerkAdmin(true);
          setIsAdminAuthenticated(true);
          setIsPasswordModalOpen(false);
          setAdminAuthError('');
          if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
            setActiveTab('admin');
          }
          return;
        }

        const data: any = await res.json().catch(() => ({}));
        if (cancelled) return;
        const backendError = data.error || data.message || `HTTP ${res.status}`;
        setIsServerClerkAdmin(false);
        setIsAdminAuthenticated(false);
        setAdminAuthError(`Backend Error: ${backendError}`);
        if (activeTab === 'admin') setActiveTab('explore');
      } catch (err: any) {
        if (!cancelled) {
          setAdminAuthError(`Backend Error: ${err?.message || 'Unable to verify Clerk Admin session.'}`);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isSignedIn, isClientClerkAdmin, activeTab, getToken]);

  const handleVerifyClerkAdminUnlock = async () => {
    if (!isSignedIn) {
      setAdminAuthError('Backend Error: Only the authorized Clerk Administrator can unlock /admin.');
      return;
    }
    setAdminPasswordLoading(true);
    setAdminAuthError('');
    try {
      const token = (await getToken()) || (await getClerkSessionToken());
      const res = await fetch(getCloudflareUrl('/api/admin/verify'), {
        method: 'GET',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });

      if (res.status === 200) {
        setIsServerClerkAdmin(true);
        setIsAdminAuthenticated(true);
        setActiveTab('admin');
        setIsPasswordModalOpen(false);
        setAdminAuthError('');
        return;
      }

      const data: any = await res.json().catch(() => ({}));
      const backendError = data.error || data.message || `HTTP ${res.status}`;
      setAdminAuthError(`Backend Error: ${backendError}`);
    } catch (err: any) {
      setAdminAuthError(`Backend Error: ${err?.message || 'Unable to verify Clerk Admin session.'}`);
    } finally {
      setAdminPasswordLoading(false);
    }
  };

  const handleAdminLogout = async () => {
    try {
      await cloudflareApi.logoutAdmin();
    } catch {}

    setIsAdminAuthenticated(false);
    setActiveTab('explore');
  };

  const recentlyViewedIds = React.useMemo(
    () => normalizeWatchlistIds(recentlyViewed),
    [recentlyViewed]
  );

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Hydrate missing Watchlist & Recently Viewed anime records directly from D1 (?ids=...)
  useEffect(() => {
    const allSavedIds = Array.from(new Set([...watchlist, ...recentlyViewedIds]));
    if (allSavedIds.length === 0) return;

    const notHydratedYet = findMissingAnimeIds(allSavedIds, hydratedByIdList);
    const idsToFetch = notHydratedYet.filter((id) => !hydratedByIdFetchedRef.current.has(id));

    if (idsToFetch.length === 0) return;

    idsToFetch.forEach((id) => hydratedByIdFetchedRef.current.add(id));

    cloudflareApi
      .fetchAnimeByIds(idsToFetch)
      .then((fetchedItems) => {
        if (!isMountedRef.current || !Array.isArray(fetchedItems) || fetchedItems.length === 0) return;
        setHydratedByIdList((prev) => {
          const byId = new Map<number, any>();
          for (const item of prev) byId.set(Number(item.id), item);
          for (const item of fetchedItems) {
            const idNum = Number(item.id);
            if (Number.isInteger(idNum) && idNum > 0) {
              byId.set(idNum, item);
            }
          }
          return Array.from(byId.values());
        });
      })
      .catch((err) => {
        idsToFetch.forEach((id) => hydratedByIdFetchedRef.current.delete(id));
        console.warn('[Saved IDs Hydration Notice]:', err);
      });
  }, [watchlist, recentlyViewedIds, hydratedByIdList]);

  const completeRecentlyViewed = React.useMemo(
    () => recentlyViewed.filter((item) => Boolean(item && item.title)),
    [recentlyViewed]
  );

  // Verified saved watchlist resolved from D1 hydrated items + loaded catalog (never dropped at 24-item pagination boundary)
  const realSavedWatchlist = React.useMemo(
    () => resolveHydratedAnimeList(watchlist, [hydratedByIdList, catalogList, completeRecentlyViewed]).filter(
      (item) => Boolean(item && item.title)
    ),
    [watchlist, hydratedByIdList, catalogList, completeRecentlyViewed]
  );

  // Verified recently viewed resolved directly from D1 hydrated items + loaded catalog
  const realRecentlyViewed = React.useMemo(
    () => resolveHydratedAnimeList(recentlyViewedIds, [hydratedByIdList, catalogList, completeRecentlyViewed]).filter(
      (item) => Boolean(item && item.title)
    ),
    [recentlyViewedIds, hydratedByIdList, catalogList, completeRecentlyViewed]
  );

  const handleToggleLike = useCallback((animeId: number, liked?: boolean, count?: number) => {
    if (liked) {
      const matched = findLoadedAnimeBySlugOrId(animeId);
      if (matched) {
        recordAnimeAffinityAction(matched, 'like');
      }
    }
    setCatalogList(prev => prev.map(a => {
      if (a.id === animeId || String(a.id) === String(animeId)) {
        return { ...a, likesCount: count ?? a.likesCount };
      }
      return a;
    }));
  }, [findLoadedAnimeBySlugOrId]);

  const handleToggleUpvote = useCallback((animeId: number, upvoted?: boolean, count?: number) => {
    if (upvoted) {
      const matched = findLoadedAnimeBySlugOrId(animeId);
      if (matched) {
        recordAnimeAffinityAction(matched, 'upvote');
      }
    }
    setCatalogList(prev => prev.map(a => {
      if (a.id === animeId || String(a.id) === String(animeId)) {
        return { ...a, popularity: count ?? a.popularity };
      }
      return a;
    }));
  }, [findLoadedAnimeBySlugOrId]);

  const isAdminRouteActive = isAdminWorkspaceRoute(
    activeTab,
    typeof window !== 'undefined' ? window.location.pathname : ''
  );
  const isAdminWorkspaceMounted = activeTab === 'admin' && isAdminAuthenticated && isClerkAdmin;

  // Only fetch the admin fallback catalog list if Admin Dashboard mounts before Explore loaded items
  useEffect(() => {
    if (isAdminWorkspaceMounted && catalogList.length === 0) {
      void fetchCatalogList();
    }
  }, [isAdminWorkspaceMounted, catalogList.length, fetchCatalogList]);

  const handleInitialCatalogLoaded = useCallback((items: any[]) => {
    if (!Array.isArray(items) || items.length === 0) return;
    setCatalogList((prev) => (prev.length === 0 ? items : prev));
  }, []);

  const [isMobileChatRoomFullScreen, setIsMobileChatRoomFullScreen] = useState(false);

  useEffect(() => {
    if (activeTab !== 'chat' && isMobileChatRoomFullScreen) {
      setIsMobileChatRoomFullScreen(false);
    }
  }, [activeTab, isMobileChatRoomFullScreen]);

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col font-sans selection:bg-[var(--accent-primary)] selection:text-[var(--accent-on-primary)] transition-colors duration-200 box-border">
      
      {/* GOD-MODE FIRST-PARTY EDGE ANALYTICS & TELEMETRY TRACKER */}
      <Suspense fallback={null}>
        <GodModeTracker
          activeTab={activeTab}
          activeAnimeSlug={activeAnimeSlug}
          isAdminSession={Boolean(isAdminAuthenticated && isClerkAdmin)}
        />
      </Suspense>

      {/* 1. PUBLIC NAVBAR & PUBLIC BOTTOM NAV (Completely hidden inside /admin* routes) */}
      {!isAdminRouteActive && (
        <Navbar
          activeTab={activeTab}
          setActiveTab={handleNavigateTab}
          watchlistCount={Math.max(watchlist.length, realSavedWatchlist.length)}
          onUnlockAdmin={() => {
            if (!isAdminAuthenticated || !isClerkAdmin) {
              setIsPasswordModalOpen(true);
              setAdminAuthError('');
            } else {
              if (activeTab !== 'admin') {
                handleNavigateTab('admin');
              } else {
                handleNavigateTab('explore');
              }
            }
          }}
          onOpenCollection={() => setIsCollectionOpen(true)}
          onOpenCompare={() => handleOpenCompare(null)}
          onOpenRoulette={() => {
            setRouletteActiveFilters(undefined);
            setIsRouletteOpen(true);
          }}
          onOpenRecommendations={() => handleNavigateTab('recommendations')}
          onSubmitDub={() => setIsDubModalOpen(true)}
          onSelectAnime={(id) => handleOpenAnime(id)}
          feedView={feedView}
          setFeedView={setFeedView}
          isAdminAuthenticated={isAdminAuthenticated && isClerkAdmin}
          onLogout={handleAdminLogout}
          currentLang={currentLang}
          setCurrentLang={setCurrentLang}
          hideMobileBottomNav={activeTab === 'chat' && isMobileChatRoomFullScreen}
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        />
      )}

      {/* OFFLINE STATUS INDICATOR (Slim sticky top bar directly beneath header, z-30) */}
      <OfflineIndicator hasMobileHeader={isAdminRouteActive ? false : activeTab !== 'chat'} />

      {/* FLOATING DISMISSIBLE PWA INSTALL BOTTOM SHEET (Visit #2+ only; suppressed on /anime/:slug & short landscape viewports) */}
      {!isAdminRouteActive && <PwaInstallBanner isAnimeDetailRoute={isDetailRouteActive} />}

      {/* 2. ADMIN DASHBOARD (Protected strictly by Clerk Admin Auth) */}
      {isAdminWorkspaceMounted && (
        <Suspense fallback={<ViewLoadingFallback />}>
          <AdminDashboard
            catalogList={catalogList}
            onAnimeCreated={(updatedAnime?: any, deletedId?: string | number) => {
              cloudflareApi.clearCatalogIndexCache();
              if (deletedId !== undefined && deletedId !== null) {
                setCatalogList(prev => prev.filter(a => String(a.id) !== String(deletedId)));
                setFullCatalogIndex(prev => prev.filter(a => String(a.id) !== String(deletedId)));
                setRecentlyViewed(prev => prev.filter(a => String(a.id) !== String(deletedId)));
                return;
              }
              if (updatedAnime) {
                const targetId = updatedAnime.id;
                const newCover = updatedAnime.posterUrl || updatedAnime.image || updatedAnime.cover_image || updatedAnime.poster;
                const resolvedStatus = updatedAnime.status || updatedAnime.airing_status || (updatedAnime.type === 'Movie' ? 'Completed' : 'Airing');
                const savedPartnersArr = Array.isArray(updatedAnime.platforms_data)
                  ? updatedAnime.platforms_data
                  : Array.isArray(updatedAnime.streaming_partners)
                    ? updatedAnime.streaming_partners
                    : undefined;
                const normalizedItem = {
                  ...updatedAnime,
                  image: newCover,
                  cover_image: newCover,
                  poster: newCover,
                  status: resolvedStatus,
                  airing_status: resolvedStatus,
                  ...(savedPartnersArr !== undefined
                    ? {
                        platforms_data: savedPartnersArr,
                        platformsData: savedPartnersArr,
                        streaming_partners: savedPartnersArr,
                        streamingPartners: savedPartnersArr,
                        watch_providers: savedPartnersArr,
                        watchProviders: savedPartnersArr,
                        platforms: savedPartnersArr
                          .map((p: any) => p?.name || p?.platform)
                          .filter(Boolean),
                        streaming_links: undefined,
                        streamingLinks: undefined,
                        platform_links: undefined,
                        platformLinks: undefined,
                        airing_platforms: undefined,
                      }
                    : {}),
                };

                setCatalogList(prev => {
                  const exists = prev.some(a => a.id === targetId || String(a.id) === String(targetId));
                  if (exists) {
                    return prev.map(a => (a.id === targetId || String(a.id) === String(targetId)) ? { ...a, ...normalizedItem } : a);
                  } else {
                    return [normalizedItem, ...prev];
                  }
                });

                setFullCatalogIndex(prev => {
                  if (prev.length === 0) return prev;
                  const exists = prev.some(a => a.id === targetId || String(a.id) === String(targetId));
                  if (exists) {
                    return prev.map(a => (a.id === targetId || String(a.id) === String(targetId)) ? { ...a, ...normalizedItem } : a);
                  }
                  return [normalizedItem, ...prev];
                });

                setRecentlyViewed(prev => {
                  const exists = prev.some(a => a.id === targetId || String(a.id) === String(targetId));
                  if (exists) {
                    return prev.map(a => (a.id === targetId || String(a.id) === String(targetId)) ? { ...a, ...normalizedItem } : a);
                  } else {
                    return [normalizedItem, ...prev];
                  }
                });
              } else {
                // Fallback refetch if no payload
                fetchCatalogList();
              }
            }}
            onLogout={handleAdminLogout}
            onNavigateHome={() => handleNavigateTab('explore')}
          />
        </Suspense>
      )}

      {/* 3. MAIN CONTENT VIEWS WITH DEDICATED DEEP-LINKABLE ANIME DETAIL ROUTE */}
      {!isAdminWorkspaceMounted && (
      <main
        className={`flex-grow w-full max-w-full overflow-x-clip ${
          isDetailRouteActive
            ? 'pt-0 pb-12 lg:pb-8'
            : activeTab === 'chat'
              ? 'pt-0 pb-0 lg:pt-4 lg:pb-6'
              : 'pt-3 sm:pt-5 pb-24 lg:pb-16'
        } transition-colors duration-150 box-border`}
      >
        {isDetailRouteActive ? (
          <div className="w-full min-w-0 max-w-full overflow-x-clip">
            {deepLinkLoading && selectedAnimeId === null ? (
              <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-6">
                <DetailModalSkeleton />
              </div>
            ) : deepLinkNotFoundSlug && selectedAnimeId === null ? (
              <div
                data-testid="anime-not-found-page"
                className="max-w-md mx-auto px-4 py-16 text-center"
              >
                <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-6 sm:p-8 space-y-4">
                  <div className="inline-flex items-center justify-center px-3 py-1 rounded-lg bg-[#F87171]/15 border border-[#F87171]/30 text-[#F87171] text-xs font-bold uppercase tracking-wider">
                    404 • Not Found
                  </div>
                  <h1 className="text-xl sm:text-2xl font-extrabold text-[var(--text-primary)]">
                    Anime Not Found
                  </h1>
                  <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                    We couldn&apos;t find a published anime matching{' '}
                    <span className="text-[var(--text-primary)] font-semibold">
                      &ldquo;{deepLinkNotFoundSlug}&rdquo;
                    </span>{' '}
                    in the AniDub India catalog.
                  </p>
                  <Button
                    variant="primary"
                    size="md"
                    fullWidth
                    onClick={() => handleOpenAnime(null)}
                  >
                    Back to Catalog
                  </Button>
                </div>
              </div>
            ) : (
              <Suspense
                fallback={
                  <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-6">
                    <DetailModalSkeleton />
                  </div>
                }
              >
                <AnimeDetailPage
                  key="anime-detail-page"
                  asPage={true}
                  animeId={selectedAnimeId}
                  initialAnime={selectedAnimeRecord}
                  allAnime={effectiveFullCatalog}
                  user={currentUserSummary}
                  onResolvedAnime={(resolved) => {
                    setSelectedAnimeRecord(resolved);
                    recordTasteViewOnce(resolved);
                    if (typeof window !== 'undefined' && resolved?.slug) {
                      const canonicalPath = `/anime/${resolved.slug}`;
                      if (window.location.pathname !== canonicalPath) {
                        window.history.replaceState(
                          { animeId: resolved.id, slug: resolved.slug },
                          '',
                          canonicalPath
                        );
                      }
                    }
                  }}
                  onSelectAnime={(anime) => {
                    handleOpenAnime(anime);
                    addToRecentlyViewed(anime);
                  }}
                  onClose={() => handleOpenAnime(null)}
                  onSelectGenre={(genre) => {
                    handleOpenAnime(null);
                    setSearchQuery(genre);
                    setFeedView('library');
                    handleNavigateTab('explore');
                  }}
                  watchlist={watchlist}
                  onToggleWatchlist={handleToggleWatchlist}
                  onCompareAnime={(anime) => handleOpenCompare(anime)}
                  onShowToast={handleAppToast}
                />
              </Suspense>
            )}
          </div>
        ) : (
        <AnimatePresence mode="wait">
          <motion.div
            key={`page_view_${activeTab}_${activeTab === 'explore' ? feedView : ''}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className="w-full min-w-0 max-w-full overflow-x-clip"
          >
            {/* FOR YOU HEADER METADATA BLOCK (WHEN FORYOU FEED ACTIVE) */}
            {feedView === 'foryou' && (activeTab === 'explore' || activeTab === 'catalog') && (
              <div className="w-full max-w-5xl mx-auto px-4 mb-5">
                <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-between">
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold text-[var(--text-primary)]">Recommended For You</h2>
                    <p className="text-xs text-[var(--text-secondary)]">Curated specifically based on your watch history and dub preferences.</p>
                  </div>
                </div>
              </div>
            )}

            {/* MAIN EXPLORE CATALOG VIEW */}
            {(activeTab === 'explore' || activeTab === 'catalog') && feedView !== 'foryou' && (
              <CatalogView
                mode="explore"
                catalogList={catalogList}
                fullCatalogIndex={fullCatalogIndex}
                savedWatchlistItems={[...realSavedWatchlist, ...hydratedByIdList]}
                isAuthenticated={Boolean(isSignedIn)}
                onOpenLibrary={(section) => {
                  const targetSection = section === 'personal' ? 'personal' : 'watchlist';
                  setLibrarySection(targetSection);
                  handleNavigateTab(targetSection === 'personal' ? 'personal-tracker' : 'watchlist');
                }}
                isFullCatalogIndexLoading={isFullCatalogIndexLoading}
                fullCatalogIndexError={fullCatalogIndexError}
                onSelectAnime={(anime) => {
                  handleOpenAnime(anime);
                  addToRecentlyViewed(anime);
                }}
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                watchlist={watchlist}
                onToggleWatchlist={handleToggleWatchlist}
                onToggleLike={handleToggleLike}
                onToggleUpvote={handleToggleUpvote}
                onOpenRoulette={(filters) => {
                  setRouletteActiveFilters(filters);
                  setIsRouletteOpen(true);
                }}
                onOpenCollection={() => setIsCollectionOpen(true)}
                onOpenExplore={() => handleNavigateTab('explore')}
                onOpenRecommendations={() => handleNavigateTab('recommendations')}
                onOpenCompare={() => handleOpenCompare(null)}
                userId={activeUserId}
                feedView={feedView}
                recentlyViewed={realRecentlyViewed}
                onClearRecentlyViewed={handleClearRecentlyViewed}
                onRemoveRecentlyViewedItem={handleRemoveRecentlyViewedItem}
                uiLanguage={currentLang as any}
                mySubscriptions={mySubscriptions}
                mySubscriptionsEnabled={mySubscriptionsEnabled}
                onToggleSubscriptionPlatform={handleToggleSubscriptionPlatform}
                onToggleMySubscriptionsEnabled={handleToggleMySubscriptionsEnabled}
                onClearSubscriptions={handleClearSubscriptions}
                onInitialCatalogLoaded={handleInitialCatalogLoaded}
                onRequestFullCatalogIndex={ensureFullCatalogIndex}
              />
            )}

            {/* INTERACTIVE RECOMMENDATION SYSTEM (FOR YOU / MATCHMAKER) */}
            {(activeTab === 'recommendations' || activeTab === 'foryou' || ((activeTab === 'explore' || activeTab === 'catalog') && feedView === 'foryou')) && (
              <Suspense fallback={<ViewLoadingFallback />}>
                <RecommendationSystem
                  catalogList={effectiveFullCatalog}
                  onSelectAnime={(anime) => {
                    handleOpenAnime(anime);
                    addToRecentlyViewed(anime);
                  }}
                  watchlist={watchlist}
                  onToggleWatchlist={handleToggleWatchlist}
                  onNavigateCatalog={() => {
                    handleNavigateTab('explore');
                    setFeedView('library');
                  }}
                  mySubscriptions={mySubscriptions}
                  mySubscriptionsEnabled={mySubscriptionsEnabled}
                  onToggleMySubscriptionsEnabled={handleToggleMySubscriptionsEnabled}
                />
              </Suspense>
            )}

            {/* WATCHLIST / STATUS-BASED LIBRARY VIEW */}
            {(activeTab === 'watchlist' || activeTab === 'library') && (
              <Suspense fallback={<ViewLoadingFallback tab="watchlist" />}>
                <WatchlistView
                  watchlist={realSavedWatchlist}
                  onSelectAnime={(anime) => {
                    handleOpenAnime(anime);
                    addToRecentlyViewed(anime);
                  }}
                  onToggleWatchlist={handleToggleWatchlist}
                  onUpdateStatus={handleUpdateWatchlistStatus}
                  onSyncNow={() => syncWatchProgressWithCloud({ manual: true })}
                  onNavigateToCatalog={() => handleNavigateTab('explore')}
                  onOpenCreateCollection={() => setIsCollectionOpen(true)}
                  onOpenCompare={() => handleOpenCompare(null)}
                  isSignedIn={Boolean(isSignedIn)}
                  userId={activeUserId}
                  onShowToast={handleAppToast}
                  librarySection={librarySection}
                  onChangeLibrarySection={(nextSection) => {
                    setLibrarySection(nextSection);
                    if (typeof window !== 'undefined') {
                      const targetPath =
                        nextSection === 'personal' ? '/personal-tracker' : '/watchlist';
                      if (window.location.pathname !== targetPath) {
                        window.history.pushState(
                          { tab: 'watchlist', librarySection: nextSection },
                          '',
                          targetPath
                        );
                      }
                    }
                  }}
                />
              </Suspense>
            )}

            {/* WEEKLY SIMULCAST SCHEDULE VIEW */}
            {activeTab === 'schedule' && (
              <Suspense fallback={<ViewLoadingFallback tab="schedule" />}>
                <WeeklyScheduleView
                  onSelectAnime={(anime) => {
                    handleOpenAnime(anime);
                    addToRecentlyViewed(anime);
                  }}
                  watchlist={watchlist}
                  onToggleWatchlist={handleToggleWatchlist}
                  onOpenSubmitDubModal={() => setIsDubModalOpen(true)}
                  catalogList={effectiveFullCatalog}
                />
              </Suspense>
            )}

            {/* PROFILE VIEW */}
            {activeTab === 'profile' && (
              <Suspense fallback={<ViewLoadingFallback tab="profile" />}>
                <ProfileView
                  watchlist={watchlist}
                  catalogList={effectiveFullCatalog}
                  savedAnimeItems={realSavedWatchlist}
                  onSelectAnime={(anime) => {
                    handleOpenAnime(anime);
                    addToRecentlyViewed(anime);
                  }}
                  onToggleWatchlist={handleToggleWatchlist}
                  onOpenCreateCollection={() => setIsCollectionOpen(true)}
                  onNavigateToCatalog={() => handleNavigateTab('explore')}
                  onOpenSubmitDub={() => setIsDubModalOpen(true)}
                  onOpenFeedback={() => handleNavigateTab('feedback')}
                  onOpenLegal={handleOpenLegal}
                  onOpenPersonalTracker={() => handleNavigateTab('personal-tracker')}
                  onSyncNow={() => syncWatchProgressWithCloud({ manual: true })}
                  onShowToast={handleAppToast}
                />
              </Suspense>
            )}

            {/* TIER LIST MAKER VIEW */}
            {activeTab === 'tierlist' && (
              <Suspense fallback={<ViewLoadingFallback />}>
                <AnimeTierListMaker
                  catalogList={effectiveFullCatalog}
                  onSelectAnime={(anime) => {
                    handleOpenAnime(anime);
                    addToRecentlyViewed(anime);
                  }}
                  onNavigateHome={() => handleNavigateTab('explore')}
                />
              </Suspense>
            )}

            {/* DEDICATED OTT + LANGUAGE SEO DUB HUB VIEW (/free-dubbed-anime, /dubs/:language, /ott/:platform/:language) */}
            {activeTab === 'dubhub' && activeDubHubRoute && (
              <Suspense fallback={<ViewLoadingFallback />}>
                <SeoDubHubView
                  hubRoute={activeDubHubRoute}
                  catalogList={effectiveFullCatalog}
                  watchlist={watchlist}
                  onToggleWatchlist={handleToggleWatchlist}
                  onSelectAnime={(anime) => {
                    handleOpenAnime(anime);
                    addToRecentlyViewed(anime);
                  }}
                  onNavigateHub={handleNavigateDubHub}
                  onBackToCatalog={() => handleNavigateTab('explore')}
                />
              </Suspense>
            )}

            {/* REGIONAL LANGUAGE SEO LANDING VIEW (/dubbed-anime/:language) */}
            {activeTab === 'language' && selectedSeoLanguage && (
              <Suspense fallback={<ViewLoadingFallback />}>
                <LanguageLandingView
                  language={selectedSeoLanguage}
                  catalogList={effectiveFullCatalog}
                  watchlist={watchlist}
                  onSelectAnime={(anime) => {
                    handleOpenAnime(anime);
                    addToRecentlyViewed(anime);
                  }}
                  onToggleWatchlist={handleToggleWatchlist}
                  onToggleLike={handleToggleLike}
                  onToggleUpvote={handleToggleUpvote}
                  onNavigateLanguage={handleNavigateLanguage}
                  onNavigateHome={() => handleNavigateTab('explore')}
                />
              </Suspense>
            )}

            {/* LIVE COMMUNITY CHAT & HUB VIEW */}
            {activeTab === 'chat' && (
              <Suspense fallback={<ViewLoadingFallback tab="chat" />}>
                <CommunityChatView
                  user={currentUserSummary}
                  catalogList={effectiveFullCatalog}
                  onShowToast={handleAppToast}
                  onNavigateToCatalog={() => handleNavigateTab('explore')}
                  initialProfileHandle={initialCommunityHandle}
                  onMobileFullScreenChange={setIsMobileChatRoomFullScreen}
                  onSelectAnime={(anime) => {
                    handleOpenAnime(anime);
                    addToRecentlyViewed(anime);
                  }}
                />
              </Suspense>
            )}

            {/* DEDICATED FEEDBACK & SUBMISSION PAGE (/feedback) */}
            {activeTab === 'feedback' && (
              <Suspense fallback={<ViewLoadingFallback />}>
                <FeedbackSection
                  mode="full"
                  onSubmitDub={() => setIsDubModalOpen(true)}
                  onNavigateLanguage={handleNavigateLanguage}
                  onOpenLegal={handleOpenLegal}
                  onOpenPrivacy={() => handleNavigateTab('privacy')}
                  onOpenCopyright={() => handleNavigateTab('copyright')}
                  onShowToast={handleAppToast}
                />
              </Suspense>
            )}

            {/* PUBLIC LEGAL PAGES: PRIVACY POLICY (/privacy), TERMS (/terms) & COPYRIGHT/TAKEDOWN (/copyright) */}
            {(activeTab === 'privacy' || activeTab === 'copyright' || activeTab === 'terms') && (
              <Suspense fallback={<ViewLoadingFallback tab="legal" />}>
                <LegalPage
                  page={
                    activeTab === 'copyright'
                      ? 'copyright'
                      : activeTab === 'terms'
                        ? 'terms'
                        : 'privacy'
                  }
                  onNavigateHome={() => handleNavigateTab('explore')}
                  onSwitchLegalPage={(nextPage) => handleNavigateTab(nextPage)}
                  onOpenFeedback={() => handleNavigateTab('feedback')}
                />
              </Suspense>
            )}
          </motion.div>
        </AnimatePresence>
        )}
      </main>
      )}

      {/* ROUTE-AWARE FOOTER (Full directory strictly on Explore / Home page; slim compact legal bar on Anime Detail & inner pages) */}
      {activeTab !== 'feedback' && activeTab !== 'chat' && !isAdminRouteActive && (
        <Suspense fallback={null}>
          <FeedbackSection
            mode="footer"
            showDirectory={!isDetailRouteActive && (activeTab === 'explore' || activeTab === 'catalog')}
            onSubmitDub={() => setIsDubModalOpen(true)}
            onNavigateLanguage={handleNavigateLanguage}
            onNavigateDubHub={handleNavigateDubHub}
            onOpenFeedbackPage={() => handleNavigateTab('feedback')}
            onOpenLegal={handleOpenLegal}
            onOpenPrivacy={() => handleNavigateTab('privacy')}
            onOpenCopyright={() => handleNavigateTab('copyright')}
            onShowToast={handleAppToast}
          />
        </Suspense>
      )}


      {/* MODALS WITH SPRING ANIMATEPRESENCE */}
      <AnimatePresence>
        {/* 1.5 Compare Anime Side-by-Side Modal */}
        {isCompareOpen && (
          <Suspense fallback={<ModalLoadingFallback />}>
            <CompareAnimeModal
              key="compare-anime-modal"
              catalogList={effectiveFullCatalog}
              initialLeftAnime={compareInitialAnime}
              onClose={() => setIsCompareOpen(false)}
              onSelectAnime={(anime) => {
                setIsCompareOpen(false);
                handleOpenAnime(anime);
                addToRecentlyViewed(anime);
              }}
            />
          </Suspense>
        )}

        {/* 2. Personalized Smart Pick Modal */}
        {isRouletteOpen && (
          <Suspense fallback={<ModalLoadingFallback />}>
            <RouletteModal
              key="roulette-modal"
              animeList={effectiveFullCatalog}
              isCatalogLoading={isFullCatalogIndexLoading && fullCatalogIndex.length === 0}
              activeExploreFilters={rouletteActiveFilters}
              watchlist={watchlist}
              mySubscriptions={mySubscriptions}
              mySubscriptionsEnabled={mySubscriptionsEnabled}
              onClose={() => setIsRouletteOpen(false)}
              onSelectAnime={(anime) => {
                handleOpenAnime(anime);
                addToRecentlyViewed(anime);
              }}
            />
          </Suspense>
        )}

        {/* 3. Shareable Custom Collection Modal */}
        {isCollectionOpen && (
          <Suspense fallback={<ModalLoadingFallback />}>
            <CreateCollectionModal
              key="collection-modal"
              animeList={effectiveFullCatalog}
              onClose={() => setIsCollectionOpen(false)}
            />
          </Suspense>
        )}

        {/* 4. Submit Dub Info Modal */}
        {isDubModalOpen && (
          <Suspense fallback={<ModalLoadingFallback />}>
            <DubInfoModal
              key="dub-info-modal"
              isOpen={isDubModalOpen}
              onClose={() => setIsDubModalOpen(false)}
              onSubmit={() => {
                setIsDubModalOpen(false);
              }}
            />
          </Suspense>
        )}
      </AnimatePresence>

      {/* 5. Clerk Admin Authentication Modal */}
      {isPasswordModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/85">
          <div className="w-full max-w-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-6 shadow-2xl relative">
            <div className="text-center mb-5 flex flex-col items-center">
              <AniDubLogo variant="stacked" size="sm" className="mb-3" />
              <h3 className="text-lg font-extrabold text-[var(--text-primary)]">Clerk Admin Protection</h3>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                Strict Clerk Authentication is required to access <code className="text-[var(--accent-primary)]">/admin</code>
              </p>
            </div>

            {!isSignedIn ? (
              <div className="flex flex-col items-center space-y-4">
                <SignIn />
                <Button
                  variant="secondary"
                  size="md"
                  fullWidth
                  onClick={() => {
                    setIsPasswordModalOpen(false);
                    if (isAdminRouteActive) {
                      handleNavigateTab('explore');
                    }
                  }}
                >
                  Cancel
                </Button>
              </div>
            ) : isClerkAdmin ? (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-[#34D399]/10 border border-[#34D399]/30 flex items-center gap-3">
                  <ShieldCheck className="w-5 h-5 text-[#34D399] shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#34D399]">Authorized Clerk Administrator</p>
                    <p className="text-[11px] text-[var(--text-secondary)] truncate">{clerkUser?.primaryEmailAddress?.emailAddress}</p>
                  </div>
                </div>

                {adminAuthError && (
                  <div className="p-3 rounded-xl bg-[#F87171]/10 border border-[#F87171]/30 text-[11px] text-[#F87171] font-medium text-center break-words">
                    {adminAuthError}
                  </div>
                )}

                <div className="flex gap-2.5 pt-2">
                  <Button
                    variant="secondary"
                    size="md"
                    className="flex-1"
                    onClick={() => {
                      setIsPasswordModalOpen(false);
                      if (isAdminRouteActive) {
                        handleNavigateTab('explore');
                      }
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    className="flex-1"
                    onClick={handleVerifyClerkAdminUnlock}
                    disabled={adminPasswordLoading}
                  >
                    {adminPasswordLoading ? 'Verifying...' : 'Open Admin Console'}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-[#F87171]/10 border border-[#F87171]/30 flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-[#F87171] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#F87171]">Admin Verification Status</p>
                    <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                      Signed in as <span className="font-mono text-[var(--text-primary)]">{clerkUser?.primaryEmailAddress?.emailAddress}</span>.
                    </p>
                    {adminAuthError && (
                      <p className="text-[11px] text-[#F87171] mt-2 font-medium break-words">
                        {adminAuthError}
                      </p>
                    )}
                  </div>
                </div>

                <Button
                  variant="primary"
                  size="md"
                  fullWidth
                  onClick={handleVerifyClerkAdminUnlock}
                  disabled={adminPasswordLoading}
                >
                  {adminPasswordLoading ? 'Verifying...' : 'Open Admin Console'}
                </Button>

                <div className="flex gap-2.5 pt-1">
                  <Button
                    variant="secondary"
                    size="md"
                    className="flex-1"
                    onClick={() => setIsPasswordModalOpen(false)}
                  >
                    Close
                  </Button>
                  <Button
                    variant="danger"
                    size="md"
                    className="flex-1"
                    onClick={() => clerkSignOut()}
                    leftIcon={<LogOut className="w-3.5 h-3.5" />}
                  >
                    Switch Account
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 6. Global Multi-Theme Appearance Sheet / Modal */}
      <ThemeSwitcher />

      {/* 7. Global Searchable Website Language Selector Sheet / Modal */}
      <LanguageSelector />

      {/* 8. Desktop Global Command Palette (Cmd/Ctrl + K or /) */}
      {isCommandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPaletteModal
            isOpen={isCommandPaletteOpen}
            onClose={() => setIsCommandPaletteOpen(false)}
            catalogList={fullCatalogIndex.length > 0 ? fullCatalogIndex : catalogList}
            onRequestCatalogIndex={() => {
              void ensureFullCatalogIndex();
            }}
            onSelectAnime={(anime) => {
              const idOrSlug = anime.slug || anime.id;
              if (idOrSlug !== undefined && idOrSlug !== null) {
                handleOpenAnime(idOrSlug);
              }
            }}
            onNavigateRoute={(routePath, navTab) => {
              if (navTab) {
                handleNavigateTab(navTab);
              } else {
                handleNavigateDubHub(routePath);
              }
            }}
            onApplyOttFilter={(ottFilter) => {
              const params = new URLSearchParams();
              if (ottFilter.freeLegal) params.set('freeLegal', 'true');
              if (ottFilter.platform) params.set('platform', ottFilter.platform);
              const qs = params.toString();
              const nextUrl = qs ? `/?${qs}` : '/';
              if (typeof window !== 'undefined') {
                window.history.pushState({}, '', nextUrl);
                handleNavigateTab('explore');
                window.dispatchEvent(new PopStateEvent('popstate'));
              }
            }}
          />
        </Suspense>
      )}

    </div>
  );
}
