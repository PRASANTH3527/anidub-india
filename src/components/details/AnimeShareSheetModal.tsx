import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  MessageCircle,
  Send,
  Share2,
  Smartphone,
  Star,
  Tv,
  X,
} from 'lucide-react';
import { buildAnimeSharePayload, SITE_ORIGIN } from '../../utils/seoMeta';
import { downloadAnimeStoryCardPng } from '../../utils/storyCardGenerator';

export interface AnimeShareSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  slugOrId: string | number;
  posterUrl?: string | null;
  releaseYear?: number | null;
  dubLanguages: string[];
  platforms: string[];
  score?: number | null;
  scoreCount?: number | null;
  officialWatchLinks?: Array<{ name: string; url?: string | null; isFree?: boolean }>;
  onShowToast?: (message: string, type?: 'success' | 'info' | 'error') => void;
}

function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => fallbackCopyText(text));
  }
  return Promise.resolve(fallbackCopyText(text));
}

function fallbackCopyText(text: string): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const AnimeShareSheetModal: React.FC<AnimeShareSheetModalProps> = ({
  isOpen,
  onClose,
  title,
  slugOrId,
  posterUrl,
  releaseYear,
  dubLanguages,
  platforms,
  score,
  scoreCount,
  officialWatchLinks,
  onShowToast,
}) => {
  const [copiedAction, setCopiedAction] = useState<'post' | 'link' | 'creator' | null>(null);
  const [storyCardState, setStoryCardState] = useState<'idle' | 'generating' | 'saved'>('idle');

  useEffect(() => {
    if (!isOpen) {
      setCopiedAction(null);
      setStoryCardState('idle');
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const currentOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : SITE_ORIGIN;

  const payload = useMemo(
    () =>
      buildAnimeSharePayload({
        title,
        slugOrId,
        releaseYear,
        dubLanguages,
        platforms,
        score,
        scoreCount,
        origin: currentOrigin,
        officialWatchLinks,
      }),
    [title, slugOrId, releaseYear, dubLanguages, platforms, score, scoreCount, currentOrigin, officialWatchLinks]
  );

  const supportsNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  if (!isOpen) return null;

  const handleCopyFormattedPost = async () => {
    const ok = await copyTextToClipboard(payload.formattedPostText);
    if (ok) {
      setCopiedAction('post');
      onShowToast?.('Formatted post copied for WhatsApp / Telegram!', 'success');
      setTimeout(() => setCopiedAction((prev) => (prev === 'post' ? null : prev)), 2200);
    } else {
      onShowToast?.('Could not copy formatted post', 'error');
    }
  };

  const handleCopyCreatorDescription = async () => {
    const ok = await copyTextToClipboard(payload.creatorDescriptionText);
    if (ok) {
      setCopiedAction('creator');
      onShowToast?.('Telegram / YouTube description block copied!', 'success');
      setTimeout(() => setCopiedAction((prev) => (prev === 'creator' ? null : prev)), 2200);
    } else {
      onShowToast?.('Could not copy description block', 'error');
    }
  };

  const handleCopyLink = async () => {
    const ok = await copyTextToClipboard(payload.shareUrl);
    if (ok) {
      setCopiedAction('link');
      onShowToast?.('Clean anime link copied to clipboard', 'info');
      setTimeout(() => setCopiedAction((prev) => (prev === 'link' ? null : prev)), 2200);
    } else {
      onShowToast?.('Could not copy link', 'error');
    }
  };

  const handleNativeMoreApps = async () => {
    if (!supportsNativeShare) return;
    try {
      await navigator.share({
        title: `${title} — Indian Dub & OTT Streaming Guide`,
        text: payload.captionText,
        url: payload.shareUrl,
      });
    } catch {
      // User dismissed native share sheet
    }
  };

  const handleDownloadStoryCard = async () => {
    if (storyCardState === 'generating') return;
    setStoryCardState('generating');
    try {
      const result = await downloadAnimeStoryCardPng({
        title,
        slugOrId,
        posterUrl,
        releaseYear,
        dubLanguages,
        platforms,
        score,
        scoreCount,
        origin: currentOrigin,
      });
      if (result.cancelled) {
        setStoryCardState('idle');
        return;
      }
      setStoryCardState('saved');
      const sizeKb =
        typeof result.sizeBytes === 'number' && result.sizeBytes > 0
          ? ` (${Math.max(1, Math.round(result.sizeBytes / 1024))} KB)`
          : '';
      onShowToast?.(
        result.shareMode === 'native-share'
          ? `Ready to post 9:16 Story Card JPEG${sizeKb}!`
          : result.usedPosterFallback
            ? `Saved 9:16 Story Card JPEG${sizeKb}! (Poster used clean fallback due to host CORS)`
            : `Saved 9:16 Story Card JPEG${sizeKb} for WhatsApp Status & Instagram Stories!`,
        'success'
      );
      window.setTimeout(() => {
        setStoryCardState((prev) => (prev === 'saved' ? 'idle' : prev));
      }, 2400);
    } catch {
      setStoryCardState('idle');
      onShowToast?.('Could not generate Story Card. Please try again.', 'error');
    }
  };

  const displayLanguages = dubLanguages.length > 0 ? dubLanguages : ['Indian Regional Dub'];
  const displayPlatforms = platforms.length > 0 ? platforms : ['Official India Guide'];
  const cleanPoster =
    posterUrl && posterUrl !== '/logo.png' && !posterUrl.endsWith('/logo.png')
      ? posterUrl
      : '/logo.png';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="anime-share-sheet-title"
      data-testid="anime-share-sheet-modal"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/75 backdrop-blur-sm animate-backdrop-fade"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Bottom Sheet / Modal Container */}
      <div className="relative z-10 w-full sm:max-w-md rounded-t-[24px] sm:rounded-[22px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden animate-sheet-up">
        {/* Mobile Drag Handle Pill */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5">
          <div className="w-10 h-1 rounded-full bg-[var(--border-strong)] opacity-70" />
        </div>

        {/* Sheet Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 pt-3.5 pb-3 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-[10px] bg-[var(--accent-soft)] border border-[var(--accent-primary)]/30 flex items-center justify-center shrink-0">
              <Share2 className="w-4 h-4 text-[var(--accent-primary)]" />
            </div>
            <div className="min-w-0">
              <h2
                id="anime-share-sheet-title"
                className="text-[15px] font-bold text-[var(--text-primary)] truncate"
              >
                Share Anime Dub Guide
              </h2>
              <p className="text-[11px] text-[var(--text-secondary)] truncate">
                Rich preview card ready for WhatsApp, Telegram &amp; Discord
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close share sheet"
            data-testid="close-share-sheet-btn"
            className="w-8 h-8 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] flex items-center justify-center transition-transform duration-150 active:scale-[0.97] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* 1. Compact Live Preview Card */}
          <div
            data-testid="share-sheet-live-preview-card"
            className="rounded-[14px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 flex items-start gap-3.5"
          >
            <div className="w-16 h-24 rounded-[10px] overflow-hidden bg-[var(--bg-surface)] border border-[var(--border-subtle)] shrink-0 shadow-sm">
              <img
                src={cleanPoster}
                alt={title}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.src = '/logo.png';
                }}
                className="w-full h-full object-cover"
              />
            </div>

            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-[14px] font-extrabold text-[var(--text-primary)] leading-snug line-clamp-2">
                  {title}
                  {releaseYear && releaseYear > 1950 ? (
                    <span className="font-semibold text-[var(--text-muted)]">
                      {' '}({releaseYear})
                    </span>
                  ) : null}
                </h3>

                {typeof score === 'number' && Number.isFinite(score) && score > 0 && (
                  <span
                    data-testid="share-preview-score"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[7px] bg-[#F59E0B]/15 border border-[#F59E0B]/35 text-[#B45309] dark:text-[#FBBF24] text-[11px] font-extrabold tabular-nums shrink-0"
                  >
                    <Star className="w-3 h-3 fill-current" />
                    {score.toFixed(1)}
                  </span>
                )}
              </div>

              {/* Dub Language Badges */}
              <div
                data-testid="share-preview-dub-badges"
                className="flex flex-wrap items-center gap-1"
              >
                {displayLanguages.slice(0, 5).map((lang) => (
                  <span
                    key={lang}
                    className="px-2 py-0.5 rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent-primary)] border border-[var(--accent-primary)]/25 text-[10.5px] font-bold"
                  >
                    {lang}
                  </span>
                ))}
                {displayLanguages.length > 5 && (
                  <span className="px-1.5 py-0.5 rounded-[6px] bg-[var(--bg-surface)] text-[var(--text-muted)] text-[10px] font-semibold">
                    +{displayLanguages.length - 5}
                  </span>
                )}
              </div>

              {/* Official OTT Platform Names */}
              <div
                data-testid="share-preview-platforms"
                className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--text-secondary)] truncate pt-0.5"
              >
                <Tv className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                <span className="truncate">{displayPlatforms.join(' • ')}</span>
              </div>
            </div>
          </div>

          {/* 2. Primary Social Actions: WhatsApp & Telegram */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <a
              href={payload.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="share-whatsapp-btn"
              className="min-h-[46px] px-4 rounded-[12px] bg-[#25D366] hover:bg-[#20BD5A] text-white font-bold text-[13px] flex items-center justify-center gap-2 shadow-sm transition-transform duration-150 active:scale-[0.97]"
            >
              <MessageCircle className="w-4 h-4 fill-current shrink-0" />
              <span>Share on WhatsApp</span>
              <ExternalLink className="w-3.5 h-3.5 opacity-80 ml-auto shrink-0" />
            </a>

            <a
              href={payload.telegramUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="share-telegram-btn"
              className="min-h-[46px] px-4 rounded-[12px] bg-[#229ED9] hover:bg-[#1E8EC4] text-white font-bold text-[13px] flex items-center justify-center gap-2 shadow-sm transition-transform duration-150 active:scale-[0.97]"
            >
              <Send className="w-4 h-4 shrink-0" />
              <span>Share on Telegram</span>
              <ExternalLink className="w-3.5 h-3.5 opacity-80 ml-auto shrink-0" />
            </a>
          </div>

          {/* 2b. Client-side 9:16 Story Card PNG Generator (WhatsApp Status / Instagram / Telegram) */}
          <button
            type="button"
            onClick={() => void handleDownloadStoryCard()}
            disabled={storyCardState === 'generating'}
            data-testid="share-download-story-card-btn"
            className={`w-full min-h-[50px] px-4 rounded-[12px] border font-bold text-[13px] flex items-center justify-between gap-3 transition-all duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-75 disabled:cursor-wait ${
              storyCardState === 'saved'
                ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-300'
                : 'bg-gradient-to-r from-[#19142B] via-[#22193C] to-[#161227] hover:from-[#211A38] hover:to-[#1E1734] border-[var(--accent-primary)]/45 text-white shadow-sm'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0 text-left">
              <span className="w-8 h-8 rounded-[9px] bg-[var(--accent-primary)]/25 border border-[var(--accent-primary)]/40 flex items-center justify-center shrink-0">
                {storyCardState === 'generating' ? (
                  <Loader2 className="w-4 h-4 text-[var(--accent-hover)] animate-spin" />
                ) : storyCardState === 'saved' ? (
                  <Check className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Smartphone className="w-4 h-4 text-[#C4B5FD]" />
                )}
              </span>
              <span className="min-w-0">
                <span className="block leading-tight truncate">
                  {storyCardState === 'generating'
                    ? 'Preparing Story Card JPEG...'
                    : storyCardState === 'saved'
                      ? 'Story Card Ready!'
                      : 'Download Story Card (9:16)'}
                </span>
                <span
                  className={`block text-[10.5px] font-medium leading-tight truncate mt-0.5 ${
                    storyCardState === 'saved'
                      ? 'text-emerald-600/90 dark:text-emerald-300/80'
                      : 'text-zinc-300/85'
                  }`}
                >
                  Crisp JPEG for 1-tap WhatsApp Status &amp; Instagram Stories
                </span>
              </span>
            </span>
            <Download className="w-4 h-4 shrink-0 opacity-90" />
          </button>

          {/* 3. Copy Formatted Post (for Channels / Groups) */}
          <div className="rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Formatted Group / Channel Post
              </span>
              <button
                type="button"
                onClick={() => void handleCopyFormattedPost()}
                data-testid="share-copy-formatted-post-btn"
                className={`min-h-[34px] px-3 rounded-[9px] text-[12px] font-bold inline-flex items-center gap-1.5 border transition-transform duration-150 active:scale-[0.97] cursor-pointer ${
                  copiedAction === 'post'
                    ? 'bg-[#34D399]/15 text-[#059669] dark:text-[#34D399] border-[#34D399]/40'
                    : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                }`}
              >
                {copiedAction === 'post' ? (
                  <>
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span>Post Copied!</span>
                  </>
                ) : (
                  <>
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span>Copy Formatted Post</span>
                  </>
                )}
              </button>
            </div>

            <pre
              data-testid="share-formatted-post-preview"
              className="text-[11.5px] leading-relaxed text-[var(--text-secondary)] font-sans whitespace-pre-wrap break-words bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[9px] p-2.5 select-all"
            >
              {payload.formattedPostText}
            </pre>

            <button
              type="button"
              onClick={() => void handleCopyCreatorDescription()}
              data-testid="share-copy-creator-block-btn"
              className={`w-full min-h-[42px] px-3.5 rounded-[10px] text-[12px] font-bold inline-flex items-center justify-center gap-2 border transition-transform duration-150 active:scale-[0.98] cursor-pointer ${
                copiedAction === 'creator'
                  ? 'bg-[#34D399]/15 text-[#059669] dark:text-[#34D399] border-[#34D399]/40'
                  : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50'
              }`}
            >
              {copiedAction === 'creator' ? (
                <>
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>Description Block Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                  <span>Copy Telegram / YouTube Description Block</span>
                </>
              )}
            </button>
          </div>

          {/* 4. Copy Clean Link (+ Native "More apps..." when navigator.share is supported) */}
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0 min-h-[42px] px-3 rounded-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center gap-2">
              <Link2 className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <span
                data-testid="share-clean-url-text"
                className="text-[12px] font-mono text-[var(--text-secondary)] truncate select-all"
              >
                {payload.shareUrl}
              </span>
            </div>

            <button
              type="button"
              onClick={() => void handleCopyLink()}
              data-testid="share-copy-link-btn"
              className={`min-h-[42px] px-3.5 rounded-[11px] text-[12px] font-bold inline-flex items-center justify-center gap-1.5 border shrink-0 transition-transform duration-150 active:scale-[0.97] cursor-pointer ${
                copiedAction === 'link'
                  ? 'bg-[#34D399]/15 text-[#059669] dark:text-[#34D399] border-[#34D399]/40'
                  : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)]'
              }`}
            >
              {copiedAction === 'link' ? (
                <>
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                  <span>Copy Link</span>
                </>
              )}
            </button>

            {supportsNativeShare && (
              <button
                type="button"
                onClick={() => void handleNativeMoreApps()}
                data-testid="share-native-more-apps-btn"
                className="min-h-[42px] px-3 rounded-[11px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] text-[12px] font-bold inline-flex items-center justify-center gap-1.5 shrink-0 transition-transform duration-150 active:scale-[0.97] cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5 shrink-0" />
                <span>More apps...</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
