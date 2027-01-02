import React, { useState, useEffect } from 'react';
import {
  Inbox,
  MessageSquare,
  CheckCircle2,
  Trash2,
  Edit3,
  Loader2,
  AlertTriangle,
  ExternalLink,
  X,
  Mail,
  Clock,
  Tag,
  RefreshCw,
  Film,
} from 'lucide-react';
import {
  getPosterInitials,
  isValidPosterUrl,
} from '../../utils/moderationStatus';
import { splitPlatformTags } from '../../utils/adminUiHelpers';
import {
  findPotentialCatalogDuplicates,
  REJECTION_REASON_PRESETS,
} from '../../utils/adminPhase35Polish';
import { parseCorrectionReportMetadata } from '../../utils/adminOpsPro';
import {
  isLegacyReportFeedbackText,
  normalizeFeedbackTicket,
} from '../../utils/feedbackTicketUtils';
import type { AdminCorrectionReport } from '../../services/cloudflareApi';
import {
  fetchAdminChatReports,
  resolveAdminChatReport,
  type ApiAdminChatReportItem,
} from '../../services/communityApi';
import type { AdminFeedbackItem, FeedbackStatus } from './types';

export interface AdminModerationInboxTabProps {
  pendingItems: any[];
  existingCatalog?: Array<{ id: number; title: string; slug?: string | null; status?: string | null }>;
  feedbackList: AdminFeedbackItem[];
  correctionReports?: AdminCorrectionReport[];
  reportsError?: string | null;
  isRefreshingReports?: boolean;
  updatingReportId?: number | string | null;
  updatingFeedbackId: number | string | null;
  feedbackError: string | null;
  initialSubTab?: ModerationQueueTab;
  onApproveAnime: (id: number | string, status?: string) => void;
  onBulkApproveAnime?: (ids: Array<number | string>) => Promise<void> | void;
  onRejectAnime: (
    id: number | string,
    options?: { reasonPreset?: string; moderatorNote?: string }
  ) => void;
  onEditPendingAnime: (anime: any) => void;
  onInspectExistingAnime?: (animeId: number | string, animeTitle?: string) => void;
  onClearPendingQueue?: () => void;
  onUpdateFeedbackStatus: (id: number | string, nextStatus: FeedbackStatus) => void;
  onDeleteFeedback?: (id: number | string) => void;
  onRefreshFeedback?: () => void;
  onRefreshReports?: () => void;
  onUpdateReportStatus?: (
    id: number | string,
    nextStatus: 'open' | 'in_progress' | 'resolved' | 'dismissed'
  ) => void;
  onDeleteReport?: (id: number | string) => void;
  onSuccess?: (message: string, recycleBinId?: number | null) => void;
}

export type ModerationQueueTab =
  | 'all'
  | 'pending'
  | 'dub_reviews'
  | 'general_reviews'
  | 'feedback'
  | 'reports';

export function getVisibleModerationSections(counts: {
  pendingCount: number;
  dubReviewsCount: number;
  generalReviewsCount: number;
  openFeedbackCount: number;
}): {
  showDubReviews: boolean;
  showGeneralReviews: boolean;
  visibleTabs: Array<{ id: ModerationQueueTab; label: string; count: number }>;
} {
  const showDubReviews = counts.dubReviewsCount > 0;
  const showGeneralReviews = counts.generalReviewsCount > 0;
  const totalCount =
    counts.pendingCount +
    counts.openFeedbackCount +
    (showDubReviews ? counts.dubReviewsCount : 0) +
    (showGeneralReviews ? counts.generalReviewsCount : 0);

  const visibleTabs: Array<{ id: ModerationQueueTab; label: string; count: number }> = [
    { id: 'all', label: 'All Queues', count: totalCount },
    { id: 'pending', label: 'Pending Submissions', count: counts.pendingCount },
    { id: 'feedback', label: 'User Feedback', count: counts.openFeedbackCount },
  ];

  if (showDubReviews) {
    visibleTabs.push({
      id: 'dub_reviews',
      label: '5-Slider Dub Reviews',
      count: counts.dubReviewsCount,
    });
  }

  if (showGeneralReviews) {
    visibleTabs.push({
      id: 'general_reviews',
      label: 'General Reviews',
      count: counts.generalReviewsCount,
    });
  }

  return {
    showDubReviews,
    showGeneralReviews,
    visibleTabs,
  };
}

