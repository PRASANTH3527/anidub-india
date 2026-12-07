import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Lock,
  Plus,
  Search,
  Check,
  RotateCcw,
  Trash2,
  Edit3,
  Star,
  Sparkles,
  Tv,
  Film,
  Layers,
  X,
  CheckCircle2,
  Loader2,
  CloudOff,
  LogIn,
} from 'lucide-react';
import { cloudflareApi } from '../services/cloudflareApi';
import {
  PERSONAL_MEDIA_TYPES,
  PERSONAL_WATCH_LANGUAGES,
  PERSONAL_WATCH_STATUSES,
  computePersonalAnimeProgress,
  computePersonalTrackerDashboardStats,
  deleteGuestPersonalAnime,
  filterPersonalAnimeList,
  incrementPersonalAnimeEpisode,
  markPersonalSeasonWatched,
  readGuestPersonalAnime,
  resetPersonalSeasonProgress,
  togglePersonalEpisodeWatched,
  upsertGuestPersonalAnime,
  writeGuestPersonalAnime,
  type JikanSearchCandidate,
  type PersonalAnimeInput,
  type PersonalAnimeItem,
  type PersonalMediaType,
  type PersonalSeasonEntry,
  type PersonalWatchLanguage,
  type PersonalWatchStatus,
} from '../utils/personalAnimeTracker';
import { OptimizedImage } from './OptimizedImage';
import { ConfirmDialog } from './ui/EclipseState';

interface PersonalAnimeTrackerViewProps {
  isAuthenticated?: boolean;
  onRequireAuth?: () => void;
  onShowToast?: (message: string) => void;
}

const EPISODE_CHUNK_SIZE = 50;

