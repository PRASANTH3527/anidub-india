import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Lock,
  Plus,
  Search,
  Check,
  RotateCcw,
  Trash2,
  Edit3,
  Star,
  Tv,
  Film,
  Layers,
  X,
  CheckCircle2,
  Loader2,
  CloudOff,
  LogIn,
  Upload,
  Link2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { cloudflareApi } from '../services/cloudflareApi';
import { uploadPersonalTrackerPoster } from '../utils/personalPosterHelper';
import type { TrackerSuggestionItem } from '../utils/communityCatalog';
import { isImgbbUrl } from '../utils/imgbb';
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
  type PersonalAnimeInput,
  type PersonalAnimeItem,
  type PersonalMediaType,
  type PersonalSeasonEntry,
  type PersonalWatchLanguage,
  type PersonalWatchStatus,
} from '../utils/personalAnimeTracker';
import { ConfirmDialog } from './ui/EclipseState';

interface PersonalAnimeTrackerViewProps {
  isAuthenticated?: boolean;
  onRequireAuth?: () => void;
  onShowToast?: (message: string) => void;
}

const EPISODE_CHUNK_SIZE = 50;

/**
 * Sleek stylized fallback poster card with initials and media type badge when poster URL is blank or fails to load.
 */
const PersonalPosterImage: React.FC<{
  src?: string;
  title: string;
  mediaType: string;
  className?: string;
}> = ({ src, title, mediaType, className = '' }) => {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);
  const initials =
    (title || 'Anime')
      .replace(/[^a-zA-Z0-9]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase() || 'AN';

  if (!src || hasError) {
    return (
      <div
        className={`w-full h-full flex flex-col items-center justify-between p-2.5 bg-gradient-to-br from-indigo-950/80 via-purple-950/90 to-slate-900 border border-[var(--accent-primary)]/30 text-white ${className}`}
      >
        <span className="px-1.5 py-0.5 rounded-md bg-[var(--accent-primary)]/30 text-[9px] font-extrabold uppercase tracking-wider text-purple-200 self-start">
          {mediaType === 'Movie'
            ? 'Movie'
            : mediaType === 'OVA'
              ? 'OVA'
              : mediaType === 'Special'
                ? 'Special'
                : 'TV'}
        </span>
        <div className="flex flex-col items-center justify-center my-auto">
          <span className="text-lg sm:text-xl font-display font-black tracking-tight text-purple-100">
            {initials}
          </span>
          <span className="text-[10px] font-semibold text-purple-300/80 line-clamp-2 text-center mt-1">
            {title}
          </span>
        </div>
        <div className="w-full text-center">
          <span className="text-[8px] font-bold text-[var(--accent-primary)] uppercase tracking-widest">
            AniDub
          </span>
        </div>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={title}
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={`w-full h-full object-cover ${className}`}
    />
  );
};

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

  // Add / Edit Manual Modal state
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<PersonalAnimeItem | null>(null);
  const [isSavingForm, setIsSavingForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Manual Form fields
  const [formTitle, setFormTitle] = useState('');
  const [formPosterUrl, setFormPosterUrl] = useState('');
  const [formMediaType, setFormMediaType] = useState<PersonalMediaType>('TV Series');
  const [formWatchLanguage, setFormWatchLanguage] = useState<PersonalWatchLanguage>('Japanese Sub');
  const [formStatus, setFormStatus] = useState<PersonalWatchStatus>('Watching');
  const [formTotalEpisodes, setFormTotalEpisodes] = useState<string>('12');
  const [formPersonalRating, setFormPersonalRating] = useState<string>('');
  const [formPersonalNotes, setFormPersonalNotes] = useState<string>('');
  const [formSeasons, setFormSeasons] = useState<PersonalSeasonEntry[]>([]);

  // D1-only catalog autocomplete + ImgBB gallery upload + optional manual URL state
  const [catalogSuggestions, setCatalogSuggestions] = useState<TrackerSuggestionItem[]>([]);
  const [isSearchingCatalog, setIsSearchingCatalog] = useState(false);
  const [catalogSearchError, setCatalogSearchError] = useState<string | null>(null);
  const [showCatalogDropdown, setShowCatalogDropdown] = useState(false);
  const [catalogHasSearched, setCatalogHasSearched] = useState(false);
  const [showManualPosterUrl, setShowManualPosterUrl] = useState(false);
  const [isUploadingPoster, setIsUploadingPoster] = useState(false);
  const [posterUploadNotice, setPosterUploadNotice] = useState<string | null>(null);
  const [posterUploadError, setPosterUploadError] = useState<string | null>(null);
  const skipNextAutoSearchRef = useRef(false);
  const catalogAbortRef = useRef<AbortController | null>(null);
  const posterFileInputRef = useRef<HTMLInputElement | null>(null);
  const posterUploadSeqRef = useRef(0);
  const persistSeqRef = useRef<Record<string, number>>({});

  // Watch Progress Episode Grid Modal state
  const [activeProgressId, setActiveProgressId] = useState<string | number | null>(null);
  const [activeSeasonNum, setActiveSeasonNum] = useState<number>(1);
  const [activeEpisodeRangeIdx, setActiveEpisodeRangeIdx] = useState<number>(0);

  // Confirm Dialog state (Reset / Delete)
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<PersonalAnimeItem | null>(null);
  const [confirmResetItem, setConfirmResetItem] = useState<PersonalAnimeItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [poppedItemId, setPoppedItemId] = useState<string | number | null>(null);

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

  const resetPosterHelperState = useCallback(() => {
    catalogAbortRef.current?.abort();
    catalogAbortRef.current = null;
    posterUploadSeqRef.current += 1;
    setCatalogSuggestions([]);
    setIsSearchingCatalog(false);
    setCatalogSearchError(null);
    setShowCatalogDropdown(false);
    setCatalogHasSearched(false);
    setShowManualPosterUrl(false);
    setIsUploadingPoster(false);
    setPosterUploadNotice(null);
    setPosterUploadError(null);
  }, []);

  const runCatalogSuggestionSearch = useCallback(async (rawQuery: string) => {
    const query = rawQuery.trim();
    if (query.length < 2) {
      catalogAbortRef.current?.abort();
      setCatalogSuggestions([]);
      setCatalogSearchError(null);
      setShowCatalogDropdown(false);
      setCatalogHasSearched(false);
      setIsSearchingCatalog(false);
      return;
    }

    catalogAbortRef.current?.abort();
    const controller = new AbortController();
    catalogAbortRef.current = controller;

    setIsSearchingCatalog(true);
    setCatalogSearchError(null);
    setShowCatalogDropdown(true);

    try {
      const results = await cloudflareApi.getTrackerSuggestions(query, controller.signal);
      if (controller.signal.aborted) return;
      setCatalogSuggestions(results);
      setCatalogHasSearched(true);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      setCatalogSuggestions([]);
      setCatalogHasSearched(true);
      setCatalogSearchError(
        err instanceof Error
          ? err.message
          : 'Catalog suggestions are unavailable right now. You can still enter details manually.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setIsSearchingCatalog(false);
      }
    }
  }, []);

  // Debounced (250ms) D1-only catalog suggestions when the user types in Anime Title
  useEffect(() => {
    if (!isEditorOpen) return;
    if (skipNextAutoSearchRef.current) {
      skipNextAutoSearchRef.current = false;
      return;
    }

    const trimmed = formTitle.trim();
    if (trimmed.length < 2) {
      catalogAbortRef.current?.abort();
      setCatalogSuggestions([]);
      setCatalogSearchError(null);
      setShowCatalogDropdown(false);
      setCatalogHasSearched(false);
      setIsSearchingCatalog(false);
      return;
    }

    const timer = window.setTimeout(() => {
      void runCatalogSuggestionSearch(trimmed);
    }, 250);

    return () => {
      window.clearTimeout(timer);
    };
  }, [formTitle, isEditorOpen, runCatalogSuggestionSearch]);

  // Abort any in-flight suggestion lookup when the modal closes or unmounts
  useEffect(() => {
    if (!isEditorOpen) {
      catalogAbortRef.current?.abort();
    }
    return () => {
      catalogAbortRef.current?.abort();
    };
  }, [isEditorOpen]);

  const handleSelectCatalogSuggestion = (suggestion: TrackerSuggestionItem) => {
    skipNextAutoSearchRef.current = true;
    setFormTitle(suggestion.title);
    if (suggestion.poster_url) {
      setFormPosterUrl(suggestion.poster_url);
    }
    const matchedMediaType = PERSONAL_MEDIA_TYPES.find(
      (t) => t.toLowerCase() === (suggestion.type || '').toLowerCase()
    );
    if (matchedMediaType) {
      setFormMediaType(matchedMediaType);
    }
    if (suggestion.total_episodes && suggestion.total_episodes >= 1) {
      setFormTotalEpisodes(String(suggestion.total_episodes));
    } else if (matchedMediaType === 'Movie') {
      setFormTotalEpisodes('1');
    }
    setShowCatalogDropdown(false);
    setCatalogSearchError(null);
    setPosterUploadError(null);
    setPosterUploadNotice(
      suggestion.source === 'official'
        ? 'Auto-filled from Official Catalog'
        : 'Auto-filled from Community Catalog'
    );
  };

  const handleGalleryPosterSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const seq = ++posterUploadSeqRef.current;
    setIsUploadingPoster(true);
    setPosterUploadError(null);
    setPosterUploadNotice(null);

    try {
      const hostedUrl = await uploadPersonalTrackerPoster(file, { isAuthenticated });
      if (posterUploadSeqRef.current !== seq) return;
      setFormPosterUrl(hostedUrl);
      setPosterUploadNotice('Poster uploaded to ImgBB');
    } catch (err) {
      if (posterUploadSeqRef.current !== seq) return;
      setPosterUploadError(
        err instanceof Error ? err.message : 'Failed to upload poster to ImgBB. Please try again.'
      );
    } finally {
      if (posterUploadSeqRef.current === seq) {
        setIsUploadingPoster(false);
      }
    }
  };

  const handleRemovePoster = () => {
    setFormPosterUrl('');
    setPosterUploadNotice(null);
    setPosterUploadError(null);
  };

  const openAddModal = () => {
    resetPosterHelperState();
    skipNextAutoSearchRef.current = true;
    setEditingItem(null);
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
    resetPosterHelperState();
    skipNextAutoSearchRef.current = true;
    setEditingItem(item);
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

  const persistUpdatedItem = useCallback(
    async (updated: PersonalAnimeItem, toastMessage?: string) => {
      const key = String(updated.id);
      const seq = (persistSeqRef.current[key] ?? 0) + 1;
      persistSeqRef.current[key] = seq;

      setItems((prev) =>
        prev.map((entry) => (String(entry.id) === key ? updated : entry))
      );
      setSyncingItemId(updated.id);

      try {
        if (isAuthenticated && !key.startsWith('local-')) {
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
          // Only apply server response if no newer local toggle superseded this request
          if (persistSeqRef.current[key] === seq) {
            setItems((prev) =>
              prev.map((entry) => (String(entry.id) === key ? saved : entry))
            );
          }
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
          if (res.ok && persistSeqRef.current[key] === seq) {
            setItems(res.items);
          }
        }
        if (toastMessage) notify(toastMessage);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not save progress update');
      } finally {
        if (persistSeqRef.current[key] === seq) {
          setSyncingItemId(null);
        }
      }
    },
    [isAuthenticated, notify]
  );

  const handleSaveEditorForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUploadingPoster) return;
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
      external_mal_id: editingItem?.external_mal_id || null,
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
        } else {
          const created = await cloudflareApi.createPersonalAnime(payload);
          setItems((prev) => [created, ...prev.filter((i) => String(i.id) !== String(editingItem?.id))]);
        }
      } else {
        const res = upsertGuestPersonalAnime(payload);
        if (res.ok) {
          setItems(res.items);
        } else {
          setFormError(res.error);
          setIsSavingForm(false);
          return;
        }
      }

      setIsEditorOpen(false);
      notify(editingItem ? `Updated "${cleanTitle}"` : `Added "${cleanTitle}" to Personal Tracker`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save anime entry');
    } finally {
      setIsSavingForm(false);
    }
  };

  const handleOpenProgressModal = (item: PersonalAnimeItem) => {
    setActiveProgressId(item.id);
    if (item.seasons.length > 0) {
      setActiveSeasonNum(item.seasons[0].seasonNumber);
    } else {
      setActiveSeasonNum(1);
    }
    setActiveEpisodeRangeIdx(0);
  };

  const handleQuickPlusOneOnCard = async (item: PersonalAnimeItem) => {
    setPoppedItemId(item.id);
    const updated = incrementPersonalAnimeEpisode(item);
    await persistUpdatedItem(updated, `Advanced 1 episode on "${item.title}"`);
  };

  const handleToggleEpisodeInModal = async (seasonNum: number, epNum: number) => {
    if (!activeProgressItem) return;
    const updated = togglePersonalEpisodeWatched(activeProgressItem, epNum, seasonNum);
    setActiveProgressId(updated.id);
    await persistUpdatedItem(updated);
  };

  const handleMarkSeasonWatchedInModal = async () => {
    if (!activeProgressItem) return;
    const targetSeason = activeProgressSummary?.activeSeasonNumber ?? activeSeasonNum;
    const updated = markPersonalSeasonWatched(activeProgressItem, targetSeason);
    setActiveProgressId(updated.id);
    await persistUpdatedItem(updated, `Marked season ${targetSeason} as fully watched!`);
  };

  const handleConfirmResetProgress = async () => {
    if (!confirmResetItem) return;
    const targetSeason =
      String(activeProgressId) === String(confirmResetItem.id)
        ? (activeProgressSummary?.activeSeasonNumber ?? activeSeasonNum)
        : undefined;
    const updated = resetPersonalSeasonProgress(confirmResetItem, targetSeason);
    await persistUpdatedItem(updated, `Reset progress for "${confirmResetItem.title}"`);
    setConfirmResetItem(null);
    if (String(activeProgressId) === String(updated.id)) {
      setActiveProgressId(updated.id);
    }
  };

  const handleStatusChangeInModal = async (newStatus: PersonalWatchStatus) => {
    if (!activeProgressItem) return;
    let watched = [...activeProgressItem.watched_episodes];
    if (
      newStatus === 'Completed' &&
      activeProgressItem.total_episodes &&
      activeProgressItem.total_episodes > 0 &&
      watched.length === 0
    ) {
      watched = Array.from({ length: activeProgressItem.total_episodes }, (_, i) => i + 1);
    }
    const updated: PersonalAnimeItem = {
      ...activeProgressItem,
      status: newStatus,
      watched_episodes: watched,
      updated_at: new Date().toISOString(),
    };
    setActiveProgressId(updated.id);
    await persistUpdatedItem(updated, `Status updated to ${newStatus}`);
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
                  className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap border transition-transform duration-150 active:scale-[0.97] tab-pill-transition ${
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
                className={`inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap border transition-transform duration-150 active:scale-[0.97] tab-pill-transition ${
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
              ? 'Log Japanese Sub, English Dub, or non-Indian-dubbed anime here manually.'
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
                  {/* Poster thumbnail with fallback */}
                  <button
                    type="button"
                    onClick={() => handleOpenProgressModal(item)}
                    className="relative w-20 h-28 sm:w-24 sm:h-32 rounded-xl overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0 text-left focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                    aria-label={`Open watch progress for ${item.title}`}
                  >
                    <PersonalPosterImage
                      src={item.poster_url}
                      title={item.title}
                      mediaType={item.media_type}
                      className="w-full h-full group-hover:scale-105 transition-transform duration-300"
                    />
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

                      {/* Clean unboxed inline metadata line */}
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

                {/* Action Footer Row */}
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
                    onAnimationEnd={() => {
                      if (String(poppedItemId) === String(item.id)) setPoppedItemId(null);
                    }}
                    data-testid={`quick-plus-one-${item.id}`}
                    className={`inline-flex items-center justify-center gap-1 min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-bold tabular-nums transition-transform duration-150 ${
                      String(poppedItemId) === String(item.id) ? 'animate-micro-pop ' : ''
                    }${
                      !canIncrement
                        ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 cursor-default'
                        : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] active:scale-[0.97] shadow-sm'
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
          WATCH PROGRESS EPISODE GRID MODAL
         ===================================================================== */}
      {activeProgressItem && activeProgressSummary && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4 animate-backdrop-fade"
          role="dialog"
          aria-modal="true"
          aria-label={`Watch Progress for ${activeProgressItem.title}`}
        >
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 pb-[calc(env(safe-area-inset-bottom,0px)+1.5rem)] sm:p-6 shadow-2xl space-y-5 animate-sheet-up">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-16 rounded-xl overflow-hidden border border-[var(--border-subtle)] shrink-0">
                  <PersonalPosterImage
                    src={activeProgressItem.poster_url}
                    title={activeProgressItem.title}
                    mediaType={activeProgressItem.media_type}
                    className="w-full h-full"
                  />
                </div>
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

            {/* Watch Progress Summary Box */}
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
                      onClick={() => {
                        setPoppedItemId(`modal-${activeProgressItem.id}`);
                        void handleToggleEpisodeInModal(
                          activeProgressSummary.activeSeasonNumber,
                          activeProgressSummary.nextUnwatchedEpisode
                        );
                      }}
                      data-testid="modal-plus-one-btn"
                      onAnimationEnd={() => {
                        if (poppedItemId === `modal-${activeProgressItem.id}`) setPoppedItemId(null);
                      }}
                      className={`min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-xs font-bold transition-transform duration-150 active:scale-[0.97] flex items-center gap-1.5 shadow-sm tabular-nums ${
                        poppedItemId === `modal-${activeProgressItem.id}` ? 'animate-micro-pop' : ''
                      }`}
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

              {activeProgressItem.status === 'Completed' && (
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-500">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    All episodes completed! Status synced to Completed (you can change it anytime above).
                  </span>
                </div>
              )}
            </div>

            {/* Multi-Season Selector Pills */}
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

            {/* Episode Range Chunk Pills */}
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

                  <div className="grid grid-cols-5 sm:grid-cols-8 md:grid-cols-10 gap-2 max-h-[300px] overflow-y-auto pr-1 pb-2">
                    {visibleEpisodes.map((epNum) => {
                      const seasonKey = activeProgressSummary.activeSeasonNumber;
                      const isWatched = watchedSet.has(epNum);
                      return (
                        <button
                          key={`s${seasonKey}-ep${epNum}`}
                          type="button"
                          data-testid={`personal-ep-btn-s${seasonKey}-ep${epNum}`}
                          onClick={() => void handleToggleEpisodeInModal(seasonKey, epNum)}
                          aria-pressed={isWatched}
                          aria-label={`Episode ${epNum}${isWatched ? ', watched' : ', unwatched'}`}
                          className={`h-11 rounded-xl font-mono text-xs font-bold flex items-center justify-center gap-1 border transition-all select-none active:scale-95 tabular-nums cursor-pointer ${
                            isWatched
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] shadow-sm'
                              : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {isWatched && <Check className="w-3 h-3 shrink-0" />}
                          <span>{epNum}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Modal Footer */}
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
          NEW CLEAN MANUAL-ONLY "ADD / EDIT ANIME" MODAL
         ===================================================================== */}
      {isEditorOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4 animate-backdrop-fade"
          role="dialog"
          aria-modal="true"
          aria-label={editingItem ? `Edit ${editingItem.title}` : 'Add Personal Anime'}
        >
          <div className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-6 shadow-2xl space-y-5 animate-sheet-up">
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

            <form onSubmit={handleSaveEditorForm} className="space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs font-semibold text-rose-500">
                  {formError}
                </div>
              )}

              {/* 1. Anime Title + D1-Only Official & Community Catalog Autocomplete */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="personal-anime-title-input"
                    className="block text-xs font-bold text-[var(--text-secondary)]"
                  >
                    Anime Title *
                  </label>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Auto-fills from Official &amp; Community catalog
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    id="personal-anime-title-input"
                    type="text"
                    required
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    onFocus={() => {
                      if (catalogSuggestions.length > 0) {
                        setShowCatalogDropdown(true);
                      }
                    }}
                    placeholder="e.g., Death Note, Bocchi the Rock!"
                    autoComplete="off"
                    data-testid="personal-form-title"
                    className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                  <button
                    type="button"
                    disabled={isSearchingCatalog || formTitle.trim().length < 2}
                    onClick={() => void runCatalogSuggestionSearch(formTitle)}
                    data-testid="personal-catalog-search-btn"
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 sm:px-3.5 rounded-xl bg-[var(--accent-soft)] hover:bg-[var(--accent-primary)] text-[var(--accent-primary)] hover:text-[var(--accent-on-primary)] border border-[var(--accent-primary)]/30 text-xs font-bold transition-colors shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {isSearchingCatalog ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Search className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="whitespace-nowrap">Search Catalog</span>
                  </button>
                </div>

                {/* Non-blocking catalog lookup error */}
                {catalogSearchError && (
                  <p
                    data-testid="personal-catalog-error"
                    className="text-[11px] font-medium text-amber-500 px-1"
                  >
                    {catalogSearchError}
                  </p>
                )}

                {/* D1 Official + Community Suggestion Dropdown */}
                {showCatalogDropdown &&
                  (isSearchingCatalog ||
                    catalogSuggestions.length > 0 ||
                    (catalogHasSearched && !catalogSearchError)) && (
                    <div
                      data-testid="personal-catalog-suggestions"
                      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] shadow-lg overflow-hidden"
                    >
                      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/70">
                        <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                          {isSearchingCatalog
                            ? 'Searching catalog...'
                            : catalogSuggestions.length > 0
                              ? 'Tap a match to auto-fill (still editable)'
                              : 'No catalog matches yet'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowCatalogDropdown(false)}
                          aria-label="Close catalog suggestions"
                          className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {isSearchingCatalog && catalogSuggestions.length === 0 ? (
                        <div className="py-5 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
                          <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
                          <span>Searching Official &amp; Community catalog...</span>
                        </div>
                      ) : catalogSuggestions.length === 0 ? (
                        <div className="px-3.5 py-3 text-xs text-[var(--text-muted)]">
                          No existing matches for “{formTitle.trim()}”. Save it to add to your tracker and help grow the community catalog.
                        </div>
                      ) : (
                        <div className="max-h-60 overflow-y-auto divide-y divide-[var(--border-subtle)]">
                          {catalogSuggestions.map((suggestion) => {
                            const displayType =
                              PERSONAL_MEDIA_TYPES.find(
                                (t) => t.toLowerCase() === (suggestion.type || '').toLowerCase()
                              ) || 'TV Series';
                            const userCount = suggestion.contributor_count || 1;
                            return (
                              <button
                                key={`${suggestion.source}-${suggestion.normalized_key}`}
                                type="button"
                                onClick={() => handleSelectCatalogSuggestion(suggestion)}
                                data-testid="personal-catalog-suggestion"
                                className="w-full px-3 py-2.5 flex items-center gap-3 text-left hover:bg-[var(--accent-soft)]/70 active:bg-[var(--accent-soft)] transition-colors cursor-pointer"
                              >
                                <div className="w-9 h-[52px] rounded-lg overflow-hidden bg-[var(--bg-surface)] border border-[var(--border-subtle)] shrink-0">
                                  <PersonalPosterImage
                                    src={suggestion.poster_url || ''}
                                    title={suggestion.title}
                                    mediaType={displayType}
                                    className="w-full h-full"
                                  />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <p className="text-xs sm:text-[13px] font-bold text-[var(--text-primary)] line-clamp-1">
                                      {suggestion.title}
                                    </p>
                                    {suggestion.source === 'official' ? (
                                      <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-400 shrink-0">
                                        Official
                                      </span>
                                    ) : (
                                      <span className="px-1.5 py-0.5 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-primary)]/30 text-[10px] font-bold text-[var(--accent-primary)] shrink-0">
                                        Community • {userCount} {userCount === 1 ? 'user' : 'users'}
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                                    <span>{suggestion.type || 'TV Series'}</span>
                                    <span className="mx-1.5 text-[var(--text-muted)]">•</span>
                                    <span className="tabular-nums">
                                      {suggestion.total_episodes
                                        ? `${suggestion.total_episodes} ${suggestion.total_episodes === 1 ? 'Ep' : 'Eps'}`
                                        : displayType === 'Movie'
                                          ? '1 Ep'
                                          : 'TBA'}
                                    </span>
                                  </p>
                                </div>
                                <span className="text-[11px] font-bold text-[var(--accent-primary)] shrink-0">
                                  Use
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
              </div>

              {/* 2. Live Poster Preview + ImgBB Gallery Upload + Collapsible Manual URL */}
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 p-3.5 space-y-3">
                <div className="flex items-center gap-3.5">
                  <div
                    data-testid="personal-poster-preview"
                    className="w-16 h-24 rounded-xl overflow-hidden bg-[var(--bg-surface)] border border-[var(--border-subtle)] shrink-0 shadow-xs"
                  >
                    <PersonalPosterImage
                      src={formPosterUrl}
                      title={formTitle.trim() || 'New Anime'}
                      mediaType={formMediaType}
                      className="w-full h-full"
                    />
                  </div>

                  <div className="flex-1 min-w-0 space-y-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-[var(--text-primary)]">
                          Poster Artwork
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10px] font-bold text-[var(--text-secondary)]">
                          {isImgbbUrl(formPosterUrl)
                            ? 'ImgBB Upload'
                            : formPosterUrl.trim()
                              ? 'Poster Ready'
                              : 'Initials Badge'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)] leading-snug">
                        {isUploadingPoster
                          ? 'Uploading poster...'
                          : posterUploadNotice
                            ? posterUploadNotice
                            : formPosterUrl.trim()
                              ? 'Shown on your private tracker card.'
                              : 'Pick a catalog match above or upload a poster from your gallery.'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={posterFileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => void handleGalleryPosterSelect(e)}
                        data-testid="personal-poster-file-input"
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={isUploadingPoster}
                        onClick={() => posterFileInputRef.current?.click()}
                        data-testid="personal-poster-upload-btn"
                        className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--accent-soft)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 text-xs font-bold text-[var(--text-primary)] transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {isUploadingPoster ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-primary)]" />
                        ) : (
                          <Upload className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                        )}
                        <span>{isUploadingPoster ? 'Uploading poster...' : 'Upload from Gallery'}</span>
                      </button>

                      {formPosterUrl.trim().length > 0 && (
                        <button
                          type="button"
                          disabled={isUploadingPoster}
                          onClick={handleRemovePoster}
                          data-testid="personal-poster-remove-btn"
                          className="inline-flex items-center justify-center gap-1 min-h-[36px] px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface)] hover:bg-rose-500/15 border border-[var(--border-subtle)] text-xs font-bold text-rose-500 transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>

                    {posterUploadError && (
                      <p
                        data-testid="personal-poster-upload-error"
                        className="text-[11px] font-medium text-rose-500"
                      >
                        {posterUploadError}
                      </p>
                    )}
                  </div>
                </div>

                {/* Collapsible optional manual poster URL input */}
                <div className="pt-2 border-t border-[var(--border-subtle)]/70">
                  <button
                    type="button"
                    onClick={() => setShowManualPosterUrl((prev) => !prev)}
                    aria-expanded={showManualPosterUrl}
                    data-testid="personal-poster-url-toggle"
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--text-secondary)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Paste image URL instead</span>
                    {showManualPosterUrl ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {showManualPosterUrl && (
                    <div className="mt-2 space-y-1">
                      <input
                        type="text"
                        inputMode="url"
                        value={formPosterUrl.startsWith('data:') ? '' : formPosterUrl}
                        onChange={(e) => {
                          setFormPosterUrl(e.target.value);
                          setPosterUploadNotice(null);
                          setPosterUploadError(null);
                        }}
                        placeholder="https://example.com/poster.jpg"
                        aria-label="Poster image URL"
                        data-testid="personal-poster-url-input"
                        className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                      />
                      <p className="text-[10.5px] text-[var(--text-muted)]">
                        Optional. Leave blank to keep the stylized initials badge.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* 2. Media Type Segmented Pills */}
              <div>
                <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5">
                  Media Type
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {PERSONAL_MEDIA_TYPES.map((mt) => {
                    const active = formMediaType === mt;
                    return (
                      <button
                        key={mt}
                        type="button"
                        onClick={() => {
                          setFormMediaType(mt);
                          if (mt === 'Movie') {
                            setFormTotalEpisodes('1');
                          }
                        }}
                        className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold border transition-transform duration-150 active:scale-[0.97] tab-pill-transition text-center cursor-pointer ${
                          active
                            ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-sm'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {mt}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Watch Language Segmented Pills */}
              <div>
                <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5">
                  Watch Language
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {PERSONAL_WATCH_LANGUAGES.map((lang) => {
                    const active = formWatchLanguage === lang;
                    return (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setFormWatchLanguage(lang)}
                        data-testid={`personal-form-lang-${lang}`}
                        className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold border transition-transform duration-150 active:scale-[0.97] tab-pill-transition text-center cursor-pointer ${
                          active
                            ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-sm'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {lang}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 4. Watch Status Segmented Pills */}
              <div>
                <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5">
                  Watch Status
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {PERSONAL_WATCH_STATUSES.map((st) => {
                    const active = formStatus === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setFormStatus(st)}
                        data-testid={`personal-form-status-${st}`}
                        className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold border transition-transform duration-150 active:scale-[0.97] tab-pill-transition text-center cursor-pointer ${
                          active
                            ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-sm'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {st}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 5. Seasons / Episodes: Numeric input + Quick preset chips + Add Season */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-bold text-[var(--text-secondary)]">
                    Total Episodes
                  </label>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] text-[var(--text-muted)] mr-1">Presets:</span>
                    {[1, 12, 13, 24, 26, 50].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setFormTotalEpisodes(String(preset))}
                        className="px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--accent-soft)] border border-[var(--border-subtle)] text-[11px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] tabular-nums cursor-pointer"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={formTotalEpisodes}
                  onChange={(e) => setFormTotalEpisodes(e.target.value)}
                  placeholder="12"
                  data-testid="personal-form-episodes"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                />

                {/* Optional Multi-Season Breakdown Toggle */}
                <div className="pt-2">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold text-[var(--text-secondary)]">
                      Multi-Season Breakdown (Optional)
                    </span>
                    <button
                      type="button"
                      onClick={handleAddSeasonRow}
                      className="inline-flex items-center gap-1 text-xs font-bold text-[var(--accent-primary)] hover:underline cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>+ Add Season</span>
                    </button>
                  </div>

                  {formSeasons.length > 0 && (
                    <div className="space-y-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 p-3">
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
                            className="p-2 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>


              {/* 7. Personal Rating (1–10) & Private Notes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-secondary)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingForm || isUploadingPoster}
                  data-testid="personal-form-submit"
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-xs font-bold transition-all shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {(isSavingForm || isUploadingPoster) && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {isUploadingPoster
                      ? 'Uploading poster...'
                      : editingItem
                        ? 'Save Changes'
                        : 'Add to Personal Tracker'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Reset Progress Dialog */}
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
