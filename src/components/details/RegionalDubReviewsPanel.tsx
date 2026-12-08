import React, { useEffect, useMemo, useState } from 'react';
import {
  Star,
  Send,
  Trash2,
  Eye,
  EyeOff,
  Sliders,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  CheckCircle2,
  Edit3,
  Mic,
} from 'lucide-react';
import {
  DUB_REVIEW_DIMENSIONS,
  buildQuickDubScores,
  computeOverallDubScore,
  getAnimeScoreVerdictLabel,
  getDubScoreVerdictLabel,
  type AnimeUserRatingRecord,
  type AnimeUserRatingsData,
  type DubReviewAggregate,
  type DubReviewDimensionKey,
  type DubReviewRecord,
  type DubReviewScores,
} from '../../utils/animeDetailsV2';
import { getLanguageScriptBadge } from '../../utils/animeDetailIntelligence';
import {
  AnimeUserRatingsSection,
  type AnimeUserRatingSubmitPayload,
} from './AnimeUserRatingsSection';

export interface DubReviewSubmitPayload {
  dub_language: string;
  voice_acting: number;
  voice_casting: number;
  translation_quality: number;
  lip_sync: number;
  emotional_delivery: number;
  review_text?: string;
  has_spoilers?: boolean;
}

export interface QuickDubRatingCardProps {
  animeTitle: string;
  availableLanguages: string[];
  dubReviews: DubReviewRecord[];
  summary: DubReviewAggregate;
  byLanguage: Record<string, DubReviewAggregate>;
  submitState: 'idle' | 'posting' | 'failed';
  submitError: string | null;
  onSubmitDubReview: (payload: DubReviewSubmitPayload) => Promise<void>;
  onSwitchToReviewsTab?: () => void;
  postingLabel?: string;
  retryLabel?: string;
  variant?: 'overview' | 'reviews-tab';
  forceOpenEditCounter?: number;
}

export interface RegionalDubReviewsPanelProps {
  animeTitle: string;
  availableLanguages: string[];
  dubReviews: DubReviewRecord[];
  summary: DubReviewAggregate;
  byLanguage: Record<string, DubReviewAggregate>;
  activeLangFilter: string;
  onSelectLangFilter: (lang: string) => void;
  spoilerShieldEnabled: boolean;
  onToggleSpoilerShield: () => void;
  user?: { id?: string; name?: string; email?: string; isAdmin?: boolean } | null;
  submitState: 'idle' | 'posting' | 'failed';
  submitError: string | null;
  onSubmitDubReview: (payload: DubReviewSubmitPayload) => Promise<void>;
  onDeleteDubReview: (reviewId: number) => Promise<void>;
  postingLabel?: string;
  retryLabel?: string;
  forceOpenEditCounter?: number;
  rateMode?: 'anime' | 'dub';
  onRateModeChange?: (mode: 'anime' | 'dub') => void;
  animeUserRatings?: AnimeUserRatingsData;
  animeUserRatingSubmitState?: 'idle' | 'posting' | 'failed';
  animeUserRatingSubmitError?: string | null;
  onSubmitAnimeUserRating?: (payload: AnimeUserRatingSubmitPayload) => Promise<void>;
  onDeleteAnimeUserRating?: (ratingId?: number) => Promise<void>;
  onSignInClick?: () => void;
}

const DEFAULT_INDIAN_DUB_LANGUAGES = [
  'Tamil',
  'Hindi',
  'Telugu',
  'Malayalam',
  'Kannada',
  'Bengali',
];

const LOCALE_TO_LANGUAGE_MAP: Record<string, string> = {
  ta: 'Tamil',
  hi: 'Hindi',
  te: 'Telugu',
  ml: 'Malayalam',
  kn: 'Kannada',
  bn: 'Bengali',
};

const QUICK_SCORE_VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

function resolveSelectableLanguages(
  availableLanguages: string[],
  byLanguage: Record<string, DubReviewAggregate>
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const addLang = (l: string) => {
    const clean = String(l || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    ordered.push(clean);
  };

  for (const l of availableLanguages) addLang(l);
  for (const l of Object.keys(byLanguage)) addLang(l);
  if (ordered.length === 0) {
    for (const l of DEFAULT_INDIAN_DUB_LANGUAGES) addLang(l);
  }
  return ordered;
}

function resolvePreferredInitialLanguage(selectableLanguages: string[]): string {
  if (selectableLanguages.length === 0) return 'Tamil';
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const explicitLang = window.localStorage.getItem('anidub_preferred_language');
      if (explicitLang) {
        const match = selectableLanguages.find(
          (l) => l.toLowerCase() === explicitLang.trim().toLowerCase()
        );
        if (match) return match;
      }
      const uiLangCode = window.localStorage.getItem('anidub_ui_language') || '';
      const mappedUiLang = LOCALE_TO_LANGUAGE_MAP[uiLangCode.toLowerCase()];
      if (mappedUiLang) {
        const match = selectableLanguages.find(
          (l) => l.toLowerCase() === mappedUiLang.toLowerCase()
        );
        if (match) return match;
      }
      const tasteRaw = window.localStorage.getItem('anidub_taste_profile_v1');
      if (tasteRaw) {
        const taste = JSON.parse(tasteRaw);
        const langWeights = taste?.languages || {};
        let bestLang = '';
        let bestWeight = 0;
        for (const candidate of selectableLanguages) {
          const w = Number(langWeights[candidate] || 0);
          if (w > bestWeight) {
            bestWeight = w;
            bestLang = candidate;
          }
        }
        if (bestLang) return bestLang;
      }
    } catch {
      // fall through to first available language
    }
  }
  return selectableLanguages[0];
}

