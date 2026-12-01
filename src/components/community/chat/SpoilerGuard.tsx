import React from 'react';
import { Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { getAnimeWatchProgress } from '../../../utils/watchProgress';

export interface EpisodeSpoilerEvaluationInput {
  isSpoiler?: boolean;
  spoilerAnimeId?: string | number | null;
  spoilerSeason?: number | null;
  spoilerEpisode?: number | null;
  spoilerShieldEnabled: boolean;
  isManuallyRevealed: boolean;
  userWatchedSeason?: number | null;
  userWatchedEpisode?: number | null;
  userCompletedAnime?: boolean;
}

export interface EpisodeSpoilerEvaluationResult {
  shouldMask: boolean;
  isEpisodeSafe: boolean;
  maskHeadline: string;
  maskSubtext: string;
  safeBadgeLabel: string | null;
}

/**
 * Pure threshold evaluator for Episode-Based Smart Spoiler Shield.
 * - If spoilerEpisode is set and user's tracked watch progress < spoilerEpisode (or untracked),
 *   masks with "Spoiler protected — You haven't reached Episode {X}".
 * - If user's tracked watch progress >= spoilerEpisode (or completed), displays naturally with "Ep {X} safe".
 */
export function evaluateEpisodeSpoilerShield(
  input: EpisodeSpoilerEvaluationInput
): EpisodeSpoilerEvaluationResult {
  const targetEp =
    input.spoilerEpisode !== null &&
    input.spoilerEpisode !== undefined &&
    Number(input.spoilerEpisode) > 0
      ? Number(input.spoilerEpisode)
      : null;

  const targetSeason =
    input.spoilerSeason !== null &&
    input.spoilerSeason !== undefined &&
    Number(input.spoilerSeason) > 0
      ? Number(input.spoilerSeason)
      : 1;

  const hasSpoilerTag = Boolean(input.isSpoiler || targetEp);

  if (!hasSpoilerTag) {
    return {
      shouldMask: false,
      isEpisodeSafe: false,
      maskHeadline: '',
      maskSubtext: '',
      safeBadgeLabel: null,
    };
  }

  if (targetEp !== null) {
    const watchedSeason = Number(input.userWatchedSeason || 0);
    const watchedEp = Number(input.userWatchedEpisode || 0);
    const hasReachedEpisode =
      Boolean(input.userCompletedAnime) ||
      watchedSeason > targetSeason ||
      (watchedSeason === targetSeason && watchedEp >= targetEp) ||
      (watchedSeason === 0 && watchedEp >= targetEp);

    if (hasReachedEpisode) {
      return {
        shouldMask: false,
        isEpisodeSafe: true,
        maskHeadline: '',
        maskSubtext: '',
        safeBadgeLabel: `Ep ${targetEp} safe`,
      };
    }

    if (input.isManuallyRevealed || !input.spoilerShieldEnabled) {
      return {
        shouldMask: false,
        isEpisodeSafe: false,
        maskHeadline: '',
        maskSubtext: '',
        safeBadgeLabel: null,
      };
    }

    const seasonPrefix = targetSeason > 1 ? `S${targetSeason} ` : '';
    return {
      shouldMask: true,
      isEpisodeSafe: false,
      maskHeadline: `Spoiler protected — You haven't reached ${seasonPrefix}Episode ${targetEp}`,
      maskSubtext:
        watchedEp > 0
          ? `Your library progress: Episode ${watchedEp}`
          : 'Not tracked in your library yet',
      safeBadgeLabel: null,
    };
  }

  // Standard non-episode spoiler tag
  if (input.isManuallyRevealed || !input.spoilerShieldEnabled) {
    return {
      shouldMask: false,
      isEpisodeSafe: false,
      maskHeadline: '',
      maskSubtext: '',
      safeBadgeLabel: null,
    };
  }

  return {
    shouldMask: true,
    isEpisodeSafe: false,
    maskHeadline: 'Spoiler Hidden',
    maskSubtext: 'Tap to reveal spoiler message',
    safeBadgeLabel: null,
  };
}

interface SpoilerGuardProps {
  messageId: string;
  isSpoiler?: boolean;
  spoilerAnimeId?: string | null;
  spoilerAnimeTitle?: string | null;
  spoilerSeason?: number | null;
  spoilerEpisode?: number | null;
  spoilerShieldEnabled: boolean;
  isManuallyRevealed: boolean;
  onReveal: (messageId: string) => void;
  userId?: string | null;
  children: React.ReactNode;
}

export const SpoilerGuard: React.FC<SpoilerGuardProps> = ({
  messageId,
  isSpoiler,
  spoilerAnimeId,
  spoilerAnimeTitle,
  spoilerSeason,
  spoilerEpisode,
  spoilerShieldEnabled,
  isManuallyRevealed,
  onReveal,
  userId,
  children,
}) => {
  const progress =
    spoilerAnimeId && Number(spoilerAnimeId) > 0
      ? getAnimeWatchProgress(spoilerAnimeId, undefined, userId)
      : null;

  const evaluation = evaluateEpisodeSpoilerShield({
    isSpoiler,
    spoilerAnimeId,
    spoilerSeason,
    spoilerEpisode,
    spoilerShieldEnabled,
    isManuallyRevealed,
    userWatchedSeason: progress?.season ?? null,
    userWatchedEpisode: progress?.episode ?? null,
    userCompletedAnime: progress?.completed ?? false,
  });

  if (evaluation.shouldMask) {
    return (
      <div
        data-testid="chat-spoiler-blur-card"
        className="my-0.5 p-2.5 rounded-xl bg-[var(--bg-surface)] border border-amber-500/30 flex flex-col gap-2 text-left"
      >
        <div className="flex items-start gap-2">
          <EyeOff className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            {spoilerAnimeTitle && (
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 block truncate">
                {spoilerAnimeTitle}
              </span>
            )}
            <span className="text-[12px] font-bold text-[var(--text-primary)] block leading-snug">
              {evaluation.maskHeadline}
            </span>
            <span className="text-[11px] text-[var(--text-muted)] block mt-0.5">
              {evaluation.maskSubtext}
            </span>
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            data-testid="chat-spoiler-reveal-btn"
            onClick={() => onReveal(messageId)}
            className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 text-[11px] font-bold transition-colors"
          >
            Reveal anyway
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      {evaluation.isEpisodeSafe && evaluation.safeBadgeLabel ? (
        <span
          data-testid="chat-spoiler-safe-badge"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 mr-1.5 rounded text-[10px] font-bold uppercase bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 align-middle"
        >
          <ShieldCheck className="w-2.5 h-2.5" />
          {evaluation.safeBadgeLabel}
        </span>
      ) : (isSpoiler || spoilerEpisode) ? (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 mr-1.5 rounded text-[10px] font-bold uppercase bg-amber-500/15 text-amber-400 align-middle">
          <Eye className="w-2.5 h-2.5" />
          {spoilerEpisode
            ? `${spoilerSeason && spoilerSeason > 1 ? `S${spoilerSeason} ` : ''}Ep ${spoilerEpisode} Spoiler`
            : 'Spoiler'}
        </span>
      ) : null}
      {children}
    </div>
  );
};
