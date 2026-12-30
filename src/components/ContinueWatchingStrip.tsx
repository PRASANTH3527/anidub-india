import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Play, Plus, RotateCcw, Lock, Sparkles, ChevronRight, CheckCircle2, X } from 'lucide-react';
import { cloudflareApi } from '../services/cloudflareApi';
import { ACCOUNT_CHANGED_EVENT } from '../utils/accountIsolation';
import {
  readGuestPersonalAnime,
  writeGuestPersonalAnime,
  type PersonalAnimeItem,
} from '../utils/personalAnimeTracker';
import { saveAnimeWatchProgress } from '../utils/watchProgress';
import { readLocalProgressSnapshot } from '../utils/progressBackup';
import { setCloudSyncStatus } from '../utils/watchProgressSync';
import {
  CONTINUE_WATCHING_MAX_ITEMS,
  CONTINUE_WATCHING_SYNC_EVENT,
  buildContinueWatchingList,
  buildPersonalIncrementSnapshot,
  dismissAnimeFromContinueWatching,
  incrementCatalogAnimeProgressLocally,
  revertCatalogAnimeProgressLocally,
  type CatalogIncrementSnapshot,
  type ContinueWatchingItem,
  type PersonalIncrementSnapshot,
} from '../utils/continueWatching';

export interface ContinueWatchingStripProps {
  catalogAnimePool: any[];
  watchlistIds: Array<number | string>;
  isAuthenticated?: boolean;
  userId?: string | null;
  onSelectCatalogAnime: (anime: any) => void;
  onOpenLibrary: (section?: 'watchlist' | 'personal') => void;
  onShowToast?: (message: string, type?: 'success' | 'info' | 'error') => void;
}

interface ActiveUndoBanner {
  id: string;
  source: 'catalog' | 'personal';
  title: string;
  toastText: string;
  isCompletedCelebration: boolean;
  catalogSnapshot?: CatalogIncrementSnapshot;
  personalSnapshot?: PersonalIncrementSnapshot;
}

/**
 * Compact 2:3 poster thumbnail with stylized initials fallback when a Personal Tracker item
 * has no poster URL or fails to load.
 */
const ContinueWatchingPoster: React.FC<{
  src?: string;
  title: string;
  mediaType: string;
}> = ({ src, title, mediaType }) => {
  const [hasError, setHasError] = useState(false);

  const initials = useMemo(() => {
    return (
      (title || 'Anime')
        .replace(/[^a-zA-Z0-9]/g, ' ')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0])
        .join('')
        .toUpperCase() || 'AN'
    );
  }, [title]);

  if (!src || hasError) {
    return (
      <div
        data-testid="continue-watching-poster-fallback"
        className="w-full h-full flex flex-col items-center justify-between p-1.5 bg-gradient-to-br from-indigo-950 via-purple-950 to-slate-900 border border-[var(--accent-primary)]/30 text-white select-none"
      >
        <span className="px-1 py-0.2 rounded bg-[var(--accent-primary)]/30 text-[8px] font-extrabold uppercase tracking-wider text-purple-200 self-start">
          {mediaType === 'Movie'
            ? 'Movie'
            : mediaType === 'OVA'
              ? 'OVA'
              : mediaType === 'Special'
                ? 'SP'
                : 'TV'}
        </span>
        <span className="text-sm font-black tracking-tight text-purple-100 my-auto">
          {initials}
        </span>
        <span className="text-[7px] font-bold text-purple-300/80 uppercase tracking-widest">
          AniDub
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={title}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className="w-full h-full object-cover"
    />
  );
};

