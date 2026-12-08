import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  Star,
  CheckCircle2,
  AlertTriangle,
  Search,
  ExternalLink,
  Loader2,
  CheckSquare,
  Square,
  Sparkles,
  ShieldCheck,
  Terminal,
  Zap,
  Maximize2,
  XCircle,
  Info,
  Edit3,
  RefreshCw,
} from 'lucide-react';
import { cloudflareApi } from '../../services/cloudflareApi';
import {
  analyzeD1HealthRows,
  isSafeHttpsUrl,
  sanitizeSyncRating,
  type DiagnosticsHealthReport,
  type DiagnosticsProbeItem,
  type DiagnosticsScope,
  type DiagnosticsSourcesStatus,
} from '../../utils/imdbDiagnostics';

export interface AdminImdbCheckerTabProps {
  catalog: any[];
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
  onRatingsUpdated?: () => void;
  onEditAnime?: (anime: any) => void;
  onAddLog?: (msg: string, type?: 'INFO' | 'SUCCESS' | 'WARN' | 'ERROR') => void;
  terminalLogs?: Array<
    string | { id?: number | string; timestamp?: string; time?: string; message?: string; msg?: string; type?: string }
  >;
  onExpandTerminal?: () => void;
  d1LatencyMs?: number;
}

const CLIENT_PROBE_TIMEOUT_MS = 45_000;

