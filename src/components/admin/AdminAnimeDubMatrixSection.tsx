import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Layers,
  Plus,
  Trash2,
  Save,
  Loader2,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { cloudflareApi } from '../../services/cloudflareApi';
import { useToast } from '../Toast';
import {
  DUB_MATRIX_LANGUAGES,
  MANUAL_DUB_MATRIX_DEFAULT_NOTE,
  isAutoSyncedEvidenceNote,
  languageCodeToName,
  languageNameToCode,
  validateDubMatrixEntry,
  type DubAvailabilityStatus,
  type DubMatrixRowInput,
} from '../../utils/adminOpsPro';

export interface AdminAnimeDubMatrixSectionProps {
  animeId: string | number;
  defaultPlatform?: string;
  seasonEpisodesMap?: Record<number, number>;
  defaultLanguages?: string[];
}

interface EditableDubMatrixRow {
  localKey: string;
  id?: number;
  season_number: number;
  language_code: string;
  platform_name: string;
  region: string;
  dubbed_episodes: string;
  total_episodes: string;
  availability_status: DubAvailabilityStatus;
  source_url: string;
  evidence_note: string;
}

const EDITOR_STATUS_OPTIONS: Array<{ value: DubAvailabilityStatus; label: string }> = [
  { value: 'complete', label: 'Complete' },
  { value: 'partial', label: 'Partial' },
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'discontinued', label: 'Discontinued' },
  { value: 'unverified', label: 'Unverified' },
];

function isInternalMatrixNote(note: string | null | undefined): boolean {
  const trimmed = String(note || '').trim();
  if (!trimmed) return true;
  if (isAutoSyncedEvidenceNote(trimmed)) return true;
  return trimmed.toLowerCase() === MANUAL_DUB_MATRIX_DEFAULT_NOTE.toLowerCase();
}

function getStatusPillStyle(status: DubAvailabilityStatus): string {
  switch (status) {
    case 'complete':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40';
    case 'partial':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40';
    case 'ongoing':
      return 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/40';
    case 'discontinued':
      return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40';
    case 'announced':
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40';
    default:
      return 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/40';
  }
}

function getStatusLabel(status: DubAvailabilityStatus): string {
  switch (status) {
    case 'complete':
      return 'Complete';
    case 'partial':
      return 'Partial';
    case 'ongoing':
      return 'Ongoing';
    case 'discontinued':
      return 'Discontinued';
    case 'announced':
      return 'Announced';
    case 'unavailable':
      return 'Unavailable';
    default:
      return 'Unverified';
  }
}

function normalizeServerRows(
  rows: Array<DubMatrixRowInput & { id?: number }>
): EditableDubMatrixRow[] {
  return rows.map((r, idx) => {
    const rawNote = r.evidence_note ? String(r.evidence_note).trim() : '';
    const statusRaw = String(r.availability_status || 'unverified')
      .trim()
      .toLowerCase() as DubAvailabilityStatus;
    return {
      localKey: r.id ? `db-${r.id}` : `row-${Date.now()}-${idx}`,
      id: typeof r.id === 'number' && r.id > 0 ? r.id : undefined,
      season_number: Math.max(1, Number(r.season_number) || 1),
      language_code: languageNameToCode(String(r.language_code || 'hi')) || 'hi',
      platform_name: String(r.platform_name || ''),
      region: String(r.region || 'IN'),
      dubbed_episodes:
        r.dubbed_episodes !== null && r.dubbed_episodes !== undefined
          ? String(r.dubbed_episodes)
          : '',
      total_episodes:
        r.total_episodes !== null && r.total_episodes !== undefined
          ? String(r.total_episodes)
          : '',
      availability_status: statusRaw,
      source_url: r.source_url ? String(r.source_url) : '',
      evidence_note: isInternalMatrixNote(rawNote) ? '' : rawNote,
    };
  });
}

