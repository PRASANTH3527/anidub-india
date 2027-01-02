import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Bookmark, Trash2, Play, Sparkles, Search, Plus, ArrowUpDown, Download, Upload, Cloud,
  CheckCircle2, Clock, MoreHorizontal, RotateCcw, Lock
} from 'lucide-react';
import {
  Anime,
  WatchlistItem,
  WatchlistStatus,
  normalizeWatchlistProp,
} from '../types';
import { OptimizedImage } from './OptimizedImage';
import { ConfirmDialog, LibraryPageSkeleton } from './ui/EclipseState';
import { normalizeDubSeasonBreakdowns } from '../utils/dubProgress';
import { cloudflareApi } from '../services/cloudflareApi';
import { getClerkSessionToken } from '../lib/clerk';
import { getAllWatchProgress, saveAnimeWatchProgress } from '../utils/watchProgress';
import { reconcileWatchlistCardStatus, setAnimeLibraryStatus } from '../utils/libraryStatus';
import { StatusDropdownSelect } from './details/StatusDropdownSelect';
import {
  buildWatchProgressBackup,
  dispatchProgressSynced,
  downloadJsonBackup,
  parseWatchProgressBackup,
  PROGRESS_SYNCED_EVENT,
  readLocalProgressSnapshot,
  restoreWatchProgressBackup,
  watchlistStatusToLibraryStatus,
} from '../utils/progressBackup';
import { setCloudSyncStatus } from '../utils/watchProgressSync';
import { CloudSyncStatusBadge } from './ui/CloudSyncStatusBadge';
import { useTranslation } from 'react-i18next';
import { MyAnimeCardModal } from './MyAnimeCardModal';
import { PersonalAnimeTrackerView } from './PersonalAnimeTrackerView';

export interface WatchlistViewProps {
  watchlist: any[];
  animeList?: any[];
  catalogList?: any[];
  onSelectAnime: (anime: any) => void;
  onRemoveFromWatchlist?: (id: string, e: React.MouseEvent) => void;
  onToggleWatchlist?: (id: any) => void;
  onUpdateStatus?: (id: string, status: WatchlistStatus) => void;
  onSyncNow?: () => void | Promise<void>;
  onExplore?: () => void;
  onNavigateToCatalog?: () => void;
  onOpenCreateCollection?: () => void;
  onOpenCompare?: () => void;
  isSignedIn?: boolean;
  userId?: string | null;
  user?: { id?: string; name: string; email: string; avatar?: string } | null;
  onOpenAuth?: () => void;
  onShowToast?: (msg: string, type?: 'success' | 'info' | 'error') => void;
  isLoading?: boolean;
  librarySection?: 'watchlist' | 'personal';
  onChangeLibrarySection?: (section: 'watchlist' | 'personal') => void;
}

const STATUS_TABS: ('All' | WatchlistStatus)[] = [
  'All',
  'Watching',
  'Completed',
  'Plan to Watch',
  'On Hold',
  'Dropped',
  'Rewatching',
];

type SortOption = 'updated' | 'title' | 'progress' | 'rating';

interface UndoProgressAction {
  animeId: string;
  animeTitle: string;
  previousTotal: number;
  newTotal: number;
  previousSeasonMap: Record<number, number>;
  seasonNumber: number;
  maxEpisodes: number | null;
  previousStatus?: WatchlistStatus;
}