function formatReviewDate(raw: string): string {
  if (!raw) return 'Just now';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Reusable Upfront 1-Tap Quick Dub Rating Card (with collapsible 5-slider detailed breakdown).
 * Used both inside the default Overview tab and at the top of the Reviews tab.
 */
export const QuickDubRatingCard: React.FC<QuickDubRatingCardProps> = ({
  animeTitle,
  availableLanguages,
  dubReviews,
  summary,
  byLanguage,
  submitState,
  submitError,
  onSubmitDubReview,
  onSwitchToReviewsTab,
  postingLabel = 'Posting…',
  retryLabel = 'Failed — Retry',
  variant = 'overview',
  forceOpenEditCounter = 0,
}) => {
  const selectableLanguages = useMemo(
    () => resolveSelectableLanguages(availableLanguages, byLanguage),
    [availableLanguages, byLanguage]
  );

  const [selectedFormLang, setSelectedFormLang] = useState<string>(() =>
    resolvePreferredInitialLanguage(selectableLanguages)
  );
  const [scores, setScores] = useState<DubReviewScores>(() => buildQuickDubScores(9));
  const [showDetailedSliders, setShowDetailedSliders] = useState<boolean>(false);
  const [isEditingExisting, setIsEditingExisting] = useState<boolean>(false);
  const [reviewText, setReviewText] = useState<string>('');
  const [hasSpoilers, setHasSpoilers] = useState<boolean>(false);
  const [lastSubmittedPayload, setLastSubmittedPayload] = useState<DubReviewSubmitPayload | null>(
    null
  );
  const [poppedDubScore, setPoppedDubScore] = useState<number | null>(null);

  useEffect(() => {
    if (selectableLanguages.length > 0 && !selectableLanguages.includes(selectedFormLang)) {
      setSelectedFormLang(resolvePreferredInitialLanguage(selectableLanguages));
    }
  }, [selectableLanguages, selectedFormLang]);

  const existingUserReviewForLang = useMemo(() => {
    return (
      dubReviews.find(
        (r) =>
          Boolean(r.is_owner) &&
          r.status === 'published' &&
          r.dub_language.trim().toLowerCase() === selectedFormLang.trim().toLowerCase()
      ) || null
    );
  }, [dubReviews, selectedFormLang]);

  useEffect(() => {
    if (forceOpenEditCounter > 0 && existingUserReviewForLang) {
      setScores({
        voice_acting: existingUserReviewForLang.voice_acting,
        voice_casting: existingUserReviewForLang.voice_casting,
        translation_quality: existingUserReviewForLang.translation_quality,
        lip_sync: existingUserReviewForLang.lip_sync,
        emotional_delivery: existingUserReviewForLang.emotional_delivery,
      });
      setReviewText(existingUserReviewForLang.review_text || '');
      setHasSpoilers(Boolean(existingUserReviewForLang.has_spoilers));
      setIsEditingExisting(true);
    }
  }, [forceOpenEditCounter, existingUserReviewForLang]);

  const liveOverallScore = useMemo(() => computeOverallDubScore(scores), [scores]);
  const roundedQuickScore = useMemo(() => Math.round(liveOverallScore), [liveOverallScore]);
  const verdictLabel = useMemo(
    () => getDubScoreVerdictLabel(liveOverallScore),
    [liveOverallScore]
  );

  const handleQuickScoreTap = (scoreValue: number) => {
    const nextScores = buildQuickDubScores(scoreValue);
    setScores(nextScores);
    setPoppedDubScore(scoreValue);
  };

  const handleSliderChange = (key: DubReviewDimensionKey, value: number) => {
    const clamped = Math.max(1, Math.min(10, Math.round(value)));
    setScores((prev) => ({ ...prev, [key]: clamped }));
  };

  const handleStartEditing = (review: DubReviewRecord) => {
    setScores({
      voice_acting: review.voice_acting,
      voice_casting: review.voice_casting,
      translation_quality: review.translation_quality,
      lip_sync: review.lip_sync,
      emotional_delivery: review.emotional_delivery,
    });
    setReviewText(review.review_text || '');
    setHasSpoilers(Boolean(review.has_spoilers));
    setIsEditingExisting(true);
  };

  const handleFormSubmit = async (
    e?: React.FormEvent,
    retryPayload?: DubReviewSubmitPayload | null
  ) => {
    if (e) e.preventDefault();
    const payload: DubReviewSubmitPayload = retryPayload || {
      dub_language: selectedFormLang,
      ...scores,
      review_text: reviewText.trim() || undefined,
      has_spoilers: hasSpoilers,
    };
    setLastSubmittedPayload(payload);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          window.localStorage.setItem('anidub_preferred_language', selectedFormLang);
        } catch {
          // ignore
        }
      }
      await onSubmitDubReview(payload);
      setLastSubmittedPayload(null);
      setIsEditingExisting(false);
      setShowDetailedSliders(false);
    } catch {
      // Parent handles submitState = 'failed' and submitError
    }
  };

  const showCompactRatedState = Boolean(existingUserReviewForLang && !isEditingExisting);

  return (
    <section
      id={variant === 'overview' ? 'overview-quick-rate-dub' : 'reviews-quick-rate-dub'}
      data-testid={
        variant === 'overview' ? 'overview-quick-rate-card' : 'reviews-quick-rate-card'
      }
      className="rounded-[var(--radius-card)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5 space-y-3.5"
    >
      {showCompactRatedState && existingUserReviewForLang ? (
        <div
          data-testid="user-dub-rating-summary"
          className="flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-[10px] bg-[#34D399]/15 border border-[#34D399]/35 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4 text-[#059669] dark:text-[#34D399]" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-[14px] font-bold text-[var(--text-primary)]">
                <span>
                  Your {existingUserReviewForLang.dub_language} Rating:{' '}
                  <span className="text-[#D97706] dark:text-[#FBBF24] tabular-nums">
                    ★ {Number(existingUserReviewForLang.overall_score).toFixed(1).replace(/\.0$/, '')}/10
                  </span>
                </span>
                <span className="text-[var(--text-muted)]">·</span>
                <button
                  type="button"
                  data-testid="edit-user-dub-rating-btn"
                  onClick={() => handleStartEditing(existingUserReviewForLang)}
                  className="inline-flex items-center gap-1 text-[13px] font-bold text-[var(--accent-primary)] hover:underline cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>
              </div>
              {existingUserReviewForLang.review_text ? (
                <p className="text-[12px] text-[var(--text-secondary)] truncate mt-0.5">
                  &ldquo;{existingUserReviewForLang.review_text}&rdquo;
                </p>
              ) : (
                <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                  {getDubScoreVerdictLabel(Number(existingUserReviewForLang.overall_score))} • Thanks for rating the {existingUserReviewForLang.dub_language} dub!
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {selectableLanguages.length > 1 &&
              selectableLanguages.map((lang) => {
                const isSelected = selectedFormLang === lang;
                const hasRatedLang = dubReviews.some(
                  (r) =>
                    Boolean(r.is_owner) &&
                    r.status === 'published' &&
                    r.dub_language.trim().toLowerCase() === lang.toLowerCase()
                );
                return (
                  <button
                    key={lang}
                    type="button"
                    data-testid={`form-lang-${lang.toLowerCase()}`}
                    onClick={() => {
                      setSelectedFormLang(lang);
                      setIsEditingExisting(false);
                    }}
                    className={`min-h-[32px] px-2.5 rounded-[8px] border text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40'
                    }`}
                  >
                    <span>{getLanguageScriptBadge(lang)}</span>
                    <span>{lang}</span>
                    {hasRatedLang && <span aria-hidden="true">✓</span>}
                  </button>
                );
              })}

            {variant === 'overview' && onSwitchToReviewsTab && (
              <button
                type="button"
                onClick={onSwitchToReviewsTab}
                className="min-h-[32px] px-2.5 rounded-[8px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] text-[11px] font-semibold transition-colors cursor-pointer"
              >
                All Reviews ({summary.count})
              </button>
            )}
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => handleFormSubmit(e)}
          data-testid={variant === 'reviews-tab' ? 'dub-review-form' : 'overview-dub-review-form'}
          className="space-y-3.5"
        >
          {/* Header Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-[9px] bg-[#F59E0B]/15 border border-[#F59E0B]/35 flex items-center justify-center shrink-0">
                <Star className="w-4 h-4 text-[#D97706] dark:text-[#FBBF24] fill-current" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-[15px] sm:text-[16px] font-bold text-[var(--text-primary)]">
                    Rate this Dub
                  </h2>
                  {summary.count > 0 && summary.overall !== null ? (
                    <span className="px-2 py-0.5 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-bold text-[var(--text-secondary)] tabular-nums">
                      ★ {summary.overall.toFixed(1)} avg ({summary.count})
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-[6px] bg-[var(--accent-soft)] border border-[var(--accent-primary)]/30 text-[11px] font-bold text-[var(--accent-primary)]">
                      Be the 1st to rate
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] truncate">
                  Rate the {selectedFormLang} dub of {animeTitle} in 1 tap
                </p>
              </div>
            </div>

            {isEditingExisting && (
              <button
                type="button"
                onClick={() => setIsEditingExisting(false)}
                className="min-h-[30px] px-2.5 rounded-[8px] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] text-[11px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>

          {/* Step 1: Compact Dub Language Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] mr-1">
              1. Dub:
            </span>
            {selectableLanguages.map((lang) => {
              const isSelected = selectedFormLang === lang;
              const hasRatedLang = dubReviews.some(
                (r) =>
                  Boolean(r.is_owner) &&
                  r.status === 'published' &&
                  r.dub_language.trim().toLowerCase() === lang.toLowerCase()
              );
              return (
                <button
                  key={lang}
                  type="button"
                  data-testid={`form-lang-${lang.toLowerCase()}`}
                  onClick={() => setSelectedFormLang(lang)}
                  className={`min-h-[34px] px-3 rounded-[9px] border text-[12px] font-bold inline-flex items-center gap-1.5 transition-transform duration-150 active:scale-[0.97] tab-pill-transition cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] shadow-xs'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40'
                  }`}
                >
                  <span>{getLanguageScriptBadge(lang)}</span>
                  <span>{lang}</span>
                  {hasRatedLang && <span aria-hidden="true">✓</span>}
                </button>
              );
            })}
          </div>

          {/* Step 2: Thumb-Friendly 1-Tap Score Selector (1–10 chips + Live Score Verdict Badge) */}
          <div className="rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                2. Your Score:
              </span>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                <Star className="w-3.5 h-3.5 text-[#D97706] dark:text-[#FBBF24] fill-current" />
                <span
                  data-testid="live-dub-overall-score"
                  className="text-[13px] font-extrabold text-[var(--text-primary)] tabular-nums"
                >
                  {liveOverallScore.toFixed(1)} / 10
                </span>
                <span className="text-[11px] font-bold text-[var(--accent-primary)]">
                  · {verdictLabel}
                </span>
              </div>
            </div>

            <div
              role="radiogroup"
              aria-label="Select dub rating score from 1 to 10"
              className="grid grid-cols-5 sm:grid-cols-10 gap-1.5"
            >
              {QUICK_SCORE_VALUES.map((val) => {
                const isSelected = roundedQuickScore === val;
                const isFilledUpTo = val <= roundedQuickScore;
                const isPopped = poppedDubScore === val;
                return (
                  <button
                    key={val}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    data-testid={`quick-score-chip-${val}`}
                    onClick={() => handleQuickScoreTap(val)}
                    onAnimationEnd={() => {
                      if (poppedDubScore === val) setPoppedDubScore(null);
                    }}
                    className={`min-h-[38px] rounded-[9px] border text-[13px] font-extrabold tabular-nums flex items-center justify-center gap-0.5 transition-transform duration-150 active:scale-[0.97] tab-pill-transition cursor-pointer ${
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

            {/* Collapsible 5-Slider Breakdown Toggle */}
            <div className="pt-0.5 flex items-center justify-between gap-2">
              <button
                type="button"
                data-testid="rate-this-dub-toggle"
                aria-expanded={showDetailedSliders}
                onClick={() => setShowDetailedSliders((prev) => !prev)}
                className="text-[12px] font-semibold text-[var(--accent-primary)] hover:underline inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sliders className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Customize detailed scores (Voice, Casting, Script, Lip Sync, Emotion)
                </span>
                {showDetailedSliders ? (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>
            </div>

            {/* Optional 5 Criterion Sliders (Collapsed by Default) */}
            {showDetailedSliders && (
              <div
                data-testid="detailed-dub-sliders-grid"
                className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[var(--border-subtle)]"
              >
                {DUB_REVIEW_DIMENSIONS.map((dim, idx) => {
                  const val = scores[dim.key];
                  const isFullWidthLast = idx === DUB_REVIEW_DIMENSIONS.length - 1;
                  return (
                    <div
                      key={dim.key}
                      className={`rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-2.5 space-y-1 ${
                        isFullWidthLast ? 'sm:col-span-2' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`${variant}-dub-slider-${dim.key}`}
                          className="text-[12px] font-bold text-[var(--text-primary)]"
                        >
                          {dim.label}
                        </label>
                        <span className="px-2 py-0.5 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-extrabold text-[var(--accent-primary)] tabular-nums">
                          {val}/10
                        </span>
                      </div>
                      <input
                        id={`${variant}-dub-slider-${dim.key}`}
                        data-testid={`slider-${dim.key}`}
                        type="range"
                        min={1}
                        max={10}
                        step={1}
                        value={val}
                        onChange={(e) => handleSliderChange(dim.key, Number(e.target.value))}
                        className="w-full h-2 bg-[var(--bg-elevated)] rounded-lg appearance-none cursor-pointer accent-[var(--accent-primary)]"
                      />
                      <p className="text-[10.5px] text-[var(--text-muted)] leading-snug">
                        {dim.description}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Step 3: Single-Line Optional Comment + Spoiler Checkbox + Submit Button */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <input
              type="text"
              maxLength={2000}
              value={reviewText}
              onChange={(e) => setReviewText(e.target.value)}
              data-testid="dub-review-note-input"
              placeholder="Quick thought on the dub — optional"
              aria-label="Quick thought on the dub (optional)"
              className="flex-1 min-h-[40px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
            />

            <div className="flex items-center justify-between sm:justify-end gap-3">
              <label className="min-h-[38px] inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)] cursor-pointer select-none shrink-0">
                <input
                  type="checkbox"
                  checked={hasSpoilers}
                  onChange={(e) => setHasSpoilers(e.target.checked)}
                  className="w-4 h-4 rounded accent-[var(--accent-primary)]"
                />
                <span>Spoilers</span>
              </label>

              {submitState === 'failed' && lastSubmittedPayload && (
                <button
                  type="button"
                  onClick={() => handleFormSubmit(undefined, lastSubmittedPayload)}
                  className="min-h-[40px] px-3 rounded-[10px] bg-red-500/15 text-[#DC2626] dark:text-[#F87171] border border-red-500/30 text-[12px] font-bold shrink-0 cursor-pointer"
                >
                  {retryLabel}
                </button>
              )}

              <button
                type="submit"
                disabled={submitState === 'posting'}
                data-testid="submit-dub-review-btn"
                className="min-h-[40px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-[var(--accent-on-primary)] font-bold text-[13px] inline-flex items-center justify-center gap-1.5 transition-transform duration-150 active:scale-[0.97] shrink-0 cursor-pointer shadow-xs"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {submitState === 'posting'
                    ? postingLabel
                    : `Submit ${selectedFormLang} Rating`}
                </span>
              </button>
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
  );
};

/**
 * Regional Dub Quality Reviews Panel (Reviews Tab).
 * - Community Score Summary Card at top with language filter pills.
 * - Always-visible 1-tap Quick Dub Rating Card (with collapsible 5-slider detailed mode).
 * - Inline Spoiler Shield toggle & Community Reviews list.
 */
export const RegionalDubReviewsPanel: React.FC<RegionalDubReviewsPanelProps> = ({
  animeTitle,
  availableLanguages,
  dubReviews,
  summary,
  byLanguage,
  activeLangFilter,
  onSelectLangFilter,
  spoilerShieldEnabled,
  onToggleSpoilerShield,
  user,
  submitState,
  submitError,
  onSubmitDubReview,
  onDeleteDubReview,
  postingLabel = 'Posting…',
  retryLabel = 'Failed — Retry',
  forceOpenEditCounter = 0,
  rateMode: controlledRateMode,
  onRateModeChange,
  animeUserRatings,
  animeUserRatingSubmitState = 'idle',
  animeUserRatingSubmitError = null,
  onSubmitAnimeUserRating,
  onDeleteAnimeUserRating,
  onSignInClick,
}) => {
  const selectableLanguages = useMemo(
    () => resolveSelectableLanguages(availableLanguages, byLanguage),
    [availableLanguages, byLanguage]
  );

  const [internalRateMode, setInternalRateMode] = useState<'anime' | 'dub'>('anime');
  const activeRateMode = controlledRateMode ?? internalRateMode;
  const setRateMode = (mode: 'anime' | 'dub') => {
    setInternalRateMode(mode);
    onRateModeChange?.(mode);
  };

  const [reviewCategoryFilter, setReviewCategoryFilter] = useState<'all' | 'anime' | 'dub'>('all');
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [isDeletingOwnAnimeRating, setIsDeletingOwnAnimeRating] = useState<boolean>(false);

  const animeRatingReviews = animeUserRatings?.reviews ?? [];

  const filteredDubReviews = useMemo(() => {
    if (activeLangFilter === 'All') return dubReviews;
    return dubReviews.filter(
      (r) => r.dub_language.toLowerCase() === activeLangFilter.toLowerCase()
    );
  }, [dubReviews, activeLangFilter]);

  const activeSummary: DubReviewAggregate = useMemo(() => {
    if (activeLangFilter === 'All') return summary;
    const exact = byLanguage[activeLangFilter];
    if (exact) return exact;
    const matchedKey = Object.keys(byLanguage).find(
      (k) => k.toLowerCase() === activeLangFilter.toLowerCase()
    );
    if (matchedKey) return byLanguage[matchedKey];
    return {
      count: 0,
      overall: null,
      voice_acting: null,
      voice_casting: null,
      translation_quality: null,
      lip_sync: null,
      emotional_delivery: null,
    };
  }, [activeLangFilter, summary, byLanguage]);

  type UnifiedReviewEntry =
    | {
        kind: 'anime';
        uniqueKey: string;
        timestamp: number;
        record: AnimeUserRatingRecord;
      }
    | {
        kind: 'dub';
        uniqueKey: string;
        timestamp: number;
        record: DubReviewRecord;
      };

  const unifiedReviews = useMemo<UnifiedReviewEntry[]>(() => {
    const parseTimestamp = (raw?: string) => {
      if (!raw) return 0;
      const ms = Date.parse(raw);
      return Number.isNaN(ms) ? 0 : ms;
    };

    const list: UnifiedReviewEntry[] = [];
    if (reviewCategoryFilter === 'all' || reviewCategoryFilter === 'anime') {
      for (const rev of animeRatingReviews) {
        list.push({
          kind: 'anime',
          uniqueKey: `anime-${rev.id}`,
          timestamp: parseTimestamp(rev.updated_at || rev.created_at),
          record: rev,
        });
      }
    }
    if (reviewCategoryFilter === 'all' || reviewCategoryFilter === 'dub') {
      for (const rev of filteredDubReviews) {
        list.push({
          kind: 'dub',
          uniqueKey: `dub-${rev.id}`,
          timestamp: parseTimestamp(rev.updated_at || rev.created_at),
          record: rev,
        });
      }
    }

    list.sort((a, b) => b.timestamp - a.timestamp);
    return list;
  }, [animeRatingReviews, filteredDubReviews, reviewCategoryFilter]);

  const handleDeleteDub = async (reviewId: number) => {
    const key = `dub-${reviewId}`;
    setDeletingKey(key);
    try {
      await onDeleteDubReview(reviewId);
    } finally {
      setDeletingKey(null);
    }
  };

  const handleDeleteAnimeRatingRecord = async (ratingId: number) => {
    if (!onDeleteAnimeUserRating) return;
    const key = `anime-${ratingId}`;
    setDeletingKey(key);
    try {
      await onDeleteAnimeUserRating(ratingId);
    } finally {
      setDeletingKey(null);
    }
  };

  const handleDeleteOwnAnimeRating = async () => {
    if (!onDeleteAnimeUserRating) return;
    setIsDeletingOwnAnimeRating(true);
    try {
      await onDeleteAnimeUserRating();
    } finally {
      setIsDeletingOwnAnimeRating(false);
    }
  };

  const totalCombinedCount = animeRatingReviews.length + dubReviews.length;

  return (
    <div className="space-y-4" data-testid="regional-dub-reviews-panel">
      {/* 0. Sleek 2-Pill Mode Switcher: Rate Anime | Rate Dub */}
      <div
        role="tablist"
        aria-label="Choose rating mode"
        data-testid="reviews-rate-mode-switcher"
        className="inline-flex w-full sm:w-auto items-center gap-1 p-1 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeRateMode === 'anime'}
          data-testid="rate-mode-tab-anime"
          onClick={() => setRateMode('anime')}
          className={`flex-1 sm:flex-initial min-h-[38px] px-4 rounded-[9px] text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 transition-transform duration-150 active:scale-[0.97] tab-pill-transition cursor-pointer ${
            activeRateMode === 'anime'
              ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
          }`}
        >
          <Star className={`w-3.5 h-3.5 ${activeRateMode === 'anime' ? 'fill-current' : ''}`} />
          <span>Rate Anime</span>
          {animeUserRatings && animeUserRatings.totalRatings > 0 && (
            <span className="text-[11px] opacity-85 tabular-nums">
              ({animeUserRatings.totalRatings})
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeRateMode === 'dub'}
          data-testid="rate-mode-tab-dub"
          onClick={() => setRateMode('dub')}
          className={`flex-1 sm:flex-initial min-h-[38px] px-4 rounded-[9px] text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 transition-transform duration-150 active:scale-[0.97] tab-pill-transition cursor-pointer ${
            activeRateMode === 'dub'
              ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
          }`}
        >
          <Mic className="w-3.5 h-3.5" />
          <span>Rate Dub</span>
          {summary.count > 0 && (
            <span className="text-[11px] opacity-85 tabular-nums">({summary.count})</span>
          )}
        </button>
      </div>

      {/* 1A. RATE ANIME VIEW (Community Score Summary + 1–10 Interactive Card) */}
      {activeRateMode === 'anime' && animeUserRatings && onSubmitAnimeUserRating && onDeleteAnimeUserRating && (
        <AnimeUserRatingsSection
          animeTitle={animeTitle}
          data={animeUserRatings}
          user={user}
          submitState={animeUserRatingSubmitState}
          submitError={animeUserRatingSubmitError}
          isDeleting={isDeletingOwnAnimeRating}
          onSubmitRating={onSubmitAnimeUserRating}
          onDeleteOwnRating={handleDeleteOwnAnimeRating}
          onSignInClick={onSignInClick}
          postingLabel={postingLabel}
          retryLabel={retryLabel}
        />
      )}

      {/* 1B. RATE DUB VIEW (Quick Dub Rating Card + Community Dub Quality Summary) */}
      {activeRateMode === 'dub' && (
        <div className="space-y-4">
          <QuickDubRatingCard
            animeTitle={animeTitle}
            availableLanguages={availableLanguages}
            dubReviews={dubReviews}
            summary={summary}
            byLanguage={byLanguage}
            submitState={submitState}
            submitError={submitError}
            onSubmitDubReview={onSubmitDubReview}
            postingLabel={postingLabel}
            retryLabel={retryLabel}
            variant="reviews-tab"
            forceOpenEditCounter={forceOpenEditCounter}
          />

          <section
            data-testid="dub-quality-summary"
            className="rounded-[var(--radius-card)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              {activeSummary.count > 0 && activeSummary.overall !== null ? (
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="px-3.5 py-2.5 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-center shrink-0">
                    <div className="flex items-baseline justify-center gap-0.5">
                      <Star className="w-4 h-4 text-[#F59E0B] fill-current self-center mr-0.5" />
                      <span
                        data-testid="dub-summary-overall-score"
                        className="text-[26px] font-extrabold text-[var(--text-primary)] leading-none tabular-nums"
                      >
                        {activeSummary.overall.toFixed(1)}
                      </span>
                      <span className="text-[12px] font-semibold text-[var(--text-muted)]">/10</span>
                    </div>
                    <div className="mt-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                      {activeSummary.count} {activeSummary.count === 1 ? 'Rating' : 'Ratings'}
                    </div>
                  </div>

                  <div className="min-w-0 space-y-1">
                    <div className="text-[14px] font-bold text-[var(--text-primary)] truncate">
                      {activeLangFilter === 'All'
                        ? 'Community Regional Dub Score'
                        : `${activeLangFilter} Dub Quality Verdict`}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {DUB_REVIEW_DIMENSIONS.map((dim) => {
                        const avg = activeSummary[dim.key];
                        if (avg === null) return null;
                        return (
                          <span
                            key={dim.key}
                            className="px-2 py-0.5 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-semibold text-[var(--text-secondary)] tabular-nums"
                          >
                            {dim.shortLabel}:{' '}
                            <strong className="text-[var(--text-primary)]">{avg.toFixed(1)}</strong>
                          </span>
                        );
                      })}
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
                      No dub ratings yet — be the first!
                    </div>
                    <p className="text-[12px] text-[var(--text-secondary)] truncate">
                      Tap a score above to publish the first dub rating for {animeTitle}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Language Filter Pills */}
            <div
              role="tablist"
              aria-label="Filter dub quality reviews by language"
              className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeLangFilter === 'All'}
                data-testid="dub-review-filter-all"
                onClick={() => onSelectLangFilter('All')}
                className={`min-h-[38px] px-3 rounded-[9px] border text-[12px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-transform duration-150 active:scale-[0.97] tab-pill-transition shrink-0 cursor-pointer ${
                  activeLangFilter === 'All'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40'
                }`}
              >
                <span>All Dubs</span>
                {summary.count > 0 && (
                  <span className="text-[11px] tabular-nums opacity-85">({summary.count})</span>
                )}
              </button>

              {selectableLanguages.map((lang) => {
                const isActive = activeLangFilter.toLowerCase() === lang.toLowerCase();
                const langAgg =
                  byLanguage[lang] ||
                  byLanguage[
                    Object.keys(byLanguage).find((k) => k.toLowerCase() === lang.toLowerCase()) || ''
                  ];
                const count = langAgg?.count || 0;
                return (
                  <button
                    key={lang}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    data-testid={`dub-review-filter-${lang.toLowerCase()}`}
                    onClick={() => onSelectLangFilter(lang)}
                    className={`min-h-[38px] px-3 rounded-[9px] border text-[12px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-transform duration-150 active:scale-[0.97] tab-pill-transition shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40'
                    }`}
                  >
                    <span
                      className={`w-4 h-4 rounded-[5px] text-[10px] font-bold flex items-center justify-center ${
                        isActive
                          ? 'bg-black/15 text-[var(--accent-on-primary)]'
                          : 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                      }`}
                    >
                      {getLanguageScriptBadge(lang)}
                    </span>
                    <span>{lang}</span>
                    {count > 0 && (
                      <span className="text-[11px] tabular-nums opacity-85">({count})</span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* 2. Unified Community Reviews Header + Spoiler Shield Toggle */}
      <div className="space-y-2.5 pt-1">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2 min-w-0">
            <MessageSquare className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <h3 className="text-[14px] font-bold text-[var(--text-primary)] truncate">
              Community Reviews ({unifiedReviews.length})
            </h3>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={spoilerShieldEnabled}
            onClick={onToggleSpoilerShield}
            data-testid="spoiler-shield-toggle"
            className={`min-h-[36px] px-3 rounded-[9px] text-[11px] font-bold border inline-flex items-center gap-1.5 transition-colors duration-180 shrink-0 cursor-pointer ${
              spoilerShieldEnabled
                ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] border-[var(--accent-primary)]/40'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
            }`}
          >
            {spoilerShieldEnabled ? (
              <EyeOff className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Eye className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{spoilerShieldEnabled ? 'Spoiler Shield: ON' : 'Spoiler Shield: OFF'}</span>
          </button>
        </div>

        {/* Unified Type Filter Chips: All | Anime Reviews | Dub Reviews */}
        <div
          role="tablist"
          aria-label="Filter community reviews by type"
          className="flex items-center gap-2 overflow-x-auto no-scrollbar px-0.5"
        >
          {(
            [
              { id: 'all', label: 'All', count: totalCombinedCount },
              { id: 'anime', label: 'Anime Reviews', count: animeRatingReviews.length },
              { id: 'dub', label: 'Dub Reviews', count: dubReviews.length },
            ] as const
          ).map((chip) => {
            const active = reviewCategoryFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`unified-review-filter-${chip.id}`}
                onClick={() => setReviewCategoryFilter(chip.id)}
                className={`min-h-[34px] px-3 rounded-[9px] border text-[12px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-transform duration-150 active:scale-[0.97] tab-pill-transition shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)]/40'
                }`}
              >
                <span>{chip.label}</span>
                <span className="text-[11px] tabular-nums opacity-85">({chip.count})</span>
              </button>
            );
          })}
        </div>

        {/* Inline Dub Language Chips when inspecting Dub Reviews */}
        {reviewCategoryFilter === 'dub' && dubReviews.length > 0 && activeRateMode === 'anime' && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-0.5">
            <button
              type="button"
              onClick={() => onSelectLangFilter('All')}
              className={`min-h-[30px] px-2.5 rounded-[8px] border text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                activeLangFilter === 'All'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] border-[var(--accent-primary)]/40'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
              }`}
            >
              All Dubs
            </button>
            {selectableLanguages.map((lang) => {
              const active = activeLangFilter.toLowerCase() === lang.toLowerCase();
              return (
                <button
                  key={lang}
                  type="button"
                  onClick={() => onSelectLangFilter(lang)}
                  className={`min-h-[30px] px-2.5 rounded-[8px] border text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] border-[var(--accent-primary)]/40'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                  }`}
                >
                  {lang}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Unified Community Reviews List */}
      {unifiedReviews.length > 0 ? (
        <div className="space-y-3" data-testid="dub-reviews-list">
          {unifiedReviews.map((entry) => {
            if (entry.kind === 'anime') {
              const rev = entry.record;
              const isMasked = Boolean(
                rev.has_spoilers && spoilerShieldEnabled && !revealedIds[entry.uniqueKey]
              );
              const canDelete = Boolean(rev.is_owner || user?.isAdmin);
              const hasComment = Boolean(rev.review_text && rev.review_text.trim().length > 0);

              return (
                <article
                  key={entry.uniqueKey}
                  data-testid={`anime-user-review-card-${rev.id}`}
                  className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      <span className="text-[13px] font-bold text-[var(--text-primary)] truncate">
                        {rev.user_name}
                      </span>
                      <span className="px-2 py-0.5 rounded-[6px] bg-[#F59E0B]/15 text-[#B45309] dark:text-[#FBBF24] border border-[#F59E0B]/35 text-[11px] font-bold tabular-nums inline-flex items-center gap-1">
                        <Star className="w-3 h-3 fill-current" />
                        Anime Rating • {rev.rating}/10
                      </span>
                      {rev.has_spoilers && (
                        <span className="px-2 py-0.5 rounded-[6px] bg-[#FBBF24]/15 text-[#B45309] dark:text-[#FBBF24] border border-[#FBBF24]/30 text-[10px] font-bold uppercase">
                          Spoiler
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        {formatReviewDate(rev.updated_at || rev.created_at)}
                      </span>
                      {canDelete && (
                        <button
                          type="button"
                          disabled={deletingKey === entry.uniqueKey}
                          onClick={() => void handleDeleteAnimeRatingRecord(rev.id)}
                          aria-label="Delete anime review"
                          className="min-h-[36px] min-w-[36px] rounded-[8px] bg-[var(--bg-elevated)] hover:bg-[#F87171]/15 text-[var(--text-secondary)] hover:text-[#DC2626] dark:hover:text-[#F87171] border border-[var(--border-subtle)] flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {hasComment ? (
                    isMasked ? (
                      <div className="p-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
                        <span className="text-[12px] text-[var(--text-secondary)]">
                          Hidden by Spoiler Shield
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedIds((prev) => ({ ...prev, [entry.uniqueKey]: true }))
                          }
                          className="min-h-[34px] px-3 rounded-[8px] bg-[var(--bg-surface)] text-[var(--accent-primary)] border border-[var(--border-subtle)] text-[11px] font-semibold cursor-pointer"
                        >
                          Reveal Spoiler
                        </button>
                      </div>
                    ) : (
                      <p className="text-[13px] text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap break-words">
                        {rev.review_text}
                      </p>
                    )
                  ) : (
                    <p className="text-[12px] text-[var(--text-muted)] italic">
                      Rated {rev.rating}/10 ({getAnimeScoreVerdictLabel(rev.rating)})
                    </p>
                  )}
                </article>
              );
            }

            const rev = entry.record;
            const isMasked = Boolean(
              rev.has_spoilers && spoilerShieldEnabled && !revealedIds[entry.uniqueKey]
            );
            const canDelete = Boolean(rev.is_owner || user?.isAdmin);
            return (
              <article
                key={entry.uniqueKey}
                data-testid={`dub-review-card-${rev.id}`}
                className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <span className="text-[13px] font-bold text-[var(--text-primary)] truncate">
                      {rev.user_name}
                    </span>
                    <span className="px-2 py-0.5 rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent-primary)] border border-[var(--accent-primary)]/30 text-[11px] font-bold tabular-nums inline-flex items-center gap-1">
                      <Mic className="w-3 h-3" />
                      {rev.dub_language} Dub • {Number(rev.overall_score).toFixed(1)}/10
                    </span>
                    {rev.has_spoilers && (
                      <span className="px-2 py-0.5 rounded-[6px] bg-[#FBBF24]/15 text-[#B45309] dark:text-[#FBBF24] border border-[#FBBF24]/30 text-[10px] font-bold uppercase">
                        Spoiler
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {formatReviewDate(rev.updated_at || rev.created_at)}
                    </span>
                    {canDelete && (
                      <button
                        type="button"
                        disabled={deletingKey === entry.uniqueKey}
                        onClick={() => void handleDeleteDub(rev.id)}
                        aria-label="Delete dub review"
                        className="min-h-[36px] min-w-[36px] rounded-[8px] bg-[var(--bg-elevated)] hover:bg-[#F87171]/15 text-[var(--text-secondary)] hover:text-[#DC2626] dark:hover:text-[#F87171] border border-[var(--border-subtle)] flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Compact 5-Dimension Score Strip */}
                <div className="flex flex-wrap gap-1.5">
                  {DUB_REVIEW_DIMENSIONS.map((dim) => (
                    <div
                      key={dim.key}
                      className="rounded-[7px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-2 py-1 inline-flex items-center gap-1.5 text-[11px]"
                    >
                      <span className="text-[var(--text-secondary)]">
                        {dim.shortLabel}
                      </span>
                      <span className="font-bold text-[var(--text-primary)] tabular-nums">
                        {rev[dim.key]}
                      </span>
                    </div>
                  ))}
                </div>

                {rev.review_text && (
                  isMasked ? (
                    <div className="p-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
                      <span className="text-[12px] text-[var(--text-secondary)]">
                        Hidden by Spoiler Shield
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedIds((prev) => ({ ...prev, [entry.uniqueKey]: true }))
                        }
                        className="min-h-[34px] px-3 rounded-[8px] bg-[var(--bg-surface)] text-[var(--accent-primary)] border border-[var(--border-subtle)] text-[11px] font-semibold cursor-pointer"
                      >
                        Reveal Spoiler
                      </button>
                    </div>
                  ) : (
                    <p className="text-[13px] text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap break-words">
                      {rev.review_text}
                    </p>
                  )
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <div
          data-testid="dub-reviews-empty"
          className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-6 text-center text-[13px] text-[var(--text-secondary)] space-y-2"
        >
          <p className="font-bold text-[var(--text-primary)]">
            {reviewCategoryFilter === 'anime'
              ? 'No anime ratings yet'
              : reviewCategoryFilter === 'dub'
                ? `No ${activeLangFilter === 'All' ? 'regional dub' : activeLangFilter} reviews yet`
                : 'No community reviews yet'}
          </p>
          <p className="text-[12px]">
            Use the rating card above to submit the first AniDub community score.
          </p>
        </div>
      )}
    </div>
  );
};
