import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import Image from './OptimizedImage';
import {
  CheckCircle2,
  DownloadCloud,
  Flag,
  Share2,
  Star,
  MoreHorizontal,
  ArrowLeftRight,
  ImageOff,
  RefreshCw,
  X,
} from 'lucide-react';
import { useToast } from './Toast';
import { ReportModal } from './ReportModal';
import {
  isAnimeOffline,
  saveAnimeForOffline,
  removeAnimeFromOffline,
  subscribeOfflineChanges,
} from '../utils/offlineStorage';
import {
  getAiringPlatformEntries,
  isFreeLegalStreaming,
  normalizeCanonicalOttList,
} from '../utils/ottHub';
import {
  normalizeLanguageName,
  isExcludedLanguage,
  filterIndianDubLanguages,
} from '../utils/languages';
import {
  extractEffectiveAiringStartDate,
  formatUpcomingStartBadge,
  getEffectiveStatus,
} from '../utils/animeStatus';
import { evaluateAnimeDubCompleteness } from '../utils/dubDiscoveryFilters';
import { buildCardQuickPeekData } from '../utils/cardQuickPeek';
import { useTranslation } from 'react-i18next';

export const TRENDING_VOTE_THRESHOLD = 100;

export interface AnimeCardData {
  id: number;
  title: string;
  slug?: string;
  synopsis?: string;
  cover_image?: string;
  image?: string;
  poster?: string;
  posterUrl?: string;
  poster_url?: string;
  banner_image?: string;
  rating: number;
  episodes_count?: number | null;
  status?: string;
  airing_status?: string;
  season?: string;
  year?: number;
  releaseYear?: number;
  genres?: string;
  popularity?: number;
  languages?: string | string[];
  platform?: string | string[];
  platforms_data?: unknown;
  streaming_partners?: unknown;
  airing_platforms?: unknown;
  dub_matrix?: unknown;
  dubMatrix?: unknown;
  mixed_entries?: unknown;
  type?: string;
  likesCount?: number;
}

export interface AnimeCardProps {
  anime: AnimeCardData;
  onSelect: (anime: AnimeCardData) => void;
  index?: number;
  priority?: boolean;
  isBookmarked?: boolean;
  onToggleBookmark?: (id: number) => void;
  onCompare?: (anime: AnimeCardData) => void;
  isLiked?: boolean;
  onToggleLike?: (id: number, liked?: boolean, newCount?: number) => void;
  isUpvoted?: boolean;
  onToggleUpvote?: (id: number, upvoted?: boolean, newCount?: number) => void;
  isTrending?: boolean;
  isCached?: boolean;
  priorityPlatform?: string | null;
  priorityPlatforms?: string[];
  activeDubLanguage?: string | null;
}

export const ParallaxCard: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className = '',
}) => <div className={`h-full ${className}`}>{children}</div>;

const LANG_ABBR: Record<string, string> = {
  Tamil: 'TAM',
  Hindi: 'HIN',
  Telugu: 'TEL',
  Malayalam: 'MAL',
  Kannada: 'KAN',
  Bengali: 'BEN',
  Marathi: 'MAR',
  Punjabi: 'PUN',
  Gujarati: 'GUJ',
};

const LANG_SHORT_CODE: Record<string, string> = {
  Tamil: 'TA',
  Hindi: 'HI',
  Telugu: 'TE',
  Malayalam: 'ML',
  Kannada: 'KN',
  Bengali: 'BN',
  Marathi: 'MR',
  Punjabi: 'PA',
  Gujarati: 'GU',
};

const CANONICAL_LANG_ORDER: Record<string, number> = {
  Tamil: 1,
  Hindi: 2,
  Telugu: 3,
  Malayalam: 4,
  Kannada: 5,
  Bengali: 6,
  Marathi: 7,
  Gujarati: 8,
  Punjabi: 9,
};

