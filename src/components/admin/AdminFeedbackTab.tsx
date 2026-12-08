import React, { useState, useMemo } from 'react';
import {
  MessageSquare,
  CheckCircle2,
  Clock,
  AlertCircle,
  Search,
  RefreshCw,
  Loader2,
  RotateCcw,
  Trash2,
  Mail,
  Tag,
} from 'lucide-react';
import type { AdminFeedbackItem, FeedbackStatus } from './types';
import {
  isLegacyReportFeedbackText,
  normalizeFeedbackTicket,
} from '../../utils/feedbackTicketUtils';

export interface AdminFeedbackTabProps {
  feedbackList: AdminFeedbackItem[];
  onUpdateFeedbackStatus: (id: number | string, nextStatus: FeedbackStatus) => Promise<void> | void;
  onDeleteFeedback?: (id: number | string) => void;
  onRefreshFeedback?: () => void;
  updatingFeedbackId?: number | string | null;
  feedbackError?: string | null;
}

export const AdminFeedbackTab: React.FC<AdminFeedbackTabProps> = ({
  feedbackList,
  onUpdateFeedbackStatus,
  onDeleteFeedback,
  onRefreshFeedback,
  updatingFeedbackId = null,
  feedbackError = null,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | FeedbackStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const normalizedList = useMemo(() => {
    return (feedbackList || [])
      .filter((item) => !isLegacyReportFeedbackText(item.feedback_text || item.message || item.feedback))
      .map((item) => normalizeFeedbackTicket(item));
  }, [feedbackList]);

  const counts = useMemo(() => {
    const res = { all: normalizedList.length, open: 0, in_progress: 0, resolved: 0 };
    for (const item of normalizedList) {
      if (item.status === 'resolved') res.resolved++;
      else if (item.status === 'in_progress') res.in_progress++;
      else res.open++;
    }
    return res;
  }, [normalizedList]);

  const filteredList = useMemo(() => {
    return normalizedList.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${item.name_or_insta || ''} ${item.senderDisplayName || ''} ${item.email || ''} ${item.feedback_text || ''} ${item.message || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [normalizedList, statusFilter, searchQuery]);

  const getStatusBadge = (status?: FeedbackStatus) => {
    if (status === 'resolved') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-bold uppercase">
          <CheckCircle2 className="w-3.5 h-3.5" />
          RESOLVED
        </span>
      );
    }
    if (status === 'in_progress') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-xs font-bold uppercase">
          <Clock className="w-3.5 h-3.5" />
          IN PROGRESS
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-sky-500/15 border border-sky-500/30 text-sky-600 dark:text-sky-400 text-xs font-bold uppercase">
        <MessageSquare className="w-3.5 h-3.5" />
        OPEN
      </span>
    );
  };

  return (
    <div data-testid="admin-feedback-tab" className="space-y-5 text-[var(--text-primary)]">
      {/* Header & Status Filter Bar */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-[var(--text-primary)] flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-[var(--accent-primary)]" />
              User Feedback &amp; Ticket Workflow
            </h2>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
              Track community tickets through Open &rarr; In Progress &rarr; Resolved without losing ticket history.
            </p>
          </div>
          {onRefreshFeedback && (
            <button
              type="button"
              onClick={onRefreshFeedback}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-xs font-bold flex items-center gap-1.5 self-start sm:self-center cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Tickets
            </button>
          )}
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${counts.all})` },
                { id: 'open', label: `Open (${counts.open})` },
                { id: 'in_progress', label: `In Progress (${counts.in_progress})` },
                { id: 'resolved', label: `Resolved (${counts.resolved})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary,#fff)] border-[var(--accent-primary)]'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, email, or message..."
              className="w-full min-h-[44px] pl-9 pr-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)]/60 focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>
        </div>
      </div>

      {/* Error Banner if API Status Update Failed */}
      {feedbackError && (
        <div
          data-testid="feedback-error-banner"
          className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs sm:text-sm font-semibold flex items-center gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{feedbackError}</span>
        </div>
      )}

      {/* Tickets List */}
      {filteredList.length === 0 ? (
        <div className="text-center py-14 bg-[var(--bg-surface)] rounded-2xl border border-[var(--border-subtle)] px-4">
          <MessageSquare className="w-10 h-10 text-[var(--text-secondary)] opacity-50 mx-auto mb-3" />
          <p className="text-base font-bold text-[var(--text-primary)]">
            {normalizedList.length === 0
              ? 'No user feedback tickets yet'
              : 'No tickets match your current filter'}
          </p>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-1">
            General site feedback and suggestions submitted from /feedback appear here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredList.map((fb) => {
            const isUpdating = updatingFeedbackId !== null && String(updatingFeedbackId) === String(fb.id);
            const authorLabel = fb.senderDisplayName || 'Anonymous User';
            const messageText = fb.cleanMessageBody || fb.feedback_text || fb.message || '(No feedback message text)';
            const timestampLabel = fb.formattedCreatedAt;

            return (
              <div
                key={fb.id}
                data-testid={`feedback-ticket-${fb.id}`}
                className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col justify-between gap-4 shadow-sm"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 flex items-center justify-center font-extrabold text-[var(--accent-primary)] text-sm shrink-0">
                        {authorLabel[0]?.toUpperCase() || 'U'}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-mono font-bold text-[var(--text-secondary)]">
                            #{fb.id}
                          </span>
                          <h4 className="font-bold text-[var(--text-primary)] text-sm truncate">
                            {authorLabel}
                          </h4>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)] mt-0.5">
                          {fb.email && (
                            <a
                              href={`mailto:${fb.email}`}
                              className="inline-flex items-center gap-1 text-cyan-600 dark:text-cyan-400 hover:underline font-medium"
                            >
                              <Mail className="w-3 h-3 shrink-0" />
                              <span>{fb.email}</span>
                            </a>
                          )}
                          <span>{timestampLabel}</span>
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0">{getStatusBadge(fb.status)}</div>
                  </div>

                  {fb.smartTags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {fb.smartTags.map((tag, idx) => (
                        <span
                          key={`${tag.label}-${tag.value}-${idx}`}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-bold text-[var(--text-secondary)]"
                        >
                          <Tag className="w-3 h-3 shrink-0" />
                          <span>
                            {tag.label}: {tag.value}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="text-sm text-[var(--text-primary)] leading-relaxed bg-[var(--bg-elevated)] p-3.5 rounded-xl border border-[var(--border-subtle)] whitespace-pre-wrap break-words">
                    {messageText}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)]">
                  <span className="text-xs font-mono text-[var(--text-secondary)]">
                    Ticket #{fb.id}
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    {fb.status !== 'open' && (
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => void onUpdateFeedbackStatus(fb.id, 'open')}
                        className="min-h-[44px] px-3 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reopen
                      </button>
                    )}

                    {fb.status !== 'in_progress' && (
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => void onUpdateFeedbackStatus(fb.id, 'in_progress')}
                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                      >
                        {isUpdating ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Clock className="w-3.5 h-3.5" />
                        )}
                        In Progress
                      </button>
                    )}

                    {fb.status !== 'resolved' && (
                      <button
                        type="button"
                        disabled={isUpdating}
                        data-testid={`resolve-feedback-btn-${fb.id}`}
                        onClick={() => void onUpdateFeedbackStatus(fb.id, 'resolved')}
                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                      >
                        {isUpdating ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        Resolve
                      </button>
                    )}

                    {onDeleteFeedback && (
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => onDeleteFeedback(fb.id)}
                        className="min-h-[44px] px-3 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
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
