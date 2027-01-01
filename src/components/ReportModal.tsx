import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, AlertTriangle, Send, Link2, CheckCircle2, Globe, Tv } from 'lucide-react';
import { Anime } from '../types';
import { cloudflareApi } from '../services/cloudflareApi';
import { normalizeDubSeasonBreakdowns } from '../utils/dubProgress';
import { buildStructuredReportDescription } from '../utils/adminOpsPro';
import { normalizeCanonicalOttList } from '../utils/ottHub';
import { normalizeLanguageName, isExcludedLanguage } from '../utils/languages';
import { useToast } from './Toast';
import { useTranslation } from 'react-i18next';

export interface ReportModalProps {
  anime?: Anime | any | null;
  isOpen?: boolean;
  animeId?: number | string;
  animeTitle?: string;
  currentLanguages?: string;
  currentPlatforms?: string;
  onClose: () => void;
  onSubmitSuccess?: () => void;
}

export interface ReportIssueCategoryOption {
  id: string;
  label: string;
  shortTag: string;
}

export const STRUCTURED_ISSUE_CATEGORIES: readonly ReportIssueCategoryOption[] = [
  {
    id: 'dub-language',
    label: 'Wrong or missing dub language (Tamil / Hindi / Telugu, etc.)',
    shortTag: 'Dub Language',
  },
  {
    id: 'ott-link',
    label: 'Wrong OTT platform or broken watch link',
    shortTag: 'OTT Platform / Link',
  },
  {
    id: 'episode-count',
    label: 'Wrong episode count or airing status',
    shortTag: 'Episode Count / Status',
  },
  {
    id: 'watch-order',
    label: 'Wrong watch order / franchise info',
    shortTag: 'Watch Order / Franchise',
  },
  {
    id: 'poster-title',
    label: 'Wrong poster, title, or synopsis',
    shortTag: 'Poster / Title / Synopsis',
  },
  {
    id: 'other',
    label: 'Other',
    shortTag: 'Other',
  },
] as const;

const REPORT_LANGUAGES = [
  'All / Not specific',
  'Tamil',
  'Hindi',
  'Telugu',
  'Malayalam',
  'Kannada',
  'Bengali',
] as const;

const REPORT_RATE_LIMIT_STORAGE_KEY = 'anidub_report_cooldown_v1';
const REPORT_COOLDOWN_MS = 45_000;

function extractLanguageSummary(rawLangs: unknown): string {
  const tokens: string[] = [];
  if (Array.isArray(rawLangs)) {
    for (const item of rawLangs) {
      if (typeof item === 'string') tokens.push(...item.split(/[,/|•+·]+/));
    }
  } else if (typeof rawLangs === 'string') {
    tokens.push(...rawLangs.split(/[,/|•+·]+/));
  }
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const norm = normalizeLanguageName(token);
    if (!norm || isExcludedLanguage(norm)) continue;
    if (!seen.has(norm)) {
      seen.add(norm);
      unique.push(norm);
    }
  }
  return unique.length > 0 ? unique.join(' · ') : 'Not verified';
}

function getRemainingCooldownSeconds(animeIdKey: string): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = sessionStorage.getItem(REPORT_RATE_LIMIT_STORAGE_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, number>;
    const lastTs = Number(map?.[animeIdKey] || 0);
    if (!lastTs) return 0;
    const elapsed = Date.now() - lastTs;
    if (elapsed >= REPORT_COOLDOWN_MS) return 0;
    return Math.ceil((REPORT_COOLDOWN_MS - elapsed) / 1000);
  } catch {
    return 0;
  }
}