export const ContinueWatchingStrip: React.FC<ContinueWatchingStripProps> = ({
  catalogAnimePool,
  watchlistIds,
  isAuthenticated = false,
  userId = null,
  onSelectCatalogAnime,
  onOpenLibrary,
  onShowToast,
}) => {
  const [personalItems, setPersonalItems] = useState<PersonalAnimeItem[]>(() =>
    readGuestPersonalAnime()
  );
  const [storageTick, setStorageTick] = useState(0);
  const [poppedKey, setPoppedKey] = useState<string | null>(null);
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [undoBanner, setUndoBanner] = useState<ActiveUndoBanner | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  const clearUndoTimer = useCallback(() => {
    if (undoTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
  }, []);

  const scheduleUndoDismiss = useCallback(() => {
    clearUndoTimer();
    if (typeof window !== 'undefined') {
      undoTimerRef.current = window.setTimeout(() => {
        setUndoBanner(null);
      }, 6500);
    }
  }, [clearUndoTimer]);

  useEffect(() => {
    return () => clearUndoTimer();
  }, [clearUndoTimer]);

  // Load strictly private Personal Anime Tracker entries (D1 when authenticated, localStorage for guests)
  const refreshPersonalTracker = useCallback(async () => {
    if (!isAuthenticated) {
      setPersonalItems(readGuestPersonalAnime());
      return;
    }
    try {
      const serverItems = await cloudflareApi.getPersonalAnimeList();
      setPersonalItems(serverItems);
    } catch {
      setPersonalItems(readGuestPersonalAnime());
    }
  }, [isAuthenticated]);

  // Hydrate D1 catalog watch progress for signed-in users so cross-device progress shows up
  useEffect(() => {
    void refreshPersonalTracker();
    if (!isAuthenticated) return;

    let cancelled = false;
    cloudflareApi
      .getAllWatchProgress()
      .then((rows) => {
        if (cancelled || !Array.isArray(rows) || rows.length === 0) return;
        for (const r of rows) {
          saveAnimeWatchProgress(
            r.animeId,
            {
              season: r.season,
              episode: r.episode,
              totalEpisodes: r.totalEpisodes,
              completed: r.completed,
              updatedAt: r.updatedAt,
            },
            undefined,
            userId
          );
        }
        setStorageTick((t) => t + 1);
      })
      .catch(() => {
        // Ignore offline errors
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, userId, refreshPersonalTracker]);

  // Listen for cross-tab storage changes, account transitions, and local progress updates
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleSync = () => {
      setStorageTick((t) => t + 1);
      if (!isAuthenticated) {
        setPersonalItems(readGuestPersonalAnime());
      }
    };
    window.addEventListener('storage', handleSync);
    window.addEventListener(ACCOUNT_CHANGED_EVENT, handleSync);
    window.addEventListener(CONTINUE_WATCHING_SYNC_EVENT, handleSync);
    return () => {
      window.removeEventListener('storage', handleSync);
      window.removeEventListener(ACCOUNT_CHANGED_EVENT, handleSync);
      window.removeEventListener(CONTINUE_WATCHING_SYNC_EVENT, handleSync);
    };
  }, [isAuthenticated]);

  const items = useMemo(
    () =>
      buildContinueWatchingList({
        catalogAnimePool,
        watchlistIds,
        personalItems,
        userId,
        maxItems: CONTINUE_WATCHING_MAX_ITEMS,
      }),
    [catalogAnimePool, watchlistIds, personalItems, userId, storageTick]
  );

  const triggerPop = useCallback((key: string) => {
    setPoppedKey(key);
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        setPoppedKey((curr) => (curr === key ? null : curr));
      }, 280);
    }
  }, []);

  const handleIncrementEpisode = useCallback(
    async (item: ContinueWatchingItem, e: React.MouseEvent) => {
      e.stopPropagation();
      if (syncingKey === item.key) return;

      triggerPop(item.key);

      if (item.source === 'catalog' && item.catalogAnime) {
        const snapshot = incrementCatalogAnimeProgressLocally({
          anime: item.catalogAnime,
          userId,
        });
        if (!snapshot) return;

        setStorageTick((t) => t + 1);

        const toastMsg = snapshot.completedNow
          ? `Completed ${item.title}!`
          : `Marked Ep ${snapshot.nextEpisodeLabelNumber} watched`;

        setUndoBanner({
          id: item.key,
          source: 'catalog',
          title: item.title,
          toastText: toastMsg,
          isCompletedCelebration: snapshot.completedNow,
          catalogSnapshot: snapshot,
        });
        scheduleUndoDismiss();

        if (!isAuthenticated) return;

        setSyncingKey(item.key);
        try {
          const res = await cloudflareApi.saveWatchProgressDetailed({
            animeId: snapshot.animeId,
            season: item.activeSeasonNumber || 1,
            episode: snapshot.nextWatchedTotal,
            totalEpisodes: item.totalEpisodes > 0 ? item.totalEpisodes : null,
            completed: snapshot.completedNow,
            status: snapshot.completedNow ? 'Completed' : 'Watching',
          });
          if (!res.ok) {
            setCloudSyncStatus({
              state: 'error',
              httpStatus: res.status,
              errorMessage: res.error || 'Failed to sync episode progress',
            });
            revertCatalogAnimeProgressLocally(snapshot, undefined, userId);
            setStorageTick((t) => t + 1);
            setUndoBanner(null);
            onShowToast?.(
              `Sync failed (${res.status ? `HTTP ${res.status}: ` : ''}${res.error || 'Save failed'}). Reverted.`,
              'error'
            );
            return;
          }
          const count = Object.keys(readLocalProgressSnapshot(userId || null)).length;
          setCloudSyncStatus({
            state: 'synced',
            syncedCount: count,
            httpStatus: 200,
            errorMessage: null,
            lastSyncedAt: new Date().toISOString(),
          });
        } catch (err: any) {
          const msg = String(err?.message || 'Network error');
          setCloudSyncStatus({ state: 'error', httpStatus: null, errorMessage: msg });
          revertCatalogAnimeProgressLocally(snapshot, undefined, userId);
          setStorageTick((t) => t + 1);
          setUndoBanner(null);
          onShowToast?.(`Could not save progress for ${item.title}: ${msg}. Reverted.`, 'error');
        } finally {
          setSyncingKey((curr) => (curr === item.key ? null : curr));
        }
        return;
      }

      if (item.source === 'personal' && item.personalItem) {
        const snapshot = buildPersonalIncrementSnapshot(item.personalItem);
        if (!snapshot) return;

        // Optimistic update in memory (and localStorage for guests)
        setPersonalItems((prev) => {
          const nextList = prev.map((entry) =>
            String(entry.id) === String(snapshot.itemId) ? snapshot.nextItem : entry
          );
          if (!isAuthenticated || String(snapshot.itemId).startsWith('local-')) {
            writeGuestPersonalAnime(nextList);
          }
          return nextList;
        });

        const toastMsg = snapshot.completedNow
          ? `Completed ${item.title}!`
          : `Marked Ep ${snapshot.nextEpisodeLabelNumber} watched`;

        setUndoBanner({
          id: item.key,
          source: 'personal',
          title: item.title,
          toastText: toastMsg,
          isCompletedCelebration: snapshot.completedNow,
          personalSnapshot: snapshot,
        });
        scheduleUndoDismiss();

        if (!isAuthenticated || String(snapshot.itemId).startsWith('local-')) {
          return;
        }

        setSyncingKey(item.key);
        try {
          const updated = await cloudflareApi.updatePersonalAnime(snapshot.itemId, {
            status: snapshot.nextItem.status,
            total_episodes: snapshot.nextItem.total_episodes,
            watched_episodes: snapshot.nextItem.watched_episodes,
            seasons: snapshot.nextItem.seasons,
          });
          setPersonalItems((prev) =>
            prev.map((entry) => (String(entry.id) === String(updated.id) ? updated : entry))
          );
        } catch {
          // Revert optimistic state on API error
          setPersonalItems((prev) =>
            prev.map((entry) =>
              String(entry.id) === String(snapshot.itemId) ? snapshot.previousItem : entry
            )
          );
          setUndoBanner(null);
          onShowToast?.(`Could not save progress for ${item.title}. Reverted.`, 'error');
        } finally {
          setSyncingKey((curr) => (curr === item.key ? null : curr));
        }
      }
    },
    [syncingKey, triggerPop, userId, isAuthenticated, scheduleUndoDismiss, onShowToast]
  );

  const handleUndo = useCallback(async () => {
    if (!undoBanner) return;
    clearUndoTimer();
    const banner = undoBanner;
    setUndoBanner(null);

    if (banner.source === 'catalog' && banner.catalogSnapshot) {
      const snap = banner.catalogSnapshot;
      revertCatalogAnimeProgressLocally(snap, undefined, userId);
      setStorageTick((t) => t + 1);
      onShowToast?.(`Reverted ${banner.title} to Ep ${snap.previousWatchedTotal}`, 'info');

      if (isAuthenticated) {
        try {
          const res = await cloudflareApi.saveWatchProgressDetailed({
            animeId: snap.animeId,
            season: 1,
            episode: snap.previousWatchedTotal,
            completed: snap.previousStatus === 'Completed',
            status: snap.previousStatus,
          });
          if (!res.ok) {
            setCloudSyncStatus({
              state: 'error',
              httpStatus: res.status,
              errorMessage: res.error || 'Failed to revert progress',
            });
            onShowToast?.(
              `Sync failed (${res.status ? `HTTP ${res.status}: ` : ''}${res.error || 'Revert failed'})`,
              'error'
            );
          } else {
            const count = Object.keys(readLocalProgressSnapshot(userId || null)).length;
            setCloudSyncStatus({
              state: 'synced',
              syncedCount: count,
              httpStatus: 200,
              errorMessage: null,
              lastSyncedAt: new Date().toISOString(),
            });
          }
        } catch (err: any) {
          const msg = String(err?.message || 'Network error');
          setCloudSyncStatus({ state: 'error', httpStatus: null, errorMessage: msg });
          onShowToast?.(`Sync failed: ${msg}`, 'error');
        }
      }
      return;
    }

    if (banner.source === 'personal' && banner.personalSnapshot) {
      const snap = banner.personalSnapshot;
      setPersonalItems((prev) => {
        const nextList = prev.map((entry) =>
          String(entry.id) === String(snap.itemId) ? snap.previousItem : entry
        );
        if (!isAuthenticated || String(snap.itemId).startsWith('local-')) {
          writeGuestPersonalAnime(nextList);
        }
        return nextList;
      });
      onShowToast?.(`Reverted episode progress for ${banner.title}`, 'info');

      if (isAuthenticated && !String(snap.itemId).startsWith('local-')) {
        try {
          await cloudflareApi.updatePersonalAnime(snap.itemId, {
            status: snap.previousItem.status,
            total_episodes: snap.previousItem.total_episodes,
            watched_episodes: snap.previousItem.watched_episodes,
            seasons: snap.previousItem.seasons,
          });
        } catch {
          // Offline tolerance
        }
      }
    }
  }, [undoBanner, clearUndoTimer, userId, isAuthenticated, onShowToast]);

  const handleCardTap = useCallback(
    (item: ContinueWatchingItem) => {
      if (item.source === 'catalog' && item.catalogAnime) {
        onSelectCatalogAnime(item.catalogAnime);
      } else {
        onOpenLibrary('personal');
      }
    },
    [onSelectCatalogAnime, onOpenLibrary]
  );

  const handleDismiss = useCallback(
    (item: ContinueWatchingItem, e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      dismissAnimeFromContinueWatching(item.source, item.id, undefined, userId);
      setStorageTick((t) => t + 1);
      onShowToast?.(`Hidden "${item.title}" from Continue Watching`, 'info');
    },
    [userId, onShowToast]
  );

  // Smart Visibility: Render nothing when there are 0 active in-progress items and no active undo banner
  if (items.length === 0 && !undoBanner) {
    return null;
  }

  return (
    <section
      data-testid="continue-watching-strip"
      aria-label="Continue Watching"
      className="pt-1.5 pb-1 space-y-2"
    >
      {/* Section Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-5 h-5 rounded-md bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 flex items-center justify-center text-[var(--accent-primary)] shrink-0">
            <Play className="w-3 h-3 fill-current" />
          </span>
          <h2 className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)] tracking-tight truncate">
            Continue Watching
          </h2>
          {items.length > 0 && (
            <span
              data-testid="continue-watching-count-pill"
              className="px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px] font-extrabold text-[var(--accent-hover)] tabular-nums shrink-0"
            >
              {items.length}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => onOpenLibrary('watchlist')}
          data-testid="continue-watching-view-library-btn"
          className="min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-bold text-[var(--accent-primary)] hover:text-[var(--accent-hover)] hover:bg-[var(--bg-elevated)] inline-flex items-center gap-1 transition-transform duration-150 active:scale-[0.97] motion-reduce:transition-none cursor-pointer shrink-0"
        >
          <span>View Library</span>
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
        </button>
      </div>

      {/* Inline Non-Intrusive Toast Banner with 1-Tap Undo */}
      {undoBanner && (
        <div
          role="status"
          aria-live="polite"
          data-testid="continue-watching-undo-toast"
          className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-2.5 text-xs animate-tab-panel-in motion-reduce:animate-none ${
            undoBanner.isCompletedCelebration
              ? 'bg-emerald-500/12 border-emerald-500/35 text-[var(--text-primary)]'
              : 'bg-[var(--bg-elevated)] border-[var(--accent-primary)]/40 text-[var(--text-primary)]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {undoBanner.isCompletedCelebration ? (
              <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
            )}
            <span className="font-semibold truncate">{undoBanner.toastText}</span>
          </div>
          <button
            type="button"
            onClick={handleUndo}
            data-testid="continue-watching-undo-btn"
            className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-[11px] font-bold text-[var(--accent-hover)] inline-flex items-center gap-1 transition-transform duration-150 active:scale-[0.97] cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Undo</span>
          </button>
        </div>
      )}

      {/* Horizontal Snap Row of Compact Resume Cards */}
      {items.length > 0 && (
        <div
          data-testid="continue-watching-scroll-row"
          className="flex items-stretch gap-2.5 sm:gap-3 overflow-x-auto no-scrollbar snap-x snap-mandatory pb-1"
        >
          {items.map((item) => {
            const isPopped = poppedKey === item.key;
            const isPrivate = item.source === 'personal';

            return (
              <div
                key={item.key}
                role="button"
                tabIndex={0}
                onClick={() => handleCardTap(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleCardTap(item);
                  }
                }}
                data-testid={`continue-watching-card-${item.key}`}
                className="w-[258px] sm:w-[270px] shrink-0 snap-start rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 p-2.5 flex items-center gap-2.5 text-left shadow-sm transition-transform duration-150 active:scale-[0.97] motion-reduce:transition-none cursor-pointer group select-none"
              >
                {/* Left: Small Rounded 2:3 Poster Thumbnail */}
                <div className="w-13 h-[76px] rounded-xl overflow-hidden shrink-0 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] relative">
                  <ContinueWatchingPoster
                    src={item.posterUrl}
                    title={item.title}
                    mediaType={item.mediaType}
                  />
                </div>

                {/* Right: Title, Badge, Progress Label, Bar & +1 Ep Action */}
                <div className="flex-1 min-w-0 flex flex-col justify-between h-[76px]">
                  {/* Top Row: Title + Catalog/Private Badge */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        data-testid={`continue-watching-badge-${item.key}`}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase tracking-wider shrink-0 ${
                          isPrivate
                            ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                            : 'bg-[var(--accent-primary)]/15 text-[var(--accent-hover)] border border-[var(--accent-primary)]/30'
                        }`}
                      >
                        {isPrivate && <Lock className="w-2.5 h-2.5" />}
                        <span>{isPrivate ? 'Private' : 'Catalog'}</span>
                      </span>

                      <span
                        data-testid={`continue-watching-progress-label-${item.key}`}
                        className={`text-[11px] font-bold text-[var(--text-secondary)] tabular-nums truncate ${
                          isPopped ? 'animate-rating-pop text-[var(--accent-hover)]' : ''
                        }`}
                      >
                        {item.progressLabel}
                      </span>

                      <button
                        type="button"
                        onClick={(e) => handleDismiss(item, e)}
                        data-testid={`continue-watching-dismiss-btn-${item.key}`}
                        aria-label="Remove from Continue Watching"
                        title="Dismiss from Continue Watching"
                        className="w-5 h-5 rounded-md bg-[var(--bg-elevated)] hover:bg-rose-500/20 text-[var(--text-muted)] hover:text-rose-500 border border-[var(--border-subtle)] flex items-center justify-center transition-colors cursor-pointer shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>

                    <h3 className="text-xs sm:text-[13px] font-extrabold text-[var(--text-primary)] group-hover:text-[var(--accent-hover)] truncate leading-tight transition-colors">
                      {item.title}
                    </h3>
                  </div>

                  {/* Bottom Row: Smooth Purple Progress Bar + Tactile +1 Ep Button */}
                  <div className="flex items-center gap-2 pt-1">
                    <div className="flex-1 h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                      <div
                        data-testid={`continue-watching-progress-bar-${item.key}`}
                        className="h-full rounded-full bg-gradient-to-r from-[#7C3AED] to-[#A855F7] transition-[width] duration-300 ease-out"
                        style={{ width: `${item.progressPercent}%` }}
                      />
                    </div>

                    <button
                      type="button"
                      onClick={(e) => handleIncrementEpisode(item, e)}
                      data-testid={`continue-watching-increment-btn-${item.key}`}
                      aria-label={`Increment episode for ${item.title}`}
                      className={`h-7 px-2.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[11px] font-extrabold inline-flex items-center justify-center gap-0.5 shadow-xs transition-transform duration-150 active:scale-[0.95] motion-reduce:transition-none cursor-pointer shrink-0 ${
                        isPopped ? 'animate-rating-pop' : ''
                      }`}
                    >
                      <Plus className="w-3 h-3 stroke-[2.75]" />
                      <span>1 Ep</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
