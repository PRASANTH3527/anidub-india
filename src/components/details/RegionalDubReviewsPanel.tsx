import React, { useEffect, useMemo, useState } from 'react';
import {
  Star,
  Send,
  Trash2,
  Eye,
  EyeOff,
  Sliders,
  Lock,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  MessageSquare,
} from 'lucide-react';
import {
  DUB_REVIEW_DIMENSIONS,
  computeOverallDubScore,
  type DubReviewAggregate,
  type DubReviewDimensionKey,
  type DubReviewRecord,
  type DubReviewScores,
} from '../../utils/animeDetailsV2';
import { getLanguageScriptBadge } from '../../utils/animeDetailIntelligence';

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
  onSubmitDubReview: (payload: {
    dub_language: string;
    voice_acting: number;
    voice_casting: number;
    translation_quality: number;
    lip_sync: number;
    emotional_delivery: number;
    review_text?: string;
    has_spoilers?: boolean;
  }) => Promise<void>;
  onDeleteDubReview: (reviewId: number) => Promise<void>;
  postingLabel?: string;
  retryLabel?: string;
}

const DEFAULT_INDIAN_DUB_LANGUAGES = [
  'Tamil',
  'Hindi',
  'Telugu',
  'Malayalam',
  'Kannada',
  'Bengali',
];