export function extractOrderedLanguages(rawLangs: unknown): string[] {
  const tokens: string[] = [];
  if (Array.isArray(rawLangs)) {
    for (const item of rawLangs) {
      if (typeof item === 'string') tokens.push(...item.split(/[,/|•+·]+/));
    }
  } else if (typeof rawLangs === 'string') {
    tokens.push(...rawLangs.split(/[,/|•+·]+/));
  }
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const norm = normalizeLanguageName(token);
    if (!norm || isExcludedLanguage(norm)) continue;
    if (!seen.has(norm)) {
      seen.add(norm);
      unique.push(norm);
    }
  }
  return unique.sort(
    (a, b) => (CANONICAL_LANG_ORDER[a] ?? 99) - (CANONICAL_LANG_ORDER[b] ?? 99)
  );
}

export function extractCompactLanguageCodes(rawLangs: unknown): string[] {
  const ordered = extractOrderedLanguages(rawLangs);
  return ordered.map((norm) => LANG_ABBR[norm] || norm.slice(0, 3).toUpperCase());
}

export function extractShortLanguageCodes(rawLangs: unknown): string[] {
  const ordered = extractOrderedLanguages(rawLangs);
  return ordered.map((norm) => LANG_SHORT_CODE[norm] || norm.slice(0, 2).toUpperCase());
}

export function formatCompactCardPlatformLabel(platformName: string): string {
  const clean = String(platformName || '').trim();
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower === 'amazon mx player' || lower === 'mx player') return 'MX Player';
  if (lower.includes('muse india')) return 'Muse India';
  if (lower.includes('ani-one')) return 'Ani-One India';
  if (lower === 'amazon prime video' || lower === 'amazon prime') return 'Prime Video';
  return clean;
}

export const ABOVE_THE_FOLD_PRIORITY_COUNT = 4;