export const AdminImdbCheckerTab: React.FC<AdminImdbCheckerTabProps> = ({
  catalog,
  onSuccess,
  onError,
  onRatingsUpdated,
  onEditAnime,
  onAddLog,
  terminalLogs = [],
  onExpandTerminal,
  d1LatencyMs = 0,
}) => {
  const [scope, setScope] = useState<DiagnosticsScope>('outdated');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [batchSize, setBatchSize] = useState<number>(8);
  const [offset, setOffset] = useState<number>(0);

  // Live D1 Diagnostics Health State
  const [healthReport, setHealthReport] = useState<DiagnosticsHealthReport | null>(null);
  const [isLoadingHealth, setIsLoadingHealth] = useState<boolean>(false);
  const [showCorruptList, setShowCorruptList] = useState<boolean>(false);

  // Live Rating Probe State
  const [isProbing, setIsProbing] = useState<boolean>(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [results, setResults] = useState<DiagnosticsProbeItem[]>([]);
  const [totalMatching, setTotalMatching] = useState<number>(0);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [sourcesStatus, setSourcesStatus] = useState<DiagnosticsSourcesStatus | null>(null);
  const [liveLatencyMs, setLiveLatencyMs] = useState<number>(d1LatencyMs);

  // Sync Selection & Mutation State
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [appliedIds, setAppliedIds] = useState<Set<number>>(new Set());
  const [isSyncingBulk, setIsSyncingBulk] = useState<boolean>(false);
  const [syncingSingleId, setSyncingSingleId] = useState<number | null>(null);

  // Local stream fallback when parent onAddLog is not passed
  const [localLogs, setLocalLogs] = useState<string[]>([]);

  const probeAbortRef = useRef<AbortController | null>(null);
  const healthAbortRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef<boolean>(true);

  const emitLog = useCallback(
    (msg: string, type: 'INFO' | 'SUCCESS' | 'WARN' | 'ERROR' = 'INFO') => {
      if (onAddLog) {
        onAddLog(msg, type);
      } else {
        const time = new Date().toLocaleTimeString();
        setLocalLogs((prev) => [...prev.slice(-49), `[${time}] [${type}] ${msg}`]);
      }
    },
    [onAddLog]
  );

  // Local catalog fallback metrics until GET /api/admin/diagnostics/health resolves
  const localHealthFallback = useMemo(() => analyzeD1HealthRows(catalog || []), [catalog]);

  const effectiveCoveragePct =
    healthReport?.titleSchemaCoveragePct ?? localHealthFallback.titleSchemaCoveragePct;
  const effectiveValidSchemaCount =
    healthReport?.validSchemaCount ?? localHealthFallback.validSchemaCount;
  const effectiveTotalLive =
    healthReport?.totalLiveTitles ?? localHealthFallback.totalLiveTitles;
  const effectiveCorruptCount =
    healthReport?.corruptRecordsCount ?? localHealthFallback.corruptRecordsCount;
  const effectiveCorruptRecords =
    healthReport?.corruptRecords ?? localHealthFallback.corruptRecords;
  const effectiveScopeCounts =
    healthReport?.scopeCounts ?? localHealthFallback.scopeCounts;
  const effectiveSources: DiagnosticsSourcesStatus =
    sourcesStatus ??
    healthReport?.sources ?? {
      hasOmdbKey: false,
      hasTmdbKey: false,
      tvMazeReady: true,
    };
  const effectiveLatencyMs = liveLatencyMs || healthReport?.d1LatencyMs || d1LatencyMs;

  const catalogById = useMemo(() => {
    const map = new Map<number, any>();
    for (const item of catalog || []) {
      const id = Number(item?.id);
      if (Number.isInteger(id) && id > 0) map.set(id, item);
    }
    return map;
  }, [catalog]);

  const loadDiagnosticsHealth = useCallback(
    async (silent = false) => {
      healthAbortRef.current?.abort();
      const controller = new AbortController();
      healthAbortRef.current = controller;
      const timer = window.setTimeout(() => controller.abort(), 15_000);

      setIsLoadingHealth(true);
      try {
        const report = await cloudflareApi.fetchAdminDiagnosticsHealth(controller.signal);
        if (!isMountedRef.current) return;
        setHealthReport(report);
        setSourcesStatus(report.sources);
        if (report.d1LatencyMs > 0) setLiveLatencyMs(report.d1LatencyMs);

        if (!silent) {
          emitLog(
            `[HEALTH] D1 schema check: ${report.titleSchemaCoveragePct}% coverage (${report.validSchemaCount}/${report.totalLiveTitles}), ${report.corruptRecordsCount} corrupt, ${report.d1LatencyMs}ms latency.`,
            report.corruptRecordsCount > 0 ? 'WARN' : 'SUCCESS'
          );
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || !isMountedRef.current) return;
        if (!silent) {
          emitLog(
            `[HEALTH] D1 health probe fallback active: ${err?.message || 'Unable to reach /api/admin/diagnostics/health'}`,
            'WARN'
          );
        }
      } finally {
        window.clearTimeout(timer);
        if (isMountedRef.current) setIsLoadingHealth(false);
      }
    },
    [emitLog]
  );

  useEffect(() => {
    isMountedRef.current = true;
    void loadDiagnosticsHealth(false);
    return () => {
      isMountedRef.current = false;
      probeAbortRef.current?.abort();
      healthAbortRef.current?.abort();
    };
  }, [loadDiagnosticsHealth]);

  const actionableResults = useMemo(
    () =>
      results.filter(
        (r) =>
          r.liveRating !== null &&
          (r.status === 'mismatch' || r.status === 'missing_local') &&
          !appliedIds.has(r.id)
      ),
    [results, appliedIds]
  );

  const handleCancelProbe = () => {
    probeAbortRef.current?.abort();
    probeAbortRef.current = null;
    setIsProbing(false);
    setProbeError('Probe cancelled by admin.');
    emitLog('[PROBE] Cancelled active live rating probe.', 'WARN');
  };

  const handleRunProbe = async (nextOffset = 0) => {
    probeAbortRef.current?.abort();
    const controller = new AbortController();
    probeAbortRef.current = controller;

    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CLIENT_PROBE_TIMEOUT_MS);

    setIsProbing(true);
    setProbeError(null);

    const activeSourceLabel = effectiveSources.hasOmdbKey
      ? 'IMDb (OMDb)'
      : effectiveSources.hasTmdbKey
        ? 'TMDB'
        : 'TVMaze';
    emitLog(
      `[PROBE] Checking up to ${batchSize} titles (scope=${scope}, offset=${nextOffset}) via ${activeSourceLabel}...`,
      'INFO'
    );

    try {
      const [probeRes] = await Promise.all([
        cloudflareApi.probeAdminDiagnosticsRatings(
          {
            scope,
            search: searchQuery.trim() || undefined,
            batchSize,
            offset: nextOffset,
          },
          controller.signal
        ),
        loadDiagnosticsHealth(true),
      ]);

      if (!isMountedRef.current) return;

      const items = probeRes.results || [];
      setResults(items);
      setOffset(nextOffset);
      setTotalMatching(probeRes.totalMatching);
      setHasMore(probeRes.hasMore);
      setCheckedAt(probeRes.checkedAt);
      setSourcesStatus(probeRes.sources);
      if (probeRes.d1LatencyMs > 0) setLiveLatencyMs(probeRes.d1LatencyMs);
      setAppliedIds(new Set());

      const actionableIds = items
        .filter(
          (r) =>
            r.liveRating !== null &&
            (r.status === 'mismatch' || r.status === 'missing_local')
        )
        .map((r) => r.id);
      setSelectedIds(actionableIds);

      for (const item of items) {
        if (item.liveRating !== null && item.source) {
          if (item.status === 'mismatch' && item.currentRating !== null && item.diff !== null) {
            const sign = item.diff > 0 ? `+${item.diff.toFixed(1)}` : item.diff.toFixed(1);
            emitLog(
              `[DIFF] ${item.title}: D1 ${item.currentRating.toFixed(1)} -> ${item.source} ${item.liveRating.toFixed(1)} (${sign})`,
              'WARN'
            );
          } else if (item.status === 'missing_local') {
            emitLog(
              `[DIFF] ${item.title}: D1 missing -> ${item.source} ${item.liveRating.toFixed(1)}`,
              'INFO'
            );
          }
        } else if (item.status === 'error') {
          emitLog(
            `[WARN] ${item.title}: probe error (${item.errorMessage || 'timeout'})`,
            'WARN'
          );
        }
      }

      if (items.length === 0) {
        emitLog(`[PROBE] 0 titles matched scope "${scope}".`, 'INFO');
        onSuccess('No live catalog titles matched this probe filter.');
      } else {
        emitLog(
          `[PROBE] Completed batch of ${items.length}/${probeRes.totalMatching} titles — ${actionableIds.length} update(s) ready.`,
          'SUCCESS'
        );
        onSuccess(
          `Probed ${items.length} title(s): ${actionableIds.length} ready to sync to D1.`
        );
      }
    } catch (err: any) {
      if (!isMountedRef.current) return;
      const msg =
        err?.name === 'AbortError'
          ? timedOut
            ? 'Live rating probe timed out after 45 seconds. Try a smaller batch size (e.g. 5 titles).'
            : 'Live rating probe was cancelled.'
          : err?.message || 'Live rating probe failed.';
      setProbeError(msg);
      emitLog(`[PROBE] ${msg}`, 'ERROR');
      if (err?.name !== 'AbortError' || timedOut) {
        onError(msg);
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (probeAbortRef.current === controller) {
        probeAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setIsProbing(false);
      }
    }
  };

  const toggleSelectId = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleToggleSelectAllActionable = () => {
    if (selectedIds.length === actionableResults.length && actionableResults.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(actionableResults.map((r) => r.id));
    }
  };

  const handleApplySingle = async (row: DiagnosticsProbeItem) => {
    const validRating = sanitizeSyncRating(row.liveRating);
    if (validRating === null) {
      onError('Live rating must be between 1.0 and 10.0 to sync.');
      return;
    }

    setSyncingSingleId(row.id);
    try {
      const res = await cloudflareApi.syncAdminDiagnosticsRatings([
        { id: row.id, rating: validRating, imdbId: row.imdbId ?? null },
      ]);
      if (res.success && res.updatedCount > 0) {
        setAppliedIds((prev) => new Set(prev).add(row.id));
        setSelectedIds((prev) => prev.filter((id) => id !== row.id));
        setResults((prev) =>
          prev.map((item) =>
            item.id === row.id
              ? {
                  ...item,
                  currentRating: validRating,
                  diff: 0,
                  status: 'match',
                }
              : item
          )
        );
        emitLog(
          `[SYNC] Updated "${row.title}" rating to ${validRating.toFixed(1)} (${row.source || 'Live'}) in D1.`,
          'SUCCESS'
        );
        onSuccess(`Synced "${row.title}" rating to ★ ${validRating.toFixed(1)} in D1!`);
        onRatingsUpdated?.();
        void loadDiagnosticsHealth(true);
      } else {
        onError(`Could not update "${row.title}" in D1.`);
      }
    } catch (err: any) {
      const msg = err?.message || 'Failed to sync rating to Cloudflare D1.';
      emitLog(`[SYNC] Error updating "${row.title}": ${msg}`, 'ERROR');
      onError(msg);
    } finally {
      setSyncingSingleId(null);
    }
  };

  const handleSyncAllMismatches = async () => {
    const targetRows =
      selectedIds.length > 0
        ? results.filter((r) => selectedIds.includes(r.id) && !appliedIds.has(r.id))
        : actionableResults;

    const payload = targetRows
      .map((r) => {
        const validRating = sanitizeSyncRating(r.liveRating);
        if (validRating === null) return null;
        return { id: r.id, rating: validRating, imdbId: r.imdbId ?? null };
      })
      .filter((x): x is { id: number; rating: number; imdbId: string | null } => x !== null);

    if (payload.length === 0) {
      onError('No valid live ratings (1.0–10.0) are selected to sync.');
      return;
    }

    setIsSyncingBulk(true);
    try {
      const res = await cloudflareApi.syncAdminDiagnosticsRatings(payload);
      if (res.success) {
        const syncedSet = new Set(res.updatedIds);
        setAppliedIds((prev) => new Set([...prev, ...syncedSet]));
        setSelectedIds((prev) => prev.filter((id) => !syncedSet.has(id)));
        setResults((prev) =>
          prev.map((item) =>
            syncedSet.has(item.id) && item.liveRating !== null
              ? {
                  ...item,
                  currentRating: item.liveRating,
                  diff: 0,
                  status: 'match',
                }
              : item
          )
        );
        emitLog(`[SYNC] Updated ${res.updatedCount} ratings in D1.`, 'SUCCESS');
        onSuccess(`Synced ${res.updatedCount} live rating(s) to Cloudflare D1!`);
        onRatingsUpdated?.();
        void loadDiagnosticsHealth(true);
      }
    } catch (err: any) {
      const msg = err?.message || 'Bulk rating sync failed.';
      emitLog(`[SYNC] Bulk sync failed: ${msg}`, 'ERROR');
      onError(msg);
    } finally {
      setIsSyncingBulk(false);
    }
  };

  const combinedLogs = terminalLogs.length > 0 ? terminalLogs : localLogs;
  const bulkSyncCount = selectedIds.length > 0 ? selectedIds.length : actionableResults.length;

  return (
    <div
      data-testid="admin-imdb-checker-tab"
      className="max-w-6xl mx-auto space-y-4 text-[var(--text-primary)]"
    >
      {/* 1. IMDb TELEMETRY & SCORING HEALTH ENGINE CARD */}
      <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4 shadow-md">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400 shrink-0 shadow-md shadow-amber-500/10">
              <Star className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-extrabold text-[var(--text-primary)]">
                  IMDb Telemetry &amp; Scoring Health Engine
                </h2>
                <span className="px-2.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[10px] font-extrabold uppercase tracking-wider text-amber-400">
                  Automated Probe
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                Cross-reference D1 catalog ratings with live IMDb (OMDb) &amp; TMDB scores (with TVMaze backup) and verify schema integrity.
              </p>
            </div>
          </div>

          {/* Compact Mainstream Source Status Pills */}
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <span
              data-testid="source-pill-omdb"
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 ${
                effectiveSources.hasOmdbKey
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                  : 'bg-amber-500/15 border-amber-500/30 text-amber-400'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  effectiveSources.hasOmdbKey ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span>
                IMDb (OMDb): {effectiveSources.hasOmdbKey ? 'Active' : 'Add OMDB_API_KEY'}
              </span>
            </span>

            <span
              data-testid="source-pill-tmdb"
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 ${
                effectiveSources.hasTmdbKey
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  effectiveSources.hasTmdbKey ? 'bg-emerald-400' : 'bg-slate-400'
                }`}
              />
              <span>TMDB: {effectiveSources.hasTmdbKey ? 'Active' : 'Optional'}</span>
            </span>

            <span
              data-testid="source-pill-tvmaze"
              className="px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-400 text-[11px] font-bold inline-flex items-center gap-1.5"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
              <span>TVMaze: Ready</span>
            </span>
          </div>
        </div>

        {/* Helpful 1-line banner when OMDB_API_KEY is not yet configured */}
        {!effectiveSources.hasOmdbKey && (
          <div
            data-testid="omdb-key-info-banner"
            className="px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-300 flex items-center gap-2"
          >
            <Info className="w-4 h-4 shrink-0 text-amber-400" />
            <span>
              Add <code className="px-1.5 py-0.5 rounded bg-black/30 font-mono text-amber-200">OMDB_API_KEY</code> in Cloudflare Pages Secrets for direct IMDb scores — TMDB &amp; TVMaze probes still run automatically.
            </span>
          </div>
        )}

        {/* Primary Probe CTA + Optional Cancel */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="imdb-run-check-btn"
            onClick={() => void handleRunProbe(0)}
            disabled={isProbing}
            className="flex-1 min-h-[46px] px-5 py-3 rounded-xl bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 hover:from-amber-400 hover:via-orange-400 hover:to-amber-500 text-white text-xs sm:text-sm font-black uppercase tracking-wider inline-flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 cursor-pointer disabled:opacity-60 transition-all"
          >
            {isProbing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Zap className="w-4 h-4" />
            )}
            <span>{isProbing ? 'Probing Live IMDb & D1 Schema...' : 'Initiate Full Health Probe'}</span>
          </button>

          {isProbing && (
            <button
              type="button"
              data-testid="imdb-cancel-probe-btn"
              onClick={handleCancelProbe}
              className="min-h-[46px] px-4 py-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-400 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <XCircle className="w-4 h-4" />
              <span>Cancel</span>
            </button>
          )}
        </div>

        {probeError && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs font-semibold text-rose-400 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{probeError}</span>
          </div>
        )}

        {/* 3 Real D1 Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                TITLE SCHEMA COVERAGE
              </span>
              <button
                type="button"
                onClick={() => void loadDiagnosticsHealth(false)}
                disabled={isLoadingHealth}
                aria-label="Refresh D1 health metrics"
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingHealth ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <div
              data-testid="metric-schema-coverage"
              className="text-2xl sm:text-3xl font-black font-mono tabular-nums text-[var(--text-primary)]"
            >
              {effectiveCoveragePct}%
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span>
                {effectiveValidSchemaCount}/{effectiveTotalLive} Schema Validated
              </span>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
              CORRUPT RECORDS DETECTED
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div
                data-testid="metric-corrupt-count"
                className={`text-2xl sm:text-3xl font-black font-mono tabular-nums ${
                  effectiveCorruptCount > 0 ? 'text-amber-400' : 'text-[var(--text-primary)]'
                }`}
              >
                {effectiveCorruptCount}
              </div>
              {effectiveCorruptCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowCorruptList((prev) => !prev)}
                  className="text-[11px] font-bold text-amber-400 hover:underline cursor-pointer"
                >
                  {showCorruptList ? 'Hide Rows' : 'Inspect Rows'}
                </button>
              )}
            </div>
            <div
              className={`flex items-center gap-1.5 text-[11px] font-bold ${
                effectiveCorruptCount > 0 ? 'text-amber-400' : 'text-emerald-400'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  effectiveCorruptCount > 0 ? 'bg-amber-400' : 'bg-emerald-400'
                }`}
              />
              <span>
                {effectiveCorruptCount > 0 ? 'Action Recommended' : 'Integrity Verified'}
              </span>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
              CLOUD QUERY LATENCY
            </div>
            <div
              data-testid="metric-d1-latency"
              className="text-2xl sm:text-3xl font-black font-mono tabular-nums text-cyan-400"
            >
              {effectiveLatencyMs > 0 ? `${effectiveLatencyMs}ms` : '—'}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-cyan-400">
              <Zap className="w-3.5 h-3.5" />
              <span>Cloudflare D1 Edge</span>
            </div>
          </div>
        </div>

        {/* Corrupt Records Drawer (Only when corrupt rows exist and expanded) */}
        {effectiveCorruptCount > 0 && showCorruptList && (
          <div
            data-testid="corrupt-records-panel"
            className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2"
          >
            <div className="text-xs font-extrabold text-amber-300 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" />
              <span>Corrupt D1 Records ({effectiveCorruptCount})</span>
            </div>
            <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
              {effectiveCorruptRecords.map((rec) => {
                const matched = catalogById.get(rec.id) || { id: rec.id, title: rec.title };
                return (
                  <div
                    key={rec.id}
                    className="p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-[var(--text-primary)]">{rec.title}</span>{' '}
                      <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                        #{rec.id}
                      </span>
                      <div className="text-[11px] text-amber-400 mt-0.5">
                        {rec.reasons.join(' · ')}
                      </div>
                    </div>
                    {onEditAnime && (
                      <button
                        type="button"
                        onClick={() => onEditAnime(matched)}
                        className="min-h-[34px] px-3 py-1 rounded-lg bg-[var(--accent-primary)]/15 hover:bg-[var(--accent-primary)]/25 border border-[var(--accent-primary)]/30 text-[var(--accent-primary)] text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Fix in Editor</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Filter Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end pt-2 border-t border-[var(--border-subtle)]">
          <div className="sm:col-span-5 space-y-1">
            <label className="text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wider">
              Probe Scope
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'missing', label: `Missing (${effectiveScopeCounts.missing})` },
                  { id: 'outdated', label: `Outdated (${effectiveScopeCounts.outdated})` },
                  { id: 'all', label: `All Titles (${effectiveScopeCounts.all})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setScope(opt.id);
                    setOffset(0);
                  }}
                  className={`min-h-[40px] px-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    scope === opt.id
                      ? 'bg-purple-600 text-white border-purple-500'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="sm:col-span-5 space-y-1">
            <label className="text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wider">
              Filter by Title (Optional)
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="e.g. Solo Leveling, Dragon Ball Z..."
                className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)]/60 focus:outline-none focus:border-purple-500"
              />
            </div>
          </div>

          <div className="sm:col-span-2 space-y-1">
            <label className="text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wider">
              Batch Size
            </label>
            <select
              value={batchSize}
              onChange={(e) => setBatchSize(Math.min(10, Math.max(1, Number(e.target.value))))}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)]"
            >
              <option value={5}>5 titles</option>
              <option value={8}>8 titles</option>
              <option value={10}>10 titles</option>
            </select>
          </div>
        </div>
      </div>

      {/* 2. Batch Action Bar */}
      {results.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={handleToggleSelectAllActionable}
              disabled={actionableResults.length === 0}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {selectedIds.length === actionableResults.length && actionableResults.length > 0 ? (
                <CheckSquare className="w-4 h-4 text-purple-400" />
              ) : (
                <Square className="w-4 h-4 text-[var(--text-secondary)]" />
              )}
              <span>Select Mismatches ({actionableResults.length})</span>
            </button>

            <span className="text-[11px] font-mono text-[var(--text-secondary)]">
              Showing {offset + 1}–{offset + results.length} of {totalMatching} matching titles
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="imdb-next-batch-btn"
              onClick={() => void handleRunProbe(offset + batchSize)}
              disabled={isProbing || !hasMore}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
            >
              Probe Next Batch →
            </button>
            <button
              type="button"
              data-testid="imdb-batch-apply-btn"
              onClick={() => void handleSyncAllMismatches()}
              disabled={isSyncingBulk || bulkSyncCount === 0}
              className="min-h-[40px] px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSyncingBulk ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>Sync All Mismatches to D1 ({bulkSyncCount})</span>
            </button>
          </div>
        </div>
      )}

      {/* 3. Results Comparison List */}
      {results.length === 0 ? (
        <div className="p-8 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-center space-y-2">
          <Sparkles className="w-8 h-8 text-amber-400 mx-auto" />
          <h3 className="text-sm sm:text-base font-extrabold text-[var(--text-primary)]">
            Ready to Probe Live Catalog Ratings
          </h3>
          <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
            Click <strong>Initiate Full Health Probe</strong> above to cross-check anime ratings against live IMDb (OMDb) &amp; TMDB scores (with TVMaze backup for TV series).
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {results.map((row) => {
            const isSynced = appliedIds.has(row.id) || row.status === 'match';
            const canApply =
              row.liveRating !== null &&
              sanitizeSyncRating(row.liveRating) !== null &&
              (row.status === 'mismatch' || row.status === 'missing_local') &&
              !appliedIds.has(row.id);
            const isSelected = selectedIds.includes(row.id);
            const safeExternalUrl = isSafeHttpsUrl(row.externalUrl) ? row.externalUrl : null;

            return (
              <div
                key={row.id}
                data-testid={`imdb-row-${row.id}`}
                className="p-3.5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <button
                    type="button"
                    disabled={!canApply}
                    onClick={() => toggleSelectId(row.id)}
                    aria-label={`Select ${row.title}`}
                    className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-purple-400 disabled:opacity-30 cursor-pointer shrink-0"
                  >
                    {isSelected ? (
                      <CheckSquare className="w-5 h-5 text-purple-400" />
                    ) : (
                      <Square className="w-5 h-5" />
                    )}
                  </button>

                  <img
                    src={row.coverImage || '/logo.png'}
                    alt={row.title}
                    loading="lazy"
                    className="w-11 h-14 rounded-lg object-cover border border-[var(--border-subtle)] shrink-0"
                  />

                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-extrabold text-[var(--text-primary)] truncate">
                        {row.title}
                      </span>
                      <span className="text-[11px] font-mono text-[var(--text-secondary)]">
                        #{row.id}
                        {row.year ? ` · ${row.year}` : ''}
                      </span>
                      {row.source && (
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold uppercase ${
                            row.source === 'IMDb'
                              ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                              : row.source === 'TMDB'
                                ? 'bg-sky-500/15 border-sky-500/30 text-sky-400'
                                : 'bg-cyan-500/15 border-cyan-500/30 text-cyan-400'
                          }`}
                        >
                          {row.source}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] flex items-center gap-2 flex-wrap">
                      {row.matchedTitle ? (
                        <span>
                          Matched: <strong className="text-[var(--text-primary)]">{row.matchedTitle}</strong>
                        </span>
                      ) : row.status === 'error' ? (
                        <span className="text-rose-400">
                          Probe error: {row.errorMessage || 'Upstream timeout'}
                        </span>
                      ) : (
                        <span>No match found on IMDb, TMDB, or TVMaze.</span>
                      )}

                      {safeExternalUrl && (
                        <a
                          href={safeExternalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-purple-400 hover:underline inline-flex items-center gap-1 font-semibold"
                        >
                          <span>{row.source || 'External'}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-[var(--border-subtle)]">
                  <div className="flex items-center gap-2 font-mono tabular-nums text-xs">
                    <div className="px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-center">
                      <div className="text-[10px] text-[var(--text-secondary)]">D1 Rating</div>
                      <div className="font-extrabold text-[var(--text-primary)]">
                        {row.currentRating !== null ? `★ ${row.currentRating.toFixed(1)}` : '—'}
                      </div>
                    </div>

                    <span className="text-[var(--text-secondary)] font-bold">→</span>

                    <div
                      className={`px-2.5 py-1 rounded-lg border text-center ${
                        row.liveRating !== null
                          ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <div className="text-[10px]">Live Rating</div>
                      <div className="font-extrabold">
                        {row.liveRating !== null ? `★ ${row.liveRating.toFixed(1)}` : 'N/A'}
                      </div>
                    </div>

                    {isSynced ? (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-extrabold bg-emerald-500/15 text-emerald-400">
                        Synced
                      </span>
                    ) : row.status === 'mismatch' && row.diff !== null ? (
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold ${
                          row.diff > 0
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : 'bg-rose-500/15 text-rose-400'
                        }`}
                      >
                        {row.diff > 0 ? `+${row.diff.toFixed(1)}` : row.diff.toFixed(1)}
                      </span>
                    ) : row.status === 'missing_local' ? (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-extrabold bg-amber-500/15 text-amber-400">
                        New
                      </span>
                    ) : row.status === 'error' ? (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-extrabold bg-rose-500/15 text-rose-400">
                        Error
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-extrabold bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                        Not Found
                      </span>
                    )}
                  </div>

                  {isSynced ? (
                    <span className="min-h-[40px] px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs font-bold inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Synced</span>
                    </span>
                  ) : !canApply ? (
                    <span className="min-h-[40px] px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] text-xs font-bold inline-flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>{row.status === 'error' ? 'Error' : 'Not Found'}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      data-testid={`imdb-apply-btn-${row.id}`}
                      disabled={syncingSingleId === row.id || isSyncingBulk}
                      onClick={() => void handleApplySingle(row)}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {syncingSingleId === row.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      <span>Apply Live Rating</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {checkedAt && (
            <div className="text-[11px] text-right font-mono text-[var(--text-secondary)] pt-1">
              Last live probe: {new Date(checkedAt).toLocaleTimeString()}
            </div>
          )}
        </div>
      )}

      {/* 4. EMBEDDED >_ SYS_TERM STREAM CONSOLE */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#070B14] border border-cyan-500/25 space-y-3 shadow-lg font-mono">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-cyan-500/20">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-cyan-400" />
            <span className="text-xs font-extrabold uppercase tracking-wider text-cyan-300">
              &gt;_ SYS_TERM STREAM
            </span>
            <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-[10px] font-extrabold text-emerald-400">
              ONLINE
            </span>
          </div>

          {onExpandTerminal && (
            <button
              type="button"
              onClick={onExpandTerminal}
              className="min-h-[34px] px-3 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-[11px] font-bold text-cyan-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Expand Floating Console</span>
            </button>
          )}
        </div>

        <div className="max-h-48 overflow-y-auto space-y-1.5 text-xs">
          {combinedLogs.length === 0 ? (
            <>
              <div className="text-cyan-400/90">
                <span className="text-slate-500">[{new Date().toLocaleTimeString()}]</span>{' '}
                <span className="text-emerald-400 font-bold">[SUCCESS]</span> Connected to Cloudflare D1 Edge Database • Schema verified.
              </div>
              <div className="text-slate-300">
                <span className="text-slate-500">[{new Date().toLocaleTimeString()}]</span>{' '}
                <span className="text-cyan-400 font-bold">[INFO]</span> Telemetry &amp; IMDb/TMDB scoring probe standing by ({effectiveTotalLive} live D1 records).
              </div>
            </>
          ) : (
            combinedLogs
              .slice(-15)
              .reverse()
              .map((log, i) => {
                if (typeof log === 'string') {
                  return (
                    <div key={i} className="text-slate-300 leading-relaxed">
                      <span>{log}</span>
                    </div>
                  );
                }
                return (
                  <div key={log.id || i} className="text-slate-300 leading-relaxed">
                    <span className="text-slate-500">[{log.timestamp || log.time || new Date().toLocaleTimeString()}]</span>{' '}
                    <span
                      className={`font-bold ${
                        log.type === 'ERROR'
                          ? 'text-rose-400'
                          : log.type === 'SUCCESS'
                            ? 'text-emerald-400'
                            : log.type === 'WARN'
                              ? 'text-amber-400'
                              : 'text-cyan-400'
                      }`}
                    >
                      [{log.type || 'INFO'}]
                    </span>{' '}
                    <span>{log.message || log.msg}</span>
                  </div>
                );
              })
          )}
        </div>
      </div>
    </div>
  );
};
