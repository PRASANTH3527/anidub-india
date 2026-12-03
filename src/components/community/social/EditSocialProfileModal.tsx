import React, { useEffect, useState } from 'react';
import {
  X,
  Check,
  Lock,
  Globe,
  Tv,
  Sparkles,
  Plus,
  Trash2,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import {
  REGIONAL_SQUADS_LIST,
  validateUserHandle,
  sanitizeHandleInput,
  type CommunityProfile,
  type ProfileAnimeCollection,
  type SquadId,
} from '../../../utils/communityHubData';
import {
  checkHandleAvailability,
  updateMyProfile,
  mapApiProfileToCommunityProfile,
  CommunityApiError,
  fetchDmPrivacySettings,
  updateDmPrivacySettings,
  type DmPermissionLevel,
} from '../../../services/communityApi';

export interface CatalogAnimeChoice {
  id: number | string;
  title: string;
  releaseYear?: number;
  language?: string;
  streamPlatform?: string;
  slug?: string;
}

export interface EditSocialProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: CommunityProfile;
  catalogChoices: CatalogAnimeChoice[];
  onSaved: (updated: CommunityProfile) => void;
}

const COVER_THEME_OPTIONS: Array<{
  id: string;
  label: string;
  gradient: string;
}> = [
  {
    id: 'neon',
    label: 'Indigo Pulse',
    gradient: 'from-[var(--accent-primary)]/40 via-[var(--accent-primary)]/15 to-[var(--bg-surface)]',
  },
  {
    id: 'gold',
    label: 'Hashira Gold',
    gradient: 'from-amber-500/35 via-amber-500/15 to-[var(--bg-surface)]',
  },
  {
    id: 'sakura',
    label: 'Sakura Night',
    gradient: 'from-pink-500/35 via-purple-500/15 to-[var(--bg-surface)]',
  },
  {
    id: 'cyber',
    label: 'Emerald Cyber',
    gradient: 'from-emerald-500/35 via-teal-500/15 to-[var(--bg-surface)]',
  },
  {
    id: 'minimal',
    label: 'Clean Surface',
    gradient: 'from-[var(--bg-elevated)] via-[var(--bg-surface)] to-[var(--bg-canvas)]',
  },
];