function recordCooldownTimestamp(animeIdKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = sessionStorage.getItem(REPORT_RATE_LIMIT_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    map[animeIdKey] = Date.now();
    sessionStorage.setItem(REPORT_RATE_LIMIT_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export const ReportModal: React.FC<ReportModalProps> = ({
  anime: animeProp,
  isOpen = true,
  animeId,
  animeTitle,
  currentLanguages,
  currentPlatforms,
  onClose,
  onSubmitSuccess,
}) => {
  const { t } = useTranslation(['forms', 'common']);
  const toast = useToast();
  const [selectedCategories, setSelectedCategories] = useState<string[]>([
    STRUCTURED_ISSUE_CATEGORIES[0].label,
  ]);
  const [affectedSeason, setAffectedSeason] = useState<string>('');
  const [affectedLanguage, setAffectedLanguage] = useState<string>('');
  const [description, setDescription] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const seasonOptions = useMemo(() => {
    if (!animeProp) return ['Season 1'];
    const normalized = normalizeDubSeasonBreakdowns(animeProp);
    if (normalized.length > 0) {
      return normalized.map((s) => s.displayTitle || s.title || `Season ${s.seasonNumber}`);
    }
    return ['Season 1'];
  }, [animeProp]);

  const resolvedLanguagesDisplay = useMemo(() => {
    if (currentLanguages && currentLanguages.trim()) return currentLanguages.trim();
    if (animeProp?.languages) return extractLanguageSummary(animeProp.languages);
    return 'Not verified';
  }, [currentLanguages, animeProp]);

  const resolvedPlatformsDisplay = useMemo(() => {
    if (currentPlatforms && currentPlatforms.trim()) return currentPlatforms.trim();
    if (animeProp) {
      const otts = normalizeCanonicalOttList(animeProp);
      if (otts.length > 0) return otts.join(', ');
    }
    return 'Not verified';
  }, [currentPlatforms, animeProp]);

  React.useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const anime = animeProp
    ? {
        id: String(animeProp.id ?? animeId ?? '0'),
        title: String(animeProp.title || animeTitle || 'Anime'),
      }
    : animeId !== undefined || animeTitle
      ? { id: String(animeId ?? '0'), title: String(animeTitle || 'Anime') }
      : null;

  if (!anime) return null;

  const toggleCategory = (label: string) => {
    setErrorMsg(null);
    setSelectedCategories((prev) => {
      if (prev.includes(label)) {
        return prev.filter((item) => item !== label);
      }
      return [...prev, label];
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (selectedCategories.length === 0) {
      setErrorMsg('Please select at least one issue category.');
      return;
    }

    const cooldownLeft = getRemainingCooldownSeconds(anime.id);
    if (cooldownLeft > 0) {
      const msg = `You recently submitted a report for ${anime.title}. Please wait ${cooldownLeft}s before sending another.`;
      setErrorMsg(msg);
      toast?.info('Rate Limit Active', msg);
      return;
    }

    setIsSubmitting(true);

    const issueType = selectedCategories.join('; ').slice(0, 150);
    const cleanDetails = description.trim().slice(0, 500);
    const cleanSeason = affectedSeason.trim();
    const cleanLanguage =
      affectedLanguage.trim() && affectedLanguage !== 'All / Not specific'
        ? affectedLanguage.trim()
        : '';
    const cleanSource = sourceUrl.trim();

    const structuredDescription = buildStructuredReportDescription({
      description: cleanDetails,
      field: issueType,
      season: cleanSeason || null,
      language: cleanLanguage || null,
      sourceUrl: cleanSource || null,
    });

    try {
      const result = await cloudflareApi.reportIssue({
        anime_id: anime.id,
        anime_title: anime.title,
        field: issueType,
        issue_type: issueType,
        issue_types: selectedCategories,
        affected_season: cleanSeason || undefined,
        affected_language: cleanLanguage || undefined,
        season: cleanSeason || undefined,
        language: cleanLanguage || undefined,
        official_source_url: cleanSource || undefined,
        sourceUrl: cleanSource || undefined,
        details: cleanDetails,
        description: structuredDescription,
      });

      const confirmedId = result?.reportId ?? result?.id;
      if (
        !result?.success ||
        confirmedId === undefined ||
        confirmedId === null ||
        Number(confirmedId) <= 0
      ) {
        throw new Error(
          result?.error || 'Report could not be saved to Cloudflare D1. Please try again.'
        );
      }

      recordCooldownTimestamp(anime.id);
      toast?.success(
        'Report submitted — thanks for helping keep AniDub accurate!',
        `Logged correction report #${confirmedId} for ${anime.title}.`
      );
      onSubmitSuccess?.();
      onClose();
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Failed to submit report. Please check your connection and try again.';
      console.error('Failed to report issue to Cloudflare D1:', error);
      setErrorMsg(message);
      toast?.error('Report Submission Failed', message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Report incorrect info for ${anime.title}`}
      data-testid="report-incorrect-info-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-sm animate-backdrop-fade"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-lg max-h-[92vh] overflow-y-auto bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-t-[20px] sm:rounded-[20px] p-5 shadow-2xl text-[var(--text-primary)] animate-sheet-up"
      >
        <div className="flex items-start justify-between gap-3 mb-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-amber-500 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[17px] sm:text-[18px] font-bold text-[var(--text-primary)] leading-snug">
                {t('forms:report.title', 'Report Incorrect Information')}
              </h2>
              <p className="text-[12px] text-[var(--text-secondary)] truncate">
                Help keep regional dub &amp; OTT metadata accurate
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close report modal"
            className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-[12px] bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Pre-filled Anime Context Banner (ID, Title, Current Languages, OTT Platforms) */}
        <div
          data-testid="report-modal-anime-summary"
          className="mb-4 p-3 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[14px] font-bold text-[var(--text-primary)] truncate">
              {anime.title}
            </span>
            <span className="px-2 py-0.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-mono font-semibold text-[var(--text-secondary)] shrink-0">
              ID #{anime.id}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <Globe className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
              <strong className="font-semibold text-[var(--text-primary)]">Dubs:</strong>
              <span className="truncate">{resolvedLanguagesDisplay}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <Tv className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
              <strong className="font-semibold text-[var(--text-primary)]">OTT:</strong>
              <span className="truncate">{resolvedPlatformsDisplay}</span>
            </span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Structured "What's Wrong?" Issue Type Categories */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="block text-[12px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                What&apos;s Wrong? (Issue Type) <span className="text-red-500">*</span>
              </label>
              <span className="text-[11px] text-[var(--text-secondary)]">
                Select one or more
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2" role="group" aria-label="Issue Type categories">
              {STRUCTURED_ISSUE_CATEGORIES.map((cat) => {
                const active = selectedCategories.includes(cat.label);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="checkbox"
                    aria-checked={active}
                    data-testid={`report-field-chip-${cat.id}`}
                    onClick={() => toggleCategory(cat.label)}
                    className={`min-h-[42px] px-3 py-2 rounded-[11px] text-left text-[13px] font-semibold border transition-transform duration-150 active:scale-[0.97] tab-pill-transition flex items-center justify-between gap-2.5 cursor-pointer ${
                      active
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary,#ffffff)] border-[var(--accent-primary)] shadow-xs'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/45'
                    }`}
                  >
                    <span>{cat.label}</span>
                    <span
                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                        active
                          ? 'border-current bg-white/20'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                      }`}
                    >
                      {active && <CheckCircle2 className="w-3.5 h-3.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Affected Season & Language (Optional Context) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div className="flex flex-col h-full">
              <label
                htmlFor="report-affected-season"
                className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5 leading-snug"
              >
                Affected Season (Optional)
              </label>
              <select
                id="report-affected-season"
                data-testid="report-affected-season-select"
                value={affectedSeason}
                onChange={(e) => setAffectedSeason(e.target.value)}
                className="mt-auto w-full min-h-[40px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              >
                <option value="">All / General</option>
                {seasonOptions.map((seasonLabel) => (
                  <option key={seasonLabel} value={seasonLabel}>
                    {seasonLabel}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col h-full">
              <label
                htmlFor="report-affected-language"
                className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5 leading-snug sm:whitespace-nowrap"
              >
                Dub Language (Optional)
              </label>
              <select
                id="report-affected-language"
                data-testid="report-affected-language-select"
                value={affectedLanguage}
                onChange={(e) => setAffectedLanguage(e.target.value)}
                className="mt-auto w-full min-h-[40px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              >
                {REPORT_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang === 'All / Not specific' ? '' : lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Optional Description / Details (Max 500 chars) */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="report-details-textarea"
                className="block text-[12px] font-bold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                Tell us what needs to be fixed (Description — Optional)
              </label>
              <span className="text-[11px] font-mono text-[var(--text-secondary)] tabular-nums">
                {description.length}/500
              </span>
            </div>
            <textarea
              id="report-details-textarea"
              data-testid="report-details-textarea"
              rows={3}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value.slice(0, 500))}
              placeholder="e.g., Tamil dub is not on Netflix, only on Crunchyroll..."
              className="w-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-[12px] p-3 text-[13px] sm:text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] resize-none"
            />
          </div>

          {/* Optional Official Source URL */}
          <div>
            <label
              htmlFor="report-source-url-input"
              className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5"
            >
              Official source URL (Optional)
            </label>
            <div className="relative">
              <Link2 className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="report-source-url-input"
                type="url"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://www.crunchyroll.com/..."
                className="w-full min-h-[40px] pl-10 pr-3.5 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              data-testid="report-modal-error"
              className="p-3 rounded-[10px] bg-red-500/10 border border-red-500/30 text-[12px] font-semibold text-red-600 dark:text-red-400"
            >
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            data-testid="report-submit-button"
            disabled={isSubmitting || selectedCategories.length === 0}
            className="w-full min-h-[44px] sm:min-h-[46px] px-5 bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-[var(--accent-on-primary,#ffffff)] font-bold text-[14px] rounded-[12px] transition-transform duration-150 active:scale-[0.97] flex items-center justify-center gap-2 shadow-sm cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span>
              {isSubmitting
                ? t('forms:submitDub.submitting', 'Submitting...')
                : t('forms:report.submitCta', 'Submit Report')}
            </span>
          </button>
        </form>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
};