const INITIAL_SCORES: DubReviewScores = {
  voice_acting: 8,
  voice_casting: 8,
  translation_quality: 8,
  lip_sync: 8,
  emotional_delivery: 8,
};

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
 * Regional 5-Slider Dub Quality Reviews Panel.
 * - Compact Community Score Summary Card at top with language filter pills & "★ Rate This Dub" toggle button.
 * - Collapsible 5-slider rating drawer/accordion (collapsed by default so community reviews shine immediately).
 * - Inline Spoiler Shield toggle beside the reviews list header.
 * - Owner/Admin delete support and Spoiler Shield masking.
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
}) => {
  const selectableLanguages = useMemo(() => {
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
  }, [availableLanguages, byLanguage]);

  const [selectedFormLang, setSelectedFormLang] = useState<string>(
    selectableLanguages[0] || 'Hindi'
  );
  const [isRatingDrawerOpen, setIsRatingDrawerOpen] = useState<boolean>(false);
  const [scores, setScores] = useState<DubReviewScores>(INITIAL_SCORES);
  const [reviewText, setReviewText] = useState('');
  const [hasSpoilers, setHasSpoilers] = useState(false);
  const [revealedIds, setRevealedIds] = useState<Record<number, boolean>>({});
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [lastSubmittedPayload, setLastSubmittedPayload] = useState<{
    dub_language: string;
    voice_acting: number;
    voice_casting: number;
    translation_quality: number;
    lip_sync: number;
    emotional_delivery: number;
    review_text?: string;
    has_spoilers?: boolean;
  } | null>(null);

  useEffect(() => {
    if (selectableLanguages.length > 0 && !selectableLanguages.includes(selectedFormLang)) {
      setSelectedFormLang(selectableLanguages[0]);
    }
  }, [selectableLanguages, selectedFormLang]);

  useEffect(() => {
    if (submitError || submitState === 'failed') {
      setIsRatingDrawerOpen(true);
    }
  }, [submitError, submitState]);

  const liveOverallScore = useMemo(() => computeOverallDubScore(scores), [scores]);

  const filteredReviews = useMemo(() => {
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

  const handleSliderChange = (key: DubReviewDimensionKey, value: number) => {
    const clamped = Math.max(1, Math.min(10, Math.round(value)));
    setScores((prev) => ({ ...prev, [key]: clamped }));
  };

  const handleFormSubmit = async (e?: React.FormEvent, retryPayload?: typeof lastSubmittedPayload) => {
    if (e) e.preventDefault();
    if (!user?.id) return;
    const payload = retryPayload || {
      dub_language: selectedFormLang,
      ...scores,
      review_text: reviewText.trim() || undefined,
      has_spoilers: hasSpoilers,
    };
    setLastSubmittedPayload(payload);
    try {
      await onSubmitDubReview(payload);
      setReviewText('');
      setHasSpoilers(false);
      setLastSubmittedPayload(null);
      setIsRatingDrawerOpen(false);
    } catch {
      // Parent sets submitState='failed' & submitError
    }
  };

  const handleDelete = async (reviewId: number) => {
    setDeletingId(reviewId);
    try {
      await onDeleteDubReview(reviewId);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4" data-testid="regional-dub-reviews-panel">
      {/* 1. Compact Community Score Summary Card + Language Filters + ★ Rate This Dub Toggle */}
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
                  No ratings yet — be the first!
                </div>
                <p className="text-[12px] text-[var(--text-secondary)] truncate">
                  Share your 5-slider dub quality rating for {animeTitle}
                </p>
              </div>
            </div>
          )}

          <button
            type="button"
            data-testid="rate-this-dub-toggle"
            aria-expanded={isRatingDrawerOpen}
            onClick={() => setIsRatingDrawerOpen((prev) => !prev)}
            className="min-h-[42px] px-4 rounded-[11px] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[13px] font-bold inline-flex items-center gap-2 transition-colors shrink-0 cursor-pointer shadow-sm"
          >
            <Star className="w-3.5 h-3.5 fill-current" />
            <span>Rate This Dub</span>
            {isRatingDrawerOpen ? (
              <ChevronUp className="w-4 h-4 opacity-90" />
            ) : (
              <ChevronDown className="w-4 h-4 opacity-90" />
            )}
          </button>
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
            className={`min-h-[38px] px-3 rounded-[9px] border text-[12px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer ${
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
                onClick={() => {
                  onSelectLangFilter(lang);
                  setSelectedFormLang(lang);
                }}
                className={`min-h-[38px] px-3 rounded-[9px] border text-[12px] font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer ${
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

      {/* 2. Collapsible 5-Slider Regional Dub Rating Drawer/Accordion */}
      <form
        onSubmit={(e) => handleFormSubmit(e)}
        data-testid="dub-review-form"
        hidden={!isRatingDrawerOpen}
        aria-hidden={!isRatingDrawerOpen}
        className={`rounded-[var(--radius-card)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5 space-y-4 ${
          isRatingDrawerOpen ? 'block' : 'hidden'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Sliders className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <h2 className="text-[15px] font-bold text-[var(--text-primary)] truncate">
              Rate {animeTitle} Regional Dub
            </h2>
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[9px] bg-[var(--accent-soft)] border border-[var(--accent-primary)]/30">
            <span className="text-[12px] font-semibold text-[var(--text-secondary)]">Overall</span>
            <span
              data-testid="live-dub-overall-score"
              className="text-[14px] font-extrabold text-[var(--accent-primary)] tabular-nums"
            >
              {liveOverallScore.toFixed(1)} / 10
            </span>
          </div>
        </div>

        {/* Select Dub Language to Rate */}
        <div className="space-y-1.5">
          <div className="text-[12px] font-semibold text-[var(--text-secondary)]">
            Dub Language
          </div>
          <div className="flex flex-wrap gap-2">
            {selectableLanguages.map((lang) => {
              const isSelected = selectedFormLang === lang;
              return (
                <button
                  key={lang}
                  type="button"
                  data-testid={`form-lang-${lang.toLowerCase()}`}
                  onClick={() => setSelectedFormLang(lang)}
                  className={`min-h-[38px] px-3 rounded-[9px] border text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40'
                  }`}
                >
                  <span>{getLanguageScriptBadge(lang)}</span>
                  <span>{lang}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 5 Criterion Sliders */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {DUB_REVIEW_DIMENSIONS.map((dim, idx) => {
            const val = scores[dim.key];
            const isFullWidthLast = idx === DUB_REVIEW_DIMENSIONS.length - 1;
            return (
              <div
                key={dim.key}
                className={`rounded-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 space-y-1.5 ${
                  isFullWidthLast ? 'sm:col-span-2' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={`dub-slider-${dim.key}`}
                    className="text-[12px] font-bold text-[var(--text-primary)]"
                  >
                    {dim.label}
                  </label>
                  <span className="px-2 py-0.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-extrabold text-[var(--accent-primary)] tabular-nums">
                    {val}/10
                  </span>
                </div>
                <input
                  id={`dub-slider-${dim.key}`}
                  data-testid={`slider-${dim.key}`}
                  type="range"
                  min={1}
                  max={10}
                  step={1}
                  value={val}
                  onChange={(e) => handleSliderChange(dim.key, Number(e.target.value))}
                  className="w-full h-2 bg-[var(--bg-surface)] rounded-lg appearance-none cursor-pointer accent-[var(--accent-primary)]"
                />
                <p className="text-[11px] text-[var(--text-muted)] leading-snug">
                  {dim.description}
                </p>
              </div>
            );
          })}
        </div>

        {/* Optional Written Notes */}
        <div className="space-y-1.5">
          <label
            htmlFor="dub-review-textarea"
            className="block text-[12px] font-semibold text-[var(--text-secondary)]"
          >
            Written notes (optional)
          </label>
          <textarea
            id="dub-review-textarea"
            rows={2}
            maxLength={2000}
            value={reviewText}
            onChange={(e) => setReviewText(e.target.value)}
            placeholder={`Share your impressions of the ${selectedFormLang} voice cast, dialogue naturalness, or lip sync...`}
            className="w-full rounded-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
          />
        </div>

        {submitError && (
          <div
            role="alert"
            className="rounded-[10px] bg-[#F87171]/12 border border-[#F87171]/35 px-3.5 py-2.5 flex items-center gap-2 text-[12px] font-semibold text-[#DC2626] dark:text-[#F87171]"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="min-h-[40px] inline-flex items-center gap-2 text-[12px] text-[var(--text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={hasSpoilers}
              onChange={(e) => setHasSpoilers(e.target.checked)}
              className="w-4 h-4 rounded accent-[var(--accent-primary)]"
            />
            <span>Contains spoilers</span>
          </label>

          {user?.id ? (
            <div className="flex items-center gap-2">
              {submitState === 'failed' && lastSubmittedPayload && (
                <button
                  type="button"
                  onClick={() => handleFormSubmit(undefined, lastSubmittedPayload)}
                  className="min-h-[40px] px-3.5 rounded-[10px] bg-red-500/15 text-[#DC2626] dark:text-[#F87171] border border-red-500/30 text-[12px] font-bold cursor-pointer"
                >
                  {retryLabel}
                </button>
              )}

              <button
                type="submit"
                disabled={submitState === 'posting'}
                data-testid="submit-dub-review-btn"
                className="min-h-[42px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-[var(--accent-on-primary)] font-bold text-[13px] inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {submitState === 'posting'
                    ? postingLabel
                    : `Publish ${selectedFormLang} Rating`}
                </span>
              </button>
            </div>
          ) : (
            <div
              data-testid="dub-review-signin-prompt"
              className="min-h-[40px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-2"
            >
              <Lock className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
              <span>Sign in to publish your regional dub rating</span>
            </div>
          )}
        </div>
      </form>

      {/* 3. Reviews List Header + Compact Inline Spoiler Shield Toggle */}
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <h3 className="text-[14px] font-bold text-[var(--text-primary)] truncate">
            Community Reviews ({filteredReviews.length})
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

      {/* 4. Community Regional Dub Reviews List */}
      {filteredReviews.length > 0 ? (
        <div className="space-y-3" data-testid="dub-reviews-list">
          {filteredReviews.map((rev) => {
            const isMasked = Boolean(
              rev.has_spoilers && spoilerShieldEnabled && !revealedIds[rev.id]
            );
            const canDelete = Boolean(rev.is_owner || user?.isAdmin);
            return (
              <article
                key={rev.id}
                data-testid={`dub-review-card-${rev.id}`}
                className="rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <span className="text-[13px] font-bold text-[var(--text-primary)] truncate">
                      {rev.user_name}
                    </span>
                    <span className="px-2 py-0.5 rounded-[6px] bg-[var(--accent-soft)] text-[var(--accent-primary)] border border-[var(--accent-primary)]/30 text-[11px] font-bold">
                      {rev.dub_language} Dub
                    </span>
                    <span className="px-2 py-0.5 rounded-[6px] bg-[var(--bg-elevated)] text-[#B45309] dark:text-[#FBBF24] border border-[var(--border-subtle)] text-[11px] font-bold tabular-nums inline-flex items-center gap-1">
                      <Star className="w-3 h-3 fill-current" />
                      {Number(rev.overall_score).toFixed(1)}/10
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
                        disabled={deletingId === rev.id}
                        onClick={() => handleDelete(rev.id)}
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
                          setRevealedIds((prev) => ({ ...prev, [rev.id]: true }))
                        }
                        className="min-h-[34px] px-3 rounded-[8px] bg-[var(--bg-surface)] text-[var(--accent-primary)] border border-[var(--border-subtle)] text-[11px] font-semibold cursor-pointer"
                      >
                        Reveal Spoiler
                      </button>
                    </div>
                  ) : (
                    <p className="text-[13px] text-[var(--text-primary)] leading-relaxed break-words">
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
            No {activeLangFilter === 'All' ? 'regional dub' : activeLangFilter} reviews yet
          </p>
          <p className="text-[12px]">
            Tap <strong>Rate This Dub</strong> above to share the first community quality rating.
          </p>
        </div>
      )}
    </div>
  );
};
