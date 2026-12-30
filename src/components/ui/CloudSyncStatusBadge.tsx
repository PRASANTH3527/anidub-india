import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, RefreshCw, Cloud } from 'lucide-react';
import {
  formatCloudSyncBadgeLabel,
  getCloudSyncStatus,
  subscribeCloudSyncStatus,
  type CloudSyncStatus,
} from '../../utils/watchProgressSync';

export interface CloudSyncStatusBadgeProps {
  onSyncNow: () => void | Promise<void>;
  className?: string;
}

/**
 * Compact live Cloud Sync status badge + manual "Sync Now" button for signed-in users.
 * Displays:
 * - "Cloud Synced · <N> anime" on success
 * - "Sync Failed (HTTP <code>: <short error>)" on failure
 * - "Syncing…" while active
 */
export const CloudSyncStatusBadge: React.FC<CloudSyncStatusBadgeProps> = ({
  onSyncNow,
  className = '',
}) => {
  const [status, setStatus] = useState<CloudSyncStatus>(() => getCloudSyncStatus());

  useEffect(() => {
    setStatus(getCloudSyncStatus());
    return subscribeCloudSyncStatus(setStatus);
  }, []);

  const isSyncing = status.state === 'syncing';
  const label = formatCloudSyncBadgeLabel(status);

  const badgeToneClass =
    status.state === 'synced'
      ? 'bg-emerald-500/10 text-[#34D399] border-emerald-500/30'
      : status.state === 'error'
        ? 'bg-rose-500/10 text-[#F87171] border-rose-500/35'
        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]';

  return (
    <div
      data-testid="cloud-sync-status-container"
      className={`inline-flex flex-wrap items-center gap-2 ${className}`}
    >
      <span
        role="status"
        aria-live="polite"
        data-testid="cloud-sync-status-badge"
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] border text-[12px] font-semibold max-w-full ${badgeToneClass}`}
      >
        {status.state === 'synced' ? (
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        ) : status.state === 'error' ? (
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        ) : status.state === 'syncing' ? (
          <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" />
        ) : (
          <Cloud className="w-3.5 h-3.5 shrink-0" />
        )}
        <span className="truncate">{label}</span>
      </span>

      <button
        type="button"
        disabled={isSyncing}
        onClick={() => void onSyncNow()}
        data-testid="cloud-sync-now-btn"
        aria-label="Sync watch progress now"
        className="min-h-[36px] px-3 rounded-[8px] bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] disabled:opacity-60 text-[var(--text-primary)] border border-[var(--border-subtle)] text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
      >
        <RefreshCw className={`w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
        <span>{isSyncing ? 'Syncing…' : 'Sync Now'}</span>
      </button>
    </div>
  );
};