const AnimeCardComponent: React.FC<AnimeCardProps> = ({
  anime,
  onSelect,
  index,
  priority = false,
  isBookmarked = false,
  onToggleBookmark,
  onCompare,
  isCached = false,
  priorityPlatform = null,
  priorityPlatforms = [],
  activeDubLanguage = 'All',
}) => {
  const isPriorityCard = Boolean(
    priority || (typeof index === 'number' && index < ABOVE_THE_FOLD_PRIORITY_COUNT)
  );
  const toast = useToast();
  const { t } = useTranslation(['explore', 'common']);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [offlineSaved, setOfflineSaved] = useState<boolean>(Boolean(isCached));
  const [failedPosterSrc, setFailedPosterSrc] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState<number>(0);
  const [bookmarkPopped, setBookmarkPopped] = useState<boolean>(false);
  const [quickPeekPos, setQuickPeekPos] = useState<{
    top: number;
    left: number;
    side: 'right' | 'left';
  } | null>(null);
  const cardArticleRef = useRef<HTMLElement>(null);
  const quickPeekTimerRef = useRef<number | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const mobileSheetRef = useRef<HTMLDivElement>(null);

  const clearQuickPeek = () => {
    if (quickPeekTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(quickPeekTimerRef.current);
      quickPeekTimerRef.current = null;
    }
    setQuickPeekPos(null);
  };

  useEffect(() => {
    return () => {
      if (quickPeekTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(quickPeekTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!quickPeekPos) return;
    const hideOnScroll = () => clearQuickPeek();
    window.addEventListener('scroll', hideOnScroll, { passive: true });
    return () => window.removeEventListener('scroll', hideOnScroll);
  }, [quickPeekPos]);

  const handleCardMouseEnter = () => {
    if (typeof window === 'undefined' || menuOpen) return;
    if (window.innerWidth < 1024) return;
    if (typeof window.matchMedia === 'function' && !window.matchMedia('(hover: hover)').matches) {
      return;
    }
    if (quickPeekTimerRef.current !== null) {
      window.clearTimeout(quickPeekTimerRef.current);
    }
    quickPeekTimerRef.current = window.setTimeout(() => {
      quickPeekTimerRef.current = null;
      const el = cardArticleRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const popoverW = 268;
      const popoverH = 176;
      const gutter = 12;
      const fitsRight = rect.right + gutter + popoverW <= window.innerWidth - 12;
      const left = fitsRight
        ? rect.right + gutter
        : Math.max(12, rect.left - gutter - popoverW);
      const top = Math.max(
        72,
        Math.min(rect.top + 8, window.innerHeight - popoverH - 16)
      );
      setQuickPeekPos({ top, left, side: fitsRight ? 'right' : 'left' });
    }, 350);
  };

  useEffect(() => {
    if (!menuOpen) return;
    let active = true;
    const syncOffline = () => {
      Promise.resolve(isAnimeOffline(anime.id))
        .then((saved) => {
          if (active) setOfflineSaved(Boolean(saved));
        })
        .catch(() => {});
    };
    syncOffline();
    const unsub = subscribeOfflineChanges(syncOffline);
    return () => {
      active = false;
      unsub();
    };
  }, [anime.id, menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        (!mobileSheetRef.current || !mobileSheetRef.current.contains(target))
      ) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const rawPosterSrc = (
    anime.cover_image ||
    anime.posterUrl ||
    anime.poster_url ||
    anime.poster ||
    anime.image ||
    ''
  ).trim();

  const hasValidPosterUrl = Boolean(rawPosterSrc && rawPosterSrc !== '/logo.png');
  const posterSrcWithRetry =
    hasValidPosterUrl && retryCount > 0
      ? `${rawPosterSrc}${rawPosterSrc.includes('?') ? '&' : '?'}retry=${retryCount}`
      : rawPosterSrc;
  const imageFailed = !hasValidPosterUrl || failedPosterSrc === posterSrcWithRetry;

  const handleRetryImage = (e: React.MouseEvent) => {
    e.stopPropagation();
    setFailedPosterSrc(null);
    setRetryCount((c) => c + 1);
  };

  // Never default to Crunchyroll when platform is missing; normalize legacy OTT names canonically
  const rawPlatforms = normalizeCanonicalOttList(anime);
  const priorityLower = priorityPlatform ? priorityPlatform.trim().toLowerCase() : '';
  const activePrioritySet = new Set(
    (priorityPlatforms || [])
      .map((p) => String(p || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const platforms =
    (priorityLower || activePrioritySet.size > 0) && rawPlatforms.length > 1
      ? [...rawPlatforms].sort((a, b) => {
          const aLower = a.trim().toLowerCase();
          const bLower = b.trim().toLowerCase();
          const aPrimary = priorityLower && aLower === priorityLower ? 0 : activePrioritySet.has(aLower) ? 1 : 2;
          const bPrimary = priorityLower && bLower === priorityLower ? 0 : activePrioritySet.has(bLower) ? 1 : 2;
          return aPrimary - bPrimary;
        })
      : rawPlatforms;
  const isPlatformVerified = platforms.length > 0;
  const isFreeEligible = isFreeLegalStreaming(anime);
  const primaryPlatformLabel = isPlatformVerified
    ? formatCompactCardPlatformLabel(platforms[0])
    : t('common:notVerified', 'Not verified');
  const extraPlatformCount = platforms.length > 1 ? platforms.length - 1 : 0;

  const orderedLanguages = extractOrderedLanguages(anime.languages);
  const shortLanguageCodes = extractShortLanguageCodes(anime.languages);
  const visibleLanguageCodes = shortLanguageCodes.slice(0, 3);
  const extraLangCount = shortLanguageCodes.length > 3 ? shortLanguageCodes.length - 3 : 0;
  const orderedLanguageText =
    visibleLanguageCodes.length > 0
      ? visibleLanguageCodes.join(' · ')
      : t('common:notVerified', 'Not verified');
  const fullLanguageTooltip =
    orderedLanguages.length > 0
      ? orderedLanguages.map((lang) => t(`common:languages.${lang.toLowerCase()}`, lang)).join(', ')
      : t('common:notVerified', 'Not verified');

  const numericRating = Number(anime.rating);
  const hasRating = Number.isFinite(numericRating) && numericRating > 0;
  const animeType = anime.type || 'TV Series';
  const isMovie = animeType.toLowerCase() === 'movie';
  const displayTypeLabel = isMovie ? 'Movie' : animeType;

  const airingPlatforms = getAiringPlatformEntries(anime);
  const animeRecord = anime as unknown as Record<string, unknown>;
  const effectiveAnimeStatus = getEffectiveStatus(animeRecord);
  const isMainStatusAiring = effectiveAnimeStatus === 'Airing';
  const isMainStatusUpcoming = effectiveAnimeStatus === 'Upcoming';
  const dubCompleteness = evaluateAnimeDubCompleteness(
    animeRecord,
    activeDubLanguage || 'All'
  );
  const upcomingStartDate = isMainStatusUpcoming
    ? extractEffectiveAiringStartDate(animeRecord)
    : null;
  const upcomingTagLabel =
    isMainStatusUpcoming && upcomingStartDate
      ? formatUpcomingStartBadge(upcomingStartDate)
      : '';
  const primaryAiringPlatform = !isMainStatusAiring && airingPlatforms.length > 0 ? airingPlatforms[0] : null;
  const primaryAiringLangs = primaryAiringPlatform
    ? filterIndianDubLanguages(primaryAiringPlatform.languages || []).slice(0, 2)
    : [];
  const platformAiringTagLabel = primaryAiringPlatform
    ? `Airing on ${primaryAiringPlatform.name}${
        primaryAiringLangs.length > 0 ? ` • ${primaryAiringLangs.join(', ')}` : ''
      }${airingPlatforms.length > 1 ? ` +${airingPlatforms.length - 1}` : ''}`
    : '';

  const handleShare = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuOpen(false);
    const shareUrl = `${window.location.origin}/anime/${anime.slug || anime.id}`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: `${anime.title} — AniDub India`,
          text: `Check verified Indian dub availability for ${anime.title} on AniDub India.`,
          url: shareUrl,
        });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        toast?.success('Link Copied', `Share link for ${anime.title} copied to clipboard.`);
      }
    } catch {
      // User cancelled native share
    }
  };

  const handleCompare = (e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuOpen(false);
    if (onCompare) {
      onCompare(anime);
      return;
    }
    const compareTrigger = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Compare Anime"]'
    );
    if (compareTrigger) {
      compareTrigger.click();
    } else {
      onSelect(anime);
    }
  };

  const handleToggleOffline = (e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuOpen(false);
    if (offlineSaved) {
      removeAnimeFromOffline(anime.id);
      setOfflineSaved(false);
      toast?.info('Removed Offline Copy', `${anime.title} removed from offline info cache.`);
    } else {
      saveAnimeForOffline(anime as any);
      setOfflineSaved(true);
      toast?.success('Saved Offline', `${anime.title} info saved for offline viewing.`);
    }
  };

  const handleReport = (e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuOpen(false);
    setShowReportModal(true);
  };

  // Mobile Bottom Sheet for Card Overflow Menu
  const mobileOverflowSheet =
    menuOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Actions for ${anime.title}`}
            data-testid="anime-card-overflow-sheet"
            className="sm:hidden fixed inset-0 z-[85] flex flex-col justify-end"
          >
            <div
              onClick={() => setMenuOpen(false)}
              className="fixed inset-0 bg-black/80 animate-backdrop-fade"
              aria-hidden="true"
            />
            <div
              ref={mobileSheetRef}
              className="relative z-10 w-full rounded-t-3xl bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] px-4 pt-2.5 pb-6 space-y-3 shadow-2xl animate-sheet-up"
              style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 1.25rem)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1.5 rounded-full bg-[var(--border-subtle)] mx-auto" />
              <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-[var(--border-subtle)]">
                <div className="min-w-0">
                  <h4 className="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                    {anime.title}
                  </h4>
                  <p className="text-xs text-[var(--text-secondary)] truncate">
                    {orderedLanguageText} · {primaryPlatformLabel}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  aria-label="Close actions menu"
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors duration-180 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={handleShare}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-left text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50 flex items-center gap-3 transition-colors duration-180 cursor-pointer"
                >
                  <Share2 className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                  <span>{t('explore:card.shareAnime', 'Share anime')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleCompare}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-left text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50 flex items-center gap-3 transition-colors duration-180 cursor-pointer"
                >
                  <ArrowLeftRight className="w-4 h-4 text-[var(--accent-hover)] shrink-0" />
                  <span>{t('explore:card.compareAnime', 'Compare anime')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleToggleOffline}
                  aria-label="Save Info Offline"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-left text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50 flex items-center gap-3 transition-colors duration-180 cursor-pointer"
                >
                  {offlineSaved ? (
                    <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0" />
                  ) : (
                    <DownloadCloud className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                  )}
                  <span>
                    {offlineSaved
                      ? t('explore:card.savedOffline', 'Saved offline')
                      : t('explore:card.saveOffline', 'Save information offline')}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleReport}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-[12px] bg-[#F87171]/10 border border-[#F87171]/35 text-left text-xs font-semibold text-[#F87171] hover:bg-[#F87171]/20 flex items-center gap-3 transition-colors duration-180 cursor-pointer"
                >
                  <Flag className="w-4 h-4 text-[#F87171] shrink-0" />
                  <span>{t('explore:card.reportIncorrect', 'Report incorrect information')}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <div className={`h-full ${!isPriorityCard ? 'catalog-card-contain' : ''}`}>
        <article
          ref={cardArticleRef}
          onMouseEnter={handleCardMouseEnter}
          onMouseLeave={clearQuickPeek}
          onClickCapture={clearQuickPeek}
          data-testid="anime-card"
          className="group relative h-full flex flex-col rounded-[var(--radius-card)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/60 sm:hover:scale-[1.02] transition-transform duration-150 active:scale-[0.97] overflow-hidden motion-reduce:transition-none motion-reduce:hover:scale-100 motion-reduce:active:scale-100"
        >
          {/* Cinematic Poster-First 2:3 Artwork Container — Static zero-cost background */}
          <div
            data-testid="anime-card-poster"
            className="relative aspect-[2/3] w-full bg-zinc-200/70 dark:bg-white/5 overflow-hidden shrink-0"
          >
            {imageFailed ? (
              <div
                data-testid="anime-card-poster-fallback"
                onClick={() => onSelect(anime)}
                className="absolute inset-0 bg-[var(--bg-elevated)] p-3 flex flex-col items-center justify-center text-center gap-2 cursor-pointer"
              >
                <div className="w-10 h-10 rounded-[var(--radius-control)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] flex items-center justify-center">
                  <ImageOff className="w-5 h-5" />
                </div>
                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                  {t('explore:card.posterUnavailable', 'Poster unavailable')}
                </span>
                {hasValidPosterUrl && (
                  <button
                    type="button"
                    onClick={handleRetryImage}
                    className="min-h-[36px] px-3 py-1 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-[11px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors duration-180 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3 text-[var(--accent-primary)]" />
                    <span>{t('explore:card.retryImage', 'Retry image')}</span>
                  </button>
                )}
              </div>
            ) : (
              <div
                onClick={() => onSelect(anime)}
                className="w-full h-full cursor-pointer"
              >
                <Image
                  src={posterSrcWithRetry}
                  fallbackSrc=""
                  alt={`${anime.title} official Indian dubbed anime poster`}
                  width={300}
                  height={450}
                  priority={isPriorityCard}
                  loading={isPriorityCard ? "eager" : "lazy"}
                  decoding="async"
                  fetchPriority={isPriorityCard ? "high" : "auto"}
                  onError={() => setFailedPosterSrc(posterSrcWithRetry)}
                  sizes="(max-width: 640px) 48vw, (max-width: 1024px) 24vw, 220px"
                  className="w-full h-full object-cover transition-transform duration-180 motion-reduce:transition-none"
                />
              </div>
            )}

            {/* At most ONE subtle top-left rating pill (dark scrim stays crisp on poster art in light & dark themes) */}
            {hasRating && (
              <div className="absolute top-2 left-2 pointer-events-none">
                <span
                  data-testid="anime-card-rating"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[8px] bg-[#0B0A10]/85 border border-white/15 text-[12px] font-bold text-[#F9C876] tabular-nums"
                >
                  <Star className="w-3 h-3 fill-[#F9C876] text-[#F9C876]" />
                  {numericRating.toFixed(1)}
                </span>
              </div>
            )}

            {/* Clear Partial Dub indicator on poster so users avoid mid-series sub-only drops */}
            {dubCompleteness.isPartial && (
              <div className="absolute bottom-2 left-2 pointer-events-none">
                <span
                  data-testid="anime-card-partial-dub-badge"
                  title="Only some seasons/episodes are dubbed in the selected language"
                  className="inline-flex items-center px-1.5 py-0.5 rounded-[6px] bg-amber-500/90 text-[#0B0A10] text-[9px] font-black uppercase tracking-wider leading-none shadow-sm"
                >
                  Partial Dub
                </span>
              </div>
            )}

            {/* Top-Right: Single Primary Bookmark/Save Button (44x44px touch target) */}
            {onToggleBookmark && (
              <div className="absolute top-1 right-1 z-10">
                <button
                  type="button"
                  data-testid="anime-card-bookmark"
                  onClick={(e) => {
                    e.stopPropagation();
                    setBookmarkPopped(false);
                    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
                      window.requestAnimationFrame(() => setBookmarkPopped(true));
                    } else {
                      setBookmarkPopped(true);
                    }
                    onToggleBookmark(anime.id);
                  }}
                  onAnimationEnd={() => setBookmarkPopped(false)}
                  aria-label={
                    isBookmarked
                      ? `Remove ${anime.title} from Library`
                      : `Save ${anime.title} to Library`
                  }
                  aria-pressed={isBookmarked}
                  className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer transition-transform duration-150 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/70 rounded-[var(--radius-control)]"
                >
                  <span
                    className={`w-9 h-9 rounded-[10px] border flex items-center justify-center transition-all duration-180 motion-reduce:transition-none ${
                      bookmarkPopped ? 'animate-micro-pop' : ''
                    } ${
                      isBookmarked
                        ? 'bg-[#5B21B6] border-[#A78BFA]/80 text-white shadow-sm'
                        : 'bg-[#0B0A10]/80 border-white/15 text-white hover:bg-[#0B0A10]/95 hover:border-[var(--accent-primary)]/70'
                    }`}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      aria-hidden="true"
                      className="w-4 h-4 transition-all duration-180 motion-reduce:transition-none"
                    >
                      <path
                        d="M6 4.75C6 3.7835 6.7835 3 7.75 3H16.25C17.2165 3 18 3.7835 18 4.75V20.25L12 16.5L6 20.25V4.75Z"
                        fill={isBookmarked ? '#FFFFFF' : 'none'}
                        fillOpacity={isBookmarked ? 0.95 : 0}
                        stroke={isBookmarked ? '#FFFFFF' : 'currentColor'}
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Clean, Honest 3-Line Metadata Footer (Title · Short Lang Codes · Active-OTT-First Platform) */}
          <div className="p-3 flex flex-col flex-1 justify-between gap-1.5 bg-[var(--bg-surface)]">
            {/* Primary Card Selection Trigger (Non-nested button for keyboard & screen-reader accessibility) */}
            <button
              type="button"
              data-testid="anime-card-select"
              onClick={() => onSelect(anime)}
              title={
                platformAiringTagLabel
                  ? `${anime.title} — ${platformAiringTagLabel}`
                  : upcomingTagLabel
                    ? `${anime.title} — ${upcomingTagLabel}`
                    : anime.title
              }
              aria-label={`Open details for ${anime.title}`}
              className="w-full text-left space-y-1.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/70 rounded-[8px]"
            >
              {/* Line 1: 2-line Title with hover tooltip */}
              <h3
                data-testid="anime-card-title"
                title={anime.title}
                className="text-[14px] font-semibold text-[var(--text-primary)] leading-[20px] line-clamp-2 min-h-[40px] group-hover:text-[var(--accent-hover)] transition-colors duration-180 motion-reduce:transition-none"
              >
                {anime.title}
              </h3>

              {/* Line 2: Compact 2-letter language codes (HI · TA · TE +2) */}
              <div
                data-testid="anime-card-languages"
                title={fullLanguageTooltip}
                className="flex items-center gap-1 min-h-[20px]"
              >
                <span className="inline-flex items-center text-[11px] font-semibold tracking-wide text-[var(--text-secondary)] whitespace-nowrap truncate max-w-full">
                  {orderedLanguageText}
                  {extraLangCount > 0 ? ` +${extraLangCount}` : ''}
                </span>
              </div>
            </button>

            {/* Line 3: Active-OTT-First Platform Footer (zero mid-word truncation) + 44x44px Overflow Menu */}
            <div className="pt-1.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-1.5 text-[12px] min-h-[36px]">
              <button
                type="button"
                onClick={() => onSelect(anime)}
                tabIndex={-1}
                aria-hidden="true"
                title={
                  isPlatformVerified
                    ? `${platforms.join(', ')}${isMovie ? ` · ${displayTypeLabel}` : ''}`
                    : primaryPlatformLabel
                }
                className="min-w-0 flex-1 flex items-center gap-1.5 text-left cursor-pointer"
              >
                <span
                  data-testid="anime-card-platform"
                  className={`text-[11px] sm:text-[12px] font-medium leading-tight whitespace-nowrap truncate min-w-0 ${
                    !isPlatformVerified
                      ? 'text-[var(--text-secondary)]/75 italic'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {primaryPlatformLabel}
                  {extraPlatformCount > 0 ? ` +${extraPlatformCount}` : ''}
                </span>
                {isFreeEligible && (
                  <span
                    data-testid="anime-card-free-badge"
                    title="Available free on an official Indian platform"
                    className="inline-flex items-center px-1.5 py-0.5 rounded-[5px] bg-emerald-500/12 border border-emerald-500/35 text-[9.5px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 leading-none shrink-0"
                  >
                    FREE
                  </span>
                )}
              </button>

              {/* 44x44px Overflow (...) Menu Button in Card Footer */}
              <div className="relative shrink-0 -mr-1.5 -my-1.5" ref={menuRef}>
                <button
                  type="button"
                  data-testid="anime-card-overflow-trigger"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuOpen((prev) => !prev);
                  }}
                  aria-label={`More actions for ${anime.title}`}
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] flex items-center justify-center transition-colors duration-180 motion-reduce:transition-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]/70"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>

                {/* Desktop Anchored Context Menu */}
                {menuOpen && (
                  <div
                    role="menu"
                    data-testid="anime-card-overflow-menu"
                    onClick={(e) => e.stopPropagation()}
                    className="hidden sm:block absolute right-0 bottom-full mb-1.5 w-56 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-2xl p-1.5 z-30 space-y-0.5"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleShare}
                      className="w-full min-h-[44px] px-3 py-2 rounded-[10px] text-left text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface)] flex items-center gap-2.5 transition-colors duration-180 cursor-pointer"
                    >
                      <Share2 className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                      <span>{t('explore:card.shareAnime', 'Share anime')}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleCompare}
                      className="w-full min-h-[44px] px-3 py-2 rounded-[10px] text-left text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface)] flex items-center gap-2.5 transition-colors duration-180 cursor-pointer"
                    >
                      <ArrowLeftRight className="w-4 h-4 text-[var(--accent-hover)] shrink-0" />
                      <span>{t('explore:card.compareAnime', 'Compare anime')}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      aria-label="Save Info Offline"
                      onClick={handleToggleOffline}
                      className="w-full min-h-[44px] px-3 py-2 rounded-[10px] text-left text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface)] flex items-center gap-2.5 transition-colors duration-180 cursor-pointer"
                    >
                      {offlineSaved ? (
                        <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0" />
                      ) : (
                        <DownloadCloud className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                      )}
                      <span>
                        {offlineSaved
                          ? t('explore:card.savedOffline', 'Saved offline')
                          : t('explore:card.saveOffline', 'Save information offline')}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleReport}
                      className="w-full min-h-[44px] px-3 py-2 rounded-[10px] text-left text-xs font-semibold text-[#F87171] hover:bg-[#F87171]/15 flex items-center gap-2.5 transition-colors duration-180 cursor-pointer"
                    >
                      <Flag className="w-4 h-4 text-[#F87171] shrink-0" />
                      <span>{t('explore:card.reportIncorrect', 'Report incorrect information')}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </article>
      </div>

      {mobileOverflowSheet}

      {quickPeekPos &&
        typeof document !== 'undefined' &&
        (() => {
          const peek = buildCardQuickPeekData(anime as unknown as Record<string, unknown>);
          return createPortal(
            <div
              role="tooltip"
              data-testid="anime-card-quick-peek"
              data-side={quickPeekPos.side}
              style={{ top: quickPeekPos.top, left: quickPeekPos.left, width: 268 }}
              className="hidden lg:block fixed z-[85] pointer-events-none rounded-2xl bg-[var(--bg-surface)]/95 backdrop-blur-md border border-[var(--border-subtle)] shadow-2xl p-3.5 space-y-2.5 animate-in fade-in duration-150"
            >
              <div className="space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-[13px] font-bold text-[var(--text-primary)] leading-snug line-clamp-2">
                    {peek.title}
                  </h4>
                  {peek.ratingLabel && (
                    <span className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[10.5px] font-bold text-amber-600 dark:text-amber-300 tabular-nums">
                      <Star className="w-2.5 h-2.5 fill-current" />
                      {peek.ratingLabel}
                    </span>
                  )}
                </div>
                {(peek.yearLabel || peek.episodesLabel) && (
                  <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                    {[peek.yearLabel, peek.episodesLabel].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>

              {peek.coverageLine && (
                <div className="space-y-1">
                  <div className="text-[9.5px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                    Dub Coverage
                  </div>
                  <p
                    data-testid="quick-peek-coverage"
                    className="text-[11.5px] font-bold text-[var(--text-primary)] leading-snug"
                  >
                    {peek.coverageLine}
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {peek.dubCutBadge && (
                  <span
                    data-testid="quick-peek-cut-badge"
                    className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                      peek.dubCutBadge.kind === 'uncut-ott'
                        ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/35'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35'
                    }`}
                  >
                    {peek.dubCutBadge.label}
                  </span>
                )}
                {peek.platforms.slice(0, 4).map((plat) => (
                  <span
                    key={plat.name}
                    className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                      plat.isFree
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                    }`}
                  >
                    {formatCompactCardPlatformLabel(plat.name)}
                    {plat.isFree ? ' · Free' : ''}
                  </span>
                ))}
              </div>
            </div>,
            document.body
          );
        })()}

      {showReportModal && (
        <ReportModal
          isOpen={showReportModal}
          onClose={() => setShowReportModal(false)}
          anime={anime}
          animeId={anime.id}
          animeTitle={anime.title}
          currentLanguages={orderedLanguageText}
          currentPlatforms={platforms.length > 0 ? platforms.join(', ') : primaryPlatformLabel}
        />
      )}
    </>
  );
};

export const AnimeCard = React.memo(AnimeCardComponent);
