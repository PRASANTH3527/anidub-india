import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  X, Star, Tv, Calendar, CalendarPlus, Clock, Heart, CheckCircle, Play, ExternalLink,
  Share2, Bell, BellOff, Edit, ThumbsUp, AlertTriangle, Plus,
  Minus, Flag, ArrowLeft, ShieldCheck, Globe, MessageSquare,
  ChevronDown, ChevronUp, Languages, RotateCcw, RefreshCw, CheckCheck, Trash2, Compass, Lock
} from 'lucide-react';
import {
  Anime,
  WatchlistStatus,
  normalizeAnimeRecord,
  normalizeAnimeList,
} from '../types';
import { PlatformIcon } from './PlatformIcons';
import { ReportModal } from './ReportModal';
import { cloudflareApi, type AnimeTranslationItem } from '../services/cloudflareApi';
import { generateOttUrl } from '../utils/ottRedirect';
import {
  formatPlatformScheduleMeta,
  formatWhereToWatchCtaBadge,
  groupWhereToWatchCards,
  isFreeLegalStreaming,
  normalizeCanonicalOttName,
  partitionWhereToWatchCards,
  resolveAllPlatformWatchEntries,
  resolveWhereToWatchHeaderSubLabel,
  type WhereToWatchCardItem,
} from '../utils/ottHub';
import { OptimizedImage } from './OptimizedImage';
import {
  buildDubProgressBreakdown,
  formatSeasonDubEpisodeBadge,
  formatUpcomingSeasonHelperText,
  normalizeDubSeasonBreakdowns,
  NormalizedSeasonBreakdown,
  stripUpcomingSeasonMarker,
  type NormalizedSeasonLanguageRow,
} from '../utils/dubProgress';
import {
  filterLanguageRowsBySeasonPart,
  formatSeasonPartPillLabel,
  formatSeasonPartSummaryText,
  isUpcomingSeasonPart,
  isWatchProgressPartDisabled,
  resolvePartLanguageCardMetadata,
  resolveSeasonPartEpisodeRange,
  stripUpcomingPartMarker,
} from '../utils/seasonParts';
import {
  buildDubCoverageSummary,
  buildIndianDubIntelligenceCards,
  computeEpisodeProgressStats,
  createWatchedSetFromCount,
  getEpisodeRanges,
  getLanguageScriptBadge,
  markAllEpisodesWatched,
  normalizeWatchedEpisodeList,
  readPersonalWatchStatus,
  readStoredWatchedEpisodesBySeason,
  resolveSingleHeroRating,
  resolveWatchProgressSeasonState,
  shouldResetDetailTabOnPropChange,
  toggleEpisodeNumber,
  writePersonalWatchStatus,
  writeStoredWatchedEpisodesBySeason,
  type EpisodeRangeChunk,
  type IndianDubStatus,
} from '../utils/animeDetailIntelligence';
import { saveAnimeWatchProgress } from '../utils/watchProgress';
import { setAnimeLibraryStatus } from '../utils/libraryStatus';
import {
  dispatchProgressSynced,
  hydrateProgressToStorage,
  PROGRESS_SYNCED_EVENT,
  readLocalProgressSnapshot,
  watchlistStatusToLibraryStatus,
} from '../utils/progressBackup';
import { setCloudSyncStatus } from '../utils/watchProgressSync';
import { extractSeasonNumber, resolveSeasonReleasedEpisodes } from '../utils/schedule';
import {
  computeNextEpisodeIstCountdown,
  downloadAnimeEpisodeIcs,
} from '../utils/scheduleRetention';
import {
  classifyPlatformDubCut,
  summarizeAnimeDubCutTrust,
} from '../utils/dubCutTrust';
import {
  extractEffectiveAiringStartDate,
  formatUpcomingStartBadge,
  getEffectivePlatformStatus,
  getEffectiveStatus,
} from '../utils/animeStatus';
import { DetailModalSkeleton } from './ui/EclipseState';
import {
  buildAnimeBreadcrumbJsonLd,
  buildAnimeExploreMoreLinks,
  buildAnimeFaqEntries,
  buildAnimeFaqJsonLd,
  buildAnimeJsonLd,
  resolveActiveSiteOrigin,
} from '../utils/seo';
import { useAuth, useClerk } from '../lib/clerk';
import { getCloudflareWsUrl } from '../config/cloudflare';
import { getVerifiedClerkUsername } from '../utils/chatIdentity';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '../context/LanguageContext';
import { formatLocaleDate, formatLocaleNumber, LANGUAGE_REGISTRY } from '../i18n/languageRegistry';
import {
  filterIndianDubLanguages,
  preferredDubLanguageToLocaleCode,
  readPreferredDubLanguage,
} from '../utils/languages';
import {
  computeDubReviewAggregates,
  computeDubReviewAggregatesByLanguage,
  formatRatingScore,
  createEmptyAnimeUserRatingsData,
  deleteLocalDubReviewForAnime,
  mergeRemoteAndLocalDubReviews,
  readLocalDubReviewsForAnime,
  resolveOfficialTrailerFromAnime,
  upsertLocalDubReviewForAnime,
  type AnimeUserRatingsData,
  type DubReviewAggregate,
  type DubReviewRecord,
  type FranchiseLinkItem,
  type VerifiedCastEntry,
} from '../utils/animeDetailsV2';
import { OfficialTrailerCard } from './details/OfficialTrailerCard';
import { AnimeUniverseSection } from './details/AnimeUniverseSection';
import { VerifiedCastSection } from './details/VerifiedCastSection';
import { RegionalDubReviewsPanel } from './details/RegionalDubReviewsPanel';
import { AnimeShareSheetModal } from './details/AnimeShareSheetModal';
import { StatusDropdownSelect } from './details/StatusDropdownSelect';
import type { AnimeUserRatingSubmitPayload } from './details/AnimeUserRatingsSection';
import { hasExplicitPlatformVerification } from '../utils/ottHub';
import {
  extractMovieRuntimeLabel,
  resolveAnimeContentMode,
} from '../utils/animeContentType';

export interface FranchiseEntry {
  id: string;
  title: string;
  releaseYear?: number;
  relationType: 'Prequel' | 'Sequel' | 'Current' | 'Side Story' | 'Main Story';
  seasonNumber?: number;
  poster?: string;
}

export interface AnimeDetailPageProps {
  anime?: any | null;
  animeId?: number | string | null;
  initialAnime?: any | null;
  onResolvedAnime?: (resolved: any) => void;
  allAnime?: any[];
  onClose: () => void;
  onSelectGenre?: (genre: string) => void;
  isInWatchlist?: boolean;
  watchlist?: any[];
  onToggleWatchlist: (id: any, e?: any) => void;
  watchlistStatus?: WatchlistStatus;
  onUpdateStatus?: (id: string, status: WatchlistStatus) => void;
  onSelectAnime?: (anime: any) => void;
  onEditAnime?: (anime: any) => void;
  onCompareAnime?: (anime: any) => void;
  onShowToast?: (msg: string, type?: 'success' | 'info' | 'error') => void;
  followedIds?: string[];
  onToggleFollow?: (id: string, e?: React.MouseEvent) => void;
  onReportIssue?: (anime: Anime) => void;
  onWriteReview?: () => void;
  user?: { id?: string; name?: string; email?: string; isAdmin?: boolean } | null;
  asPage?: boolean;
  isLoading?: boolean;
}

interface ReviewItem {
  id: string;
  userName: string;
  rating: number;
  comment: string;
  date: string;
  likes: number;
  isSpoiler?: boolean;
}

type DetailTabId = 'overview' | 'seasons-dubs' | 'progress' | 'reviews';

const UNVERIFIED_COUNT_LABEL = 'Episode count not verified';
const LEGACY_UNVERIFIED_COUNT_FALLBACK = 'Count not verified';

const FULL_NATIVE_LANGUAGE_LABELS: Record<string, string> = {
  Tamil: 'தமிழ்',
  Hindi: 'हिन्दी',
  Telugu: 'తెలుగు',
  Malayalam: 'മലയാളം',
  Kannada: 'ಕನ್ನಡ',
  Bengali: 'বাংলা',
};

const SYNOPSIS_REGIONAL_LOCALES: Array<{
  code: string;
  label: string;
  englishName: string;
  shortCode: string;
}> = [
  { code: 'ta', label: 'தமிழ்', englishName: 'Tamil', shortCode: 'TA' },
  { code: 'hi', label: 'हिन्दी', englishName: 'Hindi', shortCode: 'HI' },
  { code: 'te', label: 'తెలుగు', englishName: 'Telugu', shortCode: 'TE' },
  { code: 'ml', label: 'മലയാളം', englishName: 'Malayalam', shortCode: 'ML' },
  { code: 'kn', label: 'ಕನ್ನಡ', englishName: 'Kannada', shortCode: 'KN' },
  { code: 'bn', label: 'বাংলা', englishName: 'Bengali', shortCode: 'BN' },
];

/**
 * Derive verified franchise entries strictly from catalog relationships or normalized root title
 * when multiple distinct catalog entries exist. Never fabricates external titles.
 */
export function deriveVerifiedFranchiseOrder(animeInput: any, catalogInput: any[] = []): FranchiseEntry[] {
  if (!animeInput) return [];
  const anime = normalizeAnimeRecord(animeInput);
  if (Array.isArray(animeInput.franchise_entries) && animeInput.franchise_entries.length > 1) {
    return animeInput.franchise_entries.map((entry: any, idx: number) => ({
      id: String(entry.id),
      title: String(entry.title || ''),
      releaseYear: Number(entry.year || entry.releaseYear) || undefined,
      relationType:
        String(entry.id) === String(anime.id)
          ? 'Current'
          : (entry.relation_type as FranchiseEntry['relationType']) || 'Main Story',
      seasonNumber: Number(entry.sequence_number) || idx + 1,
      poster: entry.cover_image || entry.poster,
    }));
  }

  const catalog = normalizeAnimeList(catalogInput);
  if (catalog.length <= 1) return [];

  const getBaseFranchiseKey = (title: string) =>
    title
      .toLowerCase()
      .replace(/\s*(?:season\s*\d+|part\s*\d+|cour\s*\d+|s\d+|:\s*.*)$/i, '')
      .replace(/[^a-z0-9\s]/g, '')
      .trim();

  const currentBase = getBaseFranchiseKey(anime.title);
  if (!currentBase || currentBase.length < 4) return [];

  const related = catalog
    .filter((item) => {
      if (item.id === anime.id) return true;
      const itemBase = getBaseFranchiseKey(item.title);
      return itemBase === currentBase || item.title.toLowerCase().startsWith(currentBase);
    })
    .sort((a, b) => (a.releaseYear || 9999) - (b.releaseYear || 9999));

  if (related.length <= 1) return [];

  const currentIndex = related.findIndex((r) => r.id === anime.id);

  return related.map((item, idx) => {
    let relationType: FranchiseEntry['relationType'] = 'Main Story';
    if (item.id === anime.id) {
      relationType = 'Current';
    } else if (idx < currentIndex) {
      relationType = 'Prequel';
    } else {
      relationType = 'Sequel';
    }
    return {
      id: item.id,
      title: item.title,
      releaseYear: item.releaseYear && item.releaseYear > 1900 ? item.releaseYear : undefined,
      relationType,
      seasonNumber: idx + 1,
      poster: item.poster,
    };
  });
}

function getDubStatusBadgeClasses(
  status: IndianDubStatus | 'Ongoing' | 'Upcoming' | 'Discontinued'
): string {
  switch (status) {
    case 'Complete':
      return 'bg-[#34D399]/15 text-[#059669] dark:text-[#34D399] border-[#34D399]/40';
    case 'Partial':
    case 'Upcoming':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40';
    case 'Ongoing':
      return 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/40';
    case 'Discontinued':
      return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40';
    case 'Announced':
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40';
    case 'Listed':
      return 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-strong)]';
    default:
      return 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]';
  }
}