export const AdminModerationInboxTab: React.FC<AdminModerationInboxTabProps> = ({
  pendingItems,
  existingCatalog = [],
  feedbackList,
  correctionReports = [],
  reportsError = null,
  isRefreshingReports = false,
  updatingReportId = null,
  updatingFeedbackId,
  feedbackError,
  initialSubTab = 'pending',
  onApproveAnime,
  onBulkApproveAnime,
  onRejectAnime,
  onEditPendingAnime,
  onInspectExistingAnime,
  onUpdateFeedbackStatus,
  onDeleteFeedback,
  onRefreshFeedback,
  onRefreshReports,
  onUpdateReportStatus,
  onDeleteReport,
}) => {
  const isFeedbackMode = initialSubTab === 'feedback';
  const isReportsMode = initialSubTab === 'reports';
  const [reportStatusFilter, setReportStatusFilter] = useState<
    'all' | 'open' | 'in_progress' | 'resolved' | 'dismissed'
  >('all');
  const [selectedPendingIds, setSelectedPendingIds] = useState<Array<number | string>>([]);
  const [isBulkApproving, setIsBulkApproving] = useState<boolean>(false);
  const [rejectTarget, setRejectTarget] = useState<any | null>(null);
  const [selectedPreset, setSelectedPreset] = useState<string>(REJECTION_REASON_PRESETS[0]);
  const [moderatorNote, setModeratorNote] = useState<string>('');
  const [chatReports, setChatReports] = useState<ApiAdminChatReportItem[]>([]);
  const [resolvingReportId, setResolvingReportId] = useState<string | null>(null);
  const [failedPendingPosterIds, setFailedPendingPosterIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    fetchAdminChatReports('OPEN')
      .then((res) => {
        if (active && Array.isArray(res.reports)) {
          setChatReports(res.reports);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleResolveChatReport = async (reportId: string, action: 'DISMISS' | 'DELETE_MESSAGE') => {
    setResolvingReportId(reportId);
    try {
      await resolveAdminChatReport(reportId, action);
      setChatReports((prev) => prev.filter((r) => String(r.id) !== String(reportId)));
    } catch {
      // ignore
    } finally {
      setResolvingReportId(null);
    }
  };

  useEffect(() => {
    const validIds = new Set(pendingItems.map((item) => String(item.id)));
    setSelectedPendingIds((prev) => prev.filter((id) => validIds.has(String(id))));
  }, [pendingItems]);

  const toggleSelectPending = (id: number | string) => {
    setSelectedPendingIds((prev) =>
      prev.some((x) => String(x) === String(id))
        ? prev.filter((x) => String(x) !== String(id))
        : [...prev, id]
    );
  };

  const toggleSelectAllPending = () => {
    if (selectedPendingIds.length === pendingItems.length) {
      setSelectedPendingIds([]);
    } else {
      setSelectedPendingIds(pendingItems.map((item) => item.id));
    }
  };

  const handleBulkApproveSelected = async () => {
    if (selectedPendingIds.length === 0 || isBulkApproving) return;
    setIsBulkApproving(true);
    try {
      if (onBulkApproveAnime) {
        await onBulkApproveAnime(selectedPendingIds);
      } else {
        for (const id of selectedPendingIds) {
          await Promise.resolve(onApproveAnime(id));
        }
      }
      setSelectedPendingIds([]);
    } finally {
      setIsBulkApproving(false);
    }
  };

  const handleConfirmRejectPending = () => {
    if (!rejectTarget) return;
    onRejectAnime(rejectTarget.id, {
      reasonPreset: selectedPreset,
      moderatorNote: moderatorNote.trim() || undefined,
    });
    setRejectTarget(null);
    setModeratorNote('');
  };

  const openCorrectionReportsCount = correctionReports.filter(
    (r) => String(r.status || 'open').toLowerCase() === 'open'
  ).length;
  const inProgressCorrectionReportsCount = correctionReports.filter(
    (r) => String(r.status || '').toLowerCase() === 'in_progress'
  ).length;
  const resolvedCorrectionReportsCount = correctionReports.filter(
    (r) => String(r.status || '').toLowerCase() === 'resolved'
  ).length;
  const dismissedCorrectionReportsCount = correctionReports.filter(
    (r) => String(r.status || '').toLowerCase() === 'dismissed'
  ).length;

  const filteredCorrectionReports = correctionReports.filter((r) => {
    const st = String(r.status || 'open').toLowerCase();
    if (reportStatusFilter === 'all') return true;
    return st === reportStatusFilter;
  });

  const formatReportTimestamp = (rawTs?: string | null) => {
    if (!rawTs) return 'Just now';
    const str = String(rawTs).trim();
    const isoCandidate = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)
      ? `${str.replace(' ', 'T')}Z`
      : str;
    const d = new Date(isoCandidate);
    if (Number.isNaN(d.getTime())) return str;
    return d.toLocaleString('en-IN', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const renderCorrectionReportsSection = (alwaysVisible = false) => {
    if (!alwaysVisible && correctionReports.length === 0) return null;
    return (
      <div
        data-testid="admin-correction-reports-section"
        className="space-y-4"
      >
        <div className="p-5 sm:p-6 rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4 shadow-md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/35 shadow-lg shadow-amber-500/10 flex items-center justify-center text-amber-500 dark:text-amber-400 shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h2 className="text-lg sm:text-xl font-black text-[var(--text-primary)] tracking-tight">
                  Reports ({correctionReports.length})
                </h2>
                <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                  Anime dub, OTT link, and metadata correction reports submitted from anime pages
                </p>
              </div>
            </div>

            {(onRefreshReports || onRefreshFeedback) && (
              <button
                type="button"
                data-testid="admin-refresh-reports-btn"
                disabled={isRefreshingReports}
                onClick={() => (onRefreshReports ? onRefreshReports() : onRefreshFeedback?.())}
                className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 self-start sm:self-center cursor-pointer transition-colors disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingReports ? 'animate-spin' : ''}`} />
                <span>{isRefreshingReports ? 'Refreshing...' : 'Refresh Reports'}</span>
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="admin-reports-open-badge"
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-700 dark:text-amber-300 text-xs font-mono font-extrabold uppercase tracking-wider"
              >
                <span className="w-2 h-2 rounded-full bg-amber-400" />
                {openCorrectionReportsCount} OPEN
              </span>
              <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-sky-500/10 border border-sky-500/35 text-sky-700 dark:text-sky-300 text-xs font-mono font-extrabold uppercase tracking-wider">
                <span className="w-2 h-2 rounded-full bg-sky-400" />
                {inProgressCorrectionReportsCount} IN PROGRESS
              </span>
              <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 text-xs font-mono font-extrabold uppercase tracking-wider">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                {resolvedCorrectionReportsCount} RESOLVED
              </span>
            </div>

            {/* Filter Pills: All / Open / In Progress / Resolved (+ Dismissed if present) */}
            <div
              role="tablist"
              aria-label="Filter reports by status"
              className="flex flex-wrap items-center gap-1.5"
            >
              {(
                [
                  { id: 'all', label: 'All', count: correctionReports.length },
                  { id: 'open', label: 'Open', count: openCorrectionReportsCount },
                  { id: 'in_progress', label: 'In Progress', count: inProgressCorrectionReportsCount },
                  { id: 'resolved', label: 'Resolved', count: resolvedCorrectionReportsCount },
                  ...(dismissedCorrectionReportsCount > 0
                    ? [{ id: 'dismissed' as const, label: 'Dismissed', count: dismissedCorrectionReportsCount }]
                    : []),
                ] as const
              ).map((tab) => {
                const active = reportStatusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`admin-reports-filter-${tab.id}`}
                    onClick={() => setReportStatusFilter(tab.id)}
                    className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary,#fff)] border-[var(--accent-primary)]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-extrabold ${
                        active
                          ? 'bg-black/20 text-[var(--accent-on-primary,#fff)]'
                          : 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {reportsError && (
          <div
            role="alert"
            data-testid="admin-reports-error-banner"
            className="p-4 rounded-2xl bg-red-500/10 border border-red-500/35 text-red-700 dark:text-red-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 text-xs sm:text-sm font-semibold">
              <AlertTriangle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <div>
                <p className="font-extrabold">Could not load reports from Cloudflare D1</p>
                <p className="text-xs opacity-90 mt-0.5">{reportsError}</p>
              </div>
            </div>
            {(onRefreshReports || onRefreshFeedback) && (
              <button
                type="button"
                onClick={() => (onRefreshReports ? onRefreshReports() : onRefreshFeedback?.())}
                disabled={isRefreshingReports}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-xs font-extrabold shrink-0 cursor-pointer disabled:opacity-60"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {filteredCorrectionReports.length === 0 ? (
          reportsError ? null : (
          <div
            data-testid="admin-reports-empty-state"
            className="p-10 rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-center space-y-2.5 shadow-md"
          >
            <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
            <div className="text-base font-extrabold text-[var(--text-primary)]">
              No {reportStatusFilter === 'all' ? '' : `${reportStatusFilter.replace('_', ' ')} `}reports in this view
            </div>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
              {correctionReports.length > 0
                ? 'Switch the status filter above to inspect other reports.'
                : 'Anime dub, OTT link, and metadata correction reports submitted from anime pages will appear here.'}
            </p>
          </div>
          )
        ) : (
          <div className="space-y-3">
            {filteredCorrectionReports.map((rep) => {
              const parsed = parseCorrectionReportMetadata({
                ...rep,
                description: rep.description || rep.details || '',
              });
              const currentStatus = (String(rep.status || 'open').toLowerCase().replace(/[\s-]+/g, '_') as
                | 'open'
                | 'in_progress'
                | 'resolved'
                | 'dismissed');
              const isUpdating =
                updatingReportId !== null && String(updatingReportId) === String(rep.id);
              const issueBadges =
                Array.isArray(rep.issue_types) && rep.issue_types.length > 0
                  ? rep.issue_types
                  : [parsed.field || rep.issue_type || 'Metadata Issue'];
              const displayReportId = rep.display_id ?? rep.id;
              const detailsNote =
                parsed.cleanDescription ||
                (rep.details && !/^\[(?:META|REPORT|Category)/i.test(String(rep.details).trim())
                  ? String(rep.details).trim()
                  : '') ||
                'No additional notes provided.';

              return (
                <div
                  key={`correction-report-${rep.id}`}
                  data-testid={`admin-correction-report-${rep.id}`}
                  className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3.5 shadow-sm"
                >
                  {/* Header Row: Report #id, Anime Title, Status Badge, Timestamp */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="px-2.5 py-0.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-mono font-extrabold text-[var(--text-secondary)]">
                        #{displayReportId}
                      </span>
                      <span className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] break-words">
                        {rep.anime_title || 'Anime'}
                      </span>
                      {rep.anime_id !== undefined && rep.anime_id !== null && String(rep.anime_id) !== '0' && (
                        <span className="px-2 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-mono text-[var(--text-secondary)]">
                          Anime #{rep.anime_id}
                        </span>
                      )}
                      <span
                        data-testid={`admin-report-status-${rep.id}`}
                        className={`px-2.5 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider border ${
                          currentStatus === 'resolved'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                            : currentStatus === 'in_progress'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                              : currentStatus === 'dismissed'
                                ? 'bg-slate-500/15 text-[var(--text-secondary)] border-[var(--border-subtle)]'
                                : 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30'
                        }`}
                      >
                        {currentStatus.replace('_', ' ')}
                      </span>
                    </div>

                    <div className="inline-flex items-center gap-1.5 text-xs font-mono text-[var(--text-secondary)] shrink-0">
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      <span>{formatReportTimestamp(rep.created_at)}</span>
                    </div>
                  </div>

                  {/* Structured Metadata Pills: Issue Type(s), Season, Language, Reporter Name/Email */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {issueBadges.map((badgeLabel, badgeIdx) => (
                      <span
                        key={`issue-badge-${rep.id}-${badgeIdx}`}
                        data-testid={badgeIdx === 0 ? `admin-report-category-${rep.id}` : undefined}
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35"
                      >
                        <Tag className="w-3 h-3 shrink-0" />
                        <span>{badgeLabel}</span>
                      </span>
                    ))}
                    {parsed.season && (
                      <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-500/30">
                        Season: {parsed.season}
                      </span>
                    )}
                    {parsed.language && (
                      <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30">
                        Lang: {parsed.language}
                      </span>
                    )}
                    {rep.reporter_name && (
                      <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-semibold bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)]">
                        Reporter: {rep.reporter_name}
                      </span>
                    )}
                    {rep.reporter_email && (
                      <a
                        href={`mailto:${rep.reporter_email}`}
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-[11px] font-semibold text-cyan-700 dark:text-cyan-300 transition-colors break-all"
                      >
                        <Mail className="w-3 h-3 shrink-0" />
                        <span>{rep.reporter_email}</span>
                      </a>
                    )}
                    {parsed.sourceUrl && (
                      <a
                        href={parsed.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 text-[11px] font-semibold text-purple-700 dark:text-purple-300 transition-colors break-all"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span>Source Link</span>
                      </a>
                    )}
                  </div>

                  {/* Clean User Note Box (No Raw Bracket Prefix Clutter) */}
                  <div
                    data-testid={`admin-report-details-${rep.id}`}
                    className="p-3.5 sm:p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs sm:text-sm font-medium text-[var(--text-primary)] whitespace-pre-wrap break-words leading-relaxed"
                  >
                    {detailsNote}
                  </div>

                  {/* Actions Row: Open / In Progress / Resolved + Edit Anime + Delete */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {onUpdateReportStatus &&
                        (['open', 'in_progress', 'resolved'] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            data-testid={
                              st === 'resolved'
                                ? `admin-report-resolve-${rep.id}`
                                : `admin-report-status-btn-${rep.id}-${st}`
                            }
                            disabled={isUpdating || currentStatus === st}
                            onClick={() => onUpdateReportStatus(rep.id, st)}
                            className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border capitalize cursor-pointer transition-colors ${
                              currentStatus === st
                                ? 'bg-purple-600 text-white border-purple-500 shadow-sm'
                                : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:border-purple-500/40'
                            }`}
                          >
                            {st.replace('_', ' ')}
                          </button>
                        ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {onInspectExistingAnime && (
                        <button
                          type="button"
                          data-testid={`admin-report-edit-anime-${rep.id}`}
                          onClick={() =>
                            onInspectExistingAnime(rep.anime_id ?? 0, rep.anime_title)
                          }
                          className="min-h-[38px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                          <span>Edit Anime</span>
                        </button>
                      )}

                      {onDeleteReport && (
                        <button
                          type="button"
                          data-testid={`admin-report-delete-${rep.id}`}
                          disabled={isUpdating}
                          onClick={() => onDeleteReport(rep.id)}
                          className="min-h-[38px] px-3 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-xs font-bold text-red-600 dark:text-red-400 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                          title={`Delete Report #${displayReportId}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  if (isReportsMode) {
    return (
      <div data-testid="admin-reports-tab" className="space-y-4 text-[var(--text-primary)]">
        {renderCorrectionReportsSection(true)}
      </div>
    );
  }

  if (isFeedbackMode) {
    // Strictly exclude any legacy [REPORT: ...] entries so User Feedback only displays general feedback
    const normalizedTickets = (feedbackList || [])
      .filter((raw) => !isLegacyReportFeedbackText(raw.feedback_text || raw.message || raw.feedback))
      .map((raw) => normalizeFeedbackTicket(raw));

    const openFeedbackCount = normalizedTickets.filter((t) => t.status === 'open').length;
    const inProgressFeedbackCount = normalizedTickets.filter((t) => t.status === 'in_progress').length;
    const resolvedFeedbackCount = normalizedTickets.filter((t) => t.status === 'resolved').length;

    return (
      <div data-testid="admin-user-feedback-tab" className="space-y-4 text-[var(--text-primary)]">
        <div className="p-5 sm:p-6 rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4 shadow-md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-purple-500/15 border border-purple-500/35 shadow-lg shadow-purple-500/10 flex items-center justify-center text-purple-500 dark:text-purple-400 shrink-0">
                <MessageSquare className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h2 className="text-lg sm:text-xl font-black text-[var(--text-primary)] tracking-tight">
                  User Feedback
                </h2>
                <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                  General site feedback, bug reports, and feature requests from /feedback
                </p>
              </div>
            </div>

            {onRefreshFeedback && (
              <button
                type="button"
                data-testid="admin-refresh-feedback-btn"
                onClick={onRefreshFeedback}
                className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 self-start sm:self-center cursor-pointer transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh Tickets</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-purple-500/10 border border-purple-500/35 text-purple-700 dark:text-purple-300 text-xs font-mono font-extrabold uppercase tracking-wider">
              <span className="w-2 h-2 rounded-full bg-purple-400" />
              {normalizedTickets.length} TOTAL
            </span>
            <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-sky-500/10 border border-sky-500/35 text-sky-700 dark:text-sky-300 text-xs font-mono font-extrabold uppercase tracking-wider">
              <span className="w-2 h-2 rounded-full bg-sky-400" />
              {openFeedbackCount} OPEN
            </span>
            {inProgressFeedbackCount > 0 && (
              <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-700 dark:text-amber-300 text-xs font-mono font-extrabold uppercase tracking-wider">
                <span className="w-2 h-2 rounded-full bg-amber-400" />
                {inProgressFeedbackCount} IN PROGRESS
              </span>
            )}
            <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 text-xs font-mono font-extrabold uppercase tracking-wider">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              {resolvedFeedbackCount} RESOLVED
            </span>
          </div>
        </div>

        {feedbackError && (
          <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs font-bold text-red-600 dark:text-red-400">
            {feedbackError}
          </div>
        )}

        {normalizedTickets.length === 0 ? (
          <div className="p-10 sm:p-14 rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-center flex flex-col items-center justify-center space-y-4 shadow-md">
            <div className="w-16 h-16 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 shadow-lg shadow-emerald-500/10 flex items-center justify-center text-emerald-500 dark:text-emerald-400 mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <h3 className="text-lg sm:text-xl font-black text-[var(--text-primary)]">
                No User Feedback Tickets
              </h3>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                General feedback, bug reports, and suggestions submitted from /feedback will appear here.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {normalizedTickets.map((ticket) => {
              const currentStatus: FeedbackStatus = ticket.status;
              const isUpdating =
                updatingFeedbackId !== null && String(updatingFeedbackId) === String(ticket.id);
              // Render clean message body stripped of duplicated [Category: ... | Page: ...] tags
              const displayFeedbackBody =
                ticket.cleanMessageBody ||
                ticket.feedback_text ||
                ticket.message ||
                ticket.feedback ||
                '(No feedback message text)';

              return (
                <div
                  key={ticket.id}
                  data-testid={`feedback-ticket-${ticket.id}`}
                  className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3.5 shadow-sm"
                >
                  {/* Ticket Header: Ticket #id, Sender Name (name_or_insta), Email, Status Badge, Formatted Created At */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                      <span
                        data-testid={`feedback-ticket-id-${ticket.id}`}
                        className="px-2.5 py-0.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-mono font-extrabold text-[var(--text-secondary)]"
                      >
                        #{ticket.id}
                      </span>

                      <span
                        data-testid={`feedback-ticket-sender-${ticket.id}`}
                        className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] break-all"
                      >
                        {ticket.senderDisplayName}
                      </span>

                      {ticket.email && (
                        <a
                          href={`mailto:${ticket.email}`}
                          data-testid={`feedback-ticket-email-${ticket.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-xs font-semibold text-cyan-700 dark:text-cyan-300 transition-colors break-all"
                          title={`Email ${ticket.email}`}
                        >
                          <Mail className="w-3 h-3 shrink-0" />
                          <span>{ticket.email}</span>
                        </a>
                      )}

                      <span
                        data-testid={`feedback-ticket-status-${ticket.id}`}
                        className={`px-2.5 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider border ${
                          currentStatus === 'resolved'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                            : currentStatus === 'in_progress'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                              : 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30'
                        }`}
                      >
                        {currentStatus.replace('_', ' ')}
                      </span>
                    </div>

                    <div
                      data-testid={`feedback-ticket-timestamp-${ticket.id}`}
                      className="inline-flex items-center gap-1.5 text-xs font-mono text-[var(--text-secondary)] shrink-0"
                    >
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      <span>{ticket.formattedCreatedAt}</span>
                    </div>
                  </div>

                  {/* Smart Tag Highlights (Category / Page) */}
                  {ticket.smartTags.length > 0 && (
                    <div
                      data-testid={`feedback-ticket-tags-${ticket.id}`}
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {ticket.smartTags.map((tag, idx) => (
                        <span
                          key={`${tag.label}-${tag.value}-${idx}`}
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-bold border ${
                            tag.type === 'report'
                              ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35'
                              : tag.type === 'category'
                                ? 'bg-purple-500/15 text-purple-800 dark:text-purple-300 border-purple-500/35'
                                : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                          }`}
                        >
                          <Tag className="w-3 h-3 shrink-0" />
                          <span>
                            {tag.label}: {tag.value}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Clean Feedback Message Box (Readable in Dark Mode & Light Mode) */}
                  <div
                    data-testid={`feedback-ticket-message-${ticket.id}`}
                    className="p-3.5 sm:p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs sm:text-sm font-medium text-[var(--text-primary)] whitespace-pre-wrap break-words leading-relaxed"
                  >
                    {displayFeedbackBody}
                  </div>

                  {/* Actions Row: Open / In Progress / Resolved + Delete */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(['open', 'in_progress', 'resolved'] as FeedbackStatus[]).map((st) => (
                        <button
                          key={st}
                          type="button"
                          data-testid={`feedback-status-btn-${ticket.id}-${st}`}
                          disabled={isUpdating || currentStatus === st}
                          onClick={() => onUpdateFeedbackStatus(ticket.id, st)}
                          className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border capitalize cursor-pointer transition-colors ${
                            currentStatus === st
                              ? 'bg-purple-600 text-white border-purple-500 shadow-sm'
                              : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:border-purple-500/40'
                          }`}
                        >
                          {st.replace('_', ' ')}
                        </button>
                      ))}
                    </div>

                    {onDeleteFeedback && (
                      <button
                        type="button"
                        data-testid={`feedback-delete-btn-${ticket.id}`}
                        disabled={isUpdating}
                        onClick={() => onDeleteFeedback(ticket.id)}
                        className="min-h-[38px] px-3 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-xs font-bold text-red-600 dark:text-red-400 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        title={`Delete Ticket #${ticket.id}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="admin-community-moderation-queue"
      className="space-y-4 text-[var(--text-primary)]"
    >
      {/* Classic Top Header Card: Community Moderation Queue */}
      <div className="p-5 sm:p-6 rounded-3xl bg-[#0b101d] border border-white/10 space-y-4 shadow-xl">
        <div className="flex items-start gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/35 shadow-lg shadow-amber-500/10 flex items-center justify-center text-amber-400 shrink-0">
            <Inbox className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg sm:text-xl font-black text-white tracking-tight">
              Community Moderation Queue
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Verify regional audio tracks, platform links, and approve submissions
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span
            data-testid="pending-ingestion-count-pill"
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-400 text-xs font-mono font-extrabold uppercase tracking-wider"
          >
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            {pendingItems.length} PENDING INGESTION
          </span>

          {pendingItems.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="pending-select-all-btn"
                onClick={toggleSelectAllPending}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 cursor-pointer"
              >
                {selectedPendingIds.length === pendingItems.length
                  ? 'Deselect All'
                  : `Select All (${pendingItems.length})`}
              </button>
              <button
                type="button"
                data-testid="pending-bulk-approve-btn"
                onClick={() => void handleBulkApproveSelected()}
                disabled={selectedPendingIds.length === 0 || isBulkApproving}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-xs font-extrabold text-emerald-400 inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
              >
                {isBulkApproving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>Approve Selected ({selectedPendingIds.length})</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Empty State Card (when pendingCount === 0) */}
      {pendingItems.length === 0 ? (
        <div
          data-testid="moderation-queue-empty-card"
          className="p-10 sm:p-14 rounded-3xl bg-[#0b101d] border border-white/10 text-center flex flex-col items-center justify-center space-y-4 shadow-xl"
        >
          <div className="w-16 h-16 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 shadow-lg shadow-emerald-500/10 flex items-center justify-center text-emerald-400 mx-auto">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <div className="space-y-2 max-w-md mx-auto">
            <h3 className="text-lg sm:text-xl font-black text-white tracking-tight">
              All Clear! Moderation Queue is Empty
            </h3>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              New submissions from fans and community contributors will appear here for verification before publishing to Cloudflare.
            </p>
          </div>
        </div>
      ) : (
        /* Pending Items List (when pendingCount > 0) */
        <div className="space-y-3">
          {pendingItems.map((anime) => {
            const isSelected = selectedPendingIds.some(
              (id) => String(id) === String(anime.id)
            );
            const duplicateMatches = findPotentialCatalogDuplicates(
              { id: Number(anime.id), title: String(anime.title || ''), slug: anime.slug },
              existingCatalog
            );
            const resolvedAiringStatus =
              anime.airing_status && String(anime.airing_status).toLowerCase() !== 'pending'
                ? String(anime.airing_status)
                : anime.status && String(anime.status).toLowerCase() !== 'pending'
                  ? String(anime.status)
                  : anime.type === 'Movie'
                    ? 'Completed'
                    : 'Airing';

            const langsList = Array.isArray(anime.languages)
              ? anime.languages.filter(Boolean)
              : typeof anime.languages === 'string' && anime.languages.trim()
                ? anime.languages
                    .split(/[,|]/)
                    .map((s: string) => s.trim())
                    .filter(Boolean)
                : [];

            const rawPosterSrc = String(
              anime.posterUrl || anime.cover_image || anime.poster || anime.image || ''
            ).trim();
            const hasValidPoster =
              isValidPosterUrl(rawPosterSrc) && !failedPendingPosterIds[String(anime.id)];
            const titleInitials = getPosterInitials(anime.title);

            return (
              <div
                key={anime.id}
                data-testid={`pending-anime-row-${anime.id}`}
                className={`p-4 sm:p-5 rounded-2xl bg-[#0b101d] border transition-colors space-y-3 shadow-md ${
                  isSelected
                    ? 'border-emerald-500/50 bg-emerald-500/5'
                    : 'border-white/10 hover:border-amber-500/30'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelectPending(anime.id)}
                      aria-label={`Select ${anime.title}`}
                      className="mt-2 w-4 h-4 rounded accent-emerald-500 cursor-pointer shrink-0"
                    />
                    {hasValidPoster ? (
                      <img
                        src={rawPosterSrc}
                        alt={anime.title}
                        loading="lazy"
                        onError={() =>
                          setFailedPendingPosterIds((prev) => ({ ...prev, [String(anime.id)]: true }))
                        }
                        className="w-16 h-24 rounded-xl object-cover border border-white/10 shrink-0"
                      />
                    ) : (
                      <div
                        data-testid={`pending-anime-placeholder-${anime.id}`}
                        aria-label={`No poster submitted for ${anime.title}`}
                        className="w-16 h-24 rounded-xl bg-gradient-to-br from-slate-800 via-slate-900 to-[#090d16] border border-white/10 flex flex-col items-center justify-center gap-1 shrink-0 select-none"
                      >
                        <Film className="w-4 h-4 text-slate-500" />
                        <span className="text-sm font-black tracking-tight text-slate-200">
                          {titleInitials}
                        </span>
                        <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                          No Poster
                        </span>
                      </div>
                    )}
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm sm:text-base font-extrabold text-white truncate">
                          {anime.title}
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase bg-amber-500/15 text-amber-400 border border-amber-500/30">
                          Pending Ingestion
                        </span>
                        {duplicateMatches.length > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase bg-amber-500/15 text-amber-400 border border-amber-500/30">
                            <AlertTriangle className="w-3 h-3" />
                            Possible Duplicate
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                        <span>
                          {anime.type || 'Type TBA'} · {anime.year || 'Year TBA'} · Status:{' '}
                          <span className="text-slate-200 font-bold">{resolvedAiringStatus}</span>
                        </span>
                        <span className="inline-flex flex-wrap items-center gap-1">
                          {splitPlatformTags(anime.platform, anime.streaming_partners).length > 0 ? (
                            splitPlatformTags(anime.platform, anime.streaming_partners).map((tag) => (
                              <span
                                key={tag}
                                className="px-1.5 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-500/30 text-[10px] font-bold text-cyan-300"
                              >
                                {tag}
                              </span>
                            ))
                          ) : (
                            <span className="text-cyan-400 font-bold">Unverified</span>
                          )}
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-400 line-clamp-1">
                        {anime.synopsis && String(anime.synopsis).trim()
                          ? String(anime.synopsis).trim()
                          : 'No synopsis provided yet — click Edit to fill in poster, synopsis & OTT details.'}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {langsList.length > 0 ? (
                          langsList.map((lang: string, idx: number) => (
                            <span
                              key={`${lang}-${idx}`}
                              className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[10px] font-bold text-slate-200"
                            >
                              {lang}
                            </span>
                          ))
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-[10px] font-bold text-rose-400">
                            Unverified Dubs
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid={`pending-approve-btn-${anime.id}`}
                      onClick={() => onApproveAnime(anime.id, resolvedAiringStatus)}
                      className="min-h-[40px] px-4 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-extrabold text-emerald-400 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditPendingAnime(anime)}
                      className="min-h-[40px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-extrabold text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-purple-400" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRejectTarget(anime);
                        setSelectedPreset(
                          duplicateMatches.length > 0
                            ? 'Duplicate Entry'
                            : REJECTION_REASON_PRESETS[0]
                        );
                        setModeratorNote('');
                      }}
                      className="min-h-[40px] px-3.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-xs font-extrabold text-red-400 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>

                {duplicateMatches.length > 0 && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div className="text-amber-400 font-semibold">
                      Possible duplicate of existing catalog{' '}
                      {duplicateMatches.map((m) => `"${m.title}" (#${m.id})`).join(', ')}.
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {duplicateMatches.slice(0, 2).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            if (onInspectExistingAnime) {
                              onInspectExistingAnime(m.id);
                            } else {
                              window.location.href = `/anime/${m.slug || m.id}`;
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-lg bg-[#090d16] border border-amber-500/40 text-amber-400 font-bold hover:bg-amber-500/15 cursor-pointer"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Inspect #{m.id}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Community Chat Message Reports Queue */}
      {chatReports.length > 0 && (
        <div
          data-testid="admin-chat-reports-section"
          className="p-5 sm:p-6 rounded-3xl bg-[#0b101d] border border-red-500/25 space-y-3 shadow-xl"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-black text-white flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-red-400" />
                Community Chat Message Reports ({chatReports.length})
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Flagged room messages awaiting moderator dismissal or soft-delete.
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            {chatReports.map((rep) => (
              <div
                key={rep.id}
                data-testid={`admin-chat-report-${rep.id}`}
                className="p-3.5 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="px-2 py-0.5 rounded-md bg-red-500/20 text-red-300 font-extrabold uppercase">
                      {rep.reason}
                    </span>
                    <span className="text-slate-400 font-bold">
                      Room #{rep.roomId || 'general'} • Msg #{rep.messageId}
                    </span>
                    <span className="text-slate-500">
                      Author: @{rep.reportedHandle || rep.reportedUserId || 'member'}
                    </span>
                  </div>
                  <p className="text-xs text-white font-medium break-words">
                    “{rep.messageContent || '(Message content unavailable)'}”
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={resolvingReportId === String(rep.id)}
                    onClick={() => handleResolveChatReport(String(rep.id), 'DISMISS')}
                    data-testid={`admin-chat-report-dismiss-${rep.id}`}
                    className="min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-300 cursor-pointer"
                  >
                    Dismiss
                  </button>
                  <button
                    type="button"
                    disabled={resolvingReportId === String(rep.id)}
                    onClick={() => handleResolveChatReport(String(rep.id), 'DELETE_MESSAGE')}
                    data-testid={`admin-chat-report-delete-${rep.id}`}
                    className="min-h-[38px] px-3 rounded-xl bg-red-600/90 hover:bg-red-500 text-xs font-extrabold text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Message</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Rejection Reason Presets & Moderator Note Modal */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0b101d] border border-white/10 rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-white">
                  Reject Pending Submission
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Rejecting <span className="font-bold text-white">{rejectTarget.title}</span> will archive it to the Recycle Bin and record your reason in Activity Logs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="p-2 min-h-[40px] min-w-[40px] rounded-xl bg-white/5 text-slate-400 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400 block">
                Quick Rejection Reason Preset
              </label>
              <div className="flex flex-wrap gap-2">
                {REJECTION_REASON_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setSelectedPreset(preset)}
                    className={`px-3 py-2 min-h-[38px] rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                      selectedPreset === preset
                        ? 'bg-red-500/20 text-red-400 border-red-500/50'
                        : 'bg-white/5 text-slate-400 border-white/10 hover:text-white'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400 block">
                Moderator Note (Optional — saved to Activity Logs)
              </label>
              <textarea
                rows={3}
                value={moderatorNote}
                onChange={(e) => setModeratorNote(e.target.value)}
                placeholder="Add context for audit history (e.g., already listed under ID #42, no official Crunchyroll India source)..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs text-white focus:outline-none focus:border-purple-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="min-h-[44px] px-4 rounded-xl bg-white/5 border border-white/10 text-xs font-bold text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRejectPending}
                className="min-h-[44px] px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-extrabold cursor-pointer"
              >
                Confirm Reject &amp; Archive
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