export const WatchlistView: React.FC<WatchlistViewProps> = ({
  watchlist,
  animeList: animeListProp,
  catalogList,
  onSelectAnime,
  onRemoveFromWatchlist,
  onToggleWatchlist,
  onUpdateStatus: onUpdateStatusProp,
  onSyncNow,
  onExplore: onExploreProp,
  onNavigateToCatalog,
  isSignedIn,
  userId,
  user: userProp,
  onOpenAuth,
  onShowToast,
  isLoading = false,
  librarySection: librarySectionProp,
  onChangeLibrarySection,
}) => {
  const onExplore = onExploreProp || onNavigateToCatalog || (() => {});
  const user = userProp ?? (isSignedIn ? { id: userId || 'user', name: 'Member', email: '' } : null);
  const { t } = useTranslation(['library', 'common']);

  const [internalLibrarySection, setInternalLibrarySection] = useState<'watchlist' | 'personal'>(
    librarySectionProp || 'watchlist'
  );

  useEffect(() => {
    if (librarySectionProp) {
      setInternalLibrarySection(librarySectionProp);
    }
  }, [librarySectionProp]);

  const activeLibrarySection = librarySectionProp ?? internalLibrarySection;

  const handleSelectLibrarySection = (next: 'watchlist' | 'personal') => {
    setInternalLibrarySection(next);
    onChangeLibrarySection?.(next);
  };

  const getTabLabel = (status: 'All' | WatchlistStatus): string => {
    const keyMap: Record<'All' | WatchlistStatus, string> = {
      All: 'library:tabs.all',
      Watching: 'library:tabs.watching',
      Completed: 'library:tabs.completed',
      'Plan to Watch': 'library:tabs.planToWatch',
      'On Hold': 'library:tabs.onHold',
      Dropped: 'library:tabs.dropped',
      Rewatching: 'library:tabs.rewatching',
    };
    return t(keyMap[status] || status, status);
  };

  const [selectedTab, setSelectedTab] = useState<'All' | WatchlistStatus>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('updated');
  const [progressMap, setProgressMap] = useState<Record<string, number>>({});
  const [localStatusVersion, setLocalStatusVersion] = useState(0);
  const [confirmRemoveAnime, setConfirmRemoveAnime] = useState<{ id: string; title: string } | null>(null);
  const [activeOverflowId, setActiveOverflowId] = useState<string | null>(null);
  const [undoBanner, setUndoBanner] = useState<UndoProgressAction | null>(null);
  const [isAnimeCardModalOpen, setIsAnimeCardModalOpen] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const handleUpdateStatus = (
    id: string,
    status: WatchlistStatus,
    options?: { skipAutoCompleteSync?: boolean }
  ) => {
    const idNum = Number(id);
    const currentWatched = progressMap[id] ?? 0;
    let nextWatched = currentWatched;
    let totalVerifiedEpisodes: number | null = null;
    let nextSeasonMap: Record<number, number> | undefined;

    try {
      const saved = JSON.parse(localStorage.getItem('anidub_watchlist_status_v2') || '{}');
      const previousStatus = saved[String(id)] as WatchlistStatus | undefined;
      saved[String(id)] = status;
      localStorage.setItem('anidub_watchlist_status_v2', JSON.stringify(saved));
      const personal = JSON.parse(localStorage.getItem('anime_personal_watch_status_v1') || '{}');
      personal[String(id)] = status;
      localStorage.setItem('anime_personal_watch_status_v1', JSON.stringify(personal));

      if (status === 'Completed' && !options?.skipAutoCompleteSync) {
        const matched = enrichedItems.find((item) => String(item.id) === String(id));
        totalVerifiedEpisodes = matched?.totalVerifiedEpisodes ?? null;
        if (matched && totalVerifiedEpisodes && totalVerifiedEpisodes > 0 && currentWatched < totalVerifiedEpisodes) {
          const seasonProgressAll = JSON.parse(localStorage.getItem('anime_season_progress_v2') || '{}');
          const prevSeasonObj: Record<number, number> =
            seasonProgressAll[id] && typeof seasonProgressAll[id] === 'object'
              ? { ...seasonProgressAll[id] }
              : { 1: currentWatched };

          const seasons = normalizeDubSeasonBreakdowns(matched.anime);
          const rebuiltSeasons: Record<number, number> = {};
          let remaining = totalVerifiedEpisodes;
          if (seasons.length > 0) {
            for (const s of seasons) {
              const cap = s.totalEpisodes && s.totalEpisodes > 0 ? s.totalEpisodes : remaining;
              const filled = Math.max(0, Math.min(cap, remaining));
              rebuiltSeasons[s.seasonNumber] = filled;
              remaining = Math.max(0, remaining - filled);
            }
            if (remaining > 0) {
              const firstKey = seasons[0].seasonNumber;
              rebuiltSeasons[firstKey] = (rebuiltSeasons[firstKey] || 0) + remaining;
            }
          } else {
            rebuiltSeasons[1] = totalVerifiedEpisodes;
          }

          nextWatched = totalVerifiedEpisodes;
          nextSeasonMap = rebuiltSeasons;
          seasonProgressAll[id] = rebuiltSeasons;
          localStorage.setItem('anime_season_progress_v2', JSON.stringify(seasonProgressAll));

          const legacyProgress = JSON.parse(localStorage.getItem('anime_progress') || '{}');
          legacyProgress[id] = nextWatched;
          localStorage.setItem('anime_progress', JSON.stringify(legacyProgress));

          try {
            const epSets = JSON.parse(localStorage.getItem('anime_episode_set_v1') || '{}');
            const rebuiltEpSets: Record<number, number[]> = {};
            for (const [sKey, count] of Object.entries(rebuiltSeasons)) {
              rebuiltEpSets[Number(sKey)] = Array.from(
                { length: Math.max(0, Math.floor(Number(count) || 0)) },
                (_, idx) => idx + 1
              );
            }
            epSets[id] = rebuiltEpSets;
            localStorage.setItem('anime_episode_set_v1', JSON.stringify(epSets));
          } catch {
            // ignore
          }

          setProgressMap((prev) => ({ ...prev, [id]: nextWatched }));
          setUndoBanner({
            animeId: id,
            animeTitle: matched.anime.title,
            previousTotal: currentWatched,
            newTotal: nextWatched,
            previousSeasonMap: prevSeasonObj,
            seasonNumber: 1,
            maxEpisodes: totalVerifiedEpisodes,
            previousStatus,
          });
        }
      }

      if (Number.isInteger(idNum) && idNum > 0) {
        setAnimeLibraryStatus(idNum, watchlistStatusToLibraryStatus(status), userId);
        saveAnimeWatchProgress(
          idNum,
          {
            animeId: idNum,
            season: 1,
            episode: nextWatched,
            totalEpisodes: totalVerifiedEpisodes ?? undefined,
            completed: status === 'Completed',
          },
          localStorage,
          userId
        );
      }
      setLocalStatusVersion((v) => v + 1);
      dispatchProgressSynced({ source: 'library-status', animeId: idNum });
    } catch {
      // ignore
    }
    if (onUpdateStatusProp) {
      onUpdateStatusProp(id, status);
    }
    if (isSignedIn && Number.isInteger(idNum) && idNum > 0 && (!onUpdateStatusProp || nextWatched !== currentWatched)) {
      void (async () => {
        try {
          const token = await getClerkSessionToken();
          const res = await cloudflareApi.saveWatchProgressDetailed(
            {
              animeId: idNum,
              season: 1,
              episode: nextWatched,
              totalEpisodes: totalVerifiedEpisodes ?? undefined,
              completed: status === 'Completed',
              status,
              seasonProgress: nextSeasonMap,
            },
            token
          );
          if (res.ok) {
            const count = Object.keys(readLocalProgressSnapshot(userId)).length;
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
              errorMessage: res.error || 'Failed to save status',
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

  const handleRemoveItem = (id: string, e: React.MouseEvent) => {
    if (onRemoveFromWatchlist) {
      onRemoveFromWatchlist(id, e);
    } else if (onToggleWatchlist) {
      const num = Number(id);
      onToggleWatchlist(Number.isFinite(num) && num > 0 ? num : id);
    }
  };

  const loadProgressFromStorage = () => {
    try {
      const legacyProgress = JSON.parse(localStorage.getItem('anime_progress') || '{}');
      const seasonProgress = JSON.parse(localStorage.getItem('anime_season_progress_v2') || '{}');
      const merged: Record<string, number> = { ...legacyProgress };
      for (const [animeId, seasonObj] of Object.entries(seasonProgress)) {
        if (seasonObj && typeof seasonObj === 'object') {
          const sum = Object.values(seasonObj as Record<string, number>).reduce(
            (acc, val) => acc + (Number(val) || 0),
            0
          );
          if (sum > 0) merged[animeId] = Math.max(Number(merged[animeId]) || 0, sum);
        }
      }
      const cfProgress = getAllWatchProgress(localStorage, userId);
      for (const [animeId, entry] of Object.entries(cfProgress)) {
        const ep = Number(entry?.episode) || 0;
        const total = Number(entry?.totalEpisodes) || 0;
        const effectiveEp = entry?.completed && total > 0 ? Math.max(ep, total) : ep;
        if (effectiveEp > 0) {
          merged[animeId] = Math.max(Number(merged[animeId]) || 0, effectiveEp);
        }
      }
      setProgressMap(merged);
      setLocalStatusVersion((v) => v + 1);
    } catch {
      setProgressMap({});
    }
  };

  useEffect(() => {
    loadProgressFromStorage();
    window.addEventListener('storage', loadProgressFromStorage);
    window.addEventListener(PROGRESS_SYNCED_EVENT, loadProgressFromStorage);
    return () => {
      window.removeEventListener('storage', loadProgressFromStorage);
      window.removeEventListener(PROGRESS_SYNCED_EVENT, loadProgressFromStorage);
    };
  }, [watchlist]);

  // Normalize watchlist items and enrich with catalog data
  const enrichedItems = useMemo(() => {
    const { items, animePool } = normalizeWatchlistProp(watchlist, animeListProp || catalogList);
    const cfProgress =
      typeof localStorage !== 'undefined' ? getAllWatchProgress(localStorage, userId) : {};
    return items
      .map((item) => {
        const anime = animePool.find((a) => String(a.id) === String(item.id));
        if (!anime) return null;
        const cfEntry = cfProgress[Number(anime.id)];
        const seasons = normalizeDubSeasonBreakdowns(anime);
        const totalVerifiedEpisodes =
          anime.episodesCount && anime.episodesCount > 0
            ? anime.episodesCount
            : seasons.reduce((acc: number, s) => acc + (s.totalEpisodes || 0), 0) || null;
        const rawWatched = progressMap[anime.id] ?? 0;
        const watched =
          cfEntry?.completed && totalVerifiedEpisodes && totalVerifiedEpisodes > 0
            ? Math.max(rawWatched, totalVerifiedEpisodes)
            : Math.max(rawWatched, Number(cfEntry?.episode) || 0);
        const effectiveStatus =
          item.status === 'Completed' && cfEntry?.completed
            ? 'Completed'
            : reconcileWatchlistCardStatus(
                item.status,
                watched,
                totalVerifiedEpisodes
              );
        return {
          ...item,
          status: effectiveStatus,
          anime,
          watched,
          totalVerifiedEpisodes,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [watchlist, animeListProp, catalogList, progressMap, localStatusVersion, userId]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { All: enrichedItems.length };
    STATUS_TABS.slice(1).forEach((st) => {
      counts[st] = enrichedItems.filter((item) => item.status === st).length;
    });
    return counts;
  }, [enrichedItems]);

  const filteredAndSorted = useMemo(() => {
    const list = enrichedItems.filter((item) => {
      if (selectedTab !== 'All' && item.status !== selectedTab) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        return (
          item.anime.title.toLowerCase().includes(q) ||
          (item.anime.japaneseTitle && item.anime.japaneseTitle.toLowerCase().includes(q))
        );
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'title') return a.anime.title.localeCompare(b.anime.title);
      if (sortBy === 'rating') return (b.anime.rating || 0) - (a.anime.rating || 0);
      if (sortBy === 'progress') return b.watched - a.watched;
      return (b.addedAt || 0) - (a.addedAt || 0);
    });
  }, [enrichedItems, selectedTab, searchQuery, sortBy]);

  const handleIncrementEpisode = async (
    anime: Anime,
    currentWatched: number,
    maxEpisodes: number | null
  ) => {
    if (maxEpisodes !== null && currentWatched >= maxEpisodes) return;
    const nextWatched =
      maxEpisodes !== null ? Math.min(currentWatched + 1, maxEpisodes) : currentWatched + 1;
    const numericId = Number(anime.id);

    const seasonProgressAll = JSON.parse(localStorage.getItem('anime_season_progress_v2') || '{}');
    const prevSeasonObj: Record<number, number> =
      seasonProgressAll[anime.id] && typeof seasonProgressAll[anime.id] === 'object'
        ? { ...seasonProgressAll[anime.id] }
        : { 1: currentWatched };

    // Increment the active season respecting per-season episode caps
    const seasons = normalizeDubSeasonBreakdowns(anime);
    const updatedSeasonObj: Record<number, number> = { ...prevSeasonObj };
    let incremented = false;
    let activeSeasonNumber = 1;
    for (const s of seasons) {
      const curr = Number(updatedSeasonObj[s.seasonNumber]) || 0;
      const cap = s.totalEpisodes && s.totalEpisodes > 0 ? s.totalEpisodes : maxEpisodes;
      if (cap === null || curr < cap) {
        updatedSeasonObj[s.seasonNumber] = curr + 1;
        activeSeasonNumber = s.seasonNumber;
        incremented = true;
        break;
      }
    }
    if (!incremented) {
      updatedSeasonObj[1] = (Number(updatedSeasonObj[1]) || 0) + 1;
      activeSeasonNumber = 1;
    }

    seasonProgressAll[anime.id] = updatedSeasonObj;
    localStorage.setItem('anime_season_progress_v2', JSON.stringify(seasonProgressAll));

    const legacyProgress = JSON.parse(localStorage.getItem('anime_progress') || '{}');
    legacyProgress[anime.id] = nextWatched;
    localStorage.setItem('anime_progress', JSON.stringify(legacyProgress));

    try {
      const epSets = JSON.parse(localStorage.getItem('anime_episode_set_v1') || '{}');
      const animeSets = epSets[anime.id] && typeof epSets[anime.id] === 'object' ? { ...epSets[anime.id] } : {};
      const nextSeasonCount = updatedSeasonObj[activeSeasonNumber] || 1;
      animeSets[activeSeasonNumber] = Array.from({ length: nextSeasonCount }, (_, idx) => idx + 1);
      epSets[anime.id] = animeSets;
      localStorage.setItem('anime_episode_set_v1', JSON.stringify(epSets));
    } catch {
      // ignore
    }

    const isCompleted = maxEpisodes !== null && nextWatched >= maxEpisodes;
    const nextStatus: WatchlistStatus = isCompleted ? 'Completed' : 'Watching';
    let previousStatus: WatchlistStatus | undefined;
    try {
      const v2 = JSON.parse(localStorage.getItem('anidub_watchlist_status_v2') || '{}');
      previousStatus = v2[String(anime.id)] as WatchlistStatus | undefined;
    } catch {
      // ignore
    }

    if (Number.isInteger(numericId) && numericId > 0) {
      saveAnimeWatchProgress(
        numericId,
        {
          animeId: numericId,
          season: activeSeasonNumber,
          episode: nextWatched,
          totalEpisodes: maxEpisodes,
          completed: isCompleted,
        },
        localStorage,
        userId
      );
      setAnimeLibraryStatus(numericId, watchlistStatusToLibraryStatus(nextStatus), userId);
    }

    setProgressMap((prev) => ({ ...prev, [anime.id]: nextWatched }));

    // Show inline Undo toast bar
    setUndoBanner({
      animeId: anime.id,
      animeTitle: anime.title,
      previousTotal: currentWatched,
      newTotal: nextWatched,
      previousSeasonMap: prevSeasonObj,
      seasonNumber: activeSeasonNumber,
      maxEpisodes,
      previousStatus,
    });

    if (isCompleted) {
      handleUpdateStatus(anime.id, 'Completed', { skipAutoCompleteSync: true });
    } else {
      dispatchProgressSynced({ source: 'library-increment', animeId: numericId });
    }

    if (isSignedIn && Number.isInteger(numericId) && numericId > 0) {
      try {
        const token = await getClerkSessionToken();
        const res = await cloudflareApi.saveWatchProgressDetailed(
          {
            animeId: numericId,
            season: activeSeasonNumber,
            episode: nextWatched,
            totalEpisodes: maxEpisodes,
            completed: isCompleted,
            status: nextStatus,
            seasonProgress: updatedSeasonObj,
          },
          token
        );
        if (res.ok) {
          const count = Object.keys(readLocalProgressSnapshot(userId)).length;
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

  const handleUndoProgress = async () => {
    if (!undoBanner) return;
    const { animeId, previousTotal, previousSeasonMap, seasonNumber, maxEpisodes, previousStatus } = undoBanner;
    const numericId = Number(animeId);

    const seasonProgressAll = JSON.parse(localStorage.getItem('anime_season_progress_v2') || '{}');
    seasonProgressAll[animeId] = previousSeasonMap;
    localStorage.setItem('anime_season_progress_v2', JSON.stringify(seasonProgressAll));

    const legacyProgress = JSON.parse(localStorage.getItem('anime_progress') || '{}');
    legacyProgress[animeId] = previousTotal;
    localStorage.setItem('anime_progress', JSON.stringify(legacyProgress));

    try {
      const epSets = JSON.parse(localStorage.getItem('anime_episode_set_v1') || '{}');
      const rebuilt: Record<number, number[]> = {};
      for (const [sKey, count] of Object.entries(previousSeasonMap)) {
        const cNum = Math.max(0, Math.floor(Number(count) || 0));
        rebuilt[Number(sKey)] = Array.from({ length: cNum }, (_, idx) => idx + 1);
      }
      epSets[animeId] = rebuilt;
      localStorage.setItem('anime_episode_set_v1', JSON.stringify(epSets));
    } catch {
      // ignore
    }

    const revertedStatus: WatchlistStatus =
      previousStatus || (previousTotal > 0 ? 'Watching' : 'Plan to Watch');
    if (Number.isInteger(numericId) && numericId > 0) {
      saveAnimeWatchProgress(
        numericId,
        {
          animeId: numericId,
          season: seasonNumber || 1,
          episode: previousTotal,
          totalEpisodes: maxEpisodes,
          completed: revertedStatus === 'Completed',
        },
        localStorage,
        userId
      );
      setAnimeLibraryStatus(numericId, watchlistStatusToLibraryStatus(revertedStatus), userId);
      try {
        const v2 = JSON.parse(localStorage.getItem('anidub_watchlist_status_v2') || '{}');
        v2[String(animeId)] = revertedStatus;
        localStorage.setItem('anidub_watchlist_status_v2', JSON.stringify(v2));
      } catch {
        // ignore
      }
    }

    setProgressMap((prev) => ({ ...prev, [animeId]: previousTotal }));
    setUndoBanner(null);
    dispatchProgressSynced({ source: 'library-undo', animeId: numericId });

    if (isSignedIn && Number.isInteger(numericId) && numericId > 0) {
      try {
        const token = await getClerkSessionToken();
        const res = await cloudflareApi.saveWatchProgressDetailed(
          {
            animeId: numericId,
            season: seasonNumber || 1,
            episode: previousTotal,
            totalEpisodes: maxEpisodes,
            completed: revertedStatus === 'Completed',
            status: revertedStatus,
            seasonProgress: previousSeasonMap,
          },
          token
        );
        if (res.ok) {
          const count = Object.keys(readLocalProgressSnapshot(userId)).length;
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
            errorMessage: res.error || 'Failed to revert progress',
          });
          onShowToast?.(
            `Sync failed (${res.status ? `HTTP ${res.status}: ` : ''}${res.error || 'Undo failed'})`,
            'error'
          );
        }
      } catch (err: any) {
        const msg = String(err?.message || 'Network error');
        setCloudSyncStatus({ state: 'error', httpStatus: null, errorMessage: msg });
        onShowToast?.(`Sync failed: ${msg}`, 'error');
      }
    }

    if (onShowToast) {
      onShowToast('Reverted episode progress', 'info');
    }
  };

  const handleExportCsv = () => {
    if (enrichedItems.length === 0) return;
    const headers = ['Title', 'Status', 'Episodes Watched', 'Total Verified Episodes', 'Languages', 'OTT Platforms'];
    const rows = enrichedItems.map((item) => [
      `"${item.anime.title.replace(/"/g, '""')}"`,
      `"${item.status}"`,
      String(item.watched),
      item.totalVerifiedEpisodes ? String(item.totalVerifiedEpisodes) : 'Not verified',
      `"${(item.anime.languages || []).join(', ')}"`,
      `"${(item.anime.platforms || []).join(', ')}"`,
    ]);
    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `anidub-library-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    if (onShowToast) onShowToast('Exported Watchlist CSV', 'success');
  };

  const handleExportJsonBackup = () => {
    const ids = enrichedItems
      .map((item) => Number(item.id))
      .filter((n) => Number.isInteger(n) && n > 0);
    const backup = buildWatchProgressBackup(userId, ids.length > 0 ? ids : undefined);
    const ok = downloadJsonBackup(
      `anidub-india-backup-${new Date().toISOString().slice(0, 10)}.json`,
      backup
    );
    if (ok) {
      onShowToast?.('Exported watch progress backup (JSON)', 'success');
    } else {
      onShowToast?.('Could not download backup file', 'error');
    }
  };

  const handleImportJsonBackupFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseWatchProgressBackup(text);
      if (!parsed.ok) {
        onShowToast?.(parsed.error, 'error');
        return;
      }
      const summary = restoreWatchProgressBackup(parsed.backup, userId);
      loadProgressFromStorage();

      if (isSignedIn) {
        const token = await getClerkSessionToken();
        if (token) {
          for (const id of summary.watchlistIds) {
            await cloudflareApi.addToWatchlist(id, token).catch(() => {});
          }
          let failedCount = 0;
          let lastError: { status: number | null; error: string | null } | null = null;
          for (const entry of summary.progressToSync) {
            const key = String(entry.animeId);
            const res = await cloudflareApi.saveWatchProgressDetailed(
              {
                animeId: entry.animeId,
                season: entry.season,
                episode: entry.episode,
                totalEpisodes: entry.totalEpisodes,
                completed: entry.completed,
                status: parsed.backup.statuses?.[key],
                watchedEpisodes: parsed.backup.episodeSets?.[key],
                seasonProgress: parsed.backup.seasonProgress?.[key],
              },
              token
            );
            if (!res.ok) {
              failedCount += 1;
              lastError = { status: res.status, error: res.error };
            }
          }
          if (failedCount > 0) {
            setCloudSyncStatus({
              state: 'error',
              httpStatus: lastError?.status ?? null,
              errorMessage: lastError?.error || `${failedCount} entries failed to sync`,
            });
            onShowToast?.(
              `Restored locally, but ${failedCount} progress ${failedCount === 1 ? 'entry' : 'entries'} failed cloud sync${lastError?.status ? ` (HTTP ${lastError.status})` : ''}`,
              'error'
            );
            return;
          }
          const count = Object.keys(readLocalProgressSnapshot(userId)).length;
          setCloudSyncStatus({
            state: 'synced',
            syncedCount: count,
            httpStatus: 200,
            errorMessage: null,
            lastSyncedAt: new Date().toISOString(),
          });
        }
      }

      onShowToast?.(
        `Restored ${summary.restoredAnimeCount} bookmarks & ${summary.restoredProgressCount} progress entries`,
        'success'
      );
    } catch {
      onShowToast?.('Failed to read backup JSON file', 'error');
    }
  };

  const libraryModeSwitcher = (
    <div
      data-testid="library-mode-switcher"
      className="mb-5 inline-flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] w-full sm:w-auto"
    >
      <button
        type="button"
        onClick={() => handleSelectLibrarySection('watchlist')}
        data-testid="switch-anidub-watchlist-tab"
        className={`flex-1 sm:flex-initial min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-all ${
          activeLibrarySection === 'watchlist'
            ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-sm'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Bookmark className="w-4 h-4 shrink-0" />
        <span>AniDub Watchlist</span>
      </button>

      <button
        type="button"
        onClick={() => handleSelectLibrarySection('personal')}
        data-testid="switch-personal-tracker-tab"
        className={`flex-1 sm:flex-initial min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-all ${
          activeLibrarySection === 'personal'
            ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-sm'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Lock className="w-3.5 h-3.5 shrink-0" />
        <span>Personal Tracker (Other Languages)</span>
      </button>
    </div>
  );

  if (activeLibrarySection === 'personal') {
    return (
      <section className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-5 pb-24 text-[var(--text-primary)]">
        {libraryModeSwitcher}
        <PersonalAnimeTrackerView
          isAuthenticated={Boolean(user)}
          onRequireAuth={onOpenAuth}
          onShowToast={(msg) => onShowToast?.(msg, 'success')}
        />
      </section>
    );
  }

  if (isLoading) {
    return (
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-6 pb-24">
        {libraryModeSwitcher}
        <LibraryPageSkeleton />
      </div>
    );
  }

  // EMPTY STATE SIMPLIFICATION (Phase 5 Rule):
  // When watchlist.length === 0, HIDE Search, Sort, CSV Export bars and status tabs.
  if (enrichedItems.length === 0) {
    return (
      <section className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-5 pb-24 text-[var(--text-primary)]">
        {libraryModeSwitcher}
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h1 className="text-[24px] sm:text-[30px] font-bold text-[var(--text-primary)] leading-[1.2] tracking-[-0.02em]">
              {t('library:title', 'My Library')}
            </h1>
            <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">{t('library:subtitle', '0 saved anime')}</p>
            {user && onSyncNow && (
              <CloudSyncStatusBadge onSyncNow={onSyncNow} className="mt-2" />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              onChange={(e) => void handleImportJsonBackupFile(e)}
              className="hidden"
              aria-label="Import watch progress JSON backup"
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              data-testid="library-import-json-btn"
              className="min-h-[42px] px-3.5 rounded-[12px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)] text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Upload className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
              <span>Import JSON</span>
            </button>
            <button
              type="button"
              onClick={() => setIsAnimeCardModalOpen(true)}
              data-testid="library-share-anime-card-btn"
              className="min-h-[42px] px-3.5 rounded-[12px] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>Share My Anime Card</span>
            </button>
          </div>
        </div>

        {/* Slim Guest Sign-In Prompt */}
        {!user && (
          <div
            data-testid="library-guest-sync-prompt"
            className="mb-6 rounded-[14px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                <Cloud className="w-4 h-4 text-[var(--accent-primary)]" />
              </div>
              <p className="text-[13px] sm:text-[14px] text-[var(--text-primary)] font-medium">
                Keep your library safe — <span className="text-[var(--text-secondary)]">Sign in to sync across devices</span>
              </p>
            </div>
            {onOpenAuth && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--accent-hover)] border border-[var(--accent-primary)]/30 text-[13px] font-semibold shrink-0 transition-colors duration-180"
              >
                Sign in
              </button>
            )}
          </div>
        )}

        {/* Clean Centered Empty State with ONE #B49AF8 "Explore anime" CTA */}
        <div
          data-testid="library-empty-state"
          className="rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-6 py-14 text-center max-w-lg mx-auto my-6"
        >
          <div className="w-14 h-14 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center mx-auto mb-4">
            <Bookmark className="w-6 h-6 text-[var(--accent-primary)]" />
          </div>
          <h2 className="text-[18px] sm:text-[22px] font-bold text-[var(--text-primary)] mb-2">
            {t('library:emptyTitle', 'Your library is empty')}
          </h2>
          <p className="text-[14px] text-[var(--text-secondary)] max-w-sm mx-auto mb-6 leading-relaxed">
            {t('library:emptySubtitle', 'Bookmark anime from Explore to track seasons and regional dubs here.')}
          </p>
          <button
            type="button"
            onClick={onExplore}
            className="min-h-[44px] px-6 rounded-[12px] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] font-bold text-[14px] inline-flex items-center justify-center gap-2 transition-colors duration-180 shadow-sm"
          >
            <Sparkles className="w-4 h-4" />
            <span>{t('library:browseExplore', 'Explore anime')}</span>
          </button>
        </div>

        <MyAnimeCardModal
          isOpen={isAnimeCardModalOpen}
          onClose={() => setIsAnimeCardModalOpen(false)}
          user={user}
          watchlist={enrichedItems}
          catalogList={animeListProp || catalogList}
          onShowToast={onShowToast}
        />
      </section>
    );
  }

  return (
    <section className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-5 pb-24 text-[var(--text-primary)]">
      {libraryModeSwitcher}
      {/* Header & Utility Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h1 className="text-[24px] sm:text-[30px] font-bold text-[var(--text-primary)] leading-[1.2] tracking-[-0.02em]">
            {t('library:title', 'My Library')}
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
            {enrichedItems.length} saved anime
          </p>
          {user && onSyncNow && (
            <CloudSyncStatusBadge onSyncNow={onSyncNow} className="mt-2" />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => void handleImportJsonBackupFile(e)}
            className="hidden"
            aria-label="Import watch progress JSON backup"
          />
          <button
            type="button"
            onClick={() => setIsAnimeCardModalOpen(true)}
            data-testid="library-share-anime-card-btn"
            className="min-h-[44px] px-3.5 rounded-[12px] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors duration-180 cursor-pointer"
          >
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>Share My Anime Card</span>
          </button>
          <button
            type="button"
            onClick={handleExportJsonBackup}
            data-testid="library-export-json-btn"
            aria-label="Export Backup (JSON)"
            className="min-h-[44px] px-3.5 rounded-[12px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)] text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors duration-180 cursor-pointer"
          >
            <Download className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <span>Export JSON</span>
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            data-testid="library-import-json-btn"
            aria-label="Import Backup (JSON)"
            className="min-h-[44px] px-3.5 rounded-[12px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)] text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors duration-180 cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <span>Import JSON</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            aria-label="Export Watchlist (CSV)"
            className="min-h-[44px] px-3.5 rounded-[12px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)] text-[12px] font-semibold inline-flex items-center gap-2 transition-colors duration-180"
          >
            <Download className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <span>{t('library:exportCsv', 'Export Watchlist (CSV)')}</span>
          </button>
        </div>
      </div>

      {/* Slim Guest Sign-In Sync Banner when signed out */}
      {!user && (
        <div className="mb-4 rounded-[14px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-[13px]">
            <Cloud className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <span className="text-[var(--text-primary)] font-medium">
              Keep your library safe — <span className="text-[var(--text-secondary)]">Sign in to sync across devices</span>
            </span>
          </div>
          {onOpenAuth && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--accent-hover)] border border-[var(--border-subtle)] text-[12px] font-semibold shrink-0"
            >
              Sign in
            </button>
          )}
        </div>
      )}

      {/* Undo Progress Toast Banner */}
      {undoBanner && (
        <div
          role="status"
          data-testid="library-undo-toast"
          className="mb-4 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--accent-primary)]/40 px-4 py-2.5 flex items-center justify-between gap-3 animate-in fade-in duration-180"
        >
          <span className="text-[13px] text-[var(--text-primary)]">
            Updated <strong>{undoBanner.animeTitle}</strong> to Episode {undoBanner.newTotal}
          </span>
          <button
            type="button"
            onClick={handleUndoProgress}
            className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[12px] font-bold inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Undo</span>
          </button>
        </div>
      )}

      {/* Status Filter Tabs (44px touch targets) */}
      <div
        role="tablist"
        aria-label="Library status filters"
        className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-2 mb-4"
      >
        {STATUS_TABS.map((status) => {
          const isActive = selectedTab === status;
          const count = statusCounts[status] ?? 0;
          return (
            <button
              key={status}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setSelectedTab(status)}
              className={`min-h-[44px] px-3.5 rounded-[12px] text-[13px] font-semibold whitespace-nowrap border inline-flex items-center gap-2 transition-all duration-180 motion-reduce:transition-none ${
                isActive
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <span>{getTabLabel(status)}</span>
              {count > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-[6px] text-[11px] font-bold ${
                    isActive ? 'bg-[var(--bg-canvas)]/15 text-[var(--accent-on-primary)]' : 'bg-[var(--bg-elevated)] text-[var(--accent-hover)]'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Compact Search & Sort Bar (44px controls) */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 mb-5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('library:searchPlaceholder', 'Filter your saved anime...')}
            aria-label="Search saved anime"
            className="w-full min-h-[44px] pl-10 pr-4 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <ArrowUpDown className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <StatusDropdownSelect<SortOption>
            id="watchlist-sort-select"
            ariaLabel="Sort library"
            value={sortBy}
            options={[
              { value: 'updated', label: 'Recently Added' },
              { value: 'title', label: 'Title (A–Z)' },
              { value: 'progress', label: 'Most Watched' },
              { value: 'rating', label: 'Highest Rated' },
            ]}
            onChange={(nextSort) => setSortBy(nextSort)}
            menuAlign="right"
            className="min-w-[164px]"
          />
        </div>
      </div>

      {/* Library Cards Grid */}
      {filteredAndSorted.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredAndSorted.map(({ anime, status, watched, totalVerifiedEpisodes }) => {
            const progressPercent =
              totalVerifiedEpisodes && totalVerifiedEpisodes > 0
                ? Math.min(100, Math.round((watched / totalVerifiedEpisodes) * 100))
                : watched > 0
                  ? 50
                  : 0;
            const isAtMax =
              totalVerifiedEpisodes !== null && totalVerifiedEpisodes > 0 && watched >= totalVerifiedEpisodes;

            return (
              <div
                key={anime.id}
                data-testid="library-anime-card"
                className="relative rounded-[14px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 p-3.5 flex items-center gap-3.5 transition-all duration-180"
              >
                {/* 2:3 Poster */}
                <div
                  onClick={() => onSelectAnime(anime)}
                  className="w-20 sm:w-24 aspect-[2/3] rounded-[10px] overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0 cursor-pointer"
                >
                  <OptimizedImage
                    src={anime.poster}
                    alt={anime.title}
                    className="w-full h-full object-cover"
                    aspectRatio="portrait"
                  />
                </div>

                {/* Details & Progress */}
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[var(--bg-elevated)] text-[var(--accent-hover)] border border-[var(--border-subtle)] text-[10px] font-bold uppercase tracking-wider mb-1">
                        {status === 'Completed' ? (
                          <CheckCircle2 className="w-3 h-3 text-[#34D399]" />
                        ) : (
                          <Clock className="w-3 h-3 text-[var(--accent-primary)]" />
                        )}
                        {status}
                      </span>
                      <h3
                        onClick={() => onSelectAnime(anime)}
                        className="text-[14px] font-semibold text-[var(--text-primary)] hover:text-[var(--accent-hover)] leading-[20px] line-clamp-2 cursor-pointer"
                      >
                        {anime.title}
                      </h3>
                    </div>

                    {/* 44x44px Overflow Menu Trigger */}
                    <div className="relative">
                      <button
                        type="button"
                        aria-label={`More actions for ${anime.title}`}
                        onClick={() =>
                          setActiveOverflowId((prev) => (prev === anime.id ? null : anime.id))
                        }
                        className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] flex items-center justify-center transition-colors"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>

                      {activeOverflowId === anime.id && (
                        <div className="absolute right-0 top-12 z-20 w-48 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-xl p-1.5 space-y-1">
                          <StatusDropdownSelect<WatchlistStatus>
                            id={`watchlist-card-status-${anime.id}`}
                            ariaLabel={`Change status for ${anime.title}`}
                            value={status}
                            options={STATUS_TABS.slice(1).map((st) => ({
                              value: st as WatchlistStatus,
                              label: st,
                            }))}
                            onChange={(nextStatus) => {
                              handleUpdateStatus(anime.id, nextStatus);
                              setActiveOverflowId(null);
                            }}
                            menuAlign="right"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmRemoveAnime({ id: anime.id, title: anime.title });
                              setActiveOverflowId(null);
                            }}
                            className="w-full min-h-[44px] px-3 rounded-[8px] hover:bg-red-500/15 text-[#F87171] text-[12px] font-semibold flex items-center gap-2"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove from Library</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Episode Progress Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="text-[var(--text-secondary)]">Progress</span>
                      <span className="font-bold text-[var(--text-primary)]">
                        {watched} / {totalVerifiedEpisodes ?? '?'} eps
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                      <div
                        className="h-full bg-[var(--accent-primary)] rounded-full transition-all duration-180"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                  </div>

                  {/* Quick Actions: +1 Episode (44x44px) & View Details */}
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onSelectAnime(anime)}
                      className="min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)] text-[12px] font-semibold inline-flex items-center gap-1.5"
                    >
                      <Play className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                      <span>Details</span>
                    </button>

                    <button
                      type="button"
                      disabled={isAtMax || status === 'Completed'}
                      aria-label={`Increment episode for ${anime.title}`}
                      onClick={() =>
                        handleIncrementEpisode(anime, watched, totalVerifiedEpisodes)
                      }
                      className="min-h-[44px] min-w-[44px] px-3.5 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-40 disabled:cursor-not-allowed text-[var(--accent-on-primary)] font-bold text-[12px] inline-flex items-center justify-center gap-1 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t('library:plusOneEpisode', '+1 Ep')}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-[16px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-8 text-center">
          <p className="text-[14px] text-[var(--text-secondary)]">
            No saved anime match your current filter.
          </p>
        </div>
      )}

      {/* Confirm Removal Dialog */}
      <ConfirmDialog
        open={Boolean(confirmRemoveAnime)}
        title={t('library:removeTitle', 'Remove from Library?')}
        description={
          confirmRemoveAnime
            ? t('library:removeConfirm', {
                title: confirmRemoveAnime.title,
                defaultValue: `Remove "${confirmRemoveAnime.title}" from your library? Your episode progress can be re-added anytime.`,
              })
            : ''
        }
        confirmLabel={t('library:removeAction', 'Remove')}
        isDestructive={true}
        onCancel={() => setConfirmRemoveAnime(null)}
        onConfirm={() => {
          if (confirmRemoveAnime) {
            handleRemoveItem(confirmRemoveAnime.id, {
              stopPropagation: () => {},
            } as React.MouseEvent);
            setConfirmRemoveAnime(null);
          }
        }}
      />

      <MyAnimeCardModal
        isOpen={isAnimeCardModalOpen}
        onClose={() => setIsAnimeCardModalOpen(false)}
        user={user}
        watchlist={enrichedItems}
        catalogList={animeListProp || catalogList}
        onShowToast={onShowToast}
      />
    </section>
  );
};
