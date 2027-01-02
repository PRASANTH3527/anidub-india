import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  SkipForward,
  CheckCircle2,
  Upload,
  Loader2,
  AlertTriangle,
  ExternalLink,
  Edit3,
  Zap,
  Image as ImageIcon,
  Link2,
} from 'lucide-react';
import { cloudflareApi } from '../../services/cloudflareApi';
import { uploadToImgBB } from '../../utils/imgbb';
import {
  RAPID_FIX_PLATFORM_PRESETS,
  type RapidFixQueueItem,
} from '../../utils/adminSafetyHelpers';
import type { AnimeEditorTabId } from '../../utils/adminOpsPro';

export interface RapidFixPatch {
  platform?: string;
  watch_url?: string;
  cover_image?: string;
  banner_image?: string;
}

export interface AdminRapidFixDrawerProps {
  isOpen: boolean;
  queue: RapidFixQueueItem[];
  initialIndex?: number;
  onClose: () => void;
  onItemFixed: (
    animeId: number,
    patch: RapidFixPatch,
    resolvedCategories: string[]
  ) => void;
  onOpenFullEditor?: (anime: any, targetTab?: AnimeEditorTabId) => void;
}

function isValidHttpUrl(value: string): boolean {
  const clean = value.trim();
  if (!clean) return true;
  try {
    const parsed = new URL(clean);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function splitPlatforms(raw: string): string[] {
  return raw
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);
}

function togglePlatformValue(currentRaw: string, preset: string): string {
  const parts = splitPlatforms(currentRaw);
  const existsIdx = parts.findIndex((p) => p.toLowerCase() === preset.toLowerCase());
  if (existsIdx >= 0) {
    parts.splice(existsIdx, 1);
  } else {
    parts.push(preset);
  }
  return parts.join('|');
}

export const AdminRapidFixDrawer: React.FC<AdminRapidFixDrawerProps> = ({
  isOpen,
  queue,
  initialIndex = 0,
  onClose,
  onItemFixed,
  onOpenFullEditor,
}) => {
  const [sessionQueue, setSessionQueue] = useState<RapidFixQueueItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isCompleted, setIsCompleted] = useState(false);
  const [savedCount, setSavedCount] = useState(0);

  const [platform, setPlatform] = useState('');
  const [watchUrl, setWatchUrl] = useState('');
  const [coverImage, setCoverImage] = useState('');
  const [bannerImage, setBannerImage] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingCover, setIsUploadingCover] = useState(false);
  const [isUploadingBanner, setIsUploadingBanner] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successFlash, setSuccessFlash] = useState<string | null>(null);

  const coverFileInputRef = useRef<HTMLInputElement | null>(null);
  const bannerFileInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);

  // Snapshot the queue once when the drawer opens so fixing item 1 doesn't shift indices.
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setSessionQueue(queue);
      const clampedIdx = queue.length > 0 ? Math.min(Math.max(0, initialIndex), queue.length - 1) : 0;
      setCurrentIndex(clampedIdx);
      setIsCompleted(queue.length === 0);
      setSavedCount(0);
      setErrorMsg(null);
      setSuccessFlash(null);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, queue, initialIndex]);

  const currentItem = sessionQueue[currentIndex] || null;

  useEffect(() => {
    if (!currentItem) return;
    setPlatform(currentItem.platform || '');
    setWatchUrl(currentItem.watch_url || '');
    setCoverImage(currentItem.cover_image || '');
    setBannerImage(currentItem.banner_image || '');
    setErrorMsg(null);
  }, [currentItem?.animeId]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving && !isUploadingCover && !isUploadingBanner) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSaving, isUploadingCover, isUploadingBanner, onClose]);

  if (!isOpen) return null;

  const totalCount = sessionQueue.length;
  const progressPercent =
    totalCount > 0
      ? isCompleted
        ? 100
        : Math.round(((currentIndex + 1) / totalCount) * 100)
      : 100;
  const isLastItem = currentIndex >= totalCount - 1;
  const activePlatforms = splitPlatforms(platform);
  const showBannerField = Boolean(currentItem?.needsBannerImage || bannerImage.trim());

  const handleUploadImage = async (file: File, target: 'cover' | 'banner') => {
    setErrorMsg(null);
    if (target === 'cover') setIsUploadingCover(true);
    else setIsUploadingBanner(true);
    try {
      const url = await uploadToImgBB(file);
      if (target === 'cover') setCoverImage(url);
      else setBannerImage(url);
    } catch (err: any) {
      setErrorMsg(err?.message || `Failed to upload ${target} image to ImgBB.`);
    } finally {
      if (target === 'cover') setIsUploadingCover(false);
      else setIsUploadingBanner(false);
    }
  };

  const advanceToNext = () => {
    if (isLastItem) {
      setIsCompleted(true);
    } else {
      setCurrentIndex((prev) => Math.min(totalCount - 1, prev + 1));
    }
  };

  const handleSaveAndNext = async () => {
    if (!currentItem || isSaving) return;
    setErrorMsg(null);
    setSuccessFlash(null);

    const nextPlatform = platform.trim();
    const nextWatchUrl = watchUrl.trim();
    const nextCover = coverImage.trim();
    const nextBanner = bannerImage.trim();

    if (!isValidHttpUrl(nextWatchUrl)) {
      setErrorMsg('Watch URL must start with http:// or https://.');
      return;
    }
    if (!isValidHttpUrl(nextCover)) {
      setErrorMsg('Cover image URL must start with http:// or https://.');
      return;
    }
    if (!isValidHttpUrl(nextBanner)) {
      setErrorMsg('Banner image URL must start with http:// or https://.');
      return;
    }

    const patch: RapidFixPatch = {};
    if (nextPlatform !== (currentItem.platform || '').trim()) {
      patch.platform = nextPlatform;
    }
    if (nextWatchUrl !== (currentItem.watch_url || '').trim()) {
      patch.watch_url = nextWatchUrl;
    }
    if (nextCover !== (currentItem.cover_image || '').trim()) {
      patch.cover_image = nextCover;
    }
    if (showBannerField && nextBanner !== (currentItem.banner_image || '').trim()) {
      patch.banner_image = nextBanner;
    }

    // If admin filled nothing new, show a clear prompt instead of issuing a no-op write.
    if (Object.keys(patch).length === 0) {
      setErrorMsg('Make at least one change above, or tap Skip to move to the next item.');
      return;
    }

    setIsSaving(true);
    try {
      await cloudflareApi.updateAnime(currentItem.animeId, patch);

      const resolvedCategories: string[] = [];
      if (
        currentItem.needsPlatformLink &&
        (patch.platform !== undefined || patch.watch_url !== undefined) &&
        (nextPlatform || nextWatchUrl)
      ) {
        resolvedCategories.push('missing_platform_links');
      }
      if (
        (patch.cover_image !== undefined && nextCover) ||
        (patch.banner_image !== undefined && nextBanner)
      ) {
        if (currentItem.categories.includes('missing_artwork')) {
          resolvedCategories.push('missing_artwork');
        }
        if (currentItem.categories.includes('non_imgbb_images')) {
          const isCoverImgbb = !nextCover || /imgbb|i\.ibb\.co/i.test(nextCover);
          const isBannerImgbb = !nextBanner || /imgbb|i\.ibb\.co/i.test(nextBanner);
          if (isCoverImgbb && isBannerImgbb) {
            resolvedCategories.push('non_imgbb_images');
          }
        }
      }

      onItemFixed(currentItem.animeId, patch, resolvedCategories);
      setSavedCount((c) => c + 1);
      setSuccessFlash(`Saved #${currentItem.animeId} (${currentItem.title})`);
      advanceToNext();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save changes to D1. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Rapid-Fix Queue"
      data-testid="rapid-fix-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div className="relative w-full max-w-xl h-full bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] shadow-2xl flex flex-col text-[var(--text-primary)]">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-[var(--border-subtle)] space-y-3 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 text-[var(--accent-primary)] text-[11px] font-extrabold uppercase tracking-wide">
                  <Zap className="w-3.5 h-3.5" />
                  {isCompleted
                    ? 'Queue Complete'
                    : `Fix ${currentIndex + 1} of ${totalCount}`}
                </span>
                {savedCount > 0 && (
                  <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                    {savedCount} saved
                  </span>
                )}
              </div>
              <h2 className="text-base sm:text-lg font-extrabold mt-2 leading-snug break-words">
                {isCompleted
                  ? 'All caught up!'
                  : currentItem
                    ? `${currentItem.title}`
                    : 'Rapid-Fix Queue'}
              </h2>
              {!isCompleted && currentItem && (
                <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                  <span className="text-[11px] font-mono text-[var(--text-secondary)]">
                    #{currentItem.animeId}
                  </span>
                  {currentItem.labels.map((label) => (
                    <span
                      key={label}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase border ${
                        currentItem.severity === 'critical'
                          ? 'bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30'
                          : 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
                      }`}
                    >
                      {label}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Rapid-Fix Queue"
              data-testid="rapid-fix-close-btn"
              className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="w-full h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
            <div
              className="h-full bg-[var(--accent-primary)] transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
          {successFlash && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span className="break-words">{successFlash}</span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs font-semibold text-red-600 dark:text-red-400 flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="break-words">{errorMsg}</span>
            </div>
          )}

          {isCompleted ? (
            <div className="py-12 text-center space-y-3">
              <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto" />
              <h3 className="text-lg font-extrabold">Rapid-Fix Queue Finished</h3>
              <p className="text-sm text-[var(--text-secondary)] max-w-sm mx-auto">
                {savedCount > 0
                  ? `You updated ${savedCount} catalog ${savedCount === 1 ? 'entry' : 'entries'} with zero extra D1 scans.`
                  : 'No changes were saved during this pass.'}
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary,#fff)] text-sm font-bold cursor-pointer"
                >
                  Back to Data Health
                </button>
              </div>
            </div>
          ) : currentItem ? (
            <>
              {currentItem.details.length > 0 && (
                <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                    Flagged Details
                  </div>
                  {currentItem.details.map((d, i) => (
                    <p key={i} className="text-xs text-[var(--text-primary)] break-words">
                      {d}
                    </p>
                  ))}
                </div>
              )}

              {/* Platform & Official Watch Link */}
              <div
                className={`p-4 rounded-2xl border space-y-3 ${
                  currentItem.needsPlatformLink
                    ? 'bg-[var(--accent-primary)]/5 border-[var(--accent-primary)]/35'
                    : 'bg-[var(--bg-elevated)]/60 border-[var(--border-subtle)]'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                  <Link2 className="w-4 h-4 text-[var(--accent-primary)]" />
                  <span>OTT Platform &amp; Watch URL</span>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="rapid-fix-platform"
                    className="block text-xs font-bold text-[var(--text-primary)]"
                  >
                    Official Platform(s) (pipe-separated)
                  </label>
                  <input
                    id="rapid-fix-platform"
                    data-testid="rapid-fix-platform-input"
                    type="text"
                    value={platform}
                    onChange={(e) => setPlatform(e.target.value)}
                    placeholder="e.g., Crunchyroll|YouTube (Muse India)"
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]/40"
                  />
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {RAPID_FIX_PLATFORM_PRESETS.map((preset) => {
                      const selected = activePlatforms.some(
                        (p) => p.toLowerCase() === preset.toLowerCase()
                      );
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setPlatform((prev) => togglePlatformValue(prev, preset))}
                          className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary,#fff)] border-[var(--accent-primary)]'
                              : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="rapid-fix-watch-url"
                    className="block text-xs font-bold text-[var(--text-primary)]"
                  >
                    Official Watch URL
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="rapid-fix-watch-url"
                      data-testid="rapid-fix-watch-url-input"
                      type="url"
                      value={watchUrl}
                      onChange={(e) => setWatchUrl(e.target.value)}
                      placeholder="https://www.crunchyroll.com/..."
                      className="flex-1 min-w-0 min-h-[44px] px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]/40"
                    />
                    {watchUrl.trim() && isValidHttpUrl(watchUrl) && (
                      <a
                        href={watchUrl.trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Open watch URL"
                        className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center hover:text-[var(--accent-primary)] shrink-0"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    )}
                  </div>
                </div>
              </div>

              {/* Cover & Banner Images */}
              <div
                className={`p-4 rounded-2xl border space-y-4 ${
                  currentItem.needsCoverImage || currentItem.needsBannerImage
                    ? 'bg-[var(--accent-primary)]/5 border-[var(--accent-primary)]/35'
                    : 'bg-[var(--bg-elevated)]/60 border-[var(--border-subtle)]'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                  <ImageIcon className="w-4 h-4 text-[var(--accent-primary)]" />
                  <span>Poster &amp; Artwork (ImgBB Hosting)</span>
                </div>

                {/* Cover image */}
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="w-20 h-28 rounded-xl overflow-hidden bg-[var(--bg-surface)] border border-[var(--border-subtle)] shrink-0">
                    <img
                      src={coverImage.trim() || '/logo.png'}
                      alt={currentItem.title}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="flex-1 min-w-0 space-y-2">
                    <label
                      htmlFor="rapid-fix-cover-url"
                      className="block text-xs font-bold text-[var(--text-primary)]"
                    >
                      Cover Poster URL
                    </label>
                    <input
                      id="rapid-fix-cover-url"
                      data-testid="rapid-fix-cover-url-input"
                      type="url"
                      value={coverImage}
                      onChange={(e) => setCoverImage(e.target.value)}
                      placeholder="https://i.ibb.co/..."
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]/40"
                    />
                    <input
                      ref={coverFileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleUploadImage(file, 'cover');
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => coverFileInputRef.current?.click()}
                      disabled={isUploadingCover}
                      className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {isUploadingCover ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
                      ) : (
                        <Upload className="w-4 h-4 text-[var(--accent-primary)]" />
                      )}
                      <span>{isUploadingCover ? 'Uploading...' : 'Upload Poster to ImgBB'}</span>
                    </button>
                  </div>
                </div>

                {/* Banner image (shown when flagged or already populated) */}
                {showBannerField && (
                  <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
                    <label
                      htmlFor="rapid-fix-banner-url"
                      className="block text-xs font-bold text-[var(--text-primary)]"
                    >
                      Banner Image URL
                    </label>
                    {bannerImage.trim() && isValidHttpUrl(bannerImage) && (
                      <div className="w-full h-24 rounded-xl overflow-hidden bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                        <img
                          src={bannerImage.trim()}
                          alt={`${currentItem.title} banner`}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                    <input
                      id="rapid-fix-banner-url"
                      data-testid="rapid-fix-banner-url-input"
                      type="url"
                      value={bannerImage}
                      onChange={(e) => setBannerImage(e.target.value)}
                      placeholder="https://i.ibb.co/..."
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]/40"
                    />
                    <input
                      ref={bannerFileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleUploadImage(file, 'banner');
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => bannerFileInputRef.current?.click()}
                      disabled={isUploadingBanner}
                      className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {isUploadingBanner ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
                      ) : (
                        <Upload className="w-4 h-4 text-[var(--accent-primary)]" />
                      )}
                      <span>{isUploadingBanner ? 'Uploading...' : 'Upload Banner to ImgBB'}</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>

        {/* Footer */}
        {!isCompleted && currentItem && (
          <div className="p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))}
                disabled={currentIndex === 0 || isSaving}
                className="min-h-[44px] px-3 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-bold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Prev</span>
              </button>
              <button
                type="button"
                onClick={advanceToNext}
                disabled={isSaving}
                data-testid="rapid-fix-skip-btn"
                className="min-h-[44px] px-3 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
              >
                <SkipForward className="w-4 h-4" />
                <span>Skip</span>
              </button>
              {onOpenFullEditor && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenFullEditor(
                      {
                        ...currentItem.rawRow,
                        id: currentItem.animeId,
                        title: currentItem.title,
                        slug: currentItem.slug,
                        cover_image: coverImage || currentItem.cover_image,
                        banner_image: bannerImage || currentItem.banner_image,
                        platform: platform || currentItem.platform,
                        watch_url: watchUrl || currentItem.watch_url,
                      },
                      currentItem.needsPlatformLink ? 'dubs' : 'identity'
                    );
                  }}
                  disabled={isSaving}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Full Editor</span>
                </button>
              )}
            </div>

            <button
              type="button"
              data-testid="rapid-fix-save-next-btn"
              onClick={handleSaveAndNext}
              disabled={isSaving || isUploadingCover || isUploadingBanner}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--accent-primary)] hover:opacity-95 text-[var(--accent-on-primary,#fff)] text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <span>{isLastItem ? 'Save & Finish' : 'Save & Next'}</span>
                  <ChevronRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