export const PersonalAnimeTrackerView: React.FC<PersonalAnimeTrackerViewProps> = ({
  isAuthenticated = false,
  onRequireAuth,
  onShowToast,
}) => {
  const [items, setItems] = useState<PersonalAnimeItem[]>(() => readGuestPersonalAnime());
  const [loading, setLoading] = useState<boolean>(false);
  const [syncingItemId, setSyncingItemId] = useState<string | number | null>(null);

  // Dashboard filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | PersonalWatchStatus>('All');
  const [languageFilter, setLanguageFilter] = useState<'All' | PersonalWatchLanguage>('All');

  // Add / Edit Modal state
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<'search' | 'manual'>('search');
  const [editingItem, setEditingItem] = useState<PersonalAnimeItem | null>(null);
  const [isSavingForm, setIsSavingForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Quick Search (Jikan / AniList) state
  const [externalSearchQuery, setExternalSearchQuery] = useState('');
  const [externalSearchResults, setExternalSearchResults] = useState<JikanSearchCandidate[]>([]);
  const [isSearchingExternal, setIsSearchingExternal] = useState(false);
  const [hasSearchedExternal, setHasSearchedExternal] = useState(false);

  // Manual Form fields
  const [formExternalMalId, setFormExternalMalId] = useState<number | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formPosterUrl, setFormPosterUrl] = useState('');
  const [formMediaType, setFormMediaType] = useState<PersonalMediaType>('TV Series');
  const [formWatchLanguage, setFormWatchLanguage] = useState<PersonalWatchLanguage>('Japanese Sub');
  const [formStatus, setFormStatus] = useState<PersonalWatchStatus>('Watching');
  const [formTotalEpisodes, setFormTotalEpisodes] = useState<string>('12');
  const [formPersonalRating, setFormPersonalRating] = useState<string>('');
  const [formPersonalNotes, setFormPersonalNotes] = useState<string>('');
  const [formSeasons, setFormSeasons] = useState<PersonalSeasonEntry[]>([]);

  // Watch Progress Episode Grid Modal state
  const [activeProgressId, setActiveProgressId] = useState<string | number | null>(null);
  const [activeSeasonNum, setActiveSeasonNum] = useState<number>(1);
  const [activeEpisodeRangeIdx, setActiveEpisodeRangeIdx] = useState<number>(0);

  // Confirm Dialog state (Reset / Delete)
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<PersonalAnimeItem | null>(null);
  const [confirmResetItem, setConfirmResetItem] = useState<PersonalAnimeItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const notify = useCallback(
    (msg: string) => {
      if (onShowToast) {
        onShowToast(msg);
      }
    },
    [onShowToast]
  );

  // Load items from D1 when authenticated, and migrate any unsynced guest items
  const loadPersonalItems = useCallback(async () => {
    if (!isAuthenticated) {
      setItems(readGuestPersonalAnime());
      return;
    }

    setLoading(true);
    try {
      const serverItems = await cloudflareApi.getPersonalAnimeList();
      const guestItems = readGuestPersonalAnime();
      const localOnlyGuest = guestItems.filter((g) => String(g.id).startsWith('local-'));

      if (localOnlyGuest.length > 0) {
        const existingTitles = new Set(serverItems.map((s) => s.title.toLowerCase()));
        const syncedNow: PersonalAnimeItem[] = [];
        for (const guestEntry of localOnlyGuest) {
          if (existingTitles.has(guestEntry.title.toLowerCase())) continue;
          try {
            const created = await cloudflareApi.createPersonalAnime({
              external_mal_id: guestEntry.external_mal_id,
              title: guestEntry.title,
              poster_url: guestEntry.poster_url,
              media_type: guestEntry.media_type,
              watch_language: guestEntry.watch_language,
              status: guestEntry.status,
              total_episodes: guestEntry.total_episodes,
              watched_episodes: guestEntry.watched_episodes,
              seasons: guestEntry.seasons,
              personal_rating: guestEntry.personal_rating,
              personal_notes: guestEntry.personal_notes,
            });
            syncedNow.push(created);
          } catch {
            // Keep local if sync fails
          }
        }
        const merged = [...syncedNow, ...serverItems];
        setItems(merged);
        writeGuestPersonalAnime([]);
      } else {
        setItems(serverItems);
      }
    } catch {
      // Fallback to local items if offline
      setItems(readGuestPersonalAnime());
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void loadPersonalItems();
  }, [loadPersonalItems]);

  // Debounced external anime search
  useEffect(() => {
    if (!isEditorOpen || editorMode !== 'search') return;
    const trimmed = externalSearchQuery.trim();
    if (trimmed.length < 2) {
      setExternalSearchResults([]);
      setHasSearchedExternal(false);
      return;
    }

    let cancelled = false;
    setIsSearchingExternal(true);
    const timer = window.setTimeout(async () => {
      try {
        const results = await cloudflareApi.searchExternalAnimeForTracker(trimmed);
        if (!cancelled) {
          setExternalSearchResults(results);
          setHasSearchedExternal(true);
        }
      } finally {
        if (!cancelled) {
          setIsSearchingExternal(false);
        }
      }
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [externalSearchQuery, isEditorOpen, editorMode]);

  const dashboardStats = useMemo(() => computePersonalTrackerDashboardStats(items), [items]);

  const filteredItems = useMemo(
    () =>
      filterPersonalAnimeList(items, {
        search: searchQuery,
        status: statusFilter,
        language: languageFilter,
      }),
    [items, searchQuery, statusFilter, languageFilter]
  );

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { All: items.length };
    for (const st of PERSONAL_WATCH_STATUSES) counts[st] = 0;
    for (const item of items) {
      counts[item.status] = (counts[item.status] || 0) + 1;
    }
    return counts;
  }, [items]);

  const activeProgressItem = useMemo(
    () =>
      activeProgressId !== null
        ? items.find((item) => String(item.id) === String(activeProgressId)) || null
        : null,
    [items, activeProgressId]
  );

  const activeProgressSummary = useMemo(() => {
    if (!activeProgressItem) return null;
    return computePersonalAnimeProgress(activeProgressItem, activeSeasonNum);
  }, [activeProgressItem, activeSeasonNum]);

  const openAddModal = () => {
    setEditingItem(null);
    setEditorMode('search');
    setExternalSearchQuery('');
    setExternalSearchResults([]);
    setHasSearchedExternal(false);
    setFormExternalMalId(null);
    setFormTitle('');
    setFormPosterUrl('');
    setFormMediaType('TV Series');
    setFormWatchLanguage('Japanese Sub');
    setFormStatus('Watching');
    setFormTotalEpisodes('12');
    setFormPersonalRating('');
    setFormPersonalNotes('');
    setFormSeasons([]);
    setFormError(null);
    setIsEditorOpen(true);
  };

  const openEditModal = (item: PersonalAnimeItem) => {
    setEditingItem(item);
    setEditorMode('manual');
    setFormExternalMalId(item.external_mal_id);
    setFormTitle(item.title);
    setFormPosterUrl(item.poster_url || '');
    setFormMediaType(item.media_type);
    setFormWatchLanguage(item.watch_language);
    setFormStatus(item.status);
    setFormTotalEpisodes(item.total_episodes ? String(item.total_episodes) : '');
    setFormPersonalRating(item.personal_rating !== null ? String(item.personal_rating) : '');
    setFormPersonalNotes(item.personal_notes || '');
    setFormSeasons(Array.isArray(item.seasons) ? item.seasons.map((s) => ({ ...s })) : []);
    setFormError(null);
    setIsEditorOpen(true);
  };

  const handleSelectSearchCandidate = (candidate: JikanSearchCandidate) => {
    setFormExternalMalId(candidate.external_mal_id);
    setFormTitle(candidate.title);
    setFormPosterUrl(candidate.poster_url);
    setFormMediaType(candidate.media_type);
    setFormTotalEpisodes(
      candidate.total_episodes !== null
        ? String(candidate.total_episodes)
        : candidate.media_type === 'Movie'
          ? '1'
          : '12'
    );
    setEditorMode('manual');
    setFormError(null);
  };

  const persistUpdatedItem = useCallback(
    async (updated: PersonalAnimeItem, toastMessage?: string) => {
      // Optimistically update React state immediately
      setItems((prev) =>
        prev.map((entry) => (String(entry.id) === String(updated.id) ? updated : entry))
      );
      setSyncingItemId(updated.id);

      try {
        if (isAuthenticated && !String(updated.id).startsWith('local-')) {
          const saved = await cloudflareApi.updatePersonalAnime(updated.id, {
            external_mal_id: updated.external_mal_id,
            title: updated.title,
            poster_url: updated.poster_url,
            media_type: updated.media_type,
            watch_language: updated.watch_language,
            status: updated.status,
            total_episodes: updated.total_episodes,
            watched_episodes: updated.watched_episodes,
            seasons: updated.seasons,
            personal_rating: updated.personal_rating,
            personal_notes: updated.personal_notes,
          });
          setItems((prev) =>
            prev.map((entry) => (String(entry.id) === String(updated.id) ? saved : entry))
          );
        } else {
          const res = upsertGuestPersonalAnime({
            id: updated.id,
            external_mal_id: updated.external_mal_id,
            title: updated.title,
            poster_url: updated.poster_url,
            media_type: updated.media_type,
            watch_language: updated.watch_language,
            status: updated.status,
            total_episodes: updated.total_episodes,
            watched_episodes: updated.watched_episodes,
            seasons: updated.seasons,
            personal_rating: updated.personal_rating,
            personal_notes: updated.personal_notes,
          });
          if (res.ok) {
            setItems(res.items);
          }
        }
        if (toastMessage) notify(toastMessage);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not save progress update');
      } finally {
        setSyncingItemId(null);
      }
    },
    [isAuthenticated, notify]
  );

  const handleSaveEditorForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = formTitle.trim();
    if (!cleanTitle) {
      setFormError('Please enter an anime title.');
      return;
    }

    setIsSavingForm(true);
    setFormError(null);

    const parsedTotalEps =
      formTotalEpisodes.trim() !== '' && Number(formTotalEpisodes) >= 1
        ? Math.floor(Number(formTotalEpisodes))
        : formMediaType === 'Movie'
          ? 1
          : null;

    const parsedRating =
      formPersonalRating.trim() !== '' &&
      Number(formPersonalRating) >= 1 &&
      Number(formPersonalRating) <= 10
        ? Math.round(Number(formPersonalRating) * 10) / 10
        : null;

    let watchedEpisodes = editingItem ? editingItem.watched_episodes : [];
    if (
      formStatus === 'Completed' &&
      parsedTotalEps &&
      parsedTotalEps > 0 &&
      formSeasons.length === 0 &&
      watchedEpisodes.length === 0
    ) {
      watchedEpisodes = Array.from({ length: parsedTotalEps }, (_, i) => i + 1);
    }

    const payload: PersonalAnimeInput = {
      id: editingItem?.id,
      external_mal_id: formExternalMalId,
      title: cleanTitle,
      poster_url: formPosterUrl.trim(),
      media_type: formMediaType,
      watch_language: formWatchLanguage,
      status: formStatus,
      total_episodes: parsedTotalEps,
      watched_episodes: watchedEpisodes,
      seasons: formSeasons,
      personal_rating: parsedRating,
      personal_notes: formPersonalNotes.trim(),
    };

    try {
      if (isAuthenticated) {
        if (editingItem && !String(editingItem.id).startsWith('local-')) {
          const updated = await cloudflareApi.updatePersonalAnime(editingItem.id, payload);
          setItems((prev) =>
            prev.map((item) => (String(item.id) === String(editingItem.id) ? updated : item))
          );
          notify(`Updated "${updated.title}" in your private tracker`);
        } else {
          const created = await cloudflareApi.createPersonalAnime(payload);
          setItems((prev) => [created, ...prev]);
          notify(`Added "${created.title}" to your private tracker`);
        }
      } else {
        const res = upsertGuestPersonalAnime(payload);
        if (!res.ok) {
          setFormError(res.error);
          setIsSavingForm(false);
          return;
        }
        setItems(res.items);
        notify(
          editingItem
            ? `Updated "${res.item.title}" in your private tracker`
            : `Added "${res.item.title}" to your private tracker`
        );
      }
      setIsEditorOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save entry');
    } finally {
      setIsSavingForm(false);
    }
  };

  const handleQuickPlusOneOnCard = (item: PersonalAnimeItem) => {
    const prevStatus = item.status;
    const nextItem = incrementPersonalAnimeEpisode(item);
    const nextSummary = computePersonalAnimeProgress(nextItem);
    const completedNow = prevStatus !== 'Completed' && nextItem.status === 'Completed';
    void persistUpdatedItem(
      nextItem,
      completedNow
        ? `Completed "${item.title}" (${nextSummary.totalWatchedCount}/${nextSummary.totalEpisodesCount} eps)!`
        : `${item.title}: Marked Ep ${nextSummary.totalWatchedCount} watched`
    );
  };

  const handleOpenProgressModal = (item: PersonalAnimeItem) => {
    setActiveProgressId(item.id);
    const firstSeason =
      Array.isArray(item.seasons) && item.seasons.length > 0 ? item.seasons[0].seasonNumber : 1;
    setActiveSeasonNum(firstSeason);
    setActiveEpisodeRangeIdx(0);
  };

  const handleToggleEpisodeInModal = (episodeNumber: number) => {
    if (!activeProgressItem) return;
    const prevStatus = activeProgressItem.status;
    const updated = togglePersonalEpisodeWatched(
      activeProgressItem,
      episodeNumber,
      activeSeasonNum
    );
    const completedNow = prevStatus !== 'Completed' && updated.status === 'Completed';
    void persistUpdatedItem(
      updated,
      completedNow ? `All episodes watched — status updated to Completed!` : undefined
    );
  };

  const handleMarkSeasonWatchedInModal = () => {
    if (!activeProgressItem) return;
    const updated = markPersonalSeasonWatched(activeProgressItem, activeSeasonNum);
    void persistUpdatedItem(
      updated,
      updated.status === 'Completed'
        ? `Season marked watched — "${updated.title}" is now Completed!`
        : `Marked season watched for "${updated.title}"`
    );
  };

  const handleStatusChangeInModal = (nextStatus: PersonalWatchStatus) => {
    if (!activeProgressItem) return;
    let updated: PersonalAnimeItem = {
      ...activeProgressItem,
      status: nextStatus,
      updated_at: new Date().toISOString(),
    };
    if (
      nextStatus === 'Completed' &&
      updated.seasons.length === 0 &&
      updated.total_episodes &&
      updated.total_episodes > 0 &&
      updated.watched_episodes.length < updated.total_episodes
    ) {
      updated = markPersonalSeasonWatched(updated);
    }
    void persistUpdatedItem(updated, `Status set to ${nextStatus}`);
  };

  const handleConfirmResetProgress = async () => {
    if (!confirmResetItem) return;
    const updated = resetPersonalSeasonProgress(confirmResetItem, activeSeasonNum);
    setConfirmResetItem(null);
    await persistUpdatedItem(updated, `Reset episode progress for "${updated.title}"`);
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteItem) return;
    setIsDeleting(true);
    const target = confirmDeleteItem;
    try {
      if (isAuthenticated && !String(target.id).startsWith('local-')) {
        await cloudflareApi.deletePersonalAnime(target.id);
        setItems((prev) => prev.filter((item) => String(item.id) !== String(target.id)));
      } else {
        const remaining = deleteGuestPersonalAnime(target.id);
        setItems(remaining);
      }
      if (String(activeProgressId) === String(target.id)) {
        setActiveProgressId(null);
      }
      setConfirmDeleteItem(null);
      notify(`Removed "${target.title}" from your personal tracker`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete entry');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleAddSeasonRow = () => {
    setFormSeasons((prev) => {
      const nextNum = prev.length + 1;
      return [
        ...prev,
        {
          seasonNumber: nextNum,
          title: `Season ${nextNum}`,
          totalEpisodes: 12,
          watchedEpisodes: [],
        },
      ];
    });
  };

  const handleUpdateSeasonRow = (
    idx: number,
    patch: Partial<Pick<PersonalSeasonEntry, 'title' | 'totalEpisodes'>>
  ) => {
    setFormSeasons((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, ...patch } : row))
    );
  };

  const handleRemoveSeasonRow = (idx: number) => {
    setFormSeasons((prev) =>
      prev
        .filter((_, i) => i !== idx)
        .map((row, i) => ({
          ...row,
          seasonNumber: i + 1,
        }))
    );
  };

  return (
    <div className="space-y-6">
      {/* Private Header + Add CTA + Dashboard Stats */}
      <div className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-primary)]/25 text-[var(--accent-primary)] text-[11px] font-bold">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Private • Only you can see this</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-display font-bold text-[var(--text-primary)] tracking-tight">
              Personal Anime Tracker
            </h2>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-2xl">
              Track Japanese Sub, English Dub, or any anime outside the Indian-dub catalog. Your list and notes remain strictly private to your account.
            </p>
          </div>

          <button
            type="button"
            onClick={openAddModal}
            data-testid="personal-tracker-add-btn"
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-2xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-sm font-bold transition-all shadow-sm active:scale-95 shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Anime</span>
          </button>
        </div>

        {/* Guest local storage sync prompt when logged out */}
        {!isAuthenticated && (
          <div className="mt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3">
            <div className="flex items-center gap-2.5 text-xs text-[var(--text-secondary)]">
              <CloudOff className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
              <span>
                Saved privately in this browser (<span className="font-semibold text-[var(--text-primary)]">Local Mode</span>). Sign in anytime to back up and sync across devices.
              </span>
            </div>
            {onRequireAuth && (
              <button
                type="button"
                onClick={onRequireAuth}
                className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3.5 py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--accent-soft)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] transition-colors shrink-0"
              >
                <LogIn className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>Sign In to Sync</span>
              </button>
            )}
          </div>
        )}

        {/* Quick Stats Row (Tabular Nums) */}
        <div className="mt-5 grid grid-cols-3 gap-2.5 sm:gap-4 pt-4 border-t border-[var(--border-subtle)]">
          <div className="rounded-2xl bg-[var(--bg-elevated)]/70 border border-[var(--border-subtle)] px-3.5 py-3">
            <span className="block text-[11px] font-semibold text-[var(--text-muted)]">
              Total Anime
            </span>
            <span
              data-testid="stat-total-anime"
              className="mt-0.5 block text-lg sm:text-2xl font-display font-bold text-[var(--text-primary)] tabular-nums"
            >
              {dashboardStats.totalAnime}
            </span>
          </div>
          <div className="rounded-2xl bg-[var(--bg-elevated)]/70 border border-[var(--border-subtle)] px-3.5 py-3">
            <span className="block text-[11px] font-semibold text-[var(--text-muted)]">
              Completed
            </span>
            <span
              data-testid="stat-completed-anime"
              className="mt-0.5 block text-lg sm:text-2xl font-display font-bold text-emerald-500 tabular-nums"
            >
              {dashboardStats.completedAnime}
            </span>
          </div>
          <div className="rounded-2xl bg-[var(--bg-elevated)]/70 border border-[var(--border-subtle)] px-3.5 py-3">
            <span className="block text-[11px] font-semibold text-[var(--text-muted)]">
              Episodes Watched
            </span>
            <span
              data-testid="stat-episodes-watched"
              className="mt-0.5 block text-lg sm:text-2xl font-display font-bold text-[var(--accent-primary)] tabular-nums"
            >
              {dashboardStats.totalEpisodesWatched}
            </span>
          </div>
        </div>
      </div>

      {/* Filters & Search Bar */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search your private anime list..."
              aria-label="Search your private anime list"
              className="w-full min-h-[44px] pl-10 pr-9 py-2.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Language Filter Selector */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 sm:pb-0">
            {(['All', ...PERSONAL_WATCH_LANGUAGES] as const).map((lang) => {
              const active = languageFilter === lang;
              return (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setLanguageFilter(lang)}
                  className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap border transition-all ${
                    active
                      ? 'bg-[var(--accent-soft)] border-[var(--accent-primary)]/40 text-[var(--accent-primary)]'
                      : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {lang === 'All' ? 'All Languages' : lang}
                </button>
              );
            })}
          </div>
        </div>

        {/* Status Filter Pills */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {(['All', ...PERSONAL_WATCH_STATUSES] as const).map((status) => {
            const active = statusFilter === status;
            const count = statusCounts[status] ?? 0;
            return (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap border transition-all ${
                  active
                    ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-sm'
                    : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{status}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                    active
                      ? 'bg-black/20 text-[var(--accent-on-primary)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Anime Cards Grid or Empty State */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-3 text-[var(--text-muted)]">
          <Loader2 className="w-7 h-7 animate-spin text-[var(--accent-primary)]" />
          <p className="text-sm font-medium">Loading your private anime tracker...</p>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 sm:p-12 text-center max-w-xl mx-auto my-4">
          <div className="w-14 h-14 rounded-2xl bg-[var(--accent-soft)] border border-[var(--accent-primary)]/25 flex items-center justify-center mx-auto mb-4">
            <Lock className="w-6 h-6 text-[var(--accent-primary)]" />
          </div>
          <h3 className="text-lg sm:text-xl font-display font-bold text-[var(--text-primary)] mb-2">
            {items.length === 0
              ? 'Your Private Personal Tracker is Empty'
              : 'No Matching Personal Anime'}
          </h3>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed mb-6">
            {items.length === 0
              ? 'Log Japanese Sub, English Dub, or non-Indian-dubbed anime here. Auto-fill from MyAnimeList in one tap or add custom series manually.'
              : 'Try clearing your search query or switching the status/language filter pills.'}
          </p>
          {items.length === 0 ? (
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-3 rounded-2xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-sm font-bold transition-all shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>Add Your First Anime</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setStatusFilter('All');
                setLanguageFilter('All');
              }}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-2xl bg-[var(--bg-elevated)] hover:bg-[var(--accent-soft)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] transition-colors"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredItems.map((item) => {
            const progress = computePersonalAnimeProgress(item);
            const isSyncing = String(syncingItemId) === String(item.id);
            const canIncrement =
              !progress.isFullyWatched || !item.total_episodes || item.total_episodes <= 0;

            return (
              <div
                key={item.id}
                data-testid="personal-anime-card"
                className="group rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-primary)]/40 p-4 flex flex-col justify-between gap-4 transition-all shadow-sm"
              >
                <div className="flex gap-3.5">
                  {/* Poster thumbnail */}
                  <button
                    type="button"
                    onClick={() => handleOpenProgressModal(item)}
                    className="relative w-20 h-28 sm:w-24 sm:h-32 rounded-xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0 text-left focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                    aria-label={`Open watch progress for ${item.title}`}
                  >
                    {item.poster_url ? (
                      <OptimizedImage
                        src={item.poster_url}
                        alt={item.title}
                        width={160}
                        height={224}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center text-[var(--text-muted)]">
                        {item.media_type === 'Movie' ? (
                          <Film className="w-6 h-6 mb-1 opacity-60" />
                        ) : (
                          <Tv className="w-6 h-6 mb-1 opacity-60" />
                        )}
                        <span className="text-[10px] font-semibold line-clamp-2">{item.title}</span>
                      </div>
                    )}
                  </button>

                  {/* Title, Unboxed Metadata, and Progress Bar */}
                  <div className="flex-1 min-w-0 flex flex-col justify-between">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => handleOpenProgressModal(item)}
                          className="text-left text-base font-display font-bold text-[var(--text-primary)] hover:text-[var(--accent-primary)] line-clamp-1 transition-colors"
                        >
                          {item.title}
                        </button>
                        {item.personal_rating !== null && (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-500 shrink-0 tabular-nums">
                            <Star className="w-3.5 h-3.5 fill-amber-500" />
                            {item.personal_rating}
                          </span>
                        )}
                      </div>

                      {/* Clean unboxed inline metadata line (Zero badge soup) */}
                      <p className="mt-1 text-xs font-medium text-[var(--text-secondary)] truncate">
                        <span
                          className={
                            item.status === 'Completed'
                              ? 'text-emerald-500 font-bold'
                              : item.status === 'Watching'
                                ? 'text-[var(--accent-primary)] font-bold'
                                : 'text-[var(--text-secondary)] font-semibold'
                          }
                        >
                          {item.status}
                        </span>
                        <span className="mx-1.5 text-[var(--text-muted)]">•</span>
                        <span>{item.watch_language}</span>
                        <span className="mx-1.5 text-[var(--text-muted)]">•</span>
                        <span className="text-[var(--text-muted)]">{item.media_type}</span>
                      </p>

                      {item.personal_notes && (
                        <p className="mt-1.5 text-xs text-[var(--text-muted)] line-clamp-1 italic">
                          “{item.personal_notes}”
                        </p>
                      )}
                    </div>

                    {/* Episode Progress Bar */}
                    <div className="mt-3 space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-semibold tabular-nums">
                        <span className="text-[var(--text-primary)]">
                          {progress.totalWatchedCount} /{' '}
                          {item.total_episodes ? item.total_episodes : progress.totalEpisodesCount} Ep
                        </span>
                        <span className="text-[var(--text-muted)]">
                          {progress.percentComplete}%
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            item.status === 'Completed'
                              ? 'bg-emerald-500'
                              : 'bg-[var(--accent-primary)]'
                          }`}
                          style={{ width: `${progress.percentComplete}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Action Footer Row (44px+ Mobile Touch Targets) */}
                <div className="flex items-center gap-2 pt-3 border-t border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => handleOpenProgressModal(item)}
                    data-testid={`open-episode-grid-${item.id}`}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--accent-soft)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    <span>Episodes</span>
                  </button>

                  <button
                    type="button"
                    disabled={!canIncrement || isSyncing}
                    onClick={() => handleQuickPlusOneOnCard(item)}
                    data-testid={`quick-plus-one-${item.id}`}
                    className={`inline-flex items-center justify-center gap-1 min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-bold tabular-nums transition-all ${
                      !canIncrement
                        ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 cursor-default'
                        : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] active:scale-95 shadow-sm'
                    }`}
                  >
                    {!canIncrement ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Done</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        <span>1 Ep</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => openEditModal(item)}
                    aria-label={`Edit ${item.title}`}
                    className="inline-flex items-center justify-center min-w-[42px] min-h-[42px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--accent-soft)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirmDeleteItem(item)}
                    aria-label={`Delete ${item.title}`}
                    className="inline-flex items-center justify-center min-w-[42px] min-h-[42px] rounded-xl bg-[var(--bg-elevated)] hover:bg-rose-500/15 border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-rose-500 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* =====================================================================
          WATCH PROGRESS EPISODE GRID MODAL (Matches AnimeDetailPage.tsx Style)
         ===================================================================== */}
      {activeProgressItem && activeProgressSummary && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Watch Progress for ${activeProgressItem.title}`}
        >
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-2xl space-y-5">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                {activeProgressItem.poster_url && (
                  <img
                    src={activeProgressItem.poster_url}
                    alt={activeProgressItem.title}
                    referrerPolicy="no-referrer"
                    className="w-12 h-16 rounded-xl object-cover border border-[var(--border-subtle)] shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--accent-primary)]">
                    <Lock className="w-3 h-3" />
                    Private Watch Progress
                  </span>
                  <h3 className="text-lg sm:text-xl font-display font-bold text-[var(--text-primary)] truncate">
                    {activeProgressItem.title}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {activeProgressItem.watch_language} • {activeProgressItem.media_type}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveProgressId(null)}
                aria-label="Close watch progress modal"
                className="min-w-[40px] min-h-[40px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--accent-soft)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Watch Progress Summary Box (Matching AnimeDetailPage Watch Progress Tab) */}
            <div className="bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-2xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="shrink-0">
                  <span className="text-xs text-[var(--text-muted)] block mb-1">
                    {activeProgressItem.seasons.length > 1
                      ? `${activeProgressSummary.activeSeasonTitle} Progress`
                      : 'Watch Progress'}
                  </span>
                  <div className="flex items-baseline gap-2 whitespace-nowrap">
                    <span
                      data-testid="modal-progress-count"
                      className="text-xl font-display font-bold text-[var(--text-primary)] tabular-nums whitespace-nowrap"
                    >
                      {activeProgressSummary.activeSeasonWatchedCount} /{' '}
                      {activeProgressSummary.activeSeasonTotalEpisodes} Episodes
                    </span>
                    <span className="text-xs font-bold text-[var(--accent-primary)] tabular-nums whitespace-nowrap">
                      • {activeProgressSummary.percentComplete}%
                    </span>
                  </div>
                </div>

                {/* Status Selector Dropdown + Action Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Watch status"
                    data-testid="modal-status-select"
                    value={activeProgressItem.status}
                    onChange={(e) =>
                      handleStatusChangeInModal(e.target.value as PersonalWatchStatus)
                    }
                    className="min-h-[40px] px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                  >
                    {PERSONAL_WATCH_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>

                  {activeProgressSummary.activeSeasonWatchedCount <
                    activeProgressSummary.activeSeasonTotalEpisodes && (
                    <button
                      type="button"
                      onClick={() =>
                        handleToggleEpisodeInModal(activeProgressSummary.nextUnwatchedEpisode)
                      }
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm tabular-nums"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>+1 Watched (Ep {activeProgressSummary.nextUnwatchedEpisode})</span>
                    </button>
                  )}

                  {activeProgressSummary.activeSeasonWatchedCount <
                    activeProgressSummary.activeSeasonTotalEpisodes && (
                    <button
                      type="button"
                      data-testid="mark-season-watched-btn"
                      onClick={handleMarkSeasonWatchedInModal}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--accent-soft)] hover:bg-[var(--accent-primary)] text-[var(--accent-primary)] hover:text-[var(--accent-on-primary)] border border-[var(--accent-primary)]/30 text-xs font-bold transition-all flex items-center gap-1.5"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Mark Season Watched</span>
                    </button>
                  )}

                  {activeProgressSummary.activeSeasonWatchedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setConfirmResetItem(activeProgressItem)}
                      className="min-h-[40px] px-3 py-2 rounded-xl bg-[var(--bg-surface)] hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-500 border border-[var(--border-subtle)] text-xs font-bold transition-all flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Progress Bar */}
              <div className="w-full h-2.5 bg-[var(--bg-surface)] rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    activeProgressItem.status === 'Completed'
                      ? 'bg-emerald-500'
                      : 'bg-[var(--accent-primary)]'
                  }`}
                  style={{ width: `${activeProgressSummary.percentComplete}%` }}
                />
              </div>

              {/* Auto-Sync Completed Notice */}
              {activeProgressItem.status === 'Completed' && (
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-500">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    All episodes completed! Status synced to Completed (you can change it anytime above).
                  </span>
                </div>
              )}
            </div>

            {/* Multi-Season Selector Pills (if entry has multiple seasons) */}
            {activeProgressItem.seasons.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {activeProgressItem.seasons.map((season) => {
                  const isCurrent = season.seasonNumber === activeProgressSummary.activeSeasonNumber;
                  return (
                    <button
                      key={season.seasonNumber}
                      type="button"
                      onClick={() => {
                        setActiveSeasonNum(season.seasonNumber);
                        setActiveEpisodeRangeIdx(0);
                      }}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap border transition-all flex items-center gap-2 ${
                        isCurrent
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] shadow-sm'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span>{season.title}</span>
                      <span className="text-[10px] opacity-80 tabular-nums">
                        {season.watchedEpisodes.length}/{season.totalEpisodes}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Episode Range Chunk Pills for 50+ Episode Series */}
            {(() => {
              const totalSeasonEps = activeProgressSummary.activeSeasonTotalEpisodes;
              const rangeChunks: Array<{ label: string; start: number; end: number }> = [];
              if (totalSeasonEps > EPISODE_CHUNK_SIZE) {
                for (let start = 1; start <= totalSeasonEps; start += EPISODE_CHUNK_SIZE) {
                  const end = Math.min(totalSeasonEps, start + EPISODE_CHUNK_SIZE - 1);
                  rangeChunks.push({ label: `${start}–${end}`, start, end });
                }
              }
              const currentChunk = rangeChunks[activeEpisodeRangeIdx] || {
                start: 1,
                end: totalSeasonEps,
              };
              const visibleEpisodes = Array.from(
                { length: Math.max(0, currentChunk.end - currentChunk.start + 1) },
                (_, idx) => currentChunk.start + idx
              );
              const watchedSet = new Set(activeProgressSummary.activeSeasonWatchedEpisodes);

              return (
                <div className="space-y-3">
                  {rangeChunks.length > 1 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                      {rangeChunks.map((chunk, idx) => (
                        <button
                          key={chunk.label}
                          type="button"
                          onClick={() => setActiveEpisodeRangeIdx(idx)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap border transition-all tabular-nums ${
                            activeEpisodeRangeIdx === idx
                              ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] border-[var(--accent-primary)]/40'
                              : 'bg-[var(--bg-elevated)] text-[var(--text-muted)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          Ep {chunk.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Tappable Purple Episode Number Grid */}
                  <div className="grid grid-cols-5 sm:grid-cols-8 md:grid-cols-10 gap-2 max-h-[300px] overflow-y-auto pr-1">
                    {visibleEpisodes.map((ep) => {
                      const isWatched = watchedSet.has(ep);
                      return (
                        <button
                          key={ep}
                          type="button"
                          onClick={() => handleToggleEpisodeInModal(ep)}
                          aria-pressed={isWatched}
                          aria-label={`Episode ${ep}${isWatched ? ', watched' : ', unwatched'}`}
                          className={`h-11 rounded-xl font-mono text-xs font-bold flex items-center justify-center gap-1 border transition-all select-none active:scale-95 tabular-nums ${
                            isWatched
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] shadow-sm'
                              : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {isWatched && <Check className="w-3 h-3 shrink-0" />}
                          <span>{ep}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Modal Footer: Edit Details / Delete / Done */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[var(--border-subtle)]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = activeProgressItem;
                    setActiveProgressId(null);
                    openEditModal(target);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--accent-soft)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] transition-colors"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit Details</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteItem(activeProgressItem)}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-rose-500/15 border border-[var(--border-subtle)] text-xs font-bold text-rose-500 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setActiveProgressId(null)}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-xs font-bold transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          ADD / EDIT PERSONAL ANIME MODAL (Quick Search Tab + Manual Add Tab)
         ===================================================================== */}
      {isEditorOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editingItem ? `Edit ${editingItem.title}` : 'Add Personal Anime'}
        >
          <div className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--accent-primary)]">
                  <Lock className="w-3 h-3" />
                  Strictly Private Entry
                </span>
                <h3 className="text-lg sm:text-xl font-display font-bold text-[var(--text-primary)]">
                  {editingItem ? 'Edit Personal Anime' : 'Add to Personal Tracker'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsEditorOpen(false)}
                aria-label="Close modal"
                className="min-w-[40px] min-h-[40px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--accent-soft)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Segmented Mode Tabs: Quick Search vs Manual Add */}
            {!editingItem && (
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => setEditorMode('search')}
                  className={`min-h-[40px] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                    editorMode === 'search'
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Quick Search (Auto-Fill)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditorMode('manual')}
                  data-testid="switch-to-manual-tab"
                  className={`min-h-[40px] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                    editorMode === 'manual'
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Manual Entry</span>
                </button>
              </div>
            )}

            {editorMode === 'search' && !editingItem ? (
              <div className="space-y-4">
                <div className="relative">
                  <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={externalSearchQuery}
                    onChange={(e) => setExternalSearchQuery(e.target.value)}
                    placeholder="Search any anime (e.g., Frieren, Bocchi the Rock, Monster)..."
                    autoFocus
                    className="w-full min-h-[46px] pl-10 pr-4 py-2.5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>

                {isSearchingExternal ? (
                  <div className="py-10 flex flex-col items-center justify-center gap-2 text-[var(--text-muted)]">
                    <Loader2 className="w-5 h-5 animate-spin text-[var(--accent-primary)]" />
                    <span className="text-xs font-medium">Searching MyAnimeList / AniList...</span>
                  </div>
                ) : externalSearchResults.length > 0 ? (
                  <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                    {externalSearchResults.map((candidate, idx) => (
                      <div
                        key={`${candidate.external_mal_id || idx}-${candidate.title}`}
                        className="flex items-center justify-between gap-3 p-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 hover:border-[var(--accent-primary)]/40 transition-all"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {candidate.poster_url ? (
                            <img
                              src={candidate.poster_url}
                              alt={candidate.title}
                              referrerPolicy="no-referrer"
                              className="w-11 h-16 rounded-lg object-cover shrink-0 border border-[var(--border-subtle)]"
                            />
                          ) : (
                            <div className="w-11 h-16 rounded-lg bg-[var(--bg-surface)] flex items-center justify-center shrink-0">
                              <Tv className="w-4 h-4 text-[var(--text-muted)]" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[var(--text-primary)] truncate">
                              {candidate.title}
                            </p>
                            <p className="text-xs text-[var(--text-secondary)]">
                              {candidate.media_type}
                              {candidate.total_episodes
                                ? ` • ${candidate.total_episodes} eps`
                                : ''}
                              {candidate.year ? ` • ${candidate.year}` : ''}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleSelectSearchCandidate(candidate)}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-xs font-bold shrink-0 transition-colors"
                        >
                          Select
                        </button>
                      </div>
                    ))}
                  </div>
                ) : hasSearchedExternal ? (
                  <div className="py-8 text-center space-y-3">
                    <p className="text-xs text-[var(--text-secondary)]">
                      No external matches found for "{externalSearchQuery}".
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setFormTitle(externalSearchQuery.trim());
                        setEditorMode('manual');
                      }}
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-primary)] text-xs font-bold"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Add "{externalSearchQuery.trim()}" Manually</span>
                    </button>
                  </div>
                ) : (
                  <div className="py-6 text-center space-y-2 text-xs text-[var(--text-muted)]">
                    <p>
                      Type an anime title above to auto-fill its poster, format, and total episodes.
                    </p>
                    <button
                      type="button"
                      onClick={() => setEditorMode('manual')}
                      className="text-[var(--accent-primary)] font-bold hover:underline"
                    >
                      Or switch to Manual Entry →
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <form onSubmit={handleSaveEditorForm} className="space-y-4">
                {formError && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs font-semibold text-rose-500">
                    {formError}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5">
                    Anime Title *
                  </label>
                  <input
                    type="text"
                    required
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="e.g., Bocchi the Rock!"
                    data-testid="personal-form-title"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5">
                      Watch Language
                    </label>
                    <select
                      value={formWatchLanguage}
                      onChange={(e) =>
                        setFormWatchLanguage(e.target.value as PersonalWatchLanguage)
                      }
                      data-testid="personal-form-language"
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)]"
                    >
                      {PERSONAL_WATCH_LANGUAGES.map((lang) => (
                        <option key={lang} value={lang}>
                          {lang}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5">
                      Watch Status
                    </label>
                    <select
                      value={formStatus}
                      onChange={(e) => setFormStatus(e.target.value as PersonalWatchStatus)}
                      data-testid="personal-form-status"
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)]"
                    >
                      {PERSONAL_WATCH_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5">
                      Media Type
                    </label>
                    <select
                      value={formMediaType}
                      onChange={(e) => setFormMediaType(e.target.value as PersonalMediaType)}
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)]"
                    >
                      {PERSONAL_MEDIA_TYPES.map((mt) => (
                        <option key={mt} value={mt}>
                          {mt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5">
                      Total Episodes
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      value={formTotalEpisodes}
                      onChange={(e) => setFormTotalEpisodes(e.target.value)}
                      placeholder="12"
                      data-testid="personal-form-episodes"
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5">
                      Personal Rating (1–10, Optional)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      step="0.5"
                      value={formPersonalRating}
                      onChange={(e) => setFormPersonalRating(e.target.value)}
                      placeholder="e.g., 9.5"
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] tabular-nums"
                    />
                  </div>
                </div>

                {/* Optional Multi-Season Breakdown */}
                <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--text-secondary)]">
                      Multi-Season Breakdown (Optional)
                    </span>
                    <button
                      type="button"
                      onClick={handleAddSeasonRow}
                      className="inline-flex items-center gap-1 text-xs font-bold text-[var(--accent-primary)] hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Season</span>
                    </button>
                  </div>

                  {formSeasons.length > 0 && (
                    <div className="space-y-2">
                      {formSeasons.map((season, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <input
                            type="text"
                            value={season.title}
                            onChange={(e) =>
                              handleUpdateSeasonRow(idx, { title: e.target.value })
                            }
                            placeholder={`Season ${idx + 1}`}
                            className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                          />
                          <input
                            type="number"
                            min={1}
                            max={2000}
                            value={season.totalEpisodes}
                            onChange={(e) =>
                              handleUpdateSeasonRow(idx, {
                                totalEpisodes: Math.max(1, Number(e.target.value) || 12),
                              })
                            }
                            className="w-24 min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={() => handleRemoveSeasonRow(idx)}
                            aria-label={`Remove ${season.title}`}
                            className="p-2 text-[var(--text-muted)] hover:text-rose-500"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5">
                    Poster Image URL (Optional)
                  </label>
                  <input
                    type="url"
                    value={formPosterUrl}
                    onChange={(e) => setFormPosterUrl(e.target.value)}
                    placeholder="https://cdn.myanimelist.net/images/anime/..."
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5">
                    Private Notes (Optional)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={formPersonalNotes}
                    onChange={(e) => setFormPersonalNotes(e.target.value)}
                    placeholder="Favorite episodes, where you're watching, or personal thoughts..."
                    className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] resize-none focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsEditorOpen(false)}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-secondary)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingForm}
                    data-testid="personal-form-submit"
                    className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-xs font-bold transition-all shadow-sm disabled:opacity-50"
                  >
                    {isSavingForm && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{editingItem ? 'Save Changes' : 'Add to Personal Tracker'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Confirm Reset Episode Progress Dialog */}
      <ConfirmDialog
        open={Boolean(confirmResetItem)}
        title="Reset Episode Progress?"
        description={
          confirmResetItem
            ? `This will clear all watched episodes for "${confirmResetItem.title}".`
            : ''
        }
        confirmLabel="Reset Progress"
        cancelLabel="Keep Progress"
        destructive
        onConfirm={() => void handleConfirmResetProgress()}
        onCancel={() => setConfirmResetItem(null)}
      />

      {/* Confirm Delete Personal Anime Entry Dialog */}
      <ConfirmDialog
        open={Boolean(confirmDeleteItem)}
        title="Remove from Personal Tracker?"
        description={
          confirmDeleteItem
            ? `Are you sure you want to delete "${confirmDeleteItem.title}" from your private tracker?`
            : ''
        }
        confirmLabel="Delete Entry"
        cancelLabel="Cancel"
        destructive
        loading={isDeleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setConfirmDeleteItem(null)}
      />
    </div>
  );
};