export const AnimeDetailPage: React.FC<AnimeDetailPageProps> = ({
  anime: animeProp,
  animeId,
  initialAnime,
  onResolvedAnime,
  allAnime = [],
  onClose,
  onSelectGenre,
  isInWatchlist: isInWatchlistProp,
  watchlist,
  onToggleWatchlist,
  watchlistStatus: watchlistStatusProp,
  onUpdateStatus,
  onSelectAnime,
  onEditAnime,
  onShowToast,
  followedIds,
  onToggleFollow,
  onReportIssue,
  user,
  asPage = false,
  isLoading: isLoadingProp = false,
}) => {
  const { getToken } = useAuth();
  const { openSignIn } = useClerk();
  const { t } = useTranslation(['animeDetails', 'common', 'library']);
  const { language: uiLocale } = useLanguage();
  const [fetchedRecord, setFetchedRecord] = useState<any | null>(null);
  const [fetchingDetail, setFetchingDetail] = useState<boolean>(false);
  const [loadedHeroPosterUrl, setLoadedHeroPosterUrl] = useState<string | null>(null);
  const [internalReportOpen, setInternalReportOpen] = useState<boolean>(false);
  const [wsReviewError, setWsReviewError] = useState<string | null>(null);
  const [publishedTranslation, setPublishedTranslation] = useState<AnimeTranslationItem | null>(null);
  const [translationsByLocale, setTranslationsByLocale] = useState<Record<string, AnimeTranslationItem>>({});
  const [preferredDubLocaleCode, setPreferredDubLocaleCode] = useState<string>(() =>
    preferredDubLanguageToLocaleCode(readPreferredDubLanguage())
  );
  const [selectedSynopsisLocale, setSelectedSynopsisLocale] = useState<string>('en');
  const [showOriginalSynopsis, setShowOriginalSynopsis] = useState<boolean>(false);
  const [isSynopsisTranslating, setIsSynopsisTranslating] = useState<boolean>(false);
  const [synopsisTranslationError, setSynopsisTranslationError] = useState<string | null>(null);
  const synopsisRequestIdRef = useRef<number>(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncPreferredDub = () => {
      setPreferredDubLocaleCode(preferredDubLanguageToLocaleCode(readPreferredDubLanguage()));
    };
    window.addEventListener('anidub:preferred-dub-language-changed', syncPreferredDub);
    return () => {
      window.removeEventListener('anidub:preferred-dub-language-changed', syncPreferredDub);
    };
  }, []);

  const onResolvedAnimeRef = useRef(onResolvedAnime);
  useEffect(() => {
    onResolvedAnimeRef.current = onResolvedAnime;
  }, [onResolvedAnime]);

  useEffect(() => {
    const rawTarget = animeProp || initialAnime;
    if (animeId !== null && animeId !== undefined && !animeProp) {
      let cancelled = false;
      setFetchedRecord(null);
      if (!rawTarget) setFetchingDetail(true);
      cloudflareApi
        .getAnimeById(animeId, undefined, { locale: uiLocale })
        .then((res) => {
          if (cancelled || !res) return;
          const record = (res as any).data && typeof (res as any).data === 'object' ? (res as any).data : res;
          if (!record || (!record.id && !record.title)) return;
          setFetchedRecord(record);
          onResolvedAnimeRef.current?.(record);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setFetchingDetail(false);
        });
      return () => {
        cancelled = true;
      };
    } else {
      setFetchedRecord(null);
      setFetchingDetail(false);
    }
  }, [animeId, animeProp, uiLocale]);

  const rawAnimeRecord = animeProp || fetchedRecord || initialAnime;
  const anime: Anime | null = useMemo(() => {
    if (!rawAnimeRecord) return null;
    return normalizeAnimeRecord(rawAnimeRecord);
  }, [rawAnimeRecord]);

  // Auto-resolve synopsis language on Anime Detail load based on the user's Preferred dub language (or UI locale)
  useEffect(() => {
    setShowOriginalSynopsis(false);
    setSynopsisTranslationError(null);
    if (!anime?.id) {
      setPublishedTranslation(null);
      setTranslationsByLocale({});
      setSelectedSynopsisLocale('en');
      setIsSynopsisTranslating(false);
      return;
    }

    let cancelled = false;
    const initialMap: Record<string, AnimeTranslationItem> = {};
    if (
      anime.hasPublishedTranslation &&
      anime.translationLocale &&
      (anime.localizedSynopsis || anime.localizedTitle || anime.localizedDescription)
    ) {
      const preloaded: AnimeTranslationItem = {
        id: 0,
        anime_id: String(anime.id),
        locale: anime.translationLocale,
        localized_title: anime.localizedTitle || null,
        synopsis: anime.localizedSynopsis || null,
        description: anime.localizedDescription || null,
        source_hash: null,
        translation_status: 'published',
        updated_by: null,
        created_at: '',
        updated_at: '',
      };
      initialMap[anime.translationLocale] = preloaded;
      if (anime.translationLocale === uiLocale && preloaded.synopsis?.trim()) {
        setPublishedTranslation(preloaded);
      }
    }

    setTranslationsByLocale(initialMap);

    // Determine target synopsis locale from user's Preferred dub language (or non-English UI locale):
    // - If Preferred dub language is English (and UI locale is English): show original English synopsis with ZERO API calls.
    // - If Preferred dub language is Tamil/Hindi/Telugu/Malayalam/Kannada/Bengali: auto-request that translation.
    const autoTargetLocale =
      preferredDubLocaleCode && preferredDubLocaleCode !== 'en'
        ? preferredDubLocaleCode
        : uiLocale && uiLocale !== 'en'
          ? uiLocale
          : 'en';

    if (autoTargetLocale === 'en' || !anime.synopsis || !anime.synopsis.trim()) {
      setSelectedSynopsisLocale('en');
      setPublishedTranslation(null);
      setIsSynopsisTranslating(false);
      return () => {
        cancelled = true;
      };
    }

    setSelectedSynopsisLocale(autoTargetLocale);
    if (initialMap[autoTargetLocale]?.synopsis?.trim()) {
      setPublishedTranslation(initialMap[autoTargetLocale]);
      setIsSynopsisTranslating(false);
      return () => {
        cancelled = true;
      };
    }

    const reqId = ++synopsisRequestIdRef.current;
    setIsSynopsisTranslating(true);

    const runAutoTranslation = async () => {
      const res = await cloudflareApi.translateAnimeSynopsis(anime.id, autoTargetLocale);
      if (cancelled || synopsisRequestIdRef.current !== reqId) return;

      if (res.ok && res.translatedText.trim()) {
        const resolvedItem: AnimeTranslationItem = {
          id: 0,
          anime_id: String(anime.id),
          locale: autoTargetLocale,
          localized_title: null,
          synopsis: res.translatedText.trim(),
          description: null,
          source_hash: null,
          translation_status: 'published',
          updated_by: res.cached ? 'cached' : 'auto',
          created_at: '',
          updated_at: '',
        };
        setPublishedTranslation(resolvedItem);
        setTranslationsByLocale((prev) => ({ ...prev, [autoTargetLocale]: resolvedItem }));
        setSelectedSynopsisLocale(autoTargetLocale);
        setIsSynopsisTranslating(false);
        setSynopsisTranslationError(null);
        return;
      }

      if (res.status === 429) {
        setIsSynopsisTranslating(false);
        setSynopsisTranslationError(
          res.error || 'Daily translation limit reached. Showing original synopsis.'
        );
        return;
      }

      const fallbackRes = await cloudflareApi.fetchAnimeSynopsis(
        anime.id,
        autoTargetLocale,
        anime.synopsis || ''
      );
      if (cancelled || synopsisRequestIdRef.current !== reqId) return;

      if (fallbackRes.is_translated && fallbackRes.synopsis?.trim()) {
        const resolvedItem: AnimeTranslationItem = {
          id: 0,
          anime_id: String(anime.id),
          locale: autoTargetLocale,
          localized_title: fallbackRes.localized_title || null,
          synopsis: fallbackRes.synopsis.trim(),
          description: null,
          source_hash: null,
          translation_status: 'published',
          updated_by: fallbackRes.source,
          created_at: '',
          updated_at: '',
        };
        setPublishedTranslation(resolvedItem);
        setTranslationsByLocale((prev) => ({ ...prev, [autoTargetLocale]: resolvedItem }));
        setSelectedSynopsisLocale(autoTargetLocale);
        setIsSynopsisTranslating(false);
        setSynopsisTranslationError(null);
      } else {
        setIsSynopsisTranslating(false);
        setSynopsisTranslationError(
          res.error || 'Could not translate synopsis right now. Showing original synopsis.'
        );
      }
    };

    void runAutoTranslation();

    return () => {
      cancelled = true;
    };
  }, [
    anime?.id,
    anime?.synopsis,
    anime?.hasPublishedTranslation,
    anime?.translationLocale,
    anime?.localizedSynopsis,
    anime?.localizedTitle,
    anime?.localizedDescription,
    preferredDubLocaleCode,
    uiLocale,
  ]);

  const isLoading = isLoadingProp || (fetchingDetail && !anime);

  const isInWatchlist = useMemo(() => {
    if (typeof isInWatchlistProp === 'boolean') return isInWatchlistProp;
    if (!anime || !Array.isArray(watchlist)) return false;
    return watchlist.some((item) => {
      const idVal = item && typeof item === 'object' ? item.id : item;
      return String(idVal) === String(anime.id);
    });
  }, [isInWatchlistProp, watchlist, anime]);

  const [activeTab, setActiveTab] = useState<DetailTabId>('overview');
  const [isFollowed, setIsFollowed] = useState(false);
  const [personalWatchStatus, setPersonalWatchStatus] = useState<WatchlistStatus>(
    watchlistStatusProp || 'Plan to Watch'
  );
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [dubReviews, setDubReviews] = useState<DubReviewRecord[]>([]);
  const [dubReviewsSummary, setDubReviewsSummary] = useState<DubReviewAggregate>({
    count: 0,
    overall: null,
    voice_acting: null,
    voice_casting: null,
    translation_quality: null,
    lip_sync: null,
    emotional_delivery: null,
  });
  const [dubReviewsByLanguage, setDubReviewsByLanguage] = useState<
    Record<string, DubReviewAggregate>
  >({});
  const [activeDubLangFilter, setActiveDubLangFilter] = useState<string>('All');
  const [dubReviewSubmitState, setDubReviewSubmitState] = useState<'idle' | 'posting' | 'failed'>(
    'idle'
  );
  const [dubReviewSubmitError, setDubReviewSubmitError] = useState<string | null>(null);
  const [quickRateForceEditCounter, setQuickRateForceEditCounter] = useState<number>(0);
  const [reviewsRateMode, setReviewsRateMode] = useState<'anime' | 'dub'>('anime');
  const [animeUserRatings, setAnimeUserRatings] = useState<AnimeUserRatingsData>(() =>
    createEmptyAnimeUserRatingsData()
  );
  const [animeUserRatingSubmitState, setAnimeUserRatingSubmitState] = useState<
    'idle' | 'posting' | 'failed'
  >('idle');
  const [animeUserRatingSubmitError, setAnimeUserRatingSubmitError] = useState<string | null>(
    null
  );
  const [d1FranchiseEntries, setD1FranchiseEntries] = useState<FranchiseLinkItem[]>([]);
  const [verifiedCastEntries, setVerifiedCastEntries] = useState<VerifiedCastEntry[]>([]);
  const [verifiedCastLanguages, setVerifiedCastLanguages] = useState<string[]>([]);
  const [verifiedCastByLanguage, setVerifiedCastByLanguage] = useState<
    Record<string, VerifiedCastEntry[]>
  >({});
  const [watchedEpisodesBySeason, setWatchedEpisodesBySeason] = useState<Record<number, number[]>>({
    1: [],
  });
  const [progressUndoSnapshot, setProgressUndoSnapshot] = useState<Record<number, number[]> | null>(
    null
  );
  const [selectedProgressSeason, setSelectedProgressSeason] = useState<number>(1);
  const [selectedProgressSeasonKey, setSelectedProgressSeasonKey] = useState<string>('');
  const [selectedProgressPartId, setSelectedProgressPartId] = useState<string>('all');
  const [selectedEpisodeChunkIdx, setSelectedEpisodeChunkIdx] = useState<number>(0);
  const [selectedMatrixSeason, setSelectedMatrixSeason] = useState<number>(1);
  const [selectedMatrixSeasonKey, setSelectedMatrixSeasonKey] = useState<string>('');
  const [selectedPartId, setSelectedPartId] = useState<string>('all');
  const [isSynopsisExpanded, setIsSynopsisExpanded] = useState(false);
  const [spoilerShieldEnabled, setSpoilerShieldEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('anidub_spoiler_shield');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [revealedReviewIds, setRevealedReviewIds] = useState<Record<string, boolean>>({});
  const [watchlistPopped, setWatchlistPopped] = useState(false);
  const [plusOnePopped, setPlusOnePopped] = useState(false);
  const [isShareSheetOpen, setIsShareSheetOpen] = useState(false);
  const [istNowMs, setIstNowMs] = useState<number>(() => Date.now());

  // Periodically refresh current timestamp while Watch Progress tab is open so episodes
  // releasing today automatically unlock once their IST broadcast time passes.
  useEffect(() => {
    if (activeTab !== 'progress') return;
    setIstNowMs(Date.now());
    const intervalId = window.setInterval(() => {
      setIstNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(intervalId);
  }, [activeTab]);

  const modalContainerRef = useRef<HTMLDivElement>(null);
  const whereToWatchRef = useRef<HTMLElement>(null);
  const previousActiveElementRef = useRef<HTMLElement | null>(null);
  const lastInitializedAnimeIdRef = useRef<string | null>(null);
  const lastTrackedOttImpressionAnimeIdRef = useRef<string | null>(null);

  const mergedAnimeRecord = useMemo(
    () =>
      anime
        ? {
            ...(initialAnime || {}),
            ...(fetchedRecord || {}),
            ...(rawAnimeRecord || {}),
            ...anime,
          }
        : null,
    [anime, fetchedRecord, initialAnime, rawAnimeRecord]
  );
  const dubProgress = useMemo(
    () => (mergedAnimeRecord ? buildDubProgressBreakdown(mergedAnimeRecord) : null),
    [mergedAnimeRecord]
  );
  const seasonBreakdowns: NormalizedSeasonBreakdown[] = useMemo(
    () =>
      mergedAnimeRecord
        ? normalizeDubSeasonBreakdowns(mergedAnimeRecord, new Date(istNowMs))
        : [],
    [mergedAnimeRecord, istNowMs]
  );
  const indianDubCards = useMemo(
    () =>
      mergedAnimeRecord
        ? buildIndianDubIntelligenceCards(mergedAnimeRecord, dubProgress)
        : [],
    [mergedAnimeRecord, dubProgress]
  );
  const franchiseEntries = useMemo(
    () => (anime ? deriveVerifiedFranchiseOrder(anime, allAnime) : []),
    [anime, allAnime]
  );
  const heroRating = useMemo(() => (anime ? resolveSingleHeroRating(anime) : null), [anime]);
  const officialTrailer = useMemo(
    () => resolveOfficialTrailerFromAnime(mergedAnimeRecord),
    [mergedAnimeRecord]
  );

  // Accessibility: Focus trap, Escape key to close, and background scroll lock when rendered as modal
  useEffect(() => {
    if (asPage || !anime) return;

    previousActiveElementRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && modalContainerRef.current) {
        const focusable = modalContainerRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      if (previousActiveElementRef.current && typeof previousActiveElementRef.current.focus === 'function') {
        previousActiveElementRef.current.focus();
      }
    };
  }, [asPage, anime, onClose]);

  /**
   * ROOT-CAUSE TAB BUG FIX:
   * Anime initialization runs ONLY when `anime?.id` actually changes to a different anime.
   * Never depends on `followedIds`, watchlist updates, or parent callback references so
   * `activeTab`, selected season, and reviews NEVER snap back to Overview during interactions.
   */
  useEffect(() => {
    const nextId = anime?.id ? String(anime.id) : null;
    if (!shouldResetDetailTabOnPropChange(lastInitializedAnimeIdRef.current, nextId) || !nextId) {
      return;
    }
    lastInitializedAnimeIdRef.current = nextId;

    setActiveTab('overview');
    setSelectedProgressSeason(1);
    setSelectedProgressSeasonKey('');
    setSelectedProgressPartId('all');
    setSelectedEpisodeChunkIdx(0);
    setSelectedMatrixSeason(1);
    setSelectedMatrixSeasonKey('');
    setSelectedPartId('all');
    setIsSynopsisExpanded(false);
    setProgressUndoSnapshot(null);
    setActiveDubLangFilter('All');
    setDubReviewSubmitState('idle');
    setDubReviewSubmitError(null);
    setReviewsRateMode('anime');
    setAnimeUserRatingSubmitState('idle');
    setAnimeUserRatingSubmitError(null);
    setAnimeUserRatings(createEmptyAnimeUserRatingsData(nextId));
    setWsReviewError(null);
    setD1FranchiseEntries([]);
    setVerifiedCastEntries([]);
    setVerifiedCastLanguages([]);
    setVerifiedCastByLanguage({});

    const storage = typeof window !== 'undefined' ? window.localStorage : null;
    setWatchedEpisodesBySeason(readStoredWatchedEpisodesBySeason(nextId, storage));
    setPersonalWatchStatus(
      readPersonalWatchStatus(nextId, watchlistStatusProp || 'Plan to Watch', storage)
    );

    let cancelled = false;
    const fetchDetailsData = async () => {
      let token: string | null = null;
      if (user?.id) {
        try {
          token = await getToken();
        } catch {
          token = null;
        }
      }

      const [legacyRes, dubReviewsRes, userRatingsRes, franchiseRes, castRes, progressRes] =
        await Promise.allSettled([
          cloudflareApi.getReviews(nextId),
          cloudflareApi.fetchDubReviews(nextId, undefined, token),
          cloudflareApi.fetchAnimeUserRatings(nextId, token),
          cloudflareApi.fetchAnimeFranchise(nextId),
          cloudflareApi.fetchAnimeCast(nextId),
          user?.id ? cloudflareApi.getWatchProgress(nextId, token) : Promise.resolve(null),
        ]);

      if (cancelled) return;

      if (
        user?.id &&
        progressRes.status === 'fulfilled' &&
        progressRes.value &&
        (progressRes.value.episode > 0 || progressRes.value.completed)
      ) {
        hydrateProgressToStorage([progressRes.value], user.id, storage, {
          preserveExistingDetailedSets: true,
          emitEvent: false,
        });
        setWatchedEpisodesBySeason(readStoredWatchedEpisodesBySeason(nextId, storage));
        if (progressRes.value.completed) {
          setPersonalWatchStatus('Completed');
        } else if (progressRes.value.episode > 0) {
          setPersonalWatchStatus((prev) =>
            prev === 'Plan to Watch' || prev === 'Completed' ? 'Watching' : prev
          );
        }
      }

      if (legacyRes.status === 'fulfilled' && legacyRes.value && legacyRes.value.length > 0) {
        setReviews(legacyRes.value);
      } else {
        try {
          const allReviews = JSON.parse(localStorage.getItem('anime_reviews') || '{}');
          setReviews(Array.isArray(allReviews[nextId]) ? allReviews[nextId] : []);
        } catch {
          setReviews([]);
        }
      }

      const localDubReviews = readLocalDubReviewsForAnime(nextId);
      const remoteDubReviews =
        dubReviewsRes.status === 'fulfilled' ? dubReviewsRes.value.reviews : [];
      const mergedDubReviews = mergeRemoteAndLocalDubReviews(remoteDubReviews, localDubReviews);
      setDubReviews(mergedDubReviews);
      setDubReviewsSummary(computeDubReviewAggregates(mergedDubReviews));
      setDubReviewsByLanguage(computeDubReviewAggregatesByLanguage(mergedDubReviews));

      if (userRatingsRes.status === 'fulfilled') {
        setAnimeUserRatings(userRatingsRes.value);
      }

      if (franchiseRes.status === 'fulfilled') {
        setD1FranchiseEntries(franchiseRes.value.entries);
      }

      if (castRes.status === 'fulfilled') {
        setVerifiedCastEntries(castRes.value.entries);
        setVerifiedCastLanguages(castRes.value.languages);
        setVerifiedCastByLanguage(castRes.value.byLanguage);
      }
    };
    void fetchDetailsData();

    const handleSynced = () => {
      const targetStorage = typeof window !== 'undefined' ? window.localStorage : null;
      setWatchedEpisodesBySeason(readStoredWatchedEpisodesBySeason(nextId, targetStorage));
      setPersonalWatchStatus(
        readPersonalWatchStatus(nextId, watchlistStatusProp || 'Plan to Watch', targetStorage)
      );
    };
    if (typeof window !== 'undefined') {
      window.addEventListener(PROGRESS_SYNCED_EVENT, handleSynced);
    }

    return () => {
      cancelled = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener(PROGRESS_SYNCED_EVENT, handleSynced);
      }
    };
  }, [anime?.id, user?.id]);

  // Refresh viewer-scoped ratings & ownership flags if user signs in/out while viewing this anime (never resets activeTab)
  useEffect(() => {
    const animeIdStr = anime?.id ? String(anime.id) : null;
    if (!animeIdStr || !user?.id) return;
    let cancelled = false;
    const syncAuthRatings = async () => {
      try {
        const token = await getToken();
        if (cancelled || !token) return;
        const [userRatingsData, dubData] = await Promise.all([
          cloudflareApi.fetchAnimeUserRatings(animeIdStr, token),
          cloudflareApi.fetchDubReviews(animeIdStr, undefined, token),
        ]);
        if (cancelled) return;
        setAnimeUserRatings(userRatingsData);
        const localDubReviews = readLocalDubReviewsForAnime(animeIdStr);
        const mergedDubReviews = mergeRemoteAndLocalDubReviews(dubData.reviews, localDubReviews);
        setDubReviews(mergedDubReviews);
        setDubReviewsSummary(computeDubReviewAggregates(mergedDubReviews));
        setDubReviewsByLanguage(computeDubReviewAggregatesByLanguage(mergedDubReviews));
      } catch {
        // non-fatal auth refresh
      }
    };
    void syncAuthRatings();
    return () => {
      cancelled = true;
    };
  }, [anime?.id, user?.id]);

  // Separate effect for Follow state sync (never resets activeTab or progress)
  const followedIdsKey = Array.isArray(followedIds) ? followedIds.join(',') : '__local__';
  useEffect(() => {
    if (!anime?.id) return;
    if (Array.isArray(followedIds) && followedIds.length > 0) {
      setIsFollowed(followedIds.includes(anime.id));
    } else {
      try {
        const follows = JSON.parse(localStorage.getItem('anime_follows') || '[]');
        setIsFollowed(Array.isArray(follows) && follows.includes(anime.id));
      } catch {
        setIsFollowed(false);
      }
    }
  }, [anime?.id, followedIdsKey]);

  // Separate effect for external watchlist status prop updates (never resets activeTab)
  useEffect(() => {
    if (watchlistStatusProp) {
      setPersonalWatchStatus(watchlistStatusProp);
    }
  }, [watchlistStatusProp]);

  // Silent Phase 3 & 3.5 Demand Intelligence: track anime_detail_view, OTT impressions & non-English translation requests
  useEffect(() => {
    if (!anime?.id) return;
    const animeIdStr = String(anime.id);
    if (lastTrackedOttImpressionAnimeIdRef.current !== animeIdStr) {
      lastTrackedOttImpressionAnimeIdRef.current = animeIdStr;
      void cloudflareApi.trackDemandEvent({
        event_type: 'anime_detail_view',
        anime_id: animeIdStr,
        language_code: uiLocale,
      });
      const platforms = Array.isArray(anime.platforms)
        ? anime.platforms.filter((p) => Boolean(p && p.trim().length > 0))
        : [];
      for (const platformName of platforms) {
        void cloudflareApi.trackDemandEvent({
          event_type: 'ott_impression',
          anime_id: animeIdStr,
          platform_name: platformName,
          language_code: uiLocale,
        });
      }
    }
    if (uiLocale && uiLocale !== 'en') {
      void cloudflareApi.trackDemandEvent({
        event_type: 'translation_request',
        anime_id: animeIdStr,
        language_code: uiLocale,
      });
    }
  }, [anime?.id, anime?.platforms, uiLocale]);

  // Live authenticated WebSocket listener for real-time review updates & error propagation
  useEffect(() => {
    if (!anime?.id || typeof WebSocket === 'undefined') return;
    let isMounted = true;
    let ws: WebSocket | null = null;
    try {
      const wsUrl = getCloudflareWsUrl('/ws');
      ws = new WebSocket(wsUrl);
      ws.onopen = async () => {
        if (!isMounted || !ws || ws.readyState !== WebSocket.OPEN) return;
        if (user) {
          try {
            const token = await getToken();
            if (token && ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: 'auth',
                  token,
                  username: getVerifiedClerkUsername(user) || user.name || 'AnimeFan_IN',
                })
              );
            }
          } catch {
            // Non-fatal auth handshake fallback
          }
        }
      };
      ws.onmessage = (event) => {
        if (!isMounted) return;
        try {
          const msgData = JSON.parse(event.data);
          if (msgData?.type === 'error') {
            const errMsg = msgData.error || msgData.message || 'Live update error.';
            setWsReviewError(errMsg);
            return;
          }
          if (msgData?.type === 'review' && String(msgData.anime_id) === String(anime.id)) {
            setReviews((prev) => {
              const incomingId = String(msgData.id || Date.now());
              if (prev.some((r) => r.id === incomingId)) return prev;
              return [
                {
                  id: incomingId,
                  userName: msgData.user_name || msgData.userName || 'AnimeFan_IN',
                  rating: Number(msgData.rating) || 8,
                  comment: msgData.comment || '',
                  date: 'Just now',
                  likes: 0,
                  isSpoiler: Boolean(msgData.isSpoiler),
                },
                ...prev,
              ];
            });
          }
        } catch {
          // Ignore malformed payloads
        }
      };
    } catch {
      // Fallback to REST reviews
    }
    return () => {
      isMounted = false;
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, [anime?.id, user, getToken]);

  useEffect(() => {
    if (!anime || typeof document === 'undefined' || !asPage) return;
    const origin = resolveActiveSiteOrigin();
    const primaryJsonLd = buildAnimeJsonLd(
      {
        id: anime.id,
        slug: anime.slug,
        title: anime.title,
        synopsis: anime.synopsis,
        poster: anime.poster,
        type: anime.type,
        releaseYear: anime.releaseYear,
        rating: anime.rating,
        episodesCount: anime.episodesCount,
        languages: anime.languages,
        genres: anime.genres,
        studio: anime.studio,
      },
      origin,
      undefined,
      {
        locale: uiLocale,
        translation: publishedTranslation,
      }
    );
    const breadcrumbJsonLd = buildAnimeBreadcrumbJsonLd(
      {
        id: anime.id,
        slug: anime.slug,
        title: anime.title,
      },
      origin,
      undefined,
      {
        locale: uiLocale,
        translation: publishedTranslation,
      }
    );
    const faqJsonLd = buildAnimeFaqJsonLd(
      {
        id: anime.id,
        slug: anime.slug,
        title: anime.title,
        type: anime.type,
        languages: anime.languages,
        platform: (anime as unknown as Record<string, unknown>).platform,
        platforms: (anime as unknown as Record<string, unknown>).platforms,
        platforms_data:
          (anime as unknown as Record<string, unknown>).platformsData ??
          (anime as unknown as Record<string, unknown>).platforms_data,
        streaming_links:
          (anime as unknown as Record<string, unknown>).streamingLinks ??
          (anime as unknown as Record<string, unknown>).streaming_links,
        mixed_entries:
          (anime as unknown as Record<string, unknown>).mixedEntries ??
          (anime as unknown as Record<string, unknown>).mixed_entries,
        episodes_count: anime.episodesCount,
        seasons_count:
          (anime as unknown as Record<string, unknown>).seasonsCount ??
          (anime as unknown as Record<string, unknown>).seasons_count,
      },
      origin
    );
    const upsertSlot = (selector: string, payload: string, attrs: Record<string, string>) => {
      const matches = Array.from(document.head.querySelectorAll(selector));
      const el = matches[0] ?? document.createElement('script');
      matches.slice(1).forEach((dup) => dup.remove());
      el.setAttribute('type', 'application/ld+json');
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, v);
      }
      el.textContent = payload;
      if (!matches[0]) document.head.appendChild(el);
    };
    upsertSlot(
      'script[type="application/ld+json"]:not([data-seo-breadcrumb="true"]):not([data-seo-faq="true"])',
      primaryJsonLd,
      { 'data-ssr-jsonld': 'true' }
    );
    upsertSlot(
      'script[type="application/ld+json"][data-seo-breadcrumb="true"]',
      breadcrumbJsonLd,
      { 'data-ssr-jsonld': 'true', 'data-seo-breadcrumb': 'true' }
    );
    upsertSlot(
      'script[type="application/ld+json"][data-seo-faq="true"]',
      faqJsonLd,
      { 'data-ssr-jsonld': 'true', 'data-seo-faq': 'true' }
    );
  }, [anime, asPage, uiLocale, publishedTranslation]);

  if (isLoading) {
    return (
      <div
        className={
          asPage
            ? 'max-w-[1280px] mx-auto px-4 sm:px-6 py-6'
            : 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm'
        }
      >
        <div className="w-full max-w-4xl mx-auto">
          <DetailModalSkeleton />
        </div>
      </div>
    );
  }

  if (!anime) return null;

  const getSeasonBreakdownKey = (s: NormalizedSeasonBreakdown, idx: number): string =>
    s.entryKey || `season_${s.seasonNumber}_${idx}`;

  const currentSeasonObj =
    (selectedProgressSeasonKey
      ? seasonBreakdowns.find((s, idx) => getSeasonBreakdownKey(s, idx) === selectedProgressSeasonKey)
      : undefined) ||
    seasonBreakdowns.find((s) => s.seasonNumber === selectedProgressSeason) ||
    seasonBreakdowns[0];
  const activeProgressSeasonKey = currentSeasonObj
    ? getSeasonBreakdownKey(
        currentSeasonObj,
        Math.max(0, seasonBreakdowns.indexOf(currentSeasonObj))
      )
    : '';
  const isAnimeMovieType = String(anime.type || '').trim().toLowerCase().includes('movie');
  const progressSeasonParts =
    !isAnimeMovieType && Array.isArray(currentSeasonObj?.parts) ? currentSeasonObj.parts : [];
  const activeProgressPart =
    selectedProgressPartId === 'all'
      ? null
      : progressSeasonParts.find((part) => part.id === selectedProgressPartId) || null;
  const disabledUpcomingProgressParts = progressSeasonParts.filter((part) =>
    isWatchProgressPartDisabled(part)
  );
  const progressSeasonState = resolveWatchProgressSeasonState({
    currentSeasonObj,
    seasonCount: seasonBreakdowns.length,
    animeEpisodesCount: anime.episodesCount,
    selectedPartId: activeProgressPart ? activeProgressPart.id : 'all',
  });
  const currentSeasonMaxEpisodes = progressSeasonState.maxEpisodes;

  const istNowDate = new Date(istNowMs);

  const getSeasonReleaseCap = (seasonNum: number): number | null => {
    const sObj =
      seasonBreakdowns.find((s) => s.seasonNumber === seasonNum) ||
      (seasonNum === 1 ? seasonBreakdowns[0] : undefined);
    const sState = resolveWatchProgressSeasonState({
      currentSeasonObj: sObj,
      seasonCount: seasonBreakdowns.length,
      animeEpisodesCount: seasonNum === 1 ? anime.episodesCount : null,
    });
    if (sState.isDisabledUpcoming) {
      return 0;
    }
    const sTotal = sState.maxEpisodes;
    const rel = resolveSeasonReleasedEpisodes({
      anime: mergedAnimeRecord,
      seasonNumber: seasonNum,
      totalEpisodes: sTotal,
      seasonBreakdown: sObj || null,
      totalSeasons: Math.max(1, seasonBreakdowns.length),
      now: istNowDate,
    });
    if (sObj?.isUpcoming && !rel.isRestricted) {
      return 0;
    }
    return rel.isRestricted ? rel.releasedEpisodes : sTotal;
  };

  const clampWatchedMapToReleased = (
    bySeason: Record<number, number[]>
  ): Record<number, number[]> => {
    const clamped: Record<number, number[]> = {};
    for (const [rawSeasonKey, epList] of Object.entries(bySeason)) {
      const sNum = Number(rawSeasonKey);
      if (!Number.isFinite(sNum) || sNum < 1) continue;
      const cap = getSeasonReleaseCap(sNum);
      clamped[sNum] = cap === 0 ? [] : normalizeWatchedEpisodeList(epList || [], cap);
    }
    return clamped;
  };

  const hasExplicitPartRange = Boolean(
    activeProgressPart &&
      !progressSeasonState.isDisabledUpcoming &&
      typeof progressSeasonState.episodeRangeStart === 'number' &&
      typeof progressSeasonState.episodeRangeEnd === 'number' &&
      progressSeasonState.episodeRangeEnd >= progressSeasonState.episodeRangeStart
  );
  const progressRangeStart = hasExplicitPartRange
    ? (progressSeasonState.episodeRangeStart as number)
    : 1;
  const progressRangeEnd = hasExplicitPartRange
    ? (progressSeasonState.episodeRangeEnd as number)
    : currentSeasonMaxEpisodes;

  const rawSeasonReleaseInfo = resolveSeasonReleasedEpisodes({
    anime: mergedAnimeRecord,
    seasonNumber: selectedProgressSeason,
    totalEpisodes: hasExplicitPartRange
      ? (currentSeasonObj?.totalEpisodes ?? progressRangeEnd)
      : currentSeasonMaxEpisodes,
    seasonBreakdown: currentSeasonObj || null,
    totalSeasons: Math.max(1, seasonBreakdowns.length),
    now: istNowDate,
  });
  const seasonReleaseInfo =
    currentSeasonObj?.isUpcoming && !rawSeasonReleaseInfo.isRestricted
      ? {
          ...rawSeasonReleaseInfo,
          releasedEpisodes: 0,
          isRestricted: Boolean(currentSeasonMaxEpisodes && currentSeasonMaxEpisodes > 0),
          helperText:
            progressSeasonState.releaseHelperText ||
            'Upcoming • Episodes unlock on premiere',
        }
      : rawSeasonReleaseInfo;

  const seasonLevelMaxEpisodes =
    hasExplicitPartRange && progressRangeEnd !== null
      ? Math.max(currentSeasonObj?.totalEpisodes ?? 0, progressRangeEnd)
      : currentSeasonMaxEpisodes;

  const currentSeasonTrackableMax = progressSeasonState.isDisabledUpcoming
    ? 0
    : seasonReleaseInfo.isRestricted
      ? seasonReleaseInfo.releasedEpisodes
      : seasonLevelMaxEpisodes;

  const partTrackableCount =
    hasExplicitPartRange && progressRangeEnd !== null
      ? progressSeasonState.isDisabledUpcoming
        ? 0
        : currentSeasonTrackableMax !== null
          ? Math.max(0, Math.min(progressRangeEnd, currentSeasonTrackableMax) - progressRangeStart + 1)
          : currentSeasonMaxEpisodes
      : currentSeasonTrackableMax;

  const rawCurrentSeasonWatchedList = watchedEpisodesBySeason[selectedProgressSeason] || [];
  const seasonNormalizedWatchedList =
    currentSeasonTrackableMax === 0
      ? []
      : normalizeWatchedEpisodeList(rawCurrentSeasonWatchedList, currentSeasonTrackableMax);
  const currentSeasonWatchedList =
    hasExplicitPartRange && progressRangeEnd !== null
      ? seasonNormalizedWatchedList.filter(
          (ep) => ep >= progressRangeStart && ep <= progressRangeEnd
        )
      : seasonNormalizedWatchedList;

  const rawEpisodeStats = computeEpisodeProgressStats(
    hasExplicitPartRange
      ? currentSeasonWatchedList.map((ep) => ep - progressRangeStart + 1)
      : currentSeasonWatchedList,
    currentSeasonMaxEpisodes,
    partTrackableCount
  );
  const episodeStats =
    hasExplicitPartRange && rawEpisodeStats.nextEpisode !== null
      ? {
          ...rawEpisodeStats,
          nextEpisode: rawEpisodeStats.nextEpisode + progressRangeStart - 1,
        }
      : rawEpisodeStats;
  const allReleasedWatched =
    seasonReleaseInfo.isRestricted &&
    partTrackableCount !== null &&
    (partTrackableCount === 0 || episodeStats.watchedCount >= partTrackableCount);

  const episodeRanges: EpisodeRangeChunk[] = (() => {
    if (hasExplicitPartRange && progressRangeEnd !== null) {
      const span = progressRangeEnd - progressRangeStart + 1;
      if (span <= 50) return [];
      const chunks: EpisodeRangeChunk[] = [];
      let idx = 0;
      for (let start = progressRangeStart; start <= progressRangeEnd; start += 50) {
        const end = Math.min(progressRangeEnd, start + 49);
        chunks.push({ index: idx, start, end, label: `${start}–${end}` });
        idx += 1;
      }
      return chunks;
    }
    return currentSeasonMaxEpisodes && currentSeasonMaxEpisodes > 50
      ? getEpisodeRanges(currentSeasonMaxEpisodes, 50)
      : [];
  })();
  const activeEpisodeRange =
    episodeRanges[selectedEpisodeChunkIdx] ||
    (hasExplicitPartRange && progressRangeEnd !== null
      ? {
          index: 0,
          start: progressRangeStart,
          end: progressRangeEnd,
          label: `${progressRangeStart}–${progressRangeEnd}`,
        }
      : currentSeasonMaxEpisodes
        ? { index: 0, start: 1, end: currentSeasonMaxEpisodes, label: `1–${currentSeasonMaxEpisodes}` }
        : null);

  const persistWatchedBySeason = async (
    nextBySeason: Record<number, number[]>,
    saveUndo = true,
    overrideStatus?: WatchlistStatus
  ) => {
    const clampedBySeason = clampWatchedMapToReleased(nextBySeason);
    if (saveUndo) {
      setProgressUndoSnapshot(watchedEpisodesBySeason);
    }
    setWatchedEpisodesBySeason(clampedBySeason);
    const storage = typeof window !== 'undefined' ? window.localStorage : null;
    const totalWatchedAcrossSeasons = writeStoredWatchedEpisodesBySeason(
      anime.id,
      clampedBySeason,
      storage
    );

    const effectiveStatus = overrideStatus || personalWatchStatus || 'Watching';
    const isCompleted = effectiveStatus === 'Completed';
    const totalKnown =
      anime.episodesCount && anime.episodesCount > 0
        ? anime.episodesCount
        : currentSeasonMaxEpisodes ?? null;
    const numericId = Number(anime.id);

    if (totalWatchedAcrossSeasons > 0 && (overrideStatus || !personalWatchStatus || personalWatchStatus === 'Plan to Watch')) {
      setPersonalWatchStatus(effectiveStatus);
      writePersonalWatchStatus(anime.id, effectiveStatus, storage);
    }

    if (Number.isInteger(numericId) && numericId > 0) {
      saveAnimeWatchProgress(
        numericId,
        {
          animeId: numericId,
          season: selectedProgressSeason,
          episode: totalWatchedAcrossSeasons,
          totalEpisodes: totalKnown,
          completed: isCompleted,
        },
        storage,
        user?.id
      );
      setAnimeLibraryStatus(
        numericId,
        watchlistStatusToLibraryStatus(effectiveStatus),
        user?.id,
        storage
      );
      try {
        if (storage) {
          const v2 = JSON.parse(storage.getItem('anidub_watchlist_status_v2') || '{}');
          v2[String(numericId)] = effectiveStatus;
          storage.setItem('anidub_watchlist_status_v2', JSON.stringify(v2));
        }
      } catch {
        // Ignore storage errors
      }
      dispatchProgressSynced({ source: 'detail-update', animeId: numericId });
    }

    if (totalWatchedAcrossSeasons > 0) {
      onUpdateStatus?.(anime.id, effectiveStatus);
      if (!isInWatchlist) {
        onToggleWatchlist(anime.id);
      }
    }

    if (user?.id && Number.isInteger(numericId) && numericId > 0) {
      try {
        const token = await getToken().catch(() => null);
        const res = await cloudflareApi.saveWatchProgressDetailed(
          {
            animeId: numericId,
            season: selectedProgressSeason,
            episode: totalWatchedAcrossSeasons,
            totalEpisodes: totalKnown,
            completed: isCompleted,
            status: effectiveStatus,
            watchedEpisodes: clampedBySeason,
          },
          token
        );
        if (res.ok) {
          const count = Object.keys(readLocalProgressSnapshot(user.id)).length;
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
            httpStatus: res.status,
            errorMessage: res.error || 'Failed to save progress',
          });
          onShowToast?.(
            `Sync failed (${res.status ? `HTTP ${res.status}: ` : ''}${res.error || 'Save failed'})`,
            'error'
          );
        }
      } catch (err: any) {
        const msg = String(err?.message || 'Network error');
        setCloudSyncStatus({ state: 'error', httpStatus: null, errorMessage: msg });
        onShowToast?.(`Sync failed: ${msg}`, 'error');
      }
    }
  };

  const handleToggleEpisode = (episodeNumber: number) => {
    if (currentSeasonTrackableMax !== null && episodeNumber > currentSeasonTrackableMax) {
      return;
    }
    const nextSeasonList = toggleEpisodeNumber(
      seasonNormalizedWatchedList,
      episodeNumber,
      currentSeasonTrackableMax
    );
    const nextBySeason = {
      ...watchedEpisodesBySeason,
      [selectedProgressSeason]: nextSeasonList,
    };
    const scopedNextList =
      hasExplicitPartRange && progressRangeEnd !== null
        ? nextSeasonList
            .filter((ep) => ep >= progressRangeStart && ep <= progressRangeEnd)
            .map((ep) => ep - progressRangeStart + 1)
        : nextSeasonList;
    const nextStats = computeEpisodeProgressStats(
      scopedNextList,
      currentSeasonMaxEpisodes,
      partTrackableCount
    );
    let nextStatus = personalWatchStatus;
    if (
      !activeProgressPart &&
      nextStats.isCompleted &&
      !seasonReleaseInfo.isRestricted &&
      seasonBreakdowns.length <= 1
    ) {
      nextStatus = 'Completed';
      setPersonalWatchStatus('Completed');
      writePersonalWatchStatus(anime.id, 'Completed', typeof window !== 'undefined' ? window.localStorage : null);
      onUpdateStatus?.(anime.id, 'Completed');
    } else if (
      nextStats.watchedCount > 0 &&
      (personalWatchStatus === 'Plan to Watch' ||
        (seasonReleaseInfo.isRestricted && personalWatchStatus === 'Completed'))
    ) {
      nextStatus = 'Watching';
      setPersonalWatchStatus('Watching');
      writePersonalWatchStatus(anime.id, 'Watching', typeof window !== 'undefined' ? window.localStorage : null);
      onUpdateStatus?.(anime.id, 'Watching');
    }
    void persistWatchedBySeason(nextBySeason, true, nextStatus);
  };

  const handleStepEpisodeCount = (nextCount: number) => {
    const nextList =
      currentSeasonTrackableMax === 0
        ? []
        : createWatchedSetFromCount(nextCount, currentSeasonTrackableMax);
    const nextBySeason = {
      ...watchedEpisodesBySeason,
      [selectedProgressSeason]: nextList,
    };
    void persistWatchedBySeason(nextBySeason, true);
  };

  const handleIncrementNextEpisode = () => {
    if (episodeStats.nextEpisode) {
      handleToggleEpisode(episodeStats.nextEpisode);
      onShowToast?.(`Marked Episode ${episodeStats.nextEpisode} as watched`, 'success');
    } else if (!seasonReleaseInfo.isRestricted && !hasExplicitPartRange) {
      handleStepEpisodeCount(episodeStats.watchedCount + 1);
    }
  };

  const handleMarkAllWatched = () => {
    let nextList: number[] = [];
    if (hasExplicitPartRange && progressRangeEnd !== null) {
      const upperBound =
        currentSeasonTrackableMax !== null
          ? Math.min(progressRangeEnd, currentSeasonTrackableMax)
          : progressRangeEnd;
      if (upperBound < progressRangeStart) return;
      const merged = new Set(seasonNormalizedWatchedList);
      for (let ep = progressRangeStart; ep <= upperBound; ep += 1) {
        merged.add(ep);
      }
      nextList = Array.from(merged).sort((a, b) => a - b);
    } else {
      const targetEpisodeCap = seasonReleaseInfo.isRestricted
        ? seasonReleaseInfo.releasedEpisodes
        : currentSeasonMaxEpisodes;
      if (!targetEpisodeCap || targetEpisodeCap <= 0) return;
      nextList = markAllEpisodesWatched(targetEpisodeCap);
    }

    const nextBySeason = {
      ...watchedEpisodesBySeason,
      [selectedProgressSeason]: nextList,
    };
    let nextStatus = personalWatchStatus;
    if (!activeProgressPart && !seasonReleaseInfo.isRestricted && seasonBreakdowns.length <= 1) {
      nextStatus = 'Completed';
      setPersonalWatchStatus('Completed');
      writePersonalWatchStatus(anime.id, 'Completed', typeof window !== 'undefined' ? window.localStorage : null);
      onUpdateStatus?.(anime.id, 'Completed');
    } else if (
      seasonReleaseInfo.isRestricted &&
      (personalWatchStatus === 'Plan to Watch' || personalWatchStatus === 'Completed')
    ) {
      nextStatus = 'Watching';
      setPersonalWatchStatus('Watching');
      writePersonalWatchStatus(anime.id, 'Watching', typeof window !== 'undefined' ? window.localStorage : null);
      onUpdateStatus?.(anime.id, 'Watching');
    }
    void persistWatchedBySeason(nextBySeason, true, nextStatus);
    onShowToast?.(
      hasExplicitPartRange && progressRangeEnd !== null
        ? `Marked ${activeProgressPart?.name || 'Part'} (${progressRangeStart}–${
            currentSeasonTrackableMax !== null
              ? Math.min(progressRangeEnd, currentSeasonTrackableMax)
              : progressRangeEnd
          }) as watched`
        : seasonReleaseInfo.isRestricted
          ? `Marked ${seasonReleaseInfo.releasedEpisodes} released episode${seasonReleaseInfo.releasedEpisodes === 1 ? '' : 's'} as watched`
          : `Marked Season ${selectedProgressSeason} as watched`,
      'success'
    );
  };

  const handleResetSeasonProgress = () => {
    const nextList =
      hasExplicitPartRange && progressRangeEnd !== null
        ? seasonNormalizedWatchedList.filter(
            (ep) => ep < progressRangeStart || ep > progressRangeEnd
          )
        : [];
    const nextBySeason = {
      ...watchedEpisodesBySeason,
      [selectedProgressSeason]: nextList,
    };
    void persistWatchedBySeason(nextBySeason, true);
    onShowToast?.(
      hasExplicitPartRange && activeProgressPart
        ? `Reset ${activeProgressPart.name} progress`
        : `Reset Season ${selectedProgressSeason} progress`,
      'info'
    );
  };

  const handleUndoProgress = () => {
    if (!progressUndoSnapshot) return;
    const snapshot = progressUndoSnapshot;
    setProgressUndoSnapshot(null);
    void persistWatchedBySeason(snapshot, false);
    onShowToast?.('Progress change undone', 'info');
  };

  const handlePersonalStatusChange = (nextStatus: WatchlistStatus) => {
    const storage = typeof window !== 'undefined' ? window.localStorage : null;
    setPersonalWatchStatus(nextStatus);
    writePersonalWatchStatus(anime.id, nextStatus, storage);
    const numericId = Number(anime.id);
    const totalWatched = Object.values(watchedEpisodesBySeason).reduce(
      (sum, list) => sum + list.length,
      0
    );
    const totalKnown =
      anime.episodesCount && anime.episodesCount > 0
        ? anime.episodesCount
        : currentSeasonMaxEpisodes ?? null;
    const completedEpisodeCount =
      nextStatus === 'Completed' && totalKnown && totalKnown > 0
        ? Math.max(totalWatched, totalKnown)
        : totalWatched;
    if (Number.isInteger(numericId) && numericId > 0) {
      if (nextStatus === 'Completed' && totalKnown && totalKnown > 0) {
        try {
          if (storage) {
            const legacyProgress = JSON.parse(storage.getItem('anime_progress') || '{}');
            legacyProgress[String(numericId)] = completedEpisodeCount;
            storage.setItem('anime_progress', JSON.stringify(legacyProgress));

            const seasonProgressAll = JSON.parse(storage.getItem('anime_season_progress_v2') || '{}');
            seasonProgressAll[String(numericId)] = {
              ...(seasonProgressAll[String(numericId)] && typeof seasonProgressAll[String(numericId)] === 'object'
                ? seasonProgressAll[String(numericId)]
                : {}),
              [selectedProgressSeason]: completedEpisodeCount,
            };
            storage.setItem('anime_season_progress_v2', JSON.stringify(seasonProgressAll));

            const filledBySeason: Record<number, number[]> = { ...watchedEpisodesBySeason };
            filledBySeason[selectedProgressSeason] = Array.from(
              { length: completedEpisodeCount },
              (_, idx) => idx + 1
            );
            setWatchedEpisodesBySeason(filledBySeason);
            writeStoredWatchedEpisodesBySeason(anime.id, filledBySeason, storage);
          }
        } catch {
          // Ignore storage errors
        }
      }
      setAnimeLibraryStatus(
        numericId,
        watchlistStatusToLibraryStatus(nextStatus),
        user?.id,
        storage
      );
      saveAnimeWatchProgress(
        numericId,
        {
          animeId: numericId,
          season: selectedProgressSeason,
          episode: completedEpisodeCount,
          totalEpisodes: totalKnown,
          completed: nextStatus === 'Completed',
        },
        storage,
        user?.id
      );
      try {
        if (storage) {
          const v2 = JSON.parse(storage.getItem('anidub_watchlist_status_v2') || '{}');
          v2[String(numericId)] = nextStatus;
          storage.setItem('anidub_watchlist_status_v2', JSON.stringify(v2));
        }
      } catch {
        // Ignore storage errors
      }
      dispatchProgressSynced({ source: 'detail-status', animeId: numericId });
    }

    onUpdateStatus?.(anime.id, nextStatus);
    if (!isInWatchlist) {
      onToggleWatchlist(anime.id);
    }
    if (user?.id && Number.isInteger(numericId) && numericId > 0) {
      void (async () => {
        try {
          const token = await getToken().catch(() => null);
          const res = await cloudflareApi.saveWatchProgressDetailed(
            {
              animeId: numericId,
              season: selectedProgressSeason,
              episode:
                nextStatus === 'Completed' && totalKnown
                  ? Math.max(totalWatched, totalKnown)
                  : totalWatched,
              totalEpisodes: totalKnown,
              completed: nextStatus === 'Completed',
              status: nextStatus,
              watchedEpisodes: watchedEpisodesBySeason,
            },
            token
          );
          if (res.ok) {
            const count = Object.keys(readLocalProgressSnapshot(user.id)).length;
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
              httpStatus: res.status,
              errorMessage: res.error || 'Failed to save progress',
            });
            onShowToast?.(
              `Sync failed (${res.status ? `HTTP ${res.status}: ` : ''}${res.error || 'Save failed'})`,
              'error'
            );
          }
        } catch (err: any) {
          const msg = String(err?.message || 'Network error');
          setCloudSyncStatus({ state: 'error', httpStatus: null, errorMessage: msg });
          onShowToast?.(`Sync failed: ${msg}`, 'error');
        }
      })();
    }
  };

  const handleToggleSpoilerShield = () => {
    const next = !spoilerShieldEnabled;
    setSpoilerShieldEnabled(next);
    try {
      localStorage.setItem('anidub_spoiler_shield', String(next));
    } catch {
      // ignore storage errors
    }
  };

  const handleSubmitDubReview = async (payload: {
    dub_language: string;
    voice_acting: number;
    voice_casting: number;
    translation_quality: number;
    lip_sync: number;
    emotional_delivery: number;
    review_text?: string;
    has_spoilers?: boolean;
  }) => {
    setDubReviewSubmitState('posting');
    setDubReviewSubmitError(null);
    setWsReviewError(null);

    const reviewerName = user?.id
      ? getVerifiedClerkUsername(user) || user?.name || 'AnimeFan_IN'
      : 'You';

    if (!user?.id) {
      const updatedLocal = upsertLocalDubReviewForAnime(anime.id, payload, reviewerName);
      const remoteOnly = dubReviews.filter((r) => r.id > 0);
      const merged = mergeRemoteAndLocalDubReviews(remoteOnly, updatedLocal);
      setDubReviews(merged);
      setDubReviewsSummary(computeDubReviewAggregates(merged));
      setDubReviewsByLanguage(computeDubReviewAggregatesByLanguage(merged));
      setDubReviewSubmitState('idle');
      onShowToast?.(`${payload.dub_language} dub rating published`, 'success');
      return;
    }

    try {
      const token = await getToken();
      await cloudflareApi.submitDubReview(
        anime.id,
        {
          ...payload,
          user_name: reviewerName,
        },
        token
      );
      const refreshed = await cloudflareApi.fetchDubReviews(anime.id, undefined, token);
      const localList = readLocalDubReviewsForAnime(anime.id);
      const merged = mergeRemoteAndLocalDubReviews(refreshed.reviews, localList);
      setDubReviews(merged);
      setDubReviewsSummary(computeDubReviewAggregates(merged));
      setDubReviewsByLanguage(computeDubReviewAggregatesByLanguage(merged));
      setDubReviewSubmitState('idle');
      onShowToast?.(`${payload.dub_language} dub rating published`, 'success');
    } catch (err: any) {
      const msg = err?.message || 'Could not publish dub review. Tap Retry.';
      setDubReviewSubmitError(msg);
      setDubReviewSubmitState('failed');
      onShowToast?.('Could not publish dub review. Tap Retry.', 'error');
      throw err;
    }
  };

  const handleDeleteDubReview = async (reviewId: number) => {
    try {
      const updatedLocal = deleteLocalDubReviewForAnime(anime.id, reviewId);
      if (user?.id && reviewId > 0) {
        const token = await getToken();
        await cloudflareApi.deleteDubReview(anime.id, reviewId, token);
        const refreshed = await cloudflareApi.fetchDubReviews(anime.id, undefined, token);
        const merged = mergeRemoteAndLocalDubReviews(refreshed.reviews, updatedLocal);
        setDubReviews(merged);
        setDubReviewsSummary(computeDubReviewAggregates(merged));
        setDubReviewsByLanguage(computeDubReviewAggregatesByLanguage(merged));
      } else {
        const remoteOnly = dubReviews.filter((r) => r.id > 0 && r.id !== reviewId);
        const merged = mergeRemoteAndLocalDubReviews(remoteOnly, updatedLocal);
        setDubReviews(merged);
        setDubReviewsSummary(computeDubReviewAggregates(merged));
        setDubReviewsByLanguage(computeDubReviewAggregatesByLanguage(merged));
      }
      onShowToast?.('Dub review removed', 'info');
    } catch (err: any) {
      onShowToast?.(err?.message || 'Could not delete dub review', 'error');
    }
  };

  const handleSubmitAnimeUserRating = async (payload: AnimeUserRatingSubmitPayload) => {
    if (!user?.id) {
      openSignIn?.();
      return;
    }

    setAnimeUserRatingSubmitState('posting');
    setAnimeUserRatingSubmitError(null);

    const reviewerName =
      getVerifiedClerkUsername(user) || user?.name || 'AnimeFan_IN';

    try {
      const token = await getToken();
      const updated = await cloudflareApi.submitAnimeUserRating(
        anime.id,
        {
          ...payload,
          user_name: reviewerName,
        },
        token
      );
      setAnimeUserRatings(updated);
      setAnimeUserRatingSubmitState('idle');
      onShowToast?.('Your anime rating has been saved', 'success');
    } catch (err: any) {
      const msg = err?.message || 'Could not save your anime rating. Tap Retry.';
      setAnimeUserRatingSubmitError(msg);
      setAnimeUserRatingSubmitState('failed');
      onShowToast?.(msg, 'error');
      throw err;
    }
  };

  const handleDeleteAnimeUserRating = async (ratingId?: number) => {
    if (!user?.id) {
      openSignIn?.();
      return;
    }
    try {
      const token = await getToken();
      const updated = await cloudflareApi.deleteAnimeUserRating(anime.id, token, ratingId);
      setAnimeUserRatings(updated);
      onShowToast?.('Anime rating removed', 'info');
    } catch (err: any) {
      onShowToast?.(err?.message || 'Could not delete anime rating', 'error');
    }
  };

  const handleHeroRateDubClick = () => {
    setReviewsRateMode('dub');
    setActiveTab('reviews');
    setQuickRateForceEditCounter((c) => c + 1);
    setTimeout(() => {
      const el = document.getElementById('reviews-quick-rate-dub');
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  };

  const handleHeroUserRatingClick = () => {
    setReviewsRateMode('anime');
    setActiveTab('reviews');
    setTimeout(() => {
      const el = document.getElementById('reviews-user-anime-summary');
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  };

  const handleLikeReview = (reviewId: string) => {
    const updatedReviews = reviews.map((r) => (r.id === reviewId ? { ...r, likes: r.likes + 1 } : r));
    setReviews(updatedReviews);
    const allReviews = JSON.parse(localStorage.getItem('anime_reviews') || '{}');
    allReviews[anime.id] = updatedReviews;
    localStorage.setItem('anime_reviews', JSON.stringify(allReviews));
  };

  const toggleFollow = (e: React.MouseEvent) => {
    if (onToggleFollow) {
      onToggleFollow(anime.id, e);
      setIsFollowed(!isFollowed);
      return;
    }
    const follows = JSON.parse(localStorage.getItem('anime_follows') || '[]');
    let newFollows: string[];
    if (isFollowed) {
      newFollows = follows.filter((id: string) => id !== anime.id);
      if (onShowToast) onShowToast(`Unfollowed ${anime.title}`, 'info');
    } else {
      newFollows = [...follows, anime.id];
      if (onShowToast) onShowToast(`Following ${anime.title} for dub updates`, 'success');
    }
    localStorage.setItem('anime_follows', JSON.stringify(newFollows));
    setIsFollowed(!isFollowed);
  };

  const handleShare = () => {
    setIsShareSheetOpen(true);
  };

  const handlePrimaryWhereToWatchClick = () => {
    if (activeTab !== 'overview') {
      setActiveTab('overview');
      requestAnimationFrame(() => {
        whereToWatchRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      return;
    }
    if (whereToWatchRef.current) {
      whereToWatchRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleGenrePillClick = (genre: string) => {
    if (onSelectGenre) {
      onSelectGenre(genre);
      return;
    }
    onClose();
  };

  // Strict Data Honesty: Only verified platforms/channels from the record; NEVER default to Crunchyroll
  const verifiedPlatforms = Array.isArray(anime.platforms)
    ? anime.platforms.filter((p) => Boolean(p && p.trim().length > 0))
    : [];

  const resolvedWatchPlatforms = useMemo(
    () => resolveAllPlatformWatchEntries(mergedAnimeRecord || (anime as any), verifiedPlatforms),
    [verifiedPlatforms, mergedAnimeRecord, anime]
  );

  const effectiveAnimeStatus = useMemo(
    () => getEffectiveStatus(anime as Record<string, unknown>, istNowDate),
    [anime, istNowMs]
  );
  const animeAiringStartDate = useMemo(
    () => extractEffectiveAiringStartDate(anime as Record<string, unknown>),
    [anime]
  );

  const groupedWatchCards = useMemo(
    () =>
      groupWhereToWatchCards(resolvedWatchPlatforms, {
        now: istNowDate,
        animeContext: anime as Record<string, unknown>,
        fallbackStatus: effectiveAnimeStatus === 'Upcoming' ? 'Upcoming' : undefined,
      }),
    [resolvedWatchPlatforms, istNowMs, anime, effectiveAnimeStatus]
  );

  const partitionedWatchCards = useMemo(
    () => partitionWhereToWatchCards(groupedWatchCards),
    [groupedWatchCards]
  );

  const platformOccurrenceCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const card of groupedWatchCards) {
      counts.set(card.canonicalKey, (counts.get(card.canonicalKey) || 0) + 1);
    }
    return counts;
  }, [groupedWatchCards]);

  const allTvBroadcastOnly =
    resolvedWatchPlatforms.length > 0 &&
    resolvedWatchPlatforms.every((entry) => entry.isTvBroadcast);
  const whereToWatchCtaBadge = formatWhereToWatchCtaBadge(groupedWatchCards);

  const airingWatchPlatforms = useMemo(
    () =>
      resolvedWatchPlatforms.filter(
        (entry) =>
          getEffectivePlatformStatus(
            entry,
            undefined,
            istNowDate,
            anime as Record<string, unknown>
          ) === 'Airing'
      ),
    [resolvedWatchPlatforms, istNowMs, anime]
  );
  const hasAnyAiringPlatform = airingWatchPlatforms.length > 0;
  const airingPlatformNamesLabel = useMemo(
    () => Array.from(new Set(airingWatchPlatforms.map((p) => p.name))).join(', '),
    [airingWatchPlatforms]
  );

  const dubCutSummary = useMemo(() => {
    const names = [
      ...resolvedWatchPlatforms.map((p) => p.name),
      ...(Array.isArray(verifiedPlatforms) ? verifiedPlatforms : []),
    ].filter(Boolean);
    return summarizeAnimeDubCutTrust(names);
  }, [resolvedWatchPlatforms, verifiedPlatforms]);

  const nextEpisodeScheduleMeta = useMemo(() => {
    if (effectiveAnimeStatus !== 'Airing' && !hasAnyAiringPlatform) return null;
    const animeRec = anime as Record<string, unknown>;
    const scheduledEntry =
      airingWatchPlatforms.find((p) => Boolean(p.broadcastDay || p.broadcastTime)) ||
      airingWatchPlatforms[0] ||
      null;
    const entryRec = (scheduledEntry || {}) as unknown as Record<string, unknown>;
    const broadcastDay =
      (scheduledEntry?.broadcastDay || anime.broadcastDay || '')?.trim() || null;
    const broadcastTime =
      (scheduledEntry?.broadcastTime || anime.broadcastTime || '')?.trim() || null;
    const cadence = String(
      entryRec.cadence ?? animeRec.cadence ?? animeRec.releaseCadence ?? ''
    ).trim() || null;
    const isDaily = Boolean(entryRec.isDaily ?? animeRec.isDaily);

    const countdown = computeNextEpisodeIstCountdown({
      broadcastDay,
      broadcastTime,
      isDaily,
      cadence,
      now: istNowDate,
    });
    if (!countdown) return null;

    const platformName =
      scheduledEntry?.name ||
      resolvedWatchPlatforms[0]?.name ||
      (Array.isArray(anime.platforms) ? anime.platforms[0] : '') ||
      '';
    const languages =
      scheduledEntry?.languages && scheduledEntry.languages.length > 0
        ? scheduledEntry.languages
        : indianDubCards.map((c) => c.language);

    return {
      countdown,
      broadcastDay,
      broadcastTime,
      isDaily,
      cadence,
      platformName,
      languages,
    };
  }, [
    effectiveAnimeStatus,
    hasAnyAiringPlatform,
    airingWatchPlatforms,
    anime,
    istNowMs,
    resolvedWatchPlatforms,
    indianDubCards,
  ]);

  const getLanguagesForPlatform = (platformName: string): string[] => {
    const pCanonical = (normalizeCanonicalOttName(platformName) || platformName).toLowerCase();
    const matched = indianDubCards
      .filter((c) =>
        c.platforms.some(
          (p) => (normalizeCanonicalOttName(p) || p).toLowerCase() === pCanonical
        )
      )
      .map((c) => c.language);
    if (matched.length > 0) return filterIndianDubLanguages(matched);
    return filterIndianDubLanguages(indianDubCards.map((c) => c.language));
  };

  const updatedDateDisplay = anime.lastUpdated
    ? formatLocaleDate(anime.lastUpdated, uiLocale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : null;

  const statusOptions: WatchlistStatus[] = [
    'Watching',
    'Completed',
    'Plan to Watch',
    'On Hold',
    'Dropped',
    'Rewatching',
  ];

  const getLocalizedStatusLabel = (status: WatchlistStatus): string => {
    const keyMap: Record<WatchlistStatus, string> = {
      Watching: 'library:tabs.watching',
      Completed: 'library:tabs.completed',
      'Plan to Watch': 'library:tabs.planToWatch',
      'On Hold': 'library:tabs.onHold',
      Dropped: 'library:tabs.dropped',
      Rewatching: 'library:tabs.rewatching',
    };
    return t(keyMap[status] || status, status);
  };

  const contentMode = resolveAnimeContentMode(anime);
  const isMovie = contentMode === 'movie';
  const isSpecialOrOva = contentMode === 'special';
  const movieRuntimeLabel = isMovie ? extractMovieRuntimeLabel(anime as any) : null;

  const totalReviewCount = animeUserRatings.reviews.length + dubReviews.length + reviews.length;
  const dubCoverageSummary = useMemo(
    () => buildDubCoverageSummary(dubProgress, indianDubCards, { isMovie }),
    [dubProgress, indianDubCards, isMovie]
  );

  const tabs: { id: DetailTabId; label: string; shortLabel?: string }[] = [
    { id: 'overview', label: t('animeDetails:tabs.overview', 'Overview') },
    {
      id: 'seasons-dubs',
      label: isMovie
        ? t('animeDetails:tabs.indianDubs', 'Indian Dubs')
        : t('animeDetails:tabs.seasonsAndDubs', 'Seasons & Dubs'),
    },
    {
      id: 'progress',
      label: isMovie
        ? t('animeDetails:tabs.watchStatus', 'Watch Status')
        : t('animeDetails:tabs.watchProgress', 'Watch Progress'),
    },
    ...(totalReviewCount > 0
      ? [
          {
            id: 'reviews' as DetailTabId,
            label: t('animeDetails:tabs.reviews', {
              count: formatLocaleNumber(totalReviewCount, uiLocale),
              defaultValue: `Reviews (${totalReviewCount})`,
            }),
          },
        ]
      : []),
  ];

  const availableSynopsisLocales = useMemo(() => {
    return [
      { code: 'en', label: 'English', englishName: 'English', shortCode: '' },
      ...SYNOPSIS_REGIONAL_LOCALES,
    ];
  }, []);

  const handleSelectSynopsisLanguage = useCallback(
    async (targetCode: string) => {
      const cleanCode = String(targetCode || 'en').trim().toLowerCase();
      setSynopsisTranslationError(null);

      if (cleanCode === 'en') {
        synopsisRequestIdRef.current += 1;
        setSelectedSynopsisLocale('en');
        setShowOriginalSynopsis(true);
        setIsSynopsisTranslating(false);
        return;
      }

      setSelectedSynopsisLocale(cleanCode);
      setShowOriginalSynopsis(false);

      // Step 1: Check in-memory state first (0ms instant switch)
      if (translationsByLocale[cleanCode]?.synopsis?.trim()) {
        setIsSynopsisTranslating(false);
        return;
      }

      if (!anime?.id) return;

      const reqId = ++synopsisRequestIdRef.current;
      setIsSynopsisTranslating(true);

      // Step 2: Call server-side cache-first POST /api/anime/:id/translate-synopsis
      const res = await cloudflareApi.translateAnimeSynopsis(anime.id, cleanCode);
      if (synopsisRequestIdRef.current !== reqId) return;

      if (res.ok && res.translatedText.trim()) {
        const resolvedItem: AnimeTranslationItem = {
          id: 0,
          anime_id: String(anime.id),
          locale: cleanCode,
          localized_title: null,
          synopsis: res.translatedText.trim(),
          description: null,
          source_hash: null,
          translation_status: 'published',
          updated_by: res.cached ? 'cached' : 'auto',
          created_at: '',
          updated_at: '',
        };
        setTranslationsByLocale((prev) => ({
          ...prev,
          [cleanCode]: resolvedItem,
        }));
        setIsSynopsisTranslating(false);
        setSynopsisTranslationError(null);
        return;
      }

      // If 429 daily limit reached, surface the exact message cleanly
      if (res.status === 429) {
        setIsSynopsisTranslating(false);
        setSynopsisTranslationError(
          res.error || 'Daily translation limit reached. Showing original synopsis.'
        );
        return;
      }

      // Step 3: Secondary fallback to GET /api/anime/:id/synopsis?lang=... if POST endpoint is unavailable in local dev
      const fallbackRes = await cloudflareApi.fetchAnimeSynopsis(
        anime.id,
        cleanCode,
        anime.synopsis || ''
      );
      if (synopsisRequestIdRef.current !== reqId) return;

      if (fallbackRes.is_translated && fallbackRes.synopsis?.trim()) {
        const resolvedItem: AnimeTranslationItem = {
          id: 0,
          anime_id: String(anime.id),
          locale: cleanCode,
          localized_title: fallbackRes.localized_title || null,
          synopsis: fallbackRes.synopsis.trim(),
          description: null,
          source_hash: null,
          translation_status: 'published',
          updated_by: fallbackRes.source,
          created_at: '',
          updated_at: '',
        };
        setTranslationsByLocale((prev) => ({
          ...prev,
          [cleanCode]: resolvedItem,
        }));
        setIsSynopsisTranslating(false);
        setSynopsisTranslationError(null);
      } else {
        setIsSynopsisTranslating(false);
        setSynopsisTranslationError(
          res.error || 'Could not translate synopsis right now. Showing original synopsis.'
        );
      }
    },
    [anime?.id, anime?.synopsis, translationsByLocale]
  );

  const activeLocaleMeta = LANGUAGE_REGISTRY.find((lang) => lang.code === uiLocale);
  const targetLocalizedCode =
    selectedSynopsisLocale !== 'en'
      ? selectedSynopsisLocale
      : uiLocale !== 'en'
        ? uiLocale
        : Object.keys(translationsByLocale)[0] || 'ta';
  const targetLocalizedMeta = LANGUAGE_REGISTRY.find((lang) => lang.code === targetLocalizedCode);
  const targetRegionalPillMeta = SYNOPSIS_REGIONAL_LOCALES.find(
    (lang) => lang.code === targetLocalizedCode
  );
  const targetLocalizedEnglishName =
    targetRegionalPillMeta?.englishName ||
    targetLocalizedMeta?.englishName ||
    activeLocaleMeta?.englishName ||
    targetLocalizedCode.toUpperCase();

  const activeLocalizedTitle =
    uiLocale !== 'en' && publishedTranslation?.localized_title
      ? publishedTranslation.localized_title.trim()
      : uiLocale !== 'en' && anime.hasPublishedTranslation && anime.translationLocale === uiLocale && anime.localizedTitle
        ? anime.localizedTitle.trim()
        : null;

  const selectedTranslationObj =
    selectedSynopsisLocale !== 'en'
      ? translationsByLocale[selectedSynopsisLocale] ||
        (selectedSynopsisLocale === uiLocale ? publishedTranslation : null)
      : null;

  const activeLocalizedSynopsis = selectedTranslationObj?.synopsis?.trim() || null;

  const hasLocalizedSynopsis = Boolean(
    activeLocalizedSynopsis || Object.keys(translationsByLocale).length > 0
  );
  const isShowingLocalizedSynopsis =
    selectedSynopsisLocale !== 'en' && !showOriginalSynopsis && Boolean(activeLocalizedSynopsis);
  const originalEnglishSynopsis =
    anime.synopsis || t('animeDetails:noSynopsis', 'No verified synopsis available yet.');
  const synopsisText = isShowingLocalizedSynopsis
    ? activeLocalizedSynopsis!
    : originalEnglishSynopsis;
  const isLongSynopsis = synopsisText.length > 240;

  const activeMatrixSeason =
    (selectedMatrixSeasonKey
      ? seasonBreakdowns.find((s, idx) => getSeasonBreakdownKey(s, idx) === selectedMatrixSeasonKey)
      : undefined) ||
    seasonBreakdowns.find((s) => s.seasonNumber === selectedMatrixSeason) ||
    seasonBreakdowns[0];
  const activeMatrixSeasonKey = activeMatrixSeason
    ? getSeasonBreakdownKey(
        activeMatrixSeason,
        Math.max(0, seasonBreakdowns.indexOf(activeMatrixSeason))
      )
    : '';
  const activeSeasonParts =
    !isMovie && Array.isArray(activeMatrixSeason?.parts) ? activeMatrixSeason.parts : [];
  const activeSelectedPart =
    selectedPartId === 'all'
      ? null
      : activeSeasonParts.find((part) => part.id === selectedPartId) || null;

  const posterIsPlaceholderLogo =
    !anime.poster || anime.poster === '/logo.png' || anime.poster.endsWith('/logo.png');
  const backdropUrl = anime.bannerImage || (!posterIsPlaceholderLogo ? anime.poster : '');
  const isFallbackBlurredBanner = !anime.bannerImage && Boolean(backdropUrl);
  const animeFormatLabel = isMovie ? 'Movie' : anime.type || 'TV Series';
  const publicationStatusLabel =
    effectiveAnimeStatus === 'Upcoming'
      ? formatUpcomingStartBadge(animeAiringStartDate)
      : effectiveAnimeStatus || anime.status || null;
  const hasNestedPartsAcrossSeasons = seasonBreakdowns.some(
    (s) => Array.isArray(s.parts) && s.parts.length > 0
  );
  const effectiveHeroEpisodesCount =
    dubProgress?.overall?.totalEpisodes &&
    dubProgress.overall.totalEpisodes > 0 &&
    (hasNestedPartsAcrossSeasons || dubProgress.overall.totalEpisodes > (anime.episodesCount || 0))
      ? dubProgress.overall.totalEpisodes
      : anime.episodesCount;
  const episodeMetaLabel = isMovie
    ? movieRuntimeLabel
    : effectiveHeroEpisodesCount &&
        effectiveHeroEpisodesCount > 0 &&
        !(isSpecialOrOva && effectiveHeroEpisodesCount === 1)
      ? `${formatLocaleNumber(effectiveHeroEpisodesCount, uiLocale)} Eps`
      : null;

  const seasonEpisodeDisplay = isMovie
    ? movieRuntimeLabel || 'Feature Film'
    : (anime as any).seasonEpisodeCount ||
      (anime as any).season_episode_count ||
      dubProgress?.overallBadgeText ||
      (anime.episodesCount && anime.episodesCount > 0
        ? `${anime.episodesCount} Episodes`
        : UNVERIFIED_COUNT_LABEL);

  const hasVerifiedGenres = Array.isArray(anime.genres) && anime.genres.length > 0;
  const hasVerifiedStudio = Boolean(anime.studio && anime.studio.trim().length > 0);

  const renderPrimaryActions = (isDesktopSidebar: boolean) => (
    <div className={isDesktopSidebar ? 'space-y-2.5' : 'space-y-2.5 mt-3.5'}>
      {/* Full-width glowing primary ▶ Where to Watch CTA */}
      <button
        type="button"
        onClick={handlePrimaryWhereToWatchClick}
        data-testid="hero-where-to-watch-cta"
        className="w-full min-h-[46px] px-5 rounded-[var(--radius-control)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] font-bold text-[14px] flex items-center justify-center gap-2 transition-transform duration-150 active:scale-[0.97] motion-reduce:transition-none shadow-md cursor-pointer"
      >
        {allTvBroadcastOnly ? (
          <Tv className="w-4 h-4 shrink-0" />
        ) : (
          <Play className="w-4 h-4 fill-current shrink-0" />
        )}
        <span className="truncate">{t('animeDetails:whereToWatch', 'Where to Watch')}</span>
        {whereToWatchCtaBadge && (
          <span
            data-testid="hero-where-to-watch-badge"
            className="px-2 py-0.5 rounded-[6px] bg-black/15 text-[var(--accent-on-primary)] text-[11px] font-extrabold tabular-nums shrink-0"
          >
            {whereToWatchCtaBadge}
          </span>
        )}
      </button>

      {/* Clean 4-item action grid directly underneath (Save, Follow, Share, Report) — 2x2 on desktop sidebar so labels never clip */}
      <div
        className={`grid gap-2 w-full ${
          isDesktopSidebar ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'
        }`}
      >
        <button
          type="button"
          onClick={(e) => {
            setWatchlistPopped(true);
            onToggleWatchlist(anime.id, e);
          }}
          onAnimationEnd={() => setWatchlistPopped(false)}
          aria-label={
            isInWatchlist
              ? t('animeDetails:inLibrary', 'Saved in library')
              : t('animeDetails:addToLibrary', 'Save to library')
          }
          title={
            isInWatchlist
              ? t('animeDetails:inLibrary', 'Saved in library')
              : t('animeDetails:addToLibrary', 'Save to library')
          }
          className={`min-w-0 min-h-[44px] px-2.5 rounded-[var(--radius-control)] font-semibold text-[12px] flex items-center justify-center gap-1.5 whitespace-nowrap border transition-transform duration-150 active:scale-[0.97] cursor-pointer ${
            watchlistPopped ? 'animate-micro-pop ' : ''
          }${
            isInWatchlist
              ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] border-[var(--accent-primary)]/45'
              : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)]'
          }`}
        >
          <Heart
            className={`w-3.5 h-3.5 shrink-0 ${
              isInWatchlist ? 'fill-current text-[var(--accent-primary)]' : ''
            }`}
          />
          <span>{isInWatchlist ? 'Saved' : 'Save'}</span>
        </button>

        <button
          type="button"
          onClick={toggleFollow}
          data-testid={isDesktopSidebar ? 'detail-follow-btn' : 'detail-follow-btn-mobile'}
          aria-label={
            isFollowed
              ? t('animeDetails:following', 'Following')
              : t('animeDetails:follow', 'Follow')
          }
          title={
            isFollowed
              ? t('animeDetails:following', 'Following')
              : t('animeDetails:follow', 'Follow')
          }
          className={`min-w-0 min-h-[44px] px-2.5 rounded-[var(--radius-control)] font-semibold text-[12px] flex items-center justify-center gap-1.5 whitespace-nowrap border transition-colors duration-180 cursor-pointer ${
            isFollowed
              ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] border-[var(--accent-primary)]/45'
              : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)]'
          }`}
        >
          {isFollowed ? (
            <Bell className="w-3.5 h-3.5 text-[var(--accent-primary)] fill-current shrink-0" />
          ) : (
            <Bell className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
          )}
          <span>{isFollowed ? 'Following' : 'Follow'}</span>
        </button>

        <button
          type="button"
          onClick={handleShare}
          data-testid={isDesktopSidebar ? 'detail-share-btn' : 'detail-share-btn-mobile'}
          aria-label={t('animeDetails:share', 'Share')}
          title={t('animeDetails:share', 'Share')}
          className="min-w-0 min-h-[44px] px-2.5 rounded-[var(--radius-control)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)] font-semibold text-[12px] flex items-center justify-center gap-1.5 whitespace-nowrap transition-transform duration-150 active:scale-[0.97] cursor-pointer"
        >
          <Share2 className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
          <span>Share</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (onReportIssue) onReportIssue(anime);
            else setInternalReportOpen(true);
          }}
          aria-label={t('animeDetails:reportWrongInfo', 'Report wrong info')}
          title={t('animeDetails:reportWrongInfo', 'Report wrong info')}
          className="min-w-0 min-h-[44px] px-2.5 rounded-[var(--radius-control)] bg-[var(--bg-surface)] hover:bg-[#F87171]/12 text-[var(--text-primary)] border border-[var(--border-strong)] hover:border-[#F87171]/60 font-semibold text-[12px] flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors duration-180 cursor-pointer"
        >
          <Flag className="w-3.5 h-3.5 text-[#F87171] shrink-0" />
          <span>Report</span>
        </button>
      </div>

      {/* Subtle Discuss in Community button */}
      <button
        type="button"
        data-testid={
          isDesktopSidebar
            ? 'anime-detail-discuss-community-btn'
            : 'anime-detail-discuss-community-btn-mobile'
        }
        onClick={() => {
          window.location.href = `/chat?room=${encodeURIComponent(`anime:${anime.id}`)}`;
        }}
        className="w-full min-h-[38px] px-3 rounded-[var(--radius-control)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)] font-semibold text-[12px] flex items-center justify-center gap-1.5 transition-colors duration-180 cursor-pointer"
      >
        <MessageSquare className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
        <span className="truncate">Discuss in Community</span>
      </button>

      {isDesktopSidebar && (
        <div className="pt-1">
          <StatusDropdownSelect
            id="desktop-personal-status-select"
            ariaLabel="Personal watch status"
            value={personalWatchStatus}
            options={statusOptions.map((st) => ({
              value: st,
              label: getLocalizedStatusLabel(st),
            }))}
            onChange={(nextStatus) => handlePersonalStatusChange(nextStatus)}
          />
        </div>
      )}
    </div>
  );

  const innerContent = (
    <div
      ref={modalContainerRef}
      data-testid="anime-detail-page"
      className={
        asPage
          ? 'w-full overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)] pb-36 lg:pb-24'
          : 'relative w-full max-w-[calc(100vw-1.5rem)] sm:max-w-5xl max-h-[92vh] overflow-x-clip bg-[var(--bg-canvas)] rounded-t-[20px] sm:rounded-[20px] border border-[var(--border-subtle)] shadow-2xl overflow-hidden flex flex-col animate-sheet-up'
      }
    >
      {/* Structured data JSON-LD is synced in <head> (deduplicated with SSR tags) */}

      {/* Main Scrollable Content Area */}
      <div className={asPage ? 'w-full' : 'overflow-y-auto flex-1 pb-10'}>
        {/* 1. CINEMATIC HERO BACKDROP WITH INTEGRATED FLOATING BACK PILL */}
        <div className="relative w-full h-[176px] sm:h-[210px] lg:h-[270px] overflow-hidden bg-[var(--bg-elevated)] select-none">
          {backdropUrl ? (
            <img
              src={backdropUrl}
              alt=""
              aria-hidden="true"
              width={1280}
              height={320}
              loading="lazy"
              className={`w-full h-full object-cover object-center ${
                isFallbackBlurredBanner
                  ? 'scale-110 blur-[14px] opacity-45'
                  : 'opacity-80'
              }`}
            />
          ) : null}

          {/* Theme-aware gradient scrim into --bg-canvas */}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                'linear-gradient(to bottom, rgba(0,0,0,0.32) 0%, color-mix(in srgb, var(--bg-canvas) 45%, transparent) 52%, var(--bg-canvas) 100%)',
            }}
          />

          {/* Floating Glass Top Navigation Overlay (Back pill + Admin Edit / Close) */}
          <div className="absolute top-3 left-0 right-0 z-20 max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onClose}
              data-testid="detail-back-button"
              aria-label="Back to catalog"
              className="min-h-[38px] px-3.5 rounded-full bg-[var(--bg-surface)]/85 hover:bg-[var(--bg-elevated)] backdrop-blur-md text-[var(--text-primary)] border border-[var(--border-subtle)] shadow-sm inline-flex items-center gap-1.5 text-[13px] font-bold transition-colors duration-180 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 text-[var(--accent-primary)]" />
              <span>{t('common:back', 'Back')}</span>
            </button>

            <div className="flex items-center gap-2">
              {onEditAnime && user?.isAdmin && (
                <button
                  type="button"
                  onClick={() => onEditAnime(anime)}
                  aria-label="Edit Anime Info"
                  className="min-h-[38px] px-3.5 rounded-full bg-[var(--bg-surface)]/85 hover:bg-[var(--bg-elevated)] backdrop-blur-md text-[var(--text-primary)] border border-[var(--border-subtle)] shadow-sm inline-flex items-center gap-1.5 text-[12px] font-bold transition-colors duration-180 cursor-pointer"
                >
                  <Edit className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>Edit</span>
                </button>
              )}
              {!asPage && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close detail view"
                  className="min-h-[38px] min-w-[38px] rounded-full bg-[var(--bg-surface)]/85 hover:bg-[var(--bg-elevated)] backdrop-blur-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] shadow-sm flex items-center justify-center transition-colors duration-180 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 2. EDITORIAL TWO-COLUMN CONTAINER (Desktop 1024px+ / Compact Single-Column Mobile) */}
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 -mt-24 sm:-mt-28 lg:-mt-32 relative z-10">
          <div className="lg:grid lg:grid-cols-[276px_minmax(0,1fr)] lg:gap-8 items-start">
            {/* DESKTOP STICKY LEFT SIDEBAR */}
            <aside className="hidden lg:flex lg:flex-col gap-4 lg:sticky lg:top-[84px]">
              <div className="relative w-full aspect-[2/3] rounded-[var(--radius-card)] overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl">
                {loadedHeroPosterUrl !== anime.poster && (
                  <div
                    data-testid="detail-hero-poster-shimmer"
                    aria-hidden="true"
                    className="absolute inset-0 animate-shimmer bg-[var(--bg-elevated)]"
                  />
                )}
                <OptimizedImage
                  src={anime.poster}
                  alt={`${anime.title} official Indian dubbed anime poster`}
                  width={320}
                  height={480}
                  loading="eager"
                  fetchPriority="high"
                  onLoad={() => setLoadedHeroPosterUrl(anime.poster || null)}
                  onError={() => setLoadedHeroPosterUrl(anime.poster || null)}
                  className={`relative z-[1] w-full h-full object-cover transition-opacity duration-300 ${
                    loadedHeroPosterUrl === anime.poster ? 'opacity-100' : 'opacity-0'
                  }`}
                  aspectRatio="portrait"
                  priority={true}
                />
                {heroRating && (
                  <span className="absolute z-[2] top-2.5 right-2.5 px-2.5 py-1 rounded-[8px] bg-black/75 backdrop-blur-md border border-white/15 inline-flex items-center gap-1 text-[12px] font-extrabold text-white tabular-nums shadow-md">
                    <Star className="w-3.5 h-3.5 fill-[#FBBF24] text-[#FBBF24]" />
                    {heroRating.value.toFixed(1)}
                  </span>
                )}
              </div>

              {renderPrimaryActions(true)}
            </aside>

            {/* RIGHT PRIMARY CONTENT COLUMN (AND MOBILE FULL FLOW) */}
            <div className="min-w-0">
              {/* HERO HEADER BLOCK */}
              <header className="mb-4">
                {/* Tighter Hero Card: Left Poster + Right Title & Metadata */}
                <div className="flex items-end gap-3.5 sm:gap-5 lg:block">
                  <div className="relative lg:hidden w-[106px] sm:w-[124px] aspect-[2/3] rounded-[14px] overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl shrink-0">
                    {loadedHeroPosterUrl !== anime.poster && (
                      <div
                        data-testid="detail-hero-poster-shimmer-mobile"
                        aria-hidden="true"
                        className="absolute inset-0 animate-shimmer bg-[var(--bg-elevated)]"
                      />
                    )}
                    <OptimizedImage
                      src={anime.poster}
                      alt={`${anime.title} official Indian dubbed anime poster`}
                      width={240}
                      height={360}
                      loading="eager"
                      fetchPriority="high"
                      onLoad={() => setLoadedHeroPosterUrl(anime.poster || null)}
                      onError={() => setLoadedHeroPosterUrl(anime.poster || null)}
                      className={`relative z-[1] w-full h-full object-cover transition-opacity duration-300 ${
                        loadedHeroPosterUrl === anime.poster ? 'opacity-100' : 'opacity-0'
                      }`}
                      aspectRatio="portrait"
                      priority={true}
                    />
                    {heroRating && (
                      <span
                        data-testid="hero-single-rating"
                        className="absolute z-[2] bottom-1.5 right-1.5 px-2 py-0.5 rounded-[7px] bg-black/80 backdrop-blur-md border border-white/15 inline-flex items-center gap-1 text-[11px] font-extrabold text-white tabular-nums shadow-sm"
                      >
                        <Star className="w-3 h-3 fill-[#FBBF24] text-[#FBBF24]" />
                        {heroRating.value.toFixed(1)}
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0 pb-0.5 lg:pb-0">
                    {/* Status Pill + Desktop Rating */}
                    <div className="flex flex-wrap items-center gap-2 mb-1.5">
                      {publicationStatusLabel && (
                        <span
                          data-testid="publication-status-badge"
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-bold uppercase tracking-wider ${
                            effectiveAnimeStatus === 'Airing'
                              ? 'bg-[#34D399]/12 border-[#34D399]/35 text-[#059669] dark:text-[#34D399]'
                              : effectiveAnimeStatus === 'Upcoming'
                                ? 'bg-[#FBBF24]/12 border-[#FBBF24]/35 text-[#B45309] dark:text-[#FBBF24]'
                                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              effectiveAnimeStatus === 'Airing'
                                ? 'bg-[#34D399] animate-pulse'
                                : effectiveAnimeStatus === 'Upcoming'
                                  ? 'bg-[#FBBF24]'
                                  : 'bg-[var(--accent-primary)]'
                            }`}
                          />
                          {publicationStatusLabel}
                        </span>
                      )}

                      {effectiveAnimeStatus !== 'Airing' && hasAnyAiringPlatform && airingPlatformNamesLabel && (
                        <span
                          data-testid="hero-platform-airing-badge"
                          className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#34D399]/12 border border-[#34D399]/35 text-[#059669] dark:text-[#34D399] text-[11px] font-bold"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-[#34D399] animate-pulse shrink-0" />
                          Airing on {airingPlatformNamesLabel}
                        </span>
                      )}

                      {heroRating && (
                        <span className="hidden lg:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] font-bold text-[var(--text-primary)] tabular-nums">
                          <Star className="w-3.5 h-3.5 fill-[#FBBF24] text-[#FBBF24]" />
                          {heroRating.value.toFixed(1)}
                          <span className="text-[11px] font-normal text-[var(--text-muted)]">/10</span>
                        </span>
                      )}
                    </div>

                    {/* Bold Anime Title */}
                    <h1 className="text-[21px] sm:text-[27px] lg:text-[34px] font-extrabold text-[var(--text-primary)] leading-[1.15] tracking-[-0.02em] break-words">
                      {anime.title}
                    </h1>

                    {activeLocalizedTitle &&
                      activeLocalizedTitle.toLowerCase() !== anime.title.toLowerCase() && (
                        <p
                          data-testid="localized-anime-subtitle"
                          className="text-[13px] sm:text-[15px] font-semibold text-[var(--accent-primary)] mt-0.5 leading-snug"
                        >
                          {activeLocalizedTitle}
                        </p>
                      )}

                    {/* Compact Metadata Row (2002 • TV Series • 220 Eps) */}
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-1.5 text-[12px] sm:text-[13px] text-[var(--text-secondary)] font-semibold">
                      {anime.releaseYear && anime.releaseYear > 0 && (
                        <>
                          <span className="tabular-nums">{anime.releaseYear}</span>
                          <span className="text-[var(--text-muted)]" aria-hidden="true">•</span>
                        </>
                      )}
                      <span>{animeFormatLabel}</span>
                      {episodeMetaLabel && (
                        <>
                          <span className="text-[var(--text-muted)]" aria-hidden="true">•</span>
                          <span className="tabular-nums">{episodeMetaLabel}</span>
                        </>
                      )}
                    </div>

                    {/* Compact Dub Coverage Summary Strip (clean pills, no dangling pipes on mobile wrap) */}
                    {dubCoverageSummary.length > 0 && (
                      <div
                        data-testid="hero-dub-coverage-strip"
                        className="mt-2 inline-flex flex-wrap items-center gap-1.5 px-2.5 py-2 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11.5px] sm:text-[12px]"
                      >
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-muted)] shrink-0 mr-0.5">
                          Dub Coverage
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--text-primary)] tabular-nums">
                          {dubCoverageSummary.map((item) => (
                            <span
                              key={item.language}
                              title={`${item.language}: ${item.detail}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]"
                            >
                              <span className="text-[var(--accent-primary)] font-bold">
                                {item.code}:
                              </span>
                              <span className="text-[var(--text-secondary)]">{item.detail}</span>
                            </span>
                          ))}
                        </div>
                        {dubCutSummary.badges.length > 0 && (
                          <div className="inline-flex flex-wrap items-center gap-1.5">
                            {dubCutSummary.badges.map((cut) => (
                              <span
                                key={cut.kind}
                                data-testid="dub-coverage-cut-badge"
                                data-cut-kind={cut.kind}
                                title={cut.tooltip}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] text-[10px] font-bold border ${
                                  cut.kind === 'uncut-ott'
                                    ? 'bg-emerald-500/12 border-emerald-500/35 text-[#059669] dark:text-[#34D399]'
                                    : 'bg-amber-500/12 border-amber-500/35 text-[#B45309] dark:text-[#FBBF24]'
                                }`}
                              >
                                <ShieldCheck className="w-3 h-3 shrink-0" />
                                {cut.label}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Live Next-Episode IST Countdown Pill & 1-Tap Add to Calendar (.ics) */}
                    {nextEpisodeScheduleMeta && (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span
                          data-testid="detail-next-ep-countdown-pill"
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[9px] border text-[11.5px] sm:text-[12px] font-bold tabular-nums ${
                            nextEpisodeScheduleMeta.countdown.state === 'drops-today'
                              ? 'bg-emerald-500/12 text-[#059669] dark:text-[#34D399] border-emerald-500/35'
                              : nextEpisodeScheduleMeta.countdown.state === 'aired-today'
                                ? 'bg-[var(--bg-surface)] text-[#059669] dark:text-[#34D399] border-emerald-500/30'
                                : 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/30'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          {nextEpisodeScheduleMeta.countdown.label}
                        </span>

                        <button
                          type="button"
                          data-testid="detail-add-calendar-btn"
                          onClick={() => {
                            try {
                              downloadAnimeEpisodeIcs({
                                title: anime.title,
                                slugOrId: anime.slug || anime.id,
                                broadcastDay: nextEpisodeScheduleMeta.broadcastDay,
                                broadcastTime: nextEpisodeScheduleMeta.broadcastTime,
                                isDaily: nextEpisodeScheduleMeta.isDaily,
                                cadence: nextEpisodeScheduleMeta.cadence,
                                dubLanguages: nextEpisodeScheduleMeta.languages,
                                platformName: nextEpisodeScheduleMeta.platformName || undefined,
                                origin:
                                  typeof window !== 'undefined'
                                    ? window.location.origin
                                    : undefined,
                                now: istNowDate,
                              });
                              onShowToast?.('Calendar event (.ics) downloaded!', 'success');
                            } catch {
                              onShowToast?.('Could not export calendar file.', 'error');
                            }
                          }}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-[10px] bg-[var(--bg-surface)] hover:bg-[var(--accent-primary)]/15 border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/45 text-[11.5px] sm:text-[12px] font-semibold text-[var(--text-primary)] hover:text-[var(--accent-hover)] transition-colors cursor-pointer"
                        >
                          <CalendarPlus className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                          Add to Calendar
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Clean Dub Language Chips + Upfront Interactive Hero Dub Rating Pill */}
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {indianDubCards.length > 0 ? (
                    indianDubCards.map((card) => {
                      const nativeWord =
                        FULL_NATIVE_LANGUAGE_LABELS[card.language] || card.scriptBadge;
                      return (
                        <button
                          key={card.language}
                          type="button"
                          onClick={() => setActiveTab('seasons-dubs')}
                          className="min-h-[44px] px-3 py-1.5 rounded-[10px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-primary)] transition-colors cursor-pointer"
                        >
                          <span className="text-[var(--accent-primary)] font-bold">
                            {nativeWord}
                          </span>
                          <span>{card.language}</span>
                        </button>
                      );
                    })
                  ) : (
                    <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                      Indian dub availability not verified yet
                    </span>
                  )}

                  {animeUserRatings.totalRatings > 0 && animeUserRatings.averageRating !== null && (
                    <button
                      type="button"
                      data-testid="hero-user-rating-pill"
                      onClick={handleHeroUserRatingClick}
                      className="min-h-[44px] px-3 py-1.5 rounded-[10px] bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 text-[#B45309] dark:text-[#FBBF24] border border-[#F59E0B]/35 inline-flex items-center gap-1.5 text-[12px] font-bold transition-colors cursor-pointer"
                    >
                      <Star className="w-3.5 h-3.5 fill-current shrink-0" />
                      <span className="tabular-nums">
                        Users ★ {animeUserRatings.averageRating.toFixed(1)} (
                        {animeUserRatings.totalRatings})
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid="hero-dub-rating-pill"
                    onClick={handleHeroRateDubClick}
                    className={`min-h-[44px] px-3 py-1.5 rounded-[10px] border inline-flex items-center gap-1.5 text-[12px] font-bold transition-colors cursor-pointer ${
                      dubReviewsSummary.count > 0 && dubReviewsSummary.overall !== null
                        ? 'bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 text-[#B45309] dark:text-[#FBBF24] border-[#F59E0B]/35'
                        : 'bg-[var(--accent-soft)] hover:bg-[var(--accent-primary)] text-[var(--accent-primary)] hover:text-[var(--accent-on-primary)] border-[var(--accent-primary)]/40'
                    }`}
                  >
                    <Star className="w-3.5 h-3.5 fill-current shrink-0" />
                    {dubReviewsSummary.count > 0 && dubReviewsSummary.overall !== null ? (
                      <span className="tabular-nums">
                        {dubReviewsSummary.overall.toFixed(1)} Dub Score ({dubReviewsSummary.count})
                      </span>
                    ) : (
                      <span>Rate Dub</span>
                    )}
                  </button>
                </div>

                {/* Mobile Primary CTA + 4-Item Action Strip */}
                <div className="lg:hidden">{renderPrimaryActions(false)}</div>
              </header>

              {/* 3. STICKY CLEAN 4-TAB BAR (Overview | Seasons & Dubs | Watch Progress | Reviews) */}
              <div
                role="tablist"
                aria-label="Anime detail sections"
                data-testid="anime-detail-tablist"
                className={`${
                  asPage ? 'sticky top-14 lg:top-16 z-20' : 'sticky top-0 z-20'
                } bg-[var(--bg-canvas)]/95 backdrop-blur-md border-b border-[var(--border-subtle)] mb-5`}
              >
                <div className="flex items-center justify-between sm:justify-start sm:gap-2">
                  {tabs.map((tab) => {
                    const isActive = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        data-testid={`detail-tab-${tab.id}`}
                        aria-selected={isActive}
                        onClick={() => setActiveTab(tab.id)}
                        className={`relative min-h-[44px] px-1.5 sm:px-4 text-[11.5px] sm:text-[14px] font-bold text-center whitespace-nowrap border-b-2 transition-transform duration-150 active:scale-[0.97] tab-pill-transition motion-reduce:transition-none cursor-pointer ${
                          isActive
                            ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]'
                            : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* TAB 1: OVERVIEW */}
              {activeTab === 'overview' && (
                <div className="space-y-4" role="tabpanel" data-testid="detail-panel-overview">
                  {/* Synopsis Card with 1-Tap AI Regional Synopsis Translation, Cache-First D1 & Inline Shimmer/Retry */}
                  <section className="rounded-[var(--radius-card)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-[15px] sm:text-[16px] font-bold text-[var(--text-primary)]">
                          {t('animeDetails:synopsis', 'Synopsis')}
                        </h2>
                        {isSynopsisTranslating && selectedSynopsisLocale !== 'en' && (
                          <span
                            data-testid="synopsis-loading-indicator"
                            aria-live="polite"
                            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-semibold bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)]"
                          >
                            <Languages className="w-3 h-3 text-[var(--accent-primary)] animate-pulse" />
                            <span>Translating to {targetLocalizedEnglishName}...</span>
                          </span>
                        )}
                        {!isSynopsisTranslating && isShowingLocalizedSynopsis && (
                          <div className="inline-flex items-center gap-1.5 flex-wrap">
                            <span
                              data-testid="synopsis-localized-badge"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[7px] text-[11px] font-semibold bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)]"
                            >
                              <Languages className="w-3 h-3 text-[var(--accent-primary)]" />
                              <span>Translated · {targetLocalizedEnglishName}</span>
                            </span>
                            <button
                              type="button"
                              data-testid="toggle-original-synopsis"
                              onClick={() => void handleSelectSynopsisLanguage('en')}
                              className="min-h-[24px] px-2 py-0.5 rounded-[7px] text-[11px] font-bold text-[var(--accent-primary)] hover:underline bg-[var(--bg-elevated)]/70 border border-[var(--border-subtle)] transition-transform duration-150 active:scale-[0.97] cursor-pointer"
                            >
                              Show original
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Compact Horizontally Scrollable Regional Language Pill Strip */}
                    {Boolean(anime.synopsis && anime.synopsis.trim()) && (
                      <div
                        data-testid="synopsis-language-strip"
                        role="group"
                        aria-label="Synopsis language selector"
                        className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-2.5 mb-1 -mx-1 px-1"
                      >
                        {availableSynopsisLocales.map((loc) => {
                          const active =
                            (loc.code === 'en' &&
                              (selectedSynopsisLocale === 'en' || showOriginalSynopsis)) ||
                            (loc.code !== 'en' &&
                              selectedSynopsisLocale === loc.code &&
                              !showOriginalSynopsis);
                          return (
                            <button
                              key={loc.code}
                              type="button"
                              data-testid={`synopsis-lang-${loc.code}`}
                              aria-pressed={active}
                              title={loc.englishName}
                              onClick={() => void handleSelectSynopsisLanguage(loc.code)}
                              className={`min-h-[32px] px-3 py-1 rounded-full text-[12px] font-bold shrink-0 inline-flex items-center gap-1.5 transition-transform duration-150 active:scale-[0.97] tab-pill-transition cursor-pointer ${
                                active
                                  ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border border-[var(--accent-primary)] shadow-sm'
                                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40'
                              }`}
                            >
                              <span>
                                {loc.shortCode ? `${loc.label} (${loc.shortCode})` : loc.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Synopsis Paragraph — never hidden abruptly during translation to guarantee zero layout shift */}
                    <p
                      data-testid="anime-synopsis-text"
                      className={`text-[14px] sm:text-[15px] text-[var(--text-secondary)] leading-[1.65] transition-opacity duration-150 ${
                        isSynopsisTranslating ? 'opacity-75' : 'opacity-100'
                      } ${!isSynopsisExpanded && isLongSynopsis ? 'line-clamp-3' : ''}`}
                    >
                      {synopsisText}
                    </p>

                    {/* Friendly Inline Retry Banner on Translation Network Failure or Quota Cap */}
                    {synopsisTranslationError &&
                      !isSynopsisTranslating &&
                      selectedSynopsisLocale !== 'en' && (
                        <div
                          role="alert"
                          data-testid="synopsis-translation-error"
                          className="mt-2.5 px-3 py-2 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12px]"
                        >
                          <span className="text-[var(--text-secondary)] font-medium">
                            {synopsisTranslationError}
                          </span>
                          <div className="inline-flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              data-testid="synopsis-translation-retry-btn"
                              onClick={() => void handleSelectSynopsisLanguage(selectedSynopsisLocale)}
                              className="min-h-[28px] px-2.5 py-1 rounded-[7px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-[11px] font-bold text-[var(--accent-primary)] inline-flex items-center gap-1 transition-transform duration-150 active:scale-[0.97] cursor-pointer"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>Retry</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSelectSynopsisLanguage('en')}
                              className="min-h-[28px] px-2 py-1 text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              English
                            </button>
                          </div>
                        </div>
                      )}

                    {isLongSynopsis && (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => setIsSynopsisExpanded((prev) => !prev)}
                          className="min-h-[32px] text-[12px] font-bold text-[var(--accent-primary)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>{isSynopsisExpanded ? 'Show less' : 'Read more'}</span>
                          {isSynopsisExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    )}
                  </section>

                  {/* Where to Watch (India) Card with per-platform dub language pills */}
                  <section
                    ref={whereToWatchRef}
                    id="where-to-watch-section"
                    data-testid="where-to-watch-card"
                    className="rounded-[var(--radius-card)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-[9px] bg-[var(--accent-soft)] border border-[var(--accent-primary)]/30 flex items-center justify-center shrink-0">
                          {allTvBroadcastOnly ? (
                            <Tv className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                          ) : (
                            <Play className="w-3.5 h-3.5 text-[var(--accent-primary)] fill-current" />
                          )}
                        </div>
                        <div>
                          <h2 className="text-[15px] sm:text-[16px] font-bold text-[var(--text-primary)]">
                            {t('animeDetails:whereToWatchIndia', 'Where to Watch (India)')}
                          </h2>
                          <p
                            data-testid="where-to-watch-subtitle"
                            className="text-[11px] text-[var(--text-secondary)]"
                          >
                            {allTvBroadcastOnly
                              ? 'Broadcast on Indian TV channels — no official OTT stream.'
                              : t(
                                  'animeDetails:streamingNote',
                                  'Official Indian streaming platforms and TV broadcasts.'
                                )}
                          </p>
                        </div>
                      </div>

                      {verifiedPlatforms.length > 0 && hasExplicitPlatformVerification(anime) && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] bg-[#34D399]/12 border border-[#34D399]/30 text-[11px] font-bold text-[#059669] dark:text-[#34D399]">
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                          Verified India
                        </span>
                      )}
                    </div>

                    {groupedWatchCards.length > 0 ? (() => {
                      const renderWatchCard = (cardItem: WhereToWatchCardItem, idx: number) => {
                          const entry = cardItem.entry;
                          const platform = cardItem.name;
                          const isMultiLinkPlatform =
                            (platformOccurrenceCounts.get(cardItem.canonicalKey) || 0) > 1;
                          const platformLanguages =
                            cardItem.languages.length > 0
                              ? cardItem.languages
                              : getLanguagesForPlatform(platform);
                          const displaySubLabel =
                            cardItem.kind === 'season-group'
                              ? ''
                              : resolveWhereToWatchHeaderSubLabel(entry, {
                                  isMultiLinkPlatform,
                                  displayedLanguages: platformLanguages,
                                });
                          const isPlatformExplicitlyVerified = hasExplicitPlatformVerification(
                            anime,
                            platform
                          );
                          const entryRenderKey = cardItem.key || `${platform}-${idx}`;
                          const effectivePlatformStatus = cardItem.effectiveStatus;
                          const isPlatformAiring = cardItem.isAiring;
                          const isPlatformUpcoming = cardItem.isUpcoming;
                          const platformUpcomingStartDate = cardItem.upcomingStartDate;
                          const isPlatformCompletedSubtle =
                            effectivePlatformStatus === 'Completed' && hasAnyAiringPlatform;
                          const isPlatformPartialSubtle =
                            effectivePlatformStatus === 'Partial' && hasAnyAiringPlatform;
                          const scheduleMeta = cardItem.scheduleMeta;
                          const cardNotes = cardItem.notes;

                          const renderPlatformStatusBadge = () => {
                            if (isPlatformAiring) {
                              return (
                                <span
                                  data-testid="platform-airing-badge"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#34D399]/15 border border-[#34D399]/40 text-[#059669] dark:text-[#34D399] text-[10px] font-extrabold uppercase tracking-wider shrink-0"
                                >
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#34D399] animate-pulse shrink-0" />
                                  Airing
                                </span>
                              );
                            }
                            if (isPlatformUpcoming) {
                              return (
                                <span
                                  data-testid="platform-upcoming-badge"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FBBF24]/15 border border-[#FBBF24]/40 text-[#B45309] dark:text-[#FBBF24] text-[10px] font-extrabold uppercase tracking-wider shrink-0"
                                >
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#FBBF24] shrink-0" />
                                  {formatUpcomingStartBadge(platformUpcomingStartDate)}
                                </span>
                              );
                            }
                            if (isPlatformCompletedSubtle) {
                              return (
                                <span
                                  data-testid="platform-completed-badge"
                                  className="inline-flex items-center px-1.5 py-0.5 rounded-[5px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-muted)] text-[10px] font-semibold shrink-0"
                                >
                                  Completed
                                </span>
                              );
                            }
                            if (isPlatformPartialSubtle) {
                              return (
                                <span
                                  data-testid="platform-partial-badge"
                                  className="inline-flex items-center px-1.5 py-0.5 rounded-[5px] bg-[#FBBF24]/10 border border-[#FBBF24]/30 text-[#B45309] dark:text-[#FBBF24] text-[10px] font-semibold shrink-0"
                                >
                                  Partial
                                </span>
                              );
                            }
                            return null;
                          };

                          const platformCutBadge = classifyPlatformDubCut(platform, {
                            isTvBroadcast: entry.isTvBroadcast,
                          });
                          const renderPlatformCutBadge = () => {
                            if (!platformCutBadge) return null;
                            return (
                              <span
                                data-testid="platform-cut-trust-badge"
                                data-cut-kind={platformCutBadge.kind}
                                title={platformCutBadge.tooltip}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] text-[10px] font-bold border shrink-0 ${
                                  platformCutBadge.kind === 'uncut-ott'
                                    ? 'bg-emerald-500/10 border-emerald-500/30 text-[#059669] dark:text-[#34D399]'
                                    : 'bg-amber-500/10 border-amber-500/30 text-[#B45309] dark:text-[#FBBF24]'
                                }`}
                              >
                                {platformCutBadge.label}
                              </span>
                            );
                          };

                          const renderPlatformAiringMeta = () => {
                            if (!scheduleMeta && cardNotes.length === 0) return null;
                            return (
                              <div
                                data-testid="platform-airing-meta"
                                className="pt-0.5 space-y-0.5 text-[11px] leading-snug"
                              >
                                {scheduleMeta && (
                                  <div
                                    className={`inline-flex items-center gap-1 font-semibold ${
                                      isPlatformAiring
                                        ? 'text-[#059669] dark:text-[#34D399]'
                                        : isPlatformUpcoming
                                          ? 'text-[#B45309] dark:text-[#FBBF24]'
                                          : 'text-[var(--text-secondary)]'
                                    }`}
                                  >
                                    <Calendar className="w-3 h-3 shrink-0 opacity-85" />
                                    <span>{scheduleMeta}</span>
                                  </div>
                                )}
                                {cardNotes.map((noteItem, noteIdx) => (
                                  <p
                                    key={`${entryRenderKey}-note-${noteIdx}`}
                                    className="text-[var(--text-muted)] break-words"
                                  >
                                    {noteItem.seasonLabel ? `${noteItem.seasonLabel}: ${noteItem.text}` : noteItem.text}
                                  </p>
                                ))}
                              </div>
                            );
                          };

                          const cardBorderTone = isPlatformAiring
                            ? 'border-[#34D399]/40 bg-[#34D399]/[0.04]'
                            : isPlatformUpcoming
                              ? 'border-[#FBBF24]/35 bg-[#FBBF24]/[0.04]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]';

                          if (cardItem.kind === 'season-group') {
                            return (
                              <div
                                key={entryRenderKey}
                                data-testid="platform-ott-season-group-card"
                                data-anime-id={String(anime.id)}
                                data-anime-title={anime.title}
                                className={`min-h-[58px] px-3.5 py-2.5 rounded-[12px] border flex flex-col gap-2.5 ${cardBorderTone}`}
                              >
                                <div className="flex items-start gap-3 min-w-0">
                                  <div className="w-9 h-9 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0 mt-0.5">
                                    <PlatformIcon
                                      platform={platform}
                                      className="w-4 h-4 text-[var(--text-primary)]"
                                    />
                                  </div>
                                  <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-[14px] font-bold text-[var(--text-primary)] break-words">
                                        {platform}
                                      </span>
                                      {renderPlatformStatusBadge()}
                                      {isPlatformExplicitlyVerified && (
                                        <span className="px-1.5 py-0.5 rounded-[5px] bg-[#34D399]/12 text-[#059669] dark:text-[#34D399] text-[10px] font-bold">
                                          Verified India
                                        </span>
                                      )}
                                      {renderPlatformCutBadge()}
                                    </div>
                                    {platformLanguages.length > 0 && (
                                      <div className="flex flex-wrap items-center gap-1">
                                        {platformLanguages.map((lang) => (
                                          <span
                                            key={lang}
                                            className="px-1.5 py-0.5 rounded-[5px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10px] font-semibold text-[var(--text-secondary)]"
                                          >
                                            {lang}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                    {renderPlatformAiringMeta()}
                                  </div>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 pl-12">
                                  {cardItem.seasonLinks.map((link) => (
                                    <a
                                      key={link.key}
                                      data-testid="platform-season-link-btn"
                                      data-season-label={link.label}
                                      data-anime-id={String(anime.id)}
                                      href={link.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={() => {
                                        void cloudflareApi.trackDemandEvent({
                                          event_type: 'ott_click',
                                          anime_id: String(anime.id),
                                          platform_name: platform,
                                          language_code: uiLocale,
                                        });
                                      }}
                                      className={`min-h-[28px] px-2.5 py-1 rounded-[8px] border inline-flex items-center gap-1 text-[11px] font-bold transition-transform duration-150 active:scale-[0.97] ${
                                        link.isAiring
                                          ? 'bg-[#34D399]/15 border-[#34D399]/45 text-[#059669] dark:text-[#34D399] hover:bg-[#34D399]/25'
                                          : link.isUpcoming
                                            ? 'bg-[#FBBF24]/15 border-[#FBBF24]/45 text-[#B45309] dark:text-[#FBBF24] hover:bg-[#FBBF24]/25'
                                            : 'bg-[var(--accent-soft)] border-[var(--accent-primary)]/30 text-[var(--accent-primary)] hover:border-[var(--accent-primary)]/60'
                                      }`}
                                    >
                                      <span>{link.shortLabel}</span>
                                      {link.isAiring && (
                                        <span className="text-[10px] font-extrabold opacity-90">
                                          • Airing
                                        </span>
                                      )}
                                      {!link.isAiring && link.isUpcoming && (
                                        <span className="text-[10px] font-extrabold opacity-90">
                                          • Upcoming
                                        </span>
                                      )}
                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                    </a>
                                  ))}
                                </div>
                              </div>
                            );
                          }

                          if (entry.isTvBroadcast) {
                            return (
                              <div
                                key={entryRenderKey}
                                data-testid="platform-tv-broadcast-card"
                                className={`min-h-[58px] px-3.5 py-2.5 rounded-[12px] border flex items-start justify-between gap-3 ${cardBorderTone}`}
                              >
                                <div className="flex items-start gap-3 min-w-0">
                                  <div className="w-9 h-9 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0 mt-0.5">
                                    <PlatformIcon
                                      platform={platform}
                                      className="w-4 h-4 text-[var(--text-primary)]"
                                    />
                                  </div>
                                  <div className="min-w-0 space-y-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-[14px] font-bold text-[var(--text-primary)] break-words">
                                        {platform}
                                        {displaySubLabel ? (
                                          <span className="font-semibold text-[var(--accent-primary)]">
                                            {' '}• {displaySubLabel}
                                          </span>
                                        ) : null}
                                      </span>
                                      {renderPlatformStatusBadge()}
                                      {isPlatformExplicitlyVerified && (
                                        <span className="px-1.5 py-0.5 rounded-[5px] bg-[#34D399]/12 text-[#059669] dark:text-[#34D399] text-[10px] font-bold">
                                          Verified India
                                        </span>
                                      )}
                                      {renderPlatformCutBadge()}
                                    </div>
                                    {platformLanguages.length > 0 && (
                                      <div className="flex flex-wrap items-center gap-1">
                                        {platformLanguages.map((lang) => (
                                          <span
                                            key={lang}
                                            className="px-1.5 py-0.5 rounded-[5px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10px] font-semibold text-[var(--text-secondary)]"
                                          >
                                            {lang}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                    {renderPlatformAiringMeta()}
                                    <p
                                      data-testid="tv-broadcast-helper-note"
                                      className="text-[11px] text-[var(--text-muted)] leading-snug pt-0.5"
                                    >
                                      Broadcast on Indian TV • No official OTT stream
                                    </p>
                                  </div>
                                </div>
                                <span
                                  data-testid="tv-broadcast-badge"
                                  className="min-h-[30px] px-2.5 rounded-[8px] bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)] inline-flex items-center gap-1 text-[11px] font-bold shrink-0"
                                >
                                  <Tv className="w-3 h-3 shrink-0" />
                                  TV Broadcast
                                </span>
                              </div>
                            );
                          }

                          if (!entry.hasValidUrl || !entry.directUrl) {
                            return (
                              <div
                                key={entryRenderKey}
                                data-testid="platform-ott-available-card"
                                className={`min-h-[58px] px-3.5 py-2.5 rounded-[12px] border flex items-start justify-between gap-3 ${cardBorderTone}`}
                              >
                                <div className="flex items-start gap-3 min-w-0">
                                  <div className="w-9 h-9 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0 mt-0.5">
                                    <PlatformIcon
                                      platform={platform}
                                      className="w-4 h-4 text-[var(--text-primary)]"
                                    />
                                  </div>
                                  <div className="min-w-0 space-y-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-[14px] font-bold text-[var(--text-primary)] break-words">
                                        {platform}
                                        {displaySubLabel ? (
                                          <span className="font-semibold text-[var(--accent-primary)]">
                                            {' '}• {displaySubLabel}
                                          </span>
                                        ) : null}
                                      </span>
                                      {renderPlatformStatusBadge()}
                                      {isPlatformExplicitlyVerified && (
                                        <span className="px-1.5 py-0.5 rounded-[5px] bg-[#34D399]/12 text-[#059669] dark:text-[#34D399] text-[10px] font-bold">
                                          Verified India
                                        </span>
                                      )}
                                      {renderPlatformCutBadge()}
                                    </div>
                                    {platformLanguages.length > 0 && (
                                      <div className="flex flex-wrap items-center gap-1">
                                        {platformLanguages.map((lang) => (
                                          <span
                                            key={lang}
                                            className="px-1.5 py-0.5 rounded-[5px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10px] font-semibold text-[var(--text-secondary)]"
                                          >
                                            {lang}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                    {renderPlatformAiringMeta()}
                                  </div>
                                </div>
                                <span
                                  data-testid="ott-available-badge"
                                  className="min-h-[30px] px-2.5 rounded-[8px] bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)] inline-flex items-center gap-1 text-[11px] font-bold shrink-0"
                                >
                                  Available on OTT
                                </span>
                              </div>
                            );
                          }

                          const ottUrl =
                            entry.directUrl ||
                            generateOttUrl(platform, anime.title, anime.streamingLinks?.[platform]);
                          return (
                            <a
                              key={entryRenderKey}
                              data-testid="platform-ott-watch-card"
                              data-anime-id={String(anime.id)}
                              data-anime-title={anime.title}
                              href={ottUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => {
                                void cloudflareApi.trackDemandEvent({
                                  event_type: 'ott_click',
                                  anime_id: String(anime.id),
                                  platform_name: platform,
                                  language_code: uiLocale,
                                });
                              }}
                              className={`min-h-[58px] px-3.5 py-2.5 rounded-[12px] hover:bg-[var(--bg-hover)] border hover:border-[var(--accent-primary)]/50 flex items-start justify-between gap-3 transition-transform duration-150 active:scale-[0.97] group ${cardBorderTone}`}
                            >
                              <div className="flex items-start gap-3 min-w-0">
                                <div className="w-9 h-9 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0 mt-0.5">
                                  <PlatformIcon
                                    platform={platform}
                                    className="w-4 h-4 text-[var(--text-primary)]"
                                  />
                                </div>
                                <div className="min-w-0 space-y-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[14px] font-bold text-[var(--text-primary)] break-words">
                                      {platform}
                                      {displaySubLabel ? (
                                        <span className="font-semibold text-[var(--accent-primary)]">
                                          {' '}• {displaySubLabel}
                                        </span>
                                      ) : null}
                                    </span>
                                    {renderPlatformStatusBadge()}
                                    {isPlatformExplicitlyVerified && (
                                      <span className="px-1.5 py-0.5 rounded-[5px] bg-[#34D399]/12 text-[#059669] dark:text-[#34D399] text-[10px] font-bold">
                                        Verified India
                                      </span>
                                    )}
                                    {renderPlatformCutBadge()}
                                  </div>
                                  {platformLanguages.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1">
                                      {platformLanguages.map((lang) => (
                                        <span
                                          key={lang}
                                          className="px-1.5 py-0.5 rounded-[5px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10px] font-semibold text-[var(--text-secondary)]"
                                        >
                                          {lang}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {renderPlatformAiringMeta()}
                                </div>
                              </div>
                              <span className="min-h-[32px] px-2.5 rounded-[8px] bg-[var(--accent-soft)] text-[var(--accent-primary)] border border-[var(--accent-primary)]/30 inline-flex items-center gap-1 text-[11px] font-bold group-hover:translate-x-0.5 transition-transform shrink-0 mt-0.5">
                                Watch
                                <ExternalLink className="w-3 h-3" />
                              </span>
                            </a>
                          );
                        };

                      return (
                        <div className="space-y-4">
                          {partitionedWatchCards.freeCards.length > 0 && (
                            <div data-testid="watch-free-official-group" className="space-y-2">
                              <div className="flex items-center gap-2">
                                <span className="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-emerald-500/12 border border-emerald-500/35 text-[10.5px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                                  Watch Free (Official)
                                </span>
                                <span className="text-[11px] text-[var(--text-muted)]">
                                  Legal ad-supported streaming in India
                                </span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                {partitionedWatchCards.freeCards.map((cardItem, idx) =>
                                  renderWatchCard(cardItem, idx)
                                )}
                              </div>
                            </div>
                          )}

                          {partitionedWatchCards.subscriptionCards.length > 0 && (
                            <div data-testid="subscription-otts-group" className="space-y-2">
                              <div className="flex items-center gap-2">
                                <span className="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                                  Subscription OTTs
                                </span>
                                <span className="text-[11px] text-[var(--text-muted)]">
                                  Membership required
                                </span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                {partitionedWatchCards.subscriptionCards.map((cardItem, idx) =>
                                  renderWatchCard(cardItem, idx)
                                )}
                              </div>
                            </div>
                          )}

                          {partitionedWatchCards.tvBroadcastCards.length > 0 && (
                            <div data-testid="tv-broadcast-group" className="space-y-2">
                              <div className="flex items-center gap-2">
                                <span className="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                                  TV Broadcast
                                </span>
                                <span className="text-[11px] text-[var(--text-muted)]">
                                  Indian television channels
                                </span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                {partitionedWatchCards.tvBroadcastCards.map((cardItem, idx) =>
                                  renderWatchCard(cardItem, idx)
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })() : (
                      <div
                        data-testid="ott-not-verified"
                        className="rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3">
                          <AlertTriangle className="w-5 h-5 text-[#FBBF24] shrink-0" />
                          <div>
                            <div className="text-[14px] font-bold text-[var(--text-primary)]">
                              {t('common:notVerified', 'Not verified')}
                            </div>
                            <p className="text-[12px] text-[var(--text-secondary)]">
                              {t(
                                'animeDetails:noVerifiedPlatforms',
                                'No verified official OTT streaming link is listed for India yet.'
                              )}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (onReportIssue) onReportIssue(anime);
                            else setInternalReportOpen(true);
                          }}
                          className="min-h-[40px] px-3.5 rounded-[10px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--accent-primary)] border border-[var(--border-subtle)] text-[12px] font-semibold shrink-0 transition-colors cursor-pointer"
                        >
                          Submit verified OTT link
                        </button>
                      </div>
                    )}
                  </section>

                  {/* Compact 2×2 Info Grid (Content-Type Adapted) + Interactive Clickable Genre Pills */}
                  <section
                    data-testid={isMovie ? 'movie-metadata-grid' : 'series-metadata-grid'}
                    className="rounded-[var(--radius-card)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5 space-y-3.5"
                  >
                    {isMovie ? (
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="p-3 rounded-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                          <div className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                            RUNTIME
                          </div>
                          <div className="mt-1 text-[13px] font-bold text-[var(--text-primary)] tabular-nums truncate">
                            {movieRuntimeLabel || 'Feature Film'}
                          </div>
                        </div>

                        <div className="p-3 rounded-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                          <div className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                            RELEASE YEAR
                          </div>
                          <div className="mt-1 text-[13px] font-bold text-[var(--text-primary)] tabular-nums truncate">
                            {anime.releaseYear && anime.releaseYear > 0 ? anime.releaseYear : 'TBA'}
                          </div>
                        </div>

                        <div className="p-3 rounded-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                          <div className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                            STUDIO
                          </div>
                          <div className="mt-1 text-[13px] font-bold text-[var(--text-primary)] truncate">
                            {hasVerifiedStudio ? anime.studio : 'Studio not listed'}
                          </div>
                        </div>

                        <div
                          data-testid="movie-watched-status-card"
                          className="p-3 rounded-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex flex-col items-start gap-2"
                        >
                          <div className="w-full">
                            <div className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                              WATCHED STATUS
                            </div>
                            <div
                              data-testid="movie-watched-status-label"
                              className="mt-1 text-[13px] font-bold text-[var(--text-primary)] leading-snug"
                            >
                              {personalWatchStatus === 'Completed'
                                ? 'Watched'
                                : getLocalizedStatusLabel(personalWatchStatus)}
                            </div>
                          </div>
                          <button
                            type="button"
                            data-testid="movie-quick-watched-toggle"
                            onClick={() =>
                              handlePersonalStatusChange(
                                personalWatchStatus === 'Completed' ? 'Plan to Watch' : 'Completed'
                              )
                            }
                            className={`w-full sm:w-auto min-h-[34px] px-3 rounded-[8px] text-[11px] font-bold border transition-colors cursor-pointer ${
                              personalWatchStatus === 'Completed'
                                ? 'bg-[#34D399]/15 border-[#34D399]/40 text-[#059669] dark:text-[#34D399]'
                                : 'bg-[var(--accent-soft)] border-[var(--accent-primary)]/35 text-[var(--accent-primary)] hover:bg-[var(--accent-primary)] hover:text-[var(--accent-on-primary)]'
                            }`}
                          >
                            {personalWatchStatus === 'Completed' ? 'Watched' : 'Mark Watched'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="p-3 rounded-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                          <div className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                            {isSpecialOrOva ? <>FORMAT &amp; EPISODES</> : <>SEASONS &amp; EPISODES</>}
                          </div>
                          <div className="mt-1 text-[13px] font-bold text-[var(--text-primary)] tabular-nums truncate">
                            {isSpecialOrOva && anime.episodesCount === 1
                              ? animeFormatLabel
                              : seasonEpisodeDisplay}
                          </div>
                        </div>

                        <div className="p-3 rounded-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                          <div className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                            STUDIO
                          </div>
                          <div className="mt-1 text-[13px] font-bold text-[var(--text-primary)] truncate">
                            {hasVerifiedStudio ? anime.studio : 'Studio not listed'}
                          </div>
                        </div>
                      </div>
                    )}

                    {hasVerifiedGenres && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {anime.genres.map((genre) => (
                          <button
                            key={genre}
                            type="button"
                            data-testid={`genre-pill-${genre.toLowerCase().replace(/\s+/g, '-')}`}
                            onClick={() => handleGenrePillClick(genre)}
                            className="min-h-[30px] px-3 py-1 rounded-full bg-[var(--bg-elevated)] hover:bg-[var(--accent-soft)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 text-[12px] font-semibold transition-colors cursor-pointer"
                          >
                            {genre}
                          </button>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Franchise Navigator Card (Related series, movies & spin-offs from Anime Universe Builder) */}
                  <AnimeUniverseSection
                    data-testid="franchise-watch-order"
                    d1Entries={d1FranchiseEntries}
                    fallbackEntries={franchiseEntries}
                    currentAnimeId={anime.id}
                    allAnime={allAnime}
                    onSelectAnime={onSelectAnime}
                    titleLabel={t('animeDetails:franchiseOrder', 'Franchise Navigator')}
                  />

                  {/* Lazy-Loaded Official Trailer (Hides completely when no verified YouTube trailer exists) */}
                  <OfficialTrailerCard
                    trailer={officialTrailer}
                    animeTitle={anime.title}
                    fallbackPoster={anime.poster}
                  />

                  {/* Verified Characters & Indian Voice Actors (Hides completely when no verified cast exists) */}
                  <VerifiedCastSection
                    entries={verifiedCastEntries}
                    languages={verifiedCastLanguages}
                    byLanguage={verifiedCastByLanguage}
                  />

                  {/* Compact Empty Reviews (0) Merged into Overview Bottom */}
                  {totalReviewCount === 0 && (
                    <section
                      data-testid="overview-empty-reviews-section"
                      className="rounded-[var(--radius-card)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <h2 className="text-[15px] font-bold text-[var(--text-primary)]">
                          {t('animeDetails:tabs.reviews', {
                            count: formatLocaleNumber(0, uiLocale),
                            defaultValue: 'Reviews (0)',
                          })}
                        </h2>
                        <p className="text-[12.5px] text-[var(--text-secondary)]">
                          No community dub or series reviews yet. Be the first to share your thoughts on {anime.title}.
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid="overview-write-first-review-btn"
                        onClick={() => {
                          setReviewsRateMode('dub');
                          setQuickRateForceEditCounter((c) => c + 1);
                          setActiveTab('reviews');
                        }}
                        className="min-h-[40px] px-4 rounded-[var(--radius-control)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[12.5px] font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                      >
                        Write the first review
                      </button>
                    </section>
                  )}
                </div>
              )}

              {/* TAB 2: SEASONS & DUBS (CONTENT-TYPE ADAPTED + ARC/SIDE-STORY DISPLAY TITLES) */}
              {activeTab === 'seasons-dubs' && (
                <div className="space-y-4" role="tabpanel" data-testid="detail-panel-dubs">
                  <section
                    data-testid="indian-dub-intelligence-grid"
                    className="rounded-[var(--radius-card)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-[16px] font-bold text-[var(--text-primary)]">
                          {isMovie ? 'Available Indian Dubs' : 'Seasons & Regional Dubs'}
                        </h2>
                        <p className="text-[12px] text-[var(--text-secondary)]">
                          {isMovie
                            ? 'Regional Indian audio tracks and streaming platforms for this movie'
                            : 'Verified Indian dub languages and OTT streaming availability'}
                        </p>
                      </div>
                      {!isMovie && dubProgress?.overallBadgeText && (
                        <span className="px-2.5 py-1 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-bold text-[var(--text-secondary)] tabular-nums">
                          {dubProgress.overallBadgeText}
                        </span>
                      )}
                      {isMovie && movieRuntimeLabel && (
                        <span className="px-2.5 py-1 rounded-[8px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-bold text-[var(--text-secondary)] tabular-nums">
                          {movieRuntimeLabel}
                        </span>
                      )}
                    </div>

                    {/* Horizontal Scrollable Season / Arc / Side-Story Selector Pills (Hidden for Movies) */}
                    {!isMovie && seasonBreakdowns.length > 0 && (
                      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                        {seasonBreakdowns.map((season, sIdx) => {
                          const pillKey = getSeasonBreakdownKey(season, sIdx);
                          const active = pillKey === activeMatrixSeasonKey;
                          const firstIdxWithSeasonNum = seasonBreakdowns.findIndex(
                            (x) => x.seasonNumber === season.seasonNumber
                          );
                          const pillIdSuffix =
                            firstIdxWithSeasonNum === sIdx
                              ? String(season.seasonNumber)
                              : pillKey;
                          const rawDisplayLabel =
                            season.displayTitle || season.title || `Season ${season.seasonNumber}`;
                          const displayLabel = season.isUpcoming
                            ? stripUpcomingSeasonMarker(rawDisplayLabel, season.seasonNumber)
                            : rawDisplayLabel;
                          const showEntryTypeBadge =
                            Boolean(season.entryType) &&
                            season.entryType !== 'TV Season' &&
                            !displayLabel.toLowerCase().includes(season.entryType!.toLowerCase());
                          return (
                            <button
                              key={pillKey}
                              type="button"
                              data-season-entry-key={pillKey}
                              data-testid={`season-selector-pill-${pillIdSuffix}`}
                              onClick={() => {
                                setSelectedMatrixSeason(season.seasonNumber);
                                setSelectedMatrixSeasonKey(pillKey);
                                setSelectedPartId('all');
                              }}
                              className={`min-h-[38px] px-3.5 rounded-[10px] text-[12px] font-bold whitespace-nowrap border inline-flex items-center gap-2 transition-colors shrink-0 cursor-pointer ${
                                active
                                  ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <span>{displayLabel}</span>
                              {showEntryTypeBadge && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-[5px] text-[10px] font-bold ${
                                    active
                                      ? 'bg-black/20 text-[var(--accent-on-primary)]'
                                      : 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                                  }`}
                                >
                                  {season.entryType}
                                </span>
                              )}
                              {season.releaseYear && (
                                <span
                                  className={`text-[10px] font-semibold tabular-nums ${
                                    active
                                      ? 'text-[var(--accent-on-primary)]/85'
                                      : 'text-[var(--text-muted)]'
                                  }`}
                                >
                                  {season.releaseYear}
                                </span>
                              )}
                              {season.isUpcoming && (
                                <span
                                  data-testid={`season-upcoming-badge-${pillIdSuffix}`}
                                  className={`px-1.5 py-0.5 rounded-[5px] text-[10px] font-bold border ${
                                    active
                                      ? 'bg-black/20 text-[var(--accent-on-primary)] border-black/20'
                                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                                  }`}
                                >
                                  Upcoming
                                </span>
                              )}
                              <span
                                data-testid={`season-ep-count-${pillIdSuffix}`}
                                className={`px-1.5 py-0.5 rounded-[5px] text-[10px] font-extrabold tabular-nums ${
                                  active
                                    ? 'bg-black/15 text-[var(--accent-on-primary)]'
                                    : season.isUpcoming &&
                                        (!season.totalEpisodes || season.totalEpisodes <= 0)
                                      ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                                }`}
                              >
                                {season.totalEpisodes && season.totalEpisodes > 0
                                  ? `${season.totalEpisodes} eps`
                                  : season.isUpcoming
                                    ? 'TBA'
                                    : LEGACY_UNVERIFIED_COUNT_FALLBACK}
                              </span>
                              {!season.isUpcoming &&
                                Array.isArray(season.parts) &&
                                season.parts.some((part) => isUpcomingSeasonPart(part)) && (
                                  <span
                                    data-testid={`season-nested-upcoming-badge-${pillIdSuffix}`}
                                    className={`px-1.5 py-0.5 rounded-[5px] text-[9.5px] font-bold border ${
                                      active
                                        ? 'bg-black/20 text-[var(--accent-on-primary)] border-black/20'
                                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                                    }`}
                                  >
                                    + Upcoming
                                  </span>
                                )}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Dubbed Parts / Story Arcs Breakdown Strip (Only when selected season has parts) */}
                    {activeSeasonParts.length > 0 && (
                      <div
                        data-testid="season-parts-breakdown"
                        className="rounded-[12px] bg-[var(--bg-elevated)]/70 border border-[var(--border-subtle)] p-3 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                            Dubbed Parts / Story Arcs
                          </span>
                          <span className="px-2 py-0.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10px] font-bold text-[var(--text-muted)] tabular-nums">
                            {activeSeasonParts.length}{' '}
                            {activeSeasonParts.length === 1 ? 'Part' : 'Parts'}
                          </span>
                        </div>

                        <div
                          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1 py-0.5 snap-x snap-mandatory scroll-smooth touch-pan-x"
                          role="group"
                          aria-label="Season dubbed parts and story arcs"
                        >
                          <button
                            type="button"
                            data-testid="season-part-pill-all"
                            aria-pressed={activeSelectedPart === null}
                            onClick={(e) => {
                              setSelectedPartId('all');
                              e.currentTarget.scrollIntoView({
                                behavior: 'smooth',
                                inline: 'nearest',
                                block: 'nearest',
                              });
                            }}
                            className={`min-h-[34px] px-3 py-1 rounded-[9px] text-[11.5px] font-bold whitespace-nowrap border inline-flex items-center gap-1.5 transition-all shrink-0 snap-start cursor-pointer ${
                              activeSelectedPart === null
                                ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/25 shadow-sm'
                                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 hover:text-[var(--text-primary)]'
                            }`}
                          >
                            {activeSelectedPart === null && (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-current opacity-90 shrink-0"
                                aria-hidden="true"
                              />
                            )}
                            <span>All Parts</span>
                          </button>

                          {activeSeasonParts.map((part, partIdx) => {
                            const isPartActive = activeSelectedPart?.id === part.id;
                            const partIsUpcoming = isUpcomingSeasonPart(part);
                            return (
                              <button
                                key={part.id}
                                type="button"
                                data-testid={`season-part-pill-${part.id}`}
                                aria-pressed={isPartActive}
                                onClick={(e) => {
                                  setSelectedPartId(part.id);
                                  e.currentTarget.scrollIntoView({
                                    behavior: 'smooth',
                                    inline: 'nearest',
                                    block: 'nearest',
                                  });
                                }}
                                className={`min-h-[34px] px-3 py-1 rounded-[9px] text-[11.5px] whitespace-nowrap border inline-flex items-center gap-1.5 transition-all shrink-0 snap-start cursor-pointer ${
                                  isPartActive
                                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] font-bold ring-2 ring-[var(--accent-primary)]/25 shadow-sm'
                                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] font-semibold hover:border-[var(--accent-primary)]/40 hover:text-[var(--text-primary)]'
                                }`}
                              >
                                {isPartActive && (
                                  <span
                                    className="w-1.5 h-1.5 rounded-full bg-current opacity-90 shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                                <span>{formatSeasonPartPillLabel(part, partIdx)}</span>
                                {typeof part.year === 'number' && part.year > 0 && (
                                  <span
                                    className={`text-[10px] font-semibold tabular-nums ${
                                      isPartActive
                                        ? 'text-[var(--accent-on-primary)]/85'
                                        : 'text-[var(--text-muted)]'
                                    }`}
                                  >
                                    {part.year}
                                  </span>
                                )}
                                {partIsUpcoming && (
                                  <span
                                    data-testid={`season-part-upcoming-badge-${part.id}`}
                                    className={`px-1.5 py-0.5 rounded-[5px] text-[9.5px] font-bold border ${
                                      isPartActive
                                        ? 'bg-black/20 text-[var(--accent-on-primary)] border-black/20'
                                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                                    }`}
                                  >
                                    Upcoming
                                  </span>
                                )}
                                {partIsUpcoming && (!part.episodes || part.episodes <= 0) && (
                                  <span
                                    data-testid={`season-part-tba-badge-${part.id}`}
                                    className={`px-1.5 py-0.5 rounded-[5px] text-[9.5px] font-extrabold tabular-nums border ${
                                      isPartActive
                                        ? 'bg-black/15 text-[var(--accent-on-primary)] border-black/15'
                                        : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                                    }`}
                                  >
                                    TBA
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>

                        {activeSelectedPart && (
                          <div
                            data-testid="season-part-summary-bar"
                            className={`rounded-[9px] border px-3 py-2 flex flex-wrap items-center justify-between gap-2 ${
                              isUpcomingSeasonPart(activeSelectedPart)
                                ? 'bg-amber-500/10 border-amber-500/35'
                                : 'bg-[var(--accent-soft)]/55 border-[var(--accent-primary)]/30'
                            }`}
                          >
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              {isUpcomingSeasonPart(activeSelectedPart) && (
                                <span className="px-1.5 py-0.5 rounded-[5px] bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/40 text-[10px] font-bold shrink-0">
                                  Upcoming
                                </span>
                              )}
                              <p className="text-[12px] font-bold text-[var(--text-primary)] leading-snug break-words">
                                {formatSeasonPartSummaryText(activeSelectedPart)}
                              </p>
                            </div>
                            {activeSelectedPart.languages.length > 0 && (
                              <span
                                className={`text-[10.5px] font-bold shrink-0 tabular-nums ${
                                  isUpcomingSeasonPart(activeSelectedPart)
                                    ? 'text-amber-700 dark:text-amber-300'
                                    : 'text-[var(--accent-primary)]'
                                }`}
                              >
                                {activeSelectedPart.languages.length}{' '}
                                {activeSelectedPart.languages.length === 1 ? 'language' : 'languages'}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Compact 1-Line Language Cards for Active Entry / Movie */}
                    {(() => {
                      const cardByLanguage = new Map(
                        indianDubCards.map((c) => [c.language.toLowerCase(), c])
                      );
                      const baseSeasonLanguageRows: Array<{
                        language: string;
                        platforms: string[];
                        fallbackStatus: IndianDubStatus;
                        seasonLangRow: NormalizedSeasonLanguageRow | undefined;
                      }> =
                        activeMatrixSeason && activeMatrixSeason.languages.length > 0
                          ? activeMatrixSeason.languages.map((seasonLangRow) => {
                              const matchedCard = cardByLanguage.get(
                                seasonLangRow.language.toLowerCase()
                              );
                              const rowPlatforms =
                                Array.isArray(seasonLangRow.platforms) &&
                                seasonLangRow.platforms.length > 0
                                  ? seasonLangRow.platforms
                                  : seasonLangRow.platformName
                                    ? seasonLangRow.platformName
                                        .split(/[,|]+/)
                                        .map((p) => normalizeCanonicalOttName(p) || p.trim())
                                        .filter(Boolean)
                                    : matchedCard?.platforms || [];
                              return {
                                language: seasonLangRow.language,
                                platforms: rowPlatforms,
                                fallbackStatus:
                                  matchedCard?.status || ('Listed' as IndianDubStatus),
                                seasonLangRow,
                              };
                            })
                          : indianDubCards.map((card) => ({
                              language: card.language,
                              platforms: card.platforms,
                              fallbackStatus: card.status,
                              seasonLangRow: undefined,
                            }));

                      let seasonLanguageRows = filterLanguageRowsBySeasonPart(
                        baseSeasonLanguageRows,
                        activeSelectedPart
                      );

                      if (activeSelectedPart && activeSelectedPart.languages.length > 0) {
                        const existingKeys = new Set(
                          seasonLanguageRows.map((r) => r.language.toLowerCase())
                        );
                        const partPlatformList =
                          Array.isArray(activeSelectedPart.platforms) &&
                          activeSelectedPart.platforms.length > 0
                            ? activeSelectedPart.platforms
                                .map((p) => normalizeCanonicalOttName(p) || p.trim())
                                .filter(Boolean)
                            : activeSelectedPart.platform
                              ? activeSelectedPart.platform
                                  .split(/[,|]+/)
                                  .map((p) => normalizeCanonicalOttName(p) || p.trim())
                                  .filter(Boolean)
                              : [];

                        for (const partLang of activeSelectedPart.languages) {
                          const key = partLang.toLowerCase();
                          if (!existingKeys.has(key)) {
                            existingKeys.add(key);
                            seasonLanguageRows = [
                              ...seasonLanguageRows,
                              {
                                language: partLang,
                                platforms: partPlatformList,
                                fallbackStatus: 'Listed' as IndianDubStatus,
                                seasonLangRow: undefined,
                              },
                            ];
                          }
                        }

                        if (partPlatformList.length > 0) {
                          seasonLanguageRows = seasonLanguageRows.map((row) =>
                            row.platforms.length > 0
                              ? row
                              : { ...row, platforms: partPlatformList }
                          );
                        }
                      }

                      if (seasonLanguageRows.length === 0) {
                        return (
                          <div className="rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-4 text-[13px] text-[var(--text-secondary)]">
                            No verified Indian dub language records are available for this title yet.
                          </div>
                        );
                      }

                      return (
                        <div className="space-y-2">
                          {seasonLanguageRows.map(
                            ({ language, platforms, fallbackStatus, seasonLangRow }) => {
                              const langKey = language.toLowerCase();
                              const hasPositiveMatrixDubbed = Boolean(
                                typeof seasonLangRow?.dubbedEpisodes === 'number' &&
                                  seasonLangRow.dubbedEpisodes > 0 &&
                                  seasonLangRow.liveScheduleStatus !== 'upcoming'
                              );
                              const selectedPartIsUpcoming = Boolean(
                                activeSelectedPart && isUpcomingSeasonPart(activeSelectedPart)
                              );
                              const langInAnyReleasedPart = activeSeasonParts.some(
                                (p) =>
                                  !isUpcomingSeasonPart(p) &&
                                  p.languages.some((l) => l.toLowerCase() === langKey)
                              );
                              const upcomingPartsForLang = activeSeasonParts.filter(
                                (p) =>
                                  isUpcomingSeasonPart(p) &&
                                  p.languages.some((l) => l.toLowerCase() === langKey)
                              );
                              const langInAnyUpcomingPart = upcomingPartsForLang.length > 0;
                              const upcomingPartsSummary =
                                upcomingPartsForLang.length > 0
                                  ? upcomingPartsForLang
                                      .map((p) => {
                                        const cleanName = stripUpcomingPartMarker(p.name) || p.name;
                                        return typeof p.year === 'number' && p.year > 0
                                          ? `${cleanName} (Expected ${p.year})`
                                          : cleanName;
                                      })
                                      .join(', ')
                                  : '';
                              const onlyInUpcomingPart =
                                !activeSelectedPart &&
                                activeSeasonParts.length > 0 &&
                                langInAnyUpcomingPart &&
                                !langInAnyReleasedPart &&
                                !hasPositiveMatrixDubbed &&
                                (!seasonLangRow?.availabilityStatus ||
                                  seasonLangRow.availabilityStatus === 'announced' ||
                                  seasonLangRow.availabilityStatus === 'unverified');
                              const isUpcomingUnverifiedDub = Boolean(
                                selectedPartIsUpcoming ||
                                  onlyInUpcomingPart ||
                                  (activeMatrixSeason?.isUpcoming && !hasPositiveMatrixDubbed)
                              );
                              const isVerifiedMatrixRow = Boolean(
                                !isUpcomingUnverifiedDub &&
                                  seasonLangRow?.isVerified &&
                                  (seasonLangRow.availabilityStatus === 'complete' ||
                                    seasonLangRow.availabilityStatus === 'partial' ||
                                    seasonLangRow.availabilityStatus === 'ongoing' ||
                                    seasonLangRow.availabilityStatus === 'discontinued' ||
                                    seasonLangRow.availabilityStatus === 'announced')
                              );
                              const partOverride = activeSelectedPart
                                ? resolvePartLanguageCardMetadata(activeSelectedPart)
                                : null;
                              const badgeInfo = partOverride
                                ? {
                                    text: partOverride.badgeText,
                                    tone: partOverride.badgeTone,
                                  }
                                : isMovie && !seasonLangRow?.availabilityStatus
                                  ? activeMatrixSeason?.isUpcoming
                                    ? { text: 'Upcoming • Dub TBA', tone: 'upcoming' as const }
                                    : { text: 'Available', tone: 'available' as const }
                                  : formatSeasonDubEpisodeBadge({
                                      dubbedEpisodes: seasonLangRow?.dubbedEpisodes ?? null,
                                      totalEpisodes:
                                        seasonLangRow?.totalEpisodes ??
                                        activeMatrixSeason?.totalEpisodes ??
                                        null,
                                      isComplete: Boolean(seasonLangRow?.isComplete),
                                      availabilityStatus: seasonLangRow?.availabilityStatus,
                                      liveScheduleStatus: seasonLangRow?.liveScheduleStatus,
                                      seasonIsUpcoming: Boolean(
                                        activeMatrixSeason?.isUpcoming || onlyInUpcomingPart
                                      ),
                                    });
                              const platformText = partOverride?.platformText
                                ? partOverride.platformText
                                : platforms.length > 0
                                  ? platforms.join(', ')
                                  : !isUpcomingUnverifiedDub && verifiedPlatforms.length > 0
                                    ? verifiedPlatforms.join(', ')
                                    : isUpcomingUnverifiedDub
                                      ? 'OTT TBA'
                                      : 'OTT not verified';
                              const onlyUpcomingPartNote = onlyInUpcomingPart
                                ? `Upcoming in ${upcomingPartsSummary} • Dub TBA`
                                : null;
                              const dualPartUpcomingNote =
                                !activeSelectedPart &&
                                !onlyInUpcomingPart &&
                                langInAnyReleasedPart &&
                                upcomingPartsForLang.length > 0
                                  ? `Also announced for upcoming ${upcomingPartsSummary}`
                                  : null;
                              const customEvidenceNote = partOverride
                                ? partOverride.noteText
                                : onlyUpcomingPartNote ||
                                  seasonLangRow?.evidenceNote?.trim() ||
                                  (isUpcomingUnverifiedDub
                                    ? formatUpcomingSeasonHelperText(activeMatrixSeason)
                                    : null);
                              const activeSeasonNum = activeMatrixSeason?.seasonNumber ?? 1;
                              const totalSeasonsCount = Math.max(1, seasonBreakdowns.length);
                              const matchingAiringPlatformsForLang = partOverride
                                ? []
                                : airingWatchPlatforms.filter((p) => {
                                    const explicitPlatSeason = extractSeasonNumber(p.seasonLabel || p.label);
                                    if (explicitPlatSeason !== null && explicitPlatSeason !== activeSeasonNum) {
                                      return false;
                                    }
                                    if (
                                      explicitPlatSeason === null &&
                                      totalSeasonsCount > 1 &&
                                      seasonLangRow?.liveScheduleStatus !== 'airing' &&
                                      seasonLangRow?.isComplete
                                    ) {
                                      return false;
                                    }
                                    const langs = filterIndianDubLanguages(p.languages);
                                    if (langs.length === 0) return true;
                                    return langs.some((l) => l.toLowerCase() === langKey);
                                  });
                              const matchingPartialPlatformsForLang = partOverride
                                ? []
                                : resolvedWatchPlatforms.filter((p) => {
                                    if (p.status !== 'Partial') return false;
                                    const langs = filterIndianDubLanguages(p.languages);
                                    if (langs.length === 0) return true;
                                    return langs.some((l) => l.toLowerCase() === langKey);
                                  });

                              return (
                                <div
                                  key={language}
                                  data-testid={`dub-intel-card-${langKey}`}
                                  className={`px-3.5 py-2.5 rounded-[12px] bg-[var(--bg-elevated)] border flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 transition-colors ${
                                    activeSelectedPart
                                      ? 'border-[var(--accent-primary)]/40'
                                      : 'border-[var(--border-subtle)]'
                                  }`}
                                >
                                  <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                                    <span className="w-8 h-8 rounded-[9px] bg-[var(--accent-soft)] text-[var(--accent-primary)] border border-[var(--accent-primary)]/25 text-[13px] font-extrabold flex items-center justify-center shrink-0">
                                      {getLanguageScriptBadge(language)}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="text-[13.5px] font-bold text-[var(--text-primary)] truncate">
                                          {language}
                                        </span>
                                        {isVerifiedMatrixRow && (
                                          <span
                                            data-testid={`dub-verified-${langKey}`}
                                            className="px-1.5 py-0.5 rounded-[5px] bg-[#34D399]/10 text-[#059669] dark:text-[#34D399] border border-[#34D399]/30 inline-flex items-center gap-1 text-[10px] font-bold shrink-0"
                                          >
                                            <CheckCircle className="w-2.5 h-2.5" />
                                            <span>Verified</span>
                                          </span>
                                        )}
                                        <span
                                          data-testid={`dub-platforms-${langKey}`}
                                          className="text-[11px] font-medium text-[var(--text-secondary)] break-words"
                                        >
                                          • {platformText}
                                        </span>
                                      </div>
                                      {customEvidenceNote && (
                                        <p
                                          data-testid={`dub-note-${langKey}`}
                                          className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug break-words"
                                        >
                                          {customEvidenceNote}
                                        </p>
                                      )}
                                      {dualPartUpcomingNote && (
                                        <p
                                          data-testid={`dub-upcoming-part-note-${langKey}`}
                                          className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 mt-0.5 leading-snug break-words"
                                        >
                                          {dualPartUpcomingNote}
                                        </p>
                                      )}
                                      {matchingAiringPlatformsForLang.length > 0 && (
                                        <div
                                          data-testid={`dub-platform-airing-note-${langKey}`}
                                          className="mt-1 space-y-1"
                                        >
                                          {matchingAiringPlatformsForLang.map((airingPlat, pIdx) => {
                                            const schedText = formatPlatformScheduleMeta(airingPlat);
                                            const noteText = airingPlat.note?.trim() || '';
                                            return (
                                              <p
                                                key={`${airingPlat.name}-${pIdx}`}
                                                className="flex items-start gap-1.5 text-[11px] font-semibold text-[#059669] dark:text-[#34D399] leading-snug"
                                              >
                                                <span className="w-1.5 h-1.5 mt-1 rounded-full bg-[#34D399] animate-pulse shrink-0" />
                                                <span className="min-w-0 break-words">
                                                  Airing on {airingPlat.name}
                                                  {schedText ? ` (${schedText})` : ''}
                                                  {noteText ? ` — ${noteText}` : ''}
                                                </span>
                                              </p>
                                            );
                                          })}
                                        </div>
                                      )}
                                      {matchingPartialPlatformsForLang.length > 0 && (
                                        <div
                                          data-testid={`dub-platform-partial-note-${langKey}`}
                                          className="mt-1 space-y-1"
                                        >
                                          {matchingPartialPlatformsForLang.map((partialPlat, pIdx) => {
                                            const schedText = formatPlatformScheduleMeta(partialPlat);
                                            const noteText = partialPlat.note?.trim() || '';
                                            return (
                                              <p
                                                key={`${partialPlat.name}-partial-${pIdx}`}
                                                className="flex items-start gap-1.5 text-[11px] font-medium text-amber-600 dark:text-amber-300 leading-snug"
                                              >
                                                <span className="w-1.5 h-1.5 mt-1 rounded-full bg-amber-400 shrink-0" />
                                                <span className="min-w-0 break-words">
                                                  Partial on {partialPlat.name}
                                                  {schedText ? ` (${schedText})` : ''}
                                                  {noteText ? ` — ${noteText}` : ''}
                                                </span>
                                              </p>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  <span
                                    data-testid={`dub-status-${langKey}`}
                                    className={`self-start sm:self-center ml-11 sm:ml-0 px-2.5 py-1 rounded-[8px] text-[11px] font-bold border shrink-0 tabular-nums ${
                                      badgeInfo.tone === 'complete'
                                        ? getDubStatusBadgeClasses('Complete')
                                        : badgeInfo.tone === 'partial'
                                          ? getDubStatusBadgeClasses('Partial')
                                          : badgeInfo.tone === 'ongoing'
                                            ? getDubStatusBadgeClasses('Ongoing')
                                            : badgeInfo.tone === 'upcoming'
                                              ? getDubStatusBadgeClasses('Upcoming')
                                              : badgeInfo.tone === 'discontinued'
                                                ? getDubStatusBadgeClasses('Discontinued')
                                                : badgeInfo.tone === 'announced'
                                                  ? getDubStatusBadgeClasses('Announced')
                                                  : getDubStatusBadgeClasses(fallbackStatus)
                                    }`}
                                  >
                                    {badgeInfo.text}
                                  </span>
                                </div>
                              );
                            }
                          )}
                        </div>
                      );
                    })()}
                  </section>
                </div>
              )}

              {/* TAB 3: WATCH PROGRESS / MOVIE WATCH STATUS */}
              {activeTab === 'progress' && (
                <div
                  className="rounded-[var(--radius-card)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5 space-y-4"
                  role="tabpanel"
                  data-testid="detail-panel-progress"
                >
                  {isMovie ? (
                    <div
                      data-testid="movie-watch-status-panel"
                      className="p-4 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                            Feature Film Watch Status
                          </div>
                          <div className="text-[18px] sm:text-[20px] font-extrabold text-[var(--text-primary)] mt-0.5">
                            {personalWatchStatus === 'Completed'
                              ? 'Watched'
                              : getLocalizedStatusLabel(personalWatchStatus)}
                          </div>
                          <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                            {movieRuntimeLabel
                              ? `Runtime: ${movieRuntimeLabel}${anime.releaseYear ? ` • ${anime.releaseYear}` : ''}`
                              : anime.releaseYear
                                ? `Released ${anime.releaseYear}`
                                : 'Track whether you have watched this movie'}
                          </p>
                        </div>

                        <StatusDropdownSelect
                          id="progress-personal-status-select"
                          ariaLabel="Personal watchlist status"
                          dataTestId="personal-watch-status-select"
                          value={personalWatchStatus}
                          options={statusOptions.map((st) => ({
                            value: st,
                            label: st === 'Completed' ? 'Watched' : getLocalizedStatusLabel(st),
                          }))}
                          onChange={(nextStatus) => handlePersonalStatusChange(nextStatus)}
                          className="min-w-[170px]"
                          menuAlign="right"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          data-testid="movie-mark-watched-btn"
                          onClick={() =>
                            handlePersonalStatusChange(
                              personalWatchStatus === 'Completed' ? 'Plan to Watch' : 'Completed'
                            )
                          }
                          className={`min-h-[40px] px-4 rounded-[9px] text-[12px] font-bold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                            personalWatchStatus === 'Completed'
                              ? 'bg-[#34D399]/15 border-[#34D399]/40 text-[#059669] dark:text-[#34D399]'
                              : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                          }`}
                        >
                          <CheckCheck className="w-4 h-4" />
                          <span>
                            {personalWatchStatus === 'Completed'
                              ? 'Marked as Watched'
                              : 'Mark Movie Watched'}
                          </span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Compact Season / Arc Pills (when multi-season data exists) */}
                      {seasonBreakdowns.length > 1 && (
                        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                          {seasonBreakdowns.map((s, sIdx) => {
                            const pillKey = getSeasonBreakdownKey(s, sIdx);
                            const isProgressActive = pillKey === activeProgressSeasonKey;
                            const firstIdxWithSeasonNum = seasonBreakdowns.findIndex(
                              (x) => x.seasonNumber === s.seasonNumber
                            );
                            const pillIdSuffix =
                              firstIdxWithSeasonNum === sIdx
                                ? String(s.seasonNumber)
                                : pillKey;
                            const rawProgressLabel =
                              s.displayTitle || s.title || `Season ${s.seasonNumber}`;
                            const cleanProgressLabel = s.isUpcoming
                              ? stripUpcomingSeasonMarker(rawProgressLabel, s.seasonNumber)
                              : rawProgressLabel;
                            return (
                              <button
                                key={pillKey}
                                type="button"
                                data-season-entry-key={pillKey}
                                data-testid={`progress-season-pill-${pillIdSuffix}`}
                                onClick={() => {
                                  setSelectedProgressSeason(s.seasonNumber);
                                  setSelectedProgressSeasonKey(pillKey);
                                  setSelectedProgressPartId('all');
                                  setSelectedEpisodeChunkIdx(0);
                                }}
                                className={`min-h-[36px] px-3 rounded-[9px] text-[12px] font-bold whitespace-nowrap border inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer ${
                                  isProgressActive
                                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                <span>{cleanProgressLabel}</span>
                                {s.entryType && s.entryType !== 'TV Season' && (
                                  <span className="text-[10px] opacity-80">• {s.entryType}</span>
                                )}
                                {s.isUpcoming && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded-[5px] text-[9.5px] font-bold border ${
                                      isProgressActive
                                        ? 'bg-black/20 text-[var(--accent-on-primary)] border-black/20'
                                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                                    }`}
                                  >
                                    Upcoming
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Part / Arc Sub-Selector in Watch Progress (excludes 0-ep Upcoming parts from episode logging) */}
                      {!isMovie && progressSeasonParts.length > 0 && (
                        <div
                          data-testid="progress-parts-selector"
                          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
                        >
                          <button
                            type="button"
                            data-testid="progress-part-pill-all"
                            onClick={() => {
                              setSelectedProgressPartId('all');
                              setSelectedEpisodeChunkIdx(0);
                            }}
                            className={`min-h-[32px] px-2.5 rounded-[8px] text-[11px] font-bold whitespace-nowrap border inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer ${
                              !activeProgressPart
                                ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                                : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <span>All Released Parts</span>
                          </button>
                          {progressSeasonParts.map((part, pIdx) => {
                            const isPartActive = activeProgressPart?.id === part.id;
                            const partUpcoming = isUpcomingSeasonPart(part);
                            const partDisabled = isWatchProgressPartDisabled(part);
                            const resolvedPartRange =
                              !partDisabled && !part.episodeRange && progressSeasonParts.length > 1
                                ? resolveSeasonPartEpisodeRange(progressSeasonParts, part.id)
                                : null;
                            const basePillLabel = formatSeasonPartPillLabel(part, pIdx);
                            const autoRangeSuffix =
                              resolvedPartRange?.isAutoAssigned
                                ? ` (${resolvedPartRange.start === resolvedPartRange.end ? `Ep ${resolvedPartRange.start}` : `Ep ${resolvedPartRange.start}–${resolvedPartRange.end}`})`
                                : '';
                            return (
                              <button
                                key={part.id}
                                type="button"
                                data-testid={`progress-part-pill-${part.id}`}
                                onClick={() => {
                                  setSelectedProgressPartId(part.id);
                                  setSelectedEpisodeChunkIdx(0);
                                }}
                                className={`min-h-[32px] px-2.5 rounded-[8px] text-[11px] font-bold whitespace-nowrap border inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer ${
                                  isPartActive
                                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                <span>{`${basePillLabel}${autoRangeSuffix}`}</span>
                                {partUpcoming && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded-[5px] text-[9px] font-bold border ${
                                      isPartActive
                                        ? 'bg-black/20 text-[var(--accent-on-primary)] border-black/20'
                                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                                    }`}
                                  >
                                    Upcoming
                                  </span>
                                )}
                                {partDisabled && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded-[5px] text-[9px] font-extrabold border ${
                                      isPartActive
                                        ? 'bg-black/15 text-[var(--accent-on-primary)] border-black/15'
                                        : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                                    }`}
                                  >
                                    TBA
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {!activeProgressPart &&
                        !progressSeasonState.isDisabledUpcoming &&
                        disabledUpcomingProgressParts.length > 0 && (
                          <div
                            data-testid="progress-upcoming-parts-excluded-note"
                            className="flex items-center gap-2 px-3 py-2 rounded-[10px] bg-amber-500/10 border border-amber-500/30 text-[11.5px] font-semibold text-amber-700 dark:text-amber-300"
                          >
                            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              {disabledUpcomingProgressParts
                                .map((p) => stripUpcomingPartMarker(p.name) || p.name)
                                .join(', ')}{' '}
                              {disabledUpcomingProgressParts.length === 1 ? 'is' : 'are'} Upcoming (TBA) and excluded from episode logging until release.
                            </span>
                          </div>
                        )}

                      {progressSeasonState.isDisabledUpcoming ? (
                        <div
                          data-testid="upcoming-season-progress-disabled"
                          aria-disabled="true"
                          className="p-4 sm:p-5 rounded-[12px] bg-[var(--bg-elevated)] border border-amber-500/30 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="px-2 py-0.5 rounded-[6px] bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/40 text-[10.5px] font-bold shrink-0">
                                Upcoming
                              </span>
                              <span className="text-[13px] font-bold text-[var(--text-primary)] truncate">
                                {activeProgressPart
                                  ? stripUpcomingPartMarker(
                                      activeProgressPart.arcName
                                        ? `${activeProgressPart.name}: ${activeProgressPart.arcName}`
                                        : activeProgressPart.name
                                    ) || activeProgressPart.name
                                  : stripUpcomingSeasonMarker(
                                      currentSeasonObj?.displayTitle ||
                                        currentSeasonObj?.title ||
                                        `Season ${selectedProgressSeason}`,
                                      selectedProgressSeason
                                    )}
                              </span>
                              {(activeProgressPart?.year || currentSeasonObj?.releaseYear) && (
                                <span className="text-[11px] font-semibold text-[var(--text-muted)] tabular-nums shrink-0">
                                  • {activeProgressPart?.year || currentSeasonObj?.releaseYear}
                                </span>
                              )}
                            </div>
                            <span className="px-2 py-0.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10.5px] font-bold text-[var(--text-muted)]">
                              Episodes TBA
                            </span>
                          </div>
                          <div className="flex items-start gap-2.5 pt-0.5">
                            <Lock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
                            <div className="space-y-1 min-w-0">
                              <div className="text-[15px] font-extrabold text-[var(--text-primary)]">
                                Coming Soon (Upcoming)
                              </div>
                              <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
                                {progressSeasonState.releaseHelperText ||
                                  'Announced • Release date TBA'}{' '}
                                — Episode progress logging will unlock once episodes begin airing.
                              </p>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <>
                          {/* Compact Top Header Card: Status Dropdown + Visual Progress Bar + +1 Watched + Mark Season Watched */}
                          <div className="p-3.5 sm:p-4 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2.5">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--accent-primary)]">
                                  <Compass className="w-3.5 h-3.5 shrink-0" />
                                  <span data-testid="continue-watching-indicator" className="truncate">
                                    {episodeStats.isCompleted
                                      ? activeProgressPart
                                        ? `${activeProgressPart.name} Completed`
                                        : `${currentSeasonObj?.displayTitle || currentSeasonObj?.title || `Season ${selectedProgressSeason}`} Completed`
                                      : seasonReleaseInfo.isRestricted && allReleasedWatched
                                        ? seasonReleaseInfo.releasedEpisodes === 0
                                          ? 'No episodes released yet'
                                          : `Caught up (${seasonReleaseInfo.releasedEpisodes}/${currentSeasonMaxEpisodes} released)`
                                        : episodeStats.nextEpisode
                                          ? `Next: Episode ${episodeStats.nextEpisode}`
                                          : currentSeasonObj?.displayTitle ||
                                            currentSeasonObj?.title ||
                                            `Season ${selectedProgressSeason}`}
                                  </span>
                                </div>
                                <div
                                  data-testid="progress-watched-summary"
                                  className="text-[18px] sm:text-[20px] font-extrabold text-[var(--text-primary)] tabular-nums mt-0.5"
                                >
                                  {episodeStats.watchedCount} /{' '}
                                  {currentSeasonMaxEpisodes !== null ? currentSeasonMaxEpisodes : '?'}{' '}
                                  Episodes
                                  {currentSeasonMaxEpisodes !== null && (
                                    <span className="ml-1.5 text-[13px] font-bold text-[var(--accent-primary)]">
                                      • {episodeStats.percent}%
                                    </span>
                                  )}
                                </div>
                              </div>

                              <StatusDropdownSelect
                                id="progress-personal-status-select"
                                ariaLabel="Personal watchlist status"
                                dataTestId="personal-watch-status-select"
                                value={personalWatchStatus}
                                options={statusOptions.map((st) => ({
                                  value: st,
                                  label: getLocalizedStatusLabel(st),
                                }))}
                                onChange={(nextStatus) => handlePersonalStatusChange(nextStatus)}
                                menuAlign="right"
                                className="min-w-[152px] shrink-0"
                              />
                            </div>

                            {currentSeasonMaxEpisodes !== null && (
                              <div className="h-2 w-full rounded-full bg-[var(--bg-surface)] overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{
                                    width: `${episodeStats.percent}%`,
                                    backgroundColor: episodeStats.isCompleted
                                      ? '#34D399'
                                      : 'var(--accent-primary)',
                                  }}
                                />
                              </div>
                            )}

                            {/* Quick Action Buttons: +1 Watched (Ep N) + Mark Season/Released Watched + Undo/Reset */}
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              {!episodeStats.isCompleted &&
                                !(seasonReleaseInfo.isRestricted && allReleasedWatched) && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPlusOnePopped(true);
                                      handleIncrementNextEpisode();
                                    }}
                                    onAnimationEnd={() => setPlusOnePopped(false)}
                                    data-testid="plus-one-watched-btn"
                                    className={`min-h-[38px] px-3.5 rounded-[9px] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[12px] font-bold inline-flex items-center gap-1.5 transition-transform duration-150 active:scale-[0.97] cursor-pointer ${
                                      plusOnePopped ? 'animate-micro-pop' : ''
                                    }`}
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                    <span>
                                      {episodeStats.nextEpisode
                                        ? `+1 Watched (Ep ${episodeStats.nextEpisode})`
                                        : '+1 Watched'}
                                    </span>
                                  </button>
                                )}

                              {currentSeasonMaxEpisodes !== null && currentSeasonMaxEpisodes > 0 && (
                                <button
                                  type="button"
                                  onClick={handleMarkAllWatched}
                                  data-testid="mark-all-watched-btn"
                                  disabled={
                                    episodeStats.isCompleted ||
                                    (seasonReleaseInfo.isRestricted && allReleasedWatched)
                                  }
                                  className="min-h-[38px] px-3 rounded-[9px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] disabled:opacity-45 disabled:cursor-not-allowed text-[var(--text-primary)] border border-[var(--border-subtle)] text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                >
                                  <CheckCheck className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                                  <span>
                                    {seasonReleaseInfo.isRestricted
                                      ? 'Mark Released Watched'
                                      : activeProgressPart
                                        ? 'Mark Part Watched'
                                        : 'Mark Season Watched'}
                                  </span>
                                </button>
                              )}

                              {progressUndoSnapshot && (
                                <button
                                  type="button"
                                  onClick={handleUndoProgress}
                                  data-testid="undo-progress-btn"
                                  className="min-h-[38px] px-2.5 rounded-[9px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] border border-[var(--border-subtle)] text-[12px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  <RotateCcw className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                                  <span>Undo</span>
                                </button>
                              )}

                              {episodeStats.watchedCount > 0 && (
                                <button
                                  type="button"
                                  onClick={handleResetSeasonProgress}
                                  data-testid="reset-progress-btn"
                                  className="min-h-[38px] px-2.5 rounded-[9px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[#F87171] border border-[var(--border-subtle)] text-[12px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Reset</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Interactive Numbered Episode Grid + Range Chunk Pills (1-50, 51-100...) */}
                          {currentSeasonMaxEpisodes !== null &&
                          currentSeasonMaxEpisodes > 0 &&
                          activeEpisodeRange ? (
                            <div className="space-y-3">
                              {seasonReleaseInfo.isRestricted && seasonReleaseInfo.helperText && (
                                <div
                                  data-testid="released-episodes-helper"
                                  className="flex items-center gap-1.5 px-3 py-2 rounded-[9px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-secondary)]"
                                >
                                  <Lock className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                                  <span>{seasonReleaseInfo.helperText}</span>
                                </div>
                              )}

                              {episodeRanges.length > 1 && (
                                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                                  {episodeRanges.map((chunk) => (
                                    <button
                                      key={chunk.label}
                                      type="button"
                                      onClick={() => setSelectedEpisodeChunkIdx(chunk.index)}
                                      className={`min-h-[34px] px-3 rounded-[8px] text-[12px] font-bold tabular-nums border whitespace-nowrap transition-colors shrink-0 cursor-pointer ${
                                        activeEpisodeRange.index === chunk.index
                                          ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                                          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                                      }`}
                                    >
                                      {chunk.label}
                                    </button>
                                  ))}
                                </div>
                              )}

                              <div
                                data-testid="episode-grid"
                                className="grid grid-cols-5 sm:grid-cols-8 md:grid-cols-10 gap-2"
                              >
                                {Array.from(
                                  { length: activeEpisodeRange.end - activeEpisodeRange.start + 1 },
                                  (_, idx) => activeEpisodeRange.start + idx
                                ).map((epNum) => {
                                  const isLocked =
                                    seasonReleaseInfo.isRestricted &&
                                    seasonReleaseInfo.releasedEpisodes !== null &&
                                    epNum > seasonReleaseInfo.releasedEpisodes;
                                  const isWatched =
                                    !isLocked && currentSeasonWatchedList.includes(epNum);
                                  const isNext =
                                    !isLocked && !isWatched && episodeStats.nextEpisode === epNum;
                                  const lockTitle =
                                    isLocked &&
                                    seasonReleaseInfo.nextUnlockEpisode === epNum &&
                                    seasonReleaseInfo.nextUnlockLabel
                                      ? `Unlocks ${seasonReleaseInfo.nextUnlockLabel}`
                                      : isLocked
                                        ? 'Episode not released yet'
                                        : undefined;
                                  return (
                                    <button
                                      key={epNum}
                                      type="button"
                                      disabled={isLocked}
                                      data-testid={`episode-cell-${epNum}`}
                                      data-locked={isLocked ? 'true' : 'false'}
                                      aria-pressed={isLocked ? undefined : isWatched}
                                      aria-label={
                                        isLocked
                                          ? `Episode ${epNum} locked (unreleased)`
                                          : `Episode ${epNum}${isWatched ? ' watched' : ''}`
                                      }
                                      title={lockTitle}
                                      onClick={() => {
                                        if (!isLocked) handleToggleEpisode(epNum);
                                      }}
                                      className={`min-h-[42px] min-w-[42px] rounded-[10px] text-[13px] font-bold tabular-nums border flex items-center justify-center transition-transform duration-150 tab-pill-transition ${
                                        isLocked
                                          ? 'bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-subtle)] opacity-45 cursor-not-allowed'
                                          : isWatched
                                            ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] shadow-xs active:scale-[0.97] cursor-pointer'
                                            : isNext
                                              ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] border-[var(--accent-primary)]/60 active:scale-[0.97] cursor-pointer'
                                              : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 active:scale-[0.97] cursor-pointer'
                                      }`}
                                    >
                                      {isLocked ? (
                                        <span className="inline-flex items-center gap-0.5">
                                          <span>{epNum}</span>
                                          <Lock className="w-2.5 h-2.5 opacity-75 shrink-0" aria-hidden="true" />
                                        </span>
                                      ) : (
                                        epNum
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ) : (
                            /* Honest Fallback Stepper when total episode count is unverified */
                            <div className="p-3.5 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between gap-3">
                              <p className="text-[12px] text-[var(--text-secondary)]">
                                Episode count not verified yet. Use quick counters to log watched episodes.
                              </p>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  aria-label="Decrease watched episodes"
                                  onClick={() => handleStepEpisodeCount(episodeStats.watchedCount - 1)}
                                  disabled={episodeStats.watchedCount <= 0}
                                  className="min-h-[38px] min-w-[38px] rounded-[9px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] disabled:opacity-40 text-[var(--text-primary)] border border-[var(--border-subtle)] flex items-center justify-center transition-colors cursor-pointer"
                                >
                                  <Minus className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="Increase watched episodes"
                                  onClick={() => handleStepEpisodeCount(episodeStats.watchedCount + 1)}
                                  className="min-h-[38px] min-w-[38px] rounded-[9px] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] font-bold flex items-center justify-center transition-colors cursor-pointer"
                                >
                                  <Plus className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* TAB 4: REGIONAL 5-SLIDER DUB REVIEWS */}
              {activeTab === 'reviews' && (
                <div className="space-y-4" role="tabpanel" data-testid="detail-panel-reviews">
                  <RegionalDubReviewsPanel
                    animeTitle={anime.title}
                    availableLanguages={
                      indianDubCards.length > 0
                        ? indianDubCards.map((c) => c.language)
                        : anime.languages || []
                    }
                    dubReviews={dubReviews}
                    summary={dubReviewsSummary}
                    byLanguage={dubReviewsByLanguage}
                    activeLangFilter={activeDubLangFilter}
                    onSelectLangFilter={setActiveDubLangFilter}
                    spoilerShieldEnabled={spoilerShieldEnabled}
                    onToggleSpoilerShield={handleToggleSpoilerShield}
                    user={user}
                    submitState={dubReviewSubmitState}
                    submitError={dubReviewSubmitError}
                    onSubmitDubReview={handleSubmitDubReview}
                    onDeleteDubReview={handleDeleteDubReview}
                    postingLabel={t('animeDetails:reviews.posting', 'Posting…')}
                    retryLabel={t('animeDetails:reviews.failedRetry', 'Failed — Retry')}
                    forceOpenEditCounter={quickRateForceEditCounter}
                    rateMode={reviewsRateMode}
                    onRateModeChange={setReviewsRateMode}
                    animeUserRatings={animeUserRatings}
                    animeUserRatingSubmitState={animeUserRatingSubmitState}
                    animeUserRatingSubmitError={animeUserRatingSubmitError}
                    onSubmitAnimeUserRating={handleSubmitAnimeUserRating}
                    onDeleteAnimeUserRating={handleDeleteAnimeUserRating}
                    onSignInClick={() => openSignIn?.()}
                  />

                  {wsReviewError && (
                    <div
                      role="alert"
                      className="rounded-[12px] bg-red-500/10 border border-red-500/30 px-4 py-2.5 flex items-center justify-between gap-2 text-[12px] text-[#DC2626] dark:text-[#F87171]"
                    >
                      <span>{wsReviewError}</span>
                      <button
                        type="button"
                        onClick={() => setWsReviewError(null)}
                        aria-label="Dismiss review notice"
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-[8px] hover:bg-red-500/15 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {/* Preserved Community Reviews from earlier endpoint (shown only if records exist) */}
                  {reviews.length > 0 && (
                    <div className="space-y-2.5 pt-1">
                      <h3 className="text-[13px] font-bold text-[var(--text-secondary)]">
                        Community Notes ({reviews.length})
                      </h3>
                      {reviews.map((rev) => {
                        const isMasked = Boolean(
                          rev.isSpoiler && spoilerShieldEnabled && !revealedReviewIds[rev.id]
                        );
                        return (
                          <div
                            key={rev.id}
                            className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-[13px] font-bold text-[var(--text-primary)]">
                                  {rev.userName}
                                </span>
                                <span className="px-2 py-0.5 rounded-[6px] bg-[var(--bg-elevated)] text-[#B45309] dark:text-[#FBBF24] text-[11px] font-bold tabular-nums flex items-center gap-1">
                                  <Star className="w-3 h-3 fill-current" />
                                  {formatRatingScore(rev.rating)} / 10
                                </span>
                                {rev.isSpoiler && (
                                  <span className="px-2 py-0.5 rounded-[6px] bg-[#FBBF24]/15 text-[#B45309] dark:text-[#FBBF24] border border-[#FBBF24]/30 text-[10px] font-bold uppercase">
                                    Spoiler
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] text-[var(--text-secondary)]">
                                {rev.date}
                              </span>
                            </div>

                            {isMasked ? (
                              <div className="p-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between gap-3">
                                <span className="text-[12px] text-[var(--text-secondary)]">
                                  Hidden by Spoiler Shield
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRevealedReviewIds((prev) => ({ ...prev, [rev.id]: true }))
                                  }
                                  className="min-h-[34px] px-3 rounded-[8px] bg-[var(--bg-surface)] text-[var(--accent-primary)] border border-[var(--border-subtle)] text-[11px] font-semibold cursor-pointer"
                                >
                                  Reveal Spoiler
                                </button>
                              </div>
                            ) : (
                              <p className="text-[13px] text-[var(--text-primary)] leading-relaxed">
                                {rev.comment}
                              </p>
                            )}

                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => handleLikeReview(rev.id)}
                                className="min-h-[34px] px-2.5 rounded-[8px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                              >
                                <ThumbsUp className="w-3 h-3" />
                                <span className="tabular-nums">Helpful ({rev.likes})</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* INTERNAL LINKING HUBS ("Explore More") */}
              {(() => {
                const seoAnimeInput: Record<string, unknown> = {
                  id: anime.id,
                  slug: anime.slug,
                  title: anime.title,
                  type: anime.type,
                  languages: anime.languages,
                  platform: (anime as unknown as Record<string, unknown>).platform,
                  platforms: (anime as unknown as Record<string, unknown>).platforms,
                  platforms_data:
                    (anime as unknown as Record<string, unknown>).platformsData ??
                    (anime as unknown as Record<string, unknown>).platforms_data,
                  streaming_links:
                    (anime as unknown as Record<string, unknown>).streamingLinks ??
                    (anime as unknown as Record<string, unknown>).streaming_links,
                  mixed_entries:
                    (anime as unknown as Record<string, unknown>).mixedEntries ??
                    (anime as unknown as Record<string, unknown>).mixed_entries,
                  episodes_count: anime.episodesCount,
                  seasons_count:
                    (anime as unknown as Record<string, unknown>).seasonsCount ??
                    (anime as unknown as Record<string, unknown>).seasons_count,
                };
                const exploreMoreLinks = buildAnimeExploreMoreLinks(seoAnimeInput);
                const faqEntries = buildAnimeFaqEntries(seoAnimeInput);

                return (
                  <div className="mt-6 space-y-4">
                    {exploreMoreLinks.length > 0 && (
                      <nav
                        aria-label="Explore More"
                        data-testid="detail-explore-more"
                        className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4"
                      >
                        <div className="flex items-center gap-2 mb-3">
                          <Compass className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                          <h2 className="text-[14px] font-bold text-[var(--text-primary)] tracking-tight">
                            Explore More
                          </h2>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {exploreMoreLinks.map((link) => (
                            <a
                              key={link.path}
                              href={link.path}
                              onClick={(e) => {
                                if (
                                  e.metaKey ||
                                  e.ctrlKey ||
                                  e.shiftKey ||
                                  e.altKey ||
                                  e.button !== 0
                                ) {
                                  return;
                                }
                                e.preventDefault();
                                if (typeof window !== 'undefined') {
                                  window.history.pushState({ dubHubPath: link.path }, '', link.path);
                                  window.dispatchEvent(new PopStateEvent('popstate'));
                                  window.scrollTo({ top: 0, behavior: 'smooth' });
                                }
                              }}
                              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-[8px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 text-[12px] font-semibold text-[var(--text-primary)] transition-colors"
                            >
                              <span>{link.label}</span>
                            </a>
                          ))}
                        </div>
                      </nav>
                    )}

                    {/* COLLAPSIBLE FREQUENTLY ASKED QUESTIONS (Matches FAQPage JSON-LD 1:1) */}
                    <section
                      aria-labelledby="anime-faq-heading"
                      data-testid="detail-faq-section"
                      className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 space-y-2.5"
                    >
                      <h2
                        id="anime-faq-heading"
                        className="text-[15px] font-bold text-[var(--text-primary)] tracking-tight"
                      >
                        Frequently Asked Questions
                      </h2>
                      <div className="divide-y divide-[var(--border-subtle)]">
                        {faqEntries.map((faq) => (
                          <details key={faq.question} className="group py-2.5 first:pt-1 last:pb-0">
                            <summary className="flex items-center justify-between gap-3 cursor-pointer list-none text-[13px] font-semibold text-[var(--text-primary)] hover:text-[var(--accent-primary)] transition-colors">
                              <span>{faq.question}</span>
                              <ChevronDown className="w-4 h-4 shrink-0 text-[var(--text-secondary)] transition-transform duration-150 group-open:rotate-180" />
                            </summary>
                            <p className="mt-2 text-[13px] text-[var(--text-secondary)] leading-relaxed pr-6">
                              {faq.answer}
                            </p>
                          </details>
                        ))}
                      </div>
                    </section>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      </div>

      {internalReportOpen && (
        <ReportModal
          anime={anime}
          onClose={() => setInternalReportOpen(false)}
          onSubmitSuccess={() => {
            setInternalReportOpen(false);
            onShowToast?.(
              'Report submitted — thanks for helping keep AniDub accurate!',
              'success'
            );
          }}
        />
      )}

      <AnimeShareSheetModal
        isOpen={isShareSheetOpen}
        onClose={() => setIsShareSheetOpen(false)}
        title={anime.title}
        slugOrId={anime.slug || anime.id}
        posterUrl={anime.poster}
        releaseYear={anime.releaseYear}
        dubLanguages={
          indianDubCards.length > 0
            ? indianDubCards.map((c) => c.language)
            : Array.isArray(anime.languages)
              ? anime.languages
              : []
        }
        platforms={
          resolvedWatchPlatforms.length > 0
            ? Array.from(new Set(resolvedWatchPlatforms.map((p) => p.name)))
            : verifiedPlatforms
        }
        officialWatchLinks={resolvedWatchPlatforms.map((p) => ({
          name: p.name,
          url: p.directUrl || null,
          isFree: isFreeLegalStreaming({ platform: p.name }),
        }))}
        score={
          animeUserRatings.totalRatings > 0 && animeUserRatings.averageRating !== null
            ? animeUserRatings.averageRating
            : heroRating?.value ?? null
        }
        scoreCount={
          animeUserRatings.totalRatings > 0 ? animeUserRatings.totalRatings : null
        }
        onShowToast={onShowToast}
      />

      {/* Sticky 52px Mobile Thumb-Zone Bottom Bar (Watch Free / Watch on OTT, Save, +1 Ep) */}
      {asPage &&
        (() => {
          const primaryFreeCard = partitionedWatchCards.freeCards[0] || null;
          const primarySubCard = partitionedWatchCards.subscriptionCards[0] || null;
          const primaryTvCard = partitionedWatchCards.tvBroadcastCards[0] || null;
          const primaryCard = primaryFreeCard || primarySubCard || primaryTvCard;
          const primaryUrl = primaryCard?.entry?.directUrl || '';
          const isFreeCta = Boolean(primaryFreeCard);
          const primaryLabel = isFreeCta
            ? 'Watch Free'
            : primarySubCard
              ? `Watch on ${primarySubCard.name}`
              : primaryTvCard
                ? `On ${primaryTvCard.name}`
                : 'Where to Watch';
          const canPlusOne =
            !episodeStats.isCompleted &&
            !(seasonReleaseInfo.isRestricted && allReleasedWatched);

          return (
            <div
              data-testid="detail-mobile-sticky-bar"
              role="region"
              aria-label="Quick anime actions"
              style={{ bottom: 'calc(58px + env(safe-area-inset-bottom, 0px))' }}
              className="lg:hidden fixed inset-x-0 z-40 h-[52px] px-3 bg-[var(--bg-surface)]/95 backdrop-blur-md border-t border-[var(--border-subtle)] shadow-[0_-4px_16px_rgba(0,0,0,0.22)] flex items-center gap-2"
            >
              {primaryUrl ? (
                <a
                  href={primaryUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="mobile-sticky-watch-cta"
                  className={`flex-1 min-w-0 min-h-[44px] h-[44px] px-3.5 rounded-xl font-bold text-[12.5px] inline-flex items-center justify-center gap-1.5 whitespace-nowrap truncate transition-transform duration-150 active:scale-[0.97] ${
                    isFreeCta
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)]'
                  }`}
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{primaryLabel}</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={handlePrimaryWhereToWatchClick}
                  data-testid="mobile-sticky-watch-cta"
                  className={`flex-1 min-w-0 min-h-[44px] h-[44px] px-3.5 rounded-xl font-bold text-[12.5px] inline-flex items-center justify-center gap-1.5 whitespace-nowrap truncate transition-transform duration-150 active:scale-[0.97] cursor-pointer ${
                    isFreeCta
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)]'
                  }`}
                >
                  <Tv className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{primaryLabel}</span>
                </button>
              )}

              <button
                type="button"
                onClick={(e) => {
                  setWatchlistPopped(true);
                  onToggleWatchlist(anime.id, e);
                }}
                aria-pressed={isInWatchlist}
                aria-label={isInWatchlist ? 'Remove from saved library' : 'Save to library'}
                data-testid="mobile-sticky-save-btn"
                className={`min-w-[70px] min-h-[44px] h-[44px] px-2.5 rounded-xl border text-[12px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap transition-transform duration-150 active:scale-[0.97] cursor-pointer shrink-0 ${
                  isInWatchlist
                    ? 'bg-[var(--accent-soft)] border-[var(--accent-primary)]/50 text-[var(--accent-primary)]'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)]'
                }`}
              >
                <Heart
                  className={`w-3.5 h-3.5 shrink-0 ${isInWatchlist ? 'fill-current' : ''}`}
                />
                <span>{isInWatchlist ? 'Saved' : 'Save'}</span>
              </button>

              <button
                type="button"
                disabled={!canPlusOne}
                onClick={() => {
                  setPlusOnePopped(true);
                  handleIncrementNextEpisode();
                }}
                aria-label={
                  canPlusOne
                    ? episodeStats.nextEpisode
                      ? `Log episode ${episodeStats.nextEpisode} watched`
                      : 'Log next episode watched'
                    : 'All available episodes watched'
                }
                data-testid="mobile-sticky-plus-one-btn"
                className={`min-w-[68px] min-h-[44px] h-[44px] px-2.5 rounded-xl border text-[12px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap transition-transform duration-150 active:scale-[0.97] cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed ${
                  !canPlusOne
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50'
                }`}
              >
                {canPlusOne ? (
                  <>
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>+1 Ep</span>
                  </>
                ) : (
                  <>
                    <CheckCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>Done</span>
                  </>
                )}
              </button>
            </div>
          );
        })()}
    </div>
  );

  if (asPage) {
    return innerContent;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${anime.title} details`}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-180"
    >
      {innerContent}
    </div>
  );
};

export const AnimeDetailModal = AnimeDetailPage;
