import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Search,
  RefreshCw,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  Edit3,
  Trash2,
  Users,
  X,
  Check,
  Loader2,
  Upload,
  AlertTriangle,
  MoreVertical,
} from 'lucide-react';
import { ConfirmDialog } from '../ui/EclipseState';
import { cloudflareApi } from '../../services/cloudflareApi';
import { uploadToImgBB } from '../../utils/imgbb';
import {
  sanitizeCommunityPosterUrl,
  type CommunityAnimeRecord,
} from '../../utils/communityCatalog';
import { PERSONAL_MEDIA_TYPES } from '../../utils/personalAnimeTracker';

type FilterMode = 'all' | 'visible' | 'locked' | 'hidden';

export const AdminCommunityCatalogTab: React.FC = () => {
  const [items, setItems] = useState<CommunityAnimeRecord[]>([]);
  const [counts, setCounts] = useState({ total: 0, locked: 0, hidden: 0, visible: 0 });
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  // Edit modal state
  const [editingEntry, setEditingEntry] = useState<CommunityAnimeRecord | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editEpisodes, setEditEpisodes] = useState('');
  const [editType, setEditType] = useState('TV Series');
  const [editPosterUrl, setEditPosterUrl] = useState('');
  const [editIsLocked, setEditIsLocked] = useState(true);
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [isUploadingPoster, setIsUploadingPoster] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Delete confirm & overflow menu state
  const [confirmDeleteEntry, setConfirmDeleteEntry] = useState<CommunityAnimeRecord | null>(null);
  const [openMenuId, setOpenMenuId] = useState<number | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (openMenuId === null) return;
    const handlePointerDown = () => setOpenMenuId(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [openMenuId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const fetchCatalog = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await cloudflareApi.getAdminCommunityAnime({
        q: debouncedQuery || undefined,
        filter: filterMode,
        limit: 120,
      });
      setItems(res.items);
      setCounts(res.counts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load community catalog.');
    } finally {
      setIsLoading(false);
    }
  }, [debouncedQuery, filterMode]);

  useEffect(() => {
    void fetchCatalog();
  }, [fetchCatalog]);

  const openEditModal = (entry: CommunityAnimeRecord) => {
    setEditingEntry(entry);
    setEditTitle(entry.title);
    setEditEpisodes(entry.total_episodes ? String(entry.total_episodes) : '');
    setEditType(entry.type || 'TV Series');
    setEditPosterUrl(entry.poster_url || '');
    setEditIsLocked(true);
    setEditError(null);
  };

  const handleToggleLock = async (entry: CommunityAnimeRecord) => {
    setBusyId(entry.id);
    setError(null);
    try {
      const updated = await cloudflareApi.updateAdminCommunityAnime(entry.id, {
        is_locked: !entry.is_locked,
      });
      setItems((prev) => prev.map((it) => (it.id === entry.id ? updated : it)));
      setCounts((prev) => ({
        ...prev,
        locked: Math.max(0, prev.locked + (updated.is_locked ? 1 : -1)),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update lock status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleHide = async (entry: CommunityAnimeRecord) => {
    setBusyId(entry.id);
    setError(null);
    try {
      const updated = await cloudflareApi.updateAdminCommunityAnime(entry.id, {
        is_hidden: !entry.is_hidden,
      });
      setItems((prev) => {
        if (
          (filterMode === 'hidden' && !updated.is_hidden) ||
          (filterMode === 'visible' && updated.is_hidden)
        ) {
          return prev.filter((it) => it.id !== entry.id);
        }
        return prev.map((it) => (it.id === entry.id ? updated : it));
      });
      setCounts((prev) => ({
        ...prev,
        hidden: Math.max(0, prev.hidden + (updated.is_hidden ? 1 : -1)),
        visible: Math.max(0, prev.visible + (updated.is_hidden ? -1 : 1)),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update visibility.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAdminPosterUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsUploadingPoster(true);
    setEditError(null);
    try {
      const url = await uploadToImgBB(file);
      setEditPosterUrl(url);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Poster upload failed.');
    } finally {
      setIsUploadingPoster(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEntry || isSavingEdit || isUploadingPoster) return;

    const cleanTitle = editTitle.trim();
    if (cleanTitle.length < 2) {
      setEditError('Title must be at least 2 characters.');
      return;
    }

    const trimmedPoster = editPosterUrl.trim();
    if (trimmedPoster && !sanitizeCommunityPosterUrl(trimmedPoster)) {
      setEditError('Poster URL must be a valid http(s) URL (Base64 data URLs are not allowed).');
      return;
    }

    const parsedEps = editEpisodes.trim() === '' ? null : Math.floor(Number(editEpisodes));
    if (parsedEps !== null && (!Number.isFinite(parsedEps) || parsedEps <= 0)) {
      setEditError('Total episodes must be a positive number or left blank.');
      return;
    }

    setIsSavingEdit(true);
    setEditError(null);
    try {
      const updated = await cloudflareApi.updateAdminCommunityAnime(editingEntry.id, {
        title: cleanTitle,
        total_episodes: parsedEps,
        type: editType.trim() || null,
        poster_url: trimmedPoster || null,
        is_locked: editIsLocked,
      });
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      if (editingEntry.is_locked !== updated.is_locked) {
        setCounts((prev) => ({
          ...prev,
          locked: Math.max(0, prev.locked + (updated.is_locked ? 1 : -1)),
        }));
      }
      setEditingEntry(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteEntry || isDeleting) return;
    setIsDeleting(true);
    setError(null);
    try {
      await cloudflareApi.deleteAdminCommunityAnime(confirmDeleteEntry.id);
      setItems((prev) => prev.filter((it) => it.id !== confirmDeleteEntry.id));
      setCounts((prev) => ({
        total: Math.max(0, prev.total - 1),
        locked: Math.max(0, prev.locked - (confirmDeleteEntry.is_locked ? 1 : 0)),
        hidden: Math.max(0, prev.hidden - (confirmDeleteEntry.is_hidden ? 1 : 0)),
        visible: Math.max(0, prev.visible - (!confirmDeleteEntry.is_hidden ? 1 : 0)),
      }));
      setConfirmDeleteEntry(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete entry.');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div data-testid="admin-community-catalog-tab" className="space-y-4">
      {/* Header & KPI Strip */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-display font-extrabold text-[var(--text-primary)]">
              Community Catalog Moderation
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Crowdsourced Personal Tracker entries built by per-field majority voting. Lock verified titles or hide spam.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchCatalog()}
            disabled={isLoading}
            className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--accent-soft)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] transition-colors cursor-pointer self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Filter Pills + Search */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${counts.total})` },
                { id: 'visible', label: `Visible (${counts.visible})` },
                { id: 'locked', label: `Locked (${counts.locked})` },
                { id: 'hidden', label: `Hidden (${counts.hidden})` },
              ] as const
            ).map((pill) => {
              const active = filterMode === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setFilterMode(pill.id)}
                  className={`min-h-[34px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary,#fff)] border-[var(--accent-primary)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title or key..."
              data-testid="admin-community-catalog-search"
              className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs font-semibold text-rose-500">
          {error}
        </div>
      )}

      {/* Entries List */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
        {isLoading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
            <span>Loading community catalog...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-1">
            <p className="text-sm font-bold text-[var(--text-primary)]">No community catalog entries</p>
            <p className="text-xs text-[var(--text-muted)]">
              Entries appear here automatically when signed-in users save custom anime in their Personal Tracker.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {items.map((entry) => {
              const isBusy = busyId === entry.id;
              const initials = entry.title.slice(0, 2).toUpperCase();
              return (
                <div
                  key={entry.id}
                  data-testid={`community-catalog-row-${entry.id}`}
                  className={`p-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center gap-3.5 transition-colors ${
                    entry.is_hidden ? 'opacity-65 bg-[var(--bg-elevated)]/40' : ''
                  }`}
                >
                  {/* Poster + Metadata */}
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <div className="w-10 h-14 rounded-lg overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0 flex items-center justify-center text-xs font-black text-[var(--text-muted)]">
                      {entry.poster_url ? (
                        <img
                          src={entry.poster_url}
                          alt={entry.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        initials
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="text-sm font-bold text-[var(--text-primary)] truncate max-w-full">
                          {entry.title}
                        </h3>
                        {entry.is_locked && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-400">
                            <Lock className="w-2.5 h-2.5" />
                            Locked
                          </span>
                        )}
                        {entry.is_hidden && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[10px] font-bold text-amber-400">
                            <EyeOff className="w-2.5 h-2.5" />
                            Hidden
                          </span>
                        )}
                      </div>

                      <div className="mt-0.5 flex items-center gap-2 flex-wrap text-[11px] text-[var(--text-secondary)]">
                        <span>{entry.type || 'TV Series'}</span>
                        <span className="text-[var(--text-muted)]">•</span>
                        <span className="tabular-nums">
                          {entry.total_episodes ? `${entry.total_episodes} eps` : 'TBA eps'}
                        </span>
                        <span className="text-[var(--text-muted)]">•</span>
                        <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent-primary)] tabular-nums">
                          <Users className="w-3 h-3" />
                          {entry.contributor_count}{' '}
                          {entry.contributor_count === 1 ? 'user' : 'users'}
                        </span>
                        <span className="text-[var(--text-muted)] hidden md:inline">•</span>
                        <span className="font-mono text-[10px] text-[var(--text-muted)] hidden md:inline">
                          {entry.normalized_key}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Moderation Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openEditModal(entry)}
                      className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--accent-soft)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleLock(entry)}
                      className={`inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-xl border text-xs font-bold cursor-pointer disabled:opacity-50 ${
                        entry.is_locked
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {entry.is_locked ? (
                        <>
                          <Unlock className="w-3.5 h-3.5" />
                          <span>Unlock</span>
                        </>
                      ) : (
                        <>
                          <Lock className="w-3.5 h-3.5" />
                          <span>Lock</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleHide(entry)}
                      className={`inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-xl border text-xs font-bold cursor-pointer disabled:opacity-50 ${
                        entry.is_hidden
                          ? 'bg-amber-500/10 border-amber-500/30 text-amber-400 hover:bg-amber-500/20'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {entry.is_hidden ? (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          <span>Unhide</span>
                        </>
                      ) : (
                        <>
                          <EyeOff className="w-3.5 h-3.5" />
                          <span>Hide</span>
                        </>
                      )}
                    </button>

                    {/* Overflow Menu (...) for destructive Delete action */}
                    <div
                      className="relative"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-haspopup="menu"
                        aria-expanded={openMenuId === entry.id}
                        aria-label={`More actions for ${entry.title}`}
                        data-testid={`community-catalog-more-${entry.id}`}
                        onClick={() =>
                          setOpenMenuId((prev) => (prev === entry.id ? null : entry.id))
                        }
                        className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--accent-soft)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      {openMenuId === entry.id && (
                        <div
                          role="menu"
                          data-testid={`community-catalog-menu-${entry.id}`}
                          className="absolute right-0 mt-1.5 w-44 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl p-1.5 z-30"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            disabled={isBusy}
                            data-testid={`community-catalog-delete-${entry.id}`}
                            onClick={() => {
                              setOpenMenuId(null);
                              setConfirmDeleteEntry(entry);
                            }}
                            aria-label={`Delete ${entry.title}`}
                            className="w-full min-h-[44px] px-3 rounded-lg hover:bg-rose-500/15 text-xs font-bold text-rose-500 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Delete entry</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Edit Modal */}
      {editingEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Edit ${editingEntry.title}`}
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-display font-extrabold text-[var(--text-primary)]">
                Edit Community Entry
              </h3>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="p-1.5 rounded-lg bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveEdit(e)} className="space-y-3.5">
              {editError && (
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs font-semibold text-rose-500">
                  {editError}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1">
                  Title
                </label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1">
                    Total Episodes
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    value={editEpisodes}
                    onChange={(e) => setEditEpisodes(e.target.value)}
                    placeholder="e.g., 37"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[var(--text-secondary)] mb-1">
                    Type
                  </label>
                  <select
                    value={editType}
                    onChange={(e) => setEditType(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                  >
                    {PERSONAL_MEDIA_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-bold text-[var(--text-secondary)]">
                    Poster URL (http/https only)
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => void handleAdminPosterUpload(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isUploadingPoster}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--accent-primary)] hover:underline cursor-pointer disabled:opacity-50"
                  >
                    {isUploadingPoster ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Upload className="w-3 h-3" />
                    )}
                    <span>{isUploadingPoster ? 'Uploading...' : 'Upload to ImgBB'}</span>
                  </button>
                </div>
                <input
                  type="url"
                  value={editPosterUrl}
                  onChange={(e) => setEditPosterUrl(e.target.value)}
                  placeholder="https://i.ibb.co/..."
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>

              <label className="flex items-center gap-2.5 p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editIsLocked}
                  onChange={(e) => setEditIsLocked(e.target.checked)}
                  className="w-4 h-4 rounded accent-[var(--accent-primary)]"
                />
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Lock entry so future user votes cannot overwrite admin edits
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingEntry(null)}
                  className="min-h-[38px] px-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-secondary)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit || isUploadingPoster}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary,#fff)] text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isSavingEdit ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Save Changes</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reusable Delete Confirmation Modal */}
      <ConfirmDialog
        isOpen={Boolean(confirmDeleteEntry)}
        onClose={() => {
          if (!isDeleting) setConfirmDeleteEntry(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
        title={confirmDeleteEntry ? `Delete "${confirmDeleteEntry.title}"?` : 'Delete entry?'}
        description={
          confirmDeleteEntry
            ? `This permanently removes the community catalog entry and all ${confirmDeleteEntry.contributor_count} contributor vote${confirmDeleteEntry.contributor_count === 1 ? '' : 's'}. Users' private Personal Tracker items are unaffected.`
            : ''
        }
        confirmLabel="Delete Permanently"
        destructive
        loading={isDeleting}
      />
    </div>
  );
};