export const EditSocialProfileModal: React.FC<EditSocialProfileModalProps> = ({
  isOpen,
  onClose,
  profile,
  catalogChoices,
  onSaved,
}) => {
  const [handleInput, setHandleInput] = useState(profile.handle);
  const [displayNameInput, setDisplayNameInput] = useState(profile.displayName);
  const [bioInput, setBioInput] = useState(profile.bio);
  const [squadInput, setSquadInput] = useState<SquadId>(profile.squadId);
  const [coverThemeInput, setCoverThemeInput] = useState<string>(profile.coverTheme || 'neon');
  const [isPrivateInput, setIsPrivateInput] = useState<boolean>(Boolean(profile.isPrivate));
  const [watchingNowAnimeId, setWatchingNowAnimeId] = useState<string>(
    profile.watchingNowAnimeId || profile.watchingNow?.animeId || ''
  );
  const [watchingNowLabel, setWatchingNowLabel] = useState<string>(
    profile.watchingNowLabel || profile.watchingNow?.label || ''
  );
  const [favoriteAnimeIds, setFavoriteAnimeIds] = useState<string[]>(
    profile.favoriteAnimeIds && profile.favoriteAnimeIds.length > 0
      ? profile.favoriteAnimeIds.map(String)
      : (profile.favoriteDubs || []).map((d) => String(d.id))
  );
  const [collections, setCollections] = useState<ProfileAnimeCollection[]>(
    profile.animeCollections || []
  );
  const [dmPermission, setDmPermission] = useState<DmPermissionLevel>('everyone');

  // New Collection draft state
  const [newColTitle, setNewColTitle] = useState('');
  const [newColLang, setNewColLang] = useState('Tamil');
  const [newColDesc, setNewColDesc] = useState('');
  const [newColAnimeIds, setNewColAnimeIds] = useState<string[]>([]);
  const [isAddingCollection, setIsAddingCollection] = useState(false);

  const [remoteHandleCheck, setRemoteHandleCheck] = useState<{
    normalized: string;
    valid: boolean;
    available: boolean;
    message: string;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setHandleInput(profile.handle);
      setDisplayNameInput(profile.displayName);
      setBioInput(profile.bio);
      setSquadInput(profile.squadId);
      setCoverThemeInput(profile.coverTheme || 'neon');
      setIsPrivateInput(Boolean(profile.isPrivate));
      setWatchingNowAnimeId(
        profile.watchingNowAnimeId || profile.watchingNow?.animeId || ''
      );
      setWatchingNowLabel(profile.watchingNowLabel || profile.watchingNow?.label || '');
      setFavoriteAnimeIds(
        profile.favoriteAnimeIds && profile.favoriteAnimeIds.length > 0
          ? profile.favoriteAnimeIds.map(String)
          : (profile.favoriteDubs || []).map((d) => String(d.id))
      );
      setCollections(profile.animeCollections || []);
      setSaveError(null);
      setIsAddingCollection(false);
      fetchDmPrivacySettings()
        .then((res) => {
          if (res.dmPermission) setDmPermission(res.dmPermission);
        })
        .catch(() => {});
    }
  }, [isOpen, profile]);

  const localValidation = validateUserHandle(handleInput, profile.handle);

  useEffect(() => {
    if (!isOpen) return;
    const normalized = sanitizeHandleInput(handleInput);
    if (!localValidation.valid || normalized === profile.handle) {
      setRemoteHandleCheck(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await checkHandleAvailability(normalized);
        if (!cancelled) setRemoteHandleCheck(res);
      } catch {
        // fallback to local check
      }
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [handleInput, isOpen, localValidation.valid, profile.handle]);

  if (!isOpen) return null;

  const effectiveHandleValidation =
    remoteHandleCheck && remoteHandleCheck.normalized === localValidation.normalized
      ? remoteHandleCheck
      : localValidation;

  const toggleFavoriteAnime = (idStr: string) => {
    setFavoriteAnimeIds((prev) => {
      if (prev.includes(idStr)) {
        return prev.filter((item) => item !== idStr);
      }
      if (prev.length >= 5) return prev;
      return [...prev, idStr];
    });
  };

  const handleAddCollection = () => {
    const cleanTitle = newColTitle.trim();
    if (!cleanTitle) return;
    const nextCol: ProfileAnimeCollection = {
      id: `col_${Date.now().toString(36)}`,
      title: cleanTitle,
      language: newColLang,
      description: newColDesc.trim(),
      animeIds: newColAnimeIds.slice(0, 10),
    };
    setCollections((prev) => [...prev, nextCol].slice(0, 8));
    setNewColTitle('');
    setNewColDesc('');
    setNewColAnimeIds([]);
    setIsAddingCollection(false);
  };

  const handleRemoveCollection = (colId: string) => {
    setCollections((prev) => prev.filter((c) => c.id !== colId));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveHandleValidation.valid || !effectiveHandleValidation.available) {
      setSaveError(effectiveHandleValidation.message);
      return;
    }

    setIsSaving(true);
    setSaveError(null);

    const squadObj =
      REGIONAL_SQUADS_LIST.find((s) => s.id === squadInput) || REGIONAL_SQUADS_LIST[0];

    try {
      const res = await updateMyProfile({
        handle: effectiveHandleValidation.normalized,
        display_name: displayNameInput.trim() || profile.displayName,
        bio: bioInput.trim(),
        squad_id: squadInput,
        language_flair: squadObj.flairLabel,
        cover_theme: coverThemeInput,
        is_private: isPrivateInput,
        watching_now_anime_id: watchingNowAnimeId || null,
        watching_now_label: watchingNowLabel.trim() || null,
        favorite_anime_ids: favoriteAnimeIds.slice(0, 5),
        anime_collections: collections,
      });

      await updateDmPrivacySettings(dmPermission).catch(() => {});
      const mapped = mapApiProfileToCommunityProfile(res.profile, profile);
      onSaved(mapped);
      onClose();
    } catch (err) {
      if (err instanceof CommunityApiError && (err.status === 409 || err.status === 400)) {
        setSaveError(err.message);
        return;
      }
      // If unauthenticated guest in local preview, save locally
      const selectedWatching = catalogChoices.find((c) => c.id === watchingNowAnimeId);
      const localUpdated: CommunityProfile = {
        ...profile,
        handle: effectiveHandleValidation.normalized,
        displayName: displayNameInput.trim() || profile.displayName,
        bio: bioInput.trim(),
        squadId: squadInput,
        squadName: squadObj.name,
        languageFlair: squadObj.flairLabel,
        coverTheme: coverThemeInput as CommunityProfile['coverTheme'],
        isPrivate: isPrivateInput,
        watchingNow: watchingNowAnimeId
          ? {
              animeId: watchingNowAnimeId,
              title: selectedWatching?.title || watchingNowAnimeId,
              label: watchingNowLabel.trim(),
            }
          : null,
        animeCollections: collections,
      };
      onSaved(localUpdated);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      data-testid="edit-handle-modal"
      className="fixed inset-0 z-[150] flex items-end sm:items-center justify-center bg-[var(--bg-canvas)]/80 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-xl max-h-[90vh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-theme bg-surface text-primary shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-theme">
          <div>
            <h3 className="text-sm sm:text-base font-black text-primary">Edit Social Profile</h3>
            <p className="text-[11px] text-secondary">
              Customize your @handle, privacy, watching status & dub collections
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit profile modal"
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl border border-theme flex items-center justify-center text-secondary hover:text-primary transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
          {saveError && (
            <div className="p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-300 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{saveError}</span>
            </div>
          )}

          {/* @Handle & Display Name */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-secondary mb-1.5">
                Unique @Handle
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-muted">
                  @
                </span>
                <input
                  type="text"
                  data-testid="edit-handle-input"
                  value={handleInput}
                  onChange={(e) => setHandleInput(sanitizeHandleInput(e.target.value))}
                  maxLength={20}
                  className="w-full pl-7 pr-3 py-2 rounded-xl bg-main border border-theme text-xs sm:text-sm font-semibold text-primary focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>
              <p
                data-testid="handle-availability-feedback"
                className={`text-[11px] mt-1 font-medium ${
                  effectiveHandleValidation.valid && effectiveHandleValidation.available
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              >
                {effectiveHandleValidation.message}
              </p>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-secondary mb-1.5">
                Display Name
              </label>
              <input
                type="text"
                value={displayNameInput}
                onChange={(e) => setDisplayNameInput(e.target.value)}
                maxLength={50}
                placeholder="Your anime profile name"
                className="w-full px-3 py-2 rounded-xl bg-main border border-theme text-xs sm:text-sm font-semibold text-primary focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </div>
          </div>

          {/* Bio */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-secondary">
                Profile Bio
              </label>
              <span className="text-[10px] text-muted">{bioInput.length}/280</span>
            </div>
            <textarea
              rows={2}
              value={bioInput}
              onChange={(e) => setBioInput(e.target.value.slice(0, 280))}
              placeholder="Share your favorite Tamil, Hindi, Telugu & Malayalam anime dubs..."
              className="w-full px-3 py-2 rounded-xl bg-main border border-theme text-xs sm:text-sm text-primary focus:outline-none focus:border-[var(--accent-primary)] resize-none"
            />
          </div>

          {/* Privacy Toggle (Public vs Private Account) */}
          <div className="p-3.5 rounded-xl border border-theme bg-main/60 flex items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {isPrivateInput ? (
                <Lock className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
              ) : (
                <Globe className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
              )}
              <div>
                <p className="text-xs font-bold text-primary">
                  {isPrivateInput ? 'Private Account' : 'Public Account'}
                </p>
                <p className="text-[11px] text-secondary mt-0.5">
                  {isPrivateInput
                    ? 'Only approved followers can see your posts, collections, and followers list.'
                    : 'Anyone on AniDub India can view your posts, collections, and dub reviews.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isPrivateInput}
              onClick={() => setIsPrivateInput((prev) => !prev)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors shrink-0 ${
                isPrivateInput
                  ? 'bg-amber-500/20 border border-amber-500/40 text-amber-300'
                  : 'bg-surface border border-theme text-secondary hover:text-primary'
              }`}
            >
              {isPrivateInput ? 'Private On' : 'Make Private'}
            </button>
          </div>

          {/* Watching Now Status Picker */}
          <div className="p-3.5 rounded-xl border border-theme bg-main/40 space-y-2.5">
            <div className="flex items-center gap-1.5">
              <Tv className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span className="text-[11px] font-bold uppercase tracking-wider text-secondary">
                Watching Now Badge
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={watchingNowAnimeId}
                onChange={(e) => setWatchingNowAnimeId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-main border border-theme text-xs text-primary focus:outline-none focus:border-[var(--accent-primary)]"
              >
                <option value="">None (Hide Watching Now badge)</option>
                {catalogChoices.map((anime) => (
                  <option key={String(anime.id)} value={String(anime.id)}>
                    {anime.title} ({anime.language || 'Multi-Audio'})
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={watchingNowLabel}
                onChange={(e) => setWatchingNowLabel(e.target.value.slice(0, 70))}
                placeholder="e.g. Ep 12 in Tamil Dub 🔥"
                className="w-full px-3 py-2 rounded-xl bg-main border border-theme text-xs text-primary placeholder:text-muted focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </div>
          </div>

          {/* Regional Dub Squad & Cover Theme */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-secondary mb-1.5">
                Regional Dub Squad
              </label>
              <select
                value={squadInput}
                onChange={(e) => setSquadInput(e.target.value as SquadId)}
                className="w-full px-3 py-2 rounded-xl bg-main border border-theme text-xs font-semibold text-primary focus:outline-none focus:border-[var(--accent-primary)]"
              >
                {REGIONAL_SQUADS_LIST.map((sq) => (
                  <option key={sq.id} value={sq.id}>
                    {sq.name} ({sq.language})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-secondary mb-1.5">
                Banner Theme
              </label>
              <div className="flex items-center gap-1.5 flex-wrap">
                {COVER_THEME_OPTIONS.map((theme) => (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => setCoverThemeInput(theme.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                      coverThemeInput === theme.id
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-primary'
                        : 'border-theme bg-main text-secondary hover:text-primary'
                    }`}
                  >
                    {theme.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Top 5 Favorite Anime Showcase Picker */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-secondary">
                Top 5 Favorite Dubbed Anime Showcase ({favoriteAnimeIds.length}/5)
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto p-2.5 rounded-xl border border-theme bg-main/40">
              {catalogChoices.slice(0, 24).map((anime) => {
                const idStr = String(anime.id);
                const isSelected = favoriteAnimeIds.includes(idStr);
                return (
                  <button
                    key={idStr}
                    type="button"
                    onClick={() => toggleFavoriteAnime(idStr)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors flex items-center gap-1 ${
                      isSelected
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-primary'
                        : 'border-theme bg-surface text-secondary hover:text-primary'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3 text-[var(--accent-primary)]" />}
                    <span>{anime.title}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Public Anime Collections Builder */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-secondary">
                  Public Anime Collections ({collections.length})
                </span>
              </div>
              {!isAddingCollection && (
                <button
                  type="button"
                  onClick={() => setIsAddingCollection(true)}
                  className="px-2.5 py-1 rounded-lg border border-theme bg-main text-xs font-bold text-primary hover:border-[var(--accent-primary)] transition-colors flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  New List
                </button>
              )}
            </div>

            {collections.length > 0 && (
              <div className="space-y-2">
                {collections.map((col) => (
                  <div
                    key={col.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-theme bg-main/50"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-primary truncate">{col.title}</span>
                        <span className="px-1.5 py-0.5 rounded bg-surface border border-theme text-[10px] font-semibold text-secondary">
                          {col.language || 'Multi-Audio'} • {col.animeIds.length} titles
                        </span>
                      </div>
                      {col.description && (
                        <p className="text-[11px] text-secondary truncate mt-0.5">
                          {col.description}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveCollection(col.id)}
                      className="p-1.5 rounded-lg text-secondary hover:text-rose-400 transition-colors shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {isAddingCollection && (
              <div className="p-3 rounded-xl border border-[var(--accent-primary)]/40 bg-main/70 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newColTitle}
                    onChange={(e) => setNewColTitle(e.target.value)}
                    placeholder="e.g. Top Tamil Action Dubs"
                    className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-surface border border-theme text-xs text-primary"
                  />
                  <select
                    value={newColLang}
                    onChange={(e) => setNewColLang(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg bg-surface border border-theme text-xs text-primary"
                  >
                    <option value="Tamil">Tamil</option>
                    <option value="Hindi">Hindi</option>
                    <option value="Telugu">Telugu</option>
                    <option value="Malayalam">Malayalam</option>
                    <option value="Multi-Audio">Multi-Audio</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={newColDesc}
                  onChange={(e) => setNewColDesc(e.target.value)}
                  placeholder="Short description of this curated dub collection..."
                  className="w-full px-3 py-1.5 rounded-lg bg-surface border border-theme text-xs text-primary"
                />
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {catalogChoices.slice(0, 16).map((anime) => {
                    const idStr = String(anime.id);
                    const picked = newColAnimeIds.includes(idStr);
                    return (
                      <button
                        key={idStr}
                        type="button"
                        onClick={() =>
                          setNewColAnimeIds((prev) =>
                            prev.includes(idStr)
                              ? prev.filter((x) => x !== idStr)
                              : [...prev, idStr]
                          )
                        }
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                          picked
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-primary'
                            : 'border-theme bg-surface text-secondary'
                        }`}
                      >
                        {anime.title}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsAddingCollection(false)}
                    className="px-2.5 py-1 rounded-lg text-xs text-secondary hover:text-primary"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleAddCollection}
                    className="px-3 py-1 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-xs font-bold"
                  >
                    Add Collection
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Direct Message Privacy Settings */}
          <div
            className="p-3.5 rounded-xl border border-theme bg-main/60 space-y-2.5"
            data-testid="dm-privacy-settings-section"
          >
            <div>
              <p className="text-xs font-bold text-primary">
                Direct Message Privacy
              </p>
              <p className="text-[11px] text-secondary mt-0.5">
                Control who can start 1-to-1 Direct Message conversations with your @handle.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    id: 'everyone',
                    label: 'Everyone',
                    desc: 'Non-followers go to Message Requests',
                  },
                  {
                    id: 'followers_only',
                    label: 'Only people I follow',
                    desc: 'Strangers cannot message you',
                  },
                  {
                    id: 'nobody',
                    label: 'Nobody',
                    desc: 'Disable new incoming DMs',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDmPermission(opt.id)}
                  data-testid={`dm-privacy-option-${opt.id}`}
                  className={`p-2.5 rounded-xl border text-left transition-all ${
                    dmPermission === opt.id
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-primary'
                      : 'border-theme bg-surface text-secondary hover:text-primary'
                  }`}
                >
                  <p className="text-xs font-bold">{opt.label}</p>
                  <p className="text-[10px] opacity-80 mt-0.5">{opt.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Footer Submit Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-theme">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-theme bg-main text-xs font-bold text-secondary hover:text-primary transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="save-handle-btn"
              disabled={
                isSaving || !effectiveHandleValidation.valid || !effectiveHandleValidation.available
              }
              className="px-5 py-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-[var(--accent-on-primary)] text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  Save Changes
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
