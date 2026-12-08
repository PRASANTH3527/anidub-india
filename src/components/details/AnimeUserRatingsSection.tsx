import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Edit3,
  Send,
  Star,
  Trash2,
  Users,
} from 'lucide-react';
import {
  getAnimeScoreVerdictLabel,
  type AnimeUserRatingsData,
} from '../../utils/animeDetailsV2';

export interface AnimeUserRatingSubmitPayload {
  rating: number;
  review_text?: string;
  has_spoilers?: boolean;
}

export interface AnimeUserRatingsSectionProps {
  animeTitle: string;
  data: AnimeUserRatingsData;
  user?: { id?: string; name?: string; email?: string; isAdmin?: boolean } | null;
  submitState: 'idle' | 'posting' | 'failed';
  submitError: string | null;
  isDeleting?: boolean;
  onSubmitRating: (payload: AnimeUserRatingSubmitPayload) => Promise<void>;
  onDeleteOwnRating: () => Promise<void>;
  onSignInClick?: () => void;
  postingLabel?: string;
  retryLabel?: string;
}

const SCORE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const DISTRIBUTION_ORDER = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1] as const;

export const AnimeUserRatingsSection: React.FC<AnimeUserRatingsSectionProps> = ({
  animeTitle,
  data,
  user,
  submitState,
  submitError,
  isDeleting = false,
  onSubmitRating,
  onDeleteOwnRating,
  onSignInClick,
  postingLabel = 'Saving…',
  retryLabel = 'Failed — Retry',
}) => {
  const current = data.currentUserRating;
  const [selectedScore, setSelectedScore] = useState<number>(() => current?.rating || 9);
  const [reviewText, setReviewText] = useState<string>(() => current?.review_text || '');
  const [hasSpoilers, setHasSpoilers] = useState<boolean>(() => Boolean(current?.has_spoilers));
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [lastSubmittedPayload, setLastSubmittedPayload] =
    useState<AnimeUserRatingSubmitPayload | null>(null);
  const [poppedScore, setPoppedScore] = useState<number | null>(null);
  const [isBreakdownOpen, setIsBreakdownOpen] = useState<boolean>(false);

  useEffect(() => {
    setIsBreakdownOpen(false);
  }, [data.anime_id]);

  useEffect(() => {
    if (current) {
      setSelectedScore(current.rating);
      setReviewText(current.review_text || '');
      setHasSpoilers(Boolean(current.has_spoilers));
      setIsEditing(false);
    } else {
      setSelectedScore(9);
      setReviewText('');
      setHasSpoilers(false);
      setIsEditing(false);
    }
  }, [current?.id, current?.rating, current?.review_text, current?.has_spoilers, data.anime_id]);

  const showCompactRatedState = Boolean(current && !isEditing);
  const verdictLabel = getAnimeScoreVerdictLabel(selectedScore);

  const handleSubmit = async (
    e?: React.FormEvent,
    retryPayload?: AnimeUserRatingSubmitPayload | null
  ) => {
    if (e) e.preventDefault();

    if (!user?.id) {
      onSignInClick?.();
      return;
    }

    const payload: AnimeUserRatingSubmitPayload = retryPayload || {
      rating: selectedScore,
      review_text: reviewText.trim() || undefined,
      has_spoilers: hasSpoilers,
    };
    setLastSubmittedPayload(payload);
    try {
      await onSubmitRating(payload);
      setLastSubmittedPayload(null);
      setIsEditing(false);
    } catch {
      // Parent sets submitState = 'failed' and submitError
    }
  };

  const handleStartEditing = () => {
    if (!current) return;
    setSelectedScore(current.rating);
    setReviewText(current.review_text || '');
    setHasSpoilers(Boolean(current.has_spoilers));
    setIsEditing(true);
  };

  const handleDelete = async () => {
    await onDeleteOwnRating();
    setIsEditing(false);
  };

  const maxBucketCount = Math.max(
    1,
    ...DISTRIBUTION_ORDER.map((score) => Number(data.distribution?.[score] || 0))
  );

  return (
    <div className="space-y-4">
      {/* 1. Community Score Summary Card (Compact & Collapsible 1–10 Breakdown) */}
      <section
        id="reviews-user-anime-summary"
        data-testid="anime-user-ratings-summary"
        className="rounded-[var(--radius-card)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3.5 sm:p-4"
      >
        {data.totalRatings > 0 && data.averageRating !== null ? (
          <div>
            {/* Clickable Compact Summary Header Row */}
            <button
              type="button"
              data-testid="toggle-rating-breakdown-btn"
              aria-expanded={isBreakdownOpen}
              aria-controls="anime-rating-breakdown-panel"
              aria-label={
                isBreakdownOpen
                  ? 'Hide 1 to 10 rating breakdown'
                  : 'Show 1 to 10 rating breakdown'
              }
              onClick={() => setIsBreakdownOpen((prev) => !prev)}
              className="group w-full flex items-center justify-between gap-3 text-left rounded-[12px] p-1 -m-1 hover:bg-[var(--bg-elevated)]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 flex-1">
                {/* Score Block */}
                <div className="flex items-baseline gap-1 px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0">
                  <Star className="w-4 h-4 sm:w-5 sm:h-5 text-[#F59E0B] fill-current self-center mr-0.5" />
                  <span
                    data-testid="anime-user-average-score"
                    className="text-[22px] sm:text-[30px] font-extrabold text-[var(--text-primary)] leading-none tabular-nums"
                  >
                    {data.averageRating.toFixed(1)}
                  </span>
                  <span className="text-[11.5px] sm:text-[13px] font-semibold text-[var(--text-muted)]">
                    / 10
                  </span>
                </div>

                {/* Verdict Badge + User Count */}
                <div className="space-y-0.5 sm:space-y-1 min-w-0">
                  <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent-primary)] text-[10.5px] sm:text-[11px] font-bold">
                    {getAnimeScoreVerdictLabel(data.averageRating)}
                  </div>
                  <div
                    data-testid="anime-user-total-count"
                    className="text-[11px] sm:text-[11.5px] font-semibold text-[var(--text-secondary)] flex items-center gap-1 leading-tight"
                  >
                    <Users className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                    <span className="truncate">
                      Based on {data.totalRatings} AniDub{' '}
                      {data.totalRatings === 1 ? 'user' : 'users'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Clean Chevron Dropdown Toggle */}
              <span
                className={`w-8 h-8 rounded-[9px] bg-[var(--bg-elevated)] border flex items-center justify-center shrink-0 transition-colors ${
                  isBreakdownOpen
                    ? 'border-[var(--accent-primary)]/40 text-[var(--accent-primary)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] group-hover:border-[var(--accent-primary)]/35'
                }`}
              >
                <ChevronDown
                  aria-hidden="true"
                  className={`w-4 h-4 transition-transform duration-200 ease-out ${
                    isBreakdownOpen ? 'rotate-180' : 'rotate-0'
                  }`}
                />
              </span>
            </button>

            {/* Collapsible 10-to-1 Visual Distribution Bars */}
            <div
              id="anime-rating-breakdown-panel"
              data-testid="anime-rating-breakdown-panel"
              aria-hidden={!isBreakdownOpen}
              className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                isBreakdownOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
              }`}
            >
              <div className="overflow-hidden">
                <div
                  className="mt-3.5 pt-3.5 border-t border-[var(--border-subtle)] grid grid-cols-2 gap-x-4 gap-y-1.5"
                  aria-label="Rating score distribution"
                >
                  {DISTRIBUTION_ORDER.map((score) => {
                    const count = Number(data.distribution?.[score] || 0);
                    const pct = data.totalRatings > 0 ? (count / data.totalRatings) * 100 : 0;
                    const barWidth = count > 0 ? Math.max(8, (count / maxBucketCount) * 100) : 0;
                    const isUserScore = current?.rating === score;

                    return (
                      <div key={score} className="flex items-center gap-2 text-[11px]">
                        <span
                          className={`w-4 text-right font-bold tabular-nums shrink-0 ${
                            isUserScore
                              ? 'text-[var(--accent-primary)]'
                              : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          {score}
                        </span>
                        <div className="flex-1 h-2 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              isUserScore
                                ? 'bg-[var(--accent-primary)]'
                                : score >= 8
                                  ? 'bg-[#F59E0B]'
                                  : 'bg-[var(--accent-primary)]/70'
                            }`}
                            style={{ width: `${barWidth}%` }}
                          />
                        </div>
                        <span
                          className="w-6 text-right text-[10.5px] font-semibold text-[var(--text-muted)] tabular-nums shrink-0"
                          title={`${count} ratings (${Math.round(pct)}%)`}
                        >
                          {count}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-[12px] bg-[var(--accent-soft)] border border-[var(--accent-primary)]/30 flex items-center justify-center shrink-0">
              <Star className="w-5 h-5 text-[var(--accent-primary)]" />
            </div>
            <div className="min-w-0">
              <div className="text-[14px] font-bold text-[var(--text-primary)]">
                No user ratings yet — be the first!
              </div>
              <p className="text-[12px] text-[var(--text-secondary)]">
                Rate {animeTitle} from 1 to 10 below to set the first AniDub community score.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* 2. Interactive 1–10 Rating Card */}
      <section
        id="reviews-rate-anime-card"
        data-testid="anime-user-rate-card"
        className="rounded-[var(--radius-card)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5 space-y-3.5"
      >
        {showCompactRatedState && current ? (
          <div
            data-testid="user-anime-rating-summary"
            className="flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-9 h-9 rounded-[10px] bg-[#34D399]/15 border border-[#34D399]/35 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4 text-[#059669] dark:text-[#34D399]" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-[14px] font-bold text-[var(--text-primary)]">
                  <span>
                    Your Anime Rating:{' '}
                    <span className="text-[#D97706] dark:text-[#FBBF24] tabular-nums">
                      ★ {current.rating}/10
                    </span>
                  </span>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                    {getAnimeScoreVerdictLabel(current.rating)}
                  </span>
                </div>
                {current.review_text ? (
                  <p className="text-[12px] text-[var(--text-secondary)] line-clamp-2 mt-0.5 break-words">
                    &ldquo;{current.review_text}&rdquo;
                  </p>
                ) : (
                  <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                    Your score counts toward the AniDub community rating for {animeTitle}.
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="edit-user-anime-rating-btn"
                onClick={handleStartEditing}
                className="min-h-[36px] px-3 rounded-[9px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--accent-primary)] border border-[var(--border-subtle)] text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                disabled={isDeleting}
                data-testid="delete-user-anime-rating-btn"
                onClick={() => void handleDelete()}
                aria-label="Delete your anime rating"
                className="min-h-[36px] min-w-[36px] px-2.5 rounded-[9px] bg-[var(--bg-elevated)] hover:bg-[#F87171]/15 text-[var(--text-secondary)] hover:text-[#DC2626] dark:hover:text-[#F87171] border border-[var(--border-subtle)] inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} data-testid="anime-user-rate-form" className="space-y-3.5">
            {/* Header Row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-[9px] bg-[#F59E0B]/15 border border-[#F59E0B]/35 flex items-center justify-center shrink-0">
                  <Star className="w-4 h-4 text-[#D97706] dark:text-[#FBBF24] fill-current" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-[15px] sm:text-[16px] font-bold text-[var(--text-primary)]">
                    Rate this Anime
                  </h2>
                  <p className="text-[11px] text-[var(--text-secondary)] truncate">
                    Score the overall anime story, animation &amp; enjoyment from 1 to 10
                  </p>
                </div>
              </div>

              {isEditing && (
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="min-h-[30px] px-2.5 rounded-[8px] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] text-[11px] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>

            {/* 1–10 Tappable Grid (matches QuickDubRatingCard design) */}
            <div className="rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Your Score:
                </span>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                  <Star className="w-3.5 h-3.5 text-[#D97706] dark:text-[#FBBF24] fill-current" />
                  <span
                    data-testid="live-user-anime-score"
                    className="text-[13px] font-extrabold text-[var(--text-primary)] tabular-nums"
                  >
                    {selectedScore} / 10
                  </span>
                  <span className="text-[11px] font-bold text-[var(--accent-primary)]">
                    · {verdictLabel}
                  </span>
                </div>
              </div>

              <div
                role="radiogroup"
                aria-label="Select anime rating score from 1 to 10"
                className="grid grid-cols-5 sm:grid-cols-10 gap-1.5"
              >
                {SCORE_VALUES.map((val) => {
                  const isSelected = selectedScore === val;
                  const isFilledUpTo = val <= selectedScore;
                  const isPopped = poppedScore === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      data-testid={`anime-score-chip-${val}`}
                      onClick={() => {
                        setSelectedScore(val);
                        setPoppedScore(val);
                      }}
                      onAnimationEnd={() => {
                        if (poppedScore === val) setPoppedScore(null);
                      }}
                      className={`min-h-[38px] rounded-[9px] border text-[13px] font-extrabold tabular-nums flex items-center justify-center transition-transform duration-150 active:scale-[0.97] tab-pill-transition cursor-pointer ${
                        isPopped ? 'animate-micro-pop ' : ''
                      }${
                        isSelected
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] shadow-xs scale-[1.02]'
                          : isFilledUpTo
                            ? 'bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FBBF24] border-[#F59E0B]/35 hover:border-[#F59E0B]'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span>{val}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Optional Quick Review Textarea + Spoilers + Submit */}
            <div className="space-y-2.5">
              <textarea
                rows={2}
                maxLength={2000}
                value={reviewText}
                onChange={(e) => setReviewText(e.target.value)}
                data-testid="anime-user-review-input"
                placeholder="Write a quick review or recommendation (optional)..."
                aria-label="Write a quick anime review (optional)"
                className="w-full px-3.5 py-2.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] resize-y"
              />

              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-3 flex-wrap">
                  <label className="min-h-[38px] inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={hasSpoilers}
                      onChange={(e) => setHasSpoilers(e.target.checked)}
                      className="w-4 h-4 rounded accent-[var(--accent-primary)]"
                    />
                    <span>Spoilers</span>
                  </label>

                  {!user?.id && (
                    <button
                      type="button"
                      onClick={() => onSignInClick?.()}
                      className="text-[11.5px] font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                    >
                      Sign in required to publish
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 ml-auto">
                  {isEditing && (
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => void handleDelete()}
                      className="min-h-[40px] px-3 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[#F87171]/15 text-[var(--text-secondary)] hover:text-[#DC2626] dark:hover:text-[#F87171] border border-[var(--border-subtle)] text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )}

                  {submitState === 'failed' && lastSubmittedPayload && (
                    <button
                      type="button"
                      onClick={() => void handleSubmit(undefined, lastSubmittedPayload)}
                      className="min-h-[40px] px-3 rounded-[10px] bg-red-500/15 text-[#DC2626] dark:text-[#F87171] border border-red-500/30 text-[12px] font-bold shrink-0 cursor-pointer"
                    >
                      {retryLabel}
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={submitState === 'posting'}
                    data-testid="submit-anime-user-rating-btn"
                    className="min-h-[40px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-[var(--accent-on-primary)] font-bold text-[13px] inline-flex items-center justify-center gap-1.5 transition-transform duration-150 active:scale-[0.97] shrink-0 cursor-pointer shadow-xs"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {submitState === 'posting'
                        ? postingLabel
                        : current
                          ? 'Update Rating'
                          : user?.id
                            ? 'Submit Anime Rating'
                            : 'Sign In to Rate'}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {submitError && (
              <div
                role="alert"
                className="rounded-[10px] bg-[#F87171]/12 border border-[#F87171]/35 px-3.5 py-2 flex items-center gap-2 text-[12px] font-semibold text-[#DC2626] dark:text-[#F87171]"
              >
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{submitError}</span>
              </div>
            )}
          </form>
        )}
      </section>
    </div>
  );
};
