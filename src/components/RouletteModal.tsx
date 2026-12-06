import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { X, Sparkles, Dices, Star, Play, RefreshCw, Tv, Film } from 'lucide-react';
import { OptimizedImage } from './OptimizedImage';
import { PlatformIcon } from './PlatformIcons';
import { proxyUrl } from '../utils/imgbb';
import {
  pickSmartRandomAnime,
  recordRandomPick,
  parseAnimeIndianLanguages,
  parseAnimePlatformsList,
  type ExploreActiveFilters,
  type SmartPickResult,
} from '../utils/tasteEngine';
import type { SearchableAnimeRecord } from '../utils/smartSearch';

export interface RouletteModalProps {
  animeList: any[];
  isCatalogLoading?: boolean;
  activeExploreFilters?: ExploreActiveFilters;
  watchlist?: number[];
  mySubscriptions?: string[];
  mySubscriptionsEnabled?: boolean;
  onClose: () => void;
  onSelectAnime: (anime: any) => void;
}

export const RouletteModal: React.FC<RouletteModalProps> = ({
  animeList = [],
  isCatalogLoading = false,
  activeExploreFilters,
  watchlist = [],
  mySubscriptions = [],
  mySubscriptionsEnabled = false,
  onClose,
  onSelectAnime,
}) => {
  const [pickMode, setPickMode] = useState<'for_you' | 'pure_random'>('for_you');
  const [pickResult, setPickResult] = useState<SmartPickResult | null>(null);
  const [isRolling, setIsRolling] = useState<boolean>(false);
  const hasPickedInitialRef = useRef<boolean>(false);
  const lastCatalogSizeRef = useRef<number>(0);

  const mergedFilters = useMemo<ExploreActiveFilters>(
    () => ({
      ...(activeExploreFilters || {}),
      mySubscriptions:
        activeExploreFilters?.mySubscriptions && activeExploreFilters.mySubscriptions.length > 0
          ? activeExploreFilters.mySubscriptions
          : mySubscriptions,
      mySubscriptionsEnabled:
        activeExploreFilters?.mySubscriptionsEnabled !== undefined
          ? activeExploreFilters.mySubscriptionsEnabled
          : mySubscriptionsEnabled,
    }),
    [activeExploreFilters, mySubscriptions, mySubscriptionsEnabled]
  );

  const rollNextPick = useCallback(
    (modeOverride?: 'for_you' | 'pure_random') => {
      const targetMode = modeOverride || pickMode;
      if (!Array.isArray(animeList) || animeList.length === 0) {
        setPickResult(null);
        return;
      }
      setIsRolling(true);
      const result = pickSmartRandomAnime({
        catalog: animeList as SearchableAnimeRecord[],
        activeFilters: mergedFilters,
        watchlistIds: watchlist,
        mySubscriptions,
        mode: targetMode,
      });
      if (result.anime?.id) {
        recordRandomPick(result.anime.id);
      }
      setPickResult(result);
      window.setTimeout(() => setIsRolling(false), 150);
    },
    [animeList, mergedFilters, watchlist, mySubscriptions, pickMode]
  );

  // Roll automatically when modal opens or once full catalog finishes hydrating from initial 12-item fallback
  useEffect(() => {
    const currentSize = Array.isArray(animeList) ? animeList.length : 0;
    if (currentSize === 0) return;

    const upgradedFromSmallBatch =
      lastCatalogSizeRef.current > 0 &&
      lastCatalogSizeRef.current <= 24 &&
      currentSize > 30 &&
      !hasPickedInitialRef.current;

    if (!hasPickedInitialRef.current || upgradedFromSmallBatch) {
      hasPickedInitialRef.current = true;
      lastCatalogSizeRef.current = currentSize;
      rollNextPick(pickMode);
    } else if (lastCatalogSizeRef.current === 0) {
      lastCatalogSizeRef.current = currentSize;
    }
  }, [animeList.length]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const previousOverflow = typeof document !== 'undefined' ? document.body.style.overflow : '';
    if (typeof document !== 'undefined') {
      document.body.style.overflow = 'hidden';
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (typeof document !== 'undefined') {
        document.body.style.overflow = previousOverflow;
      }
    };
  }, [onClose]);

  const handleModeSwitch = (nextMode: 'for_you' | 'pure_random') => {
    if (nextMode === pickMode) return;
    setPickMode(nextMode);
    rollNextPick(nextMode);
  };

  const pickedAnime = pickResult?.anime || null;
  const posterUrl = pickedAnime
    ? proxyUrl(String(pickedAnime.cover_image || pickedAnime.cover_url || ''))
    : '';
  const ratingNum = pickedAnime ? Number(pickedAnime.rating) : 0;
  const episodesNum = pickedAnime ? Number(pickedAnime.episodes_count) : 0;
  const contentType = pickedAnime ? String(pickedAnime.type || 'TV Series') : 'TV Series';
  const isMovie = contentType.toLowerCase().includes('movie');
  const indianDubs = useMemo(
    () => (pickedAnime ? parseAnimeIndianLanguages(pickedAnime) : []),
    [pickedAnime]
  );
  const primaryPlatform = useMemo(
    () => (pickedAnime ? parseAnimePlatformsList(pickedAnime)[0] || '' : ''),
    [pickedAnime]
  );

  const matchBadgeText = useMemo(() => {
    if (!pickResult) return '';
    if (pickResult.mode === 'pure_random') {
      return pickResult.matchReason;
    }
    return `✦ Picked for you · ${pickResult.matchReason}`;
  }, [pickResult]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Smart Anime Picker"
      data-testid="smart-pick-modal"
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150"
    >
      {/* Backdrop click dismiss */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0"
      />

      <div className="relative z-10 w-full max-w-md bg-[var(--bg-surface)] border-t sm:border border-[var(--border-subtle)] rounded-t-2xl sm:rounded-2xl p-4 sm:p-5 text-[var(--text-primary)] shadow-2xl space-y-3.5 box-border overflow-hidden">
        {/* Mobile Drag Handle */}
        <div className="sm:hidden flex justify-center -mt-1 pb-0.5">
          <div className="w-10 h-1 rounded-full bg-[var(--border-subtle)]" />
        </div>

        {/* Header Row: Title + Compact For You / Pure Random Toggle + Close */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 flex items-center justify-center shrink-0">
              {pickMode === 'for_you' ? (
                <Sparkles className="w-4 h-4 text-[var(--accent-primary)]" />
              ) : (
                <Dices className="w-4 h-4 text-[var(--accent-primary)]" />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] tracking-tight truncate">
                Smart Pick
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Compact Mode Toggle: For You vs Pure Random */}
            <div
              role="group"
              aria-label="Recommendation mode"
              data-testid="smart-pick-mode-toggle"
              className="inline-flex items-center p-0.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]"
            >
              <button
                type="button"
                data-testid="smart-pick-mode-for-you"
                aria-pressed={pickMode === 'for_you'}
                onClick={() => handleModeSwitch('for_you')}
                className={`min-h-[34px] px-2.5 rounded-[10px] text-[11px] font-bold transition-colors cursor-pointer ${
                  pickMode === 'for_you'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                For You
              </button>
              <button
                type="button"
                data-testid="smart-pick-mode-pure-random"
                aria-pressed={pickMode === 'pure_random'}
                onClick={() => handleModeSwitch('pure_random')}
                className={`min-h-[34px] px-2.5 rounded-[10px] text-[11px] font-bold transition-colors cursor-pointer ${
                  pickMode === 'pure_random'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Pure Random
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Smart Pick modal"
              data-testid="smart-pick-close-btn"
              className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Highlighted Match Reason Pill */}
        {matchBadgeText && (
          <div className="flex items-center">
            <span
              data-testid="smart-pick-reason-pill"
              className={`inline-flex items-center gap-1.5 max-w-full px-3 py-1 rounded-lg text-[11px] font-bold border truncate ${
                pickResult?.isWildcard
                  ? 'bg-amber-500/12 border-amber-500/35 text-amber-300'
                  : pickMode === 'for_you'
                    ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)]/35 text-[var(--accent-hover)]'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
              }`}
            >
              <span className="truncate">{matchBadgeText}</span>
            </span>
          </div>
        )}

        {/* Compact Dark-Mode Preview Card */}
        {isCatalogLoading && !pickedAnime ? (
          <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-secondary)]">
            Finding a great match from the catalog…
          </div>
        ) : pickedAnime ? (
          <div
            data-testid="smart-pick-preview-card"
            className={`rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 sm:p-3.5 flex items-start gap-3 transition-opacity duration-150 ${
              isRolling ? 'opacity-60' : 'opacity-100'
            }`}
          >
            <div className="w-24 aspect-[2/3] rounded-lg overflow-hidden bg-[var(--bg-surface)] border border-[var(--border-subtle)] shrink-0">
              <OptimizedImage
                src={posterUrl}
                alt={String(pickedAnime.title || 'Anime poster')}
                width={192}
                height={288}
                loading="lazy"
                className="w-full h-full object-cover"
                aspectRatio="portrait"
              />
            </div>

            <div className="flex-1 min-w-0 space-y-2">
              {/* Rating + Type / Episodes Row */}
              <div className="flex flex-wrap items-center gap-1.5">
                {Number.isFinite(ratingNum) && ratingNum > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-[var(--bg-surface)] text-[#F9C876] border border-[var(--border-subtle)] text-[11px] font-bold tabular-nums inline-flex items-center gap-1">
                    <Star className="w-3 h-3 fill-current" />
                    {ratingNum.toFixed(1)}
                  </span>
                )}

                <span className="px-2 py-0.5 rounded-md bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)] text-[11px] font-medium inline-flex items-center gap-1">
                  {isMovie ? (
                    <Film className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
                  ) : (
                    <Tv className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
                  )}
                  <span>
                    {isMovie
                      ? 'Movie'
                      : episodesNum > 0
                        ? `${contentType} · ${episodesNum} eps`
                        : contentType}
                  </span>
                </span>
              </div>

              {/* Title */}
              <h3
                data-testid="smart-pick-title"
                className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] leading-snug line-clamp-2"
              >
                {pickedAnime.title}
              </h3>

              {/* Indian Dub Language Pills */}
              {indianDubs.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {indianDubs.slice(0, 5).map((lang) => (
                    <span
                      key={`smart_pick_lang_${lang}`}
                      className="px-2 py-0.5 rounded-md bg-[var(--accent-primary)]/15 text-[var(--accent-hover)] border border-[var(--accent-primary)]/30 text-[10px] font-bold"
                    >
                      {lang}
                    </span>
                  ))}
                </div>
              )}

              {/* Primary OTT Platform */}
              <div className="text-xs text-[var(--text-secondary)] pt-0.5 truncate">
                {primaryPlatform ? (
                  <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)] font-semibold">
                    <PlatformIcon platform={primaryPlatform} className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                    <span className="truncate">{primaryPlatform}</span>
                  </span>
                ) : (
                  <span>Indian dub details inside</span>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-secondary)]">
            No dubbed anime available to pick right now.
          </div>
        )}

        {/* Clear Two-Button Action Row: View Anime & Try Another */}
        <div className="grid grid-cols-2 gap-2.5 pt-0.5">
          <button
            type="button"
            data-testid="smart-pick-try-another-btn"
            aria-label="Roll Random Anime"
            onClick={() => rollNextPick()}
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)] font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 text-[var(--accent-primary)] shrink-0 ${isRolling ? 'animate-spin' : ''}`} />
            <span>Try Another</span>
          </button>

          <button
            type="button"
            data-testid="smart-pick-view-anime-btn"
            disabled={!pickedAnime}
            onClick={() => {
              if (!pickedAnime) return;
              onSelectAnime(pickedAnime);
              onClose();
            }}
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-[var(--accent-on-primary)] font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current shrink-0" />
            <span>View Anime</span>
          </button>
        </div>
      </div>
    </div>
  );
};
