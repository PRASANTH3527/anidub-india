import React, { useState } from 'react';
import { Star } from 'lucide-react';
import {
  decomposeHalfPointScore,
  formatRatingScore,
  normalizeHalfPointScore,
  toggleHalfPointOnScore,
} from '../../utils/animeDetailsV2';

const WHOLE_SCORE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

export interface HalfPointRatingPickerProps {
  score: number;
  onChangeScore: (nextScore: number) => void;
  verdictLabel: string;
  headingLabel: string;
  radioGroupAriaLabel: string;
  sliderAriaLabel: string;
  scoreBadgeTestId: string;
  chipTestIdPrefix: string;
  halfToggleTestId: string;
  sliderTestId: string;
  sliderId: string;
  /** Optional override for live displayed score (e.g. customized 5-slider dub average like 8.7) */
  displayScoreOverride?: number;
}

/**
 * Mobile-friendly 1–10 rating picker with synced half-point (.5) support:
 * - Spacious 2×5 (sm: 1×10) whole-number tap grid
 * - Compact `+0.5` toggle pill right beside the live score badge (auto-disabled at 10)
 * - Sleek `step="0.5"` range slider directly under the grid, fully synced with buttons & pill
 */
export const HalfPointRatingPicker: React.FC<HalfPointRatingPickerProps> = ({
  score,
  onChangeScore,
  verdictLabel,
  headingLabel,
  radioGroupAriaLabel,
  sliderAriaLabel,
  scoreBadgeTestId,
  chipTestIdPrefix,
  halfToggleTestId,
  sliderTestId,
  sliderId,
  displayScoreOverride,
}) => {
  const [poppedScore, setPoppedScore] = useState<number | null>(null);
  const { snapped, base, hasHalf, canToggleHalf } = decomposeHalfPointScore(score);
  const effectiveDisplay = displayScoreOverride !== undefined ? displayScoreOverride : snapped;
  const formattedScore = formatRatingScore(effectiveDisplay);
  const sliderFillPct = ((snapped - 1) / 9) * 100;

  return (
    <div className="space-y-2.5">
      {/* Header Row: Label + Live Score Badge + Synced +0.5 Toggle Pill */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
          {headingLabel}
        </span>

        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 min-h-[30px] rounded-[7px] bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <Star className="w-3.5 h-3.5 text-[#D97706] dark:text-[#FBBF24] fill-current shrink-0" />
            <span
              data-testid={scoreBadgeTestId}
              className="text-[13px] font-extrabold text-[var(--text-primary)] tabular-nums"
            >
              {formattedScore} / 10
            </span>
            <span className="text-[11px] font-bold text-[var(--accent-primary)]">
              · {verdictLabel}
            </span>
          </div>

          <button
            type="button"
            disabled={!canToggleHalf}
            aria-pressed={hasHalf}
            aria-label={
              canToggleHalf
                ? hasHalf
                  ? `Remove half point from ${base}.5`
                  : `Add half point to ${base} for ${base}.5`
                : 'Half-point toggle disabled at maximum score 10'
            }
            data-testid={halfToggleTestId}
            onClick={() => onChangeScore(toggleHalfPointOnScore(score))}
            className={`min-h-[30px] px-2.5 rounded-[7px] border text-[11.5px] font-extrabold tabular-nums inline-flex items-center justify-center transition-all duration-150 active:scale-[0.96] ${
              !canToggleHalf
                ? 'opacity-40 cursor-not-allowed bg-[var(--bg-surface)] text-[var(--text-muted)] border-[var(--border-subtle)]'
                : hasHalf
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] shadow-xs cursor-pointer'
                  : 'bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 hover:text-[var(--accent-primary)] cursor-pointer'
            }`}
          >
            +0.5
          </button>
        </div>
      </div>

      {/* 2×5 Mobile / 1×10 Desktop Whole-Number Tap Grid */}
      <div
        role="radiogroup"
        aria-label={radioGroupAriaLabel}
        className="grid grid-cols-5 sm:grid-cols-10 gap-1.5"
      >
        {WHOLE_SCORE_VALUES.map((val) => {
          const isSelected = base === val;
          const isFilledUpTo = val <= base;
          const isPopped = poppedScore === val;
          return (
            <button
              key={val}
              type="button"
              role="radio"
              aria-checked={isSelected}
              aria-label={`Rate ${val} out of 10`}
              data-testid={`${chipTestIdPrefix}-${val}`}
              onClick={() => {
                onChangeScore(val);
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

      {/* Synced 0.5-Step Range Slider */}
      <div className="pt-1 space-y-1">
        <input
          id={sliderId}
          data-testid={sliderTestId}
          type="range"
          min={1}
          max={10}
          step={0.5}
          value={snapped}
          aria-label={sliderAriaLabel}
          aria-valuetext={`${formattedScore} out of 10, ${verdictLabel}`}
          onChange={(e) => onChangeScore(normalizeHalfPointScore(Number(e.target.value), snapped))}
          style={{
            background: `linear-gradient(to right, var(--accent-primary) 0%, var(--accent-primary) ${sliderFillPct}%, var(--bg-surface) ${sliderFillPct}%, var(--bg-surface) 100%)`,
          }}
          className="w-full h-2 rounded-full appearance-none cursor-pointer accent-[var(--accent-primary)] border border-[var(--border-subtle)]"
        />
        <div className="flex items-center justify-between text-[10px] font-semibold text-[var(--text-muted)] tabular-nums px-0.5">
          <span>1.0</span>
          <span>Slide or tap +0.5 for half-point scores</span>
          <span>10</span>
        </div>
      </div>
    </div>
  );
};