export const AdminAnimeDubMatrixSection: React.FC<AdminAnimeDubMatrixSectionProps> = ({
  animeId,
  defaultPlatform = '',
  seasonEpisodesMap = {},
  defaultLanguages = [],
}) => {
  const { showToast } = useToast();
  const normalizedAnimeId = String(animeId ?? '').trim();

  const [isExpanded, setIsExpanded] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [tableReady, setTableReady] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [rows, setRows] = useState<EditableDubMatrixRow[]>([]);
  const [deletedIds, setDeletedIds] = useState<number[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [activeSeason, setActiveSeason] = useState<number | 'all'>('all');

  // Reset state if editing a different anime
  useEffect(() => {
    setIsExpanded(false);
    setHasLoaded(false);
    setRows([]);
    setDeletedIds([]);
    setHasUnsavedChanges(false);
    setErrorMsg(null);
    setSavedNotice(null);
    setActiveSeason('all');
  }, [normalizedAnimeId]);

  const loadRows = useCallback(async () => {
    if (!normalizedAnimeId) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await cloudflareApi.fetchAdminAnimeDubMatrix(normalizedAnimeId);
      setTableReady(res.tableReady);
      const loaded = normalizeServerRows(res.rows || []);
      setRows(loaded);
      setDeletedIds([]);
      setHasUnsavedChanges(false);
      setHasLoaded(true);

      const distinctSeasons = Array.from(new Set(loaded.map((r) => r.season_number))).sort(
        (a, b) => a - b
      );
      if (distinctSeasons.length === 1) {
        setActiveSeason(distinctSeasons[0]);
      } else {
        setActiveSeason('all');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load per-language dub matrix.');
    } finally {
      setIsLoading(false);
    }
  }, [normalizedAnimeId]);

  const handleToggleExpand = () => {
    const next = !isExpanded;
    setIsExpanded(next);
    if (next && !hasLoaded && !isLoading) {
      void loadRows();
    }
  };

  const seasonNumbers = useMemo(() => {
    const set = new Set<number>();
    rows.forEach((r) => set.add(r.season_number));
    Object.keys(seasonEpisodesMap).forEach((k) => {
      const num = Number(k);
      if (Number.isInteger(num) && num >= 1) set.add(num);
    });
    if (set.size === 0) set.add(1);
    return Array.from(set).sort((a, b) => a - b);
  }, [rows, seasonEpisodesMap]);

  const groupedBySeason = useMemo(() => {
    const map = new Map<number, EditableDubMatrixRow[]>();
    for (const row of rows) {
      const bucket = map.get(row.season_number) || [];
      bucket.push(row);
      map.set(row.season_number, bucket);
    }
    const orderedSeasons = Array.from(map.keys()).sort((a, b) => a - b);
    return orderedSeasons
      .filter((seasonNum) => activeSeason === 'all' || seasonNum === activeSeason)
      .map((seasonNum) => ({
        seasonNumber: seasonNum,
        entries: map.get(seasonNum) || [],
      }));
  }, [rows, activeSeason]);

  const updateRow = (
    localKey: string,
    updater: (prev: EditableDubMatrixRow) => EditableDubMatrixRow
  ) => {
    setRows((prev) => prev.map((row) => (row.localKey === localKey ? updater(row) : row)));
    setHasUnsavedChanges(true);
    setSavedNotice(null);
    setErrorMsg(null);
  };

  const handleEpisodeChange = (
    localKey: string,
    field: 'dubbed_episodes' | 'total_episodes',
    rawVal: string
  ) => {
    const cleaned = rawVal.replace(/[^\d]/g, '');
    updateRow(localKey, (row) => {
      const next: EditableDubMatrixRow = { ...row, [field]: cleaned };
      const dubbed = next.dubbed_episodes !== '' ? Number(next.dubbed_episodes) : null;
      const total = next.total_episodes !== '' ? Number(next.total_episodes) : null;

      // Preserve explicit admin choice of 'ongoing' or 'discontinued';
      // auto-sync between 'partial' and 'complete' for standard counts.
      const keepManualLifecycleStatus =
        row.availability_status === 'ongoing' || row.availability_status === 'discontinued';

      if (!keepManualLifecycleStatus && dubbed !== null && total !== null && total > 0) {
        if (dubbed === total) {
          next.availability_status = 'complete';
        } else if (dubbed > 0 && dubbed < total) {
          next.availability_status = 'partial';
        } else if (dubbed === 0 && next.availability_status === 'complete') {
          next.availability_status = 'partial';
        }
      }
      return next;
    });
  };

  const handleMarkFull = (localKey: string) => {
    updateRow(localKey, (row) => {
      const fallbackTotal = seasonEpisodesMap[row.season_number];
      const totalStr =
        row.total_episodes !== ''
          ? row.total_episodes
          : fallbackTotal && fallbackTotal > 0
            ? String(fallbackTotal)
            : '';
      const totalNum = totalStr !== '' ? Number(totalStr) : 0;
      return {
        ...row,
        total_episodes: totalStr,
        dubbed_episodes: totalStr,
        availability_status: totalNum > 0 ? 'complete' : row.availability_status,
      };
    });
  };

  const handleRemoveRow = (localKey: string) => {
    const target = rows.find((r) => r.localKey === localKey);
    if (target?.id) {
      setDeletedIds((prev) => (prev.includes(target.id!) ? prev : [...prev, target.id!]));
    }
    setRows((prev) => prev.filter((r) => r.localKey !== localKey));
    setHasUnsavedChanges(true);
    setSavedNotice(null);
    setErrorMsg(null);
  };

  const handleAddLanguageRow = (explicitSeason?: number) => {
    const targetSeason =
      explicitSeason ?? (activeSeason === 'all' ? seasonNumbers[0] || 1 : activeSeason);
    const existingLangsInSeason = new Set(
      rows
        .filter((r) => r.season_number === targetSeason)
        .map((r) => r.language_code.toLowerCase())
    );

    const preferredCodes = [
      ...defaultLanguages.map((l) => languageNameToCode(l)).filter(Boolean),
      ...DUB_MATRIX_LANGUAGES.map((l) => l.code),
    ];
    const nextLangCode =
      preferredCodes.find((code) => !existingLangsInSeason.has(code.toLowerCase())) || 'hi';

    const seasonTotal =
      seasonEpisodesMap[targetSeason] ??
      (() => {
        const existingWithTotal = rows.find(
          (r) => r.season_number === targetSeason && r.total_episodes !== ''
        );
        return existingWithTotal ? Number(existingWithTotal.total_episodes) : undefined;
      })();

    const newRow: EditableDubMatrixRow = {
      localKey: `new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      season_number: targetSeason,
      language_code: nextLangCode,
      platform_name: defaultPlatform.trim(),
      region: 'IN',
      dubbed_episodes: seasonTotal && seasonTotal > 0 ? String(seasonTotal) : '',
      total_episodes: seasonTotal && seasonTotal > 0 ? String(seasonTotal) : '',
      availability_status: seasonTotal && seasonTotal > 0 ? 'complete' : 'unverified',
      source_url: '',
      evidence_note: '',
    };

    setRows((prev) => [...prev, newRow]);
    setHasUnsavedChanges(true);
    setSavedNotice(null);
    setErrorMsg(null);
  };

  const handleAddSeason = () => {
    const nextSeason = (seasonNumbers.length > 0 ? Math.max(...seasonNumbers) : 0) + 1;
    setActiveSeason(nextSeason);
    handleAddLanguageRow(nextSeason);
  };

  const handleSaveMatrix = async () => {
    if (!normalizedAnimeId || isSaving) return;
    if (rows.length === 0 && deletedIds.length === 0) {
      setErrorMsg('Add at least one language row before saving.');
      return;
    }

    const payloadEntries: DubMatrixRowInput[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const entry: DubMatrixRowInput = {
        ...(row.id ? { id: row.id } : {}),
        anime_id: normalizedAnimeId,
        season_number: row.season_number,
        language_code: row.language_code,
        platform_name: row.platform_name.trim(),
        region: row.region || 'IN',
        dubbed_episodes: row.dubbed_episodes === '' ? null : Number(row.dubbed_episodes),
        total_episodes: row.total_episodes === '' ? null : Number(row.total_episodes),
        availability_status: row.availability_status,
        source_url: row.source_url.trim() || null,
        evidence_note: row.evidence_note.trim() || null,
      };
      const check = validateDubMatrixEntry(entry);
      if (!check.ok) {
        const msg = `Season ${row.season_number} · ${languageCodeToName(row.language_code)}: ${check.error}`;
        setErrorMsg(msg);
        showToast(msg, 'error');
        return;
      }
      payloadEntries.push(entry);
    }

    setIsSaving(true);
    setErrorMsg(null);
    setSavedNotice(null);
    try {
      const res = await cloudflareApi.saveAdminAnimeDubMatrix(normalizedAnimeId, {
        entries: payloadEntries,
        deletedIds,
      });
      setRows(normalizeServerRows(res.rows || []));
      setDeletedIds([]);
      setHasUnsavedChanges(false);
      const summary = `Saved ${res.savedCount} dub matrix row${res.savedCount === 1 ? '' : 's'}${
        res.deletedCount > 0 ? ` (${res.deletedCount} removed)` : ''
      }.`;
      setSavedNotice(summary);
      showToast(summary, 'success');
    } catch (err: any) {
      const msg = err?.message || 'Failed to save dub matrix.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      data-testid="admin-anime-dub-matrix-card"
      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 overflow-hidden"
    >
      {/* Collapsible Header */}
      <button
        type="button"
        data-testid="admin-dub-matrix-toggle"
        onClick={handleToggleExpand}
        aria-expanded={isExpanded}
        className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.03] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-indigo-600 dark:text-indigo-300" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs sm:text-sm font-black text-[var(--text-primary)] tracking-tight">
                Dub Episodes Matrix (Per Language)
              </span>
              {hasLoaded && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/35">
                  {rows.length} {rows.length === 1 ? 'row' : 'rows'}
                </span>
              )}
              {hasUnsavedChanges && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/40">
                  Unsaved
                </span>
              )}
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] truncate">
              Edit exact dubbed episode counts, status & notes per season/language without D1 Console.
            </p>
          </div>
        </div>
        <div className="shrink-0 text-[var(--text-secondary)]">
          {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </div>
      </button>

      {/* Expanded Body */}
      {isExpanded && (
        <div className="px-3.5 sm:px-4 pb-4 pt-2 border-t border-[var(--border-subtle)] space-y-3.5">
          {/* Season Filter Pills + Refresh */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Seasons">
              {seasonNumbers.length > 1 && (
                <button
                  type="button"
                  onClick={() => setActiveSeason('all')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                    activeSeason === 'all'
                      ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] border-[var(--accent-primary)]/50'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  All Seasons
                </button>
              )}
              {seasonNumbers.map((sNum) => (
                <button
                  key={sNum}
                  type="button"
                  onClick={() => setActiveSeason(sNum)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                    activeSeason === sNum
                      ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] border-[var(--accent-primary)]/50'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Season {sNum}
                </button>
              ))}
              <button
                type="button"
                onClick={handleAddSeason}
                className="px-2 py-1 rounded-lg text-[11px] font-bold border border-dashed border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50 transition-colors cursor-pointer"
                title="Add another season"
              >
                + Season
              </button>
            </div>

            <button
              type="button"
              onClick={() => void loadRows()}
              disabled={isLoading || isSaving}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Reload</span>
            </button>
          </div>

          {!tableReady && (
            <div className="rounded-xl p-3 bg-amber-500/10 border border-amber-500/35 text-[11px] text-amber-800 dark:text-amber-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                The <code>anime_dub_matrix</code> table is not initialized yet in this environment.
              </span>
            </div>
          )}

          {errorMsg && (
            <div
              data-testid="dub-matrix-error"
              className="rounded-xl p-3 bg-rose-500/10 border border-rose-500/35 text-[11px] text-rose-800 dark:text-rose-200 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
              <span className="leading-relaxed">{errorMsg}</span>
            </div>
          )}

          {savedNotice && (
            <div
              data-testid="dub-matrix-saved-notice"
              className="rounded-xl p-3 bg-emerald-500/10 border border-emerald-500/35 text-[11px] text-emerald-800 dark:text-emerald-200 flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>{savedNotice}</span>
            </div>
          )}

          {isLoading ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
              <span>Loading per-language dub matrix...</span>
            </div>
          ) : groupedBySeason.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-5 text-center space-y-2 bg-[var(--bg-surface)]/40">
              <p className="text-xs font-semibold text-[var(--text-secondary)]">
                No per-language dub rows yet
                {activeSeason !== 'all' ? ` for Season ${activeSeason}` : ''}.
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                Tap "+ Add Language Row" below to record exact dubbed episode counts for Hindi, Tamil, Telugu, etc.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {groupedBySeason.map(({ seasonNumber, entries }) => (
                <div key={seasonNumber} className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-[11px] font-black uppercase tracking-wider text-[var(--text-secondary)]">
                      Season {seasonNumber}
                    </span>
                    <span className="text-[10px] font-semibold text-[var(--text-muted)]">
                      {entries.length} {entries.length === 1 ? 'language' : 'languages'}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {entries.map((row) => {
                      const langName = languageCodeToName(row.language_code);
                      const dubbedNum = row.dubbed_episodes !== '' ? Number(row.dubbed_episodes) : null;
                      const totalNum = row.total_episodes !== '' ? Number(row.total_episodes) : null;
                      const exceedsTotal =
                        dubbedNum !== null &&
                        totalNum !== null &&
                        totalNum > 0 &&
                        dubbedNum > totalNum;

                      const hasLegacyStatus =
                        row.availability_status === 'announced' ||
                        row.availability_status === 'unavailable';

                      return (
                        <div
                          key={row.localKey}
                          data-testid={`dub-matrix-row-s${row.season_number}-${row.language_code}`}
                          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-2.5"
                        >
                          {/* Top Row: Language + Status Badge + Remove */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0 flex-wrap">
                              <select
                                aria-label={`Language for Season ${row.season_number}`}
                                value={row.language_code}
                                onChange={(e) =>
                                  updateRow(row.localKey, (prev) => ({
                                    ...prev,
                                    language_code: e.target.value,
                                  }))
                                }
                                className="min-h-[34px] max-w-[160px] rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-2.5 py-1 text-xs font-bold text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)]"
                              >
                                {DUB_MATRIX_LANGUAGES.map((lang) => (
                                  <option key={lang.code} value={lang.code}>
                                    {lang.name} ({lang.code})
                                  </option>
                                ))}
                                {!DUB_MATRIX_LANGUAGES.some((l) => l.code === row.language_code) && (
                                  <option value={row.language_code}>
                                    {langName} ({row.language_code})
                                  </option>
                                )}
                              </select>

                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${getStatusPillStyle(
                                  row.availability_status
                                )}`}
                              >
                                {getStatusLabel(row.availability_status)}
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleRemoveRow(row.localKey)}
                              aria-label={`Remove ${langName} row`}
                              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {/* Episodes Row: Dubbed / Total + Quick Full Tap Button */}
                          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-end gap-1.5 sm:gap-2">
                            <div className="min-w-0">
                              <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                                Dubbed Eps
                              </label>
                              <input
                                type="number"
                                inputMode="numeric"
                                min={0}
                                max={5000}
                                value={row.dubbed_episodes}
                                onChange={(e) =>
                                  handleEpisodeChange(row.localKey, 'dubbed_episodes', e.target.value)
                                }
                                placeholder="0"
                                aria-label={`${langName} dubbed episodes`}
                                className={`w-full min-h-[40px] rounded-lg bg-[var(--bg-elevated)] border px-2.5 py-1.5 text-xs font-bold text-[var(--text-primary)] outline-none transition-colors ${
                                  exceedsTotal
                                    ? 'border-rose-500/70 focus:border-rose-400'
                                    : 'border-[var(--border-subtle)] focus:border-[var(--accent-primary)]'
                                }`}
                              />
                            </div>

                            <span className="pb-2 text-xs font-black text-[var(--text-muted)]">/</span>

                            <div className="min-w-0">
                              <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                                Total Eps
                              </label>
                              <input
                                type="number"
                                inputMode="numeric"
                                min={0}
                                max={5000}
                                value={row.total_episodes}
                                onChange={(e) =>
                                  handleEpisodeChange(row.localKey, 'total_episodes', e.target.value)
                                }
                                placeholder="12"
                                aria-label={`${langName} total episodes`}
                                className="w-full min-h-[40px] rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] px-2.5 py-1.5 text-xs font-bold text-[var(--text-primary)] outline-none transition-colors"
                              />
                            </div>

                            <button
                              type="button"
                              onClick={() => handleMarkFull(row.localKey)}
                              data-testid={`dub-matrix-full-s${row.season_number}-${row.language_code}`}
                              className="min-h-[40px] px-3 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 text-xs font-black transition-colors cursor-pointer shrink-0"
                              title="Set dubbed episodes equal to total episodes"
                            >
                              Full
                            </button>
                          </div>

                          {exceedsTotal && (
                            <p className="text-[11px] font-semibold text-rose-400">
                              Dubbed episodes ({dubbedNum}) cannot exceed total episodes ({totalNum}).
                            </p>
                          )}

                          {/* Status & Platform */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div className="min-w-0">
                              <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                                Status
                              </label>
                              <select
                                aria-label={`${langName} dub status`}
                                value={row.availability_status}
                                onChange={(e) =>
                                  updateRow(row.localKey, (prev) => ({
                                    ...prev,
                                    availability_status: e.target.value as DubAvailabilityStatus,
                                  }))
                                }
                                className="w-full min-h-[40px] rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] outline-none"
                              >
                                {EDITOR_STATUS_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                                {hasLegacyStatus && (
                                  <option value={row.availability_status}>
                                    {getStatusLabel(row.availability_status)}
                                  </option>
                                )}
                              </select>
                            </div>

                            <div className="min-w-0">
                              <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                                Platform
                              </label>
                              <input
                                type="text"
                                value={row.platform_name}
                                onChange={(e) =>
                                  updateRow(row.localKey, (prev) => ({
                                    ...prev,
                                    platform_name: e.target.value,
                                  }))
                                }
                                placeholder="e.g., Crunchyroll, Sony YAY"
                                aria-label={`${langName} platform`}
                                className="w-full min-h-[40px] rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                              />
                            </div>
                          </div>

                          {/* Optional Note */}
                          <div>
                            <label className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                              Note (Optional)
                            </label>
                            <input
                              type="text"
                              value={row.evidence_note}
                              onChange={(e) =>
                                updateRow(row.localKey, (prev) => ({
                                  ...prev,
                                  evidence_note: e.target.value,
                                }))
                              }
                              maxLength={300}
                              placeholder="e.g., Only 50 episodes dubbed on CN India"
                              aria-label={`${langName} dub note`}
                              className="w-full min-h-[38px] rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Action Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-1">
            <button
              type="button"
              data-testid="add-dub-matrix-row-btn"
              onClick={() => handleAddLanguageRow()}
              disabled={isLoading || isSaving}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[var(--bg-surface)] hover:bg-white/[0.06] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-4 h-4 text-[var(--accent-primary)]" />
              <span>Add Language Row</span>
            </button>

            <button
              type="button"
              data-testid="save-dub-matrix-btn"
              onClick={() => void handleSaveMatrix()}
              disabled={isLoading || isSaving || (rows.length === 0 && deletedIds.length === 0)}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black inline-flex items-center justify-center gap-2 shadow-md shadow-indigo-600/25 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving Dub Matrix...</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>Save Dub Matrix</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
