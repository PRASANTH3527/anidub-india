import React, { useState, useEffect } from 'react';
import { Star, Users, ShieldCheck } from 'lucide-react';
import { cloudflareApi } from '../services/cloudflareApi';
import {
  decomposeHalfPointScore,
  formatRatingScore,
  normalizeHalfPointScore,
  toggleHalfPointOnScore,
} from '../utils/animeDetailsV2';

interface DualRatingProps {
  animeId: string;
  officialRating?: number;
  userRatingsCount?: number;
  userRatingsSum?: number;
  onRatingUpdate?: (newRating: number) => void;
}

export const DualRating: React.FC<DualRatingProps> = ({ 
  animeId, 
  officialRating = 0,
  userRatingsCount = 0,
  userRatingsSum = 0,
  onRatingUpdate 
}) => {
  const [userRating, setUserRating] = useState<number | null>(null);
  const [hoveredScore, setHoveredScore] = useState<number | null>(null);
  const [averageUserRating, setAverageUserRating] = useState<number>(0);
  const [totalVotes, setTotalVotes] = useState<number>(0);
  const [isExpanded, setIsExpanded] = useState<boolean>(false);

  useEffect(() => {
    const ratingsData = JSON.parse(localStorage.getItem('anime_user_ratings') || '{}');
    const currentAnimeRatings = ratingsData[animeId] || { sum: 0, count: 0, userVote: null };

    const totalCount = userRatingsCount + (currentAnimeRatings.userVote ? 1 : 0);
    const totalSum = userRatingsSum + (currentAnimeRatings.userVote || 0);

    setUserRating(currentAnimeRatings.userVote);
    setTotalVotes(totalCount);
    setAverageUserRating(totalCount > 0 ? Number((totalSum / totalCount).toFixed(1)) : 0);
  }, [animeId, userRatingsCount, userRatingsSum]);

  const handleRate = async (rating: number) => {
    const clamped = normalizeHalfPointScore(rating, 8);
    const ratingsData = JSON.parse(localStorage.getItem('anime_user_ratings') || '{}');
    const currentAnimeRatings = ratingsData[animeId] || { sum: 0, count: 0, userVote: null };

    currentAnimeRatings.userVote = clamped;
    ratingsData[animeId] = currentAnimeRatings;
    localStorage.setItem('anime_user_ratings', JSON.stringify(ratingsData));

    const totalCount = userRatingsCount + 1;
    const totalSum = userRatingsSum + clamped;

    setUserRating(clamped);
    setTotalVotes(totalCount);
    const newAvg = Number((totalSum / totalCount).toFixed(1));
    setAverageUserRating(newAvg);

    try {
      await cloudflareApi.rateAnime(animeId, clamped);
    } catch (error) {
      console.error('Failed to sync rating with Cloudflare:', error);
    }

    if (onRatingUpdate) {
      onRatingUpdate(newAvg);
    }
  };

  const hasCatalogScore = typeof officialRating === 'number' && officialRating > 0;
  const hasCommunityScore = totalVotes > 0 && averageUserRating > 0;
  const activePreviewScore = hoveredScore ?? userRating ?? 8;

  return (
    <div
      className="flex flex-col gap-3 bg-[var(--bg-surface)] p-3.5 sm:p-4 rounded-[12px] border border-[var(--border-subtle)]"
      data-testid="dual-rating-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Catalog Score */}
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4 text-[var(--accent-primary)]" />
          </div>
          <div>
            <div className="text-[11px] text-[var(--text-secondary)] uppercase font-semibold tracking-wider">Catalog Score</div>
            {hasCatalogScore ? (
              <div className="text-[15px] font-bold text-[var(--text-primary)] flex items-center gap-1">
                <Star className="w-3.5 h-3.5 text-[#F9C876] fill-current" />
                <span>{officialRating.toFixed(1)}</span>
                <span className="text-[12px] text-[var(--text-secondary)] font-normal">/ 10</span>
              </div>
            ) : (
              <div className="text-[13px] font-medium text-[var(--text-secondary)]">Not verified</div>
            )}
          </div>
        </div>

        <div className="hidden sm:block h-8 w-px bg-[var(--border-subtle)]" />

        {/* Community Score */}
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
            <Users className="w-4 h-4 text-[var(--accent-hover)]" />
          </div>
          <div>
            <div className="text-[11px] text-[var(--text-secondary)] uppercase font-semibold tracking-wider flex items-center gap-1">
              <span>Community Score</span>
              {totalVotes > 0 && <span className="text-[var(--text-secondary)]">({totalVotes})</span>}
            </div>
            {hasCommunityScore ? (
              <div className="text-[15px] font-bold text-[var(--text-primary)] flex items-center gap-1">
                <Star className="w-3.5 h-3.5 text-[var(--accent-primary)] fill-current" />
                <span>{averageUserRating.toFixed(1)}</span>
                <span className="text-[12px] text-[var(--text-secondary)] font-normal">/ 10</span>
              </div>
            ) : (
              <div className="text-[13px] font-medium text-[var(--text-secondary)]" data-testid="community-not-rated">
                Not rated yet
              </div>
            )}
          </div>
        </div>

        {/* Toggle Rate Button (44px touch target) */}
        <button
          type="button"
          onClick={() => setIsExpanded((prev) => !prev)}
          aria-expanded={isExpanded}
          className={`min-h-[44px] px-3.5 rounded-[10px] text-[12px] font-semibold border transition-all duration-180 motion-reduce:transition-none flex items-center gap-1.5 ${
            userRating
              ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-hover)] border-[var(--accent-primary)]/40 hover:bg-[var(--accent-primary)]/25'
              : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40'
          }`}
        >
          <Star className={`w-3.5 h-3.5 ${userRating ? 'text-[#F9C876] fill-current' : 'text-[var(--accent-primary)]'}`} />
          <span>{userRating ? `Your Score: ${formatRatingScore(userRating)} / 10` : 'Rate Anime'}</span>
        </button>
      </div>

      {/* Expandable Touch-Friendly 1-10 Rating Control (44px targets + synced +0.5 pill + accessible slider) */}
      {isExpanded && (() => {
        const currentScore = userRating ?? 8;
        const { base, hasHalf, canToggleHalf } = decomposeHalfPointScore(currentScore);
        return (
          <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <span className="text-[var(--text-secondary)] font-medium">
                {userRating
                  ? `Your saved score: ${formatRatingScore(userRating)} / 10`
                  : 'Tap a score (1–10) or slide in 0.5 steps to rate'}
              </span>
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-[var(--accent-hover)] tabular-nums">
                  {formatRatingScore(activePreviewScore)} / 10
                </span>
                <button
                  type="button"
                  disabled={!canToggleHalf}
                  aria-pressed={hasHalf}
                  aria-label={
                    canToggleHalf
                      ? hasHalf
                        ? `Remove 0.5 from ${base}.5`
                        : `Add 0.5 to ${base}`
                      : 'Half-point unavailable at 10'
                  }
                  onClick={() => handleRate(toggleHalfPointOnScore(currentScore))}
                  className={`min-h-[28px] px-2 rounded-[7px] text-[11px] font-extrabold border tabular-nums transition-colors ${
                    !canToggleHalf
                      ? 'opacity-40 cursor-not-allowed bg-[var(--bg-elevated)] text-[var(--text-muted)] border-[var(--border-subtle)]'
                      : hasHalf
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] cursor-pointer'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 cursor-pointer'
                  }`}
                >
                  +0.5
                </button>
              </div>
            </div>

            <div
              className="grid grid-cols-5 sm:grid-cols-10 gap-1.5"
              role="group"
              aria-label="Select score from 1 to 10"
            >
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((score) => {
                const isSelected = userRating !== null && base === score;
                const isHighlighted = (hoveredScore || (userRating !== null ? base : 0)) >= score;
                return (
                  <button
                    key={score}
                    type="button"
                    aria-label={`Rate ${score} out of 10`}
                    aria-pressed={isSelected}
                    onMouseEnter={() => setHoveredScore(score)}
                    onMouseLeave={() => setHoveredScore(null)}
                    onClick={() => handleRate(score)}
                    className={`min-h-[44px] rounded-[10px] text-[13px] font-bold border transition-all duration-180 motion-reduce:transition-none flex items-center justify-center ${
                      isSelected
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] shadow-sm'
                        : isHighlighted
                          ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-hover)] border-[var(--accent-primary)]/40'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)]/30'
                    }`}
                  >
                    {score}
                  </button>
                );
              })}
            </div>

            <input
              type="range"
              min={1}
              max={10}
              step={0.5}
              aria-label="Rate this anime from 1 to 10 in 0.5 increments"
              value={currentScore}
              onChange={(e) => handleRate(Number(e.target.value))}
              className="w-full h-2 bg-[var(--bg-elevated)] rounded-lg appearance-none cursor-pointer accent-[var(--accent-primary)]"
            />
          </div>
        );
      })()}
    </div>
  );
};
